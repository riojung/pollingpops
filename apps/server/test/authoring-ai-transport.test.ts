import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authoringAiTransportLimits,
  classifyAuthoringAiProviderFailure,
  requestAuthoringAiOutput,
} from "../src/authoring-ai-transport.js";

const input = {
  operation: "presentation_text" as const,
  endpoint: "https://approved.example/v1/chat/completions",
  apiKey: "private-credential",
  modelName: "approved-model",
  providerName: "approved-provider",
  messages: [{ role: "user" as const, content: "Selected source text" }],
};
const limits = authoringAiTransportLimits.presentation_text;
const privateDetail = "private provider response";
const requestId = "req_correlation-123";
const localInput = {
  operation: "presentation_questions" as const,
  endpoint: "http://127.0.0.1:11434/v1/chat/completions",
  apiKey: undefined,
  modelName: "qwen3:8b",
  providerName: "ollama",
  messages: [
    { role: "system" as const, content: "Return a JSON object with a title." },
    { role: "user" as const, content: "Selected source text" },
  ],
  responseSchema: {
    name: "round_brief_generation",
    schema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
  },
};
const ollamaContextTokens = 16_384;
const geminiInput = {
  ...localInput,
  operation: "round_brief" as const,
  endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  apiKey: "synthetic-gemini-key",
  modelName: "gemini-3.5-flash-lite",
  providerName: "Google Gemini",
  useGemini: true as const,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("authoring AI transport", () => {
  it("uses strict structured outputs for managed OpenAI and preserves optional fields", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [{ finish_reason: "stop", message: { content: '{"title":"Draft","note":null}' } }],
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      requestAuthoringAiOutput({
        ...input,
        endpoint: "https://api.openai.com/v1/chat/completions",
        modelName: "gpt-5.4-mini",
        providerName: "OpenAI",
        cloudAiProviderId: "openai",
        responseSchema: {
          name: "reviewed_draft",
          schema: {
            type: "object",
            properties: { title: { type: "string" }, note: { type: "string" } },
            required: ["title"],
            additionalProperties: false,
          },
        },
      }),
    ).resolves.toEqual({ title: "Draft" });

    const [endpoint, request] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe("https://api.openai.com/v1/chat/completions");
    expect(request).toMatchObject({ redirect: "error", credentials: "omit" });
    const body = JSON.parse(String(request?.body));
    expect(body).toMatchObject({
      store: false,
      max_completion_tokens: limits.maxOutputTokens,
      response_format: { json_schema: { strict: true, schema: { required: ["title", "note"] } } },
    });
    expect(body).not.toHaveProperty("max_tokens");
  });

  it.each([
    { cacheUsage: { cache_read_input_tokens: 31 }, inputTokens: 231 },
    {
      cacheUsage: { cache_creation_input_tokens: 19, cache_read_input_tokens: 31 },
      inputTokens: 250,
    },
    {
      cacheUsage: { cache_creation_input_tokens: 19, cache_read_input_tokens: null },
      inputTokens: 219,
    },
    {
      cacheUsage: { cache_creation_input_tokens: null, cache_read_input_tokens: null },
      inputTokens: 200,
    },
  ])("reports Claude usage with $inputTokens input tokens", async ({ cacheUsage, inputTokens }) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          stop_reason: "end_turn",
          content: [{ type: "text", text: '{"title":"Draft"}' }],
          usage: { input_tokens: 200, output_tokens: 15, ...cacheUsage },
        },
        { headers: { "request-id": requestId } },
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const observeUsage = vi.fn();
    const endpoint = "https://api.anthropic.com/v1/messages";
    await expect(
      requestAuthoringAiOutput({
        ...input,
        endpoint,
        modelName: "claude-sonnet-4-6",
        providerName: "Claude",
        cloudAiProviderId: "claude",
        messages: localInput.messages,
        responseSchema: {
          ...localInput.responseSchema,
          schema: {
            type: "object",
            properties: { title: { type: "string", minLength: 1, maxLength: 100 } },
            required: ["title"],
          },
        },
        observeUsage,
      }),
    ).resolves.toEqual({ title: "Draft" });

    expect(observeUsage).toHaveBeenLastCalledWith({
      inputTokens,
      outputTokens: 15,
      providerRequestId: requestId,
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      endpoint,
      expect.objectContaining({
        redirect: "error",
        credentials: "omit",
        headers: {
          "content-type": "application/json",
          "x-api-key": input.apiKey,
          "anthropic-version": "2023-06-01",
        },
      }),
    );
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({
      system: localInput.messages[0]?.content,
      messages: [localInput.messages[1]],
      max_tokens: limits.maxOutputTokens,
      output_config: { format: { type: "json_schema" } },
    });
    expect(body.output_config.format.schema.properties.title).not.toHaveProperty("minLength");
    expect(body.output_config.format.schema.properties.title).not.toHaveProperty("maxLength");
    expect(body.output_config.format.schema.additionalProperties).toBe(false);
  });

  it.each([
    { cache_creation_input_tokens: -1 },
    { cache_read_input_tokens: "31" },
    { cache_read_input_tokens: 0.5 },
    { cache_creation_input_tokens: Number.MAX_SAFE_INTEGER },
    { input_tokens: null },
    { output_tokens: null },
  ])("keeps just the Claude request ID for malformed usage %j", async (invalidUsage) => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            stop_reason: "end_turn",
            content: [{ type: "text", text: '{"title":"Draft"}' }],
            usage: { input_tokens: 200, output_tokens: 15, ...invalidUsage },
          },
          { headers: { "request-id": requestId } },
        ),
      ),
    );

    await expect(
      requestAuthoringAiOutput({
        ...input,
        endpoint: "https://api.anthropic.com/v1/messages",
        modelName: "claude-sonnet-4-6",
        providerName: "Claude",
        cloudAiProviderId: "claude",
        responseSchema: localInput.responseSchema,
        observeUsage,
      }),
    ).resolves.toEqual({ title: "Draft" });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ providerRequestId: requestId });
  });

  it("adapts strict OpenAI requests for private Round templates with mixed choice counts", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ choices: [{ finish_reason: "stop", message: { content: "{}" } }] }),
      );
    vi.stubGlobal("fetch", fetcher);
    const question = (count: number) => ({
      type: "object",
      properties: {
        choices: { type: "array", items: { type: "string" }, minItems: count, maxItems: count },
      },
      required: ["choices"],
    });
    await requestAuthoringAiOutput({
      ...input,
      endpoint: "https://api.openai.com/v1/chat/completions",
      modelName: "gpt-5.4-mini",
      providerName: "OpenAI",
      cloudAiProviderId: "openai",
      responseSchema: {
        name: "reviewed_round",
        schema: {
          type: "object",
          properties: {
            questions: { type: "array", prefixItems: [question(3), question(4)] },
          },
          required: ["questions"],
        },
      },
    });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    const questions = body.response_format.json_schema.schema.properties.questions;
    expect(questions).not.toHaveProperty("prefixItems");
    expect(questions).toMatchObject({
      minItems: 2,
      maxItems: 2,
      items: {
        anyOf: [
          { properties: { choices: { minItems: 3, maxItems: 3 } }, additionalProperties: false },
          { properties: { choices: { minItems: 4, maxItems: 4 } }, additionalProperties: false },
        ],
      },
    });
  });

  it("counts Gemini thinking tokens from its total usage", async () => {
    const observeUsage = vi.fn();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [{ finish_reason: "stop", message: { content: '{"title":"Draft"}' } }],
        usage: { prompt_tokens: 8, completion_tokens: 11, total_tokens: 31 },
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    const selected = { ...geminiInput, useGemini: undefined };
    await expect(
      requestAuthoringAiOutput({ ...selected, cloudAiProviderId: "gemini", observeUsage }),
    ).resolves.toEqual({ title: "Draft" });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 8, outputTokens: 23 });
    const [endpoint, request] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(selected.endpoint);
    expect(request).toMatchObject({
      redirect: "error",
      headers: { authorization: `Bearer ${selected.apiKey}` },
    });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      reasoning_effort: "low",
      response_format: { type: "json_schema", json_schema: { strict: true } },
    });
  });

  it.each([
    { endpoint: "https://api.anthropic.com.example/v1/messages" },
    { endpoint: "https://api.anthropic.com/v1/messages?redirect=true" },
    { modelName: "gpt-5.4-mini" },
    { apiKey: undefined },
  ])("never sends a managed credential for an invalid cloud selection %j", async (overrides) => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      requestAuthoringAiOutput({
        ...input,
        endpoint: "https://api.anthropic.com/v1/messages",
        modelName: "claude-sonnet-4-6",
        providerName: "Claude",
        responseSchema: localInput.responseSchema,
        cloudAiProviderId: "claude",
        ...overrides,
      }),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["HTTPS_PROXY", "http://proxy.example"],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ])("rejects cloud dispatch with unsafe ambient setting %s", async (key, value) => {
    vi.stubEnv(key, value);
    const fetcher = vi.fn<typeof fetch>();
    const beforeFetch = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      requestAuthoringAiOutput({
        ...input,
        endpoint: "https://api.anthropic.com/v1/messages",
        modelName: "claude-sonnet-4-6",
        providerName: "Claude",
        responseSchema: localInput.responseSchema,
        cloudAiProviderId: "claude",
        beforeFetch,
      }),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(beforeFetch).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps Gemini requests schema-bound and accounts for compatible API usage", async () => {
    const output = { title: "Reviewed Round brief" };
    const observeUsage = vi.fn();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(output) } }],
        usage: { prompt_tokens: 200, completion_tokens: 111, total_tokens: 311 },
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(requestAuthoringAiOutput({ ...geminiInput, observeUsage })).resolves.toEqual(
      output,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [endpoint, request] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(geminiInput.endpoint);
    expect(request).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(request?.headers).toMatchObject({ authorization: `Bearer ${geminiInput.apiKey}` });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: geminiInput.modelName,
      reasoning_effort: "low",
      stream: false,
      response_format: { type: "json_schema", json_schema: geminiInput.responseSchema },
    });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 200, outputTokens: 111 });
  });

  it.each([
    { endpoint: "https://other.example/v1/chat/completions" },
    { apiKey: undefined },
    { responseSchema: undefined },
  ])("blocks misconfigured Gemini requests before fetch: %j", async (override) => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(requestAuthoringAiOutput({ ...geminiInput, ...override })).rejects.toMatchObject({
      failure: "provider_unavailable",
      sent: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("requests the explicit context and structured output on native local Ollama", async () => {
    const output = { title: "Reviewed Round brief" };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ done: true, message: { content: JSON.stringify(output) } }),
      );
    vi.stubGlobal("fetch", fetcher);

    await expect(requestAuthoringAiOutput({ ...localInput, ollamaContextTokens })).resolves.toEqual(
      output,
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [endpoint, options] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe("http://127.0.0.1:11434/api/chat");
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    expect(options?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(options?.body))).toEqual({
      model: localInput.modelName,
      messages: localInput.messages,
      format: localInput.responseSchema.schema,
      options: {
        num_ctx: ollamaContextTokens,
        num_predict: authoringAiTransportLimits.presentation_questions.maxOutputTokens,
        temperature: 0.2,
      },
      stream: false,
      think: false,
      truncate: false,
      shift: false,
    });
  });

  it("reports native Ollama usage independently of the generated brief's validity", async () => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          done: true,
          prompt_eval_count: 147,
          eval_count: 23,
          message: { content: "invalid JSON" },
        }),
      ),
    );
    await expect(
      requestAuthoringAiOutput({
        ...localInput,
        operation: "round_brief",
        ollamaContextTokens,
        observeUsage,
      }),
    ).rejects.toMatchObject({ failure: "invalid_response" });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 147, outputTokens: 23 });
  });

  it.each([
    { endpoint: "http://localhost:11434/v1/chat/completions" },
    { endpoint: "http://host.docker.internal:11434/v1/chat/completions" },
    { endpoint: "http://127.0.0.1:11434/v1/chat/completions?other=1" },
    { endpoint: "http://user:password@127.0.0.1:11434/v1/chat/completions" },
    { endpoint: "https://127.0.0.1:11434/v1/chat/completions" },
    { endpoint: "http://127.0.0.1:11434/api/chat" },
    { modelName: "qwen3:14b" },
    { providerName: "operator" },
    { apiKey: "private-credential" },
    { responseSchema: undefined },
    { ollamaContextTokens: 0 },
    { ollamaContextTokens: 0.5 },
    { ollamaContextTokens: Infinity },
  ])(
    "rejects an unsupported explicit-context configuration before sending %j",
    async (overrides) => {
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);

      await expect(
        requestAuthoringAiOutput({ ...localInput, ollamaContextTokens, ...overrides }),
      ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("does not follow a redirect from the native local Ollama endpoint", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.redirect("https://external.example", 302));
    vi.stubGlobal("fetch", fetcher);

    await expect(
      requestAuthoringAiOutput({ ...localInput, ollamaContextTokens }),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: true });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "http://127.0.0.1:11434/api/chat",
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it.each([
    { done: false, message: { content: "{}" } },
    { message: { content: "{}" } },
    { done: "true", message: { content: "{}" } },
    { done: true, choices: [{ message: { content: "{}" } }] },
    { done: true, message: { content: ["{}"] } },
    { done: true, message: { content: privateDetail } },
  ])("rejects a malformed or incomplete native Ollama response %j", async (envelope) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(envelope)));

    await expect(
      requestAuthoringAiOutput({ ...localInput, ollamaContextTokens }),
    ).rejects.toMatchObject({ failure: "invalid_response", sent: true });
  });

  it.each([
    { provider: localInput, options: { reasoning_effort: "none" }, authorization: {} },
    { provider: input, options: {}, authorization: { authorization: `Bearer ${input.apiKey}` } },
  ])(
    "uses the compatible transport by default for $provider.providerName",
    async ({ provider, options, authorization }) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ choices: [{ message: { content: "{}" } }] }));
      vi.stubGlobal("fetch", fetcher);

      await expect(
        requestAuthoringAiOutput({ ...provider, responseSchema: localInput.responseSchema }),
      ).resolves.toEqual({});

      const [endpoint, request] = fetcher.mock.calls[0]!;
      expect(endpoint).toBe(provider.endpoint);
      expect(request?.headers).toEqual({ "content-type": "application/json", ...authorization });
      expect(JSON.parse(String(request?.body))).toEqual({
        ...options,
        model: provider.modelName,
        temperature: 0.2,
        max_tokens: authoringAiTransportLimits[provider.operation].maxOutputTokens,
        response_format: {
          type: "json_schema",
          json_schema: { ...localInput.responseSchema, strict: true },
        },
        messages: provider.messages,
      });
    },
  );

  it.each([
    { status: 429, failure: "rate_limited" },
    { status: 503, failure: "provider_unavailable" },
  ])("classifies HTTP $status without reading the error response", async ({ status, failure }) => {
    const observeUsage = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from(privateDetail));
      },
    });
    vi.spyOn(body, "getReader");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response(body, { status, headers: { "x-request-id": requestId } })),
    );

    const error = await requestAuthoringAiOutput({ ...input, observeUsage }).catch(
      (caught: unknown) => caught,
    );

    expect(classifyAuthoringAiProviderFailure(error)).toBe(failure);
    expect(error).toMatchObject({ message: failure });
    expect(error).not.toHaveProperty("cause");
    expect(body.getReader).not.toHaveBeenCalled();
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ providerRequestId: requestId });
  });

  it("sanitizes network failures and does not infer a reason from a generic error message", async () => {
    const original = new TypeError(`${privateDetail} timed_out rate_limited`);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(original));

    const error = await requestAuthoringAiOutput(input).catch((caught: unknown) => caught);

    expect(classifyAuthoringAiProviderFailure(original)).toBe("provider_unavailable");
    expect(classifyAuthoringAiProviderFailure(error)).toBe("provider_unavailable");
    expect(error).toMatchObject({ message: "provider_unavailable" });
    expect(error).not.toHaveProperty("cause");
  });

  it("reports the request ID while the response body is still pending at the deadline", async () => {
    const observeUsage = vi.fn();
    const controller = new AbortController();
    let onRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      onRead = resolve;
    });
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const fetcher = vi.fn<typeof fetch>(async (_, options) => {
      return new Response(
        new ReadableStream<Uint8Array>(
          {
            start(stream) {
              const signal = options?.signal;
              signal?.addEventListener("abort", () => stream.error(signal.reason), { once: true });
            },
            pull() {
              onRead();
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { "x-request-id": requestId } },
      );
    });
    vi.stubGlobal("fetch", fetcher);

    const pending = requestAuthoringAiOutput({ ...input, observeUsage }).catch(
      (caught: unknown) => caught,
    );
    await reading;
    const observedWhileReading = observeUsage.mock.calls.slice();
    controller.abort(new DOMException(privateDetail, "TimeoutError"));
    const error = await pending;

    expect(timeout).toHaveBeenCalledWith(45_000);
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(classifyAuthoringAiProviderFailure(error)).toBe("timed_out");
    expect(error).toMatchObject({ message: "timed_out" });
    expect(error).not.toHaveProperty("cause");
    expect(observedWhileReading).toEqual([[{ providerRequestId: requestId }]]);
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ providerRequestId: requestId });
  });

  it.each([false, true])(
    "rejects outbound prompts beyond the UTF-8 byte limit before sending (compact schema: %s)",
    async (compact) => {
      const fetcher = vi.fn();
      const observeUsage = vi.fn();
      vi.stubGlobal("fetch", fetcher);

      await expect(
        requestAuthoringAiOutput({
          ...input,
          messages: [{ role: "user", content: "界".repeat(limits.requestBytes / 2) }],
          ...(compact
            ? {
                responseSchema: localInput.responseSchema,
                compactResponseSchema: {
                  name: localInput.responseSchema.name,
                  schema: { type: "object" },
                },
              }
            : {}),
          observeUsage,
        }),
      ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
      expect(fetcher).not.toHaveBeenCalled();
      expect(observeUsage).not.toHaveBeenCalled();
    },
  );

  it.each(["presentation_outline", "presentation_text", "presentation_questions"] as const)(
    "returns decoded JSON to %s proposal validation",
    async (operation) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: "[]" } }] })),
      );

      await expect(requestAuthoringAiOutput({ ...input, operation })).resolves.toEqual([]);
    },
  );

  it("preserves Round's requirement for decoded object output", async () => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          choices: [{ message: { content: "[]" } }],
          usage: { prompt_tokens: 29, completion_tokens: 2 },
        }),
      ),
    );

    await expect(
      requestAuthoringAiOutput({ ...input, operation: "round_source", observeUsage }),
    ).rejects.toMatchObject({
      failure: "invalid_response",
    });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 29, outputTokens: 2 });
  });

  it("reports paired usage for invalid JSON content with the HTTP request ID", async () => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            choices: [{ message: { content: privateDetail } }],
            id: "chatcmpl_fallback",
            usage: {
              prompt_tokens: 38,
              completion_tokens: 3,
              total_tokens: 41,
              prompt_tokens_details: { cached_tokens: 18 },
            },
          },
          { headers: { "x-request-id": requestId, "x-private-detail": privateDetail } },
        ),
      ),
    );

    await expect(requestAuthoringAiOutput({ ...input, observeUsage })).rejects.toMatchObject({
      failure: "invalid_response",
      sent: true,
    });
    expect(observeUsage).toHaveBeenCalledTimes(2);
    expect(observeUsage).toHaveBeenNthCalledWith(1, { providerRequestId: requestId });
    expect(observeUsage).toHaveBeenNthCalledWith(2, {
      inputTokens: 38,
      outputTokens: 3,
      providerRequestId: requestId,
    });
  });

  it("keeps successful output when usage observation throws", async () => {
    const observeUsage = vi.fn(() => {
      throw new Error("Usage observer failed");
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            choices: [{ message: { content: "{}" } }],
            usage: { prompt_tokens: 8, completion_tokens: 3 },
          },
          { headers: { "x-request-id": requestId } },
        ),
      ),
    );

    await expect(requestAuthoringAiOutput({ ...input, observeUsage })).resolves.toEqual({});
    expect(observeUsage).toHaveBeenCalledTimes(2);
  });

  it("keeps successful output when the provider omits usage and a request ID", async () => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: "{}" } }] })),
    );

    await expect(requestAuthoringAiOutput({ ...input, observeUsage })).resolves.toEqual({});
    expect(observeUsage).not.toHaveBeenCalled();
  });

  it.each([
    { prompt_tokens: 8 },
    { prompt_tokens: 8, completion_tokens: "3" },
    { prompt_tokens: -1, completion_tokens: 3 },
    { prompt_tokens: 8, completion_tokens: 0.5 },
    { prompt_tokens: Number.MAX_SAFE_INTEGER + 1, completion_tokens: 3 },
    { prompt_tokens: 8, completion_tokens: 3, total_tokens: 10 },
    { prompt_tokens: 8, completion_tokens: 3, total_tokens: null },
    { prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 1, total_tokens: 2 ** 53 },
  ])("keeps just the request ID for malformed usage %j", async (usage) => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { choices: [{ message: { content: "{}" } }], usage },
            { headers: { "x-request-id": requestId } },
          ),
        ),
    );

    await expect(requestAuthoringAiOutput({ ...input, observeUsage })).resolves.toEqual({});
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ providerRequestId: requestId });
  });

  it("accepts bounded counters and omits unsafe request IDs", async () => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            choices: [{ message: { content: "{}" } }],
            id: input.apiKey,
            usage: {
              prompt_tokens: Number.MAX_SAFE_INTEGER,
              completion_tokens: 0,
              total_tokens: Number.MAX_SAFE_INTEGER,
            },
          },
          { headers: { "x-request-id": "r".repeat(129) } },
        ),
      ),
    );

    await expect(requestAuthoringAiOutput({ ...input, observeUsage })).resolves.toEqual({});
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({
      inputTokens: Number.MAX_SAFE_INTEGER,
      outputTokens: 0,
    });
  });

  it("ignores completion IDs and usage in a malformed choices wrapper", async () => {
    const observeUsage = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          id: requestId,
          choices: {},
          usage: { prompt_tokens: 8, completion_tokens: 3 },
        }),
      ),
    );

    await expect(requestAuthoringAiOutput({ ...input, observeUsage })).rejects.toMatchObject({
      failure: "invalid_response",
    });
    expect(observeUsage).not.toHaveBeenCalled();
  });

  it.each([
    ["declared size", () => new Response("{}", { headers: { "content-length": "999999" } })],
    ["streamed size", () => new Response("界".repeat(limits.responseBytes / 2))],
    ["missing body", () => new Response(null)],
    ["invalid UTF-8", () => new Response(Uint8Array.of(0xfe, 0xff))],
    ["invalid envelope JSON", () => new Response(privateDetail)],
    [
      "invalid envelope shape",
      () => new Response('{"choices":{"0":{"message":{"content":"{}"}}}}'),
    ],
    [
      "invalid message content type",
      () => Response.json({ choices: [{ message: { content: [] } }] }),
    ],
    [
      "invalid content JSON",
      () => new Response(JSON.stringify({ choices: [{ message: { content: privateDetail } }] })),
    ],
  ])("sanitizes invalid response with %s", async (_, response) => {
    const observeUsage = vi.fn();
    const result = response();
    result.headers.set("x-request-id", requestId);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(result));

    const error = await requestAuthoringAiOutput({ ...input, observeUsage }).catch(
      (caught: unknown) => caught,
    );

    expect(classifyAuthoringAiProviderFailure(error)).toBe("invalid_response");
    expect(error).toMatchObject({ message: "invalid_response" });
    expect(error).not.toHaveProperty("cause");
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ providerRequestId: requestId });
  });
});
