import {
  fingerprintAuthoringAiProvider,
  type AuthoringAiProviderProfile,
} from "@openround/control-plane";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthoringAiProviderError,
  requestAuthoringAiOutput,
} from "../src/authoring-ai-transport.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { bindRoundSummaryEvidence } from "../src/round-summary-assistance-binding.js";
import {
  configuredRoundSummaryProvider,
  generateRoundSummarySelection,
  roundSummaryProviderInputFits,
} from "../src/round-summary-generation.js";

const endpoint = "http://127.0.0.1:11434/v1/chat/completions";
const baseConfig = loadConfig({
  NODE_ENV: "test",
  OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
});
const localProfile = {
  schemaVersion: 1,
  id: "round-summary-local",
  revision: 1,
  adapter: "openai_compatible",
  endpoint,
  provider: "ollama",
  model: "qwen3:8b",
  modelVersion: "qualified-local-revision",
  processingRegion: "same-host",
  storageRegion: "same-host",
  dataClass: "approved_report_aggregates",
  structuredOutput: true,
  operations: ["round_summary"],
  status: "active",
} satisfies AuthoringAiProviderProfile;
const remoteProfile = {
  ...localProfile,
  id: "round-summary-hosted",
  endpoint: "https://provider.example.test/v1/chat/completions",
  provider: "summary-provider",
  model: "summary-model",
  modelVersion: "qualified-hosted-revision",
  credentialRef: "summary",
  credentialVersion: "1",
} satisfies AuthoringAiProviderProfile;
const config = {
  ...baseConfig,
  AUTHORING_AI_MODE: "openai_compatible",
  AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: localProfile,
  ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: fingerprintAuthoringAiProvider(localProfile),
} satisfies AppConfig;
const remoteUsageProfile = {
  endpoint: remoteProfile.endpoint,
  provider: remoteProfile.provider,
  model: remoteProfile.model,
  billingAccount: "synthetic",
  inputTokenLimit: 4_096,
  pricing: { inputUsdMicrosPerMillion: 100, outputUsdMicrosPerMillion: 200 },
};
const remoteConfig = {
  ...config,
  AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: remoteProfile,
  AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: remoteUsageProfile,
  AUTHORING_AI_API_KEY: "unrelated-test-credential",
  AUTHORING_AI_CREDENTIALS: { summary: { version: "1", apiKey: "summary-test-credential" } },
  ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: fingerprintAuthoringAiProvider(remoteProfile),
};
const clientRequestId = "b35ef6f0-868d-46d8-9c88-1d7a9ee6602f";
const source = {
  kind: "synthetic_fixture",
  fixtureId: "synthetic-source-reference",
  fixtureRevision: "synthetic-source-revision",
} as const;
const evidence = [
  { id: "question-3", kind: "question_accuracy", numerator: 4, denominator: 6, percent: 66.7 },
  { id: "recovery-1", kind: "linked_recovery", numerator: 7, denominator: 7, percent: 100 },
] as const;
const bound = bindRoundSummaryEvidence(source, evidence);
const nextStep = { evidenceId: "question-3", action: "review_and_recheck" };
const selection = { observations: ["recovery-1", "question-3"], nextSteps: [nextStep] };
function mockFetch(implementation: typeof fetch) {
  const fetcher = vi.fn(implementation);
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function ollamaResponse(output: unknown, doneReason = "stop") {
  return Response.json({
    done: true,
    done_reason: doneReason,
    prompt_eval_count: 123,
    eval_count: 42,
    message: { content: JSON.stringify(output) },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Round summary provider adapter", () => {
  it.each([
    ["local", config],
    ["hosted", remoteConfig],
  ] as const)("withholds the approved %s route when authoring AI is disabled", (_, enabled) => {
    expect(configuredRoundSummaryProvider(enabled)).not.toBeNull();
    expect(
      configuredRoundSummaryProvider({ ...enabled, AUTHORING_AI_MODE: "disabled" }),
    ).toBeNull();
  });

  it("sends only approved counts and a selection schema to native loopback Ollama", async () => {
    const beforeFetch = vi.fn();
    const observeUsage = vi.fn();
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetcher = mockFetch(async () => {
      expect(beforeFetch).toHaveBeenCalledTimes(1);
      const response = ollamaResponse(selection);
      response.headers.set("x-request-id", "local-request-id");
      return response;
    });
    const input = {
      ...bound,
      workspaceId: "ed908156-c523-43c3-91f2-6a5ffac79d97",
      evidence: bound.evidence.map((row) => ({ ...row, questionPrompt: "PRIVATE_PROMPT" })),
    };

    const provider = configuredRoundSummaryProvider(config)!;
    expect(provider).toMatchObject({
      deployment: { id: localProfile.id, revision: localProfile.revision },
      usageProfile: {
        endpoint,
        inputTokenLimit: 16_384 - 512,
        pricing: { inputUsdMicrosPerMillion: 0, outputUsdMicrosPerMillion: 0 },
      },
    });
    await expect(
      generateRoundSummarySelection(input, provider, beforeFetch, {
        clientRequestId,
        observeUsage,
      }),
    ).resolves.toEqual(selection);
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 123, outputTokens: 42 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledWith(45_000);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "qwen3:8b",
      stream: false,
      think: false,
      truncate: false,
      shift: false,
      options: { num_ctx: 16_384, num_predict: 512 },
      format: {
        additionalProperties: false,
        required: ["observations", "nextSteps"],
        properties: {
          observations: { items: { enum: ["question-3", "recovery-1"] } },
          nextSteps: {
            items: {
              additionalProperties: false,
              properties: {
                evidenceId: { enum: ["question-3"] },
                action: { const: "review_and_recheck" },
              },
            },
          },
        },
      },
    });
    expect(body.messages).toEqual([
      { role: "system", content: expect.stringMatching(/private facilitator review of a Round/) },
      { role: "user", content: JSON.stringify({ evidence }) },
    ]);
    for (const privateValue of [
      input.workspaceId,
      "PRIVATE_PROMPT",
      ...Object.values(bound.binding),
    ]) {
      if (typeof privateValue === "string") expect(init?.body).not.toContain(privateValue);
    }
  });

  it.each([
    { NODE_ENV: "production" },
    { OPENROUND_DEPLOYMENT_ENVIRONMENT: undefined },
    { OPENROUND_DEPLOYMENT_ENVIRONMENT: "staging" },
    { OPENROUND_DEPLOYMENT_ENVIRONMENT: "production" },
    { AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: undefined },
    { ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: undefined },
    { ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: "0".repeat(64) },
    { AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: remoteUsageProfile },
  ] satisfies Partial<AppConfig>[])("blocks ineligible local configuration %j", (override) => {
    expect(configuredRoundSummaryProvider({ ...config, ...override })).toBeNull();
  });

  it.each([
    { endpoint: "http://localhost:11434/v1/chat/completions" },
    { endpoint: "http://host.docker.internal:11434/v1/chat/completions" },
    { endpoint: `${endpoint}?key=private` },
    { model: "qwen3:30b" },
    { provider: "different-provider" },
    { credentialRef: "AUTHORING_AI_API_KEY" },
    { credentialRef: "summary", credentialVersion: "1" },
    { status: "paused" },
    { structuredOutput: false },
  ] satisfies Partial<AuthoringAiProviderProfile>[])(
    "blocks ineligible local profile %j despite an exact pin",
    (override) => {
      const profile = { ...localProfile, ...override };
      expect(
        configuredRoundSummaryProvider({
          ...config,
          AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: profile,
          ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: fingerprintAuthoringAiProvider(profile),
        }),
      ).toBeNull();
    },
  );

  it("sends a single bounded schema request for the pinned hosted deployment", async () => {
    const beforeFetch = vi.fn();
    const observeUsage = vi.fn();
    const providerRequestId = "request-456";
    const fetcher = mockFetch(async () => {
      expect(beforeFetch).toHaveBeenCalledTimes(1);
      return Response.json(
        {
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(selection) } }],
          usage: { prompt_tokens: 398, completion_tokens: 42, total_tokens: 440 },
        },
        { headers: { "x-request-id": providerRequestId } },
      );
    });
    const provider = configuredRoundSummaryProvider(remoteConfig)!;
    expect(provider).toMatchObject({
      deployment: {
        id: remoteProfile.id,
        revision: remoteProfile.revision,
        fingerprint: remoteConfig.ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT,
      },
      usageProfile: remoteUsageProfile,
    });
    const input = {
      ...bound,
      workspaceId: "ed908156-c523-43c3-91f2-6a5ffac79d97",
      evidence: bound.evidence.map((row) => ({ ...row, questionPrompt: "PRIVATE_PROMPT" })),
    };
    expect(roundSummaryProviderInputFits(input, provider)).toBe(true);
    await expect(
      generateRoundSummarySelection(input, provider, beforeFetch, {
        clientRequestId,
        observeUsage,
      }),
    ).resolves.toEqual(selection);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, request] = fetcher.mock.calls[0]!;
    expect(url).toBe(remoteProfile.endpoint);
    expect(request).toMatchObject({
      method: "POST",
      redirect: "error",
      signal: expect.any(AbortSignal),
      headers: {
        authorization: "Bearer summary-test-credential",
        "content-type": "application/json",
        "x-client-request-id": clientRequestId,
      },
    });
    const body = JSON.parse(String(request?.body));
    expect(body).toMatchObject({
      model: remoteProfile.model,
      max_tokens: 512,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "round_summary_selection",
          strict: true,
          schema: { additionalProperties: false, required: ["observations", "nextSteps"] },
        },
      },
      messages: [
        { role: "system", content: expect.stringMatching(/private facilitator review of a Round/) },
        { role: "user", content: JSON.stringify({ evidence }) },
      ],
    });
    for (const privateValue of [
      input.workspaceId,
      "PRIVATE_PROMPT",
      clientRequestId,
      ...Object.values(bound.binding),
    ]) {
      if (typeof privateValue === "string") expect(request?.body).not.toContain(privateValue);
    }
    expect(observeUsage).toHaveBeenNthCalledWith(1, { providerRequestId });
    expect(observeUsage).toHaveBeenNthCalledWith(2, {
      inputTokens: 398,
      outputTokens: 42,
      providerRequestId,
    });
  });

  it.each<Partial<AppConfig>>([
    { AUTHORING_AI_CREDENTIALS: {} },
    { AUTHORING_AI_CREDENTIALS: { summary: { version: "2", apiKey: "summary-test-credential" } } },
    { AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: undefined },
    { AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: { ...remoteUsageProfile, model: "other-model" } },
    {
      AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: { ...remoteUsageProfile, pricing: undefined },
      AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT: 4000,
    },
  ])("blocks hosted configuration without matched usage and credentials", (override) => {
    expect(configuredRoundSummaryProvider({ ...remoteConfig, ...override })).toBeNull();
  });

  it.each([
    { endpoint: "http://provider.example.test/v1/chat/completions" },
    { endpoint: "https://username:password@provider.example.test/v1/chat/completions" },
    { endpoint: `${remoteProfile.endpoint}?unapproved=1` },
    { endpoint: `${remoteProfile.endpoint}#unapproved` },
    { credentialRef: undefined, credentialVersion: undefined },
    { credentialRef: "AUTHORING_AI_API_KEY", credentialVersion: undefined },
    { credentialVersion: undefined },
    { status: "paused" },
    { structuredOutput: false },
    { dataClass: "creator_source", operations: ["round_source"] },
    { operations: ["round_summary", "round_source"] },
  ] satisfies Partial<AuthoringAiProviderProfile>[])(
    "blocks an ineligible hosted profile %j despite an exact pin",
    (override) => {
      const profile = { ...remoteProfile, ...override };
      expect(
        configuredRoundSummaryProvider({
          ...remoteConfig,
          AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: profile,
          AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: {
            ...remoteUsageProfile,
            endpoint: profile.endpoint,
          },
          ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: fingerprintAuthoringAiProvider(profile),
        }),
      ).toBeNull();
    },
  );

  it("rejects a hosted selection larger than the approved input-token bound before dispatch", async () => {
    const beforeFetch = vi.fn();
    const fetcher = mockFetch(async () => Response.json({}));
    const provider = configuredRoundSummaryProvider({
      ...remoteConfig,
      AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: { ...remoteUsageProfile, inputTokenLimit: 700 },
    })!;
    expect(roundSummaryProviderInputFits(bound, provider)).toBe(false);
    await expect(generateRoundSummarySelection(bound, provider, beforeFetch)).rejects.toMatchObject(
      {
        failure: "provider_unavailable",
        sent: false,
      },
    );
    expect(beforeFetch).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("observes hosted usage on a truncated result without accepting its selection", async () => {
    const observeUsage = vi.fn();
    const provider = configuredRoundSummaryProvider(remoteConfig)!;
    mockFetch(async () =>
      Response.json({
        choices: [{ finish_reason: "length", message: { content: JSON.stringify(selection) } }],
        usage: { prompt_tokens: 398, completion_tokens: 512 },
      }),
    );
    await expect(
      generateRoundSummarySelection(bound, provider, vi.fn(), {
        clientRequestId,
        observeUsage,
      }),
    ).rejects.toMatchObject({ failure: "invalid_response", sent: true });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 398, outputTokens: 512 });
  });

  it("observes native usage before rejecting a truncated result", async () => {
    const observeUsage = vi.fn();
    const provider = configuredRoundSummaryProvider(config)!;
    mockFetch(async () => ollamaResponse(selection, "length"));

    await expect(
      generateRoundSummarySelection(bound, provider, vi.fn(), { clientRequestId, observeUsage }),
    ).rejects.toMatchObject({ failure: "invalid_response", sent: true });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 123, outputTokens: 42 });
  });

  it.each([
    ["NODE_USE_ENV_PROXY", "1"],
    ["NODE_OPTIONS", "--use-env-proxy"],
    ["NODE_OPTIONS", '"--use_env_proxy=true"'],
    ["HTTP_PROXY", "http://proxy.example.test:3128"],
    ["http_proxy", "http://proxy.example.test:3128"],
  ])("blocks the provider when %s could route the request through a proxy", async (key, value) => {
    const fetcher = mockFetch(async () => ollamaResponse(selection));
    const local = configuredRoundSummaryProvider(config)!;
    const remote = configuredRoundSummaryProvider(remoteConfig)!;
    vi.stubEnv(key, value);

    expect(configuredRoundSummaryProvider(config)).toBeNull();
    expect(configuredRoundSummaryProvider(remoteConfig)).toBeNull();
    await expect(generateRoundSummarySelection(bound, local, vi.fn())).rejects.toMatchObject({
      failure: "provider_unavailable",
      sent: false,
    });
    await expect(
      generateRoundSummarySelection(bound, remote, vi.fn(), {
        clientRequestId,
        observeUsage: vi.fn(),
      }),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("blocks unauthenticated compatible transport for this operation", async () => {
    const fetcher = mockFetch(async () => ollamaResponse(selection));
    await expect(
      requestAuthoringAiOutput({
        operation: "round_summary",
        endpoint: "https://provider.example.test/v1/chat/completions",
        apiKey: undefined,
        modelName: "qwen3:8b",
        providerName: "ollama",
        messages: [],
      }),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("blocks empty evidence and preserves a rejected dispatch without making a call", async () => {
    const fetcher = mockFetch(async () => ollamaResponse(selection));
    const beforeFetch = vi.fn();
    await expect(
      generateRoundSummarySelection(
        bindRoundSummaryEvidence(source, []),
        configuredRoundSummaryProvider(config)!,
        beforeFetch,
      ),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(beforeFetch).not.toHaveBeenCalled();

    const rejected = new AuthoringAiProviderError("provider_unavailable", false);
    await expect(
      generateRoundSummarySelection(bound, configuredRoundSummaryProvider(config)!, () => {
        throw rejected;
      }),
    ).rejects.toBe(rejected);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { ...selection, observations: ["question-2"] },
    { ...selection, observations: ["question-3", "question-3"] },
    { ...selection, observations: ["recovery-1"] },
    { ...selection, nextSteps: [nextStep, nextStep] },
    { ...selection, nextSteps: [{ ...nextStep, evidenceId: "recovery-1" }] },
    { ...selection, nextSteps: [{ ...nextStep, action: "INVENTED_ACTION" }] },
    { ...selection, nextSteps: [{ ...nextStep, text: "PRIVATE_MODEL_PROSE" }] },
    { ...selection, summary: "PRIVATE_MODEL_PROSE" },
  ])("rejects invalid selections without returning provider content", async (output) => {
    const fetcher = mockFetch(async () => ollamaResponse(output));
    await expect(
      generateRoundSummarySelection(bound, configuredRoundSummaryProvider(config)!, vi.fn()),
    ).rejects.toMatchObject({
      failure: "invalid_response",
      message: "invalid_response",
      sent: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    () => ollamaResponse(selection, "length"),
    () => new Response("x".repeat(16 * 1_024 + 1)),
    () => new Response("not valid JSON"),
  ])("rejects an incomplete, oversized or invalid provider response", async (response) => {
    const fetcher = mockFetch(async () => response());
    await expect(
      generateRoundSummarySelection(bound, configuredRoundSummaryProvider(config)!, vi.fn()),
    ).rejects.toMatchObject({
      failure: "invalid_response",
      sent: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not retry or fall back after an unavailable local provider", async () => {
    const fetcher = mockFetch(async () => new Response("PRIVATE_ERROR", { status: 503 }));
    await expect(
      generateRoundSummarySelection(bound, configuredRoundSummaryProvider(config)!, vi.fn()),
    ).rejects.toMatchObject({
      failure: "provider_unavailable",
      message: "provider_unavailable",
      sent: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
