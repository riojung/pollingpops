/** Use the beta API and replace the local model for the browser test. */
if (
  (process.env.BETA_E2E_SURVEY_SOURCE !== "true" &&
    process.env.BETA_E2E_IDEA_BOARD_SOURCE !== "true") ||
  process.env.NODE_ENV !== "test" ||
  process.env.ALLOW_IN_MEMORY !== "true" ||
  process.env.DATABASE_URL ||
  process.env.REDIS_URL
) {
  throw new Error("This fixture requires an opt-in in-memory beta test environment");
}

const port = Number(process.env.BETA_E2E_AUTHORING_PORT ?? Number(process.env.PORT ?? 4200) + 2);
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 11434) {
  throw new Error("Use a dedicated loopback port for the synthetic model");
}

const modelOrigin = "http://127.0.0.1:11434/";
const modelEndpoint = `${modelOrigin}api/chat`;
const fixtureEndpoint = `http://127.0.0.1:${port}/api/chat`;
const fetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(modelOrigin)) return fetch(input, init);
  if (url !== modelEndpoint) throw new Error("Unexpected local model endpoint in beta fixture");
  return fetch(
    input instanceof Request ? new Request(fixtureEndpoint, input) : fixtureEndpoint,
    init,
  );
};

const [{ loadConfig }, { startServer }, { MemoryRepository, createPlatformRepository }] =
  await Promise.all([
    import("../apps/server/src/config.js"),
    import("../apps/server/src/start-server.js"),
    import("../packages/db/src/index.js"),
  ]);
const config = loadConfig({ ...process.env, HOST: "127.0.0.1" });
const repository = new MemoryRepository({
  initialWorkspaceId: config.TEST_INITIAL_WORKSPACE_ID,
  initialPlan: config.TEST_INITIAL_PLAN,
});
if (process.env.BETA_E2E_SURVEY_SOURCE === "true") {
  await createPlatformRepository(repository).saveFeaturePolicy({
    expectedRevision: 0,
    features: { surveyPages: { enabled: true, plans: ["pro"] } },
  });
}
await startServer(config, repository);
