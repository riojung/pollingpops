import assert from "node:assert/strict";
import test from "node:test";
import { observeWorkerStages } from "./jenkins-pipeline-events.mjs";

test("reports each recognized Jenkins worker step while it runs and records its result", () => {
  const updates = [];
  const observe = observeWorkerStages((steps) => updates.push(structuredClone(steps)));
  observe(Buffer.from("stdout from checkout\n--- tool"));
  observe(Buffer.from("chain ---\ntoolchain completed in 1s (exit 0)\n--- server-tests ---\n"));
  assert.deepEqual(updates.at(-1), [
    { name: "toolchain", seconds: 1, status: 0 },
    { name: "server-tests", seconds: null, status: null },
  ]);
  observe(Buffer.from("server-tests completed in 42s (exit 1)\n"));
  assert.deepEqual(updates.at(-1), [
    { name: "toolchain", seconds: 1, status: 0 },
    { name: "server-tests", seconds: 42, status: 1 },
  ]);
});

test("discards oversized log lines, unknown steps, invalid results, and duplicate stages", () => {
  const updates = [];
  const observe = observeWorkerStages((steps) => updates.push(structuredClone(steps)));
  observe(Buffer.from("long fixture diagnostic ".repeat(500)));
  observe(
    Buffer.from(
      "--- server-tests ---\n--- unknown ---\n--- core-webkit-mobile ---\n" +
        "server-tests completed in 1s (exit 0)\ncore-webkit-mobile completed in 1s (exit 256)\n" +
        "core-webkit-mobile completed in 3s (exit 0)\n--- core-webkit-mobile ---\n",
    ),
  );
  assert.equal(updates.length, 2);
  assert.deepEqual(updates.at(-1), [{ name: "core-webkit-mobile", seconds: 3, status: 0 }]);
});

test("reports the dedicated mobile cited Survey stages", () => {
  const updates = [];
  const observe = observeWorkerStages((steps) => updates.push(structuredClone(steps)));
  const names = ["chromium-beta-mobile-survey-source", "webkit-beta-mobile-survey-source"];
  for (const name of names)
    observe(Buffer.from(`--- ${name} ---\n${name} completed in 8s (exit 0)\n`));
  assert.deepEqual(
    updates.at(-1),
    names.map((name) => ({ name, seconds: 8, status: 0 })),
  );
});

test("keeps reporting later checks after a missing completion marker", () => {
  const updates = [];
  const observe = observeWorkerStages((steps) => updates.push(structuredClone(steps)));
  observe(Buffer.from("--- application-build ---\ncommand output without a final newline"));
  observe(Buffer.from("\n--- server-startup ---\napplication-build completed in 5s (exit 1)\n"));
  observe(Buffer.from("server-startup completed in 1s (exit 0)\n"));
  assert.deepEqual(updates.at(-1), [
    { name: "application-build", seconds: null, status: null },
    { name: "server-startup", seconds: 1, status: 0 },
  ]);
});
