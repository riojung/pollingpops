import { describe, expect, it } from "vitest";
import {
  createReviewedBriefPresentationScene,
  PresentationDraftSchema,
  PrivatePresentationTemplateSaveSchema,
  PrivatePresentationTemplateUseSchema,
  privatePresentationTemplateDraft,
} from "../src/index.js";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const disclosure = {
  sourceName: "Private meeting notes",
  sourceDigest: "a".repeat(64),
  provider: "synthetic",
  model: "synthetic-baseline",
};
const citations = [{ locator: "Page 1", excerpt: "Only the source deck retains this excerpt." }];
const slide = {
  id: id(1),
  kind: "content" as const,
  layout: "title_body" as const,
  textElements: [],
  mediaId: null,
  mediaAlt: null,
  speakerNotes: "Private speaking notes",
  scene: createReviewedBriefPresentationScene(
    { title: "A workshop agenda", body: "Try the first exercise." },
    id(2),
    id(3),
    "en-CA",
  ),
  citations,
  sourceDisclosure: disclosure,
};
const interaction = {
  id: id(4),
  kind: "question" as const,
  question: {
    id: id(5),
    type: "poll" as const,
    purpose: "opinion" as const,
    basePoints: 0,
    prompt: "Which exercise should we try?",
    explanation: "",
    timeLimitSeconds: 30,
    mediaId: null,
    mediaAlt: null,
    choices: [
      { id: id(6), label: "Warm-up", isCorrect: false },
      { id: id(7), label: "Reflection", isCorrect: false },
    ],
    sourceCitations: [
      {
        sourceName: disclosure.sourceName,
        sourceDigest: disclosure.sourceDigest,
        ...citations[0]!,
      },
    ],
  },
  provenance: { sourceQuizVersionId: id(9), sourceQuestionId: id(10) },
  citations,
  sourceDisclosure: disclosure,
};
const draft = PresentationDraftSchema.parse({
  title: "Workshop agenda",
  description: "A repeatable workshop",
  schemaVersion: 16,
  experiencePreset: { id: "pops", version: 1 },
  slideTransitionEffect: "slide",
  blocks: [slide, interaction],
  sourceDisclosure: disclosure,
});

describe("private Presentation templates", () => {
  it("keeps editable content and delivery design while removing private metadata", () => {
    const original = structuredClone(draft);
    const snapshot = privatePresentationTemplateDraft(draft);
    expect(snapshot).toMatchObject({
      title: draft.title,
      description: draft.description,
      experiencePreset: draft.experiencePreset,
      slideTransitionEffect: "slide",
      blocks: [
        { id: slide.id, scene: slide.scene, speakerNotes: "" },
        { id: interaction.id, question: { choices: interaction.question.choices } },
      ],
    });
    const serialized = JSON.stringify(snapshot);
    for (const excluded of [
      "Private speaking notes",
      "Private meeting notes",
      "Only the source deck retains this excerpt.",
      '"provenance"',
      '"sourceCitations"',
      '"sourceDisclosure"',
    ]) {
      expect(serialized).not.toContain(excluded);
    }
    expect(draft).toEqual(original);
  });

  it("declines incomplete decks and decks with referenced media in any authored block", () => {
    expect(privatePresentationTemplateDraft({ ...draft, title: "" })).toBeNull();
    expect(privatePresentationTemplateDraft({ ...draft, blocks: [] })).toBeNull();
    const withMedia = PresentationDraftSchema.parse({
      ...draft,
      blocks: [slide, { ...interaction, question: { ...interaction.question, mediaId: id(8) } }],
    });
    expect(privatePresentationTemplateDraft(withMedia)).toBeNull();
  });

  it("accepts only scoped revision and intent fields and rejects unsafe draft titles", () => {
    const intent = { id: id(11), sourceId: id(12), sourceRevision: 2 };
    expect(PrivatePresentationTemplateSaveSchema.parse(intent)).toEqual(intent);
    expect(PrivatePresentationTemplateSaveSchema.safeParse({ ...intent, draft }).success).toBe(
      false,
    );
    const use = { requestId: id(13), title: "  New workshop  ", description: "" };
    expect(PrivatePresentationTemplateUseSchema.parse(use).title).toBe("New workshop");
    expect(
      PrivatePresentationTemplateUseSchema.safeParse({ ...use, title: "Unsafe\u0000" }).success,
    ).toBe(false);
  });
});
