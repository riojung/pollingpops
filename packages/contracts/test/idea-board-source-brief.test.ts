import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateSourceIdeaBoardBriefDraftSchema,
  RoundBriefGenerationRequestSchema,
  RoundBriefJobSchema,
  SourceIdeaBoardBriefModelOutputSchema,
  SourceIdeaBoardBriefProposalSchema,
  ideaBoardBriefProposalRevision,
  isSourceIdeaBoardBriefTurn,
  isSourcePresentationBriefTurn,
  isSourceSurveyBriefTurn,
  roundBriefCatalogRefs,
  roundBriefGenerationMatchesInput,
  sourceIdeaBoardBriefSourceDigest,
  sourceIdeaBoardBriefSources,
  type RoundBrief,
  type RoundBriefInputs,
} from "../src/index";

const brief: RoundBrief = {
  language: "en-CA",
  title: "Plan a neighborhood garden",
  audience: "Neighborhood volunteers",
  objective: "Identify priorities for a shared garden.",
  style: "Facilitated discussion",
  durationMinutes: 12,
  assumptions: ["Volunteers have read the site notes."],
};
const excerpt = {
  id: "page-1",
  locator: "Page 1",
  text: "The proposed garden needs a water source and accessible paths.",
};
const quote = "a water source and accessible paths";
const prompt = {
  kind: "prompt" as const,
  text: "What should we prioritize when designing the garden?",
  citations: [{ sourceId: excerpt.id, quote }],
};
const agenda = {
  kind: "agenda" as const,
  text: "Brainstorm how to support access and watering, then compare priorities.",
  citations: [{ sourceId: excerpt.id, quote }],
};
const turn = {
  boardBrief: brief,
  prompt: brief.objective,
  language: brief.language,
  excerpts: [excerpt],
};
const proposal = () =>
  SourceIdeaBoardBriefProposalSchema.parse({
    sourceDigest: sourceIdeaBoardBriefSourceDigest([excerpt]),
    model: "qwen3:8b",
    provider: "ollama",
    suggestions: [prompt, agenda].map((suggestion) => ({
      ...suggestion,
      citations: suggestion.citations.map((citation) => ({
        ...citation,
        locator: excerpt.locator,
      })),
    })),
  });

describe("source-backed Idea Board brief", () => {
  it("requires a single approved artifact brief and a reviewed source", () => {
    expect(RoundBriefGenerationRequestSchema.parse(turn)).toEqual(turn);
    expect(isSourceIdeaBoardBriefTurn(turn)).toBe(true);
    for (const candidate of [
      { ...turn, excerpts: [] },
      { ...turn, prompt: "Different objective" },
      { ...turn, history: { brief, prompt: turn.prompt } },
      { ...turn, questionBrief: brief },
      { ...turn, surveyBrief: brief },
      { ...turn, presentationBrief: brief },
      { ...turn, presentationInteractions: true as const },
      { ...turn, excerpts: [{ ...excerpt, id: "catalog:round:title" }] },
      { ...turn, excerpts: [{ ...excerpt, locator: " Page 1 " }] },
    ]) {
      expect(isSourceIdeaBoardBriefTurn(candidate)).toBe(false);
    }
    expect(isSourceSurveyBriefTurn({ ...turn, surveyBrief: brief })).toBe(false);
    expect(isSourcePresentationBriefTurn({ ...turn, presentationBrief: brief })).toBe(false);
    expect(
      RoundBriefGenerationRequestSchema.safeParse({ ...turn, ideas: ["Private idea"] }).success,
    ).toBe(false);
  });

  it.each([
    ["DEL", "Garden\u007f planning"],
    ["an interior control character", "Garden\u0007 planning"],
    ["an NFC expansion past the Board title limit", `${"q".repeat(159)}\u0344`],
  ])("rejects a Board brief title containing %s before generation", (_label, title) => {
    const editedBrief = { ...brief, title };
    const { prompt, language, excerpts } = turn;
    const reviewedSources = { prompt, language, excerpts };
    expect(isSourceIdeaBoardBriefTurn({ ...reviewedSources, boardBrief: editedBrief })).toBe(false);
    expect(isSourceSurveyBriefTurn({ ...reviewedSources, surveyBrief: editedBrief })).toBe(true);
    expect(
      isSourcePresentationBriefTurn({ ...reviewedSources, presentationBrief: editedBrief }),
    ).toBe(true);
  });

  it("accepts a Board brief title whose NFC form is exactly within the limit", () => {
    const editedBrief = { ...brief, title: `${"q".repeat(158)}\u0344` };
    expect(isSourceIdeaBoardBriefTurn({ ...turn, boardBrief: editedBrief })).toBe(true);
  });

  it("accepts ordered cited suggestions within Board setup limits", () => {
    const group = (text: string) => ({ ...agenda, kind: "group", text });
    const starter = (text: string) => ({ ...agenda, kind: "starter", text });
    const groups = [group("Water"), group("Paths"), group("Maintenance")];
    const starters = [
      starter("Consider a watering rota."),
      starter("Map potential access points."),
      starter("Plan a maintenance day."),
    ];
    const suggestions = [agenda, ...groups, prompt, ...starters];
    expect(SourceIdeaBoardBriefModelOutputSchema.parse({ suggestions })).toEqual({ suggestions });
    for (const invalid of [
      [],
      [prompt, prompt],
      [agenda, agenda],
      [group("One more group"), ...groups],
      [starter("One more idea"), ...starters],
      [group("x".repeat(81))],
      [starter("x".repeat(301))],
      [{ ...agenda, text: "x".repeat(401) }],
      [{ ...prompt, text: "x".repeat(2_001) }],
      [{ ...prompt, text: "Unexpected\u0007control" }],
      [{ ...prompt, text: "Unpaired surrogate \uD800" }],
      [{ ...prompt, kind: "vote" }],
      [{ ...prompt, citations: [] }],
      [{ ...prompt, id: randomUUID() }],
      [{ ...prompt, citations: [{ ...prompt.citations[0], locator: excerpt.locator }] }],
    ]) {
      expect(
        SourceIdeaBoardBriefModelOutputSchema.safeParse({ suggestions: invalid }).success,
      ).toBe(false);
    }
  });

  it("binds the ready proposal and revision to the approved brief and exact sources", () => {
    const boardProposal = proposal();
    const result = { brief, summary: [], boardProposal };
    const job = RoundBriefJobSchema.parse({
      id: randomUUID(),
      status: "ready",
      expiresAt: "2026-12-10T21:00:00.000Z",
      result: { ...result, boardProposalRevision: ideaBoardBriefProposalRevision(boardProposal) },
    });
    expect(job.result?.boardProposalRevision).toBe(ideaBoardBriefProposalRevision(boardProposal));
    expect(roundBriefGenerationMatchesInput(result, turn)).toBe(true);
    expect(roundBriefGenerationMatchesInput(result, { ...turn, boardBrief: undefined })).toBe(
      false,
    );
    expect(roundBriefGenerationMatchesInput(result, { ...turn, surveyBrief: brief })).toBe(false);
    expect(roundBriefGenerationMatchesInput(result, { ...turn, presentationBrief: brief })).toBe(
      false,
    );
    expect(roundBriefGenerationMatchesInput(result, { ...turn, questionBrief: brief })).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(
        { ...result, brief: { ...brief, title: "Rewritten" } },
        turn,
      ),
    ).toBe(false);

    const changed = structuredClone(boardProposal);
    changed.suggestions[0]!.citations[0]!.quote = "A water source and accessible paths";
    expect(roundBriefGenerationMatchesInput({ ...result, boardProposal: changed }, turn)).toBe(
      false,
    );
    expect(ideaBoardBriefProposalRevision(changed)).not.toEqual(
      ideaBoardBriefProposalRevision(boardProposal),
    );
    changed.suggestions[0]!.citations[0]!.quote = quote;
    changed.suggestions[0]!.citations[0]!.locator = "Page 2";
    expect(roundBriefGenerationMatchesInput({ ...result, boardProposal: changed }, turn)).toBe(
      false,
    );
    expect(
      ideaBoardBriefProposalRevision({
        ...boardProposal,
        suggestions: [...boardProposal.suggestions].reverse(),
      }),
    ).not.toBe(ideaBoardBriefProposalRevision(boardProposal));
  });

  it("binds catalog-only suggestions to the reviewed metadata and its revision", () => {
    const catalog: RoundBriefInputs = {
      round: {
        ref: { id: randomUUID(), revision: 2, digest: "a".repeat(64) },
        title: "Garden workshop",
        description: excerpt.text,
      },
    };
    const catalogTurn = { ...turn, excerpts: [], catalog: roundBriefCatalogRefs(catalog) };
    expect(isSourceIdeaBoardBriefTurn(catalogTurn)).toBe(true);
    const source = sourceIdeaBoardBriefSources([], catalog)[1]!;
    expect(source).toEqual({
      id: "catalog:round:description",
      locator: "Library Round description",
      text: excerpt.text,
    });
    const boardProposal = proposal();
    boardProposal.sourceDigest = sourceIdeaBoardBriefSourceDigest([], catalog);
    boardProposal.suggestions.forEach((suggestion) => {
      suggestion.citations = [{ sourceId: source.id, locator: source.locator, quote }];
    });
    const result = { brief, summary: [], boardProposal };
    expect(roundBriefGenerationMatchesInput(result, catalogTurn, catalog)).toBe(true);
    expect(roundBriefGenerationMatchesInput(result, catalogTurn)).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(result, catalogTurn, {
        round: { ...catalog.round!, ref: { ...catalog.round!.ref, revision: 3 } },
      }),
    ).toBe(false);
  });

  it("accepts only ordered selection indices and the apply binding", () => {
    const input = {
      idempotencyKey: randomUUID(),
      setupContext: { userId: randomUUID(), workspaceId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: ideaBoardBriefProposalRevision(proposal()),
      selection: [0, 2, 7],
    };
    expect(CreateSourceIdeaBoardBriefDraftSchema.parse(input)).toEqual(input);
    for (const invalid of [
      { ...input, selection: [] },
      { ...input, selection: [0, 0] },
      { ...input, selection: [2, 1] },
      { ...input, selection: [0.5] },
      { ...input, selection: [8] },
      { ...input, selection: [-1] },
      { ...input, selection: ["0"] },
      { ...input, title: "Unreviewed title" },
      { ...input, notes: { starterIdeas: ["Unreviewed idea"] } },
    ]) {
      expect(CreateSourceIdeaBoardBriefDraftSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("accepts only a pinned private template settings reference", () => {
    const input = {
      idempotencyKey: randomUUID(),
      setupContext: { userId: randomUUID(), workspaceId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: ideaBoardBriefProposalRevision(proposal()),
      selection: [0],
    };
    expect(CreateSourceIdeaBoardBriefDraftSchema.parse(input)).toEqual(input);
    const ref = { id: randomUUID(), digest: "b".repeat(64) };
    expect(
      CreateSourceIdeaBoardBriefDraftSchema.parse({
        ...input,
        templateSettings: { ...ref, id: ref.id.toUpperCase() },
      }),
    ).toEqual({ ...input, templateSettings: ref });
    for (const templateSettings of [
      { ...ref, id: "not-a-template-id" },
      { ...ref, digest: "b".repeat(63) },
      { ...ref, digest: "B".repeat(64) },
      { ...ref, voteBudget: 10 },
      { id: ref.id },
      null,
    ]) {
      expect(
        CreateSourceIdeaBoardBriefDraftSchema.safeParse({ ...input, templateSettings }).success,
      ).toBe(false);
    }
  });
});
