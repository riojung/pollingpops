import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";

const checks = fileURLToPath(new URL("./jenkins-checks.sh", import.meta.url));
const observability = fileURLToPath(new URL("../../infra/observability", import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pollingpops-jenkins-checks-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const logs = join(root, "reports");
  const tools = join(root, "tools");
  const shellCalls = join(root, "shell-calls");
  const node22 = join(root, "node22");
  const node26 = join(root, "node26");
  for (const path of [tools, node22, node26]) mkdirSync(path);
  cpSync(observability, join(root, "infra/observability"), { recursive: true });

  const stub = (directory, name, contents) =>
    writeFileSync(join(directory, name), `#!/usr/bin/env bash\nset -eu\n${contents}\n`, {
      mode: 0o700,
    });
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
else
  printf '%s %s\\n' '${version}' "$*" >> "$CALLS"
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
  printf '%s CI=%s workers=%s db=%s restricted=%s redis=%s visual=%s authoring=%s pnpm %s\n' \
    "$(node --version)" "$CI" "${"${VITEST_MAX_WORKERS:-}"}" "${"${DATABASE_URL:-}"}" \
    "${"${TEST_DATABASE_URL:-}"}" "${"${TEST_REDIS_URL:-}"}" "${"${BETA_E2E_VISUAL_IMPORTS:-}"}" \
    "${"${BETA_E2E_AUTHORING:-}"}" "$*" >> "$CALLS"
  [[ $* != "${"${FAIL_CHECK:-none}"}" ]]
fi
`,
  );
  stub(
    tools,
    "promtool",
    `
printf 'promtool %s\\n' "$*" >> "$CALLS"
[[ -f alerts.yml && -f \${!#} ]]
! grep -Eq '/etc/prometheus|/run/pollingpops|__OPENROUND_DEPLOYMENT__' "\${!#}"
`,
  );
  stub(tools, "amtool", 'printf "amtool %s\\n" "$*" >> "$CALLS"');
  stub(tools, "otelcol-contrib", 'printf "otelcol %s\\n" "$*" >> "$CALLS"');
  stub(tools, "timeout", 'shift 2; exec "$@"');
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "--quiet");
  for (const subject of ["Base", "Fixture"]) {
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
});

test("documentation changes validate readiness without installing packages", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["docs"]);
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(runner.calls(), /node|check-release-readiness/);
  assert.doesNotMatch(runner.calls(), /pnpm install|test:e2e|scripts\/build\/browser/);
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

test("rejects unsupported PR lanes instead of reporting success", (t) => {
  const runner = fixture(t);
  const outcome = runner.run("pr", {}, ["unknown"]);
  assert.equal(outcome.status, 2, outcome.stderr);
});

test("full checks retain failures and run every browser fixture separately", (t) => {
  const runner = fixture(t);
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
  assert.equal(calls.match(/pnpm test:e2e:beta --project=/g)?.length, 24);
  assert.equal(calls.match(/visual=true authoring= pnpm test:e2e:beta/g)?.length, 4);
  assert.equal(calls.match(/visual= authoring=true pnpm test:e2e:beta/g)?.length, 20);
  assert.equal(runner.diagnostics("webkit-beta-mobile-visual-import"), "{}\n");
  assert.match(runner.steps(), /dependency-audit\t1\n/);
  assert.match(runner.steps(), /third-party-notices\t0\n/);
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
