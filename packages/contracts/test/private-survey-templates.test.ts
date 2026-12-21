import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  applyPrivateSurveyTemplateStructure,
  copySurveyDraftWithIds,
  privateSurveyTemplateDraft,
  privateSurveyTemplateStructure,
  PrivateSurveyTemplateStructureResponseSchema,
  SurveyDraftSchema,
} from "../src/surveys";

function surveyFixture(questionCount = 2) {
  return SurveyDraftSchema.parse({
    schemaVersion: 2,
    title: "Workshop feedback",
    items: Array.from({ length: questionCount }, (_, index) => ({
      required: index === 0,
      question: {
        id: randomUUID(),
        prompt: `Prompt ${index + 1}?`,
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

it("projects only required settings and compact page positions for the first three questions", () => {
  const flat = surveyFixture(4);
  const source = SurveyDraftSchema.parse({
    ...flat,
    schemaVersion: 3,
    pages: [[], flat.items.slice(0, 1), [], flat.items.slice(1, 3), flat.items.slice(3)].map(
      (items, index) => ({
        id: randomUUID(),
        title: `Private page ${index}`,
        description: "Private page guidance",
        questionIds: items.map(({ question }) => question.id),
      }),
    ),
  });
  expect(privateSurveyTemplateStructure(source)).toEqual({
    slots: [
      { page: 0, required: true },
      { page: 1, required: false },
      { page: 1, required: false },
    ],
  });
  expect(privateSurveyTemplateStructure(flat)).toEqual({
    slots: [
      { page: 0, required: true },
      { page: 0, required: false },
      { page: 0, required: false },
    ],
  });
  expect(privateSurveyTemplateStructure({ ...flat, items: [] })).toBeNull();
});

it("rejects gaps and additional content in the private structure response", () => {
  const ref = { id: randomUUID(), digest: "a".repeat(64) };
  const first = { page: 0, required: true };
  const second = { page: 1, required: false };
  const schema = PrivateSurveyTemplateStructureResponseSchema;
  expect(schema.safeParse({ structure: { slots: [first, second], ref } }).success).toBe(true);
  for (const slots of [
    [],
    [second],
    [first, { ...second, page: 2 }],
    [first, second, first],
    [first, { ...second, prompt: "Private question" }],
    [first, first, first, first],
  ])
    expect(schema.safeParse({ structure: { slots, ref } }).success).toBe(false);
});

it("keeps original positions when approval omits questions or whole pages", () => {
  const structure = {
    slots: [
      { page: 0, required: true },
      { page: 1, required: false },
      { page: 2, required: true },
    ],
  };
  expect(
    applyPrivateSurveyTemplateStructure(
      [
        { index: 2, required: false },
        { index: 0, required: false },
      ],
      structure,
    ),
  ).toEqual({
    selection: [
      { index: 0, required: true },
      { index: 2, required: true },
    ],
    pageBreaks: [1],
  });
  expect(applyPrivateSurveyTemplateStructure([{ index: 1, required: true }], structure)).toEqual({
    selection: [{ index: 1, required: false }],
    pageBreaks: undefined,
  });
});

it("keeps extra questions on the last page with their reviewed required settings", () => {
  const structure = {
    slots: [
      { page: 0, required: true },
      { page: 1, required: false },
    ],
  };
  expect(
    applyPrivateSurveyTemplateStructure(
      [
        { index: 0, required: false },
        { index: 1, required: true },
        { index: 2, required: true },
      ],
      structure,
    ),
  ).toEqual({
    selection: [
      { index: 0, required: true },
      { index: 1, required: false },
      { index: 2, required: true },
    ],
    pageBreaks: [1],
  });
  expect(applyPrivateSurveyTemplateStructure([{ index: 2, required: true }], structure)).toBeNull();
});
