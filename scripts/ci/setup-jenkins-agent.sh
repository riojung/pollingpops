#!/bin/bash
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

[[ $# == 0 && "$(uname -s)" == Darwin && "$(id -u)" != 0 ]] ||
  fail 'Run without arguments from the trusted checkout as the macOS Jenkins user.'

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ci_home="$HOME/Library/Application Support/PollingPops/Jenkins"
transport="$ci_home/agent-transport"
profile=pollingpops-ci
colima=/opt/homebrew/bin/colima
limactl=/opt/homebrew/bin/limactl
[[ -x "$colima" && -x "$limactl" && -d "$ci_home" &&
   -f "$HOME/.colima/$profile/colima.yaml" &&
   -d "$HOME/.colima/_lima/colima-$profile" ]] || fail 'The existing Jenkins and dedicated CI VM are required.'

lima_shell() {
  LIMA_HOME="$HOME/.colima/_lima" "$limactl" shell --tty=false "colima-$profile" "$@"
}

runtime_files=(
  jenkins-agent-client.mjs jenkins-pr.mjs jenkins-pipeline-events.mjs jenkins-plan.mjs
  jenkins-junit-import.py jenkins-worker.sh jenkins-worker.Dockerfile jenkins-checks.sh
  jenkins-beta-coverage.mjs node remoting.jar
)
staging="$(mktemp -d "$ci_home/.agent-setup.XXXXXXXX")"
trap 'rm -rf -- "$staging"' EXIT
mkdir "$staging/runtime"
for file in "${runtime_files[@]}"; do
  case "$file" in node|remoting.jar) continue ;; esac
  [[ -f "$script_dir/$file" && ! -L "$script_dir/$file" ]] || fail "Missing trusted runtime file $file."
  /usr/bin/install -m 600 "$script_dir/$file" "$staging/runtime/$file"
done

# Node's official v24.24.0 SHASUMS256.txt entry for the Linux ARM64 binary archive.
node_archive=node-v24.24.0-linux-arm64.tar.xz
node_sha=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
/usr/bin/curl --disable --proto '=https' --fail --silent --show-error --max-time 180 \
  --max-filesize 67108864 --output "$staging/$node_archive" \
  "https://nodejs.org/dist/v24.24.0/$node_archive"
actual_sha="$(/usr/bin/shasum -a 256 < "$staging/$node_archive")"
[[ "${actual_sha%% *}" == "$node_sha" ]] || fail 'The Node binary archive failed SHA-256 validation.'
/usr/bin/tar -xOf "$staging/$node_archive" "${node_archive%.tar.xz}/bin/node" > "$staging/runtime/node"
/usr/bin/curl --disable --noproxy '*' --fail --silent --show-error --max-time 15 \
  --max-filesize 16777216 --output "$staging/runtime/remoting.jar" \
  http://127.0.0.1:8181/jnlpJars/agent.jar
/usr/bin/unzip -tq "$staging/runtime/remoting.jar" >/dev/null
(cd "$staging/runtime" && /usr/bin/shasum -a 256 "${runtime_files[@]}" > SHA256SUMS)

# Follow the existing private Lima connection to learn the guest's Ed25519 host key.
# A rerun will never replace a previously pinned identity.
if ! "$colima" status "$profile" >/dev/null 2>&1; then
  "$colima" start "$profile" --activate=false --mount none --save-config=false \
    --port-forwarder=none --ssh-config=false >&2
fi
lima_shell /bin/cat /etc/ssh/ssh_host_ed25519_key.pub > "$staging/guest-host.pub"
/usr/bin/ssh-keygen -l -f "$staging/guest-host.pub" >/dev/null
/usr/bin/awk '
  $1 == "ssh-ed25519" && $2 ~ /^[A-Za-z0-9+\/]+=*$/ { print "pollingpops-jenkins-colima", $1, $2; count++ }
  END { if (count != 1) exit 1 }
' "$staging/guest-host.pub" > "$staging/known_hosts" || fail 'Expected one Ed25519 guest host key.'
[[ ! -L "$transport" && ! -L "$ci_home/maintenance" &&
   ! -L "$transport/known_hosts" && ! -L "$transport/id_ed25519" ]] ||
  fail 'The agent transport files and their directories must not be symlinks.'
/usr/bin/install -d -m 700 "$transport" "$ci_home/maintenance"
if [[ -e "$transport/known_hosts" ]]; then
  cmp -s "$transport/known_hosts" "$staging/known_hosts" || fail 'The guest host identity changed. Verify before rotating its pin.'
else
  /usr/bin/install -m 600 "$staging/known_hosts" "$transport/known_hosts"
fi
if [[ ! -e "$transport/id_ed25519" ]]; then
  /usr/bin/ssh-keygen -q -t ed25519 -N '' -C pollingpops-jenkins-agent -f "$transport/id_ed25519"
fi
chmod 600 "$transport/id_ed25519"
/usr/bin/ssh-keygen -y -P '' -f "$transport/id_ed25519" | /usr/bin/awk '
  $1 == "ssh-ed25519" && $2 ~ /^[A-Za-z0-9+\/]+=*$/ { print "restrict,port-forwarding", $1, $2; count++ }
  END { if (count != 1) exit 1 }
' > "$staging/authorized_keys" || fail 'Expected one dedicated Ed25519 client key.'

cat > "$staging/start-agent" <<'GUEST_LAUNCHER'
#!/bin/sh
set -eu
if [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
  printf '%s\n' 'This account only starts the Jenkins Remoting agent.' >&2
  exit 1
fi
exec /usr/bin/env -i HOME=/var/lib/pollingpops-jenkins USER=pollingpops-jenkins LOGNAME=pollingpops-jenkins \
  PATH=/opt/pollingpops-jenkins/runtime:/usr/local/bin:/usr/bin:/bin \
  POLLINGPOPS_DOCKER_CONTEXT=default \
  /usr/lib/jvm/java-21-openjdk-arm64/bin/java -jar /opt/pollingpops-jenkins/runtime/remoting.jar \
  -workDir /var/lib/pollingpops-jenkins/agent
GUEST_LAUNCHER

cat > "$staging/sshd.conf" <<'GUEST_SSHD'
Match User pollingpops-jenkins
    AuthorizedKeysFile /etc/ssh/pollingpops-jenkins.authorized_keys
    AuthenticationMethods publickey
    PubkeyAuthentication yes
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    ForceCommand /opt/pollingpops-jenkins/start-agent
    PermitTTY no
    PermitUserRC no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    # OpenSSH shares the remote permission table with StreamLocal forwarding.
    AllowTcpForwarding remote
    PermitOpen none
    PermitListen none
    AllowStreamLocalForwarding remote
    StreamLocalBindUnlink yes
Match all
GUEST_SSHD

guest_setup="$(cat <<'GUEST_SETUP'
set -euo pipefail
umask 022
account=pollingpops-jenkins
agent_home=/var/lib/pollingpops-jenkins
agent_root=/opt/pollingpops-jenkins
java=/usr/lib/jvm/java-21-openjdk-arm64/bin/java
sshd_config=/etc/ssh/sshd_config.d/90-pollingpops-jenkins.conf
export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
[[ "$(uname -m)" == aarch64 && "$ID" == ubuntu && "$VERSION_ID" == 24.04 ]]

staging="$(mktemp -d)"
trap 'rm -rf -- "$staging"' EXIT
cat > "$staging/payload.tar"
mkdir "$staging/runtime"
for file in authorized_keys start-agent sshd.conf runtime/SHA256SUMS; do
  tar -xOf "$staging/payload.tar" "$file" > "$staging/$file"
done
for file in "$@"; do
  [[ "$file" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]
  tar -xOf "$staging/payload.tar" "runtime/$file" > "$staging/runtime/$file"
done
(cd "$staging/runtime" && sha256sum "$@" > "$staging/observed")
cmp "$staging/runtime/SHA256SUMS" "$staging/observed" >/dev/null

if [[ ! -x "$java" ]]; then
  apt-get -q update
  apt-get -qy --no-install-recommends install openjdk-21-jre-headless
fi
[[ -x "$java" && -x /usr/bin/python3 ]]
getent group docker >/dev/null
if ! id "$account" >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir "$agent_home" --shell /bin/sh --groups docker "$account"
fi
IFS=: read -r _ _ uid _ _ passwd_home login_shell < <(getent passwd "$account")
[[ "$uid" -gt 0 && "$passwd_home" == "$agent_home" && "$login_shell" == /bin/sh && "$(id -gn "$account")" == "$account" ]]
groups="$(id -nG "$account" | tr ' ' '\n' | sort | paste -sd, -)"
[[ "$groups" == "docker,$account" ]]

install -d -o "$account" -g "$account" -m 0700 "$agent_home" "$agent_home/agent"
install -d -o root -g root -m 0755 "$agent_root"
[[ ! -e "$agent_root/runtime" || -L "$agent_root/runtime" ]]
release="runtime-$(sha256sum "$staging/observed" | cut -d ' ' -f 1)"
if [[ ! -d "$agent_root/$release" ]]; then
  chmod 0755 "$staging/runtime" "$staging/runtime/node"
  mv -T "$staging/runtime" "$agent_root/$release"
fi
cmp "$agent_root/$release/SHA256SUMS" "$staging/observed" >/dev/null
(cd "$agent_root/$release" && sha256sum --check --strict SHA256SUMS >/dev/null)
[[ "$("$agent_root/$release/node" --version)" == v24.24.0 ]]
link_dir="$(mktemp -d "$agent_root/.agent-setup.XXXXXXXX")"
trap 'rm -rf -- "$staging" "$link_dir"' EXIT
ln -s "$release" "$link_dir/runtime"
mv -Tf "$link_dir/runtime" "$agent_root/runtime"
install -o root -g root -m 0755 "$staging/start-agent" "$agent_root/start-agent"
install -o root -g root -m 0644 "$staging/authorized_keys" /etc/ssh/pollingpops-jenkins.authorized_keys

validate_sshd() {
  local effective required
  /usr/sbin/sshd -t || return
  effective="$(/usr/sbin/sshd -T -C user="$account",host=localhost,addr=127.0.0.1 |
    awk '{ $1=tolower($1); print }')" || return
for required in 'authenticationmethods publickey' 'allowtcpforwarding remote' \
  'permitlisten none' 'permitopen none' 'allowstreamlocalforwarding remote' \
  'allowagentforwarding no' 'x11forwarding no' \
    'forcecommand /opt/pollingpops-jenkins/start-agent' \
    'authorizedkeysfile /etc/ssh/pollingpops-jenkins.authorized_keys'; do
    grep -Fxq -- "$required" <<< "$effective" || return
  done
}

if ! cmp -s "$staging/sshd.conf" "$sshd_config"; then
  if [[ -e "$sshd_config" ]]; then cp -p "$sshd_config" "$staging/previous-sshd.conf"; fi
  install -o root -g root -m 0644 "$staging/sshd.conf" "$sshd_config"
  if ! validate_sshd || ! systemctl reload ssh.service; then
    if [[ -e "$staging/previous-sshd.conf" ]]; then
      install -o root -g root -m 0644 "$staging/previous-sshd.conf" "$sshd_config"
    else
      rm -f -- "$sshd_config"
    fi
    exit 1
  fi
else
  validate_sshd
fi

runuser -u "$account" -- /usr/bin/env -i HOME="$agent_home" PATH=/usr/bin:/bin \
  /usr/bin/docker --context default info --format '{{.OSType}}' >/dev/null
GUEST_SETUP
)"

/usr/bin/tar --no-xattrs --no-mac-metadata -C "$staging" -cf - authorized_keys start-agent sshd.conf runtime |
  lima_shell /usr/bin/sudo -n /bin/bash -c "$guest_setup" pollingpops-provision "${runtime_files[@]}"

/usr/bin/install -m 700 "$script_dir/jenkins-agent-launch.sh" "$staging/jenkins-agent-launch.sh"
mv -f -- "$staging/jenkins-agent-launch.sh" "$ci_home/maintenance/jenkins-agent-launch.sh"
printf 'Jenkins agent root is %s\n' /var/lib/pollingpops-jenkins/agent
printf 'Jenkins Command Launcher command is "%s"\n' "$ci_home/maintenance/jenkins-agent-launch.sh"
