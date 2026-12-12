import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthoringAiProviderError,
  requestAuthoringAiOutput,
} from "../src/authoring-ai-transport.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { bindRoundSummaryEvidence } from "../src/round-summary-assistance-binding.js";
import {
  generateRoundSummarySelection,
  roundSummaryProviderAvailable,
} from "../src/round-summary-generation.js";

const endpoint = "http://127.0.0.1:11434/v1/chat/completions";
const config = loadConfig({
  NODE_ENV: "test",
  OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
  AUTHORING_AI_MODE: "openai_compatible",
  AUTHORING_AI_ENDPOINT: endpoint,
  AUTHORING_AI_MODEL: "qwen3:8b",
  AUTHORING_AI_PROVIDER_NAME: "ollama",
});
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
const unrelatedUsageProfile = {
  endpoint: "https://provider.example.test/v1/chat/completions",
  provider: "different-provider",
  model: "different-model",
  billingAccount: "synthetic",
  inputTokenLimit: 4_096,
};

function mockFetch(implementation: typeof fetch) {
  const fetcher = vi.fn(implementation);
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function ollamaResponse(output: unknown, doneReason = "stop") {
  return Response.json({
    done: true,
    done_reason: doneReason,
    message: { content: JSON.stringify(output) },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Round summary provider adapter", () => {
  it("sends only approved counts and a selection schema to native loopback Ollama", async () => {
    const beforeFetch = vi.fn();
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetcher = mockFetch(async () => {
      expect(beforeFetch).toHaveBeenCalledTimes(1);
      return ollamaResponse(selection);
    });
    const input = {
      ...bound,
      workspaceId: "ed908156-c523-43c3-91f2-6a5ffac79d97",
      evidence: bound.evidence.map((row) => ({ ...row, questionPrompt: "PRIVATE_PROMPT" })),
    };

    expect(roundSummaryProviderAvailable(config)).toBe(true);
    await expect(generateRoundSummarySelection(input, config, beforeFetch)).resolves.toEqual(
      selection,
    );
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
    { AUTHORING_AI_MODE: "disabled" },
    { AUTHORING_AI_ENDPOINT: "https://provider.example.test/v1/chat/completions" },
    { AUTHORING_AI_ENDPOINT: "http://localhost:11434/v1/chat/completions" },
    { AUTHORING_AI_ENDPOINT: "http://host.docker.internal:11434/v1/chat/completions" },
    { AUTHORING_AI_ENDPOINT: `${endpoint}?key=private` },
    { AUTHORING_AI_MODEL: "qwen3:30b" },
    { AUTHORING_AI_PROVIDER_NAME: "different-provider" },
    { AUTHORING_AI_API_KEY: "SYNTHETIC_KEY" },
    { AUTHORING_AI_CREDENTIALS: { local: { version: "1", apiKey: "SYNTHETIC_KEY" } } },
    { AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: true },
    { AUTHORING_AI_MONTHLY_TOKEN_LIMIT: 0 },
    { AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT: 0 },
    { AUTHORING_AI_PRIMARY_USAGE_PROFILE: unrelatedUsageProfile },
    { AUTHORING_AI_FALLBACK_USAGE_PROFILE: unrelatedUsageProfile },
  ] satisfies Partial<AppConfig>[])(
    "blocks ineligible configuration %j before dispatch",
    async (override) => {
      const fetcher = mockFetch(async () => ollamaResponse(selection));
      const beforeFetch = vi.fn();
      const unavailable = { ...config, ...override };

      expect(roundSummaryProviderAvailable(unavailable)).toBe(false);
      await expect(
        generateRoundSummarySelection(bound, unavailable, beforeFetch),
      ).rejects.toMatchObject({
        failure: "provider_unavailable",
        sent: false,
      });
      expect(beforeFetch).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["NODE_USE_ENV_PROXY", "1"],
    ["NODE_OPTIONS", "--use-env-proxy"],
    ["NODE_OPTIONS", '"--use_env_proxy=true"'],
    ["HTTP_PROXY", "http://proxy.example.test:3128"],
    ["http_proxy", "http://proxy.example.test:3128"],
  ])("blocks the provider when %s could route the request through a proxy", async (key, value) => {
    const fetcher = mockFetch(async () => ollamaResponse(selection));
    vi.stubEnv(key, value);

    expect(roundSummaryProviderAvailable(config)).toBe(false);
    await expect(generateRoundSummarySelection(bound, config, vi.fn())).rejects.toMatchObject({
      failure: "provider_unavailable",
      sent: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("blocks compatible transport for this operation", async () => {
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
      generateRoundSummarySelection(bindRoundSummaryEvidence(source, []), config, beforeFetch),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(beforeFetch).not.toHaveBeenCalled();

    const rejected = new AuthoringAiProviderError("provider_unavailable", false);
    await expect(
      generateRoundSummarySelection(bound, config, () => {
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
    await expect(generateRoundSummarySelection(bound, config, vi.fn())).rejects.toMatchObject({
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
    await expect(generateRoundSummarySelection(bound, config, vi.fn())).rejects.toMatchObject({
      failure: "invalid_response",
      sent: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not retry or fall back after an unavailable local provider", async () => {
    const fetcher = mockFetch(async () => new Response("PRIVATE_ERROR", { status: 503 }));
    await expect(generateRoundSummarySelection(bound, config, vi.fn())).rejects.toMatchObject({
      failure: "provider_unavailable",
      message: "provider_unavailable",
      sent: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
