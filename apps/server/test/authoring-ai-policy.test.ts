import { MemoryRepository } from "@openround/db";
import { describe, expect, it } from "vitest";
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
