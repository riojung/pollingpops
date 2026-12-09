# Polling Pops pull-request CI on local Jenkins

Jenkins scans open GitHub pull requests every minute. It queues a build when a request
opens or the head or base revision changes. The scan waits for GitHub to prepare a current
merge ref. Jenkins builds that immutable merge commit and publishes
`jenkins/polling-pops/pr-<number>` on the PR head. Each PR has its own context even when two
PRs share a head commit. If either revision changes during a build, the next scan queues the new
merge commit once GitHub publishes it. The scanner drops queued builds for closed PRs and
superseded head or base commits.

A successful scan confirms discovery ran. Check the build parameters for the PR number and
`PR_REVISION` before using a build result. If the scanner logs that a PR is waiting for a current
merge ref, it will check again on the next scan. Once a PR merges, the scanner stops scheduling it.

Automatic builds use `pr` mode. Trusted Jenkins code compares the exact base and merge
trees, then passes the selected check names to the isolated worker. A complete diff with an
unclassified path uses the standard PR checks across the workspace. Jenkins retries an unavailable
or incomplete tree once and reports a planning error if the retry fails.

| Change                              | Selected checks                                                                                                                                                                                                                     |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Markdown documentation              | Changed-line whitespace and readiness validation. Evidence and runbook changes also check documentation contracts.                                                                                                                  |
| Backend                             | Scoped workspace lint and types, server tests with disposable PostgreSQL and Valkey, and compiled startup and tracing checks.                                                                                                       |
| Database and persistence            | Backend and control checks, both migration passes, and the PostgreSQL database suite. Changes under `infra/postgres/` also trigger the hosted Compose canary.                                                                       |
| Web UI                              | Scoped workspace checks and Chromium smoke. Public and live Round routes use the feature-off fixture. Shared live code exercises both smoke profiles. Workspace smoke covers navigation, Presentation delivery, and Survey Results. |
| Individual beta browser specs       | Changed specs run on desktop and mobile Chromium with their usual fixture settings. Source-driven beta smoke shares the same build when selected.                                                                                   |
| Browser configs and shared fixtures | The matching browser suite. The core fixture uses Chromium and the beta fixture uses desktop and mobile Chromium.                                                                                                                   |
| Shared packages and global tooling  | Checks for impacted workspace packages, backend integration, and feature-off and feature-on Chromium smoke.                                                                                                                         |

## Read a build

Open the build in [Blue Ocean](http://127.0.0.1:8181/blue/organizations/jenkins/polling-pops-ci/activity)
to see the preparation, isolated worker, and test publishing stages. Expand **Checks** to see the
individual checks selected for that run, including builds, workspace tests, database and server
tests, and browser suites by profile. Open a stage to see its duration and exit code. For full
output, open the worker log or the archived per-step log. Blue Ocean is
deprecated and no longer receives security fixes. The controller binds to loopback, and the
same Pipeline and test results are available in the classic Jenkins build view. See the
[Jenkins Blue Ocean documentation](https://www.jenkins.io/doc/book/blueocean/).

Open **Tests** in Blue Ocean or **Test Result** in the classic build view to see individual
passing, failing, and skipped tests, including failure details for suites that produced reports.
The publishing stage flags an unreadable report and still publishes valid reports from the run.
An incomplete report marks an otherwise passing Jenkins build unstable. The GitHub PR status
continues to reflect the isolated worker's result.
If setup, lint, compilation, or a browser startup fails before a suite writes results, look at
the failed stage. The archived worker report bundle contains `plan.txt`, `steps.tsv`, per-step
logs, and browser diagnostics. Focused browser runs also save Playwright JSON reports. Each
selected spec must execute at least one test across the applicable profiles.
The cited Survey spec runs in its own synthetic provider profile on mobile Chromium for
selected PR checks and on mobile Chromium and WebKit for full checks.
When the full bundle exceeds 128 MiB, Jenkins saves only the JUnit reports and shows the
individual tests in the usual view. Check the Jenkins console for other diagnostics.

Selected PR checks stop after the first failure and publish results available at that point.
Full runs continue through independent checks to collect release diagnostics. One worker build
runs at a time on the Mac. The preflight deadline is 10 minutes, the selected-check deadline is
90 minutes, and the full deadline is three hours. Jenkins collects available reports and
releases temporary services after a timeout. See the [test coverage inventory](test-coverage.md).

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
bash scripts/ci/setup-jenkins-local.sh --controller-only
```

Open [local Jenkins](http://127.0.0.1:8181). Use the `polling-pops-admin` account and the password
file reported by setup. The launch agent starts Jenkins when the macOS account logs in. A CI
build resumes the dedicated Colima profile if it has stopped. The worker prevents idle sleep
while it runs. Keep the laptop lid open during checks. Closing it can suspend the Mac and
Colima long enough for time-sensitive test sessions to expire.

From **Manage Jenkins → Plugins**, install Pipeline, JUnit, and Blue Ocean from the Jenkins
Update Center. The local setup was verified with Pipeline `608.v67378e9d3db_1`, JUnit
`1458.1460.vd53b_087eeb_2c`, and Blue Ocean `1.27.26` on Jenkins LTS `2.580.3`. Confirm the
plugins are active, then run `bash scripts/ci/setup-jenkins-local.sh` between builds. An existing
Freestyle job is archived as
[polling-pops-ci-legacy](http://127.0.0.1:8181/job/polling-pops-ci-legacy/), including its build
history. The new Pipeline keeps the `polling-pops-ci` name, and the scanner continues to queue
the job by that name.

Run **polling-pops-ci → Build with Parameters** in `preflight` mode, with a blank PR number for
`main` or a specific open PR. Preflight checks the fetch, both Node versions, pinned pnpm,
and lightweight repository checks. Choose `pr` with a PR number to repeat the selected checks.
Choose `full` for a release rehearsal or deeper investigation. The checkout and PR commands run
in a fresh Linux container. Server and database checks get temporary PostgreSQL and Valkey.
The job uses the local GitHub CLI login for discovery and statuses. The Linux worker fetches the
public repository anonymously.

Enable automatic scanning after a successful preflight.

```sh
bash scripts/ci/setup-jenkins-local.sh --enable-polling
```

Use **polling-pops-pr-scan → Build Now** to scan immediately. A canceled or failed build for the
same revision can be rerun from **polling-pops-ci → Build with Parameters**. The optional
`PR_REVISION` parameter pins a scheduled revision. Leave it blank to evaluate the latest revision.
Between builds, run `bash scripts/ci/setup-jenkins-local.sh` from the trusted checkout to
install the updated controller and worker together.

For a local timing replay after a PR merges, run the trusted worker with `refs/heads/main`,
the exact merge SHA at the tip of `main`, mode `pr`, a temporary report directory, and the
lane names to replay. The worker verifies the SHA and uses the first-parent diff. A direct
replay records local reports without publishing a GitHub status.

## GitHub coverage and rollback

On pushes to `main`, hosted `CI` runs static repository checks and hosted `Security` runs
independently. For release qualification, dispatch `CI` and `Production-path smoke` on the
candidate at the tip of `main`. Release preflight verifies the named jobs on the exact tagged
commit. AWS and Ubuntu compatibility workflows use their own triggers.

The per-PR Jenkins statuses are advisory while the branch ruleset is disabled. The staged
ruleset still names the Actions `check`, `postgres-migration`, and `browser-smoke` PR contexts.
Review the status integration and independent review gates before enabling merge enforcement.
See the [beta release runbook](beta-release-preparation.md).

To run full CI on demand, open **Actions → CI → Run workflow** and select the branch to test.
Between builds, run `bash scripts/ci/setup-jenkins-local.sh --disable-polling` to pause
scheduled scans. The toggle restarts the controller.
