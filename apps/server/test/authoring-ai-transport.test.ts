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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("authoring AI transport", () => {
  it.each([
    { status: 429, failure: "rate_limited" },
    { status: 503, failure: "provider_unavailable" },
  ])("classifies HTTP $status without reading the error response", async ({ status, failure }) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from(privateDetail));
      },
    });
    vi.spyOn(body, "getReader");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));

    const error = await requestAuthoringAiOutput(input).catch((caught: unknown) => caught);

    expect(classifyAuthoringAiProviderFailure(error)).toBe(failure);
    expect(error).toMatchObject({ message: failure });
    expect(error).not.toHaveProperty("cause");
    expect(body.getReader).not.toHaveBeenCalled();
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

  it("applies the request deadline through response streaming", async () => {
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
      );
    });
    vi.stubGlobal("fetch", fetcher);

    const pending = requestAuthoringAiOutput(input).catch((caught: unknown) => caught);
    await reading;
    controller.abort(new DOMException(privateDetail, "TimeoutError"));
    const error = await pending;

    expect(timeout).toHaveBeenCalledWith(45_000);
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(classifyAuthoringAiProviderFailure(error)).toBe("timed_out");
    expect(error).toMatchObject({ message: "timed_out" });
    expect(error).not.toHaveProperty("cause");
  });

  it("rejects outbound prompts beyond the serialized UTF-8 byte limit before sending", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    await expect(
      requestAuthoringAiOutput({
        ...input,
        messages: [{ role: "user", content: "界".repeat(limits.requestBytes / 2) }],
      }),
    ).rejects.toMatchObject({ failure: "provider_unavailable" });
    expect(fetcher).not.toHaveBeenCalled();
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
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: "[]" } }] })),
    );

    await expect(
      requestAuthoringAiOutput({ ...input, operation: "round_source" }),
    ).rejects.toMatchObject({
      failure: "invalid_response",
    });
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
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));

    const error = await requestAuthoringAiOutput(input).catch((caught: unknown) => caught);

    expect(classifyAuthoringAiProviderFailure(error)).toBe("invalid_response");
    expect(error).toMatchObject({ message: "invalid_response" });
    expect(error).not.toHaveProperty("cause");
  });
});
