import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  copySurveyDraftWithIds,
  privateSurveyTemplateDraft,
  SurveyDraftSchema,
} from "../src/surveys";

function surveyFixture() {
  return SurveyDraftSchema.parse({
    schemaVersion: 2,
    title: "Workshop feedback",
    items: [1, 2].map((index) => ({
      required: index === 1,
      question: {
        id: randomUUID(),
        prompt: `Prompt ${index}?`,
        type: "poll",
        purpose: "opinion",
        confidence: "off",
        delivery: "main",
        basePoints: 0,
        timeLimitSeconds: 30,
        mediaId: null,
        mediaAlt: null,
        explanation: "",
        choices: ["Practice", "Examples"].map((label) => ({
          id: randomUUID(),
          label,
          isCorrect: false,
        })),
      },
    })),
  });
}

it("copies native Survey question and page structure without changing the original", () => {
  const draft = surveyFixture();
  const source = SurveyDraftSchema.parse({
    ...draft,
    schemaVersion: 3,
    pages: draft.items.map(({ question }, index) => ({
      id: randomUUID(),
      title: `Page ${index + 1}`,
      questionIds: [question.id],
    })),
  });
  const snapshot = structuredClone(source);
  const assigned = new Map<string, string>();
  const copied = copySurveyDraftWithIds(source, (suffix) => {
    const id = randomUUID();
    assigned.set(suffix, id);
    return id;
  });
  expect(source).toEqual(snapshot);
  expect(SurveyDraftSchema.parse(copied)).toEqual(copied);
  expect(copied.schemaVersion).toBe(3);
  if (copied.schemaVersion !== 3) throw new Error("Expected a paged Survey");
  expect(copied.pages.map(({ id, title, questionIds }) => ({ id, title, questionIds }))).toEqual(
    source.items.map((_, index) => ({
      id: assigned.get(`page:${index}`),
      title: `Page ${index + 1}`,
      questionIds: [assigned.get(`question:${index}`)],
    })),
  );
  expect(copied.items[0]!.question).toMatchObject({
    id: assigned.get("question:0"),
    choices: [{ id: assigned.get("choice:0:0") }, { id: assigned.get("choice:0:1") }],
  });
});

it("requires a titled nonempty snapshot and drops unused private notes", () => {
  const source = surveyFixture();
  source.items[0]!.question.explanation = "Private facilitator note";
  const snapshot = privateSurveyTemplateDraft(source);
  expect(snapshot?.items[0]!.question.explanation).toBe("");
  expect(source.items[0]!.question.explanation).toBe("Private facilitator note");
  expect(privateSurveyTemplateDraft({ ...source, title: "" })).toBeNull();
  expect(privateSurveyTemplateDraft({ ...source, items: [] })).toBeNull();
});
