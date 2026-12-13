import { spawn } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import process from "node:process";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import {
  attemptParameters,
  finishBuild,
  formatScanEvent,
  jenkinsJson,
  prepareBuild,
  readJsonFile,
  scan,
  scanEventLimit,
  writeJsonFile,
} from "./jenkins-pr.mjs";

const agentName = "pollingpops-colima";
const scanJob = "polling-pops-pr-scan";
const buildJob = "polling-pops-ci";
const maxRequestBytes = 1024;
const requestTimeout = 5_000;
const buildNumberPattern = /^[1-9][0-9]{0,9}$/;

class RequestError extends Error {}

function parseRequest(line) {
  const request = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
  if (
    !request ||
    Array.isArray(request) ||
    typeof request !== "object" ||
    !["scan", "prepare", "finish"].includes(request.operation) ||
    typeof request.buildNumber !== "string" ||
    !buildNumberPattern.test(request.buildNumber)
  ) {
    throw new RequestError("Invalid coordinator request.");
  }
  const finish = request.operation === "finish";
  if (
    Object.keys(request).length !== (finish ? 3 : 2) ||
    (finish &&
      (!Number.isInteger(request.exitCode) || request.exitCode < 0 || request.exitCode > 255))
  ) {
    throw new RequestError("Invalid coordinator request.");
  }
  return request;
}

async function activeRun(home, job, buildNumber) {
  const path = `/job/${job}/${buildNumber}/`;
  const run = await jenkinsJson(
    home,
    `${path}api/json?tree=number,queueId,timestamp,building,builtOn,actions[parameters[name,value]]`,
  );
  if (
    run?.building !== true ||
    run.number !== Number(buildNumber) ||
    !Number.isSafeInteger(run.queueId) ||
    run.queueId < 0 ||
    !Number.isSafeInteger(run.timestamp) ||
    run.timestamp <= 0
  ) {
    throw new RequestError("The Jenkins run is not active.");
  }
  if (job === scanJob) {
    if (run.builtOn !== agentName)
      throw new RequestError("The Jenkins run is not on the CI agent.");
  } else {
    // Pipeline runs do not expose builtOn. Their node block holds an executor for this run.
    const agent = await jenkinsJson(
      home,
      `/computer/${agentName}/api/json?tree=offline,executors[currentExecutable[url]]`,
    );
    const controller = new URL(process.env.POLLINGPOPS_JENKINS_URL);
    const onAgent =
      agent.offline === false &&
      agent.executors?.some(({ currentExecutable }) => {
        if (typeof currentExecutable?.url !== "string") return false;
        const executable = new URL(currentExecutable.url, controller);
        return executable.origin === controller.origin && executable.pathname === path;
      });
    if (!onAgent) throw new RequestError("The Jenkins run is not on the CI agent.");
  }
  return run;
}

async function coordinate(home, request) {
  const { operation, buildNumber, exitCode } = request;
  const job = operation === "scan" ? scanJob : buildJob;
  const run = await activeRun(home, job, buildNumber);
  const runIdentity = `${run.queueId}:${run.timestamp}`;
  const statePath = join(home, "jobs", job, "builds", buildNumber, "pollingpops-agent.json");
  const saved = readJsonFile(statePath);
  if (saved && saved.runIdentity !== runIdentity) {
    throw new RequestError("The Jenkins run no longer matches the prepared state.");
  }

  if (operation === "scan") {
    if (saved?.result) return saved.result;
    if (saved) throw new RequestError("This scanner run has already started reconciliation.");
    mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 });
    writeJsonFile(statePath, { runIdentity });
    const diagnostics = { events: [], omitted: 0, summary: null };
    let exitCode;
    try {
      exitCode = await scan(home, (event) => {
        if (!formatScanEvent(event)) return;
        if (event.type === "summary") diagnostics.summary = event;
        else if (diagnostics.events.length < scanEventLimit) diagnostics.events.push(event);
        else diagnostics.omitted++;
      });
    } catch (error) {
      console.error(`Coordinator request failed: ${error.message}`);
      // Leave the started marker in place so an interrupted run cannot reconcile twice.
      return { exitCode: 1, diagnostics };
    }
    const result = { exitCode, diagnostics };
    writeJsonFile(statePath, { runIdentity, result });
    return result;
  }

  const parameters = attemptParameters(run);
  // Bind any later completion to the exact host-side parameters used to prepare it.
  const input = [parameters.PR_NUMBER, parameters.PR_REVISION, parameters.CI_MODE];
  if (input.some((value) => value !== undefined && typeof value !== "string")) {
    throw new RequestError("Invalid Jenkins build parameters.");
  }
  const parametersKey = JSON.stringify(input);
  if (saved && saved.parametersKey !== parametersKey) {
    throw new RequestError("The Jenkins run parameters changed after preparation.");
  }
  if (operation === "finish") {
    if (!saved?.plan?.lanes || (saved.exitCode !== undefined && saved.exitCode !== exitCode)) {
      throw new RequestError("The Jenkins run has no matching prepared result.");
    }
    if (!saved.finalized) {
      writeJsonFile(statePath, { ...saved, exitCode });
      finishBuild(home, buildNumber, saved.plan, exitCode);
      writeJsonFile(statePath, { ...saved, exitCode, finalized: true });
    }
    return { exitCode };
  }

  if (saved?.result) return saved.result;
  mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 });
  const plan = prepareBuild(parameters, buildNumber);
  let result = { skipped: true };
  if (plan?.lanes) {
    result = {
      ref: plan.revision.ref,
      merge: plan.revision.merge,
      mode: plan.mode,
      lanes: plan.lanes,
    };
  } else if (plan) {
    result = { exitCode: finishBuild(home, buildNumber, plan, 1) };
  }
  writeJsonFile(statePath, { runIdentity, parametersKey, plan, result });
  return result;
}

function coordinateOffThread(home, request) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { home, request } });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("Coordinator worker exited without a result.")));
  });
}

async function removeStaleSocket(path, uid) {
  let existing;
  try {
    existing = lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (!existing.isSocket() || existing.uid !== uid) {
    throw new Error("The coordinator socket path is already occupied.");
  }
  await new Promise((resolve, reject) => {
    const probe = createConnection(path);
    probe.setTimeout(requestTimeout, () =>
      probe.destroy(new Error("Coordinator socket probe timed out.")),
    );
    probe.once("connect", () => probe.destroy(new Error("The coordinator is already running.")));
    probe.once("error", (error) => (error.code === "ECONNREFUSED" ? resolve() : reject(error)));
  });
  const current = lstatSync(path);
  if (current.dev !== existing.dev || current.ino !== existing.ino) {
    throw new Error("The coordinator socket changed during startup.");
  }
  unlinkSync(path);
}

function sleepAssertion(home) {
  let holding;

  function stop(buildNumber) {
    if (!holding || (buildNumber && holding.buildNumber !== buildNumber)) return;
    const previous = holding;
    holding = undefined;
    clearInterval(previous.watchdog);
    clearTimeout(previous.deadline);
    previous.child.kill();
  }

  function start(buildNumber) {
    if (
      process.platform !== "darwin" ||
      process.env.POLLINGPOPS_AGENT_KEEP_AWAKE === "0" ||
      holding?.buildNumber === buildNumber
    )
      return;
    stop();
    const child = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], {
      stdio: "ignore",
    });
    child.unref();
    const watchdog = setInterval(async () => {
      try {
        await activeRun(home, buildJob, buildNumber);
      } catch (error) {
        if (error instanceof RequestError && holding?.child === child) stop(buildNumber);
      }
    }, 60_000).unref();
    const deadline = setTimeout(() => stop(buildNumber), 3.25 * 60 * 60 * 1000).unref();
    holding = { buildNumber, child, watchdog, deadline };
    child.once("error", () => {
      console.warn("Could not start the Mac CI sleep assertion.");
      if (holding?.child === child) stop(buildNumber);
    });
    child.once("exit", () => {
      if (holding?.child === child) stop(buildNumber);
    });
  }

  return { start, stop };
}

async function serve() {
  const home = process.env.POLLINGPOPS_CI_HOME;
  const path = process.env.POLLINGPOPS_AGENT_SOCKET;
  if (!home || !path || !isAbsolute(home) || !isAbsolute(path)) {
    throw new Error("Absolute Jenkins home and coordinator socket paths are required.");
  }
  const jenkins = new URL(process.env.POLLINGPOPS_JENKINS_URL);
  if (
    jenkins.protocol !== "http:" ||
    jenkins.hostname !== "127.0.0.1" ||
    jenkins.pathname !== "/" ||
    jenkins.username ||
    jenkins.password
  ) {
    throw new Error("The coordinator requires the local Jenkins controller URL.");
  }
  const uid = process.geteuid();
  const parent = lstatSync(dirname(path));
  if (!parent.isDirectory() || parent.uid !== uid || parent.mode & 0o077) {
    throw new Error("The coordinator socket requires a private directory owned by this user.");
  }
  process.umask(0o077);
  await removeStaleSocket(path, uid);

  const running = new Set();
  const awake = sleepAssertion(home);
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    let input = Buffer.alloc(0);
    const send = (reply) => socket.end(`${JSON.stringify(reply)}\n`);
    socket.on("error", () => socket.destroy());
    socket.once("end", () => {
      if (!input.includes(10)) socket.destroy();
    });
    socket.setTimeout(requestTimeout, () => socket.destroy());
    socket.on("data", async function requestData(chunk) {
      if (input.length + chunk.length > maxRequestBytes) {
        socket.off("data", requestData);
        send({ ok: false, error: "Coordinator request exceeds its size limit." });
        return;
      }
      input = Buffer.concat([input, chunk]);
      const newline = input.indexOf(10);
      if (newline < 0) return;
      socket.off("data", requestData);
      socket.setTimeout(0);
      let request;
      try {
        if (newline !== input.length - 1)
          throw new RequestError("Expected one coordinator request.");
        request = parseRequest(input.subarray(0, newline));
      } catch {
        send({ ok: false, error: "Invalid coordinator request." });
        return;
      }
      const slot = request.operation === "scan" ? scanJob : buildJob;
      if (running.has(slot)) {
        send({ ok: false, error: "A coordinator request is already running for this job." });
        return;
      }
      running.add(slot);
      try {
        const reply = await coordinateOffThread(home, request);
        if (reply.ok && request.operation === "prepare" && reply.result.ref)
          awake.start(request.buildNumber);
        if (reply.ok && request.operation === "finish") awake.stop(request.buildNumber);
        send(reply);
      } catch {
        send({ ok: false, error: "The Mac coordinator could not complete the request." });
      } finally {
        running.delete(slot);
      }
    });
  });
  server.maxConnections = 8;
  server.on("error", (error) => {
    console.error(`Coordinator listener failed: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(path, () => {
    chmodSync(path, 0o600);
    console.log("Polling Pops agent coordinator listening.");
  });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      awake.stop();
      server.close();
    });
  }
}

if (isMainThread) {
  try {
    await serve();
  } catch (error) {
    console.error(`Coordinator startup failed: ${error.message}`);
    process.exitCode = 1;
  }
} else {
  try {
    const { home, request } = workerData;
    parentPort.postMessage({ ok: true, result: await coordinate(home, request) });
  } catch (error) {
    console.error(`Coordinator request failed: ${error.message}`);
    parentPort.postMessage({
      ok: false,
      error:
        error instanceof RequestError
          ? error.message
          : "The Mac coordinator could not complete the request.",
    });
  }
}
