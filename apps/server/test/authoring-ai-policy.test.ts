import { fingerprintAuthoringAiProvider } from "@openround/control-plane";
import { createAuthoringAiRegistryRepository, MemoryRepository } from "@openround/db";
import { describe, expect, it, vi } from "vitest";
import {
  createAuthoringAiPolicy,
  configuredAuthoringAiProviderArgs,
} from "../src/authoring-ai-policy.js";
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
  presentation_outline: true,
  presentation_text: true,
  presentation_questions: true,
};

describe("deployment-managed authoring AI", () => {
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
      profile: runtimeProfile,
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
