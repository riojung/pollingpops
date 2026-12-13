import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createConnection } from "node:net";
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
const coordinator = fileURLToPath(new URL("./jenkins-agent-coordinator.mjs", import.meta.url));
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
  */pulls/45) printf 'private fixture error\\n' >&2; exit 1 ;;
  */pulls/[0-9]*) printf '%s\\n' "$FIXTURE_PR" ;;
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

test("the coordinator authorizes the active agent run and binds completion to its plan", async (t) => {
  const { home, buildDir, callsPath, env } = await localGitHub(t);
  await writeFile(join(home, "api.token"), "fixture-token");
  const socket = join(home, "agent.sock");
  const build = {
    number: 9,
    queueId: 17,
    timestamp: 1_700_000_000_000,
    building: true,
    actions: [
      {
        parameters: [
          { name: "PR_NUMBER", value: "42" },
          { name: "PR_REVISION", value: revision.key },
          { name: "CI_MODE", value: "full" },
        ],
      },
    ],
  };
  const scan = {
    number: 2,
    queueId: 18,
    timestamp: build.timestamp,
    building: true,
    builtOn: "built-in",
  };
  const executable = { url: "/job/polling-pops-ci/8/" };
  const routes = {
    "/job/polling-pops-ci/9/api/json": build,
    "/job/polling-pops-ci/api/json": { builds: [] },
    "/job/polling-pops-pr-scan/2/api/json": scan,
    "/job/polling-pops-pr-scan/3/api/json": { ...scan, number: 3, builtOn: "pollingpops-colima" },
    "/job/polling-pops-pr-scan/4/api/json": { ...scan, number: 4, builtOn: "pollingpops-colima" },
    "/computer/pollingpops-colima/api/json": {
      offline: false,
      executors: [{ currentExecutable: executable }],
    },
    "/queue/api/json": { items: [] },
  };
  let enqueued = 0;
  let queueAvailable = true;
  const jenkins = createServer((request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (request.method === "POST" && path === "/job/polling-pops-ci/buildWithParameters") {
      enqueued++;
      response.writeHead(201, { Location: "/queue/item/18/" }).end();
      return;
    }
    const available = path in routes && (path !== "/queue/api/json" || queueAvailable);
    response.writeHead(available && request.method === "GET" ? 200 : 404);
    response.end(JSON.stringify(routes[path] ?? {}));
  });
  await new Promise((resolve) => jenkins.listen(0, "127.0.0.1", resolve));
  t.after(() => jenkins.close());

  const host = spawn(process.execPath, [coordinator], {
    env: {
      ...env,
      POLLINGPOPS_AGENT_SOCKET: socket,
      POLLINGPOPS_AGENT_KEEP_AWAKE: "0",
      POLLINGPOPS_JENKINS_URL: `http://127.0.0.1:${jenkins.address().port}`,
      POLLINGPOPS_JENKINS_USER: "fixture",
      FIXTURE_PRS: JSON.stringify([
        Array.from({ length: 26 }, (_, offset) => ({ ...pr, number: 42 + offset })),
      ]),
      FIXTURE_FAIL: "no",
    },
  });
  const closed = once(host, "close");
  const send = (body) =>
    new Promise((resolve, reject) => {
      let output = "";
      const client = createConnection(socket, () => client.end(`${JSON.stringify(body)}\n`));
      client.setTimeout(5000, () => client.destroy(new Error("Coordinator reply timed out.")));
      client.on("data", (chunk) => {
        output += chunk;
      });
      client.once("end", () => {
        try {
          resolve(JSON.parse(output));
        } catch (error) {
          reject(error);
        }
      });
      client.once("error", reject);
    });
  try {
    await Promise.race([
      once(host.stdout, "data"),
      closed.then(() => {
        throw new Error("Coordinator exited before listening.");
      }),
    ]);
    assert.equal((await stat(socket)).mode & 0o777, 0o600);
    assert.equal((await send({ operation: "scan", buildNumber: "2" })).ok, false);
    scan.builtOn = "pollingpops-colima";
    const scanRequest = { operation: "scan", buildNumber: "2" };
    const scanReply = {
      ok: true,
      result: {
        exitCode: 1,
        diagnostics: {
          events: [
            { type: "queued", number: 42, head, merge, attempt: 1 },
            ...Array.from({ length: 23 }, (_, offset) => {
              const number = 43 + offset;
              return { type: number === 45 ? "reconcile-failed" : "waiting", number };
            }),
          ],
          omitted: 2,
          summary: { type: "summary", open: 26, failures: 1 },
        },
      },
    };
    assert.deepEqual(await send(scanRequest), scanReply);
    assert.deepEqual(await send(scanRequest), scanReply);
    assert.equal(enqueued, 1);

    const oldState = join(home, "jobs/polling-pops-pr-scan/builds/3");
    await mkdir(oldState, { recursive: true });
    const oldReply = { exitCode: 0 };
    await writeFile(
      join(oldState, "pollingpops-agent.json"),
      JSON.stringify({ runIdentity: `${scan.queueId}:${scan.timestamp}`, result: oldReply }),
    );
    assert.deepEqual(await send({ operation: "scan", buildNumber: "3" }), {
      ok: true,
      result: oldReply,
    });
    queueAvailable = false;
    const interruptedScan = { operation: "scan", buildNumber: "4" };
    assert.deepEqual(await send(interruptedScan), {
      ok: true,
      result: { exitCode: 1, diagnostics: { events: [], omitted: 0, summary: null } },
    });
    assert.equal((await send(interruptedScan)).ok, false);
    const prepare = { operation: "prepare", buildNumber: "9" };
    const finish = { operation: "finish", buildNumber: "9", exitCode: 0 };
    assert.equal((await send(prepare)).ok, false);
    executable.url = "/job/polling-pops-ci/9/";
    assert.equal((await send(finish)).ok, false);
    assert.equal((await send({ ...prepare, PR_NUMBER: "43" })).ok, false);
    assert.deepEqual(await send(prepare), {
      ok: true,
      result: {
        ref: "refs/pull/42/merge",
        merge,
        mode: "full",
        lanes: [],
      },
    });
    assert.equal((await send(prepare)).ok, true);
    assert.deepEqual(await send(finish), { ok: true, result: { exitCode: 0 } });
    assert.equal((await send(finish)).ok, true);
    assert.equal((await send({ ...finish, exitCode: 1 })).ok, false);
    const outcome = JSON.parse(await readFile(join(buildDir, "pollingpops-outcome.json"), "utf8"));
    assert.equal(outcome.key, revision.key);
    assert.equal(outcome.state, "success");
    assert.equal(outcome.reported, true);
    const calls = (await readFile(callsPath, "utf8")).trim().split("\n");
    assert.equal(calls.length, 3);
    assert.match(calls[0], /state=pending/);
    assert.match(calls[1], /state=pending/);
    assert.match(calls[2], /state=success/);
  } finally {
    host.kill("SIGTERM");
    await closed;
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
