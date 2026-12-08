import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";
import { promisify } from "node:util";
import {
  planRevision,
  queuedAttemptIsStale,
  revisionForPullRequest,
  statusContext,
} from "./jenkins-pr.mjs";

const run = promisify(execFile);
const scanner = fileURLToPath(new URL("./jenkins-pr.mjs", import.meta.url));
const head = "a".repeat(40);
const base = "b".repeat(40);
const merge = "c".repeat(40);
const pr = { number: 42, state: "open", head: { sha: head }, base: { ref: "main" } };
const refs = new Map([
  ["refs/heads/main", base],
  ["refs/pull/42/merge", merge],
]);
const revision = { key: `${head}:${base}:${merge}` };
const queued = { key: revision.key, queueId: 17, attempts: 1 };

test("discards pinned jobs for closed PRs and older heads or bases", () => {
  const entry = (key, job = "polling-pops-ci", mode = "pr") => ({
    task: { name: job },
    actions: [
      {
        parameters: [
          { name: "PR_NUMBER", value: "42" },
          { name: "PR_REVISION", value: key },
          { name: "CI_MODE", value: mode },
        ],
      },
    ],
  });
  const open = new Map([[42, pr]]);
  const old = "d".repeat(40);
  assert.equal(queuedAttemptIsStale(entry(revision.key), new Map(), refs), true);
  assert.equal(queuedAttemptIsStale(entry(`${old}:${base}:${merge}`), open, refs), true);
  assert.equal(queuedAttemptIsStale(entry(`${head}:${old}:${merge}`), open, refs), true);
  assert.equal(queuedAttemptIsStale(entry(revision.key), open, refs), false);
  assert.equal(queuedAttemptIsStale(entry(revision.key), open, new Map()), false);
  assert.equal(queuedAttemptIsStale(entry(""), new Map(), refs), false);
  assert.equal(queuedAttemptIsStale(entry(revision.key, "other-job"), new Map(), refs), false);
  assert.equal(
    queuedAttemptIsStale(entry(revision.key, "polling-pops-ci", "full"), new Map(), refs),
    true,
  );
  assert.equal(
    queuedAttemptIsStale(entry(revision.key, "polling-pops-ci", "preflight"), new Map(), refs),
    false,
  );
});

test("uses the current base ref and exact merge parents for a PR revision", () => {
  assert.deepEqual(
    revisionForPullRequest(pr, refs, () => [base, head]),
    {
      ref: "refs/pull/42/merge",
      head,
      base,
      merge,
      key: `${head}:${base}:${merge}`,
    },
  );
});

test("defers missing, stale, and closed PR merge refs", () => {
  assert.equal(
    revisionForPullRequest(pr, new Map(), () => [base, head]),
    null,
  );
  assert.equal(
    revisionForPullRequest(pr, refs, () => ["d".repeat(40), head]),
    null,
  );
  assert.equal(
    revisionForPullRequest(pr, refs, () => [base, "d".repeat(40)]),
    null,
  );
  assert.equal(
    revisionForPullRequest({ ...pr, state: "closed" }, refs, () => [base, head]),
    null,
  );
});

test("two PRs sharing a head have independent status contexts", () => {
  assert.equal(statusContext(42), "jenkins/polling-pops/pr-42");
  assert.notEqual(statusContext(42), statusContext(43));
});

test("keeps an active attempt and adopts work queued by an older scanner", () => {
  assert.deepEqual(planRevision(revision, queued, { queueId: 17 }, null), {
    action: "keep",
    record: queued,
  });
  assert.deepEqual(planRevision(revision, revision.key, { queueId: 17 }, null), {
    action: "keep",
    record: queued,
  });
});

test("requeues a lost or failed startup attempt and reports exhausted retries", () => {
  assert.deepEqual(planRevision(revision, queued, null, null), {
    action: "queue",
    attempts: 2,
  });
  assert.equal(
    planRevision(revision, { ...queued, attempts: 3 }, null, null).outcome.state,
    "error",
  );
});

test("retries publishing a durable worker result without rerunning the build", () => {
  const outcome = {
    key: revision.key,
    state: "success",
    description: "Local Jenkins build #2 passed",
  };
  assert.deepEqual(planRevision(revision, queued, null, outcome), {
    action: "report",
    record: { ...queued, complete: true },
    outcome,
  });
  assert.deepEqual(planRevision(revision, queued, null, { ...outcome, reported: true }), {
    action: "keep",
    record: { ...queued, complete: true },
  });
});

test("starts a fresh attempt when an already reported PR revision changes", () => {
  assert.deepEqual(
    planRevision({ key: "new revision" }, { ...queued, complete: true }, null, null),
    { action: "queue", attempts: 1 },
  );
});

async function localGitHub(t) {
  const home = await mkdtemp(join(tmpdir(), "pollingpops-jenkins-pr-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const buildDir = join(home, "jobs/polling-pops-ci/builds/9");
  const callsPath = join(home, "status-calls");
  await mkdir(buildDir, { recursive: true });
  await Promise.all([
    writeFile(
      join(home, "gh"),
      `#!/bin/sh
case "$2" in
  */pulls\\?*) printf '%s\\n' "$FIXTURE_PRS" ;;
  */pulls/42) printf '%s\\n' "$FIXTURE_PR" ;;
  */git/commits/*) printf '%s\\n' "$FIXTURE_PARENTS" ;;
  */git/trees/*)
    printf '%s\\n' "$2" >> "$FIXTURE_CALLS"
    printf '%s\\n' '{"truncated":true,"tree":[]}' ;;
  */statuses/*)
    printf '%s\\n' "$*" >> "$FIXTURE_CALLS"
    [ "$FIXTURE_FAIL" = no ] || exit 1
    printf '{}\\n' ;;
  *) exit 2 ;;
esac
`,
      { mode: 0o700 },
    ),
    writeFile(join(home, "git"), '#!/bin/sh\nprintf "%s\\n" "$FIXTURE_REFS"\n', { mode: 0o700 }),
  ]);
  return {
    home,
    buildDir,
    callsPath,
    env: {
      ...process.env,
      PATH: [home, process.env.PATH].join(delimiter),
      POLLINGPOPS_CI_HOME: home,
      FIXTURE_PRS: JSON.stringify([[pr]]),
      FIXTURE_PR: JSON.stringify(pr),
      FIXTURE_PARENTS: JSON.stringify({ parents: [{ sha: base }, { sha: head }] }),
      FIXTURE_REFS: [...refs].map(([ref, sha]) => `${sha}\t${ref}`).join("\n"),
      FIXTURE_CALLS: callsPath,
    },
  };
}

test("the scanner publishes a saved worker result after GitHub recovers even when report publishing was unstable", async (t) => {
  const { home, buildDir, callsPath, env } = await localGitHub(t);
  const statePath = join(home, "scheduled-prs.json");
  await Promise.all([
    writeFile(join(home, "api.token"), "fixture-token"),
    writeFile(statePath, JSON.stringify({ [pr.number]: queued })),
    writeFile(
      join(buildDir, "pollingpops-outcome.json"),
      JSON.stringify({
        key: revision.key,
        state: "success",
        description: "Local Jenkins build #9 passed",
      }),
    ),
  ]);

  const parameters = Object.entries({
    PR_NUMBER: String(pr.number),
    PR_REVISION: revision.key,
    CI_MODE: "pr",
  }).map(([name, value]) => ({ name, value }));
  const build = {
    number: 9,
    queueId: queued.queueId,
    building: false,
    result: "UNSTABLE",
    actions: [{ parameters }],
  };
  let newBuilds = 0;
  const jenkins = createServer((request, response) => {
    if (request.method === "POST") {
      newBuilds++;
      response.writeHead(201, { Location: "/queue/item/18/" }).end();
      return;
    }
    response
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(request.url.startsWith("/queue/") ? { items: [] } : { builds: [build] }));
  });
  await new Promise((resolve) => jenkins.listen(0, "127.0.0.1", resolve));
  t.after(() => jenkins.close());

  const scan = (fail) =>
    run(process.execPath, [scanner, "scan"], {
      env: {
        ...env,
        POLLINGPOPS_JENKINS_URL: `http://127.0.0.1:${jenkins.address().port}`,
        POLLINGPOPS_JENKINS_USER: "fixture",
        FIXTURE_FAIL: fail,
      },
    });

  await assert.rejects(scan("yes"), { code: 1 });
  assert.deepEqual(JSON.parse(await readFile(statePath, "utf8"))[pr.number], queued);
  await scan("no");
  assert.deepEqual(JSON.parse(await readFile(statePath, "utf8"))[pr.number], {
    ...queued,
    complete: true,
  });
  await scan("no");
  assert.equal(newBuilds, 0);
  const posts = (await readFile(callsPath, "utf8")).trim().split("\n");
  assert.equal(posts.length, 2);
  for (const post of posts) {
    assert.match(post, /state=success/);
    assert.match(post, /context=jenkins\/polling-pops\/pr-42/);
  }
});

test("an unreadable PR tree records an error without starting a worker", async (t) => {
  const { home, buildDir, callsPath, env } = await localGitHub(t);
  await writeFile(
    join(home, "bash"),
    '#!/bin/sh\nprintf "worker started\\n" >> "$FIXTURE_CALLS"\n',
    { mode: 0o700 },
  );
  await assert.rejects(
    run(process.execPath, [scanner, "build"], {
      cwd: home,
      env: {
        ...env,
        BUILD_NUMBER: "9",
        CI_MODE: "pr",
        PR_NUMBER: String(pr.number),
        PR_REVISION: revision.key,
        WORKSPACE: home,
        FIXTURE_FAIL: "no",
      },
    }),
    { code: 1, stderr: /complete Git tree/ },
  );
  const outcome = JSON.parse(await readFile(join(buildDir, "pollingpops-outcome.json"), "utf8"));
  assert.equal(outcome.key, revision.key);
  assert.equal(outcome.state, "error");
  assert.equal(outcome.reported, true);
  const calls = await readFile(callsPath, "utf8");
  assert.equal(calls.match(/\/git\/trees\//g)?.length, 2);
  assert.match(calls, /state=error/);
  assert.doesNotMatch(calls, /worker started|state=success/);
});

test("a progress write failure preserves the worker outcome", async (t) => {
  for (const [when, exitCode] of [
    ["initial", 0],
    ["during a check", 37],
  ]) {
    await t.test(when, async (t) => {
      const { home, buildDir, callsPath, env } = await localGitHub(t);
      if (when === "initial") {
        await mkdir(join(home, "ci-artifacts/pipeline-state.json"), { recursive: true });
      }
      await writeFile(
        join(home, "bash"),
        `#!/bin/sh
set -eu
state="$5/pipeline-state.json"
if [ "$FIXTURE_PROGRESS_FAILURE" = "during a check" ]; then
  rm "$state"
  mkdir "$state"
fi
printf '%s\\n' '--- toolchain ---' 'toolchain completed in 1s (exit 0)'
printf '%s\\n' '--- server-tests ---' "server-tests completed in 1s (exit $FIXTURE_WORKER_EXIT)"
printf 'worker report\\n' > "$5/worker-reports.tar"
exit "$FIXTURE_WORKER_EXIT"
`,
        { mode: 0o700 },
      );

      const result = await run(process.execPath, [scanner, "build"], {
        cwd: home,
        env: {
          ...env,
          BUILD_NUMBER: "9",
          CI_MODE: "full",
          PR_NUMBER: String(pr.number),
          PR_REVISION: revision.key,
          WORKSPACE: home,
          POLLINGPOPS_CI_PIPELINE: "1",
          FIXTURE_FAIL: "no",
          FIXTURE_PROGRESS_FAILURE: when,
          FIXTURE_WORKER_EXIT: String(exitCode),
        },
      }).catch((error) => error);
      assert.equal(result.code ?? 0, exitCode, result.stderr);
      assert.equal(result.stderr.match(/Could not publish worker check progress/g)?.length, 1);
      assert.match(result.stdout, /server-tests completed/);
      assert.equal(
        await readFile(join(home, "ci-artifacts/worker-reports.tar"), "utf8"),
        "worker report\n",
      );

      const status = exitCode === 0 ? "success" : "failure";
      const outcome = JSON.parse(
        await readFile(join(buildDir, "pollingpops-outcome.json"), "utf8"),
      );
      assert.equal(outcome.state, status);
      assert.equal(outcome.reported, true);
      assert.ok((await readFile(callsPath, "utf8")).includes(`state=${status}`));
    });
  }
});
