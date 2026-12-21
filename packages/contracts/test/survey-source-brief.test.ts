import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  RoundBriefGenerationSchema,
  isSourcePresentationBriefTurn,
  isSourceSurveyBriefTurn,
  roundBriefCatalogRefs,
  roundBriefGenerationMatchesInput,
  sourceSurveyBriefSourceDigest,
  sourceSurveyBriefSources,
  SourceSurveyBriefModelOutputSchema,
  surveyBriefProposalRevision,
  type RoundBrief,
  type RoundBriefInputs,
} from "../src/index";
import {
  CreateSourceSurveyBriefDraftSchema,
  SurveyContentSchema,
  createSourceSurveyBriefDraft,
  validateSurveyResponses,
} from "../src/surveys";

const brief: RoundBrief = {
  language: "en-CA",
  title: "Feedback on the onboarding guide",
  audience: "New hires",
  objective: "Learn which onboarding resource would be most useful.",
  style: "Neutral",
  durationMinutes: 5,
  assumptions: ["People have read the onboarding guide."],
};
const excerpts = [
  {
    id: "page-1",
    locator: "Page 1",
    text: "New hires can use a printed checklist or a short walkthrough.",
  },
];
const citation = { sourceId: excerpts[0]!.id, quote: "a printed checklist or a short walkthrough" };
const poll = {
  question: {
    type: "poll" as const,
    prompt: "Which of these resources would you use first?",
    choices: ["Printed checklist", "Short walkthrough", "Neither or unsure"],
  },
  required: false,
  citations: [citation],
};
const rating = {
  question: {
    type: "rating" as const,
    prompt: "How useful would an onboarding walkthrough be?",
    minLabel: "Not useful",
    maxLabel: "Very useful",
  },
  required: false,
  citations: [citation],
};
const turn = { surveyBrief: brief, prompt: brief.objective, language: brief.language, excerpts };

function proposalResult() {
  return RoundBriefGenerationSchema.parse({
    brief,
    summary: [],
    surveyProposal: {
      sourceDigest: sourceSurveyBriefSourceDigest(excerpts),
      model: "qwen3:8b",
      provider: "ollama",
      questions: [poll, rating].map((item) => ({
        ...item,
        citations: item.citations.map((cite) => ({ ...cite, locator: excerpts[0]!.locator })),
      })),
    },
  });
}

describe("source-backed Survey brief", () => {
  it("accepts an explicit Survey turn with reviewed sources only", () => {
    expect(isSourceSurveyBriefTurn(turn)).toBe(true);
    expect(isSourceSurveyBriefTurn({ ...turn, excerpts: [] })).toBe(false);
    expect(isSourceSurveyBriefTurn({ ...turn, prompt: "Different objective" })).toBe(false);
    expect(isSourceSurveyBriefTurn({ ...turn, presentationBrief: brief })).toBe(false);
    expect(isSourcePresentationBriefTurn({ ...turn, presentationBrief: brief })).toBe(false);
    expect(
      isSourceSurveyBriefTurn({
        ...turn,
        excerpts: [{ ...excerpts[0]!, id: "catalog:round:title" }],
      }),
    ).toBe(false);
  });

  it("accepts only bounded unscored poll and rating proposals with citations", () => {
    expect(
      SourceSurveyBriefModelOutputSchema.safeParse({ questions: [poll, rating] }).success,
    ).toBe(true);
    for (const item of [
      { ...poll, citations: [] },
      { ...poll, question: { ...poll.question, basePoints: 10 } },
      { ...poll, question: { ...poll.question, choices: ["One", "ＯＮＥ"] } },
      { ...rating, question: { ...rating.question, minLabel: " VERY USEFUL " } },
      { ...rating, question: { ...rating.question, max: 10 } },
      { ...rating, question: { ...rating.question, type: "open_text" } },
      { ...rating, citations: [{ ...citation, quote: "\u0000" }] },
    ])
      expect(SourceSurveyBriefModelOutputSchema.safeParse({ questions: [item] }).success).toBe(
        false,
      );
  });

  it("binds proposal results to the approved brief, source text and source locator", () => {
    const result = proposalResult();
    expect(roundBriefGenerationMatchesInput(result, turn)).toBe(true);
    expect(roundBriefGenerationMatchesInput(result, { ...turn, surveyBrief: undefined })).toBe(
      false,
    );
    expect(
      roundBriefGenerationMatchesInput(result, {
        ...turn,
        surveyBrief: { ...brief, title: "A different brief" },
      }),
    ).toBe(false);
    const proposal = result.surveyProposal!;
    const changed = structuredClone(proposal);
    changed.questions[0]!.citations[0]!.quote = "Never appeared in the source.";
    expect(roundBriefGenerationMatchesInput({ ...result, surveyProposal: changed }, turn)).toBe(
      false,
    );
    expect(surveyBriefProposalRevision(changed)).not.toEqual(surveyBriefProposalRevision(proposal));
    changed.questions[0]!.citations[0]!.quote = citation.quote;
    changed.questions[0]!.citations[0]!.locator = "Page 87";
    expect(roundBriefGenerationMatchesInput({ ...result, surveyProposal: changed }, turn)).toBe(
      false,
    );
  });

  it("binds catalog-only citations to the approved metadata and revision", () => {
    const catalog: RoundBriefInputs = {
      round: {
        ref: { id: randomUUID(), revision: 2, digest: "a".repeat(64) },
        title: "Orientation",
        description: excerpts[0]!.text,
      },
    };
    const catalogTurn = { ...turn, excerpts: [], catalog: roundBriefCatalogRefs(catalog) };
    expect(isSourceSurveyBriefTurn(catalogTurn)).toBe(true);
    const source = sourceSurveyBriefSources([], catalog)[1]!;
    expect(source).toEqual({
      id: "catalog:round:description",
      locator: "Library Round description",
      text: catalog.round!.description,
    });
    const result = proposalResult();
    result.surveyProposal!.sourceDigest = sourceSurveyBriefSourceDigest([], catalog);
    for (const item of result.surveyProposal!.questions)
      item.citations = [{ sourceId: source.id, locator: source.locator, quote: citation.quote }];
    expect(roundBriefGenerationMatchesInput(result, catalogTurn, catalog)).toBe(true);

    const updated = structuredClone(catalog);
    updated.round!.ref.revision += 1;
    expect(roundBriefGenerationMatchesInput(result, catalogTurn, updated)).toBe(false);
  });

  it("creates editable content only from each explicitly approved question", () => {
    const proposal = proposalResult().surveyProposal!;
    const input = {
      creationRequestId: randomUUID(),
      creationContext: { workspaceId: randomUUID(), actorId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: surveyBriefProposalRevision(proposal),
      selection: [{ index: 1, required: true }],
      reviewed: true,
    };
    const approved = CreateSourceSurveyBriefDraftSchema.parse(input);
    const draft = createSourceSurveyBriefDraft(brief, proposal, approved.selection, randomUUID);
    expect(SurveyContentSchema.parse(draft).items).toMatchObject([
      {
        required: true,
        question: { ...rating.question, min: 1, max: 5, basePoints: 0, purpose: "opinion" },
      },
    ]);
    expect(JSON.stringify(draft)).not.toContain(citation.quote);
    expect(validateSurveyResponses(draft, {}, true)).toEqual([
      "Question 1: a response is required",
    ]);
    expect(
      CreateSourceSurveyBriefDraftSchema.safeParse({
        ...input,
        selection: input.selection.concat(input.selection),
      }).success,
    ).toBe(false);
    expect(CreateSourceSurveyBriefDraftSchema.safeParse({ ...input, items: [poll] }).success).toBe(
      false,
    );
    expect(() =>
      createSourceSurveyBriefDraft(brief, proposal, [{ index: 2, required: true }], randomUUID),
    ).toThrow();
  });

  it("binds template review to a strict reference and rejects manual breaks with the pin", () => {
    const input = {
      creationRequestId: randomUUID(),
      creationContext: { workspaceId: randomUUID(), actorId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: surveyBriefProposalRevision(proposalResult().surveyProposal!),
      selection: [
        { index: 0, required: true },
        { index: 1, required: false },
      ],
      reviewed: true,
    };
    const templateStructure = { id: randomUUID(), digest: "a".repeat(64) };
    const schema = CreateSourceSurveyBriefDraftSchema;
    expect(schema.parse({ ...input, templateStructure }).templateStructure).toEqual(
      templateStructure,
    );
    expect(schema.safeParse({ ...input, pageBreaks: [1] }).success).toBe(true);
    expect(schema.safeParse({ ...input, pageBreaks: [1], templateStructure }).success).toBe(false);
    expect(
      schema.safeParse({
        ...input,
        templateStructure: { ...templateStructure, slots: [{ required: false, page: 0 }] },
      }).success,
    ).toBe(false);
  });
});
