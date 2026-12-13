#!/bin/bash
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

ci_home="$HOME/Library/Application Support/PollingPops/Jenkins"
transport="$ci_home/agent-transport"
profile=pollingpops-ci
instance="$HOME/.colima/_lima/colima-$profile"
colima=/opt/homebrew/bin/colima
bridge="$ci_home/agent-bridge.sock"
guest_bridge=/var/lib/pollingpops-jenkins/bridge.sock

[[ -x "$colima" && -f "$HOME/.colima/$profile/colima.yaml" && -d "$instance" ]] ||
  fail 'The existing dedicated PollingPops CI VM is unavailable.'
[[ -s "$transport/id_ed25519" && -s "$transport/known_hosts" && -S "$bridge" ]] ||
  fail 'The commissioned agent key, pinned VM identity, and Mac bridge socket are required.'

if ! "$colima" status "$profile" >/dev/null 2>&1; then
  # All bootstrap output belongs to the Jenkins agent log, never to Remoting stdout.
  "$colima" start "$profile" --activate=false --mount none --save-config=false \
    --port-forwarder=none --ssh-config=false >&2
fi

port="$(/usr/bin/awk '
  tolower($1) == "port" && $2 ~ /^[0-9]+$/ { port = $2; count++ }
  END { if (count != 1 || port < 1024 || port > 65535) exit 1; print port }
' "$instance/ssh.config")" || fail 'Could not identify the private SSH port of the CI VM.'

# A held lock prevents a reconnect from unlinking the current guest bridge listener.
exec /usr/bin/python3 -c '
import fcntl
import os
import signal
import subprocess
import sys

with os.fdopen(os.open(sys.argv[1], os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600), "r+") as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit("The PollingPops agent transport is already running.")
    ssh = subprocess.Popen(sys.argv[2:])
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda signum, _: ssh.send_signal(signum) if ssh.poll() is None else None)
    sys.exit(ssh.wait())
' "$transport/launcher.lock" /usr/bin/ssh -F /dev/null -T -e none \
  -p "$port" -l pollingpops-jenkins -i "$transport/id_ed25519" \
  -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none \
  -o StrictHostKeyChecking=yes -o HostKeyAlias=pollingpops-jenkins-colima \
  -o HostKeyAlgorithms=ssh-ed25519 -o "UserKnownHostsFile=\"$transport/known_hosts\"" \
  -o GlobalKnownHostsFile=/dev/null -o UpdateHostKeys=no \
  -o ForwardAgent=no -o ForwardX11=no -o ControlMaster=no \
  -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
  -o ExitOnForwardFailure=yes -R "$guest_bridge:$bridge" 127.0.0.1
