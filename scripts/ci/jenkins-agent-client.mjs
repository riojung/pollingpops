import { Buffer } from "node:buffer";
import console from "node:console";
import { realpathSync } from "node:fs";
import { createConnection } from "node:net";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { prLanes } from "./jenkins-plan.mjs";
import { formatScanEvent, runWorker, scanEventLimit } from "./jenkins-pr.mjs";

const bridgeSocket = "/var/lib/pollingpops-jenkins/bridge.sock";
const maxReplyBytes = 16 * 1024;
const replyTimeout = 10 * 60 * 1000;
const buildNumberPattern = /^[1-9][0-9]{0,9}$/;
const mergePattern = /^[0-9a-f]{40}$/;
const pullRefPattern = /^refs\/pull\/[1-9][0-9]*\/merge$/;

function exitCodeIsValid(exitCode) {
  return Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255;
}

export function requestCoordinator(request, socketPath = bridgeSocket) {
  return new Promise((resolve, reject) => {
    let reply = Buffer.alloc(0);
    const socket = createConnection(socketPath);
    const fail = (error) => {
      socket.destroy();
      reject(error);
    };

    socket.setTimeout(replyTimeout);
    socket.once("timeout", () =>
      fail(new Error("The Jenkins coordinator did not respond in time.")),
    );
    socket.once("error", () =>
      fail(new Error("Could not connect to the Mac Jenkins coordinator.")),
    );
    socket.once("close", () =>
      reject(new Error("The Jenkins coordinator closed without a reply.")),
    );
    socket.once("connect", () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on("data", (chunk) => {
      if (reply.length + chunk.length > maxReplyBytes) {
        fail(new Error("The Jenkins coordinator reply exceeded the size limit."));
        return;
      }
      reply = Buffer.concat([reply, chunk]);
      const end = reply.indexOf(10);
      if (end === -1) return;
      try {
        if (end !== reply.length - 1) throw new Error("Unexpected extra reply data.");
        const response = JSON.parse(reply.subarray(0, end).toString("utf8"));
        resolve(response);
        socket.destroy();
      } catch {
        fail(new Error("The Jenkins coordinator returned an invalid reply."));
      }
    });
  });
}

function resultOf(response) {
  if (response?.ok === false && typeof response.error === "string") {
    const message = response.error
      .slice(0, 256)
      .replace(/\p{Cc}/gu, " ")
      .trim();
    throw new Error(message || "The Jenkins coordinator rejected the request.");
  }
  if (response?.ok !== true || !response.result || typeof response.result !== "object") {
    throw new Error("The Jenkins coordinator returned an invalid result.");
  }
  return response.result;
}

function requireExitCode(result) {
  if (!exitCodeIsValid(result.exitCode)) {
    throw new Error("The Jenkins coordinator returned an invalid exit code.");
  }
  return result.exitCode;
}

function printScanDiagnostics(diagnostics, log) {
  if (diagnostics === undefined) return; // Older coordinators and cached replies only have an exit code.
  if (!Array.isArray(diagnostics?.events)) {
    log("Scanner diagnostics are unavailable. See the Mac coordinator log.");
    return;
  }
  for (const event of diagnostics.events.slice(0, scanEventLimit)) {
    if (event?.type === "summary") continue;
    const message = formatScanEvent(event);
    if (message) log(message);
  }
  const { omitted, summary } = diagnostics;
  if (Number.isSafeInteger(omitted) && omitted > 0) {
    const detail = omitted === 1 ? "detail" : "details";
    log(`Omitted ${omitted} scanner ${detail}. See the Mac coordinator log.`);
  }
  const message = summary?.type === "summary" && formatScanEvent(summary);
  if (message) log(message);
  else if (summary === null)
    log("Scanner stopped before completing reconciliation. See the Mac coordinator log.");
  else log("Scanner diagnostics are unavailable. See the Mac coordinator log.");
}

function requirePlan({ ref, merge, mode, lanes }) {
  if (
    typeof ref !== "string" ||
    ref.trim() !== ref ||
    !(ref === "refs/heads/main" || pullRefPattern.test(ref)) ||
    typeof merge !== "string" ||
    merge.length !== 40 ||
    !mergePattern.test(merge) ||
    !["preflight", "pr", "full"].includes(mode) ||
    !Array.isArray(lanes) ||
    lanes.length > prLanes.length ||
    (mode === "pr" ? lanes.length === 0 : lanes.length !== 0) ||
    new Set(lanes).size !== lanes.length ||
    !lanes.every((lane) => prLanes.includes(lane))
  ) {
    throw new Error("The Jenkins coordinator returned an invalid worker plan.");
  }
  return { ref, merge, mode, lanes };
}

export async function runAgentJob(
  command,
  buildNumber,
  { request = requestCoordinator, worker = runWorker, log = console.log } = {},
) {
  if (
    typeof buildNumber !== "string" ||
    buildNumber.trim() !== buildNumber ||
    !buildNumberPattern.test(buildNumber)
  ) {
    throw new Error("The guest Jenkins job requires a valid BUILD_NUMBER.");
  }
  if (command === "scan") {
    const response = await request({ operation: "scan", buildNumber });
    if (response?.ok === false) {
      throw new Error(
        "The Mac coordinator rejected the scanner request. See the Mac coordinator log.",
      );
    }
    const result = resultOf(response);
    const exitCode = requireExitCode(result);
    printScanDiagnostics(result.diagnostics, log);
    return exitCode;
  }
  if (command !== "build") throw new Error("Use scan or build.");

  const prepared = resultOf(await request({ operation: "prepare", buildNumber }));
  if (prepared.skipped === true) return 0;
  if (Object.hasOwn(prepared, "exitCode")) return requireExitCode(prepared);
  const { ref, merge, mode, lanes } = requirePlan(prepared);
  // If the worker cannot start, leave the attempt unreported so the scanner can retry it.
  const exitCode = await worker({ ref, merge }, mode, lanes);
  if (!exitCodeIsValid(exitCode))
    throw new Error("The Jenkins worker returned an invalid exit code.");
  return requireExitCode(resultOf(await request({ operation: "finish", buildNumber, exitCode })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    // The guest uses its own Docker daemon. Never inherit the Mac controller context.
    process.env.POLLINGPOPS_DOCKER_CONTEXT = "default";
    process.exitCode = await runAgentJob(process.argv[2], process.env.BUILD_NUMBER);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
