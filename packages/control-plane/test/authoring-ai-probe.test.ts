import { afterEach, describe, expect, it, vi } from "vitest";
import {
  runAuthoringAiProviderProbe,
  supportsAuthoringAiProviderProbe,
} from "../src/authoring-ai-probe.js";
import { localGeminiEndpoint, localGeminiModel } from "../src/local-gemini-provider.js";

const probeInput = {
  endpoint: "https://provider.example/v1/chat/completions",
  model: "approved-model",
  apiKey: "synthetic-probe-key",
  allowLocalHttp: false,
};

function completion(content: unknown = '{"ok":true}') {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
}

describe("authoring AI provider probe", () => {
  it("checks native Claude using only a synthetic structured request", async () => {
    const input = {
      ...probeInput,
      endpoint: "https://api.anthropic.com/v1/messages",
      model: "claude-sonnet-4-6",
      cloudAiProviderId: "claude" as const,
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"ok":true}' }],
      }),
    );
    expect(supportsAuthoringAiProviderProbe(input)).toBe(true);
    await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("passed");
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      input.endpoint,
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
      system: "Return JSON and nothing else.",
      messages: [{ role: "user", content: 'Return exactly this JSON object: {"ok":true}' }],
      output_config: { format: { type: "json_schema" } },
    });
    expect(JSON.stringify(body)).not.toContain(input.apiKey);

    await expect(
      runAuthoringAiProviderProbe({ ...input, endpoint: probeInput.endpoint }, fetcher),
    ).resolves.toBe("unreachable");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("probes Gemini using the same structured request format as reviewed turns", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(completion());
    const input = { ...probeInput, endpoint: localGeminiEndpoint, model: localGeminiModel };
    await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("passed");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [endpoint, request] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(localGeminiEndpoint);
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: localGeminiModel,
      reasoning_effort: "low",
      response_format: { type: "json_schema", json_schema: { name: "reviewed_draft_probe" } },
    });
    expect(request?.body).not.toContain(input.apiKey);
    await expect(
      runAuthoringAiProviderProbe({ ...input, apiKey: undefined }, fetcher),
    ).resolves.toBe("unreachable");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("sends a bounded synthetic structured completion over HTTPS", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(completion());

    await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe("passed");
    expect(supportsAuthoringAiProviderProbe(probeInput)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(probeInput.endpoint);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "manual",
      credentials: "omit",
      signal: expect.any(AbortSignal),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${probeInput.apiKey}`,
      },
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: probeInput.model,
      temperature: 0.2,
      max_tokens: 64,
      stream: false,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Return JSON and nothing else." },
        { role: "user", content: 'Return exactly this JSON object: {"ok":true}' },
      ],
    });
    expect(init?.body).not.toContain(probeInput.apiKey);
  });

  it("rejects text parts that Presentation adapters cannot read", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(completion([{ text: '{ "ok":' }, { text: "true }" }]));
    await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe(
      "invalid_response",
    );
  });

  it.each([
    "https://user:secret@provider.example/v1/chat/completions",
    "https://@provider.example",
    "https://provider.example/v1/chat/completions?secret=value",
    "https://provider.example/v1/chat/completions?#",
    "https://provider.example/v1/chat/completions#secret",
    "https:\\provider.example",
    "http://provider.example",
    "http://169.254.169.254",
    "http://localhost.provider.example",
    "http://localhost.",
    "http://127.0.0.2",
    "http://127.1",
    "http://0x7f000001",
    "http://[0:0:0:0:0:0:0:1]",
    "http://host.lima.internal:11434/other",
    "http://host.lima.internal:8080/v1/chat/completions",
    "file:///tmp/authoring-ai",
  ])("rejects unsafe endpoint %s before fetch", async (endpoint) => {
    const fetcher = vi.fn<typeof fetch>();
    const input = { ...probeInput, endpoint, apiKey: undefined, allowLocalHttp: true };

    expect(supportsAuthoringAiProviderProbe(input)).toBe(false);
    await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("unreachable");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["localhost", "127.0.0.1", "[::1]", "host.docker.internal", "host.lima.internal"])(
    "allows opt-in HTTP without a key for %s",
    async (hostname) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(completion());
      const input = {
        endpoint: `http://${hostname}:11434/v1/chat/completions`,
        model: "qwen3:8b",
        allowLocalHttp: true,
      };

      expect(supportsAuthoringAiProviderProbe(input)).toBe(true);
      await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("passed");
      const [endpoint, init] = fetcher.mock.calls[0]!;
      expect(endpoint).toBe(input.endpoint);
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      expect(JSON.parse(String(init?.body))).toMatchObject({ reasoning_effort: "none" });
    },
  );

  it.each([
    { allowLocalHttp: false, apiKey: undefined },
    { allowLocalHttp: true, apiKey: probeInput.apiKey },
  ])("declines local HTTP without opt-in or with credentials", async (overrides) => {
    const fetcher = vi.fn<typeof fetch>();
    const input = { ...probeInput, endpoint: "http://localhost:11434", ...overrides };

    expect(supportsAuthoringAiProviderProbe(input)).toBe(false);
    await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("unreachable");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns a redacted result and discards a redirect without following it", async () => {
    const cancel = vi.fn();
    const redirect = new Response(new ReadableStream({ cancel }), {
      status: 307,
      headers: { location: "http://169.254.169.254/secret-provider-path" },
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(redirect);

    await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe("http_error");
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      probeInput.endpoint,
      expect.objectContaining({
        redirect: "manual",
      }),
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("returns only stable codes for provider HTTP and network errors", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(`private provider body ${probeInput.apiKey}`, { status: 401 }),
      )
      .mockRejectedValueOnce(new Error(`private connection error ${probeInput.endpoint}`));

    await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe("http_error");
    await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe("unreachable");
  });

  it.each([
    () => new Response("not a completion"),
    () => new Response('{"choices":[{"message":{"refusal":"Provider refusal"}}]}'),
    () => completion('{"ok":true,"private":"provider content"}'),
    () => completion('{"ok":false}'),
    () => completion('```json\n{"ok":true}\n```'),
  ])("requires the exact synthetic structured reply", async (reply) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(reply());
    await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe(
      "invalid_response",
    );
  });

  it.each(["65537", "1", undefined])(
    "cancels oversized responses with content-length %s",
    async (contentLength) => {
      const headers = contentLength ? { "content-length": contentLength } : undefined;
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(60_000));
          controller.enqueue(new Uint8Array(6_000));
        },
        cancel,
      });
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { headers }));

      await expect(runAuthoringAiProviderProbe(probeInput, fetcher)).resolves.toBe(
        "invalid_response",
      );
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { input: probeInput, deadlineMs: 10_000 },
    {
      input: {
        ...probeInput,
        endpoint: "http://localhost",
        apiKey: undefined,
        allowLocalHttp: true,
      },
      deadlineMs: 30_000,
    },
  ])(
    "aborts when the provider sends no headers within $deadlineMs ms",
    async ({ input, deadlineMs }) => {
      vi.useFakeTimers();
      try {
        const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
        const probe = runAuthoringAiProviderProbe(input, fetcher);
        const signal = fetcher.mock.calls[0]?.[1]?.signal;

        await vi.advanceTimersByTimeAsync(deadlineMs - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        await expect(probe).resolves.toBe("timed_out");
        expect(signal?.aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("cancels a response stream that stalls after headers", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(new ReadableStream({ cancel })));
      const probe = runAuthoringAiProviderProbe(probeInput, fetcher);

      await vi.advanceTimersByTimeAsync(10_000);

      await expect(probe).resolves.toBe("timed_out");
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

const hostedSummaryInput = {
  ...probeInput,
  operation: "round_summary" as const,
  provider: "Synthetic Provider",
};
const localSummaryInput = {
  operation: "round_summary" as const,
  endpoint: "http://127.0.0.1:11434/v1/chat/completions",
  model: "qwen3:8b",
  provider: "ollama",
  allowLocalHttp: true,
};
const selection = {
  observations: ["question-1", "recovery-1"],
  nextSteps: [{ evidenceId: "question-1", action: "review_and_recheck" }],
};
const localCompletion = (output: unknown = selection, metadata: Record<string, unknown> = {}) =>
  Response.json({
    done: true,
    done_reason: "stop",
    message: { content: JSON.stringify(output) },
    ...metadata,
  });

describe("Round summary provider probe", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("exercises strict hosted chat completion with synthetic evidence and the selection schema", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(completion(JSON.stringify(selection)));

    expect(supportsAuthoringAiProviderProbe(hostedSummaryInput)).toBe(true);
    await expect(runAuthoringAiProviderProbe(hostedSummaryInput, fetcher)).resolves.toBe("passed");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(hostedSummaryInput.endpoint);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "manual",
      credentials: "omit",
      signal: expect.any(AbortSignal),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${hostedSummaryInput.apiKey}`,
        "x-client-request-id": expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
      },
    });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: hostedSummaryInput.model,
      max_tokens: 512,
      stream: false,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "round_summary_selection",
          strict: true,
          schema: {
            additionalProperties: false,
            required: ["observations", "nextSteps"],
            properties: {
              observations: { items: { enum: ["question-1", "recovery-1"] } },
              nextSteps: {
                items: {
                  additionalProperties: false,
                  properties: {
                    evidenceId: { enum: ["question-1"] },
                    action: { const: "review_and_recheck" },
                  },
                },
              },
            },
          },
        },
      },
      messages: [
        { role: "system", content: expect.stringContaining("synthetic Round") },
        { role: "user", content: expect.any(String) },
      ],
    });
    expect(JSON.parse(body.messages[1].content)).toEqual({
      evidence: [
        { id: "question-1", kind: "question_accuracy", numerator: 5, denominator: 10, percent: 50 },
        { id: "recovery-1", kind: "linked_recovery", numerator: 5, denominator: 5, percent: 100 },
      ],
    });
    expect(init?.body).not.toContain(hostedSummaryInput.apiKey);
  });

  it("uses native Ollama and the same selection schema exclusively for the exact loopback route", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(localCompletion())
      .mockResolvedValueOnce(completion(JSON.stringify(selection)));

    expect(supportsAuthoringAiProviderProbe(localSummaryInput)).toBe(true);
    await expect(runAuthoringAiProviderProbe(localSummaryInput, fetcher)).resolves.toBe("passed");
    await expect(runAuthoringAiProviderProbe(hostedSummaryInput, fetcher)).resolves.toBe("passed");
    const [endpoint, init] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe("http://127.0.0.1:11434/api/chat");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "manual",
      credentials: "omit",
      headers: { "content-type": "application/json" },
    });
    expect(Object.keys(init?.headers ?? {})).toEqual(["content-type"]);
    const hosted = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(JSON.parse(String(init?.body))).toEqual({
      model: localSummaryInput.model,
      messages: hosted.messages,
      format: hosted.response_format.json_schema.schema,
      options: { num_ctx: 16_384, num_predict: 512, temperature: 0.2 },
      stream: false,
      think: false,
      truncate: false,
      shift: false,
    });
  });

  it.each([
    () => completion(),
    () => completion(JSON.stringify({ ...selection, prose: "private output" })),
    () => completion(JSON.stringify({ ...selection, observations: ["unprovided"] })),
    () => completion(JSON.stringify({ ...selection, observations: ["question-1", "question-1"] })),
    () => completion(JSON.stringify({ ...selection, observations: ["recovery-1"] })),
    () =>
      completion(
        JSON.stringify({
          ...selection,
          nextSteps: [{ evidenceId: "recovery-1", action: "review_and_recheck" }],
        }),
      ),
    () =>
      completion(
        JSON.stringify({
          ...selection,
          nextSteps: [{ evidenceId: "question-1", action: "unapproved_action" }],
        }),
      ),
    () =>
      Response.json({
        choices: [{ finish_reason: "length", message: { content: JSON.stringify(selection) } }],
      }),
    () => localCompletion(),
  ])("rejects invalid hosted summary responses", async (response) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    await expect(runAuthoringAiProviderProbe(hostedSummaryInput, fetcher)).resolves.toBe(
      "invalid_response",
    );
  });

  it.each([
    () => localCompletion(selection, { done: false }),
    () => localCompletion(selection, { done_reason: "length" }),
    () => localCompletion({ observations: ["unknown"], nextSteps: [] }),
    () => completion(JSON.stringify(selection)),
  ])("rejects invalid native summary responses", async (response) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    await expect(runAuthoringAiProviderProbe(localSummaryInput, fetcher)).resolves.toBe(
      "invalid_response",
    );
  });

  it.each([
    { ...hostedSummaryInput, apiKey: undefined },
    { ...hostedSummaryInput, endpoint: "https://@provider.example/v1/chat/completions" },
    { ...localSummaryInput, allowLocalHttp: false },
    { ...localSummaryInput, model: "qwen3:14b" },
    { ...localSummaryInput, provider: "other" },
    { ...localSummaryInput, apiKey: "synthetic-probe-key" },
    { ...localSummaryInput, endpoint: "http://localhost:11434/v1/chat/completions" },
    { ...localSummaryInput, endpoint: "http://host.docker.internal:11434/v1/chat/completions" },
    { ...localSummaryInput, endpoint: "http://host.lima.internal:11434/v1/chat/completions" },
    { ...localSummaryInput, endpoint: "http://127.1:11434/v1/chat/completions" },
    { ...localSummaryInput, endpoint: "http://127.0.0.1:11434/api/chat" },
  ])("rejects incompatible summary routes before fetch", async (input) => {
    const fetcher = vi.fn<typeof fetch>();
    expect(supportsAuthoringAiProviderProbe(input)).toBe(false);
    await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("unreachable");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0", hostedSummaryInput],
    ["HTTPS_PROXY", "http://proxy.example", hostedSummaryInput],
    ["ALL_PROXY", "http://proxy.example", localSummaryInput],
    ["NODE_USE_ENV_PROXY", "1", localSummaryInput],
    ["NODE_OPTIONS", "--use-env-proxy", hostedSummaryInput],
    ["NODE_ENV", "production", localSummaryInput],
  ])("rejects unsafe %s configuration before fetching", async (key, value, input) => {
    vi.stubEnv(key, value);
    const fetcher = vi.fn<typeof fetch>();
    expect(supportsAuthoringAiProviderProbe(input)).toBe(false);
    await expect(runAuthoringAiProviderProbe(input, fetcher)).resolves.toBe("unreachable");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("enforces the generation response limit even for a well-formed selection", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: JSON.stringify(selection) } }],
        extra: "a".repeat(16 * 1024),
      }),
    );
    await expect(runAuthoringAiProviderProbe(hostedSummaryInput, fetcher)).resolves.toBe(
      "invalid_response",
    );
  });
});
