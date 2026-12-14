import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PRESENTATION_TEXT_LANGUAGES,
  PresentationQuestionSuggestionSourceSchema,
  type PresentationTextLanguage,
} from "@openround/contracts";
import { authoringAiTransportLimits } from "../src/authoring-ai-transport.js";
import {
  OpenAiCompatiblePresentationQuestionSuggestionsProvider,
  questionSuggestionsProviderInput,
  validatePresentationQuestionSuggestionsOutput,
  presentationQuestionSuggestionsProviderAvailable,
} from "../src/presentation-question-suggestions-provider.js";
const source = PresentationQuestionSuggestionSourceSchema.parse({
  blockId: "10000000-0000-4000-8000-000000000001",
  title: { nodeId: "PRIVATE_TITLE_ID", text: "Shared purpose", lang: "fr" },
  body: [
    {
      nodeId: "PRIVATE_BODY_ID",
      text: "Agree on a purpose.\nChoose a reviewer.",
      lang: null,
      paragraphs: [
        { kind: "paragraph", text: "Agree on a purpose." },
        { kind: "bullet", text: "Choose a reviewer." },
      ],
    },
  ],
  readingOrder: ["PRIVATE_TITLE_ID", "PRIVATE_BODY_ID"],
});
const generated = {
  suggestions: [
    {
      kind: "discussion",
      prompt: "How could agreeing on a purpose affect your group?",
      citations: [{ locator: "body 1 paragraph 1", excerpt: "Agree on a purpose." }],
    },
    {
      kind: "reflection",
      prompt: "How would you choose a reviewer for your work?",
      citations: [{ locator: "body 1 paragraph 2", excerpt: "Choose a reviewer." }],
    },
  ],
};
const localizedPrompts = {
  fr: [
    "Comment un objectif commun pourrait-il aider votre groupe ?",
    "Comment choisiriez-vous une personne pour relire votre travail ?",
  ],
  es: [
    "¿Cómo ayudaría a tu grupo acordar un objetivo común?",
    "¿Cómo elegirías a alguien para revisar tu trabajo?",
  ],
  de: [
    "Wie könnte ein gemeinsames Ziel eure Gruppe unterstützen?",
    "Wie würdest du jemanden auswählen, der deine Arbeit prüft?",
  ],
  it: [
    "Come potrebbe aiutare il tuo gruppo concordare uno scopo comune?",
    "Come sceglieresti una persona per rivedere il tuo lavoro?",
  ],
  pt: [
    "Como um objetivo comum poderia ajudar o seu grupo?",
    "Como escolheria alguém para rever o seu trabalho?",
  ],
  nl: [
    "Hoe zou een gezamenlijk doel je groep kunnen helpen?",
    "Hoe zou je iemand kiezen om je werk na te kijken?",
  ],
  pl: [
    "Jak ustalenie wspólnego celu mogłoby pomóc waszej grupie?",
    "Jak wybrałbyś osobę do sprawdzenia swojej pracy?",
  ],
  ja: [
    "「Agree on a purpose」という方針は、チームにどんな影響を与えますか？",
    "自分の仕事を確認してもらう相手を、どのように選びますか？",
  ],
  ko: [
    "공통의 목표를 정하면 팀에 어떤 도움이 될까요?",
    "QA 담당자를 고를 때 본인은 무엇을 고려하나요?",
  ],
  "zh-Hans": ["商定共同目标能怎样帮助你的团队？", "你会如何选择一位审核你工作的人？"],
  "zh-Hant": ["商定共同目標能怎樣幫助你的團隊？", "你會如何選擇一位審核你工作的人？"],
} satisfies Record<Exclude<PresentationTextLanguage, "en">, [string, string]>;
const localizedLanguages = PRESENTATION_TEXT_LANGUAGES.flatMap(({ code, label }) =>
  code === "en" ? [] : [{ code, label, prompts: localizedPrompts[code] }],
);
const generatedWithPrompts = (discussion: string, reflection: string) => {
  const raw = structuredClone(generated);
  raw.suggestions[0]!.prompt = discussion;
  raw.suggestions[1]!.prompt = reflection;
  return raw;
};
const validate = (raw: unknown, outputLanguage?: PresentationTextLanguage) =>
  validatePresentationQuestionSuggestionsOutput({
    raw,
    source,
    outputLanguage,
    provider: "approved",
    model: "bounded-model",
    generatedAt: new Date("2026-11-07T12:00:00Z"),
  });
afterEach(() => vi.unstubAllGlobals());
describe("Presentation question suggestions provider", () => {
  it("sends only selected visible title/body section wording using the existing bounded approved provider", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(generated) } }] }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    const provider = new OpenAiCompatiblePresentationQuestionSuggestionsProvider(
      "https://approved.example",
      undefined,
      "bounded-model",
      "approved",
    );
    expect(presentationQuestionSuggestionsProviderAvailable(provider)).toBe(true);
    const minimal = questionSuggestionsProviderInput(source);
    expect(minimal).toEqual({
      title: "Shared purpose",
      sections: [
        { locator: "body 1 paragraph 1", text: "Agree on a purpose." },
        { locator: "body 1 paragraph 2", text: "Choose a reviewer." },
      ],
      outputLanguage: "en",
    });
    expect(await provider.generate(minimal)).toEqual(generated);
    const request = fetcher.mock.calls[0]![1] as RequestInit,
      body = JSON.parse(request.body as string);
    expect(createHash("sha256").update(body.messages[0].content).digest("hex")).toBe(
      "a04059c17a141e1b6704aa1b87a2658c96ebb7f4056e41b09185d32b03dc6969",
    );
    expect(JSON.parse(body.messages[1].content)).toEqual(minimal);
    expect(body.max_tokens).toBe(2048);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(request.redirect).toBe("error");
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify(body)).not.toContain("PRIVATE_");
    expect(JSON.stringify(body)).not.toContain('"lang"');
    const proposal = validate(generated);
    expect(proposal.source).toEqual(source);
    expect(proposal.outputLanguage).toBe("en");
    expect(proposal.suggestions.map((s) => s.kind)).toEqual(["discussion", "reflection"]);
    expect(
      presentationQuestionSuggestionsProviderAvailable({
        providerName: "approved",
        modelName: "x".repeat(121),
      }),
    ).toBe(false);
  });
  it("constrains citation fields and locators for an opt-in structured response", async () => {
    const localized = generatedWithPrompts(...localizedPrompts["zh-Hans"]);
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: JSON.stringify(localized) } }],
        usage: { prompt_tokens: 43, completion_tokens: 64 },
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    const provider = new OpenAiCompatiblePresentationQuestionSuggestionsProvider(
      "http://127.0.0.1:11434/v1/chat/completions",
      undefined,
      "qwen3:8b",
      "ollama",
      undefined,
      "json_schema",
    );
    const minimal = questionSuggestionsProviderInput(source, "zh-Hans");
    const observeUsage = vi.fn();
    const clientRequestId = "10000000-0000-4000-8000-000000000002";
    const output = await provider.generate(minimal, { clientRequestId, observeUsage });
    const request = fetcher.mock.calls[0]![1] as RequestInit;
    const { messages, response_format } = JSON.parse(request.body as string);
    expect(JSON.parse(messages[1].content)).toEqual(minimal);
    expect(response_format).toMatchObject({
      type: "json_schema",
      json_schema: {
        name: "presentation_question_suggestions",
        strict: true,
        schema: {
          additionalProperties: false,
          required: ["suggestions"],
          properties: {
            suggestions: {
              minItems: 2,
              maxItems: 2,
              items: {
                additionalProperties: false,
                required: ["kind", "prompt", "citations"],
                properties: {
                  kind: { enum: ["discussion", "reflection"] },
                  prompt: { minLength: 1, maxLength: 500 },
                  citations: {
                    minItems: 1,
                    maxItems: 4,
                    items: {
                      additionalProperties: false,
                      required: ["locator", "excerpt"],
                      properties: {
                        locator: { enum: minimal.sections.map(({ locator }) => locator) },
                        excerpt: { minLength: 1, maxLength: 500 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    expect(new Headers(request.headers).get("x-client-request-id")).toBe(clientRequestId);
    expect(observeUsage).toHaveBeenCalledWith({ inputTokens: 43, outputTokens: 64 });
    expect(validate(output, "zh-Hans").suggestions).toMatchObject(localized.suggestions);
  });

  it("keeps structured output within the transport limit on slides with many short paragraphs", async () => {
    const paragraphs = Array.from({ length: 2_000 }, (_, index) => ({
      kind: "paragraph",
      text: index % 2 === 0 ? "X" : "Y",
    }));
    const selected = PresentationQuestionSuggestionSourceSchema.parse({
      ...source,
      body: [
        { ...source.body[0], text: paragraphs.map(({ text }) => text).join("\n"), paragraphs },
      ],
    });
    const input = questionSuggestionsProviderInput(selected);
    expect(input.sections).toHaveLength(2_000);
    const reply = {
      suggestions: [
        {
          kind: "discussion",
          prompt: "What pattern do you notice in the sequence?",
          citations: [{ locator: "body 1 paragraph 1", excerpt: "X" }],
        },
        {
          kind: "reflection",
          prompt: "How would you remember the sequence?",
          citations: [{ locator: "body 1 paragraph 2000", excerpt: "Y" }],
        },
      ],
    };
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }),
      );
    vi.stubGlobal("fetch", fetcher);
    const provider = new OpenAiCompatiblePresentationQuestionSuggestionsProvider(
      "http://127.0.0.1:11434/v1/chat/completions",
      undefined,
      "qwen3:8b",
      "ollama",
      undefined,
      "json_schema",
    );

    const output = await provider.generate(input);
    expect(output).toEqual(reply);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const request = fetcher.mock.calls[0]![1] as RequestInit;
    const body = String(request.body);
    expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(
      authoringAiTransportLimits.presentation_questions.requestBytes,
    );
    const { messages, response_format } = JSON.parse(body);
    expect(JSON.parse(messages[1].content)).toEqual(input);
    expect(response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true } });
    const citations =
      response_format.json_schema.schema.properties.suggestions.items.properties.citations.items;
    expect(citations.required).toEqual(["locator", "excerpt"]);
    expect(citations.properties.locator).toEqual({ type: "string", minLength: 1, maxLength: 120 });
    const validation = {
      source: selected,
      provider: "ollama",
      model: "qwen3:8b",
      generatedAt: new Date(),
    };
    expect(
      validatePresentationQuestionSuggestionsOutput({ ...validation, raw: output }).suggestions,
    ).toMatchObject(reply.suggestions);
    reply.suggestions[1]!.citations[0]!.locator = "body 1 paragraph 2001";
    expect(() =>
      validatePresentationQuestionSuggestionsOutput({ ...validation, raw: reply }),
    ).toThrow();
  });

  it.each(localizedLanguages)(
    "requests $label explicitly while preserving the original source wording",
    async ({ code, label, prompts }) => {
      const localized = generatedWithPrompts(...prompts);
      const fetcher = vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(localized) } }] }),
          ),
        );
      vi.stubGlobal("fetch", fetcher);
      const provider = new OpenAiCompatiblePresentationQuestionSuggestionsProvider(
        "https://approved.example",
        undefined,
        "bounded-model",
        "approved",
      );
      const minimal = questionSuggestionsProviderInput(source, code);
      expect(minimal).toEqual({
        ...questionSuggestionsProviderInput(source),
        outputLanguage: code,
      });
      await expect(provider.generate(minimal)).resolves.toEqual(localized);
      const request = fetcher.mock.calls[0]![1] as RequestInit;
      const { messages } = JSON.parse(request.body as string);
      expect(messages[0].content).toContain(`${label} (${code})`);
      expect(messages[0].content).toContain("Copy citations in their original language");
      expect(JSON.parse(messages[1].content)).toEqual(minimal);
      expect(JSON.stringify(messages)).not.toContain('"lang"');
      const proposal = validate(localized, code);
      expect(proposal.outputLanguage).toBe(code);
      expect(proposal.source).toEqual(source);
      expect(proposal.suggestions).toMatchObject(localized.suggestions);
    },
  );
  it.each(["ja", "ko", "zh-Hans", "zh-Hant"] as const)("rejects English prompts for %s", (code) => {
    expect(() => validate(generated, code)).toThrow();
  });
  it.each([0, 1])("checks the script of suggestion %i separately", (index) => {
    const localized = generatedWithPrompts(...localizedPrompts.ja);
    localized.suggestions[index]!.prompt = generated.suggestions[index]!.prompt;
    expect(() => validate(localized, "ja")).toThrow();
  });
  it("requires a target-script letter even in a prompt surrounded by Japanese punctuation", () => {
    const mixed = generatedWithPrompts("「Set a goal」？", localizedPrompts.ja[1]);
    expect(() => validate(mixed, "ja")).toThrow();
  });
  it("rejects a wrong-script response for a localized Latin-script language", () => {
    expect(() => validate(generatedWithPrompts(...localizedPrompts.ko), "pl")).toThrow();
  });
  it("accepts Japanese written entirely in kanji or entirely in kana", () => {
    const japanese = generatedWithPrompts("共通目標？", "どうえらびますか？");
    expect(validate(japanese, "ja").suggestions).toMatchObject(japanese.suggestions);
  });
  it("preserves legacy English output validation", () => {
    const legacy = generatedWithPrompts(...localizedPrompts.ja);
    expect(validate(legacy, "en").suggestions).toMatchObject(legacy.suggestions);
  });
  it("requires original body citations in localized proposals", () => {
    const translated = generatedWithPrompts(...localizedPrompts.fr);
    translated.suggestions[0]!.citations[0]!.excerpt = "Convenez d’un objectif.";
    expect(() => validate(translated, "fr")).toThrow();
  });
  it.each([
    "extra",
    "one",
    "wrong kind",
    "same prompt",
    "invented quote",
    "wrong locator",
    "title only",
    "oversized",
  ])("rejects invalid generated output: %s", (failure) => {
    const raw = structuredClone(generated) as Record<string, unknown> & typeof generated;
    if (failure === "extra") raw.secret = "unapproved field";
    if (failure === "one") raw.suggestions.pop();
    if (failure === "wrong kind") raw.suggestions[0]!.kind = "reflection";
    if (failure === "same prompt") raw.suggestions[1]!.prompt = raw.suggestions[0]!.prompt;
    if (failure === "invented quote")
      raw.suggestions[0]!.citations[0]!.excerpt = "Invented evidence";
    if (failure === "wrong locator")
      raw.suggestions[0]!.citations[0]!.locator = "body 8 paragraph 1";
    if (failure === "title only")
      raw.suggestions[0]!.citations = [{ locator: "title", excerpt: "Shared purpose" }];
    if (failure === "oversized") raw.suggestions[0]!.prompt = "x".repeat(65537);
    expect(() => validate(raw)).toThrow();
  });
  it.each(["status", "oversized header", "oversized stream", "malformed JSON", "missing output"])(
    "rejects bounded transport failure: %s",
    async (failure) => {
      const response =
        failure === "status"
          ? new Response("PRIVATE provider failure", { status: 500 })
          : failure === "oversized header"
            ? new Response("{}", { headers: { "content-length": "65537" } })
            : failure === "oversized stream"
              ? new Response("x".repeat(65537))
              : failure === "malformed JSON"
                ? new Response("PRIVATE malformed response")
                : new Response("{}");
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      const provider = new OpenAiCompatiblePresentationQuestionSuggestionsProvider(
        "https://approved.example",
        undefined,
        "bounded-model",
        "approved",
      );
      await expect(provider.generate(questionSuggestionsProviderInput(source))).rejects.toThrow();
    },
  );
});
