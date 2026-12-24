import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";

const checks = fileURLToPath(new URL("./jenkins-checks.sh", import.meta.url));
const observability = fileURLToPath(new URL("../../infra/observability", import.meta.url));

function fixture(t, changedFiles = [], { skippedSpec, mobileOnlySpec } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pollingpops-jenkins-checks-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const logs = join(root, "reports");
  const tools = join(root, "tools");
  const shellCalls = join(root, "shell-calls");
  const node22 = join(root, "node22");
  const node26 = join(root, "node26");
  const coverageFixture = join(root, "playwright-json-fixture.cjs");
  const writeReport = join(root, "write-junit");
  for (const path of [tools, node22, node26]) mkdirSync(path);
  cpSync(observability, join(root, "infra/observability"), { recursive: true });

  const stub = (directory, name, contents) =>
    writeFileSync(join(directory, name), `#!/usr/bin/env bash\nset -eu\n${contents}\n`, {
      mode: 0o700,
    });
  stub(
    root,
    "write-junit",
    `
if [[ -n \${OMIT_JUNIT:-} && $1 == *"$OMIT_JUNIT" ]]; then exit 0; fi
mkdir -p "$(dirname "$1")"
{
  printf '<testsuite name="fixture"><testcase classname="fixture" name="%s">' "$2"
  if [[ "\${3:-0}" != 0 ]]; then printf '<failure message="fixture failure"/>'; fi
  printf '</testcase><testcase name="optional fixture"><skipped/></testcase></testsuite>\\n'
} > "$1"
`,
  );
  for (const name of ["contracts", "game-engine"])
    mkdirSync(join(root, "packages", name), { recursive: true });
  for (const [directory, version] of [
    [node22, "v22.13.0"],
    [node26, "v26.10.0"],
  ]) {
    stub(
      directory,
      "node",
      `
if [[ $1 == --version ]]; then
  printf '%s\\n' '${version}'
elif [[ $1 == scripts/ci/browser-diagnostics.mjs ]]; then
  mkdir -p "$(dirname "$3")"
  printf '{}\\n' > "$3"
  shift 4
  exec "$@"
elif [[ $1 == scripts/build/browser.mjs ]]; then
  printf '%s %s\\n' '${version}' "$*" >> "$CALLS"
  [[ $* != "scripts/build/browser.mjs build \${FAIL_BUILD:-none}" ]]
elif [[ $1 == */jenkins-beta-coverage.mjs ]]; then
  exec "$REAL_NODE" "$@"
elif [[ $1 == --input-type=module ]]; then
  exec "$REAL_NODE" "$@"
elif [[ $1 == --test ]]; then
  printf '%s %s\\n' '${version}' "$*" >> "$CALLS"
  for argument in "$@"; do
    case "$argument" in
      --test-reporter-destination=*.xml) "$WRITE_REPORT" "\${argument#*=}" node-test ;;
    esac
  done
else
  printf '%s %s\\n' '${version}' "$*" >> "$CALLS"
  if [[ $1 == scripts/check-docker-workspace-deps.mjs && \${UNTERMINATED_LOG:-} == yes ]]; then
    printf 'fixture diagnostic without a final newline'
  fi
fi
`,
    );
  }
  stub(
    tools,
    "pnpm",
    String.raw`
if [[ $1 == --version ]]; then
  printf '10.15.1\n'
else
  if [[ $1 == exec && $2 == turbo && $3 == run && $4 == test && $* == *--dry=json* ]]; then
    cat <<'TASKS'
{"tasks":[{"task":"test","command":"vitest run","directory":"packages/contracts"},{"task":"test","command":"vitest run","directory":"packages/game-engine"},{"task":"transit","command":"<NONEXISTENT>","directory":"packages/db"}]}
TASKS
    exit
  fi
  printf '%s CI=%s workers=%s db=%s restricted=%s redis=%s app-redis=%s survey-source=%s board-source=%s visual=%s authoring=%s pnpm %s\n' \
    "$(node --version)" "$CI" "${"${VITEST_MAX_WORKERS:-}"}" "${"${DATABASE_URL:-}"}" \
    "${"${TEST_DATABASE_URL:-}"}" "${"${TEST_REDIS_URL:-}"}" "${"${REDIS_URL:-}"}" \
    "${"${BETA_E2E_SURVEY_SOURCE:-}"}" \
    "${"${BETA_E2E_IDEA_BOARD_SOURCE:-}"}" \
    "${"${BETA_E2E_VISUAL_IMPORTS:-}"}" \
    "${"${BETA_E2E_AUTHORING:-}"}" "$*" >> "$CALLS"
  if [[ -n "${"${PLAYWRIGHT_JSON_OUTPUT_FILE:-}"}" ]]; then
    "$REAL_NODE" "$COVERAGE_FIXTURE" "$@"
  fi
  status=0
  if [[ $* == "${"${FAIL_CHECK:-none}"}" || $* == "${"${FAIL_CHECK:-none}"} "* ]]; then status=1; fi
  if [[ -n "${"${PLAYWRIGHT_JUNIT_OUTPUT_FILE:-}"}" ]]; then
    "$WRITE_REPORT" "$PLAYWRIGHT_JUNIT_OUTPUT_FILE" playwright "$status"
  fi
  for argument in "$@"; do
    case "$argument" in
      --outputFile=*)
        output=${"${argument#*=}"}
        if [[ $1 == exec ]]; then
          for name in contracts game-engine; do
            if [[ "${"${OMIT_PACKAGE_JUNIT:-}"}" != "$name" ]]; then
              "$WRITE_REPORT" "packages/$name/$output" "$name" "$status"
            fi
          done
        else
          "$WRITE_REPORT" "$output" vitest "$status"
        fi ;;
    esac
  done
  exit "$status"
fi
`,
  );
  writeFileSync(
    coverageFixture,
    `
const { mkdirSync, writeFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const output = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
const args = process.argv.slice(2);
const isMobile = args.includes("--project=chromium-beta-mobile");
const suffix = "[.]spec[.]ts$";
const specs = args
  .filter(arg => arg.startsWith("tests/beta-e2e/") && arg.endsWith(suffix))
  .map(arg => arg.slice("tests/beta-e2e/".length, -suffix.length) + ".spec.ts")
  .filter(file => isMobile || file !== process.env.MOBILE_ONLY_SPEC)
  .map(file => ({
    file,
    tests: [{ results: [{
      status: file === process.env.SKIPPED_SPEC ||
        (file === "survey-source-brief.spec.ts" && process.env.BETA_E2E_SURVEY_SOURCE !== "true") ||
        (file === "idea-board-source-brief.spec.ts" && process.env.BETA_E2E_IDEA_BOARD_SOURCE !== "true")
        ? "skipped" : "passed",
      workerIndex: 0,
    }] }],
  }));
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify({
  config: { rootDir: resolve("tests/beta-e2e") },
  suites: specs.length ? [{ specs }] : [],
}));
`,
  );
  stub(
    tools,
    "promtool",
    `
printf 'promtool %s\\n' "$*" >> "$CALLS"
[[ -f alerts.yml && -f \${!#} ]]
! grep -Eq '/etc/prometheus|/run/pollingpops|__OPENROUND_DEPLOYMENT__' "\${!#}"
for argument in "$@"; do
  case "$argument" in
    --junit=*) "$WRITE_REPORT" "\${argument#*=}" prometheus-rule ;;
  esac
done
`,
  );
  stub(
    tools,
    "amtool",
    `
printf "amtool %s\\n" "$*" >> "$CALLS"
[[ \${!#} != "severity=\${FAIL_ALERT_ROUTE:-none}" ]]
`,
  );
  stub(tools, "otelcol-contrib", 'printf "otelcol %s\\n" "$*" >> "$CALLS"');
  stub(tools, "timeout", 'shift 2; exec "$@"');
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "--quiet");
  for (const subject of ["Base", "Fixture"]) {
    if (subject === "Fixture") {
      for (const file of changedFiles) {
        const path = join(root, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, "test fixture\n");
        git("add", "--", file);
      }
    }
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      subject,
    );
  }
  const sha = git("rev-parse", "HEAD").toString().trim();
  function run(mode, environment = {}, lanes = []) {
    return spawnSync("bash", [checks, mode, ...lanes], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: [tools, process.env.PATH].join(delimiter),
        CALLS: shellCalls,
        REAL_NODE: process.execPath,
        COVERAGE_FIXTURE: coverageFixture,
        WRITE_REPORT: writeReport,
        SKIPPED_SPEC: skippedSpec ?? "",
        MOBILE_ONLY_SPEC: mobileOnlySpec ?? "",
        POLLINGPOPS_CI_NODE22_BIN: node22,
        POLLINGPOPS_CI_NODE26_BIN: node26,
        POLLINGPOPS_CI_REPORT_DIR: logs,
        POLLINGPOPS_CI_TOOLS_BIN: tools,
        POLLINGPOPS_TESTED_SHA: sha,
        ...environment,
      },
    });
  }
  return {
    run,
    calls: () => readFileSync(shellCalls, "utf8"),
    steps: () => readFileSync(join(logs, "steps.tsv"), "utf8"),
    junitSteps: () => {
      const directory = join(logs, "junit");
      return existsSync(directory)
        ? readdirSync(directory).filter((step) =>
            readdirSync(join(directory, step)).some((file) => file.endsWith(".xml")),
          )
        : [];
    },
    junit: (step, file) => readFileSync(join(logs, "junit", step, `${file}.xml`), "utf8"),
    diagnostics: (...path) =>
      readFileSync(join(logs, "browser", ...path, "resources.jsonl"), "utf8"),
  };
}

test("preflight validates the checkout and configuration without installing dependencies", (t) => {
  const runner = fixture(t);
  const wrongCheckout = runner.run("preflight", { POLLINGPOPS_TESTED_SHA: "incorrect" });
  assert.equal(wrongCheckout.status, 2);
  assert.match(wrongCheckout.stderr, /Expected checkout/);

  const outcome = runner.run("preflight");
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(runner.calls(), /promtool check config prometheus.yml/);
  assert.match(runner.calls(), /v26.10.0 scripts\/check-docker-workspace-deps.mjs/);
  assert.doesNotMatch(runner.calls(), /pnpm/);
  assert.deepEqual(runner.junitSteps(), ["ci-runtime-tests"]);
  assert.match(runner.junit("ci-runtime-tests", "node"), /name="node-test"/);
});

test("documentation changes validate readiness without installing packages", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["docs"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(runner.calls(), /node|check-release-readiness/);
  assert.doesNotMatch(runner.calls(), /pnpm install|test:e2e|scripts\/build\/browser/);
});

test("writes completion markers on a separate line after unterminated command output", (t) => {
  const outcome = fixture(t).run("preflight", { UNTERMINATED_LOG: "yes" });
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(
    outcome.stdout,
    /^fixture diagnostic without a final newline\ndocker-context completed in \d+s \(exit 0\)$/m,
  );
});

test("backend checks run the API suite once with services and never start browsers", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["server"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  const calls = runner.calls();
  assert.match(
    calls,
    /db=postgresql:\/\/openround:test-only@postgres.*redis=redis:\/\/valkey:6379 .*pnpm --filter @openround\/server test/,
  );
  assert.equal(calls.match(/pnpm --filter @openround\/server test /g)?.length, 1);
  assert.doesNotMatch(calls, /test:e2e|scripts\/build\/browser|@openround\/db test|pnpm build:web/);
});

test("a failed PR check records its result and skips the remaining checks", (t) => {
  const runner = fixture(t);
  const outcome = runner.run(
    "pr",
    { FAIL_CHECK: "--filter @openround/server test --testTimeout=30000 --hookTimeout=60000" },
    ["server", "core-smoke", "beta-smoke"],
  );
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(runner.steps(), /server-tests\t1\n$/);
  assert.match(runner.junit("server-tests", "vitest"), /<failure message="fixture failure"\/>/);
  assert.doesNotMatch(runner.calls(), /pnpm build:server|scripts\/build\/browser|test:e2e/);
});

test("a UI smoke plan builds one role and runs selected journeys without services", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["web", "beta-smoke"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  const calls = runner.calls();
  assert.match(calls, /pnpm exec turbo run lint typecheck .*--filter=@openround\/web/);
  assert.match(calls, /scripts\/build\/browser.mjs build beta/);
  assert.match(calls, /pnpm test:e2e:beta --project=chromium-beta .*workspace-navigation.spec.ts/);
  assert.doesNotMatch(calls, /scripts\/build\/browser.mjs build core|postgresql:\/\/|firefox-beta/);
});

test("a changed beta spec runs on desktop and mobile with one build and retains source smoke", (t) => {
  const runner = fixture(t, ["tests/beta-e2e/round-brief-generation.spec.ts"]);
  const outcome = runner.run("pr", {}, ["web", "beta-smoke", "beta-specs"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  const calls = runner.calls();
  assert.equal(calls.match(/scripts\/build\/browser\.mjs build beta/g)?.length, 1);
  assert.equal(calls.match(/pnpm test:e2e:beta --project=/g)?.length, 3);
  assert.match(calls, /pnpm test:e2e:beta --project=chromium-beta .*workspace-navigation.spec.ts/);
  for (const project of ["chromium-beta", "chromium-beta-mobile"]) {
    assert.ok(
      calls
        .split("\n")
        .some(
          (line) =>
            line.includes(`authoring=true pnpm test:e2e:beta --project=${project} `) &&
            line.includes("tests/beta-e2e/round-brief-generation[.]spec[.]ts$"),
        ),
      project,
    );
  }
  assert.doesNotMatch(calls, /presentation-translation|presentation-text-assistance|firefox-beta/);
  for (const step of ["chromium-beta-smoke", "chromium-beta-main", "chromium-beta-mobile-main"]) {
    assert.match(runner.junit(step, "playwright"), /<skipped\/>/);
  }
});

test("focused beta specs keep specialist browser environments", (t) => {
  const visualSpecs = [
    "option-b-localized-visual-import",
    "presentation-advanced-interactions",
    "presentation-interaction-map",
    "presentation-private-sharing",
    "private-presentation-templates",
  ];
  const runner = fixture(t, [
    "tests/beta-e2e/presentation-question-suggestions.spec.ts",
    "tests/beta-e2e/presentation-text-assistance.spec.ts",
    ...visualSpecs.map((file) => `tests/beta-e2e/${file}.spec.ts`),
  ]);
  const outcome = runner.run("pr", {}, ["beta-specs"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  const calls = runner.calls();
  assert.equal(calls.match(/pnpm test:e2e:beta --project=/g)?.length, 8);
  const visualCalls = calls
    .split("\n")
    .filter((line) => line.includes("visual=true authoring= pnpm test:e2e:beta"));
  assert.equal(visualCalls.length, 2);
  for (const line of visualCalls)
    for (const file of visualSpecs) assert.ok(line.includes(`/${file}[.]spec[.]ts$`), line);
  assert.equal(
    calls.match(/visual= authoring=true pnpm test:e2e:beta.*question-suggestions/g)?.length,
    2,
  );
  assert.equal(calls.match(/pnpm test:e2e:beta.*text-assistance/g)?.length, 4);
  assert.doesNotMatch(
    calls,
    /workspace-navigation|presentation-translation|presentation-visual-import|presentation-static-export/,
  );
});

test("a focused spec is covered even when it has tests on mobile only", (t) => {
  const runner = fixture(t, ["tests/beta-e2e/mobile-only.spec.ts"], {
    mobileOnlySpec: "mobile-only.spec.ts",
  });
  const outcome = runner.run("pr", {}, ["beta-specs"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(runner.steps(), /beta-spec-coverage\t0\n/);
});

test("a changed cited Survey spec runs only with the synthetic source fixture", (t) => {
  const source = "tests/beta-e2e/survey-source-brief.spec.ts";
  const ordinary = "tests/beta-e2e/survey-reviewed-brief.spec.ts";
  const runner = fixture(t, [source, ordinary]);
  const outcome = runner.run(
    "pr",
    {
      BETA_E2E_SURVEY_SOURCE: "true",
      DATABASE_URL: "synthetic-database",
      REDIS_URL: "synthetic-redis",
    },
    ["beta-smoke", "beta-specs"],
  );
  assert.equal(outcome.status, 0, outcome.stdout);
  const browserCalls = runner
    .calls()
    .split("\n")
    .filter((line) => line.includes("pnpm test:e2e:beta"));
  const sourceCalls = browserCalls.filter((line) =>
    line.includes("/survey-source-brief[.]spec[.]ts$"),
  );
  assert.equal(sourceCalls.length, 1);
  assert.match(
    sourceCalls[0],
    / db= restricted=.* app-redis= survey-source=true .*--project=chromium-beta-mobile /,
  );
  for (const line of browserCalls.filter((line) => !sourceCalls.includes(line)))
    assert.match(line, / survey-source=false /);
  assert.match(runner.steps(), /^chromium-beta-mobile-survey-source\t0$/m);
  assert.match(runner.steps(), /^beta-spec-coverage\t0$/m);
  assert.match(runner.junit("chromium-beta-mobile-survey-source", "playwright"), /<testcase/);
});

test("a changed cited Idea Board spec runs only with the synthetic source fixture", (t) => {
  const source = "tests/beta-e2e/idea-board-source-brief.spec.ts";
  const runner = fixture(t, [source, "tests/beta-e2e/idea-board-reviewed-brief.spec.ts"]);
  const outcome = runner.run(
    "pr",
    {
      BETA_E2E_IDEA_BOARD_SOURCE: "true",
      DATABASE_URL: "synthetic-database",
      REDIS_URL: "synthetic-redis",
    },
    ["beta-smoke", "beta-specs"],
  );
  assert.equal(outcome.status, 0, outcome.stdout);
  const browserCalls = runner
    .calls()
    .split("\n")
    .filter((line) => line.includes("pnpm test:e2e:beta"));
  const sourceCalls = browserCalls.filter((line) =>
    line.includes("/idea-board-source-brief[.]spec[.]ts$"),
  );
  assert.equal(sourceCalls.length, 1);
  assert.match(
    sourceCalls[0],
    / db= restricted=.* app-redis= .*board-source=true .*--project=chromium-beta-mobile /,
  );
  for (const line of browserCalls.filter((line) => !sourceCalls.includes(line)))
    assert.match(line, / board-source=false /);
  assert.match(runner.steps(), /^chromium-beta-mobile-board-source\t0$/m);
  assert.match(runner.steps(), /^beta-spec-coverage\t0$/m);
});

test("a fully skipped focused spec fails even when another spec and smoke run", (t) => {
  const runner = fixture(t, ["tests/beta-e2e/covered.spec.ts", "tests/beta-e2e/skipped.spec.ts"], {
    skippedSpec: "skipped.spec.ts",
  });
  const outcome = runner.run("pr", {}, ["beta-smoke", "beta-specs"]);
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(
    outcome.stdout,
    /No beta tests executed for selected spec: tests\/beta-e2e\/skipped\.spec\.ts/,
  );
  assert.match(runner.steps(), /chromium-beta-smoke\t0\n/);
  assert.match(runner.steps(), /beta-spec-coverage\t1\n/);
});

test("a focused beta plan fails when no changed spec can be recovered", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["beta-specs"]);
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(outcome.stderr, /No changed beta specs/);
  assert.doesNotMatch(runner.calls(), /scripts\/build\/browser\.mjs build beta|test:e2e/);
});

test("rejects unsupported PR lanes instead of reporting success", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["unknown"]);
  assert.equal(outcome.status, 2, outcome.stderr);
});

test("full checks retain failures and run every browser fixture separately", (t) => {
  const runner = fixture(t, ["tests/beta-e2e/survey-source-brief.spec.ts"]);
  const outcome = runner.run("full", { FAIL_CHECK: "audit --audit-level low" });
  assert.equal(outcome.status, 1, outcome.stderr);
  const calls = runner.calls();
  assert.match(calls, /v26.10.0 CI=true workers=1 .*pnpm exec turbo run test/);
  assert.match(calls, /v22.13.0 .*db=postgresql:\/\/openround:test-only@postgres.*pnpm .* migrate/);
  assert.equal(calls.match(/pnpm --filter @openround\/db migrate/g)?.length, 2);
  assert.match(
    calls,
    /v22.13.0 .*restricted=postgresql:\/\/openround_test_app:.*pnpm --filter @openround\/db test /,
  );
  assert.match(calls, /redis=redis:\/\/valkey:6379 .*pnpm --filter @openround\/server test /);
  assert.match(
    calls,
    /pnpm exec turbo run test --concurrency=2 --filter=!@openround\/db --filter=!@openround\/server/,
  );
  assert.match(calls, /v22.13.0 scripts\/build\/browser.mjs build core/);
  assert.match(calls, /v26.10.0 scripts\/build\/browser.mjs build beta/);
  assert.equal(calls.match(/pnpm test:e2e --project=/g)?.length, 4);
  assert.equal(calls.match(/pnpm test:e2e:beta --project=/g)?.length, 26);
  assert.equal(calls.match(/visual=true authoring= pnpm test:e2e:beta/g)?.length, 4);
  assert.equal(calls.match(/visual= authoring=true pnpm test:e2e:beta/g)?.length, 20);
  for (const project of ["chromium-beta-mobile", "webkit-beta-mobile"])
    assert.ok(
      calls
        .split("\n")
        .some(
          (line) =>
            line.includes("survey-source=true ") &&
            line.includes(`--project=${project} `) &&
            line.includes("/survey-source-brief[.]spec[.]ts$"),
        ),
      project,
    );
  assert.equal(runner.diagnostics("webkit-beta-mobile-visual-import"), "{}\n");
  assert.match(runner.steps(), /dependency-audit\t1\n/);
  assert.match(runner.steps(), /third-party-notices\t0\n/);
  assert.match(runner.junit("package-tests", "packages_contracts"), /name="contracts"/);
  assert.match(runner.junit("package-tests", "packages_game-engine"), /name="game-engine"/);
  assert.match(runner.junit("postgres-tests", "vitest"), /name="vitest"/);
  assert.match(runner.junit("server-tests", "vitest"), /name="vitest"/);
  assert.match(runner.junit("smoke-support", "vitest"), /name="vitest"/);
  assert.match(runner.junit("prometheus-alerts", "promtool"), /name="prometheus-rule"/);
  assert.match(
    runner.junit("alert-routes-example", "amtool"),
    /name="severity=page routes to paging"/,
  );
  assert.match(
    runner.junit("alert-routes-single-vm", "amtool"),
    /name="severity=ticket routes to tickets"/,
  );
  for (const step of runner
    .steps()
    .split("\n")
    .map((line) => line.split("\t")[0])) {
    if (
      /^(core|chromium-beta|firefox-beta|webkit-beta-mobile)-/.test(step) &&
      !step.endsWith("-build")
    ) {
      assert.match(runner.junit(step, "playwright"), /name="playwright"/);
    }
  }
  assert.doesNotMatch(runner.junitSteps().join("\n"), /application-build|dependency-audit|tracing/);
});

test("support checks retain the console reporter and record their test cases", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["support"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(runner.calls(), /--test .*--test-reporter=spec .*--test-reporter=junit/);
  assert.match(runner.junit("ci-runtime-tests", "node"), /name="node-test"/);
  assert.match(runner.junit("smoke-support", "vitest"), /name="vitest"/);
});

test("a missing package report fails the step and previous reports are not reused", (t) => {
  const runner = fixture(t);
  assert.equal(runner.run("pr", {}, ["web", "beta-smoke"]).status, 0);
  const outcome = runner.run("pr", { OMIT_PACKAGE_JUNIT: "game-engine" }, ["web", "beta-smoke"]);
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(outcome.stdout, /Missing.*JUnit.*packages\/game-engine/);
  assert.match(runner.steps(), /package-tests\t1\n$/);
  assert.match(runner.junit("package-tests", "packages_contracts"), /name="contracts"/);
  assert.throws(() => runner.junit("package-tests", "packages_game-engine"), { code: "ENOENT" });
  assert.throws(() => runner.junit("chromium-beta-smoke", "playwright"), { code: "ENOENT" });
});

test("a missing direct reporter file fails a successful command", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", { OMIT_JUNIT: "playwright.xml" }, ["beta-smoke"]);
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(outcome.stdout, /Missing.*JUnit.*playwright\.xml/);
  assert.match(runner.steps(), /chromium-beta-smoke\t1\n$/);
});

test("a failed alert receiver assertion records only the routes actually tested", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", { FAIL_ALERT_ROUTE: "warning" }, ["infra"]);
  assert.equal(outcome.status, 1, outcome.stderr);
  const report = runner.junit("alert-routes-example", "amtool");
  assert.match(report, /name="severity=page routes to paging"/);
  assert.match(report, /name="severity=warning routes to warnings">\s*<failure/);
  assert.doesNotMatch(report, /severity=ticket/);
  assert.match(runner.steps(), /alert-routes-example\t1\n$/);
});

test("a failed production build skips its dependents and keeps other lanes running", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("full", { FAIL_BUILD: "core" });
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(runner.steps(), /core-build\t1\n/);
  assert.doesNotMatch(runner.steps(), /core-chromium\t/);
  assert.match(runner.steps(), /core-business\t0\n/);
  assert.match(runner.steps(), /beta-build\t0\n/);
  assert.match(runner.steps(), /third-party-notices\t0\n/);
});
