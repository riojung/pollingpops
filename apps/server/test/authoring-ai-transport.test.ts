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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("authoring AI transport", () => {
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

  it("rejects outbound prompts beyond the serialized UTF-8 byte limit before sending", async () => {
    const fetcher = vi.fn();
    const observeUsage = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    await expect(
      requestAuthoringAiOutput({
        ...input,
        messages: [{ role: "user", content: "界".repeat(limits.requestBytes / 2) }],
        observeUsage,
      }),
    ).rejects.toMatchObject({ failure: "provider_unavailable", sent: false });
    expect(fetcher).not.toHaveBeenCalled();
    expect(observeUsage).not.toHaveBeenCalled();
  });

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
