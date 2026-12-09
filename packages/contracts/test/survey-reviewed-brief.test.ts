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
});
