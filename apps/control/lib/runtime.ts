import "server-only";
import {
  PostgresRepository,
  createPlatformRepository,
  createAuthoringAiCloudSettingsRepository,
  createAuthoringAiAttemptRepository,
  createAuthoringAiRegistryRepository,
  createFeedbackRepository,
  assertRestrictedRuntimeDatabasePrincipal,
} from "@openround/db";
import {
  AuthoringAiCloudSettingsService,
  AuthoringAiRegistryService,
  loadControlConfig,
  localGeminiModel,
  ManagedOperatorOidcProvider,
  OperatorAuthService,
  OperatorService,
} from "@openround/control-plane";

let instance: Promise<ReturnType<typeof buildRuntime>> | undefined;
function buildRuntime() {
  const config = loadControlConfig();
  if (!config.CONTROL_ENABLED || !config.CONTROL_DATABASE_URL)
    throw new Error("Operator control is not configured");
  const repository = new PostgresRepository(config.CONTROL_DATABASE_URL);
  const platform = createPlatformRepository(repository);
  const auth = new OperatorAuthService(platform, config, new ManagedOperatorOidcProvider(config));
  const attempts = createAuthoringAiAttemptRepository(repository);
  const registryStore = createAuthoringAiRegistryRepository(repository);
  const cloudAiSettings = new AuthoringAiCloudSettingsService(
    createAuthoringAiCloudSettingsRepository(repository),
    registryStore,
    platform,
    config.AUTHORING_AI_SETTINGS_CREDENTIAL_KEY,
  );
  const registry = new AuthoringAiRegistryService(
    registryStore,
    {
      profile: config.AUTHORING_AI_PROVIDER_PROFILE,
      fallbackProfile: config.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE,
      roundSummaryProfile: config.AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE,
      requireApproval: config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL,
      localGemini: { selected: config.LOCAL_GEMINI_ENABLED, model: localGeminiModel },
      probeApiKey: config.AUTHORING_AI_PROBE_API_KEY,
      probeCredentials: config.AUTHORING_AI_PROBE_CREDENTIALS,
      allowLocalHttp:
        config.CONTROL_LOCAL_DEVELOPMENT &&
        config.OPENROUND_DEPLOYMENT_ENVIRONMENT === "development",
    },
    undefined,
    cloudAiSettings,
  );
  const operators = new OperatorService(
    platform,
    config.INTEGRATION_SECRET_KEY,
    async () => {
      const rows = await createFeedbackRepository(repository).list(undefined, 50);
      return rows.map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        category: row.category,
        message: row.message,
        page: row.page,
        allowContact: row.allowContact,
        contactEmail: row.allowContact ? row.contactEmail : null,
        createdAt: row.createdAt,
      }));
    },
    registry,
    () => attempts.summary(),
  );
  return { config, repository, platform, auth, operators, cloudAiSettings };
}
export async function controlRuntime() {
  if (!instance)
    instance = (async () => {
      const runtime = buildRuntime();
      await runtime.repository.initialize();
      if (runtime.config.NODE_ENV === "production") {
        assertRestrictedRuntimeDatabasePrincipal(
          await runtime.repository.inspectRuntimeDatabasePrincipal(),
        );
      }
      await runtime.auth.provisionConfiguredOperators();
      return runtime;
    })().catch((error: unknown) => {
      instance = undefined;
      throw error;
    });
  return instance;
}
