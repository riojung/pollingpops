import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import console from "node:console";
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL, URL, URLSearchParams } from "node:url";
import { observeWorkerStages } from "./jenkins-pipeline-events.mjs";
import { planPullRequest } from "./jenkins-plan.mjs";

const repository = "riojung/pollingpops";
const origin = `https://github.com/${repository}.git`;
const ciJob = "polling-pops-ci";
const maxAttempts = 3;
const shaPattern = /^[0-9a-f]{40}$/;
export const scanEventLimit = 24;

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isDiagnosticSha(value) {
  return typeof value === "string" && value.length === 40 && shaPattern.test(value);
}

export function formatScanEvent(event) {
  if (!event || typeof event !== "object") return;
  const { type, number, id, head, merge, attempt, state, open, failures } = event;
  if (type === "summary") {
    if ([open, failures].every((count) => Number.isSafeInteger(count) && count >= 0)) {
      const pulls = open === 1 ? "pull request" : "pull requests";
      const errors = failures === 1 ? "error" : "errors";
      return `Scanned ${open} open ${pulls} with ${failures} reconciliation ${errors}.`;
    }
    return;
  }
  if (type === "dropped" || type === "drop-failed") {
    if (!isPositiveInteger(id)) return;
    return type === "dropped"
      ? `Dropped stale Jenkins queue item #${id}.`
      : `Could not drop stale Jenkins queue item #${id}.`;
  }
  if (!isPositiveInteger(number)) return;
  switch (type) {
    case "waiting":
      return `PR #${number} is waiting for a current merge ref.`;
    case "queued":
      if (
        isDiagnosticSha(head) &&
        isDiagnosticSha(merge) &&
        isPositiveInteger(attempt) &&
        attempt <= maxAttempts
      ) {
        return `Queued PR #${number} at ${head} (${merge}), attempt ${attempt}.`;
      }
      return;
    case "reported":
      if (["success", "failure", "error"].includes(state)) {
        return `Published ${state} status for PR #${number}.`;
      }
      return;
    case "pending-failed":
      return `Could not publish the pending status for PR #${number}.`;
    case "reconcile-failed":
      return `Could not reconcile PR #${number}.`;
  }
}

export function revisionForPullRequest(pr, refs, readParents) {
  const ref = `refs/pull/${pr.number}/merge`;
  const head = pr.head.sha;
  const base = refs.get(`refs/heads/${pr.base.ref}`);
  const merge = refs.get(ref);
  if (pr.state !== "open" || ![head, base, merge].every((sha) => shaPattern.test(sha))) return null;
  const parents = readParents(merge);
  // GitHub updates synthetic merge refs asynchronously when either branch moves.
  if (parents.length !== 2 || parents[0] !== base || parents[1] !== head) return null;
  return { ref, head, base, merge, key: `${head}:${base}:${merge}` };
}

function github(path, ...arguments_) {
  const output = execFileSync("gh", ["api", `repos/${repository}/${path}`, ...arguments_], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 45_000,
  });
  return JSON.parse(output);
}

function readRefs(prs) {
  const refs = [
    ...new Set(prs.map(({ base }) => `refs/heads/${base.ref}`)),
    ...prs.flatMap(({ number }) => (Number.isInteger(number) ? [`refs/pull/${number}/merge`] : [])),
  ];
  if (refs.length === 0) return new Map();
  const output = execFileSync("git", ["-c", "credential.helper=", "ls-remote", origin, ...refs], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    timeout: 45_000,
  });
  return new Map(
    output
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((row) => {
        const [sha, ref] = row.split("\t");
        return [ref, sha];
      }),
  );
}

function readParents(sha) {
  return github(`git/commits/${sha}`).parents.map((parent) => parent.sha);
}

export function statusContext(number) {
  return `jenkins/polling-pops/pr-${number}`;
}

function publishStatus(number, head, state, description) {
  github(
    `statuses/${head}`,
    "--method",
    "POST",
    "-f",
    `state=${state}`,
    "-f",
    `context=${statusContext(number)}`,
    "-f",
    `description=${description}`,
  );
}

function publishPending(number, head, description) {
  try {
    publishStatus(number, head, "pending", description);
    return true;
  } catch (error) {
    console.error(`Could not publish the pending status for PR #${number}: ${error.message}`);
    return false;
  }
}

function jenkinsRequest(home, path, body) {
  const url = new URL(path, process.env.POLLINGPOPS_JENKINS_URL);
  const token = readFileSync(join(home, "api.token"), "utf8").trim();
  const credentials = Buffer.from(`${process.env.POLLINGPOPS_JENKINS_USER}:${token}`);
  return globalThis.fetch(url, {
    headers: { Authorization: `Basic ${credentials.toString("base64")}` },
    ...(body ? { method: "POST", body: new URLSearchParams(body) } : {}),
    redirect: "manual",
    signal: globalThis.AbortSignal.timeout(20_000),
  });
}

export async function jenkinsJson(home, path) {
  const response = await jenkinsRequest(home, path);
  if (!response.ok) throw new Error(`Jenkins API returned HTTP ${response.status} for ${path}`);
  return response.json();
}

async function enqueue(number, revision, home) {
  const response = await jenkinsRequest(home, `/job/${ciJob}/buildWithParameters`, {
    PR_NUMBER: String(number),
    PR_REVISION: revision.key,
    CI_MODE: "pr",
  });
  if (response.status !== 201) throw new Error(`Jenkins queue returned HTTP ${response.status}`);
  const item = /\/queue\/item\/(\d+)\/?$/.exec(response.headers.get("location") ?? "");
  if (!item) throw new Error("Jenkins did not return the queued build ID.");
  return Number(item[1]);
}

export function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

export function writeJsonFile(path, value) {
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

function outcomePath(home, buildNumber) {
  return join(home, "jobs", ciJob, "builds", String(buildNumber), "pollingpops-outcome.json");
}

export function attemptParameters(entry) {
  return Object.fromEntries(
    (entry.actions ?? []).flatMap((action) =>
      (action.parameters ?? []).map(({ name, value }) => [name, value]),
    ),
  );
}

function matchesAttempt(entry, number, key) {
  const { PR_NUMBER, PR_REVISION, CI_MODE } = attemptParameters(entry);
  return PR_NUMBER === String(number) && PR_REVISION === key && ["pr", "full"].includes(CI_MODE);
}

export function queuedAttemptIsStale(entry, openPulls, refs) {
  if (entry.task?.name !== ciJob) return false;
  const { PR_NUMBER, PR_REVISION, CI_MODE } = attemptParameters(entry);
  if (!["pr", "full"].includes(CI_MODE) || !/^[1-9][0-9]*$/.test(PR_NUMBER)) return false;
  const shas = PR_REVISION?.split(":");
  if (shas?.length !== 3 || !shas.every((sha) => shaPattern.test(sha))) return false;
  const pr = openPulls.get(Number(PR_NUMBER));
  if (!pr || pr.head.sha !== shas[0]) return true;
  const base = refs.get(`refs/heads/${pr.base.ref}`);
  return Boolean(base && base !== shas[1]);
}

export function planRevision(revision, saved, active, outcome) {
  const record = saved?.key === revision.key ? saved : null;
  if (record?.complete) return { action: "keep", record };
  const attempts = record?.attempts ?? 0;
  if (active) {
    return {
      action: "keep",
      record: { key: revision.key, queueId: active.queueId, attempts: Math.max(attempts, 1) },
    };
  }
  if (outcome?.key === revision.key) {
    const complete = { ...record, key: revision.key, complete: true };
    return outcome.reported
      ? { action: "keep", record: complete }
      : { action: "report", record: complete, outcome };
  }
  if (attempts >= maxAttempts) {
    return {
      action: "report",
      record: { ...record, complete: true },
      outcome: {
        state: "error",
        description: `Local Jenkins ended without a result after ${attempts} attempts`,
      },
    };
  }
  return { action: "queue", attempts: attempts + 1 };
}

export async function scan(home, report = () => {}) {
  const statePath = join(home, "scheduled-prs.json");
  const scheduled = readJsonFile(statePath) ?? {};
  const pulls = github("pulls?state=open&per_page=100", "--paginate", "--slurp").flat();
  const openPulls = new Map(pulls.map((pr) => [pr.number, pr]));
  const refs = readRefs(pulls);
  const open = Object.fromEntries(pulls.map(({ number }) => [number, scheduled[number]]));
  const parameters = "actions[parameters[name,value]]";
  // Read the queue first so a build moving from the queue to history stays visible.
  const { items } = await jenkinsJson(
    home,
    `/queue/api/json?tree=items[id,task[name],${parameters}]`,
  );
  const { builds } = await jenkinsJson(
    home,
    `/job/${ciJob}/api/json?tree=builds[number,queueId,building,result,${parameters}]`,
  );
  let failures = 0;
  for (const item of items) {
    if (!queuedAttemptIsStale(item, openPulls, refs)) continue;
    try {
      const response = await jenkinsRequest(home, "/queue/cancelItem", { id: String(item.id) });
      if (![204, 302, 404].includes(response.status)) {
        throw new Error(`Jenkins returned HTTP ${response.status}`);
      }
      console.log(`Dropped stale Jenkins queue item #${item.id}.`);
      report({ type: "dropped", id: item.id });
    } catch (error) {
      console.error(`Could not drop stale queue item #${item.id}: ${error.message}`);
      report({ type: "drop-failed", id: item.id });
      failures++;
    }
  }
  for (const pr of pulls) {
    try {
      const number = pr.number;
      const head = pr.head.sha;
      const base = refs.get(`refs/heads/${pr.base.ref}`);
      const merge = refs.get(`refs/pull/${number}/merge`);
      const saved = scheduled[number];
      if (saved?.key === `${head}:${base}:${merge}` && saved.complete) continue;
      const revision = revisionForPullRequest(pr, refs, readParents);
      if (!revision) {
        // Reading the individual PR asks GitHub to refresh its mergeability.
        github(`pulls/${number}`);
        console.log(`PR #${number} is waiting for a current merge ref.`);
        report({ type: "waiting", number });
        continue;
      }
      const matching = (entry) => matchesAttempt(entry, number, revision.key);
      const queued = items.find((item) => item.task.name === ciJob && matching(item));
      const active = queued
        ? { queueId: queued.id }
        : builds.find((build) => build.building && matching(build));
      const finished = builds.find(
        (build) =>
          !build.building &&
          matching(build) &&
          (saved?.key !== revision.key || saved.queueId === build.queueId),
      );
      const outcome =
        finished && ["SUCCESS", "FAILURE", "UNSTABLE"].includes(finished.result)
          ? readJsonFile(outcomePath(home, finished.number))
          : null;
      const plan = planRevision(revision, saved, active, outcome);
      if (plan.action === "queue") {
        if (!publishPending(number, revision.head, "Waiting for a local Jenkins worker")) {
          report({ type: "pending-failed", number });
        }
        const queueId = await enqueue(number, revision, home);
        open[number] = { key: revision.key, queueId, attempts: plan.attempts };
        console.log(
          `Queued PR #${number} at ${revision.head} (${revision.merge}), attempt ${plan.attempts}.`,
        );
        report({
          type: "queued",
          number,
          head: revision.head,
          merge: revision.merge,
          attempt: plan.attempts,
        });
      } else if (plan.action === "report") {
        if (currentRevision(number)?.key !== revision.key) continue;
        publishStatus(number, revision.head, plan.outcome.state, plan.outcome.description);
        open[number] = plan.record;
        report({ type: "reported", number, state: plan.outcome.state });
      } else {
        open[number] = plan.record;
      }
    } catch (error) {
      console.error(`Could not reconcile PR #${pr.number}: ${error.message}`);
      report({ type: "reconcile-failed", number: pr.number });
      failures++;
    }
  }
  writeJsonFile(statePath, open);
  console.log(`Scanned ${pulls.length} open pull requests.`);
  report({ type: "summary", open: pulls.length, failures });
  return failures ? 1 : 0;
}

function currentRevision(number) {
  if (!number) {
    const ref = "refs/heads/main";
    const merge = readRefs([{ base: { ref: "main" } }]).get(ref);
    if (!shaPattern.test(merge)) throw new Error("Could not determine the current main revision.");
    return { ref, merge, key: merge };
  }
  const pr = github(`pulls/${number}`);
  return revisionForPullRequest(pr, readRefs([pr]), readParents);
}

export async function runWorker(revision, mode, lanes) {
  const reportDir = join(process.env.WORKSPACE ?? process.cwd(), "ci-artifacts");
  mkdirSync(reportDir, { recursive: true, mode: 0o700 });
  rmSync(join(reportDir, "worker-reports.tar"), { force: true });
  const script = fileURLToPath(new URL("./jenkins-worker.sh", import.meta.url));
  const pipeline = process.env.POLLINGPOPS_CI_PIPELINE === "1";
  const statePath = join(reportDir, "pipeline-state.json");
  let reportProgress = pipeline;
  const publishProgress = (steps) => {
    if (!reportProgress) return;
    try {
      writeJsonFile(statePath, { steps });
    } catch {
      reportProgress = false;
      console.warn("Could not publish worker check progress. The isolated worker will continue.");
    }
  };
  const observe = observeWorkerStages(publishProgress);
  if (reportProgress) publishProgress([]);
  return new Promise((resolveWorker, reject) => {
    const worker = spawn(
      "bash",
      [script, revision.ref, revision.merge, mode, reportDir, ...lanes],
      {
        stdio: pipeline ? ["ignore", "pipe", "inherit"] : "inherit",
      },
    );
    const signals = ["SIGINT", "SIGTERM"];
    const stop = () => worker.kill("SIGTERM");
    for (const signal of signals) process.on(signal, stop);
    let consoleRemaining = 8 * 1024 * 1024;
    worker.stdout?.on("data", (chunk) => {
      if (consoleRemaining > 0) {
        process.stdout.write(chunk.subarray(0, consoleRemaining));
        if (chunk.length >= consoleRemaining)
          console.log("\nWorker console limit reached. See archived per-step logs.");
        consoleRemaining -= chunk.length;
      }
      if (reportProgress) observe(chunk);
    });
    worker.once("error", reject);
    worker.once("close", (code) => {
      for (const signal of signals) process.off(signal, stop);
      resolveWorker(code ?? 1);
    });
  });
}

export function prepareBuild(parameters, buildNumber) {
  const number = parameters.PR_NUMBER?.trim();
  const expected = parameters.PR_REVISION?.trim();
  const mode = parameters.CI_MODE ?? "preflight";
  if (number && !/^[1-9][0-9]*$/.test(number)) throw new Error("Invalid PR number.");
  if (!["preflight", "pr", "full"].includes(mode)) throw new Error("Invalid CI mode.");
  if (mode === "pr" && !number) throw new Error("Selected checks require a PR number.");
  const revision = currentRevision(number);
  if (!revision || (expected && revision.key !== expected)) {
    console.log("The queued PR revision is no longer current.");
    return null;
  }

  const publish = number && mode !== "preflight";
  const checks = mode === "pr" ? "selected checks" : "full checks";
  const buildLabel = `Local Jenkins #${buildNumber ?? "manual"} ${checks}`;
  console.log(`Testing ${revision.ref} at ${revision.merge} (${mode}).`);
  if (publish) publishPending(number, revision.head, `${buildLabel} started`);

  let lanes = [];
  if (mode === "pr") {
    try {
      lanes = planPullRequest(revision, (sha) => github(`git/trees/${sha}?recursive=1`));
      console.log(`Selected PR checks: ${lanes.join(", ")}`);
    } catch (error) {
      console.error(error.message);
      lanes = null;
    }
  }
  return { number, revision, mode, lanes, buildLabel };
}

export function finishBuild(home, buildNumber, plan, exitCode) {
  const { number, revision, mode, lanes, buildLabel } = plan;
  const publish = number && mode !== "preflight";
  if (publish) {
    const path = home && /^[1-9][0-9]*$/.test(buildNumber) ? outcomePath(home, buildNumber) : null;
    const outcome = lanes
      ? {
          key: revision.key,
          state: exitCode === 0 ? "success" : "failure",
          description: `${buildLabel} ${exitCode === 0 ? "passed" : "failed"}`,
        }
      : { key: revision.key, state: "error", description: `${buildLabel} could not be planned` };
    const saved = path ? readJsonFile(path) : null;
    if (
      saved?.reported &&
      saved.key === outcome.key &&
      saved.state === outcome.state &&
      saved.description === outcome.description
    )
      return exitCode;
    // Keep the result available even if GitHub is unavailable at completion.
    if (path) writeJsonFile(path, outcome);
    try {
      if (currentRevision(number)?.key === revision.key) {
        publishStatus(number, revision.head, outcome.state, outcome.description);
        if (path) writeJsonFile(path, { ...outcome, reported: true });
      }
    } catch (error) {
      console.error(`Could not publish the worker result: ${error.message}`);
    }
  }
  return exitCode;
}

async function build() {
  const buildNumber = process.env.BUILD_NUMBER;
  const plan = prepareBuild(process.env, buildNumber);
  if (!plan) return 0;
  const exitCode = plan.lanes ? await runWorker(plan.revision, plan.mode, plan.lanes) : 1;
  return finishBuild(process.env.POLLINGPOPS_CI_HOME, buildNumber, plan, exitCode);
}

async function main() {
  switch (process.argv[2]) {
    case "scan": {
      const home = process.env.POLLINGPOPS_CI_HOME;
      if (!home) throw new Error("POLLINGPOPS_CI_HOME is required.");
      return scan(home);
    }
    case "build":
      return build();
    default:
      throw new Error("Use scan or build.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
