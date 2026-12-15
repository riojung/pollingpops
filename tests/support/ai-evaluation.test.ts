import { describe, expect, it, vi } from "vitest";
import { PresentationTextLanguageSchema } from "../../packages/contracts/src/index.js";
import { evaluateFixture, sha256 } from "../../scripts/ai-eval/evaluate.mjs";
import {
  frenchCheckpointRecheckFixtures,
  multilingualFixtures,
  type EvaluationFixture,
} from "../../scripts/ai-eval/fixtures.mjs";
import {
  roundSummaryFixtures,
  type RoundSummaryFixture,
} from "../../scripts/ai-eval/round-summary-fixtures.mjs";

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

const roundBriefFixture = {
  id: "round-brief-test",
  tags: ["synthetic", "prompt-only"],
  reviewFocus: "Preserve the audience and activity goal. Label inferred defaults.",
  operation: "round_brief",
  prompt: "Plan a short, encouraging Round on equivalent fractions for Grade 5 students.",
  language: "en-CA",
} as const satisfies EvaluationFixture;

const [roundSummaryFixture, withheldSummaryFixture] = roundSummaryFixtures;

const validBrief = {
  title: "Equivalent Fractions Check-in",
  audience: "Grade 5 students",
  durationMinutes: 7,
  language: "en-CA",
  style: "Encouraging and visual",
  objective: "Use visual models to recognize equivalent fractions.",
  assumptions: ["Canadian English is the default language."],
};

function briefTransport(output: unknown) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      choices: [{ message: { content: JSON.stringify(output) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 240, completion_tokens: 110 },
    }),
  );
}

function transportFor(slides: unknown) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      choices: [{ message: { content: JSON.stringify({ slides }) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 275, completion_tokens: 90 },
    }),
  );
}

describe("local AI evaluation", () => {
  it("sends only disclosable evidence from the mixed approvals and cites those rows", async () => {
    const transport = briefTransport({
      observations: ["question-1", "recovery-1"],
      nextSteps: [{ evidenceId: "recovery-1", action: "review_and_recheck" }],
    });
    const { summary, review } = await evaluateFixture(roundSummaryFixture, "qwen3:8b", transport);

    expect(transport).toHaveBeenCalledTimes(1);
    const [url, request] = transport.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(request).toMatchObject({ redirect: "error" });
    const requestBody = String(request?.body);
    expect(requestBody).not.toMatch(/SYNTHETIC_AUTHORED|EXCLUDED_SYNTHETIC|dec00000/);
    expect(requestBody).not.toMatch(
      /sourceKind|sourceId|sourceRevision|disclosureRevision|evidenceRevision|evidencePointer/,
    );
    expect(requestBody).not.toContain(roundSummaryFixture.id);
    const { messages, response_format } = JSON.parse(requestBody);
    expect(response_format).toMatchObject({
      type: "json_schema",
      json_schema: {
        strict: true,
        schema: {
          properties: {
            observations: { items: { enum: ["question-1", "recovery-1"] } },
            nextSteps: {
              items: {
                properties: { evidenceId: { enum: ["question-1", "recovery-1"] } },
              },
            },
          },
        },
      },
    });
    expect(JSON.parse(messages[1].content)).toEqual({
      evidence: [
        {
          id: "question-1",
          kind: "question_accuracy",
          numerator: 5,
          denominator: 12,
          percent: 41.7,
        },
        { id: "recovery-1", kind: "linked_recovery", numerator: 4, denominator: 6, percent: 66.7 },
      ],
    });
    expect(summary).toMatchObject({ outcome: "valid", stage: "validation" });
    const evidenceRevision = expect.stringMatching(/^[a-f\d]{64}$/u);
    expect(review.artifact).toMatchObject({
      purpose: "private_review",
      binding: {
        sourceKind: "synthetic_fixture",
        sourceId: roundSummaryFixture.id,
        sourceRevision: sha256(JSON.stringify(roundSummaryFixture.summary)),
        evidenceRevision,
      },
      observations: [
        { evidenceId: "question-1", evidencePointer: "/evidence/0", evidenceRevision },
        { evidenceId: "recovery-1", evidencePointer: "/evidence/1", evidenceRevision },
      ],
      nextSteps: [{ evidenceId: "recovery-1", evidencePointer: "/evidence/1", evidenceRevision }],
    });
    expect(review.fixture).not.toHaveProperty("summary");
    expect(JSON.stringify(review)).not.toMatch(/SYNTHETIC_AUTHORED|EXCLUDED_SYNTHETIC|dec00000/);
  });

  it("keeps the dispatched evidence and its source revision when the input changes mid-request", async () => {
    const fixture: RoundSummaryFixture = structuredClone(roundSummaryFixture);
    const sourceRevision = sha256(JSON.stringify(fixture.summary));
    const selection = {
      observations: ["question-1"],
      nextSteps: [{ evidenceId: "question-1", action: "review_and_recheck" }],
    };
    const original = await evaluateFixture(fixture, "qwen3:8b", briefTransport(selection));
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
      fixture.id = withheldSummaryFixture.id;
      fixture.approvedIds = withheldSummaryFixture.approvedIds;
      fixture.summary.questions[0]!.accuracy = { correct: 0, responses: 12, percent: 0 };
      return Response.json({ choices: [{ message: { content: JSON.stringify(selection) } }] });
    });

    const changed = await evaluateFixture(fixture, "qwen3:8b", transport);

    expect(sha256(JSON.stringify(fixture.summary))).not.toBe(sourceRevision);
    expect(changed.summary.id).toBe(roundSummaryFixture.id);
    expect(changed.review.fixture.id).toBe(roundSummaryFixture.id);
    expect(changed.review.artifact).toEqual(original.review.artifact);
    expect(changed.review.artifact).toMatchObject({
      binding: { sourceId: roundSummaryFixture.id, sourceRevision },
      evidence: [expect.objectContaining({ id: "question-1", numerator: 5 }), expect.any(Object)],
    });
  });

  it("uses native Ollama for the Round summary preflight", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        done: true,
        done_reason: "stop",
        prompt_eval_count: 200,
        eval_count: 48,
        message: { content: JSON.stringify({ observations: ["question-1"], nextSteps: [] }) },
      }),
    );

    const { summary, review } = await evaluateFixture(roundSummaryFixture, "qwen3:8b", transport, {
      nativeRoundSummary: true,
    });

    expect(transport).toHaveBeenCalledExactlyOnceWith(
      "http://127.0.0.1:11434/api/chat",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
      }),
    );
    const body = JSON.parse(String(transport.mock.calls[0]![1]?.body));
    expect(body).toMatchObject({
      options: { num_ctx: 16_384, num_predict: 512 },
      stream: false,
      think: false,
      format: { properties: { observations: { items: { enum: ["question-1", "recovery-1"] } } } },
    });
    expect(JSON.parse(body.messages[1].content)).toEqual({
      evidence: [
        {
          id: "question-1",
          kind: "question_accuracy",
          numerator: 5,
          denominator: 12,
          percent: 41.7,
        },
        { id: "recovery-1", kind: "linked_recovery", numerator: 4, denominator: 6, percent: 66.7 },
      ],
    });
    expect(summary).toMatchObject({
      outcome: "valid",
      requests: [{ status: 200, usage: { promptTokens: 200, completionTokens: 48 } }],
    });
    expect(review.artifact).toMatchObject({
      observations: [
        {
          evidenceId: "question-1",
          evidencePointer: "/evidence/0",
          evidenceRevision: expect.stringMatching(/^[a-f\d]{64}$/u),
        },
      ],
    });
  });

  it.each([false, true])(
    "withholds an ineligible Round before dispatch (native: %s)",
    async (nativeRoundSummary) => {
      const transport = vi.fn<typeof fetch>();
      const { summary, review } = await evaluateFixture(
        withheldSummaryFixture,
        "qwen3:8b",
        transport,
        { nativeRoundSummary },
      );

      expect(transport).not.toHaveBeenCalled();
      expect(summary).toMatchObject({
        outcome: "expected_rejection",
        stage: "validation",
        requests: [],
      });
      expect(review.artifact).toBeUndefined();
      expect(review.raw).toBeUndefined();
    },
  );

  it.each(["initial-accuracy", "question-2", "question-3", "question-99"])(
    "rejects unsupported Round evidence %s without saving the provider output",
    async (id) => {
      const { summary, review } = await evaluateFixture(
        roundSummaryFixture,
        "qwen3:8b",
        briefTransport({ observations: [id], nextSteps: [] }),
      );

      expect(summary).toMatchObject({ outcome: "unsupported_claims", stage: "validation" });
      expect(review.artifact).toBeUndefined();
      expect(review.raw).toBeUndefined();
    },
  );

  it("evaluates the prompt-only Round brief against the local model", async () => {
    const transport = briefTransport(validBrief);
    const { summary, review } = await evaluateFixture(roundBriefFixture, "qwen3:8b", transport);

    expect(transport).toHaveBeenCalledTimes(1);
    const [url, request] = transport.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(request).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: "qwen3:8b",
      reasoning_effort: "none",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: expect.stringContaining("en-CA") },
        { role: "user", content: roundBriefFixture.prompt },
      ],
    });
    expect(summary).toMatchObject({
      operation: "round_brief",
      outcome: "valid",
      stage: "validation",
      requests: [{ status: 200, usage: { promptTokens: 240, completionTokens: 110 } }],
    });
    expect(JSON.stringify(summary)).not.toContain(roundBriefFixture.prompt);
    expect(review.artifact).toEqual(validBrief);
  });

  it.each([
    { citations: [{ excerpt: "Invented evidence" }] },
    { questions: [{ prompt: "Which fractions are equivalent?" }] },
    { language: "English" },
    { language: "fr-CA" },
    { durationMinutes: 7.5 },
    { assumptions: [] },
  ])("rejects Round brief fields that violate the fixture contract (%j)", async (fields) => {
    const { summary, review } = await evaluateFixture(
      roundBriefFixture,
      "qwen3:8b",
      briefTransport({ ...validBrief, ...fields }),
    );
    expect(summary).toMatchObject({ outcome: "schema", stage: "validation" });
    expect(review.artifact).toBeUndefined();
  });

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
          responseFormat: "json_object",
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

describe("multilingual AI evaluation", () => {
  it("covers all four operations for each canonical locale exactly once", () => {
    expect(multilingualFixtures.map(({ id }) => id)).toEqual(
      PresentationTextLanguageSchema.options.flatMap((locale) =>
        ["round", "presentation-outline", "presentation-questions", "presentation-translate"].map(
          (operation) => `multilingual-${operation}-${locale}`,
        ),
      ),
    );
  });

  it.each([
    { id: "multilingual-round-fr", fixtures: multilingualFixtures, trial: false },
    { id: "round-card-setup-recheck-fr", fixtures: frenchCheckpointRecheckFixtures, trial: true },
  ])("preserves French evidence for $id", async ({ id, fixtures, trial }) => {
    const fixture = fixtures
      .filter((entry) => entry.operation === "round")
      .find((entry) => entry.id === id);
    if (fixture?.source.sourceType !== "pasted_text")
      throw new Error("Expected pasted text fixture");
    const checkpoint = {
      type: "numeric",
      explanation: "Chaque table doit avoir deux cartes orange.",
      citationIndexes: [0],
      correctValue: "2",
    };
    const transport = briefTransport({
      title: "Préparer les équipes",
      conceptKey: "marker-cards",
      citations: [{ locator: "paragraph 1", excerpt: fixture.source.text }],
      main: {
        ...checkpoint,
        prompt: "Combien de cartes orange faut-il placer sur chaque table ?",
      },
      recheck: {
        ...checkpoint,
        prompt: "Une table a déjà une carte orange. Combien d’autres cartes faut-il ajouter ?",
        explanation: "La table doit avoir deux cartes. Elle en a déjà une.",
        correctValue: "1",
      },
    });
    const result = await evaluateFixture(fixture, "qwen3:8b", transport);
    const { messages, response_format } = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
    expect(messages[0].content).toContain("French (fr)");
    expect(messages[1].content).toContain(fixture.source.text);
    if (trial) {
      expect(messages[0].content).toContain("Changez une condition ou une donnée");
      expect(messages[0].content).toContain("ne doit servir de règle dans aucune des questions");
      expect(messages[0].content).toContain("Une traduction ou une reformulation");
      expect(messages[1].content).toContain("même si un passage sert seulement à réfuter un choix");
      const { main, recheck } = response_format.json_schema.schema.properties;
      for (const checkpoint of [main, recheck]) {
        for (const answerShape of checkpoint.oneOf) {
          expect(Object.keys(answerShape.properties).at(-1)).toBe("citationIndexes");
        }
      }
    } else {
      expect(messages[0].content).toContain("verify that its prompt differs from the main prompt");
      expect(messages[0].content).not.toContain("Changez une condition ou une donnée");
    }
    expect(result.summary).toMatchObject({
      id: fixture.id,
      outcome: "valid",
      requests: [{ responseFormat: "json_schema" }],
    });
    expect(result.review.artifact).toMatchObject({
      checkpointSet: {
        questions: [
          {
            delivery: "main",
            correctValue: "2",
            sourceCitations: [{ locator: "paragraph 1", excerpt: fixture.source.text }],
          },
          {
            delivery: "recheck",
            correctValue: "1",
            sourceCitations: [{ locator: "paragraph 1", excerpt: fixture.source.text }],
          },
        ],
      },
    });
  });

  it("sends a strict localized outline schema and validates the writing system", async () => {
    const fixture = multilingualFixtures
      .filter((entry) => entry.operation === "presentation_outline")
      .find((entry) => entry.outputLanguage === "ja")!;
    const slides = fixture.outline.split("\n").map((body, index) => ({
      title: `Step ${index + 1}`,
      body,
      citations: [index + 1],
    }));
    const transport = transportFor(slides);
    const result = await evaluateFixture(fixture, "qwen3:8b", transport);
    const { messages, response_format } = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(messages[1].content)).toMatchObject({
      outputLanguage: "ja",
      outline: fixture.outline.split("\n").map((line, index) => ({ id: index + 1, text: line })),
    });
    expect(response_format).toMatchObject({
      type: "json_schema",
      json_schema: {
        strict: true,
        schema: {
          properties: { slides: { minItems: fixture.slideCount, maxItems: fixture.slideCount } },
        },
      },
    });
    expect(result.summary).toMatchObject({ outcome: "schema", stage: "validation" });
    expect(result.review.error?.message).toContain("requested writing system");
    expect(result.review.raw).toMatchObject({
      slides: slides.map(({ body }, index) => ({
        citations: [{ locator: `outline line ${index + 1}`, excerpt: body }],
      })),
    });
  });

  it.each([
    ["out-of-range citation", ["slides", 0, "citations", 0]],
    ["wrong slide count", ["slides"]],
  ] as const)("keeps the completion and validation details for %s", async (failure, path) => {
    const fixture = multilingualFixtures
      .filter((entry) => entry.operation === "presentation_outline")
      .find((entry) => entry.outputLanguage === "ja")!;
    const slides = fixture.outline.split("\n").map((_, index) => ({
      title: "準備",
      body: "テーブルに必要なものを用意する。",
      citations: [index + 1],
    }));
    if (failure === "out-of-range citation") slides[0]!.citations = [999];
    else slides.pop();
    const transport = transportFor(slides);

    const { summary, review } = await evaluateFixture(fixture, "qwen3:8b", transport);

    expect(summary).toMatchObject({ outcome: "schema", stage: "validation" });
    expect(summary).not.toHaveProperty("raw");
    expect(review.raw).toEqual({ slides });
    expect(review.artifact).toBeUndefined();
    expect(JSON.parse(review.error!.message)).toEqual([expect.objectContaining({ path })]);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("binds discussion and reflection prompts to the selected locale", async () => {
    const fixture = multilingualFixtures
      .filter((entry) => entry.operation === "presentation_questions")
      .find((entry) => entry.outputLanguage === "ko")!;
    const transport = briefTransport({
      suggestions: [
        { kind: "discussion", prompt: "어떤 방식이 더 편할까요?" },
        { kind: "reflection", prompt: "어떤 인수인계를 경험했나요?" },
      ].map((entry) => ({
        ...entry,
        citations: [
          { locator: "body 1 paragraph 1", excerpt: fixture.source.body[0]!.paragraphs[0]!.text },
        ],
      })),
    });
    const result = await evaluateFixture(fixture, "qwen3:8b", transport);
    const { messages } = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(messages[1].content).outputLanguage).toBe("ko");
    expect(result.summary).toMatchObject({
      outcome: "valid",
      requests: [{ responseFormat: "json_schema" }],
    });
    expect(result.review.artifact).toMatchObject({ outputLanguage: "ko" });
  });

  it.each([
    ["text only", {}, "valid"],
    [
      "echoed request fields",
      { role: "body", operation: "translate", targetLanguage: "es" },
      "schema",
    ],
  ] as const)("checks Spanish translation output with %s", async (_label, extra, outcome) => {
    const fixture = multilingualFixtures
      .filter((entry) => entry.operation === "presentation_text")
      .find((entry) => entry.targetLanguage === "es")!;
    const text =
      "Entregue la tarjeta NL-27 al responsable del turno en 15 minutos. No la envíe antes de verificar el recuento de fichas.";
    const transport = briefTransport({ text, ...extra });
    const result = await evaluateFixture(fixture, "qwen3:8b", transport);
    const { messages } = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
    expect(messages[0].content).toContain(
      "Never copy input metadata keys role, operation or targetLanguage.",
    );
    expect(JSON.parse(messages[1].content)).toEqual({
      text: fixture.text,
      role: "body",
      operation: "translate",
      targetLanguage: "es",
    });
    expect(result.summary).toMatchObject({
      outcome,
      requests: [{ responseFormat: "json_schema" }],
    });
    if (outcome === "valid") {
      expect(result.review.artifact).toMatchObject({ text, targetLanguage: "es" });
    } else {
      expect(result.summary.stage).toBe("validation");
      expect(result.review.artifact).toBeUndefined();
    }
  });

  it("uses French source text for the English translation", async () => {
    const fixture = multilingualFixtures.find(
      (entry) => entry.operation === "presentation_text" && entry.targetLanguage === "en",
    )!;
    const transport = briefTransport({ text: "Send card NL-27 within 15 minutes." });
    const result = await evaluateFixture(fixture, "qwen3:8b", transport);
    const { messages } = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(messages[1].content)).toMatchObject({
      text: expect.stringContaining("Ne l’envoyez pas"),
      targetLanguage: "en",
    });
    expect(result.summary.outcome).toBe("valid");
    expect(result.review.artifact).toMatchObject({ sourceLanguage: "fr", targetLanguage: "en" });
  });
});
