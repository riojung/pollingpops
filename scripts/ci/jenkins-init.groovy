import hudson.BulkChange
import hudson.model.ChoiceParameterDefinition
import hudson.model.FreeStyleProject
import hudson.model.ParametersDefinitionProperty
import hudson.model.Queue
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
import java.nio.file.LinkOption
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions

def jenkins = Jenkins.get()
def ciHome = jenkins.rootDir.toPath()
// Apply the private markers at boot. The Pipeline reads the scanner's applied label.
def agentJobsEnabled = Files.isRegularFile(ciHome.resolve('agent-jobs-enabled'), LinkOption.NOFOLLOW_LINKS)
def controllerExecutorsDisabled = agentJobsEnabled &&
    Files.isRegularFile(ciHome.resolve('controller-executors-disabled'), LinkOption.NOFOLLOW_LINKS)
def jobLabel = agentJobsEnabled ? jenkins.getLabel('pollingpops-colima') : jenkins.getSelfLabel()
def adminName = System.getenv('POLLINGPOPS_JENKINS_USER')
def password = Files.readString(ciHome.resolve('admin.password')).trim()
def realm = new HudsonPrivateSecurityRealm(false)
def roles = new FullControlOnceLoggedInAuthorizationStrategy()
roles.setAllowAnonymousRead(false)
jenkins.setSecurityRealm(realm)
jenkins.setAuthorizationStrategy(roles)
jenkins.setCrumbIssuer(new DefaultCrumbIssuer(true))
jenkins.setSlaveAgentPort(-1)
jenkins.setNumExecutors(controllerExecutorsDisabled ? 0 : 2)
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
if (agentJobsEnabled) {
    buildCommand = '''rm -f -- "$WORKSPACE/ci-artifacts/worker-reports.tar"
exec node /opt/pollingpops-jenkins/runtime/jenkins-agent-client.mjs build
'''
    scanCommand = '''exec node /opt/pollingpops-jenkins/runtime/jenkins-agent-client.mjs scan
'''
}
def buildJobName = 'polling-pops-ci'
def legacyJobName = 'polling-pops-ci-legacy'
def buildDescription = 'Run Polling Pops checks in the dedicated Colima worker.'
def buildRetention = { new LogRotator(30, 60, 14, 12) }
def configureBuildParameters = { job ->
    job.removeProperty(ParametersDefinitionProperty)
    job.addProperty(new ParametersDefinitionProperty([
        new StringParameterDefinition('PR_NUMBER', '', 'Required for selected PR checks. Leave empty for a main preflight or full build.', true),
        new StringParameterDefinition('PR_REVISION', '', 'Expected pull request head:base:merge SHAs. Leave empty for the current revision.', true),
        new ChoiceParameterDefinition('CI_MODE', ['preflight', 'pr', 'full'] as String[], 'Choose preflight, change-aware PR checks, or full release and investigation checks.')
    ]))
}
def configureJob = { String name, String command, String description, LogRotator retention, Closure customize ->
    def job = jenkins.getItem(name) ?: jenkins.createProject(FreeStyleProject, name)
    def change = new BulkChange(job)
    try {
        job.setDescription(description)
        job.setConcurrentBuild(false)
        job.setBuildDiscarder(retention)
        job.setAssignedLabel(jobLabel)
        job.getBuildersList().replaceBy([new Shell('#!/bin/sh\nset -eu\n' + command)])
        customize(job)
        change.commit()
    } finally {
        change.abort()
    }
}

def pipelineFile = ciHome.resolve('runtime/jenkins-pipeline.groovy')
def pipelinePlugins = ['workflow-job', 'workflow-cps', 'workflow-basic-steps', 'workflow-durable-task-step',
                       'pipeline-stage-step', 'script-security', 'junit']
def inactivePlugins = pipelinePlugins.findAll { jenkins.pluginManager.getPlugin(it)?.active != true }
def storedJob = { name -> Files.exists(ciHome.resolve('jobs').resolve(name).resolve('config.xml')) }

if (inactivePlugins || !Files.isRegularFile(pipelineFile)) {
    println('Polling Pops Pipeline is unavailable. Missing or inactive plugins: ' + inactivePlugins.join(', ') +
            '. Trusted definition present: ' + Files.isRegularFile(pipelineFile) + '.')
    def existingBuildJob = jenkins.getItem(buildJobName)
    // Preserve an unloaded Pipeline's config when its plugins are absent.
    if (existingBuildJob instanceof FreeStyleProject || (existingBuildJob == null && !storedJob(buildJobName))) {
        configureJob(buildJobName, buildCommand, buildDescription, buildRetention()) { job ->
            configureBuildParameters(job)
            def artifacts = new ArtifactArchiver('ci-artifacts/*.tar')
            artifacts.setAllowEmptyArchive(true)
            artifacts.setFollowSymlinks(false)
            job.getPublishersList().replaceBy([artifacts])
        }
    }
} else {
    def pluginLoader = jenkins.pluginManager.uberClassLoader
    def workflowJob = pluginLoader.loadClass('org.jenkinsci.plugins.workflow.job.WorkflowJob')
    def disableConcurrentBuilds = pluginLoader.loadClass('org.jenkinsci.plugins.workflow.job.properties.DisableConcurrentBuildsJobProperty')
    def cpsDefinition = pluginLoader.loadClass('org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition')
    def scriptApproval = pluginLoader.loadClass('org.jenkinsci.plugins.scriptsecurity.scripts.ScriptApproval')
    def groovyLanguage = pluginLoader.loadClass('org.jenkinsci.plugins.scriptsecurity.scripts.languages.GroovyLanguage')
    def script = Files.readString(pipelineFile)
    def definition = cpsDefinition.getConstructor(String, Boolean.TYPE).newInstance(script, false)
    // This exact script comes from the local trusted runtime that installed this hook.
    scriptApproval.get().preapprove(script, groovyLanguage.get())

    Queue.withLock({
        def job = jenkins.getItem(buildJobName)
        def legacyJob = jenkins.getItem(legacyJobName)
        if (job instanceof FreeStyleProject) {
            if (legacyJob != null || storedJob(legacyJobName)) {
                throw new IllegalStateException('Cannot migrate Polling Pops CI because the legacy job name is already in use.')
            }
            if (job.isBuilding() || job.isInQueue()) {
                throw new IllegalStateException('Wait for Polling Pops CI to finish and its queue to empty before migrating.')
            }
            boolean wasDisabled = job.isDisabled()
            job.disable()
            try {
                job.renameTo(legacyJobName)
            } catch (IOException migrationFailure) {
                if (!wasDisabled) job.enable()
                throw migrationFailure
            }
            legacyJob = job
            job = null
        }
        if (job == null) {
            if (storedJob(buildJobName)) {
                throw new IllegalStateException('Cannot configure Polling Pops CI because the existing job could not load.')
            }
            job = jenkins.createProject(workflowJob, buildJobName)
            if (legacyJob instanceof FreeStyleProject) {
                job.updateNextBuildNumber(legacyJob.getNextBuildNumber())
            }
        } else if (!workflowJob.isInstance(job)) {
            throw new IllegalStateException('Cannot configure Polling Pops CI because the build job name is already in use.')
        }

        def change = new BulkChange(job)
        try {
            job.setDescription(buildDescription)
            job.setBuildDiscarder(buildRetention())
            configureBuildParameters(job)
            if (job.getProperty(disableConcurrentBuilds) == null) {
                job.addProperty(disableConcurrentBuilds.getConstructor().newInstance())
            }
            job.setDefinition(definition)
            change.commit()
        } finally {
            change.abort()
        }
    } as Runnable)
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
