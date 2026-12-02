import { describe, expect, it, vi } from "vitest";
import {
  runAuthoringAiProviderProbe,
  supportsAuthoringAiProviderProbe,
} from "../src/authoring-ai-probe.js";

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
