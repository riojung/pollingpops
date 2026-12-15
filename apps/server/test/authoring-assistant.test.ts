import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtractedSource } from "../src/source-extraction.js";
import {
  OpenAiCompatibleAuthoringAssistant,
  validateAuthoringOutput,
} from "../src/authoring-assistant.js";

const source: ExtractedSource = {
  sourceName: "Safety guide",
  sourceType: "pasted_text",
  characterCount: 128,
  sections: [
    {
      locator: "paragraph 1",
      text: "Lockout physically isolates hazardous energy before maintenance begins.",
    },
    {
      locator: "paragraph 2",
      text: "A warning sign alone does not isolate the machine from its energy source.",
    },
  ],
};

function generatedOutput() {
  return {
    title: "Hazardous energy checkpoint",
    description: "Check the isolation principle.",
    conceptKey: "hazardous-energy",
    citations: [
      {
        locator: "paragraph 1",
        excerpt: "Lockout physically isolates hazardous energy",
      },
      {
        locator: "paragraph 2",
        excerpt: "A warning sign alone does not isolate the machine",
      },
    ],
    main: {
      type: "single_select",
      prompt: "What physically isolates hazardous energy?",
      purpose: "diagnostic",
      confidence: "required",
      explanation: "Lockout creates the required physical isolation.",
      timeLimitSeconds: 30,
      citationIndexes: [0, 1],
      choices: [
        {
          label: "Lockout",
          isCorrect: true,
          rationale: "It physically isolates the energy source.",
          misconceptionLabel: null,
        },
        {
          label: "A warning sign",
          isCorrect: false,
          rationale: "A sign communicates danger but does not isolate energy.",
          misconceptionLabel: "warning-equals-isolation",
        },
      ],
    },
    recheck: {
      type: "single_select",
      prompt:
        "A warning sign is posted, but the machine is still energized. What must change before maintenance begins?",
      purpose: "diagnostic",
      confidence: "optional",
      explanation: "Use lockout before maintenance begins.",
      timeLimitSeconds: 30,
      citationIndexes: [0, 1],
      choices: [
        {
          label: "Apply lockout",
          isCorrect: true,
          rationale: "Lockout creates physical separation.",
          misconceptionLabel: null,
        },
        {
          label: "Post a warning",
          isCorrect: false,
          rationale: "A warning is not physical isolation.",
          misconceptionLabel: "warning-equals-isolation",
        },
      ],
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("authoring provider request", () => {
  it.each([
    { endpoint: "http://host.docker.internal:11434/v1/chat/completions", effort: "none" },
    { endpoint: "https://approved.example/v1/chat/completions", effort: undefined },
  ])(
    "uses the first source locator and scopes reasoning options for $endpoint",
    async ({ endpoint, effort }) => {
      const fetcher = vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] })),
        );
      vi.stubGlobal("fetch", fetcher);
      const assistant = new OpenAiCompatibleAuthoringAssistant(
        endpoint,
        undefined,
        "qwen3:8b",
        "ollama",
      );

      await assistant.generate(source);

      const request = JSON.parse(fetcher.mock.calls[0]![1].body);
      expect(request.reasoning_effort).toBe(effort);
      expect(request.max_tokens).toBe(4_096);
      expect(request.response_format).toEqual({ type: "json_object" });
      expect(request.messages[1].content).toContain('"locator":"paragraph 1"');
    },
  );

  it("requests the checkpoint schema and reports usage when structured generation is enabled", async () => {
    const output = generatedOutput();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: JSON.stringify(output) } }],
        usage: { prompt_tokens: 42, completion_tokens: 20 },
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    const assistant = new OpenAiCompatibleAuthoringAssistant(
      "http://127.0.0.1:11434/v1/chat/completions",
      undefined,
      "qwen3:8b",
      "ollama",
      undefined,
      "json_schema",
    );
    const clientRequestId = "test-request";
    const observeUsage = vi.fn();

    await expect(
      assistant.generate(source, { clientRequestId, observeUsage }, "en"),
    ).resolves.toEqual(output);

    const [, options] = fetcher.mock.calls[0]!;
    const request = JSON.parse(String(options?.body));
    expect(options?.headers).toMatchObject({ "x-client-request-id": clientRequestId });
    expect(observeUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 42, outputTokens: 20 });
    expect(request.reasoning_effort).toBe("none");
    expect(request.max_tokens).toBe(4_096);
    expect(request.messages[0].content).toContain("Use the same source rule in both checkpoints.");
    expect(request.messages[0].content).toContain("hypothetical");
    expect(request.messages[0].content).toContain(
      "Change a condition or input that the learner must use",
    );
    expect(request.messages[0].content).toContain("In each question's citationIndexes");
    expect(request.messages[0].content).toContain(
      "Solve each checkpoint from its prompt and cited source rules",
    );
    expect(request.messages[0].content).toContain(
      "Use a numeric checkpoint only when its prompt asks for a number.",
    );
    expect(request.messages[0].content).toContain(
      "Replace distractors that are equivalent to the key",
    );
    expect(request.messages[0].content).toContain(
      "Do not hypothesize that an unapproved rule has been resolved.",
    );
    expect(request.messages[0].content).toContain("English (en)");
    expect(request.messages[0].content).toContain("Copy citation excerpts and locators exactly");
    expect(request.messages[1].content).toContain(source.sections[0]!.text);
    expect(request.messages[1].content).toContain("with its own supporting citationIndexes");
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { strict: true, schema: { type: "object" } },
    });
    const { properties, required } = request.response_format.json_schema.schema;
    expect(required).toEqual(expect.arrayContaining(["citations", "main", "recheck"]));
    expect(properties.citations.items.required).toEqual(["locator", "excerpt"]);
    for (const checkpoint of [properties.main, properties.recheck]) {
      const [choice, numeric] = checkpoint.oneOf;
      expect(Object.keys(choice.properties).at(-1)).toBe("citationIndexes");
      expect(Object.keys(numeric.properties).at(-1)).toBe("citationIndexes");
      expect(choice.properties.type.enum).toEqual(["single_select", "true_false", "multi_select"]);
      expect(choice.required).toEqual(
        expect.arrayContaining(["prompt", "citationIndexes", "choices"]),
      );
      expect(choice.properties.choices.items.required).toContain("isCorrect");
      expect(choice.properties.choices.items.properties.isCorrect.type).toBe("boolean");
      expect(numeric.properties.type.const).toBe("numeric");
      expect(numeric.required).toEqual(
        expect.arrayContaining(["prompt", "citationIndexes", "correctValue", "tolerance"]),
      );
      expect(numeric.properties.correctValue.type).toBe("string");
      expect(numeric.properties.tolerance.type).toBe("string");
    }
  });

  it.each([
    { locale: "fr", language: "French" },
    { locale: "zh-Hant", language: "Chinese (Traditional)" },
  ] as const)("requests $locale in its system instructions only", async ({ locale, language }) => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }))),
    );
    vi.stubGlobal("fetch", fetcher);
    const assistant = new OpenAiCompatibleAuthoringAssistant(
      "https://approved.example/v1/chat/completions",
      undefined,
      "approved-model",
      "approved-provider",
    );

    await assistant.generate(source);
    await assistant.generate(source, undefined, locale);

    const [legacy, localized] = fetcher.mock.calls.map(([, options]) =>
      JSON.parse(options?.body?.toString() ?? ""),
    );
    const system = localized.messages[0];
    expect(system.role).toBe("system");
    expect(system.content).toContain(`${language} (${locale})`);
    expect(system.content).toContain("choice labels and rationales");
    expect(system.content).toContain("citation excerpts and locators");
    expect(system.content).toContain("conceptKey and misconceptionLabel as lowercase ASCII slugs");
    expect(system.content).not.toContain(source.sections[0]!.text);
    expect({
      ...localized,
      messages: [legacy.messages[0], ...localized.messages.slice(1)],
    }).toEqual(legacy);
  });

  it("reads both checkpoints and their evidence from text parts without usage metadata", async () => {
    const output = generatedOutput();
    const text = JSON.stringify(output);
    const midpoint = Math.floor(text.length / 2);
    const parts = [{ text: text.slice(0, midpoint) }, { text: text.slice(midpoint) }];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ choices: [{ message: { content: parts } }] })),
        ),
    );
    const assistant = new OpenAiCompatibleAuthoringAssistant(
      "https://approved.example/v1/chat/completions",
      undefined,
      "approved-model",
      "approved-provider",
    );

    await expect(assistant.generate(source)).resolves.toEqual(output);
  });
});

describe("source-grounded authoring validation", () => {
  it.each([
    {
      difference: "apostrophe",
      excerpt: "L’enveloppe reste sur la table de vérification.",
      providerExcerpt: "L'enveloppe reste sur la table de vérification.",
    },
    {
      difference: "apostrophe, whitespace, case and Unicode composition",
      excerpt: "L’enveloppe reste sur la table de\r\nve\u0301rification.",
      providerExcerpt: "l'enveloppe reste sur la table de vérification.",
    },
    {
      difference: "an earlier normalized match that exceeds the citation length limit",
      prefix: `L’enveloppe${" ".repeat(500)}reste sur la table de vérification.\n`,
      excerpt: "L’enveloppe reste sur la table de\nvérification.",
      providerExcerpt: "L'enveloppe reste sur la table de vérification.",
    },
  ])(
    "links both checkpoints to the original excerpt despite $difference",
    ({ excerpt, prefix = "", providerExcerpt }) => {
      const raw = generatedOutput();
      raw.citations[0]!.excerpt = providerExcerpt;

      const draft = validateAuthoringOutput({
        raw,
        source: {
          ...source,
          sections: [
            {
              locator: "paragraph 1",
              text: `Le ﬂacon est étiqueté.\n${prefix}${excerpt}\nFin de la consigne.`,
            },
            source.sections[1]!,
          ],
        },
        sourceDigest: "a".repeat(64),
        provider: "test-provider",
        model: "test-model",
        generatedAt: new Date("2026-09-17T12:00:00.000Z"),
        outputLocale: "fr",
      });
      for (const question of draft.checkpointSet.questions) {
        const citation = { locator: "paragraph 1", excerpt };
        expect(question.sourceCitations?.[0]).toMatchObject(citation);
        expect(draft.citations).toContainEqual({ checkpointId: question.id, ...citation });
      }
    },
  );

  it("keeps a valid misconception key when a French label is truncated at a word boundary", () => {
    const raw = generatedOutput();
    raw.main.choices[1]!.misconceptionLabel =
      "Confusion entre les conditions de placement dans le bac bleu et la vérification.";

    const draft = validateAuthoringOutput({
      raw,
      source,
      sourceDigest: "a".repeat(64),
      provider: "test-provider",
      model: "test-model",
      generatedAt: new Date("2026-09-17T12:00:00.000Z"),
      outputLocale: "fr",
    });
    expect(draft.checkpointSet.questions[0]).toMatchObject({
      choices: [
        expect.any(Object),
        expect.objectContaining({
          misconceptionKey: "confusion-entre-les-conditions-de-placement-dans-le-bac-bleu-et",
        }),
      ],
    });
  });

  it("creates a linked, unscored recheck with grounded citations and misconception metadata", () => {
    const output = validateAuthoringOutput({
      raw: generatedOutput(),
      source,
      sourceDigest: "a".repeat(64),
      provider: "test-provider",
      model: "test-model",
      generatedAt: new Date("2026-09-17T12:00:00.000Z"),
    });

    const [main, recheck] = output.checkpointSet.questions;
    expect(main).toMatchObject({
      delivery: "main",
      confidence: "required",
      linkedRecheckQuestionId: recheck!.id,
      conceptKeys: ["hazardous-energy"],
      basePoints: 1_000,
      sourceCitations: [
        expect.objectContaining({ sourceName: "Safety guide", locator: "paragraph 1" }),
        expect.objectContaining({ sourceName: "Safety guide", locator: "paragraph 2" }),
      ],
    });
    expect(recheck).toMatchObject({
      delivery: "recheck",
      linkedRecheckQuestionId: null,
      basePoints: 0,
      sourceCitations: [
        expect.objectContaining({ sourceName: "Safety guide", locator: "paragraph 1" }),
        expect.objectContaining({ sourceName: "Safety guide", locator: "paragraph 2" }),
      ],
    });
    expect(main?.type === "single_select" ? main.choices[1] : null).toMatchObject({
      feedback: "A sign communicates danger but does not isolate energy.",
      misconceptionKey: "warning-equals-isolation",
    });
    expect(output.citations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ checkpointId: main!.id, locator: "paragraph 1" }),
        expect.objectContaining({ checkpointId: recheck!.id, locator: "paragraph 1" }),
        expect.objectContaining({ checkpointId: recheck!.id, locator: "paragraph 2" }),
      ]),
    );
    expect(output.contentSlideProposals).toEqual([
      expect.objectContaining({
        kind: "content",
        layout: "section",
        title: "Lockout physically isolates hazardous energy before maintenance begins.",
        citations: [
          expect.objectContaining({
            locator: "paragraph 1",
            excerpt: "Lockout physically isolates hazardous energy before maintenance begins.",
          }),
        ],
      }),
      expect.objectContaining({
        kind: "content",
        layout: "title_body",
        title: "A warning sign alone does not isolate the machine from its energy source.",
        citations: [expect.objectContaining({ locator: "paragraph 2" })],
      }),
    ]);
    expect(output.conversionNotes).toEqual([]);
  });

  it("discloses source material that structured conversion cannot preserve", () => {
    const output = validateAuthoringOutput({
      raw: generatedOutput(),
      source: { ...source, sourceType: "pptx", truncated: true },
      sourceDigest: "d".repeat(64),
      provider: "test-provider",
      model: "test-model",
      generatedAt: new Date("2026-09-17T12:00:00.000Z"),
    });

    expect(output.conversionNotes).toEqual(
      expect.arrayContaining([
        expect.stringContaining("animations"),
        expect.stringContaining("100,000-character"),
      ]),
    );
  });

  it("rejects invented locations, excerpts, and identical recheck wording", () => {
    const inventedLocator = generatedOutput();
    inventedLocator.citations[0]!.locator = "paragraph 99";
    expect(() =>
      validateAuthoringOutput({
        raw: inventedLocator,
        source,
        sourceDigest: "b".repeat(64),
        provider: "test",
        model: "test",
        generatedAt: new Date(),
      }),
    ).toThrow("Citation locator is not in the source");

    const inventedExcerpt = generatedOutput();
    inventedExcerpt.citations[0]!.excerpt = "This sentence never appeared";
    expect(() =>
      validateAuthoringOutput({
        raw: inventedExcerpt,
        source,
        sourceDigest: "b".repeat(64),
        provider: "test",
        model: "test",
        generatedAt: new Date(),
      }),
    ).toThrow("Citation excerpt is not grounded");

    const copiedRecheck = generatedOutput();
    copiedRecheck.recheck.prompt = copiedRecheck.main.prompt;
    expect(() =>
      validateAuthoringOutput({
        raw: copiedRecheck,
        source,
        sourceDigest: "b".repeat(64),
        provider: "test",
        model: "test",
        generatedAt: new Date(),
      }),
    ).toThrow("worded differently");
  });
});
