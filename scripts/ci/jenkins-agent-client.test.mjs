import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { requestCoordinator, runAgentJob } from "./jenkins-agent-client.mjs";

const result = (value) => ({ ok: true, result: value });
const plan = {
  ref: "refs/pull/42/merge",
  merge: "a".repeat(40),
  mode: "pr",
  lanes: ["db", "web"],
};

test("scans from the guest using only the current build number", async () => {
  const exitCode = await runAgentJob("scan", "18", {
    request(message) {
      assert.deepEqual(message, { operation: "scan", buildNumber: "18" });
      return result({ exitCode: 0 });
    },
    log: () => assert.fail("Legacy scan replies have no diagnostics."),
  });
  assert.equal(exitCode, 0);
});

test("prints only bounded scanner events made from verified fields", async () => {
  const log = [];
  const head = "b".repeat(40);
  const merge = plan.merge;
  const diagnostic = { type: "queued", number: 42, head, merge, attempt: 1 };
  const unsafe = "secret\n/untrusted/path";
  assert.equal(
    await runAgentJob("scan", "18", {
      request: () =>
        result({
          exitCode: 1,
          diagnostics: {
            events: [
              { ...diagnostic, payload: unsafe },
              { ...diagnostic, number: unsafe },
              { ...diagnostic, merge: `${merge}\n` },
              { type: "reported", number: 42, state: unsafe },
              { type: unsafe, number: 42 },
              { type: "reconcile-failed", number: 43, error: unsafe },
              ...Array.from({ length: 18 }, () => ({ type: "waiting", number: 44 })),
              { type: "dropped", id: 51 },
            ],
            omitted: 1,
            summary: { type: "summary", open: 100, failures: 1, error: unsafe },
          },
        }),
      log: (message) => log.push(message),
    }),
    1,
  );
  assert.deepEqual(log, [
    `Queued PR #42 at ${head} (${merge}), attempt 1.`,
    "Could not reconcile PR #43.",
    ...Array.from({ length: 18 }, () => "PR #44 is waiting for a current merge ref."),
    "Omitted 1 scanner detail. See the Mac coordinator log.",
    "Scanned 100 open pull requests with 1 reconciliation error.",
  ]);
});

test("explains a scanner abort without displaying a raw error", async () => {
  const log = [];
  const exitCode = await runAgentJob("scan", "18", {
    request: () =>
      result({
        exitCode: 1,
        diagnostics: { events: [], omitted: 0, summary: null, error: "/private/path" },
      }),
    log: (message) => log.push(message),
  });
  assert.equal(exitCode, 1);
  assert.deepEqual(log, [
    "Scanner stopped before completing reconciliation. See the Mac coordinator log.",
  ]);
});

test("runs the immutable worker plan and returns its outcome to the coordinator", async () => {
  const requests = [];
  const exitCode = await runAgentJob("build", "19", {
    request(message) {
      requests.push(message);
      return message.operation === "prepare" ? result(plan) : result({ exitCode: 7 });
    },
    worker(revision, mode, lanes) {
      assert.deepEqual(revision, { ref: plan.ref, merge: plan.merge });
      assert.equal(mode, plan.mode);
      assert.deepEqual(lanes, plan.lanes);
      return 7;
    },
  });
  assert.deepEqual(requests, [
    { operation: "prepare", buildNumber: "19" },
    { operation: "finish", buildNumber: "19", exitCode: 7 },
  ]);
  assert.equal(exitCode, 7);
});

test("does not launch or finish a stale revision or a failed plan", async () => {
  for (const [prepared, expectedExit] of [
    [{ skipped: true }, 0],
    [{ exitCode: 1 }, 1],
  ]) {
    assert.equal(
      await runAgentJob("build", "21", {
        request({ operation }) {
          assert.equal(operation, "prepare");
          return result(prepared);
        },
        worker() {
          assert.fail("No worker was authorized.");
        },
      }),
      expectedExit,
    );
  }
});

test("leaves a failed worker startup for scanner recovery", async () => {
  await assert.rejects(
    runAgentJob("build", "20", {
      request({ operation }) {
        assert.equal(operation, "prepare");
        return result(plan);
      },
      worker() {
        throw new Error("worker did not start");
      },
    }),
    /worker did not start/,
  );
});

test("rejects invalid identifiers, bridge responses and worker arguments", async () => {
  const neverRequest = () => assert.fail("Invalid identifiers must not reach the socket.");
  await assert.rejects(runAgentJob("scan", "1\n", { request: neverRequest }), /BUILD_NUMBER/);
  await assert.rejects(runAgentJob("other", "1", { request: neverRequest }), /Use scan or build/);
  await assert.rejects(
    runAgentJob("scan", "1", { request: () => result({ exitCode: -1 }) }),
    /invalid exit code/,
  );
  await assert.rejects(
    runAgentJob("scan", "1", { request: () => ({ ok: false, error: "secret\n/unsafe/path" }) }),
    { message: "The Mac coordinator rejected the scanner request. See the Mac coordinator log." },
  );
  for (const overrides of [
    { ref: "--upload-pack" },
    { merge: "main" },
    { mode: "other" },
    { lanes: ["db", "db"] },
    { lanes: ["unknown"] },
    { lanes: [] },
  ]) {
    await assert.rejects(
      runAgentJob("build", "1", {
        request: () => result({ ...plan, ...overrides }),
        worker: () => assert.fail("Invalid plans must not reach the worker."),
      }),
      /invalid worker plan/,
    );
  }
});

test("reads a fragmented JSON line and rejects malformed or oversized frames", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "pp-ci-socket-"));
  const socketPath = join(folder, "bridge.sock");
  const replies = [
    ['{"ok":true,', '"result":{"exitCode":0}}\n'],
    ["not JSON\n"],
    ["x".repeat(16 * 1024 + 1)],
  ];
  const server = createServer((socket) => {
    let request = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      request += chunk;
      if (!request.endsWith("\n")) return;
      assert.deepEqual(JSON.parse(request), { operation: "scan", buildNumber: "39" });
      const response = replies.shift();
      if (response.length === 1) {
        socket.end(response[0]);
        return;
      }
      socket.write(response[0], () => socket.end(response[1]));
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });

  const request = { operation: "scan", buildNumber: "39" };
  assert.deepEqual(await requestCoordinator(request, socketPath), result({ exitCode: 0 }));
  await assert.rejects(requestCoordinator(request, socketPath), /invalid reply/);
  await assert.rejects(requestCoordinator(request, socketPath), /size limit/);
});
