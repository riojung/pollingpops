#!/usr/bin/env bash
set -euo pipefail

# Run this from a trusted Polling Pops checkout in the logged-in macOS user's session.
umask 077

polling=
controller_only=false
for argument in "$@"; do
  case "$argument" in
    --enable-polling) polling=enable ;;
    --disable-polling) polling=disable ;;
    --controller-only) controller_only=true ;;
    *) printf 'Usage: %s [--enable-polling | --disable-polling] [--controller-only]\n' "$0" >&2; exit 2 ;;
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
jenkins_user=polling-pops-admin
label=local.pollingpops.jenkins
domain="gui/$(id -u)"
service="$domain/$label"
plist="$HOME/Library/LaunchAgents/$label.plist"
marker="$ci_home/scanner-enabled"

brew_prefix="$(brew --prefix)"
java="$brew_prefix/opt/openjdk@21/bin/java"
war="$brew_prefix/opt/jenkins-lts/libexec/jenkins.war"
if [[ ! -x "$java" || ! -r "$war" ]]; then
  printf 'Install Jenkins LTS first with brew install jenkins-lts.\n' >&2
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
if [[ "$controller_only" == true && "$polling" == enable ]]; then
  printf 'Install the trusted job scripts when enabling polling.\n' >&2
  exit 2
fi

mkdir -p "$ci_home/init.groovy.d" "$ci_home/logs" "$ci_home/tmp" "$HOME/Library/LaunchAgents"
chmod 700 "$ci_home" "$ci_home/init.groovy.d" "$ci_home/logs" "$ci_home/tmp"
staging="$(mktemp -d "$ci_home/.setup.XXXXXXXX")"
trap 'rm -rf -- "$staging"' EXIT
pipeline_changed=false

if [[ "$controller_only" == false ]]; then
  runtime_files=(
    jenkins-pr.mjs jenkins-plan.mjs jenkins-worker.sh jenkins-worker.Dockerfile
    jenkins-checks.sh jenkins-beta-coverage.mjs jenkins-pipeline.groovy
    jenkins-pipeline-events.mjs jenkins-junit-import.py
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
  if [[ ! -d "$ci_home/$runtime_version" ]]; then
    mv "$staging/runtime" "$ci_home/$runtime_version"
  fi
  ln -s "$runtime_version" "$staging/runtime-link"
  /usr/bin/python3 -c 'import os, sys; os.replace(*sys.argv[1:])' "$staging/runtime-link" "$ci_home/runtime"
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

restart=$pipeline_changed
replace_if_changed() {
  local source="$1" target="$2"
  if ! cmp -s "$source" "$target"; then
    install -m 600 "$source" "$staging/replacement"
    mv -f "$staging/replacement" "$target"
    restart=true
  fi
}
replace_if_changed "$script_dir/jenkins-init.groovy" "$ci_home/init.groovy.d/10-polling-pops.groovy"
replace_if_changed "$staging/launch-agent.plist" "$plist"

case "$polling" in
  enable)
    if [[ ! -f "$marker" ]]; then
      touch "$marker"
      restart=true
    fi ;;
  disable)
    if [[ -f "$marker" ]]; then
      rm "$marker"
      restart=true
    fi ;;
esac

# Pass credentials on standard input and restrict requests to the local controller.
jenkins_api() {
  local token
  [[ -s "$ci_home/api.token" ]] || return 1
  token="$(<"$ci_home/api.token")"
  curl --config - --noproxy 127.0.0.1 --silent --fail --fail-early --max-time 3 "$@" <<EOF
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
' "$ci_home/$runtime_version/jenkins-pipeline.groovy"
}

# The runtime can already be staged while Jenkins still has an older job loaded.
if [[ "$controller_only" == false && "$restart" == false ]] &&
  jenkins_api "$build_job_url/api/json?tree=name" >/dev/null && ! jenkins_pipeline_ready; then
  restart=true
fi

if [[ "$restart" == true ]] && launchctl print "$service" >/dev/null 2>&1; then
  launchctl bootout "$service"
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
    "$jenkins_url/job/polling-pops-pr-scan/api/json" \
    "$build_job_url/api/json" >/dev/null
}

for ((attempt = 0; attempt < 90; attempt++)); do
  if jenkins_api_ready &&
    { [[ "$controller_only" == true ]] || jenkins_pipeline_ready; }; then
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
  printf 'Jenkins is running but has not loaded the trusted Pipeline definition. Verify that Pipeline and JUnit are active and see %s/logs/jenkins.log.\n' "$ci_home" >&2
else
  printf 'Jenkins did not expose both authenticated jobs. See %s/logs/jenkins.log.\n' "$ci_home" >&2
fi
exit 1
