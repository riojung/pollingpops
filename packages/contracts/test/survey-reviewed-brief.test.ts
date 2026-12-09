import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateReviewedBriefSurveySchema,
  SurveyContentSchema,
  createReviewedBriefSurveyDraft,
  validateSurveyResponses,
} from "../src/surveys";

const review = {
  creationRequestId: randomUUID(),
  creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
  title: "Retour sur l’atelier",
  description: "Choisir la prochaine activité.",
  language: "fr-FR",
  reviewed: true,
  items: [
    {
      required: false,
      question: { type: "poll", prompt: "Quelle activité préférez-vous ?", choices: ["A", "B"] },
    },
    {
      required: true,
      question: {
        type: "rating",
        prompt: "L’atelier était-il utile ?",
        minLabel: "Pas du tout utile",
        maxLabel: "Très utile",
      },
    },
  ],
};

describe("reviewed Survey brief", () => {
  it("renders the reviewed copy and order as publishable, unscored Survey content", () => {
    const approved = CreateReviewedBriefSurveySchema.parse(review);
    // The prompt endpoint hashes the serialized review fields in their parsed order.
    const { creationContext, creationRequestId, ...intent } = approved;
    expect({ creationContext, creationRequestId }).toEqual({
      creationContext: review.creationContext,
      creationRequestId: review.creationRequestId,
    });
    expect(JSON.stringify(intent)).toBe(
      JSON.stringify({
        title: review.title,
        description: review.description,
        language: review.language,
        items: review.items,
        reviewed: review.reviewed,
      }),
    );
    const draft = createReviewedBriefSurveyDraft(approved, randomUUID);
    expect(SurveyContentSchema.safeParse(draft).success).toBe(true);
    expect(draft).toMatchObject({
      schemaVersion: 2,
      title: review.title,
      description: review.description,
      items: [
        {
          required: false,
          question: {
            type: "poll",
            purpose: "opinion",
            basePoints: 0,
            maxSelections: 1,
            choices: [
              { label: "A", isCorrect: false },
              { label: "B", isCorrect: false },
            ],
          },
        },
        {
          required: true,
          question: { type: "rating", purpose: "opinion", basePoints: 0, min: 1, max: 5 },
        },
      ],
    });
    expect(draft).not.toHaveProperty("creationContext");
    expect(draft).not.toHaveProperty("language");
    const [poll, rating] = draft.items;
    expect(poll!.question.id).not.toEqual(rating!.question.id);
    expect(validateSurveyResponses(draft, {}, true)).toEqual([
      "Question 2: a response is required",
    ]);
    expect(
      validateSurveyResponses(draft, { [rating!.question.id]: { kind: "rating", value: 3 } }, true),
    ).toEqual([]);
  });

  it("rejects sensitive or unsupported fields, blank selections and ambiguous labels", () => {
    const [poll, rating] = review.items;
    for (const request of [
      { ...review, reviewed: false },
      { ...review, title: "\u0000" },
      { ...review, language: "und" },
      { ...review, items: [] },
      { ...review, items: [poll, poll, rating, rating] },
      { ...review, responses: [] },
      { ...review, items: [{ ...poll, question: { ...poll!.question, isCorrect: true } }] },
      {
        ...review,
        items: [{ ...poll, question: { ...poll!.question, choices: [" One", "ＯＮＥ"] } }],
      },
      { ...review, items: [{ ...rating, question: { ...rating!.question, max: 10 } }] },
      {
        ...review,
        items: [{ ...rating, question: { ...rating!.question, minLabel: " Très utile " } }],
      },
    ]) {
      expect(CreateReviewedBriefSurveySchema.safeParse(request).success).toBe(false);
    }
  });

  it("creates publishable pages from breaks in the reviewed question order", () => {
    const third = {
      required: false,
      question: { type: "poll", prompt: "Quel moment préférez-vous ?", choices: ["Matin", "Soir"] },
    };
    const items = [...review.items, third];
    const approved = CreateReviewedBriefSurveySchema.parse({
      ...review,
      items,
      pageBreaks: [1, 2],
    });
    const draft = createReviewedBriefSurveyDraft(approved, randomUUID);
    expect(draft.schemaVersion).toBe(3);
    if (draft.schemaVersion !== 3) throw new Error("Expected an ordered Survey");
    expect(draft.pages.map(({ questionIds }) => questionIds)).toEqual(
      draft.items.map(({ question }) => [question.id]),
    );
    expect(new Set(draft.pages.map(({ id }) => id)).size).toBe(3);
    expect(draft.items.map(({ question, required }) => [question.prompt, required])).toEqual(
      items.map(({ question, required }) => [question.prompt, required]),
    );
    expect(SurveyContentSchema.parse(draft)).toEqual(draft);

    for (const pageBreaks of [[], [0], [-1], [3], [1, 1], [2, 1], [1, 2, 3], [1.5], ["1"], null])
      expect(
        CreateReviewedBriefSurveySchema.safeParse({ ...review, items, pageBreaks }).success,
      ).toBe(false);
    expect(CreateReviewedBriefSurveySchema.safeParse({ ...review, pageBreaks: [2] }).success).toBe(
      false,
    );
  });
});
