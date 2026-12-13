import com.cloudbees.groovy.cps.NonCPS
import groovy.json.JsonException
import groovy.json.JsonSlurperClassic
import hudson.FilePath
import hudson.model.FreeStyleProject
import jenkins.model.Jenkins

import java.nio.file.NoSuchFileException

@NonCPS
boolean agentJobsEnabled() {
    def jenkins = Jenkins.get()
    def scanner = jenkins.getItemByFullName('polling-pops-pr-scan', FreeStyleProject)
    boolean useAgent = scanner?.getAssignedLabelString() == 'pollingpops-colima'
    if (!useAgent && jenkins.getNumExecutors() == 0) {
        throw new IllegalStateException('Polling Pops CI requires the pollingpops-colima scanner assignment or a built-in executor.')
    }
    return useAgent
}

@NonCPS
List<Map> reportedChecks(FilePath workspace) {
    def stateFile = workspace.child('ci-artifacts/pipeline-state.json')
    try {
        def snapshot = stateFile.read().withCloseable { input ->
            int limit = 16 * 1024
            byte[] bytes = input.readNBytes(limit + 1)
            if (bytes.length == 0 || bytes.length > limit) return null
            return new JsonSlurperClassic().parseText(new String(bytes, 'UTF-8'))
        }
        if (!(snapshot instanceof Map) || !(snapshot.steps instanceof List) || snapshot.steps.size() > 96) {
            return []
        }
        Set<String> names = new HashSet<>()
        List<Map> checks = []
        for (def entry : snapshot.steps) {
            if (!(entry instanceof Map) || !(entry.name instanceof String) || entry.name.length() > 64 ||
                    !(entry.name ==~ /[a-z0-9]+(?:-[a-z0-9]+)*/) || !names.add(entry.name) ||
                    !(entry.status == null || (entry.status instanceof Integer && entry.status in 0..255)) ||
                    !(entry.seconds == null || (entry.seconds instanceof Integer && entry.seconds >= 0)) ||
                    ((entry.seconds == null) != (entry.status == null))) {
                return []
            }
            checks.add([name: entry.name, seconds: entry.seconds, status: entry.status])
        }
        return checks
    } catch (JsonException ignored) {
        return []
    } catch (IOException failure) {
        // A remote FilePath reports the read error through a Remoting pipe.
        for (Throwable cause = failure; cause != null; cause = cause.cause) {
            if (cause instanceof NoSuchFileException) return []
        }
        throw failure
    }
}

@NonCPS
String checkLabel(String name) {
    if (name == 'ci-runtime-tests') return 'CI Runtime Tests'
    if (name == 'package-tests') return 'Package Unit Tests'
    if (name == 'postgres-tests') return 'PostgreSQL Tests'
    if (name == 'server-tests') return 'Server Integration Tests'
    return name.tokenize('-').collect { it.capitalize() }.join(' ')
}

boolean useAgent = agentJobsEnabled()
node(useAgent ? 'pollingpops-colima' : 'built-in') {
    boolean workerFinished = false
    try {
        stage(useAgent ? 'Prepare worker workspace' : 'Prepare Colima') {
            dir('ci-artifacts') { deleteDir() }
            if (!useAgent) {
                sh(label: 'Start dedicated Colima profile', script: '''#!/bin/sh
set -eu
if ! docker --context "$POLLINGPOPS_DOCKER_CONTEXT" info >/dev/null 2>&1; then
    if [ ! -f "$HOME/.colima/pollingpops-ci/colima.yaml" ]; then
        printf '%s\\n' 'Create the dedicated pollingpops-ci Colima profile before building.' >&2
        exit 1
    fi
    colima start pollingpops-ci --activate=false --mount none --save-config=false
    docker --context "$POLLINGPOPS_DOCKER_CONTEXT" info >/dev/null
fi
''')
            }
        }
        parallel(
            'Worker': {
                try {
                    stage('Run isolated worker') {
                        sh(label: 'Run Polling Pops checks', script: useAgent ? '''#!/bin/sh
set -eu
POLLINGPOPS_CI_PIPELINE=1 exec node /opt/pollingpops-jenkins/runtime/jenkins-agent-client.mjs build
''' : '''#!/bin/sh
set -eu
POLLINGPOPS_CI_PIPELINE=1 exec node "$POLLINGPOPS_CI_HOME/runtime/jenkins-pr.mjs" build
''')
                    }
                } finally {
                    workerFinished = true
                }
            },
            'Checks': {
                catchError(buildResult: 'SUCCESS', stageResult: 'UNSTABLE', catchInterruptions: false,
                           message: 'Could not display worker check progress.') {
                    def workspace = getContext(FilePath)
                    int index = 0
                    while (true) {
                        List<Map> checks = []
                        waitUntil(quiet: true, initialRecurrencePeriod: 1000) {
                            // Read after checking completion so the final snapshot is visible.
                            boolean finished = workerFinished
                            checks = reportedChecks(workspace)
                            return finished || index < checks.size()
                        }
                        if (index >= checks.size()) break

                        Map check = checks[index]
                        stage(checkLabel(check.name)) {
                            if (check.status == null) {
                                waitUntil(quiet: true, initialRecurrencePeriod: 1000) {
                                    boolean finished = workerFinished
                                    List<Map> latest = reportedChecks(workspace)
                                    if (index < latest.size() && latest[index].name == check.name) {
                                        check = latest[index]
                                    }
                                    // A later check means the worker has moved past an unreported result.
                                    return finished || check.status != null || index + 1 < latest.size()
                                }
                            }
                            // Worker output can supply display data. The durable shell owns the build result.
                            if (check.status == null) {
                                catchError(buildResult: 'SUCCESS', stageResult: 'UNSTABLE', catchInterruptions: false) {
                                    error('The worker did not report a completion for this check.')
                                }
                            } else {
                                echo("Completed in ${check.seconds}s (status ${check.status}).")
                                if (check.status != 0) {
                                    catchError(buildResult: 'SUCCESS', stageResult: 'FAILURE', catchInterruptions: false) {
                                        error('The worker reported a failed check.')
                                    }
                                }
                            }
                        }
                        index++
                    }
                }
            },
            failFast: false
        )
    } finally {
        stage('Publish test results') {
            if (fileExists('ci-artifacts/worker-reports.tar')) {
                archiveArtifacts(artifacts: 'ci-artifacts/worker-reports.tar', allowEmptyArchive: true,
                                 followSymlinks: false)
                catchError(buildResult: 'UNSTABLE', stageResult: 'FAILURE', catchInterruptions: false,
                           message: 'Could not publish worker test results.') {
                    int importStatus = sh(label: 'Sanitize worker reports', returnStatus: true, script: useAgent ? '''#!/bin/sh
set -eu
exec /usr/bin/python3 /opt/pollingpops-jenkins/runtime/jenkins-junit-import.py ci-artifacts/worker-reports.tar ci-artifacts/junit
''' : '''#!/bin/sh
set -eu
exec /usr/bin/python3 "$POLLINGPOPS_CI_HOME/runtime/jenkins-junit-import.py" ci-artifacts/worker-reports.tar ci-artifacts/junit
''')
                    if (fileExists('ci-artifacts/junit')) {
                        junit(testResults: 'ci-artifacts/junit/**/*.xml', allowEmptyResults: true,
                              skipPublishingChecks: true, skipMarkingBuildUnstable: true)
                    }
                    if (importStatus != 0) {
                        error('Some worker reports could not be imported. See the import log.')
                    }
                }
            }
        }
    }
}
