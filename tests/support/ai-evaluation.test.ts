import { describe, expect, it, vi } from "vitest";
import { evaluateFixture } from "../../scripts/ai-eval/evaluate.mjs";
import type { EvaluationFixture } from "../../scripts/ai-eval/fixtures.mjs";

const fixture = {
  id: "provider-validation-test",
  tags: ["synthetic"],
  reviewFocus: "Verify citation classification.",
  operation: "presentation_outline",
  sourceName: "Synthetic workshop notes",
  outline:
    "Write the shared goal before assigning work.\nChoose an owner for every action.\nReview progress at the next workshop.",
  slideCount: 3,
} satisfies EvaluationFixture;

const groundedSlides = fixture.outline.split("\n").map((body, index) => ({
  title: `Step ${index + 1}`,
  body,
  citations: [{ locator: `outline line ${index + 1}`, excerpt: body }],
}));

function transportFor(slides: unknown) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      choices: [{ message: { content: JSON.stringify({ slides }) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 275, completion_tokens: 90 },
    }),
  );
}

describe("local AI evaluation", () => {
  it("uses the production request and retains usage and output in their respective records", async () => {
    const transport = transportFor(groundedSlides);
    const originalFetch = globalThis.fetch;
    const result = await evaluateFixture(fixture, "qwen3:8b", transport);
    expect(globalThis.fetch).toBe(originalFetch);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(result.summary).toMatchObject({
      outcome: "valid",
      requests: [
        {
          status: 200,
          reasoningEffort: "none",
          maxTokens: 4096,
          usage: { promptTokens: 275, completionTokens: 90 },
          finishReason: "stop",
        },
      ],
    });
    expect(JSON.stringify(result.summary)).not.toContain(fixture.outline);
    expect(result.review.raw).toEqual({ slides: groundedSlides });
    expect(result.review.artifact).toMatchObject({ model: "qwen3:8b", provider: "ollama" });
  });

  it("distinguishes an interrupted HTTP 200 body from complete, invalid JSON", async () => {
    const partialBody = '{"choices":';
    const interruption = new TypeError("Synthetic response interruption");
    const interruptedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(partialBody));
      },
      pull(controller) {
        controller.error(interruption);
      },
    });
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(interruptedBody));
    const interrupted = await evaluateFixture(fixture, "qwen3:8b", transport);
    const invalidJson = await evaluateFixture(
      fixture,
      "qwen3:8b",
      vi.fn<typeof fetch>().mockResolvedValue(new Response(partialBody)),
    );

    expect(transport).toHaveBeenCalledTimes(1);
    expect(interrupted.summary).toMatchObject({
      outcome: "transport",
      stage: "generation",
      requests: [{ status: 200, usage: null, finishReason: null }],
    });
    expect(interrupted.review.error).toEqual({
      name: "AuthoringAiProviderError",
      message: "provider_unavailable",
    });
    expect(invalidJson.summary).toMatchObject({
      outcome: "schema",
      stage: "generation",
      requests: [{ status: 200, usage: null, finishReason: null }],
    });
    expect(invalidJson.review.error).toEqual({
      name: "AuthoringAiProviderError",
      message: "invalid_response",
    });
  });

  it.each([
    { status: 429, outcome: "policy_availability", failure: "rate_limited" },
    { status: 503, outcome: "transport", failure: "provider_unavailable" },
    { status: null, outcome: "transport", failure: "timed_out" },
  ])("reports $failure with HTTP status $status", async ({ status, outcome, failure }) => {
    const transport = vi.fn<typeof fetch>(async () => {
      if (status === null) throw new DOMException("Synthetic timeout", "TimeoutError");
      return new Response("Synthetic provider detail", { status });
    });

    const result = await evaluateFixture(fixture, "qwen3:8b", transport);

    expect(result.summary).toMatchObject({
      outcome,
      stage: "generation",
      requests: [{ status, usage: null, finishReason: null }],
    });
    expect(result.review.error).toEqual({ name: "AuthoringAiProviderError", message: failure });
  });

  it("separates missing citation fields from structurally valid unsupported evidence", async () => {
    const malformed = groundedSlides.map(({ title, body }) => ({ title, body }));
    const unsupported = groundedSlides.map((slide) => ({
      ...slide,
      citations: [{ locator: "outline line 9", excerpt: slide.body }],
    }));
    const schemaResult = await evaluateFixture(fixture, "qwen3:8b", transportFor(malformed));
    const evidenceResult = await evaluateFixture(fixture, "qwen3:8b", transportFor(unsupported));
    expect(schemaResult.summary.outcome).toBe("schema");
    expect(evidenceResult.summary.outcome).toBe("unsupported_claims");
  });

  it("validates a translation with the original block marked as unannotated", async () => {
    const response = Response.json({
      choices: [{ message: { content: JSON.stringify({ text: "Vérifiez le total." }) } }],
    });
    const result = await evaluateFixture(
      {
        id: "translation-binding-test",
        tags: ["synthetic"],
        reviewFocus: "Retain the instruction to check the total.",
        operation: "presentation_text",
        edit: "translate",
        targetLanguage: "fr",
        text: "Check the total.",
        role: "body",
      },
      "qwen3:8b",
      vi.fn<typeof fetch>().mockResolvedValue(response),
    );
    expect(result.summary.outcome).toBe("valid");
    expect(result.review.artifact).toMatchObject({ targetLanguage: "fr", sourceLanguage: null });
  });

  it("rejects the image-only scan before any model request", async () => {
    const transport = vi.fn<typeof fetch>();
    const result = await evaluateFixture(
      {
        id: "image-only-source-test",
        tags: ["synthetic"],
        reviewFocus: "The source contains raster pixels alone.",
        operation: "round",
        source: { sourceType: "pdf", sourceName: "Scan.pdf", fixture: "image-only-pdf" },
      },
      "qwen3:8b",
      transport,
    );
    expect(result.summary).toMatchObject({ outcome: "expected_rejection", requests: [] });
    expect(transport).not.toHaveBeenCalled();
  });
});
