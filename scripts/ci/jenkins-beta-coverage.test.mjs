import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";

const validator = fileURLToPath(new URL("./jenkins-beta-coverage.mjs", import.meta.url));

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pollingpops-jenkins-beta-coverage-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  return {
    report(name, suites, rootDir = root) {
      writeFileSync(join(root, name), JSON.stringify({ config: { rootDir }, suites }));
      return name;
    },
    run(reports, specs) {
      return spawnSync(process.execPath, [validator, ...reports, "--", ...specs], {
        cwd: root,
        encoding: "utf8",
      });
    },
    root,
  };
}

function spec(file, ...statuses) {
  return { file, tests: [{ results: statuses.map((status) => ({ status, workerIndex: 0 })) }] };
}

test("aggregates selected specs across reports, allowing an empty project and nested suites", (t) => {
  const { report, run, root } = fixture(t);
  const desktop = "tests/beta-e2e/desktop.spec.ts";
  const mobile = "tests/beta-e2e/mobile.spec.ts";
  const reports = [
    report("empty.json", []),
    report("desktop.json", [{ specs: [spec(desktop, "skipped", "passed")] }]),
    report(
      "mobile.json",
      [{ specs: [], suites: [{ specs: [spec("mobile.spec.ts", "timedOut")] }] }],
      join(root, "tests/beta-e2e"),
    ),
  ];

  const result = run(reports, [desktop, mobile]);
  assert.equal(result.status, 0, result.stderr);
});

test("reports each selected spec with no executed tests, even if other tests ran", (t) => {
  const { report, run } = fixture(t);
  const covered = "tests/beta-e2e/covered.spec.ts";
  const missing = "tests/beta-e2e/missing.spec.ts";
  const skipped = "tests/beta-e2e/skipped.spec.ts";
  const empty = "tests/beta-e2e/empty.spec.ts";
  const interrupted = "tests/beta-e2e/interrupted.spec.ts";
  const unstarted = "tests/beta-e2e/unstarted.spec.ts";
  const reports = [
    report("desktop.json", [
      {
        file: missing,
        specs: [spec(covered, "failed"), spec("tests/support/setup.ts", "passed")],
      },
    ]),
    report("mobile.json", [
      {
        specs: [
          spec(`extra/${missing}`, "passed"),
          spec(skipped, "skipped"),
          spec(empty),
          spec(interrupted, "interrupted"),
          { file: unstarted, tests: [{ results: [{ status: "failed", workerIndex: -1 }] }] },
        ],
      },
    ]),
  ];

  const uncovered = [missing, skipped, empty, interrupted, unstarted];
  const result = run(reports, [covered, ...uncovered]);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    result.stderr.trim().split("\n"),
    uncovered.map((file) => `No beta tests executed for selected spec: ${file}`),
  );
});

test("rejects missing or malformed reports even when another project covers the selected spec", (t) => {
  const { report, run, root } = fixture(t);
  const selected = "tests/beta-e2e/covered.spec.ts";
  const covered = report("covered.json", [{ specs: [spec(selected, "passed")] }]);
  writeFileSync(join(root, "invalid.json"), '{"suites":');
  const malformed = report("bad-results.json", [
    { specs: [{ file: selected, tests: [{ results: null }] }] },
  ]);
  const missingWorker = report("missing-worker.json", [
    { specs: [{ file: selected, tests: [{ results: [{ status: "passed" }] }] }] },
  ]);

  for (const file of ["missing.json", "invalid.json", malformed, missingWorker]) {
    const result = run([covered, file], [selected]);
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.startsWith(`Cannot read focused beta Playwright report ${file}: `));
  }
});
