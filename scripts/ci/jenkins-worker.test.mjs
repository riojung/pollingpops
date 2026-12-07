import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";

const worker = fileURLToPath(new URL("./jenkins-worker.sh", import.meta.url));
const dockerfile = new URL("./jenkins-worker.Dockerfile", import.meta.url);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pollingpops-jenkins-worker-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, "tools");
  const reports = join(root, "reports");
  const calls = join(root, "docker-calls");
  mkdirSync(tools);
  const stub = (name, script) =>
    writeFileSync(join(tools, name), `#!/usr/bin/env bash\nset -eu\n${script}\n`, { mode: 0o700 });
  stub(
    "docker",
    String.raw`
[[ $1 == --context && $2 == fake-ci ]]
shift 2
case "$1" in
  image) ;;
  build) cat >/dev/null ;;
  network) if [[ $2 == rm ]]; then printf 'network rm %s\n' "$3" >> "$CALLS"; fi ;;
  run) printf 'started %s\n' "$4" >> "$CALLS" ;;
  inspect)
    case "$3" in
      *Health.Status*) printf 'running healthy\n' ;;
      *IPAddress*) printf '172.18.0.2\n' ;;
      *ExitCode*) printf '%s\n' "$WORKER_STATUS" ;;
      *) exit 2 ;;
    esac ;;
  logs)
    printf 'logs\n' >> "$CALLS"
    printf 'Worker output\n'
    if [[ $HANG_AT == logs ]]; then exec sleep 30; fi ;;
  wait)
    printf 'wait\n' >> "$CALLS"
    if [[ $HANG_AT == wait ]]; then exec sleep 30; fi
    if [[ $HANG_AT == cleanup ]]; then
      kill -TERM "$MOCK_WORKER_PID"
      exec sleep 30
    fi
    printf '%s\n' "$WORKER_STATUS" ;;
  kill) [[ $2 == --signal && $3 == KILL ]]; printf 'kill %s\n' "$4" >> "$CALLS" ;;
  cp) printf 'copy %s\n' "$2" >> "$CALLS"; printf 'Opaque worker report\n' ;;
  rm)
    shift 3
    printf 'remove %s\n' "$*" >> "$CALLS"
    if [[ $HANG_AT == cleanup ]]; then kill -TERM "$MOCK_WORKER_PID"; fi ;;
  *) exit 2 ;;
esac
`,
  );
  stub(
    "node",
    'if [[ -n "$HANG_AT" ]]; then exec "$REAL_NODE" "$1" "$2" "$3" 2000; fi\nexec "$REAL_NODE" "$@"',
  );

  return {
    run(workerStatus, hangAt = "", mode = "full", lanes = [], ref) {
      const command = 'export MOCK_WORKER_PID=$$\nexec bash "$@"';
      const checkoutRef = ref ?? (mode === "pr" ? "refs/pull/42/merge" : "refs/heads/main");
      const args = [worker, checkoutRef, "a".repeat(40), mode, reports, ...lanes];
      return spawnSync("bash", ["-c", command, "test-worker", ...args], {
        encoding: "utf8",
        env: {
          PATH: [tools, process.env.PATH].join(delimiter),
          CALLS: calls,
          HANG_AT: hangAt,
          POLLINGPOPS_DOCKER_CONTEXT: "fake-ci",
          REAL_NODE: process.execPath,
          WORKER_STATUS: String(workerStatus),
        },
        timeout: 30_000,
      });
    },
    calls: () => readFileSync(calls, "utf8"),
    archive: () => readFileSync(join(reports, "worker-reports.tar"), "utf8"),
    reportFiles: () => readdirSync(reports),
  };
}

test("the image makes the privately staged check script readable by its worker user", () => {
  const image = readFileSync(dockerfile, "utf8");
  assert.match(image, /^COPY --chown=0:0 --chmod=0444 jenkins-checks.sh /m);
  assert.match(image, /^COPY --chown=0:0 --chmod=0444 jenkins-beta-coverage.mjs /m);
  assert.match(image, /^RUN chmod 0755 \/opt\/pollingpops$/m);
});

test("selected PR checks provision services only for backend lanes", (t) => {
  for (const lanes of [["web", "beta-smoke", "beta-specs"], ["server"], ["db"]]) {
    const runner = fixture(t);
    const outcome = runner.run(0, "", "pr", lanes);
    assert.equal(outcome.status, 0, outcome.stderr);
    const needsServices = lanes.includes("server") || lanes.includes("db");
    assert.equal(/^started .*?-postgres$/m.test(runner.calls()), needsServices);
    assert.equal(/^started .*?-valkey$/m.test(runner.calls()), needsServices);
  }
});

test("a trusted replay can select lanes on an exact main checkout", (t) => {
  const runner = fixture(t);
  const outcome = runner.run(0, "", "pr", ["beta-specs"], "refs/heads/main");
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.doesNotMatch(runner.calls(), /^started .*?-(postgres|valkey)$/m);
});

for (const hangAt of ["logs", "wait"]) {
  test(`the host stops a hung worker and saves reports when Docker ${hangAt} blocks`, (t) => {
    const runner = fixture(t);
    const outcome = runner.run(0, hangAt);
    assert.equal(outcome.status, 124, outcome.stderr);
    assert.match(outcome.stderr, /worker exceeded its .* deadline/i);
    assert.match(runner.calls(), new RegExp(`^${hangAt}$`, "m"));
    assert.equal(runner.archive(), "Opaque worker report\n");
    assert.match(
      runner.calls(),
      /kill (pollingpops-ci-\w+)-worker\ncopy \1-worker:\/reports\/\.\nremove \1-worker \1-gateway \1-postgres \1-valkey\nnetwork rm \1-net\n$/,
    );
  });
}

test("the host completes cleanup when TERM is repeated during container removal", (t) => {
  const runner = fixture(t);
  const outcome = runner.run(0, "cleanup");
  assert.equal(outcome.status, 143, outcome.stderr);
  assert.match(
    runner.calls(),
    /wait\nremove (pollingpops-ci-\w+)-worker \1-gateway \1-postgres \1-valkey\nnetwork rm \1-net\n$/,
  );
  assert.deepEqual(runner.reportFiles(), []);
});

for (const status of [0, 37, 124]) {
  test(`the host collects reports and preserves a worker exit code of ${status}`, (t) => {
    const runner = fixture(t);
    const outcome = runner.run(status);
    assert.equal(outcome.status, status, outcome.stderr);
    assert.match(outcome.stdout, /Worker output/);
    assert.equal(runner.archive(), "Opaque worker report\n");
    assert.doesNotMatch(runner.calls(), /^kill /m);
  });
}
