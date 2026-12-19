import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateRoundBriefJobSchema,
  PromptIdeaBoardBriefModelOutputSchema,
  PromptPresentationBriefModelOutputSchema,
  PromptPresentationBriefSlidesOnlyModelOutputSchema,
  PromptSurveyBriefModelOutputSchema,
  RoundBriefGenerationRequestSchema,
  RoundBriefGenerationSchema,
  SourcePresentationBriefProposalSchema,
  applyPrivatePresentationTemplateSceneStyle,
  applyPrivatePresentationTemplateStyle,
  createSourcePresentationBriefDraft,
  createSourcePresentationBriefSlideScene,
  ideaBoardBriefProposalRevision,
  isSourceIdeaBoardBriefTurn,
  isSourcePresentationBriefTurn,
  isSourceSurveyBriefTurn,
  presentationBriefProposalRevision,
  reviewedBriefInputDigest,
  roundBriefGenerationMatchesInput,
  sourcePresentationBriefSourceDigest,
  sourcePresentationBriefRecommendedTheme,
  surveyBriefProposalRevision,
  type RoundBrief,
} from "../src/index.js";

const brief: RoundBrief = {
  title: "Community garden",
  audience: "Volunteers",
  durationMinutes: 15,
  language: "en-CA",
  style: "Interactive",
  objective: "Plan a volunteer rota.",
  assumptions: ["Check local availability."],
};
const excerpt = { id: "section-1", locator: "First paragraph", text: "Volunteers can help." };
const citation = { sourceId: excerpt.id, quote: excerpt.text, locator: excerpt.locator };
const modelSlide = { title: "Watering", body: "Plan a time.", speakerNotes: "Ask for ideas." };
const modelQuestion = {
  question: {
    type: "poll" as const,
    prompt: "Which shifts suit you?",
    choices: ["Morning", "Evening"],
  },
  required: false,
};
const modelSuggestion = { kind: "prompt", text: "What support do volunteers need?" };
const catalog = {
  round: { id: randomUUID(), revision: 1, digest: "a".repeat(64) },
};
const resolvedCatalog = {
  round: { ref: catalog.round, title: "An existing Round", description: "" },
};
const base = { prompt: brief.objective, language: brief.language, excerpts: [] };
const proposalMetadata = { provider: "ollama", model: "qwen3:8b" };

it("saves the recommended editable compositions and applies a private template after layout", () => {
  const approvedSlides = [
    { ...modelSlide, title: "A better watering rota", citations: [] },
    {
      ...modelSlide,
      title: "Compare available shifts",
      body: "• Check the morning rota\n• Check the evening rota",
      citations: [],
    },
    {
      ...modelSlide,
      title: "Pick a test week",
      citations: [],
      interaction: { prompt: "Which week?", choices: ["This week", "Next week"] },
    },
  ];
  const proposal = SourcePresentationBriefProposalSchema.parse({
    ...proposalMetadata,
    basis: "reviewed-brief",
    sourceDigest: reviewedBriefInputDigest(brief),
    slides: approvedSlides,
  });
  const theme = sourcePresentationBriefRecommendedTheme(proposal.slides);
  expect(theme).toBe("sunset");
  const draft = createSourcePresentationBriefDraft(brief, proposal, [2, 0, 1], randomUUID);
  const template = {
    experiencePreset: { id: "midnight", version: 1 },
    sceneDesign: { theme: "midnight", palette: "ink", font: "serif", spacing: "compact" },
  } as const;
  const styled = applyPrivatePresentationTemplateStyle(draft, template);
  const layouts = ["opening", "columns", "focus"];
  const frames: unknown[] = [];
  for (const [index, block] of draft.blocks.entries()) {
    if (block.kind !== "content" || !block.scene) throw new Error("Missing native slide");
    const ids = block.scene.nodes.map(({ id }) => id).values();
    const { scene, layout } = createSourcePresentationBriefSlideScene(
      proposal.slides[index]!,
      {
        index,
        slideCount: approvedSlides.length,
        theme,
        language: brief.language,
      },
      () => ids.next().value!,
    );
    expect(layout).toBe(layouts[index]);
    expect(scene).toEqual(block.scene);
    expect({
      ...block,
      scene: applyPrivatePresentationTemplateSceneStyle(scene, template),
    }).toEqual(styled.blocks[index]);
    expect(scene.design?.theme).toBe("sunset");
    frames.push(scene.nodes[0]?.type === "text" ? scene.nodes[0].frame : null);
    if (layout === "columns") {
      expect(scene.nodes).toMatchObject([
        { role: "title", text: approvedSlides[index]!.title },
        { role: "body", text: "• Check the morning rota" },
        { role: "body", text: "• Check the evening rota" },
      ]);
    }
  }
  expect(new Set(frames.map((frame) => JSON.stringify(frame))).size).toBe(3);
});

describe.each([
  {
    name: "Presentation",
    turn: { presentationBrief: brief },
    predicate: isSourcePresentationBriefTurn,
    proposalKey: "presentationProposal",
    items: "slides",
    modelItem: modelSlide,
    modelOutput: PromptPresentationBriefModelOutputSchema,
  },
  {
    name: "Survey",
    turn: { surveyBrief: brief },
    predicate: isSourceSurveyBriefTurn,
    proposalKey: "surveyProposal",
    items: "questions",
    modelItem: modelQuestion,
    modelOutput: PromptSurveyBriefModelOutputSchema,
  },
  {
    name: "Idea Board",
    turn: { boardBrief: brief },
    predicate: isSourceIdeaBoardBriefTurn,
    proposalKey: "boardProposal",
    items: "suggestions",
    modelItem: modelSuggestion,
    modelOutput: PromptIdeaBoardBriefModelOutputSchema,
  },
])(
  "$name generation from a reviewed brief",
  ({ turn, predicate, proposalKey, items, modelItem, modelOutput }) => {
    it("requires an explicit, exclusive brief with no sources or prior turn", () => {
      const input = { ...base, ...turn, briefOnly: true as const };
      expect(RoundBriefGenerationRequestSchema.parse(input)).toEqual(input);
      expect(CreateRoundBriefJobSchema.parse({ ...input, requestId: randomUUID() })).toMatchObject(
        input,
      );
      expect(predicate(input)).toBe(true);
      expect(predicate({ ...base, ...turn })).toBe(false);
      expect(predicate({ ...base, ...turn, excerpts: [excerpt] })).toBe(true);

      for (const incompatible of [
        { excerpts: [excerpt] },
        { catalog },
        { history: { brief, prompt: brief.objective, receipt: `1234567890123.${"a".repeat(64)}` } },
        { questionBrief: brief },
        { prompt: "A different objective" },
      ]) {
        const invalid = { ...input, ...incompatible };
        expect(predicate(invalid)).toBe(false);
        expect(RoundBriefGenerationRequestSchema.safeParse(invalid).success).toBe(false);
        expect(
          CreateRoundBriefJobSchema.safeParse({ ...invalid, requestId: randomUUID() }).success,
        ).toBe(false);
      }
    });

    it("forbids model citations and binds the uncited result to the approved brief only", () => {
      expect(modelOutput.safeParse({ [items]: [modelItem] }).success).toBe(true);
      expect(modelOutput.safeParse({ [items]: [{ ...modelItem, citations: [] }] }).success).toBe(
        false,
      );

      const input = { ...base, ...turn, briefOnly: true as const };
      const proposal = {
        sourceDigest: reviewedBriefInputDigest(brief),
        ...proposalMetadata,
        [items]: [{ ...modelItem, citations: [] }],
        basis: "reviewed-brief",
      };
      const result = RoundBriefGenerationSchema.parse({
        brief,
        summary: [],
        [proposalKey]: proposal,
      });
      expect(roundBriefGenerationMatchesInput(result, input)).toBe(true);
      expect(roundBriefGenerationMatchesInput(result, { ...base, ...turn })).toBe(false);
      expect(roundBriefGenerationMatchesInput(result, { ...input, excerpts: [excerpt] })).toBe(
        false,
      );
      expect(roundBriefGenerationMatchesInput(result, input, resolvedCatalog)).toBe(false);
      expect(
        roundBriefGenerationMatchesInput(
          { ...result, brief: { ...brief, style: "Lecture" } },
          input,
        ),
      ).toBe(false);

      const wrongDigest = RoundBriefGenerationSchema.parse({
        ...result,
        [proposalKey]: { ...proposal, sourceDigest: sourcePresentationBriefSourceDigest([]) },
      });
      expect(roundBriefGenerationMatchesInput(wrongDigest, input)).toBe(false);

      for (const [basis, citations] of [
        [undefined, []],
        ["reviewed-brief", [citation]],
      ]) {
        expect(
          RoundBriefGenerationSchema.safeParse({
            ...result,
            [proposalKey]: { ...proposal, basis, [items]: [{ ...modelItem, citations }] },
          }).success,
        ).toBe(false);
      }
    });
  },
);

it("rejects the brief-only marker on ordinary or mixed-format turns", () => {
  expect(RoundBriefGenerationRequestSchema.safeParse({ ...base, briefOnly: true }).success).toBe(
    false,
  );
  expect(
    RoundBriefGenerationRequestSchema.safeParse({
      ...base,
      briefOnly: true,
      presentationBrief: brief,
      surveyBrief: brief,
    }).success,
  ).toBe(false);
});

it("preserves legacy proposal revision digests and canonicalizes a reviewed brief digest", () => {
  const metadata = {
    sourceDigest: sourcePresentationBriefSourceDigest([excerpt]),
    ...proposalMetadata,
  };
  const presentation = { ...metadata, slides: [{ ...modelSlide, citations: [citation] }] };
  const survey = { ...metadata, questions: [{ ...modelQuestion, citations: [citation] }] };
  const board = {
    ...metadata,
    suggestions: [{ ...modelSuggestion, kind: "prompt" as const, citations: [citation] }],
  };
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  expect(presentationBriefProposalRevision(presentation)).toBe(hash(presentation));
  expect(surveyBriefProposalRevision(survey)).toBe(hash(survey));
  expect(ideaBoardBriefProposalRevision(board)).toBe(hash(board));

  const { title, ...rest } = brief;
  expect(reviewedBriefInputDigest({ ...rest, title })).toBe(reviewedBriefInputDigest(brief));
  expect(reviewedBriefInputDigest({ ...brief, assumptions: ["Check weather."] })).not.toBe(
    reviewedBriefInputDigest(brief),
  );
});

it("retains optional poll gating and labels Presentation provenance by actual input", () => {
  const slide = {
    ...modelSlide,
    interaction: { prompt: "Which schedule works?", choices: ["Morning", "Evening"] },
  };
  expect(
    PromptPresentationBriefSlidesOnlyModelOutputSchema.safeParse({ slides: [slide] }).success,
  ).toBe(false);
  const result = RoundBriefGenerationSchema.parse({
    brief,
    summary: [],
    presentationProposal: {
      sourceDigest: reviewedBriefInputDigest(brief),
      ...proposalMetadata,
      slides: [{ ...slide, citations: [] }],
      basis: "reviewed-brief",
    },
  });
  const input = { ...base, presentationBrief: brief, briefOnly: true as const };
  expect(roundBriefGenerationMatchesInput(result, input)).toBe(false);
  expect(
    roundBriefGenerationMatchesInput(result, { ...input, presentationInteractions: true }),
  ).toBe(true);
  const draft = createSourcePresentationBriefDraft(
    brief,
    result.presentationProposal!,
    [0],
    randomUUID,
  );
  expect(draft.blocks[0]).toMatchObject({
    citations: [],
    sourceDisclosure: { sourceName: "Reviewed brief", ...proposalMetadata },
  });
});
