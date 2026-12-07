import console from "node:console";
import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";

const executedStatuses = new Set(["passed", "failed", "timedOut"]);
const resultStatuses = new Set([...executedStatuses, "skipped", "interrupted", undefined]);

function requireArray(value, field) {
  if (!Array.isArray(value)) throw new Error(`Expected ${field} to be an array`);
  return value;
}

function hasExecutedTest(tests) {
  let executed = false;
  for (const test of requireArray(tests, "spec.tests")) {
    for (const result of requireArray(test?.results, "test.results")) {
      if (
        !result ||
        typeof result !== "object" ||
        Array.isArray(result) ||
        !resultStatuses.has(result.status) ||
        !Number.isInteger(result.workerIndex) ||
        result.workerIndex < -1
      ) {
        throw new Error("Expected a Playwright test result");
      }
      // Playwright assigns workerIndex -1 to results synthesized before a worker starts a test.
      if (executedStatuses.has(result.status) && result.workerIndex !== -1) executed = true;
    }
  }
  return executed;
}

function collectCoveredSpecs(suites, rootDir, covered) {
  for (const suite of requireArray(suites, "suites")) {
    for (const spec of requireArray(suite?.specs, "suite.specs")) {
      if (typeof spec?.file !== "string" || !spec.file) {
        throw new Error("Expected spec.file to be a file path");
      }
      if (hasExecutedTest(spec.tests)) covered.add(resolve(rootDir, spec.file));
    }
    if (suite.suites !== undefined) collectCoveredSpecs(suite.suites, rootDir, covered);
  }
}

function main(args) {
  const separator = args.indexOf("--");
  if (separator < 1 || separator === args.length - 1) {
    console.error("Usage: node jenkins-beta-coverage.mjs <reports...> -- <selected specs...>");
    return 1;
  }

  const covered = new Set();
  for (const path of args.slice(0, separator)) {
    try {
      const report = JSON.parse(readFileSync(path, "utf8"));
      const rootDir = report?.config?.rootDir;
      if (typeof rootDir !== "string" || !isAbsolute(rootDir)) {
        throw new Error("Expected config.rootDir to be an absolute path");
      }
      collectCoveredSpecs(report.suites, rootDir, covered);
    } catch (error) {
      console.error(`Cannot read focused beta Playwright report ${path}: ${error.message}`);
      return 1;
    }
  }

  const uncovered = args.slice(separator + 1).filter((path) => !covered.has(resolve(path)));
  for (const path of uncovered) console.error(`No beta tests executed for selected spec: ${path}`);
  return uncovered.length ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
