import hudson.BulkChange
import hudson.model.ChoiceParameterDefinition
import hudson.model.FreeStyleProject
import hudson.model.ParametersDefinitionProperty
import hudson.model.StringParameterDefinition
import hudson.model.User
import hudson.security.FullControlOnceLoggedInAuthorizationStrategy
import hudson.security.HudsonPrivateSecurityRealm
import hudson.security.csrf.DefaultCrumbIssuer
import hudson.tasks.ArtifactArchiver
import hudson.tasks.LogRotator
import hudson.tasks.Shell
import hudson.triggers.TimerTrigger
import jenkins.model.Jenkins
import jenkins.model.JenkinsLocationConfiguration
import jenkins.security.ApiTokenProperty

import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions

def jenkins = Jenkins.get()
def ciHome = jenkins.rootDir.toPath()
def adminName = System.getenv('POLLINGPOPS_JENKINS_USER')
def password = Files.readString(ciHome.resolve('admin.password')).trim()
def realm = new HudsonPrivateSecurityRealm(false)
def roles = new FullControlOnceLoggedInAuthorizationStrategy()
roles.setAllowAnonymousRead(false)
jenkins.setSecurityRealm(realm)
jenkins.setAuthorizationStrategy(roles)
jenkins.setCrumbIssuer(new DefaultCrumbIssuer(true))
jenkins.setSlaveAgentPort(-1)
jenkins.setNumExecutors(2)
jenkins.save()

def admin = User.getById(adminName, false)
if (admin?.getProperty(HudsonPrivateSecurityRealm.Details) == null) {
    admin = realm.createAccount(adminName, password)
}

def tokenFile = ciHome.resolve('api.token')
def permissions = PosixFilePermissions.fromString('rw-------')
def apiToken = admin.getProperty(ApiTokenProperty)
def token = Files.exists(tokenFile) ? Files.readString(tokenFile).trim() : ''
if (!apiToken.tokenStore.findMatchingToken(token)) {
    def tokenName = 'Polling Pops local scanner'
    apiToken.tokenStore.getTokenListSortedByName().findAll { it.name == tokenName }.each {
        apiToken.revokeToken(it.uuid)
    }
    token = apiToken.generateNewToken(tokenName).plainValue
    def stagedToken = Files.createTempFile(ciHome, '.api-token.', '.tmp', PosixFilePermissions.asFileAttribute(permissions))
    try {
        Files.writeString(stagedToken, token + '\n')
        Files.move(stagedToken, tokenFile, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } finally {
        Files.deleteIfExists(stagedToken)
    }
}
Files.setPosixFilePermissions(tokenFile, permissions)

def location = JenkinsLocationConfiguration.get()
location.setUrl(System.getenv('POLLINGPOPS_JENKINS_URL') + '/')
location.save()

def buildCommand = '''rm -f -- "$WORKSPACE/ci-artifacts/worker-reports.tar"
if ! docker --context "$POLLINGPOPS_DOCKER_CONTEXT" info >/dev/null 2>&1; then
    if [ ! -f "$HOME/.colima/pollingpops-ci/colima.yaml" ]; then
        printf '%s\\n' 'Create the dedicated pollingpops-ci Colima profile before building.' >&2
        exit 1
    fi
    colima start pollingpops-ci --activate=false --mount none --save-config=false
    docker --context "$POLLINGPOPS_DOCKER_CONTEXT" info >/dev/null
fi
exec node "$POLLINGPOPS_CI_HOME/runtime/jenkins-pr.mjs" build
'''
def scanCommand = '''exec node "$POLLINGPOPS_CI_HOME/runtime/jenkins-pr.mjs" scan
'''
def configureJob = { String name, String command, String description, LogRotator retention, Closure customize ->
    def job = jenkins.getItem(name) ?: jenkins.createProject(FreeStyleProject, name)
    def change = new BulkChange(job)
    try {
        job.setDescription(description)
        job.setConcurrentBuild(false)
        job.setBuildDiscarder(retention)
        job.getBuildersList().replaceBy([new Shell('#!/bin/sh\nset -eu\n' + command)])
        customize(job)
        change.commit()
    } finally {
        change.abort()
    }
}

configureJob('polling-pops-ci', buildCommand, 'Run Polling Pops checks in the dedicated Colima worker.', new LogRotator(30, 60, 14, 12)) { job ->
    job.removeProperty(ParametersDefinitionProperty)
    job.addProperty(new ParametersDefinitionProperty([
        new StringParameterDefinition('PR_NUMBER', '', 'Required for selected PR checks. Leave empty for a main preflight or full build.', true),
        new StringParameterDefinition('PR_REVISION', '', 'Expected pull request head:base:merge SHAs. Leave empty for the current revision.', true),
        new ChoiceParameterDefinition('CI_MODE', ['preflight', 'pr', 'full'] as String[], 'Choose preflight, change-aware PR checks, or full release and investigation checks.')
    ]))

    def artifacts = new ArtifactArchiver('ci-artifacts/*.tar')
    artifacts.setAllowEmptyArchive(true)
    artifacts.setFollowSymlinks(false)
    job.getPublishersList().replaceBy([artifacts])
}

configureJob('polling-pops-pr-scan', scanCommand, 'Look for Polling Pops pull requests that need local checks.', new LogRotator(7, 200)) { job ->
    def existingTrigger = job.getTrigger(TimerTrigger)
    if (existingTrigger != null) {
        existingTrigger.stop()
        job.removeTrigger(existingTrigger.getDescriptor())
    }
    if (Files.isRegularFile(ciHome.resolve('scanner-enabled'))) {
        def timer = new TimerTrigger('* * * * *')
        job.addTrigger(timer)
        timer.start(job, true)
    }
}
