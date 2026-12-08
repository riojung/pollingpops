import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  const java = join(brew, "opt", "openjdk@21", "bin");
  const jenkins = join(brew, "opt", "jenkins-lts", "libexec");
  mkdirSync(ciHome, { recursive: true });
  mkdirSync(java, { recursive: true });
  mkdirSync(jenkins, { recursive: true });
  mkdirSync(tools);
  cpSync(new URL("./", import.meta.url), scripts, { recursive: true });
  writeFileSync(join(java, "java"), "", { mode: 0o700 });
  writeFileSync(join(jenkins, "jenkins.war"), "");
  writeFileSync(join(ciHome, "api.token"), "test-token\n");
  writeFileSync(join(root, "controller-running"), "");
  writeFileSync(join(root, "restarts"), "");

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
  print) [[ $2 == gui/501 || -f "$TEST_ROOT/controller-running" ]] ;;
  bootout) rm "$TEST_ROOT/controller-running" ;;
  enable) ;;
  bootstrap)
    touch "$TEST_ROOT/controller-running"
    printf 'restart\n' >> "$TEST_ROOT/restarts"
    if [[ $LOAD_PIPELINE == 1 ]]; then
      cp "$TEST_CI_HOME/runtime/jenkins-pipeline.groovy" "$TEST_ROOT/loaded-pipeline"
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
    */api/json*) printf '{"_class":"org.jenkinsci.plugins.workflow.job.WorkflowJob"}\n' ;;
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
  updatePipeline(originalPipeline);
  return {
    run({ flags = [], interrupt = false, loadPipeline = true } = {}) {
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
        },
        timeout: 30_000,
      });
    },
    updatePipeline,
    stagedPipeline: () => readFileSync(join(ciHome, "runtime", "jenkins-pipeline.groovy"), "utf8"),
    loadedPipeline: () => readFileSync(join(root, "loaded-pipeline"), "utf8"),
    restarts: () =>
      readFileSync(join(root, "restarts"), "utf8").trim().split("\n").filter(Boolean).length,
  };
}

test("retry reloads a Pipeline staged by an interrupted setup", (t) => {
  const setup = fixture(t);
  const baseline = setup.run();
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(setup.loadedPipeline(), originalPipeline);

  setup.updatePipeline(newPipeline);
  const interrupted = setup.run({ interrupt: true });
  assert.equal(interrupted.signal, "SIGTERM", interrupted.stderr);
  assert.equal(setup.stagedPipeline(), newPipeline);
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
