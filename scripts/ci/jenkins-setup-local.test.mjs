import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { URL } from "node:url";

const originalPipeline = "echo 'first stage'\n";
const newPipeline = "echo 'second stage <&> ✓'\n";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pollingpops-jenkins-setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const ciHome = join(home, "Library", "Application Support", "PollingPops", "Jenkins");
  const scripts = join(root, "scripts");
  const tools = join(root, "tools");
  const brew = join(root, "brew");
  const java = join(brew, "opt", "openjdk@25", "bin");
  const jenkins = join(brew, "opt", "jenkins-lts", "libexec");
  mkdirSync(ciHome, { recursive: true });
  mkdirSync(java, { recursive: true });
  mkdirSync(jenkins, { recursive: true });
  mkdirSync(join(brew, "bin"), { recursive: true });
  mkdirSync(tools);
  cpSync(new URL("./", import.meta.url), scripts, { recursive: true });
  writeFileSync(join(java, "java"), "", { mode: 0o700 });
  writeFileSync(join(brew, "bin", "node"), "", { mode: 0o700 });
  writeFileSync(join(jenkins, "jenkins.war"), "");
  writeFileSync(join(ciHome, "api.token"), "test-token\n");
  writeFileSync(join(root, "controller-running"), "");
  writeFileSync(join(root, "loaded-label"), "");
  writeFileSync(join(root, "loaded-executors"), "2");
  writeFileSync(join(root, "restarts"), "");
  writeFileSync(join(root, "maintenance"), "");

  const stub = (name, script) =>
    writeFileSync(join(tools, name), `#!/usr/bin/env bash\nset -eu\n${script}\n`, { mode: 0o700 });
  stub("uname", "printf 'Darwin\\n'");
  stub("id", 'if [[ $1 == -un ]]; then printf "tester\\n"; else printf "501\\n"; fi');
  stub("brew", '[[ $1 == --prefix ]] && printf "%s\\n" "$TEST_BREW"');
  stub("plutil", 'if [[ $INTERRUPT == 1 ]]; then kill -TERM "$PPID"; fi');
  stub("sleep", "exit 0");
  stub(
    "launchctl",
    String.raw`
case "$1" in
  print)
    if [[ $2 == *.coordinator ]]; then
      [[ -f "$TEST_ROOT/coordinator-running" ]]
    else
      [[ $2 == gui/501 || -f "$TEST_ROOT/controller-running" ]]
    fi ;;
  bootout)
    if [[ $2 == *.coordinator ]]; then
      rm "$TEST_ROOT/coordinator-running"
    else
      rm "$TEST_ROOT/controller-running"
    fi ;;
  enable) ;;
  kickstart) [[ $3 == *.coordinator ]] ;;
  bootstrap)
    if [[ $3 == *.coordinator.plist ]]; then
      touch "$TEST_ROOT/coordinator-running"
      exit 0
    fi
    touch "$TEST_ROOT/controller-running"
    rm -f "$TEST_ROOT/quiet" "$TEST_ROOT/wrong-scanner-command"
    printf 'restart\n' >> "$TEST_ROOT/restarts"
    if [[ $LOAD_PIPELINE == 1 ]]; then
      cp "$TEST_CI_HOME/runtime/jenkins-pipeline.groovy" "$TEST_ROOT/loaded-pipeline"
    fi
    : > "$TEST_ROOT/loaded-label"
    printf 2 > "$TEST_ROOT/loaded-executors"
    if [[ -f "$TEST_CI_HOME/agent-jobs-enabled" ]]; then
      printf pollingpops-colima > "$TEST_ROOT/loaded-label"
      if [[ -f "$TEST_CI_HOME/controller-executors-disabled" ]]; then
        printf 0 > "$TEST_ROOT/loaded-executors"
      fi
    fi ;;
  *) exit 2 ;;
esac
`,
  );
  stub(
    "curl",
    String.raw`
cat >/dev/null
[[ -f "$TEST_ROOT/controller-running" ]]
for arg in "$@"; do
  case "$arg" in
    */quietDown\?*)
      touch "$TEST_ROOT/quiet"
      printf 'quiet\n' >> "$TEST_ROOT/maintenance" ;;
    */cancelQuietDown)
      rm -f "$TEST_ROOT/quiet"
      printf 'resume\n' >> "$TEST_ROOT/maintenance" ;;
    */api/json\?tree=quietingDown)
      if [[ -f "$TEST_ROOT/quiet" ]]; then
        printf '{"quietingDown":true}\n'
      else
        printf '{"quietingDown":false}\n'
      fi ;;
    */computer/api/json*oneOffExecutors*)
      if [[ $BUSY == 1 || ( $RACE == 1 && -f "$TEST_ROOT/quiet" ) ]]; then
        printf '{"computer":[{"executors":[{"currentExecutable":{"number":9}}],"oneOffExecutors":[]}]}\n'
      else
        printf '{"computer":[{"executors":[],"oneOffExecutors":[]}]}\n'
      fi ;;
    */computer/api/json*numExecutors*)
      printf '{"computer":[{"_class":"hudson.model.Hudson$MasterComputer","numExecutors":%s}]}\n' "$(<"$TEST_ROOT/loaded-executors")" ;;
    */api/json*) printf '{"_class":"org.jenkinsci.plugins.workflow.job.WorkflowJob"}\n' ;;
    */job/polling-pops-pr-scan/config.xml)
      assigned="$(<"$TEST_ROOT/loaded-label")"
      executable='"$POLLINGPOPS_CI_HOME/runtime/jenkins-pr.mjs"'
      if [[ -n "$assigned" ]]; then executable=/opt/pollingpops-jenkins/runtime/jenkins-agent-client.mjs; fi
      if [[ -f "$TEST_ROOT/wrong-scanner-command" ]]; then executable=/unexpected; fi
      printf '<project><canRoam>false</canRoam><assignedNode>%s</assignedNode><builders><hudson.tasks.Shell><command>#!/bin/sh\nset -eu\nexec node %s scan\n</command></hudson.tasks.Shell></builders></project>\n' "$assigned" "$executable" ;;
    */config.xml)
      printf '<flow-definition><definition class="org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition"><script>'
      sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' "$TEST_ROOT/loaded-pipeline"
      printf '</script><sandbox>false</sandbox></definition></flow-definition>\n' ;;
  esac
done
`,
  );

  const updatePipeline = (script) =>
    writeFileSync(join(scripts, "jenkins-pipeline.groovy"), script);
  function setFile(path, present) {
    if (present) writeFileSync(path, "");
    else rmSync(path, { force: true });
  }
  updatePipeline(originalPipeline);
  return {
    run({ flags = [], interrupt = false, loadPipeline = true, busy = false, race = false } = {}) {
      return spawnSync("bash", [join(scripts, "setup-jenkins-local.sh"), ...flags], {
        encoding: "utf8",
        env: {
          PATH: [tools, process.env.PATH].join(delimiter),
          HOME: home,
          TEST_BREW: brew,
          TEST_CI_HOME: ciHome,
          TEST_ROOT: root,
          INTERRUPT: String(Number(interrupt)),
          LOAD_PIPELINE: String(Number(loadPipeline)),
          BUSY: String(Number(busy)),
          RACE: String(Number(race)),
        },
        // The readiness failure exercises all 90 polls, even with sleep stubbed out.
        timeout: 120_000,
      });
    },
    updatePipeline,
    stagedPipeline: () => readFileSync(join(ciHome, "runtime", "jenkins-pipeline.groovy"), "utf8"),
    loadedPipeline: () => readFileSync(join(root, "loaded-pipeline"), "utf8"),
    setLoadedPipeline: (script) => writeFileSync(join(root, "loaded-pipeline"), script),
    setWrongScannerCommand: () => setFile(join(root, "wrong-scanner-command"), true),
    enableAgentJobs: (present) => setFile(join(ciHome, "agent-jobs-enabled"), present),
    disableControllerExecutors: (present) =>
      setFile(join(ciHome, "controller-executors-disabled"), present),
    setQuiet: (present) => setFile(join(root, "quiet"), present),
    isQuiet: () => existsSync(join(root, "quiet")),
    maintenance: () => readFileSync(join(root, "maintenance"), "utf8").trim().split("\n"),
    routing: () => ({
      label: readFileSync(join(root, "loaded-label"), "utf8"),
      executors: Number(readFileSync(join(root, "loaded-executors"), "utf8")),
    }),
    restarts: () =>
      readFileSync(join(root, "restarts"), "utf8").trim().split("\n").filter(Boolean).length,
  };
}

test("an interrupted setup leaves the active runtime unchanged and can be retried", (t) => {
  const setup = fixture(t);
  const baseline = setup.run();
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(setup.loadedPipeline(), originalPipeline);

  setup.updatePipeline(newPipeline);
  const interrupted = setup.run({ interrupt: true });
  assert.equal(interrupted.signal, "SIGTERM", interrupted.stderr);
  assert.equal(setup.stagedPipeline(), originalPipeline);
  assert.equal(setup.loadedPipeline(), originalPipeline);

  const controllerOnly = setup.run({ flags: ["--controller-only"] });
  assert.equal(controllerOnly.status, 0, controllerOnly.stderr);
  assert.equal(setup.restarts(), 1);

  const retried = setup.run();
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(setup.loadedPipeline(), newPipeline);
  assert.equal(setup.restarts(), 2);

  const unchanged = setup.run();
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.equal(setup.restarts(), 2);
});

test("reconciles a loaded Pipeline that differs from the installed runtime", (t) => {
  const setup = fixture(t);
  assert.equal(setup.run().status, 0);
  setup.setLoadedPipeline("echo old\n");
  const outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.equal(setup.loadedPipeline(), originalPipeline);
  assert.equal(setup.restarts(), 2);
});

test("reconciles a scanner shell command that does not match its label", (t) => {
  const setup = fixture(t);
  assert.equal(setup.run().status, 0);
  setup.setWrongScannerCommand();
  const outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.equal(setup.restarts(), 2);
});

test("applies each marker change even when the runtime is unchanged", (t) => {
  const setup = fixture(t);
  assert.equal(setup.run().status, 0);
  setup.disableControllerExecutors(true);
  assert.equal(setup.run().status, 0);
  assert.deepEqual(setup.routing(), { label: "", executors: 2 });
  assert.equal(setup.restarts(), 1);

  setup.disableControllerExecutors(false);
  setup.enableAgentJobs(true);
  let outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(setup.routing(), { label: "pollingpops-colima", executors: 2 });
  setup.disableControllerExecutors(true);
  outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(setup.routing(), { label: "pollingpops-colima", executors: 0 });
  assert.equal(setup.run().status, 0);
  assert.equal(setup.restarts(), 3);

  setup.disableControllerExecutors(false);
  outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(setup.routing(), { label: "pollingpops-colima", executors: 2 });
  setup.disableControllerExecutors(true);
  outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(setup.routing(), { label: "pollingpops-colima", executors: 0 });

  setup.enableAgentJobs(false);
  outcome = setup.run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(setup.routing(), { label: "", executors: 2 });
  assert.equal(setup.restarts(), 6);
});

test("leaves an externally quiet controller quiet during coordinator-only activation", (t) => {
  const setup = fixture(t);
  assert.equal(setup.run().status, 0);
  setup.setQuiet(true);
  const before = setup.maintenance();
  const outcome = setup.run({ flags: ["--agent-coordinator"] });
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.equal(setup.restarts(), 1);
  assert.equal(setup.isQuiet(), true);
  assert.deepEqual(setup.maintenance(), before);
});

test("preserves the active runtime and queue when work is running or starts during setup", (t) => {
  const setup = fixture(t);
  assert.equal(setup.run().status, 0);
  setup.updatePipeline(newPipeline);
  const busy = setup.run({ busy: true });
  assert.equal(busy.status, 1, busy.stderr);
  assert.match(busy.stderr, /has running work/);
  assert.deepEqual(setup.maintenance(), ["quiet"]);
  const race = setup.run({ race: true });
  assert.equal(race.status, 1, race.stderr);
  assert.match(race.stderr, /build started while preparing setup/);
  assert.deepEqual(setup.maintenance(), ["quiet", "quiet", "resume"]);
  assert.equal(setup.isQuiet(), false);
  assert.equal(setup.stagedPipeline(), originalPipeline);
  assert.equal(setup.loadedPipeline(), originalPipeline);
  assert.equal(setup.restarts(), 1);
});

test("setup fails if the restarted controller still has an older Pipeline definition", (t) => {
  const setup = fixture(t);
  const baseline = setup.run();
  assert.equal(baseline.status, 0, baseline.stderr);

  setup.updatePipeline(newPipeline);
  const outcome = setup.run({ loadPipeline: false });
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(outcome.stderr, /trusted Pipeline definition/);
  assert.equal(setup.loadedPipeline(), originalPipeline);
});
