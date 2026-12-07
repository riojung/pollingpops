import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateSourcePresentationBriefDraftSchema,
  SourcePresentationBriefModelOutputSchema,
  SourcePresentationBriefProposalSchema,
  createSourcePresentationBriefDraft,
  isSourcePresentationBriefTurn,
  presentationBriefProposalRevision,
  roundBriefGenerationMatchesInput,
  sourcePresentationBriefExcerptsDigest,
  type RoundBrief,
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
      sourceDisclosure: { provider: "ollama", model: "qwen3:8b" },
      scene: {
        nodes: [
          { type: "text", role: "title", text: "Equipment", lang: "en" },
          { type: "text", role: "body", text: excerpts[1]!.text, lang: "en" },
        ],
      },
    });
    expect(JSON.stringify(draft)).not.toContain(excerpts[0]!.text);
  });
});
