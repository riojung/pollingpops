#!/usr/bin/env bash
set -euo pipefail

# Run this from a trusted Polling Pops checkout in the logged-in macOS user's session.
umask 077

polling=
controller_only=false
agent_coordinator=false
for argument in "$@"; do
  case "$argument" in
    --enable-polling) polling=enable ;;
    --disable-polling) polling=disable ;;
    --controller-only) controller_only=true ;;
    --agent-coordinator) agent_coordinator=true ;;
    *) printf 'Usage: %s [--enable-polling | --disable-polling] [--controller-only | --agent-coordinator]\n' "$0" >&2; exit 2 ;;
  esac
done

if [[ "$(uname -s)" != Darwin || "$(id -u)" == 0 ]]; then
  printf 'Run this script as your logged-in macOS user.\n' >&2
  exit 1
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ci_home="$HOME/Library/Application Support/PollingPops/Jenkins"
jenkins_url=http://127.0.0.1:8181
build_job_url="$jenkins_url/job/polling-pops-ci"
scan_job_url="$jenkins_url/job/polling-pops-pr-scan"
jenkins_user=polling-pops-admin
label=local.pollingpops.jenkins
domain="gui/$(id -u)"
service="$domain/$label"
plist="$HOME/Library/LaunchAgents/$label.plist"
marker="$ci_home/scanner-enabled"
coordinator_label="$label.coordinator"
coordinator_service="$domain/$coordinator_label"
coordinator_plist="$HOME/Library/LaunchAgents/$coordinator_label.plist"
assigned_node=
controller_executors=2
if [[ -f "$ci_home/agent-jobs-enabled" && ! -L "$ci_home/agent-jobs-enabled" ]]; then
  assigned_node=pollingpops-colima
  if [[ -f "$ci_home/controller-executors-disabled" && ! -L "$ci_home/controller-executors-disabled" ]]; then
    controller_executors=0
  fi
fi

brew_prefix="$(brew --prefix)"
java="$brew_prefix/opt/openjdk@25/bin/java"
war="$brew_prefix/opt/jenkins-lts/libexec/jenkins.war"
if [[ ! -x "$java" || ! -r "$war" ]]; then
  printf 'Install Jenkins LTS and Java 25 with brew install jenkins-lts openjdk@25.\n' >&2
  exit 1
fi
if ! launchctl print "$domain" >/dev/null 2>&1; then
  printf 'The macOS login launchd session is unavailable.\n' >&2
  exit 1
fi
if ! launchctl print "$service" >/dev/null 2>&1 &&
  /usr/sbin/lsof -nP -iTCP:8181 -sTCP:LISTEN >/dev/null 2>&1; then
  printf 'Port 8181 is already in use.\n' >&2
  exit 1
fi
if [[ "$controller_only" == true && ( "$polling" == enable || "$agent_coordinator" == true ) ]]; then
  printf 'Install the trusted job scripts before enabling polling or the agent coordinator.\n' >&2
  exit 2
fi
if [[ "$controller_only" == false && ( -f "$coordinator_plist" || -n "$assigned_node" ) ]]; then
  agent_coordinator=true
fi
if [[ "$agent_coordinator" == true && ! -x "$brew_prefix/bin/node" ]]; then
  printf 'Install Node.js on the Mac before setting up the agent coordinator.\n' >&2
  exit 1
fi

mkdir -p "$ci_home/init.groovy.d" "$ci_home/logs" "$ci_home/tmp" "$HOME/Library/LaunchAgents"
chmod 700 "$ci_home" "$ci_home/init.groovy.d" "$ci_home/logs" "$ci_home/tmp"
staging="$(mktemp -d "$ci_home/.setup.XXXXXXXX")"
quieted=false
cleanup() {
  if [[ "$quieted" == true ]]; then
    jenkins_api --request POST "$jenkins_url/cancelQuietDown" >/dev/null ||
      printf 'Could not resume the Jenkins queue after setup. Check Manage Jenkins.\n' >&2
  fi
  rm -rf -- "$staging"
}
trap cleanup EXIT
pipeline_changed=false
runtime_changed=false
coordinator_changed=false

if [[ "$controller_only" == false ]]; then
  runtime_files=(
    jenkins-pr.mjs jenkins-plan.mjs jenkins-worker.sh jenkins-worker.Dockerfile
    jenkins-checks.sh jenkins-beta-coverage.mjs jenkins-pipeline.groovy
    jenkins-pipeline-events.mjs jenkins-junit-import.py
    jenkins-agent-coordinator.mjs jenkins-agent-client.mjs
  )
  if ! cmp -s "$script_dir/jenkins-pipeline.groovy" "$ci_home/runtime/jenkins-pipeline.groovy"; then
    pipeline_changed=true
  fi
  mkdir "$staging/runtime"
  for file in "${runtime_files[@]}"; do
    install -m 700 "$script_dir/$file" "$staging/runtime/$file"
  done
  digest="$(cd "$staging/runtime" && shasum -a 256 "${runtime_files[@]}" | shasum -a 256 | cut -d ' ' -f 1)"
  runtime_version="runtime-$digest"
  if [[ "$(readlink "$ci_home/runtime" || true)" != "$runtime_version" ]]; then
    runtime_changed=true
  fi
  ln -s "$runtime_version" "$staging/runtime-link"
  pipeline_definition="$staging/runtime/jenkins-pipeline.groovy"
fi

if [[ ! -s "$ci_home/admin.password" ]]; then
  /usr/bin/openssl rand -hex 32 > "$staging/admin.password"
  mv "$staging/admin.password" "$ci_home/admin.password"
fi
chmod 600 "$ci_home/admin.password"
if [[ -f "$ci_home/api.token" ]]; then
  chmod 600 "$ci_home/api.token"
fi

# Pass only the expected environment to the controller and its child processes.
launch_path="$brew_prefix/bin:$brew_prefix/sbin:/usr/bin:/bin:/usr/sbin:/sbin"
/usr/bin/python3 - "$staging/launch-agent.plist" "$label" "$ci_home" "$java" "$war" "$launch_path" "$HOME" "$(id -un)" "$jenkins_url" "$jenkins_user" <<'PY'
import plistlib
import sys

target, label, ci_home, java, war, path, home, account, url, user = sys.argv[1:]
configuration = {
    "Label": label,
    "ProgramArguments": [
        "/usr/bin/env",
        "-i",
        f"HOME={home}",
        f"USER={account}",
        f"LOGNAME={account}",
        f"PATH={path}",
        f"TMPDIR={ci_home}/tmp/",
        "GH_PROMPT_DISABLED=1",
        f"JENKINS_HOME={ci_home}",
        f"POLLINGPOPS_CI_HOME={ci_home}",
        f"POLLINGPOPS_JENKINS_URL={url}",
        f"POLLINGPOPS_JENKINS_USER={user}",
        "POLLINGPOPS_DOCKER_CONTEXT=colima-pollingpops-ci",
        java,
        "-Djenkins.install.runSetupWizard=false",
        "-jar",
        war,
        "--httpListenAddress=127.0.0.1",
        "--httpPort=8181",
    ],
    "WorkingDirectory": ci_home,
    "StandardOutPath": f"{ci_home}/logs/jenkins.log",
    "StandardErrorPath": f"{ci_home}/logs/jenkins.log",
    "RunAtLoad": True,
    "KeepAlive": True,
    "ThrottleInterval": 15,
    "Umask": 0o077,
}
with open(target, "wb") as plist:
    plistlib.dump(configuration, plist)
PY
plutil -lint "$staging/launch-agent.plist" >/dev/null

if [[ "$agent_coordinator" == true ]]; then
  /usr/bin/python3 - "$staging/launch-agent.plist" "$staging/coordinator.plist" "$coordinator_label" "$brew_prefix/bin/node" "$ci_home" "$java" <<'PY'
import plistlib
import sys

source, target, label, node, ci_home, java = sys.argv[1:]
with open(source, "rb") as stream:
    configuration = plistlib.load(stream)
arguments = configuration["ProgramArguments"]
environment = [
    argument for argument in arguments[2:arguments.index(java)]
    if not argument.startswith("POLLINGPOPS_DOCKER_CONTEXT=")
]
log = f"{ci_home}/logs/agent-coordinator.log"
configuration.update(
    Label=label,
    ProgramArguments=[
        "/usr/bin/env", "-i", *environment,
        f"POLLINGPOPS_AGENT_SOCKET={ci_home}/agent-bridge.sock",
        node, f"{ci_home}/runtime/jenkins-agent-coordinator.mjs",
    ],
    StandardOutPath=log,
    StandardErrorPath=log,
)
with open(target, "wb") as stream:
    plistlib.dump(configuration, stream)
PY
  plutil -lint "$staging/coordinator.plist" >/dev/null
  if ! cmp -s "$staging/coordinator.plist" "$coordinator_plist"; then
    coordinator_changed=true
  fi
fi

restart=$pipeline_changed
init_hook="$ci_home/init.groovy.d/10-polling-pops.groovy"
if ! cmp -s "$script_dir/jenkins-init.groovy" "$init_hook" ||
  ! cmp -s "$staging/launch-agent.plist" "$plist" ||
  [[ ( "$polling" == enable && ! -f "$marker" ) || ( "$polling" == disable && -f "$marker" ) ]]; then
  restart=true
fi

replace_if_changed() {
  local source="$1" target="$2"
  if ! cmp -s "$source" "$target"; then
    install -m 600 "$source" "$staging/replacement"
    mv -f "$staging/replacement" "$target"
  fi
}

# Pass credentials on standard input and restrict requests to the local controller.
jenkins_api() {
  local token
  [[ -s "$ci_home/api.token" ]] || return 1
  token="$(<"$ci_home/api.token")"
  curl --config - --noproxy 127.0.0.1 --globoff --silent --fail --fail-early --max-time 3 "$@" <<EOF
user = "$jenkins_user:$token"
EOF
}

jenkins_pipeline_ready() {
  jenkins_api "$build_job_url/config.xml" |
    /usr/bin/python3 -c '
import sys
from pathlib import Path
from xml.etree import ElementTree

limit = 1024 * 1024
config = sys.stdin.buffer.read(limit + 1)
if len(config) > limit:
    sys.exit(1)

try:
    config = config.decode("utf-8")
    if "<!DOCTYPE" in config:
        sys.exit(1)
    job = ElementTree.fromstring(config)
    script = Path(sys.argv[1]).read_bytes().decode("utf-8")
except (ElementTree.ParseError, OSError, UnicodeError):
    sys.exit(1)

definition = job.find("definition")
matches = (
    job.tag == "flow-definition"
    and definition is not None
    and definition.get("class") == "org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition"
    and definition.findtext("sandbox") == "false"
    and definition.findtext("script") == script
)
sys.exit(0 if matches else 1)
' "$pipeline_definition"
}

jenkins_routing_ready() {
  jenkins_api "$scan_job_url/config.xml" > "$staging/scanner.xml" &&
    jenkins_api "$jenkins_url/computer/api/json?tree=computer[numExecutors]" > "$staging/computers.json" &&
    /usr/bin/python3 - "$staging" "$assigned_node" "$controller_executors" <<'PY'
import json
import sys
from pathlib import Path
from xml.etree import ElementTree

directory, assigned_node, executors = sys.argv[1:]
root = Path(directory)
try:
    xml = (root / "scanner.xml").read_text()
    if "<!DOCTYPE" in xml:
        sys.exit(1)
    scanner = ElementTree.fromstring(xml)
    computers = json.loads((root / "computers.json").read_text())["computer"]
    builtin = [node for node in computers if node["_class"] == "hudson.model.Hudson$MasterComputer"]
    executable = (
        "/opt/pollingpops-jenkins/runtime/jenkins-agent-client.mjs"
        if assigned_node else '"$POLLINGPOPS_CI_HOME/runtime/jenkins-pr.mjs"'
    )
    expected_command = f"#!/bin/sh\nset -eu\nexec node {executable} scan\n"
    builders = scanner.findall("builders/*")
    matches = (
        scanner.tag == "project"
        and scanner.findtext("canRoam") == "false"
        and (scanner.findtext("assignedNode") or "") == assigned_node
        and len(builders) == 1
        and builders[0].tag == "hudson.tasks.Shell"
        and builders[0].findtext("command") == expected_command
        and len(builtin) == 1
        and builtin[0]["numExecutors"] == int(executors)
    )
except (ValueError, ElementTree.ParseError, OSError, KeyError, TypeError):
    sys.exit(1)
sys.exit(0 if matches else 1)
PY
}

jenkins_idle() {
  jenkins_api "$jenkins_url/computer/api/json?tree=computer[executors[currentExecutable[number]],oneOffExecutors[currentExecutable[number]]]" |
    /usr/bin/python3 -c '
import json
import sys

try:
    computers = json.load(sys.stdin)["computer"]
    idle = bool(computers) and all(
        slot.get("currentExecutable") is None
        for computer in computers
        for key in ("executors", "oneOffExecutors")
        for slot in computer[key]
    )
except (ValueError, AttributeError, KeyError, TypeError):
    sys.exit(1)
sys.exit(0 if idle else 1)
'
}

# An interrupted setup or a marker change can leave the loaded jobs out of sync.
if [[ "$controller_only" == false && "$restart" == false ]] &&
  jenkins_api "$build_job_url/api/json?tree=name" >/dev/null &&
  { ! jenkins_pipeline_ready || ! jenkins_routing_ready; }; then
  restart=true
fi

if [[ "$restart" == true || "$runtime_changed" == true || "$coordinator_changed" == true ]] &&
  launchctl print "$service" >/dev/null 2>&1; then
  if ! quieting_down="$(jenkins_api "$jenkins_url/api/json?tree=quietingDown" |
    /usr/bin/python3 -c '
import json
import sys
try:
    quieting = json.load(sys.stdin)["quietingDown"]
except (ValueError, KeyError, TypeError):
    sys.exit(1)
if type(quieting) is not bool:
    sys.exit(1)
print("true" if quieting else "false")
')"; then
    printf 'Could not verify Jenkins queue state. Wait for it to become available and rerun setup.\n' >&2
    exit 1
  fi
  if ! jenkins_idle; then
    printf 'Jenkins has running work or its executors are unavailable. Let the work finish and rerun setup.\n' >&2
    exit 1
  fi
  if [[ "$quieting_down" == false ]]; then
    # Stop new builds from taking an executor between the idle check and activation.
    quieted=true
    trap 'exit 130' INT
    trap 'exit 143' TERM
    jenkins_api --request POST "$jenkins_url/quietDown?message=Applying+Polling+Pops+CI+configuration" >/dev/null
    if ! jenkins_idle; then
      printf 'A Jenkins build started while preparing setup. Let it finish and rerun setup.\n' >&2
      exit 1
    fi
  fi
fi

if [[ "$controller_only" == false ]]; then
  if [[ ! -d "$ci_home/$runtime_version" ]]; then
    mv "$staging/runtime" "$ci_home/$runtime_version"
  fi
  if [[ "$runtime_changed" == true ]]; then
    /usr/bin/python3 -c 'import os, sys; os.replace(*sys.argv[1:])' "$staging/runtime-link" "$ci_home/runtime"
  fi
  pipeline_definition="$ci_home/$runtime_version/jenkins-pipeline.groovy"
fi

replace_if_changed "$script_dir/jenkins-init.groovy" "$init_hook"
replace_if_changed "$staging/launch-agent.plist" "$plist"
case "$polling" in
  enable) if [[ ! -f "$marker" ]]; then touch "$marker"; fi ;;
  disable) if [[ -f "$marker" ]]; then rm "$marker"; fi ;;
esac

if [[ "$agent_coordinator" == true ]]; then
  if [[ "$coordinator_changed" == true ]]; then
    replace_if_changed "$staging/coordinator.plist" "$coordinator_plist"
    if launchctl print "$coordinator_service" >/dev/null 2>&1; then
      launchctl bootout "$coordinator_service"
    fi
  fi
  if ! launchctl print "$coordinator_service" >/dev/null 2>&1; then
    launchctl enable "$coordinator_service"
    launchctl bootstrap "$domain" "$coordinator_plist"
  elif [[ "$runtime_changed" == true ]]; then
    launchctl kickstart -k "$coordinator_service"
  fi
fi

if [[ "$restart" == true ]] && launchctl print "$service" >/dev/null 2>&1; then
  launchctl bootout "$service"
  quieted=false
  for ((attempt = 0; attempt < 15; attempt++)); do
    if ! launchctl print "$service" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  launchctl enable "$service"
  launchctl bootstrap "$domain" "$plist"
elif ! launchctl print "$service" >/dev/null 2>&1; then
  launchctl enable "$service"
  launchctl bootstrap "$domain" "$plist"
fi

jenkins_api_ready() {
  jenkins_api \
    "$scan_job_url/api/json" \
    "$build_job_url/api/json" >/dev/null
}

for ((attempt = 0; attempt < 90; attempt++)); do
  if jenkins_api_ready &&
    { [[ "$controller_only" == true ]] || { jenkins_pipeline_ready && jenkins_routing_ready; }; }; then
    printf 'Jenkins is available at %s as %s.\n' "$jenkins_url" "$jenkins_user"
    printf 'Local password: %s/admin.password\n' "$ci_home"
    printf 'Local API token: %s/api.token\n' "$ci_home"
    if [[ -f "$marker" ]]; then
      printf 'Pull request polling is enabled.\n'
    else
      printf 'Pull request polling is disabled.\n'
    fi
    exit 0
  fi
  sleep 1
done

if jenkins_api_ready && [[ "$controller_only" == false ]]; then
  printf 'Jenkins is running but has not loaded the trusted Pipeline definition or requested agent routing. Verify that Pipeline and JUnit are active and see %s/logs/jenkins.log.\n' "$ci_home" >&2
else
  printf 'Jenkins did not expose both authenticated jobs. See %s/logs/jenkins.log.\n' "$ci_home" >&2
fi
exit 1
