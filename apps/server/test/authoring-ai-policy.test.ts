import { authoringAiOperations } from "@openround/contracts";
import {
  AuthoringAiProviderProfileSchema,
  fingerprintAuthoringAiProvider,
  localOllamaLoopbackEndpoint,
  localOllamaModel,
  localOllamaProvider,
  type AuthoringAiProviderProfile,
} from "@openround/control-plane";
import {
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  type MemoryPlatformRepository,
  MemoryRepository,
} from "@openround/db";
import { describe, expect, it, vi } from "vitest";
import {
  createAuthoringAiPolicy,
  configuredAuthoringAiProviderArgs,
} from "../src/authoring-ai-policy.js";
import { configureAuthoringAiProviders } from "../src/authoring-ai-providers.js";
import { ConfigSchema } from "../src/config.js";

const workspaceId = "10000000-0000-4000-8000-000000000001";
const profile = {
  schemaVersion: 1,
  id: "synthetic-profile",
  revision: 2,
  adapter: "openai_compatible",
  endpoint: "https://provider.example/v1/chat/completions",
  provider: "approved-provider",
  model: "approved-model",
  modelVersion: "test-revision",
  processingRegion: "test-region",
  storageRegion: "test-region",
  credentialRef: "AUTHORING_AI_API_KEY",
  dataClass: "creator_source",
  structuredOutput: true,
  operations: ["round_source"],
  status: "active",
} as const;

const configInput = {
  NODE_ENV: "test",
  OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
  AUTHORING_AI_MODE: "openai_compatible",
  AUTHORING_AI_ENDPOINT: profile.endpoint,
  AUTHORING_AI_PROVIDER_NAME: profile.provider,
  AUTHORING_AI_MODEL: profile.model,
  AUTHORING_AI_API_KEY: "synthetic-key",
  AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify(profile),
  FEATURE_PRESENTATIONS: "true",
  FEATURE_UX_BETA: "true",
  UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
};
const providers = {
  round_source: true,
  round_brief: true,
  presentation_outline: true,
  presentation_text: true,
  presentation_questions: true,
};

describe("deployment-managed authoring AI", () => {
  it("checks Round brief policy separately from Presentation rollout and respects both Round preferences", async () => {
    const config = ConfigSchema.parse({
      FEATURE_UX_BETA: "true",
      FEATURE_BUILDER_V2: "true",
      UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
    });
    const repository = new MemoryRepository();
    const policy = createAuthoringAiPolicy(repository, config, providers);
    const disabled = vi.spyOn(repository, "getWorkspaceAuthoringAiDisabledOperations");
    const decision = policy.generationDecision("round_brief");
    expect(await decision(workspaceId)).toBe("allowed");
    const outsideBeta = createAuthoringAiPolicy(repository, ConfigSchema.parse({}), providers);
    expect(await outsideBeta.generationDecision("round_brief")(workspaceId)).toBe("denied");
    disabled.mockResolvedValue(["round_source"]);
    expect(await decision(workspaceId)).toBe("denied");
    disabled.mockResolvedValue(["round_brief"]);
    expect(await decision(workspaceId)).toBe("denied");
    expect(await policy.generationDecision("round_source")(workspaceId)).toBe("allowed");
  });

  it("passes the configured model version to each Presentation adapter", () => {
    const config = ConfigSchema.parse({
      ...configInput,
      AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
    });
    const { outline, text, questions } = configureAuthoringAiProviders(
      new MemoryRepository(),
      config,
    );
    for (const route of [outline, text, questions]) {
      expect(route.primary?.modelVersion).toBe(profile.modelVersion);
    }
  });

  it.each([
    ["direct local", {}, "json_schema"],
    [
      "registry approval required",
      { AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true" },
      "json_object",
    ],
    ["authenticated endpoint", { AUTHORING_AI_API_KEY: "synthetic-key" }, "json_object"],
  ] as const)(
    "requests the qualified structured format for %s authoring",
    async (_label, extra, format) => {
      const local = {
        NODE_ENV: "test",
        OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
        AUTHORING_AI_MODE: "openai_compatible",
        AUTHORING_AI_ENDPOINT: localOllamaLoopbackEndpoint,
        AUTHORING_AI_MODEL: localOllamaModel,
        AUTHORING_AI_PROVIDER_NAME: localOllamaProvider,
      };
      const {
        round,
        questions,
        text: textAssistance,
      } = configureAuthoringAiProviders(
        new MemoryRepository(),
        ConfigSchema.parse({ ...local, ...extra }),
      );
      const fetcher = vi.fn(async (_endpoint: string, _request: RequestInit) =>
        Response.json({ choices: [{ message: { content: "{}" } }] }),
      );
      vi.stubGlobal("fetch", fetcher);
      try {
        const text = "Give each team two tally cards.";
        await round.primary!.generate({
          sourceType: "pasted_text",
          sourceName: "Team tally exercise",
          characterCount: text.length,
          sections: [{ locator: "paragraph 1", text }],
        });
        await questions.primary!.generate({
          title: "Team tally exercise",
          sections: [{ locator: "body paragraph 1", text }],
          outputLanguage: "en",
        });
        for (const targetLanguage of ["pt", "es", "it"] as const) {
          await textAssistance.primary!.generate({
            text,
            role: "body",
            operation: "translate",
            targetLanguage,
          });
        }
        await textAssistance.primary!.generate({ text, role: "body", operation: "rewrite" });
        const responseFormats = fetcher.mock.calls.map(
          ([, init]) => JSON.parse(String(init.body)).response_format,
        );
        expect(responseFormats.map(({ type }) => type)).toEqual([
          format,
          format,
          format,
          format,
          "json_object",
          "json_object",
        ]);
        if (format === "json_schema") {
          for (const responseFormat of responseFormats.slice(2, 4)) {
            expect(responseFormat).toMatchObject({
              type: "json_schema",
              json_schema: {
                strict: true,
                schema: {
                  properties: { text: { type: "string" } },
                  required: ["text"],
                  additionalProperties: false,
                },
              },
            });
            expect(Object.keys(responseFormat.json_schema.schema.properties)).toEqual(["text"]);
          }
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("binds approval to the configured route and exposes only per-operation decisions", async () => {
    const config = ConfigSchema.parse(configInput);
    const policy = createAuthoringAiPolicy(new MemoryRepository(), config, providers);
    expect(configuredAuthoringAiProviderArgs(config)).toEqual([
      profile.endpoint,
      "synthetic-key",
      profile.model,
      profile.provider,
    ]);
    const settings = await policy.settings(workspaceId);
    expect(settings.operations.round_source).toEqual({ enabled: true, available: true });
    expect(settings.operations.presentation_outline).toEqual({
      enabled: true,
      available: false,
      reason: "operation_unavailable",
    });
    expect(JSON.stringify(settings)).not.toContain("synthetic-key");
    expect(JSON.stringify(settings)).not.toContain(profile.endpoint);
    expect(await policy.canGenerate("presentation_outline")(workspaceId)).toBe(false);
  });

  it.each([
    [{ AUTHORING_AI_API_KEY: "" }, "provider_unavailable"],
    [{ AUTHORING_AI_MODEL: "different-model" }, "provider_unavailable"],
    [
      { AUTHORING_AI_ENDPOINT: "https://other.example/v1/chat/completions" },
      "provider_unavailable",
    ],
    [
      { AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify({ ...profile, status: "paused" }) },
      "operator_paused",
    ],
    [
      { AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify({ ...profile, structuredOutput: false }) },
      "operation_unavailable",
    ],
  ])(
    "blocks new requests when the deployment cannot honor the profile: %j",
    async (override, reason) => {
      const config = ConfigSchema.parse({ ...configInput, ...override });
      const policy = createAuthoringAiPolicy(new MemoryRepository(), config, providers);
      expect(await policy.canGenerate("round_source")(workspaceId)).toBe(false);
      expect(await policy.generationDecision("round_source")(workspaceId)).toBe(
        reason === "operator_paused" ? "paused" : "denied",
      );
      expect((await policy.settings(workspaceId)).operations.round_source).toEqual({
        enabled: true,
        available: false,
        reason,
      });
    },
  );

  it("requires the passing approval of the exact revision when registry enforcement is on", async () => {
    const repository = new MemoryRepository();
    const config = ConfigSchema.parse({
      ...configInput,
      AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
    });
    const runtimeProfile = config.AUTHORING_AI_PROVIDER_PROFILE!;
    const registry = createAuthoringAiRegistryRepository(repository);
    const policy = createAuthoringAiPolicy(repository, config, providers);
    const action = {
      id: profile.id,
      revision: profile.revision,
      actorId: "synthetic-tester",
      requestId: "synthetic-request",
      reason: "Verify the exact activity profile",
    };

    const admit = policy.canGenerate("round_source");
    const generate = policy.generationDecision("round_source");
    expect(await admit(workspaceId)).toBe(false);
    expect(await generate(workspaceId)).toBe("paused");
    await registry.register({
      ...action,
      profile: { ...runtimeProfile, credentialRef: undefined },
      fingerprint: fingerprintAuthoringAiProvider(runtimeProfile),
    });
    await registry.recordTest({ ...action, result: "passed", expectedVersion: 1 });
    expect(await admit(workspaceId)).toBe(false);
    await registry.approve({ ...action, actorId: "synthetic-approver", expectedVersion: 2 });
    expect(await admit(workspaceId)).toBe(true);
    expect(await generate(workspaceId)).toBe("allowed");
    expect(await policy.canGenerate("presentation_outline")(workspaceId)).toBe(false);

    for (const overrides of [
      { modelVersion: "untested-model-version" },
      { operations: ["round_source", "presentation_text"] },
      { status: "paused" },
      { revision: profile.revision + 1 },
    ]) {
      const changed = ConfigSchema.parse({
        ...configInput,
        AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
        AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify({ ...profile, ...overrides }),
      });
      expect(
        await createAuthoringAiPolicy(repository, changed, providers).canGenerate("round_source")(
          workspaceId,
        ),
      ).toBe(false);
    }
    let completeWorkspaceRead!: (deleting: boolean) => void;
    const workspaceRead = new Promise<boolean>((resolve) => {
      completeWorkspaceRead = resolve;
    });
    const deletionCheck = vi
      .spyOn(repository, "workspaceDeletionStarted")
      .mockReturnValueOnce(workspaceRead);
    const inFlightDecision = generate(workspaceId);
    expect(deletionCheck).toHaveBeenCalledWith(workspaceId);
    const revoked = await registry.revoke({
      ...action,
      actorId: "synthetic-approver",
      expectedVersion: 3,
    });
    completeWorkspaceRead(false);
    expect(revoked?.status).toBe("revoked");
    expect(await inFlightDecision).toBe("paused");
    expect(await admit(workspaceId)).toBe(false);
    expect(await generate(workspaceId)).toBe("paused");
  });

  it("fails closed with registry enforcement on and no deployment profile", async () => {
    const config = ConfigSchema.parse({
      ...configInput,
      AUTHORING_AI_PROVIDER_PROFILE: "",
      AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
    });
    const policy = createAuthoringAiPolicy(new MemoryRepository(), config, providers);
    expect(await policy.canGenerate("round_source")(workspaceId)).toBe(false);
  });

  it("requires explicit activation when a profile is supplied and rejects embedded credentials", () => {
    const config = ConfigSchema.parse({
      ...configInput,
      AUTHORING_AI_MODE: "local_ollama_default",
    });
    expect(configuredAuthoringAiProviderArgs(config)).toBeNull();
    expect(
      ConfigSchema.safeParse({
        ...configInput,
        AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify({
          ...profile,
          endpoint: "https://provider.example/?token=test",
        }),
      }).success,
    ).toBe(false);
  });
});

describe("versioned provider routing", () => {
  const primary = AuthoringAiProviderProfileSchema.parse({
    ...profile,
    credentialRef: "primary-slot",
    credentialVersion: "v1",
    operations: ["round_source", "presentation_outline"],
  });
  const standby = AuthoringAiProviderProfileSchema.parse({
    ...profile,
    id: "standby-provider",
    endpoint: "https://standby.example/v1/chat/completions",
    credentialRef: "standby-slot",
    credentialVersion: "v2",
  });
  const credentials = {
    "primary-slot": { version: "v1", apiKey: "synthetic-primary" },
    "standby-slot": { version: "v2", apiKey: "synthetic-standby" },
  };
  function config(
    overrides: Record<string, string> = {},
    routes: { primary?: AuthoringAiProviderProfile; standby?: AuthoringAiProviderProfile } = {},
  ) {
    return ConfigSchema.parse({
      ...configInput,
      AUTHORING_AI_API_KEY: "",
      AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
      AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify(routes.primary ?? primary),
      AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: JSON.stringify(routes.standby ?? standby),
      AUTHORING_AI_CREDENTIALS: JSON.stringify(credentials),
      ...overrides,
    });
  }
  async function approve(repository: MemoryRepository, route: AuthoringAiProviderProfile) {
    const registry = createAuthoringAiRegistryRepository(repository);
    const action = {
      id: route.id,
      revision: route.revision,
      actorId: "synthetic-tester",
      reason: "Qualify the synthetic standby provider",
      requestId: "synthetic-request",
    };
    await registry.register({
      ...action,
      profile: route,
      fingerprint: fingerprintAuthoringAiProvider(route),
    });
    await registry.recordTest({ ...action, expectedVersion: 1, result: "passed" });
    const reviewer = { ...action, actorId: "synthetic-reviewer", expectedVersion: 3 };
    expect(await registry.approve({ ...reviewer, expectedVersion: 2 })).toMatchObject({
      status: "approved",
    });
    return () => registry.revoke(reviewer);
  }

  it("selects only the independently approved standby and preserves global and workspace blocks", async () => {
    const repository = new MemoryRepository();
    const revokePrimary = await approve(repository, primary);
    const fallbackProvider = { providerName: standby.provider };
    const policy = createAuthoringAiPolicy(repository, config(), providers);
    const choose = policy.workerDecision("round_source", fallbackProvider);
    expect(await choose(workspaceId)).toBe("allowed");
    expect(await revokePrimary()).toMatchObject({ status: "revoked" });
    expect(await policy.canGenerate("round_source")(workspaceId)).toBe(false);
    expect(await choose(workspaceId)).toBe("paused");
    const revokeStandby = await approve(repository, standby);
    expect(await policy.canGenerate("round_source")(workspaceId)).toBe(true);
    expect(await choose(workspaceId)).toEqual({ provider: fallbackProvider });
    expect(await policy.canGenerate("presentation_outline")(workspaceId)).toBe(false);

    const platform = createPlatformRepository(repository);
    await platform.setWorkerControl("authoring", true);
    expect(await choose(workspaceId)).toBe("paused");
    await platform.setWorkerControl("authoring", false);
    const paused = createAuthoringAiPolicy(
      repository,
      config({}, { primary: { ...primary, status: "paused" } }),
      providers,
    );
    expect(await paused.workerDecision("round_source", fallbackProvider)(workspaceId)).toBe(
      "paused",
    );
    vi.spyOn(repository, "getWorkspaceAuthoringAiDisabledOperations").mockResolvedValue([
      "round_source",
    ]);
    expect(await choose(workspaceId)).toBe("denied");
    vi.restoreAllMocks();
    await revokeStandby();
    expect(await choose(workspaceId)).toBe("paused");
  });

  it.each([
    ["authoring", primary],
    ["authoring-ai", standby],
  ])("honors a confirmed %s pause while dispatch approval is pending", async (controlId, route) => {
    const repository = new MemoryRepository();
    await approve(repository, route);
    const fallbackProvider = { providerName: standby.provider };
    const policy = createAuthoringAiPolicy(repository, config(), providers);
    const choose = policy.workerDecision("round_source", fallbackProvider);
    const allowed = route === primary ? "allowed" : { provider: fallbackProvider };
    expect(await choose(workspaceId)).toEqual(allowed);

    const platform = createPlatformRepository(repository) as MemoryPlatformRepository;
    const { memoryStore } = platform;
    const read = memoryStore.read.bind(memoryStore);
    let markPending!: () => void;
    let completeApprovalRead!: () => void;
    const approvalPending = new Promise<void>((resolve) => {
      markPending = resolve;
    });
    const approvalRead = new Promise<void>((resolve) => {
      completeApprovalRead = resolve;
    });
    const snapshot = vi.spyOn(memoryStore, "read").mockImplementationOnce(async (work) => {
      markPending();
      await approvalRead;
      return read(work);
    });

    try {
      const decision = choose(workspaceId);
      await approvalPending;
      await platform.setWorkerControl(controlId, true);
      completeApprovalRead();
      expect(await decision).toBe("paused");
      expect(snapshot).toHaveBeenCalledTimes(1);
    } finally {
      completeApprovalRead();
      snapshot.mockRestore();
    }
    await platform.setWorkerControl(controlId, false);
    expect(await choose(workspaceId)).toEqual(allowed);
  });

  it("binds a rotated credential to the approved revision without reusing a legacy or stale key", async () => {
    const repository = new MemoryRepository();
    await approve(repository, primary);
    await approve(repository, standby);
    const fallbackProvider = { providerName: standby.provider };
    const wrongVersion = config({
      AUTHORING_AI_API_KEY: "synthetic-legacy-key",
      AUTHORING_AI_CREDENTIALS: JSON.stringify({
        ...credentials,
        "primary-slot": { version: "v2", apiKey: "synthetic-rotated" },
      }),
    });
    expect(configuredAuthoringAiProviderArgs(wrongVersion)?.[1]).toBeUndefined();
    expect(
      await createAuthoringAiPolicy(repository, wrongVersion, providers).workerDecision(
        "round_source",
        fallbackProvider,
      )(workspaceId),
    ).toEqual({ provider: fallbackProvider });

    const changed = { ...primary, credentialVersion: "v2" };
    const rotatedConfig = config(
      {
        AUTHORING_AI_CREDENTIALS: JSON.stringify({
          ...credentials,
          "primary-slot": { version: "v2", apiKey: "synthetic-rotated" },
        }),
      },
      { primary: changed },
    );
    expect(configuredAuthoringAiProviderArgs(rotatedConfig)?.[1]).toBe("synthetic-rotated");
    expect(
      await createAuthoringAiPolicy(repository, rotatedConfig, providers).workerDecision(
        "round_source",
        fallbackProvider,
      )(workspaceId),
    ).toEqual({ provider: fallbackProvider });

    const revision = { ...changed, revision: primary.revision + 1 };
    await approve(repository, revision);
    const updated = { ...rotatedConfig, AUTHORING_AI_PROVIDER_PROFILE: revision };
    expect(
      await createAuthoringAiPolicy(repository, updated, providers).workerDecision(
        "round_source",
        fallbackProvider,
      )(workspaceId),
    ).toBe("allowed");
  });

  it("avoids standby egress when its credential is stale, its profile is paused, or its identity changed", async () => {
    const repository = new MemoryRepository();
    await approve(repository, standby);
    const fallbackProvider = { providerName: standby.provider };
    for (const configured of [
      config({
        AUTHORING_AI_CREDENTIALS: JSON.stringify({ "primary-slot": credentials["primary-slot"] }),
      }),
      config({}, { standby: { ...standby, status: "paused" } }),
      config({}, { standby: { ...standby, modelVersion: "unqualified" } }),
    ]) {
      const policy = createAuthoringAiPolicy(repository, configured, providers);
      expect(await policy.canGenerate("round_source")(workspaceId)).toBe(false);
      expect(await policy.workerDecision("round_source", fallbackProvider)(workspaceId)).toBe(
        "paused",
      );
    }
  });

  it("reuses each revision approval within settings and checks again for a worker send", async () => {
    const repository = new MemoryRepository();
    const operations = authoringAiOperations.filter(
      (operation) => operation !== "round_brief" && operation !== "round_summary",
    );
    const primaryRoute = { ...primary, operations };
    const standbyRoute = { ...standby, operations };
    const revokePrimary = await approve(repository, primaryRoute);
    const revokeStandby = await approve(repository, standbyRoute);
    await revokePrimary();
    const platform = createPlatformRepository(repository) as MemoryPlatformRepository;
    const get = vi.spyOn(platform.memoryStore, "getSync");
    const registryReads = () =>
      get.mock.calls
        .filter(([kind]) => kind === "authoring_ai_provider_registry")
        .map(([, id]) => id);
    const primaryKey = JSON.stringify([primary.id, primary.revision]);
    const standbyKey = JSON.stringify([standby.id, standby.revision]);

    try {
      const policy = createAuthoringAiPolicy(
        repository,
        config({}, { primary: primaryRoute, standby: standbyRoute }),
        { ...providers, round_brief: false },
      );
      const settings = await policy.settings(workspaceId);
      for (const operation of operations) {
        expect(settings.operations[operation]).toEqual({ enabled: true, available: true });
      }
      expect(settings.operations.round_brief?.available).toBe(false);
      expect(settings.operations.round_summary).toBeUndefined();
      expect(registryReads()).toEqual([primaryKey, standbyKey]);

      await revokeStandby();
      get.mockClear();
      const choose = policy.workerDecision("round_source", { providerName: standby.provider });
      expect(await choose(workspaceId)).toBe("paused");
      expect(registryReads()).toEqual([primaryKey, standbyKey]);
    } finally {
      get.mockRestore();
    }
  });
});
