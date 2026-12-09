#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 4 ]]; then
  echo 'Usage: jenkins-worker.sh <ref> <tested-merge-sha> <preflight|pr|full> <report-dir> [pr-lanes...]' >&2
  exit 2
fi

ref=$1
tested_sha=$2
mode=$3
report_dir=$4
shift 4

if [[ "$ref" != refs/heads/main && ! "$ref" =~ ^refs/pull/[1-9][0-9]*/merge$ ]]; then
  echo 'The worker requires a main or pull-request merge ref.' >&2
  exit 2
fi
if [[ ! "$tested_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'The worker requires a full lowercase Git commit SHA.' >&2
  exit 2
fi
needs_services=false
case "$mode" in
  preflight) [[ $# -eq 0 ]] || exit 2 ;;
  full) [[ $# -eq 0 ]] || exit 2; needs_services=true ;;
  pr)
    # A trusted local replay may pin the merged main commit and its first-parent diff.
    [[ $# -gt 0 ]] || exit 2
    for lane in "$@"; do
      [[ "$lane" =~ ^[a-z]+(-[a-z]+)*$ ]] || exit 2
      if [[ "$lane" == server || "$lane" == db ]]; then needs_services=true; fi
    done ;;
  *) echo 'The worker mode must be preflight, pr, or full.' >&2; exit 2 ;;
esac
if [[ -z "$report_dir" ]]; then
  echo 'The worker requires a report directory.' >&2
  exit 2
fi

if [[ $(uname -s) == Darwin ]]; then
  # Release the idle sleep assertion when this worker exits, including after cancellation.
  /usr/bin/caffeinate -i -w "$$" </dev/null >/dev/null &
fi

docker_context=${POLLINGPOPS_DOCKER_CONTEXT:-colima-pollingpops-ci}
docker_ci() {
  docker --context "$docker_context" "$@"
}

# Docker can otherwise inject these from the host's client configuration.
clear_proxies=(
  --env HTTP_PROXY= --env HTTPS_PROXY= --env FTP_PROXY= --env ALL_PROXY= --env NO_PROXY=
  --env http_proxy= --env https_proxy= --env ftp_proxy= --env all_proxy= --env no_proxy=
)

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
image=pollingpops-jenkins-worker:local
image_input_label=io.pollingpops.jenkins.image-input
image_inputs=(jenkins-worker.Dockerfile jenkins-checks.sh jenkins-beta-coverage.mjs)
image_input_sha=$(cd "$script_dir" && shasum -a 256 "${image_inputs[@]}" | shasum -a 256 | cut -d ' ' -f 1)
cached_image_sha=$(docker_ci image inspect --format "{{index .Config.Labels \"$image_input_label\"}}" "$image" 2>/dev/null || true)
if [[ "$image_input_sha" != "$cached_image_sha" ]]; then
  tar -C "$script_dir" -cf - "${image_inputs[@]}" |
    docker_ci build --file jenkins-worker.Dockerfile --label "$image_input_label=$image_input_sha" --tag "$image" -
fi

mkdir -p -- "$report_dir"
report_dir=$(cd -- "$report_dir" && pwd -P)
report_tmp=$(mktemp "$report_dir/.worker-reports.XXXXXXXX")
run_name="pollingpops-ci-${report_tmp##*.}"
network="$run_name-net"
gateway="$run_name-gateway"
postgres="$run_name-postgres"
valkey="$run_name-valkey"
worker="$run_name-worker"
worker_wait_pid=''

cleanup() {
  # Jenkins can terminate the worker again while Docker is removing its containers.
  trap '' INT TERM
  if [[ -n "$worker_wait_pid" ]]; then
    kill -TERM "$worker_wait_pid" 2>/dev/null || true
    wait "$worker_wait_pid" 2>/dev/null || true
  fi
  docker_ci rm -f -v "$worker" "$gateway" "$postgres" "$valkey" >/dev/null 2>&1 || true
  docker_ci network rm "$network" >/dev/null 2>&1 || true
  rm -f -- "$report_tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

wait_for_health() {
  local container=$1 state attempt
  for ((attempt = 0; attempt < 60; attempt++)); do
    state=$(docker_ci inspect --format '{{.State.Status}} {{.State.Health.Status}}' "$container")
    case "$state" in
      'running healthy') return 0 ;;
      'running starting') sleep 1 ;;
      *) break ;;
    esac
  done
  echo "Container $container did not become healthy." >&2
  docker_ci logs --tail 40 "$container" >&2 || true
  return 1
}

docker_ci network create --driver bridge --ipv6=false "$network" >/dev/null

postgres_ip='' valkey_ip=''
if [[ "$needs_services" == true ]]; then
  docker_ci run -d --name "$postgres" --network "$network" --network-alias postgres \
    --cpus 0.50 --memory 384m --memory-swap 384m --pids-limit 100 \
    --security-opt no-new-privileges "${clear_proxies[@]}" \
    --env POSTGRES_DB=openround --env POSTGRES_USER=openround --env POSTGRES_PASSWORD=test-only \
    --health-cmd 'pg_isready -h 127.0.0.1 -U openround -d openround' \
    --health-interval 2s --health-timeout 3s --health-retries 20 postgres:17-alpine >/dev/null
  docker_ci run -d --name "$valkey" --network "$network" --network-alias valkey \
    --cpus 0.05 --memory 128m --memory-swap 128m --pids-limit 40 \
    --security-opt no-new-privileges "${clear_proxies[@]}" \
    --health-cmd 'valkey-cli ping' \
    --health-interval 2s --health-timeout 3s --health-retries 20 valkey/valkey:8-alpine >/dev/null
  wait_for_health "$postgres"
  wait_for_health "$valkey"
  postgres_ip=$(docker_ci inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$postgres")
  valkey_ip=$(docker_ci inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$valkey")
  [[ -n "$postgres_ip" && -n "$valkey_ip" ]]
fi

# Only this trusted container can change the worker's private network namespace.
gateway_command=$(cat <<'CONFIGURE_NETWORK'
iptables -P INPUT DROP
iptables -P FORWARD DROP
iptables -P OUTPUT DROP
iptables -A INPUT -i lo -j ACCEPT
iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A OUTPUT -o lo -j ACCEPT

if [[ -n "$1" && -n "$2" ]]; then
  iptables -A OUTPUT -p tcp -d "$1" --dport 5432 -j ACCEPT
  iptables -A OUTPUT -p tcp -d "$2" --dport 6379 -j ACCEPT
fi

# Public HTTPS is needed for checkout, dependency downloads and npm audit.
for address in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 \
  172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.168.0.0/16 198.18.0.0/15 \
  198.51.100.0/24 203.0.113.0/24 224.0.0.0/3; do
  iptables -A OUTPUT -d "$address" -j REJECT
done
iptables -A OUTPUT -p tcp --dport 443 -j ACCEPT
iptables -A OUTPUT -j REJECT
touch /tmp/ready
exec sleep infinity
CONFIGURE_NETWORK
)

docker_ci run -d --name "$gateway" --network "$network" --user 0:0 \
  --cap-drop ALL --cap-add NET_ADMIN --security-opt no-new-privileges \
  "${clear_proxies[@]}" \
  --cpus 0.05 --memory 64m --memory-swap 64m --pids-limit 30 \
  --sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl net.ipv6.conf.default.disable_ipv6=1 \
  --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=16m --tmpfs /run:rw,nosuid,nodev,noexec,size=16m \
  --health-cmd 'test -f /tmp/ready' --health-interval 1s --health-timeout 2s --health-retries 5 \
  --entrypoint /bin/bash "$image" -ceu "$gateway_command" -- "$postgres_ip" "$valkey_ip" >/dev/null
wait_for_health "$gateway"

checkout_command=$(cat <<'CHECKOUT_AND_TEST'
# Docker uses empty overrides to prevent host proxy injection. WebKit treats those as proxies.
unset HTTP_PROXY HTTPS_PROXY FTP_PROXY ALL_PROXY NO_PROXY
unset http_proxy https_proxy ftp_proxy all_proxy no_proxy
git -c init.templateDir= init --quiet
git -c credential.helper= -c http.followRedirects=false -c protocol.allow=never -c protocol.https.allow=always \
  fetch --quiet --no-tags --depth=2 https://github.com/riojung/pollingpops.git "$1"
observed_sha=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
if [[ "$observed_sha" != "$POLLINGPOPS_TESTED_SHA" ]]; then
  echo "Ref resolved to $observed_sha, expected $POLLINGPOPS_TESTED_SHA. Poll for the current revision." >&2
  exit 1
fi
git -c core.hooksPath=/dev/null checkout --quiet --detach "$POLLINGPOPS_TESTED_SHA"
shift
exec /bin/bash /opt/pollingpops/jenkins-checks.sh "$@"
CHECKOUT_AND_TEST
)

docker_ci run -d --name "$worker" --init --network "container:$gateway" --user pwuser \
  --cpus 2.75 --memory 4608m --memory-swap 4608m --pids-limit 768 --shm-size 512m \
  --cap-drop ALL --security-opt no-new-privileges --ulimit core=0:0 \
  "${clear_proxies[@]}" \
  --log-driver local --log-opt max-size=10m --log-opt max-file=2 \
  --env CI=true --env GIT_TERMINAL_PROMPT=0 --env GIT_CONFIG_NOSYSTEM=1 --env GIT_CONFIG_GLOBAL=/dev/null \
  --env "POLLINGPOPS_TESTED_SHA=$tested_sha" --env POLLINGPOPS_CI_REPORT_DIR=/reports \
  --entrypoint /bin/bash "$image" -ceu "$checkout_command" -- "$ref" "$mode" "$@" >/dev/null

# Supervise the Docker client from the host so the checkout cannot change the deadline.
worker_limit_minutes=10
case "$mode" in
  pr) worker_limit_minutes=90 ;;
  full) worker_limit_minutes=180 ;;
esac
wait_for_worker() {
  exec node - "$docker_context" "$worker" "$((worker_limit_minutes * 60 * 1000))" <<'WAIT_FOR_WORKER'
const { spawn } = require("node:child_process");
const [context, worker, deadlineMs] = process.argv.slice(2);
const client = spawn("bash", ["-c", `
  if [[ "$POLLINGPOPS_CI_PIPELINE" == 1 ]]; then
    # The trusted host observer caps console output while continuing to read stage markers.
    docker --context "$1" logs --follow "$2" 2>&1 || true
  else
    docker --context "$1" logs --follow "$2" 2>&1 | head -c 8388608 || true
  fi
  exec docker --context "$1" wait "$2" >/dev/null
`, "jenkins-worker-wait", context, worker], { detached: true, stdio: "inherit" });

let stopCode;
function stop(code) {
  if (stopCode !== undefined) return;
  stopCode = code;
  if (!client.pid) return;
  // Kill the whole local process group, including the log pipe.
  try {
    process.kill(-client.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

const timer = setTimeout(() => stop(124), Number(deadlineMs));
process.on("SIGINT", () => stop(130));
process.on("SIGTERM", () => stop(143));
client.once("exit", (code) => {
  clearTimeout(timer);
  process.exitCode = stopCode ?? code ?? 1;
});
client.once("error", (error) => {
  clearTimeout(timer);
  console.error(error.message);
  process.exitCode = 1;
});
WAIT_FOR_WORKER
}
wait_for_worker &
worker_wait_pid=$!
worker_status=0
wait "$worker_wait_pid" || worker_status=$?
worker_wait_pid=''
if [[ "$worker_status" == 124 ]]; then
  echo "The $mode worker exceeded its $worker_limit_minutes-minute deadline." >&2
  docker_ci kill --signal KILL "$worker" >/dev/null 2>&1 || true
elif [[ "$worker_status" == 0 ]]; then
  worker_status=$(docker_ci inspect --format '{{.State.ExitCode}}' "$worker") || worker_status=$?
fi

# Keep Docker's tar stream opaque. No paths from the container are extracted on the Mac.
report_limit=$((128 * 1024 * 1024))
report_archive="$report_dir/worker-reports.tar"
report_too_large=2
copy_report_archive() {
  local copy_status=0 report_bytes
  docker_ci cp "$worker:$1" - | head -c "$((report_limit + 1))" >"$report_tmp" || copy_status=$?
  report_bytes=$(wc -c <"$report_tmp") || return 1
  # The size check comes first because Docker can receive SIGPIPE when head reaches the limit.
  if ((report_bytes > report_limit)); then return "$report_too_large"; fi
  if ((copy_status != 0 || report_bytes == 0)) || [[ -d "$report_archive" ]]; then return 1; fi
  mv -f -- "$report_tmp" "$report_archive" || return 1
}

report_status=0
copy_report_archive /reports/. || report_status=$?
if [[ "$report_status" == "$report_too_large" ]]; then
  echo 'The full worker report exceeds 128 MiB. Saving JUnit reports only.' >&2
  report_status=0
  # Copy the directory itself so the importer receives junit/<step>/<report>.xml.
  copy_report_archive /reports/junit || report_status=$?
fi
if [[ "$report_status" != 0 ]]; then
  echo 'Could not save the worker report archive within the 128 MiB limit.' >&2
  report_status=1
fi

if [[ "$worker_status" != 0 ]]; then
  exit "$worker_status"
fi
exit "$report_status"
