import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateSourcePresentationBriefDraftSchema,
  InsertSourcePresentationBriefSlidesSchema,
  PresentationContentSchema,
  SourcePresentationBriefModelOutputSchema,
  SourcePresentationBriefProposalSchema,
  createSourcePresentationBriefDraft,
  isSourcePresentationBriefCatalogSafe,
  isSourcePresentationBriefTurn,
  presentationBriefProposalRevision,
  preparePresentationPublication,
  roundBriefCatalogRefs,
  roundBriefGenerationMatchesInput,
  sourcePresentationBriefExcerptsDigest,
  sourcePresentationBriefSourceDigest,
  sourcePresentationBriefSources,
  type RoundBrief,
  type RoundBriefInputs,
} from "../src/index.js";

const brief: RoundBrief = {
  title: "A city garden",
  audience: "Garden volunteers",
  durationMinutes: 8,
  language: "en-CA",
  style: "Briefing",
  objective: "Plan the first watering rota.",
  assumptions: ["Check who can water in the evening."],
};
const excerpts = [
  { id: "section-1", locator: "First paragraph", text: "Both beds need evening watering." },
  { id: "section-2", locator: "Second paragraph", text: "Use the tank near the entrance." },
];
const slides = excerpts.map(({ id, locator, text }, index) => ({
  title: ["Watering", "Equipment"][index]!,
  body: text,
  speakerNotes: "Ask volunteers to discuss the plan.",
  citations: [{ sourceId: id, locator, quote: text }],
}));
const input = { language: brief.language, excerpts, presentationBrief: brief };
const catalog: RoundBriefInputs = {
  round: {
    ref: { id: randomUUID(), revision: 2, digest: "a".repeat(64) },
    title: "Garden induction",
    description: "Bring a watering can to the south bed.",
  },
  starter: {
    ref: { id: "exit-ticket", locale: "en-CA", contentVersion: "1", digest: "b".repeat(64) },
    title: "Fieldwork exit ticket",
    description: "",
    audience: "Garden volunteers",
    durationMinutes: 7,
  },
};
const proposal = () =>
  SourcePresentationBriefProposalSchema.parse({
    slides,
    sourceDigest: sourcePresentationBriefExcerptsDigest(excerpts),
    model: "qwen3:8b",
    provider: "ollama",
  });

describe("source-backed Presentation brief", () => {
  it("requires a single reviewed operation with exact bounded excerpts", () => {
    const turn = { ...input, prompt: brief.objective };
    expect(isSourcePresentationBriefTurn(turn)).toBe(true);
    expect(isSourcePresentationBriefTurn({ ...turn, excerpts: [] })).toBe(false);
    expect(isSourcePresentationBriefTurn({ ...turn, questionBrief: brief })).toBe(false);
    expect(isSourcePresentationBriefTurn({ ...turn, history: { brief } })).toBe(false);
    expect(isSourcePresentationBriefTurn({ ...turn, prompt: "An unapproved instruction." })).toBe(
      false,
    );
    expect(
      isSourcePresentationBriefTurn({
        ...turn,
        excerpts: [{ ...excerpts[0]!, text: "\u0000" }],
      }),
    ).toBe(false);
  });

  it("only accepts bounded cited slides and model citations without server metadata", () => {
    const modelSlides = slides.map(({ citations, ...slide }) => ({
      ...slide,
      citations: citations.map(({ sourceId, quote }) => ({ sourceId, quote })),
    }));
    expect(SourcePresentationBriefModelOutputSchema.parse({ slides: modelSlides }).slides).toEqual(
      modelSlides,
    );
    for (const invalidSlides of [
      [],
      slides,
      [...modelSlides, ...modelSlides],
      [{ ...modelSlides[0], citations: [] }],
      [
        {
          ...modelSlides[0],
          citations: [{ sourceId: excerpts[0]!.id, quote: "  Unmatched padding " }],
        },
      ],
    ]) {
      expect(
        SourcePresentationBriefModelOutputSchema.safeParse({ slides: invalidSlides }).success,
      ).toBe(false);
    }
  });

  it("uses only the approved catalog fields as distinct sources, with optional excerpts", () => {
    const turn = { ...input, prompt: brief.objective, catalog: roundBriefCatalogRefs(catalog) };
    expect(isSourcePresentationBriefTurn({ ...turn, excerpts: [] })).toBe(true);
    expect(isSourcePresentationBriefTurn(turn)).toBe(true);
    expect(
      isSourcePresentationBriefTurn({
        ...turn,
        excerpts: [{ ...excerpts[0]!, id: "catalog:round:title" }],
      }),
    ).toBe(false);
    expect(isSourcePresentationBriefCatalogSafe(catalog)).toBe(true);
    expect(
      isSourcePresentationBriefCatalogSafe({
        ...catalog,
        round: { ...catalog.round!, description: "Unsafe\u0000text" },
      }),
    ).toBe(false);
    expect(sourcePresentationBriefSources(excerpts, catalog)).toEqual([
      ...excerpts,
      { id: "catalog:round:title", locator: "Library Round title", text: "Garden induction" },
      {
        id: "catalog:round:description",
        locator: "Library Round description",
        text: "Bring a watering can to the south bed.",
      },
      {
        id: "catalog:starter:title",
        locator: "Built-in starter title",
        text: "Fieldwork exit ticket",
      },
      {
        id: "catalog:starter:audience",
        locator: "Built-in starter audience",
        text: "Garden volunteers",
      },
      { id: "catalog:starter:duration", locator: "Built-in starter duration (minutes)", text: "7" },
    ]);
  });

  it("binds exact catalog quotations to the approved revision and mixed source selection", () => {
    const result = {
      brief,
      summary: [],
      presentationProposal: {
        ...proposal(),
        sourceDigest: sourcePresentationBriefSourceDigest(excerpts, catalog),
        slides: [
          {
            ...slides[0]!,
            citations: [
              ...slides[0]!.citations,
              {
                sourceId: "catalog:round:description",
                locator: "Library Round description",
                quote: "Bring a watering can",
              },
            ],
          },
        ],
      },
    };
    expect(sourcePresentationBriefSourceDigest(excerpts)).toBe(
      sourcePresentationBriefExcerptsDigest(excerpts),
    );
    expect(roundBriefGenerationMatchesInput(result, input, catalog)).toBe(true);
    expect(roundBriefGenerationMatchesInput(result, input)).toBe(false);
    expect(roundBriefGenerationMatchesInput(result, { ...input, excerpts: [] }, catalog)).toBe(
      false,
    );
    expect(
      roundBriefGenerationMatchesInput(result, input, {
        ...catalog,
        round: { ...catalog.round!, ref: { ...catalog.round!.ref, revision: 3 } },
      }),
    ).toBe(false);
    const wrongQuote = structuredClone(result);
    wrongQuote.presentationProposal.slides[0]!.citations[1]!.quote = "Bring a bucket";
    expect(roundBriefGenerationMatchesInput(wrongQuote, input, catalog)).toBe(false);
  });

  it("matches the approved brief, exact excerpt and server locator on every slide", () => {
    const presentationProposal = proposal();
    const result = { brief, summary: [], presentationProposal };
    expect(roundBriefGenerationMatchesInput(result, input)).toBe(true);
    expect(
      roundBriefGenerationMatchesInput(result, { ...input, excerpts: excerpts.slice(0, 1) }),
    ).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(result, { ...input, presentationBrief: undefined }),
    ).toBe(false);
    expect(roundBriefGenerationMatchesInput({ brief, summary: [] }, input)).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(
        { ...result, brief: { ...brief, audience: "Another group" } },
        input,
      ),
    ).toBe(false);
    for (const change of [
      { sourceId: "not-approved" },
      { quote: "A paraphrase." },
      { locator: "Other page" },
    ]) {
      const tampered = structuredClone(result);
      Object.assign(tampered.presentationProposal.slides[0]!.citations[0]!, change);
      expect(roundBriefGenerationMatchesInput(tampered, input)).toBe(false);
    }
  });

  it("binds the revision to accepted content and requires explicit unique slide selections", () => {
    const result = proposal();
    const revision = presentationBriefProposalRevision(result);
    expect(revision).toMatch(/^[a-f0-9]{64}$/u);
    expect(presentationBriefProposalRevision({ ...result, model: "qwen-other" })).not.toBe(
      revision,
    );
    const base = {
      creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
      creationRequestId: randomUUID(),
      jobId: randomUUID(),
      proposalRevision: revision,
      reviewed: true,
    };
    for (const slideIndices of [[], [0, 0], [-1], [3], [0.5]]) {
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({ ...base, slideIndices }).success,
      ).toBe(false);
    }
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({ ...base, slideIndices: [1] }).slideIndices,
    ).toEqual([1]);
    expect(
      CreateSourcePresentationBriefDraftSchema.safeParse({ ...base, slideIndices: [1], slides })
        .success,
    ).toBe(false);
  });

  it("builds only chosen native slides with normal private provenance", () => {
    const draft = createSourcePresentationBriefDraft(brief, proposal(), [1], randomUUID);
    expect(draft.blocks).toHaveLength(1);
    expect(draft.blocks[0]).toMatchObject({
      kind: "content",
      citations: [{ locator: excerpts[1]!.locator, excerpt: excerpts[1]!.text }],
      speakerNotes: slides[1]!.speakerNotes,
      sourceDisclosure: {
        sourceName: "Reviewed brief sources",
        provider: "ollama",
        model: "qwen3:8b",
      },
      scene: {
        nodes: [
          { type: "text", role: "title", text: "Equipment", lang: "en" },
          { type: "text", role: "body", text: excerpts[1]!.text, lang: "en" },
        ],
      },
    });
    expect(JSON.stringify(draft)).not.toContain(excerpts[0]!.text);
  });

  it("offers only bounded open-choice polls and binds them to the proposal revision", () => {
    const interaction = { prompt: "When can you help?", choices: ["Before work", "After work"] };
    const { citations, ...slide } = slides[0]!;
    const modelSlide = {
      ...slide,
      citations: citations.map(({ sourceId, quote }) => ({ sourceId, quote })),
      interaction,
    };
    expect(SourcePresentationBriefModelOutputSchema.parse({ slides: [modelSlide] })).toEqual({
      slides: [modelSlide],
    });
    for (const invalid of [
      { ...interaction, correctIndex: 0 },
      { ...interaction, choices: ["One option"] },
      { ...interaction, choices: ["One", "Two", "Three", "Four", "Five"] },
      { ...interaction, choices: ["After work", "  AFTER   work  "] },
      { ...interaction, choices: ["Near the gate", "Near the gate\u0000"] },
      { ...interaction, prompt: " ".repeat(5) },
    ]) {
      expect(
        SourcePresentationBriefModelOutputSchema.safeParse({
          slides: [{ ...modelSlide, interaction: invalid }],
        }).success,
      ).toBe(false);
    }
    const original = proposal();
    const withPoll = { ...original, slides: [{ ...slides[0]!, interaction }, slides[1]!] };
    expect(presentationBriefProposalRevision(withPoll)).not.toBe(
      presentationBriefProposalRevision(original),
    );
    const result = { brief, summary: [], presentationProposal: withPoll };
    expect(roundBriefGenerationMatchesInput(result, input)).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(result, { ...input, presentationInteractions: true }),
    ).toBe(true);
  });

  it("requires separate approval and places each approved poll after its selected slide", () => {
    const offered = {
      ...proposal(),
      slides: slides.map((slide, index) => ({
        ...slide,
        interaction: {
          prompt: index === 0 ? "When can you water the beds?" : "What equipment can you bring?",
          choices: index === 0 ? ["Morning", "Evening"] : ["Can", "Bucket"],
        },
      })),
    };
    const base = {
      creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: presentationBriefProposalRevision(offered),
      reviewed: true,
    };
    for (const interactionIndices of [[1], [0, 0], [3]]) {
      const selection = { ...base, slideIndices: [0], interactionIndices };
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({
          ...selection,
          creationRequestId: randomUUID(),
        }).success,
      ).toBe(false);
      expect(
        InsertSourcePresentationBriefSlidesSchema.safeParse({
          ...selection,
          mutationId: randomUUID(),
          afterBlockId: null,
          expectedRevision: 0,
        }).success,
      ).toBe(false);
    }
    expect(
      createSourcePresentationBriefDraft(brief, offered, [1], randomUUID).blocks.map(
        ({ kind }) => kind,
      ),
    ).toEqual(["content"]);
    const { blocks, ...metadata } = createSourcePresentationBriefDraft(
      brief,
      offered,
      [1, 0],
      randomUUID,
      [0],
    );
    expect(blocks).toMatchObject([
      { kind: "content", speakerNotes: slides[0]!.speakerNotes },
      {
        kind: "question",
        question: {
          type: "poll",
          prompt: offered.slides[0]!.interaction.prompt,
          maxSelections: 1,
          purpose: "opinion",
          basePoints: 0,
          confidence: "off",
          choices: [
            { label: "Morning", isCorrect: false },
            { label: "Evening", isCorrect: false },
          ],
        },
      },
      { kind: "content" },
    ]);
    expect(blocks[1]).not.toHaveProperty("citations");
    expect(blocks[1]).not.toHaveProperty("speakerNotes");
    expect(() =>
      PresentationContentSchema.parse(preparePresentationPublication({ ...metadata, blocks })),
    ).not.toThrow();
    expect(() =>
      createSourcePresentationBriefDraft(brief, offered, [1], randomUUID, [0]),
    ).toThrow();
    expect(() =>
      createSourcePresentationBriefDraft(brief, proposal(), [0], randomUUID, [0]),
    ).toThrow();
  });
});
