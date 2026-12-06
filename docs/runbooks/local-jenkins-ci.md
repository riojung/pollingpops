# Polling Pops pull-request CI on local Jenkins

Jenkins scans open GitHub pull requests every five minutes. It queues a build when a request
opens or the head or base revision changes. The scan waits for GitHub to prepare a current
merge ref. Jenkins builds that immutable merge commit and publishes
`jenkins/polling-pops/pr-<number>` on the PR head. Each PR has its own context even when two
PRs share a head commit. If either revision changes during a build, the next scan queues the new
merge commit once GitHub publishes it. The scanner drops queued builds for closed PRs and
superseded head or base commits.

A successful scan confirms discovery ran. Check the build parameters for the PR number and
`PR_REVISION` before using a build result. If the scanner logs that a PR is waiting for a current
merge ref, it will check again on the next scan. Once a PR merges, the scanner stops scheduling it.

The Jenkins job runs the main application checks, the Postgres and Valkey integration suite,
and the feature-off and beta browser profiles. It retains logs and browser reports in a
downloadable archive. One worker build runs at a time on the Mac. Preflight workers have a
10-minute deadline and full workers have a three-hour deadline. Jenkins stops a timed-out
worker, collects the available reports, and releases its temporary services.

The scanner keeps active jobs in the queue and retries an attempt that ends before recording
a worker result. After three such attempts, it reports an error for the revision. If GitHub
is unavailable when a worker finishes, the scanner republishes the saved result on a later
scan.

## Set up the Mac

Use a dedicated Colima profile for the runner. The example isolates it from the development
Docker context and disables macOS directory mounts, SSH agent forwarding, and forwarded ports.
Set the CPU and memory allocation for your Mac.

```sh
brew install jenkins-lts
colima start pollingpops-ci --runtime docker --vm-type vz --mount none --activate=false \
  --port-forwarder=none --ssh-config=false --cpus 4 --memory 7 --disk 30
docker --context colima-pollingpops-ci info
gh auth status
bash scripts/ci/setup-jenkins-local.sh
```

Open [local Jenkins](http://127.0.0.1:8181). Use the `polling-pops-admin` account and the password
file reported by setup. The launch agent starts Jenkins when the macOS account logs in. A CI
build resumes the dedicated Colima profile if it has stopped. Keep the Mac awake during checks.

Run **polling-pops-ci → Build with Parameters** in `preflight` mode, with a blank PR number for
`main` or a specific open PR. Preflight checks the fetch, both Node versions, pinned pnpm,
and lightweight repository checks. Full mode runs the CI suites and reports a status for an open
PR. The checkout and all PR code run in a fresh Linux container with temporary database services.
The job uses the local GitHub CLI login for discovery and statuses. The Linux worker fetches the
public repository anonymously.

Enable automatic scanning after a successful preflight.

```sh
bash scripts/ci/setup-jenkins-local.sh --enable-polling
```

Use **polling-pops-pr-scan → Build Now** to scan immediately. A canceled or failed build for the
same revision can be rerun from **polling-pops-ci → Build with Parameters**. The optional
`PR_REVISION` parameter pins a scheduled revision. Leave it blank to evaluate the latest revision.
Rerun setup from a trusted checkout when the runner scripts change.

## GitHub coverage and rollback

The `CI` workflow runs on pushes to `main` and on demand. Release preflight consumes the
GitHub Actions CI and security evidence for the exact tagged commit. GitHub also continues
repository security analysis, path-specific AWS and Ubuntu compatibility checks, and releases.
Those checks use their own workflow triggers.

The per-PR Jenkins statuses are advisory while the branch ruleset is disabled. The staged
ruleset still names the Actions `check`, `postgres-migration`, and `browser-smoke` PR contexts.
Review the status integration and independent review gates before enabling merge enforcement.
See the [beta release runbook](beta-release-preparation.md).

To temporarily run the original CI suite on GitHub, open **Actions → CI → Run workflow** and
select the branch to test. Restore the `pull_request` trigger to make the hosted PR suite
automatic again. Between builds, run `bash scripts/ci/setup-jenkins-local.sh --disable-polling`
to pause scheduled scans. The toggle restarts the controller.
