import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateRoundBriefJobSchema,
  CreateSourcePresentationBriefDraftSchema,
  InsertSourcePresentationBriefSlidesSchema,
  PresentationContentSchema,
  RoundBriefGenerationRequestSchema,
  SourcePresentationBriefChartModelOutputSchema,
  SourcePresentationBriefChartSlidesOnlyModelOutputSchema,
  SourcePresentationBriefModelOutputSchema,
  SourcePresentationBriefProposalSchema,
  createSourcePresentationBriefDraft,
  createSourcePresentationBriefSlideScene,
  isSourcePresentationBriefCatalogSafe,
  isSourcePresentationBriefTurn,
  parseSourcePresentationChart,
  presentationBriefProposalRevision,
  preparePresentationPublication,
  roundBriefCatalogRefs,
  roundBriefGenerationMatchesInput,
  sourcePresentationBriefExcerptsDigest,
  sourcePresentationBriefSourceDigest,
  sourcePresentationBriefSources,
  type PrivatePresentationTemplatePolls,
  type PrivatePresentationTemplateStructureSlot,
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
const templateFrames = {
  title: { x: 8, y: 10, width: 35, height: 55 },
  body: { x: 50, y: 15, width: 40, height: 75 },
};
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

const comparisonText = "Type | Visits (thousands)\nNorth | -2.5\nSouth | 0\nEast | 12.50";
const comparison = { id: "comparison", locator: "Third paragraph", text: comparisonText };
const comparisonCitation = {
  sourceId: comparison.id,
  locator: comparison.locator,
  quote: comparison.text,
};
const chartInput = {
  ...input,
  excerpts: [...excerpts, comparison],
  presentationChartSourceIds: [comparison.id],
};
const withChart = () => ({
  ...proposal(),
  sourceDigest: sourcePresentationBriefExcerptsDigest(chartInput.excerpts),
  slides: [{ ...slides[0]!, chart: comparisonCitation }, slides[1]!],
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

  it("binds a longer proposal to explicit Presentation length approval", () => {
    const turn = { ...input, prompt: brief.objective };
    const longTurn = { ...turn, presentationLength: "extended" as const };
    expect(RoundBriefGenerationRequestSchema.safeParse(longTurn).success).toBe(true);
    for (const invalid of [
      { ...longTurn, presentationBrief: undefined },
      { ...longTurn, presentationBrief: undefined, surveyBrief: brief },
      { ...longTurn, presentationBrief: undefined, boardBrief: brief },
      { ...longTurn, presentationLength: "standard" },
    ]) {
      expect(RoundBriefGenerationRequestSchema.safeParse(invalid).success).toBe(false);
      expect(
        CreateRoundBriefJobSchema.safeParse({ ...invalid, requestId: randomUUID() }).success,
      ).toBe(false);
    }

    const longer = SourcePresentationBriefProposalSchema.parse({
      ...proposal(),
      slides: Array.from({ length: 6 }, (_, index) => ({
        ...slides[index % slides.length]!,
        title: `Topic ${index + 1}`,
      })),
    });
    const output = { brief, summary: [], presentationProposal: longer };
    expect(roundBriefGenerationMatchesInput(output, longTurn)).toBe(true);
    expect(roundBriefGenerationMatchesInput(output, turn)).toBe(false);
    expect(
      roundBriefGenerationMatchesInput({ ...output, presentationProposal: proposal() }, longTurn),
    ).toBe(false);
    expect(
      SourcePresentationBriefProposalSchema.safeParse({
        ...longer,
        slides: [...longer.slides, longer.slides[0]],
      }).success,
    ).toBe(false);

    const review = {
      creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: presentationBriefProposalRevision(longer),
      reviewed: true,
      slideIndices: [5, 0],
    };
    expect(
      CreateSourcePresentationBriefDraftSchema.safeParse({
        ...review,
        creationRequestId: randomUUID(),
      }).success,
    ).toBe(true);
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: randomUUID(),
        expectedRevision: 0,
        afterBlockId: null,
      }).success,
    ).toBe(true);
    const draft = createSourcePresentationBriefDraft(
      brief,
      longer,
      review.slideIndices,
      randomUUID,
    );
    expect(
      draft.blocks.map((block) => block.kind === "content" && block.scene?.nodes[0]),
    ).toMatchObject([{ text: "Topic 1" }, { text: "Topic 6" }]);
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
    for (const slideIndices of [[], [0, 0], [-1], [6], [0.5]]) {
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

  it("applies original proposal positions before heuristic layouts and preserves approved content", () => {
    const interaction = { prompt: "Which tool first?", choices: ["Can", "Hose"] };
    const body = "- Set out cans\n- Check water levels";
    const offered = {
      ...proposal(),
      slides: [slides[0]!, { ...slides[1]!, body, interaction }, slides[0]!],
    };
    const structure = {
      slots: [
        { title: { x: 5, y: 5, width: 90, height: 25 }, body: templateFrames.body },
        templateFrames,
        null,
      ],
    };
    const original = structuredClone(structure);
    const selected = createSourcePresentationBriefDraft(
      brief,
      offered,
      [1, 2],
      randomUUID,
      [1],
      undefined,
      undefined,
      structure,
    );
    const [content, poll, fallback] = selected.blocks;
    expect(content).toMatchObject({
      kind: "content",
      speakerNotes: offered.slides[1]!.speakerNotes,
      citations: [{ locator: excerpts[1]!.locator, excerpt: excerpts[1]!.text }],
      sourceDisclosure: { provider: offered.provider, model: offered.model },
      scene: {
        nodes: [
          {
            type: "text",
            role: "title",
            text: offered.slides[1]!.title,
            frame: templateFrames.title,
          },
          { type: "text", role: "body", text: body, frame: templateFrames.body },
        ],
      },
    });
    expect(poll).toMatchObject({ kind: "question", question: { prompt: interaction.prompt } });
    expect(fallback).toMatchObject({
      kind: "content",
      scene: { nodes: [{ frame: { x: 9, y: 30, width: 38, height: 50 } }, { type: "text" }] },
    });
    if (content?.kind !== "content" || !content.scene) throw new Error("Missing native content");
    const options = { index: 1, slideCount: 3, theme: "ocean", language: brief.language } as const;
    const ids = content.scene.readingOrder.values();
    expect(
      createSourcePresentationBriefSlideScene(
        offered.slides[1]!,
        {
          ...options,
          structureSlot: templateFrames,
        },
        () => ids.next().value!,
      ),
    ).toEqual({ scene: content.scene, layout: "text" });
    expect(
      createSourcePresentationBriefSlideScene(offered.slides[1]!, options, randomUUID).layout,
    ).toBe("columns");
    expect(structure).toEqual(original);
  });

  it.each([undefined, "reviewed-brief"] as const)(
    "keeps canonical slide and poll order when applying sparse sections for basis %s",
    (basis) => {
      const interaction = { prompt: "Which tool first?", choices: ["Can", "Hose"] };
      const authoredSlides = [slides[0]!, slides[1]!, { ...slides[0]!, title: "Plan the rota" }];
      const offered = SourcePresentationBriefProposalSchema.parse({
        ...proposal(),
        basis,
        slides: authoredSlides.map((slide) => ({
          ...slide,
          citations: basis ? [] : slide.citations,
          interaction,
        })),
      });
      const makeIds = () => {
        let index = 0;
        return () => `00000000-0000-4000-8000-${(++index).toString().padStart(12, "0")}`;
      };
      const legacy = createSourcePresentationBriefDraft(
        brief,
        offered,
        [2, 1, 0],
        makeIds(),
        [0, 1],
      );
      const grouped = createSourcePresentationBriefDraft(
        brief,
        offered,
        [2, 1, 0],
        makeIds(),
        [0, 1],
        undefined,
        undefined,
        undefined,
        { slots: [0, null, 0] },
      );
      const { sections, ...rest } = grouped;
      expect(rest).toEqual(legacy);
      expect(grouped.blocks.map(({ kind }) => kind)).toEqual([
        "content",
        "question",
        "content",
        "question",
        "content",
      ]);
      expect(sections).toEqual([
        {
          id: expect.any(String),
          title: "Watering",
          blockIds: [grouped.blocks[0]!.id, grouped.blocks[1]!.id, grouped.blocks[4]!.id],
        },
      ]);
      expect(sections![0]!.id).not.toBe(legacy.blocks[0]!.id);
      expect(
        PresentationContentSchema.parse(preparePresentationPublication(grouped)).sections,
      ).toEqual(sections);
      const ungrouped = createSourcePresentationBriefDraft(
        brief,
        offered,
        [1],
        makeIds(),
        [1],
        undefined,
        undefined,
        undefined,
        { slots: [0, null, 0] },
      );
      expect(ungrouped).not.toHaveProperty("sections");
    },
  );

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

  it("uses only the approved poll timer at a matching original slide position", () => {
    const offered = {
      ...proposal(),
      slides: [slides[0]!, slides[1]!, { ...slides[0]!, title: "Next steps" }].map((slide) => ({
        ...slide,
        interaction: { prompt: `${slide.title}?`, choices: ["First", "Second"] },
      })),
    };
    const identifiers = Array.from({ length: 30 }, () => randomUUID());
    const build = (polls?: PrivatePresentationTemplatePolls) => {
      let cursor = 0;
      return createSourcePresentationBriefDraft(
        brief,
        offered,
        [2, 1, 0],
        () => identifiers[cursor++]!,
        [2, 1],
        undefined,
        undefined,
        { slots: [null, templateFrames] },
        { slots: [0, 1, 1] },
        polls,
      );
    };
    const original = build();
    expect(original.blocks[2]).toMatchObject({
      kind: "question",
      question: { timeLimitSeconds: 20 },
    });
    const reused = build({
      slots: [
        { choiceCount: 2, timeLimitSeconds: 10 },
        { choiceCount: 3, timeLimitSeconds: 90 },
        { choiceCount: 2, timeLimitSeconds: 45 },
      ],
    });
    expect(reused).toEqual({
      ...original,
      blocks: original.blocks.map((block, index) =>
        block.kind === "question" && index === 4
          ? { ...block, question: { ...block.question, timeLimitSeconds: 45 } }
          : block,
      ),
    });
  });
});

describe("source-backed Presentation comparison chart", () => {
  it("projects the exact two-column excerpt with source labels and values in order", () => {
    expect(parseSourcePresentationChart(comparisonText)).toEqual({
      categoryHeader: "Type",
      measure: "Visits (thousands)",
      rows: [
        { label: "North", value: -2.5 },
        { label: "South", value: 0 },
        { label: "East", value: 12.5 },
      ],
    });
    expect(parseSourcePresentationChart("地区 | 票数\r\n北 | 10\r\n南 | 20")).toEqual({
      categoryHeader: "地区",
      measure: "票数",
      rows: [
        { label: "北", value: 10 },
        { label: "南", value: 20 },
      ],
    });
    for (const text of [
      "",
      "Type | Value\nA | 1",
      "North | 10\nSouth | 20\nWest | 30",
      "Type | Value\nA | 1\nB | 2\nC | 3\nD | 4\nE | 5",
      "Type | Value\nA | 1\n a | 2",
      "Type | Value\nA | 1\nＡ | 2",
      "Type | Value\nA | 1\nB | 2 | 3",
      "Type | Value\nA | 1\nB | 2\nSource note",
      "Type | Value\nA | 1\nB | 2\n",
      "Type | Value\nA | 1,000\nB | 2",
      "Type | Value\nA | 10%\nB | 2",
      "Type | Value\nA | 1e2\nB | 2",
      "Type | Value\nA | 1/2\nB | 2",
      "Type | Value\nA | 1000000000001\nB | 2",
      "Type | Value\nA | 999999999999.999999\nB | 2",
      "Type | Value\nA | 1\nB\u0000 | 2",
      `Type | Value\n${"A".repeat(241)} | 1\nB | 2`,
    ]) {
      expect(parseSourcePresentationChart(text), text).toBeNull();
    }
  });

  it("accepts chart opt-in only for a sourced Presentation and model source references only", () => {
    const turn = { ...chartInput, prompt: brief.objective };
    expect(RoundBriefGenerationRequestSchema.safeParse(turn).success).toBe(true);
    expect(CreateRoundBriefJobSchema.safeParse({ ...turn, requestId: randomUUID() }).success).toBe(
      true,
    );
    for (const invalid of [
      { ...turn, presentationBrief: undefined },
      { ...turn, presentationBrief: undefined, surveyBrief: brief },
      { ...turn, presentationBrief: undefined, boardBrief: brief },
      { ...turn, briefOnly: true, excerpts: [] },
      { ...turn, excerpts },
      { ...turn, excerpts: [], catalog: roundBriefCatalogRefs(catalog) },
      { ...turn, presentationChartSourceIds: [] },
      { ...turn, presentationChartSourceIds: [comparison.id, comparison.id] },
      { ...turn, presentationChartSourceIds: [comparison.id, excerpts[0]!.id] },
      { ...turn, presentationChartSourceIds: [comparison.id, "unselected"] },
      { ...turn, presentationChartSourceIds: ["catalog:starter:duration"] },
    ]) {
      expect(RoundBriefGenerationRequestSchema.safeParse(invalid).success).toBe(false);
      expect(
        CreateRoundBriefJobSchema.safeParse({ ...invalid, requestId: randomUUID() }).success,
      ).toBe(false);
    }
    const { citations, ...slide } = slides[0]!;
    const standardSlide = {
      ...slide,
      citations: citations.map(({ sourceId, quote }) => ({ sourceId, quote })),
    };
    const modelSlide = { ...standardSlide, chartSourceId: comparison.id };
    const poll = { prompt: "Which first?", choices: ["North", "South"] };
    expect(
      SourcePresentationBriefChartModelOutputSchema.safeParse({
        slides: [{ ...modelSlide, interaction: poll }],
      }).success,
    ).toBe(true);
    expect(
      SourcePresentationBriefChartSlidesOnlyModelOutputSchema.safeParse({
        slides: [{ ...modelSlide, interaction: poll }],
      }).success,
    ).toBe(false);
    for (const output of [
      { slides: [modelSlide] },
      { slides: [modelSlide, { ...standardSlide, chartSourceId: null }] },
      { slides: [{ ...standardSlide, chartSourceId: null }] },
    ]) {
      expect(
        SourcePresentationBriefChartSlidesOnlyModelOutputSchema.safeParse(output).success,
      ).toBe(true);
      expect(SourcePresentationBriefChartModelOutputSchema.safeParse(output).success).toBe(true);
    }
    expect(
      SourcePresentationBriefModelOutputSchema.safeParse({ slides: [standardSlide] }).success,
    ).toBe(true);
    expect(
      SourcePresentationBriefModelOutputSchema.safeParse({ slides: [modelSlide] }).success,
    ).toBe(false);
    for (const invalid of [
      [modelSlide, modelSlide],
      [standardSlide],
      [{ ...standardSlide, chartSourceId: undefined }],
      [{ ...modelSlide, chart: comparisonCitation }],
      [{ ...modelSlide, chartSourceId: "catalog:starter:duration" }],
      [{ ...modelSlide, chartSourceId: { sourceId: comparison.id, rows: [1, 2] } }],
    ]) {
      expect(
        SourcePresentationBriefChartModelOutputSchema.safeParse({ slides: invalid }).success,
      ).toBe(false);
      expect(
        SourcePresentationBriefChartSlidesOnlyModelOutputSchema.safeParse({ slides: invalid })
          .success,
      ).toBe(false);
    }
  });

  it("binds the only chart to an exact whole approved excerpt and the proposal revision", () => {
    const offered = withChart();
    const output = { brief, summary: [], presentationProposal: offered };
    expect(SourcePresentationBriefProposalSchema.safeParse(offered).success).toBe(true);
    expect(roundBriefGenerationMatchesInput(output, chartInput)).toBe(true);
    expect(
      roundBriefGenerationMatchesInput(output, {
        ...chartInput,
        presentationChartSourceIds: undefined,
      }),
    ).toBe(false);
    for (const changed of [
      { sourceId: "not-approved" },
      { sourceId: "catalog:starter:duration" },
      { locator: "Another paragraph" },
      { quote: comparisonText.replace("12.50", "12.5") },
      { quote: comparisonText.slice(0, comparisonText.lastIndexOf("\n")) },
    ]) {
      const tampered = {
        ...offered,
        slides: [
          { ...offered.slides[0]!, chart: { ...comparisonCitation, ...changed } },
          slides[1]!,
        ],
      };
      expect(
        roundBriefGenerationMatchesInput({ ...output, presentationProposal: tampered }, chartInput),
      ).toBe(false);
    }
    const duplicate = {
      ...offered,
      slides: [offered.slides[0]!, { ...slides[1]!, chart: comparisonCitation }],
    };
    expect(SourcePresentationBriefProposalSchema.safeParse(duplicate).success).toBe(false);
    expect(
      roundBriefGenerationMatchesInput({ ...output, presentationProposal: duplicate }, chartInput),
    ).toBe(false);
    expect(
      SourcePresentationBriefProposalSchema.safeParse({
        ...offered,
        basis: "reviewed-brief",
        slides: [{ ...offered.slides[0]!, citations: [] }],
      }).success,
    ).toBe(false);
    expect(presentationBriefProposalRevision(offered)).not.toBe(
      presentationBriefProposalRevision({ ...offered, slides }),
    );
    const original = {
      sourceDigest: sourcePresentationBriefExcerptsDigest(excerpts),
      provider: "ollama",
      model: "qwen3:8b",
      slides: slides.map(({ citations, ...slide }) => ({
        ...slide,
        citations: citations.map(({ sourceId, quote, locator }) => ({ sourceId, quote, locator })),
      })),
    };
    expect(presentationBriefProposalRevision(original)).toBe(
      createHash("sha256").update(JSON.stringify(original)).digest("hex"),
    );
  });

  it("allows ordinary citations to a comparison excerpt outside the approved chart sources", () => {
    const other = {
      id: "other",
      locator: "Page four",
      text: "Group | Calls\nEast | 10\nWest | 20",
    };
    const mixed = { ...chartInput, excerpts: [...chartInput.excerpts, other] };
    const citation = { sourceId: other.id, locator: other.locator, quote: other.text };
    const slide = { ...slides[0]!, citations: [citation] };
    const presentationProposal = {
      ...proposal(),
      sourceDigest: sourcePresentationBriefExcerptsDigest(mixed.excerpts),
      slides: [slide],
    };
    expect(
      roundBriefGenerationMatchesInput({ brief, summary: [], presentationProposal }, mixed),
    ).toBe(true);
    const attemptedChart = {
      brief,
      summary: [],
      presentationProposal: { ...presentationProposal, slides: [{ ...slide, chart: citation }] },
    };
    expect(roundBriefGenerationMatchesInput(attemptedChart, mixed)).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(attemptedChart, {
        ...mixed,
        presentationChartSourceIds: [comparison.id, other.id],
      }),
    ).toBe(true);
  });

  it("saves only a separately approved chart with the reviewed scene, poll, and private citation", () => {
    const original = withChart();
    const offered = {
      ...original,
      slides: [
        {
          ...original.slides[0]!,
          interaction: { prompt: "Which first?", choices: ["North", "South"] },
        },
        slides[1]!,
      ],
    };
    const base = {
      creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: presentationBriefProposalRevision(offered),
      reviewed: true,
      slideIndices: [0],
    };
    for (const chartSlideIndex of [1, -1, 0.5]) {
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({
          ...base,
          chartSlideIndex,
          creationRequestId: randomUUID(),
        }).success,
      ).toBe(false);
      expect(
        InsertSourcePresentationBriefSlidesSchema.safeParse({
          ...base,
          chartSlideIndex,
          mutationId: randomUUID(),
          afterBlockId: null,
          expectedRevision: 0,
        }).success,
      ).toBe(false);
    }
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...base,
        chartSlideIndex: 0,
        creationRequestId: randomUUID(),
      }).chartSlideIndex,
    ).toBe(0);
    const omitted = createSourcePresentationBriefDraft(brief, offered, [0], randomUUID, [0]);
    expect(omitted.blocks.map(({ kind }) => kind)).toEqual(["content", "question"]);
    expect(JSON.stringify(omitted)).not.toContain(comparisonText);

    const included = createSourcePresentationBriefDraft(
      brief,
      offered,
      [0],
      randomUUID,
      [0],
      0,
      undefined,
      { slots: [templateFrames] },
      { slots: [0] },
    );
    const [block] = included.blocks;
    expect(included.blocks.map(({ kind }) => kind)).toEqual(["content", "question"]);
    expect(included.sections).toEqual([
      { id: expect.any(String), title: "Watering", blockIds: included.blocks.map(({ id }) => id) },
    ]);
    expect(block).toMatchObject({
      kind: "content",
      speakerNotes: slides[0]!.speakerNotes,
      citations: [
        { locator: excerpts[0]!.locator, excerpt: excerpts[0]!.text },
        { locator: comparison.locator, excerpt: comparison.text },
      ],
      scene: {
        nodes: [
          { type: "text", role: "title", text: slides[0]!.title },
          {
            type: "text",
            role: "body",
            text: slides[0]!.body,
            frame: { x: 7, y: 31, width: 31, height: 62 },
          },
          {
            type: "chart",
            chartType: "bar",
            title: "Visits (thousands)",
            summary: "Type · North: -2.5 · South: 0 · East: 12.5",
            categories: ["North", "South", "East"],
            series: [{ name: "Visits (thousands)", values: [-2.5, 0, 12.5] }],
          },
        ],
      },
    });
    if (block?.kind !== "content" || !block.scene) throw new Error("Missing native content");
    const [title, body, chart] = block.scene.nodes;
    const ids = block.scene.nodes.map(({ id }) => id).values();
    const preview = createSourcePresentationBriefSlideScene(
      offered.slides[0]!,
      {
        index: 0,
        slideCount: offered.slides.length,
        theme: "ocean",
        language: brief.language,
        visual: { chart: comparisonCitation },
        structureSlot: templateFrames,
      },
      () => ids.next().value!,
    );
    expect(preview).toEqual({ scene: block.scene, layout: "chart" });
    expect(block.scene.readingOrder).toEqual([title!.id, body!.id, chart!.id]);
    expect(() =>
      PresentationContentSchema.parse(preparePresentationPublication(included)),
    ).not.toThrow();
    expect(JSON.stringify(block.scene)).not.toContain(comparison.locator);
    expect(JSON.stringify(block.scene)).not.toContain(comparisonText);
    expect(() =>
      createSourcePresentationBriefDraft(brief, offered, [1], randomUUID, [], 1),
    ).toThrow();
    expect(() =>
      createSourcePresentationBriefDraft(brief, offered, [1], randomUUID, [], 0),
    ).toThrow();

    const alreadyCited = {
      ...original,
      slides: [{ ...original.slides[0]!, citations: [comparisonCitation] }],
    };
    expect(
      createSourcePresentationBriefDraft(brief, alreadyCited, [0], randomUUID, [], 0).blocks[0],
    ).toMatchObject({ citations: [{ locator: comparison.locator, excerpt: comparison.text }] });
  });

  it("reuses chart geometry only for the approved chart and preserves its generated data", () => {
    const offered = withChart();
    const structureSlot = {
      title: { x: 9, y: 6, width: 82, height: 21 },
      body: { x: 56, y: 36, width: 34, height: 55 },
      chart: { x: 8, y: 36, width: 44, height: 55 },
    };
    const ids = Array.from({ length: 3 }, () => randomUUID());
    const preview = (options: {
      approved: boolean;
      structureSlot?: PrivatePresentationTemplateStructureSlot;
    }) => {
      const nextId = ids.values();
      return createSourcePresentationBriefSlideScene(
        offered.slides[0]!,
        {
          index: 0,
          slideCount: offered.slides.length,
          theme: "ocean",
          language: brief.language,
          visual: options.approved ? { chart: comparisonCitation } : undefined,
          structureSlot: options.structureSlot,
        },
        () => nextId.next().value!,
      );
    };
    const standard = preview({ approved: true });
    const approved = preview({ approved: true, structureSlot });
    expect(approved).toEqual({
      layout: "chart",
      scene: {
        ...standard.scene,
        nodes: standard.scene.nodes.map((node) => ({
          ...node,
          frame: node.type === "text" ? structureSlot[node.role] : structureSlot.chart,
        })),
      },
    });
    expect(approved.scene.nodes[2]).toMatchObject({
      categories: ["North", "South", "East"],
      series: [{ name: "Visits (thousands)", values: [-2.5, 0, 12.5] }],
    });
    expect(approved.scene.readingOrder).toEqual(ids);
    expect(preview({ approved: false, structureSlot })).toEqual(preview({ approved: false }));

    const saveIds = [randomUUID(), ...ids].values();
    const saved = createSourcePresentationBriefDraft(
      brief,
      offered,
      [0],
      () => saveIds.next().value!,
      [],
      0,
      undefined,
      { slots: [structureSlot] },
    );
    expect(saved.blocks[0]).toMatchObject({ scene: approved.scene });
  });
});
