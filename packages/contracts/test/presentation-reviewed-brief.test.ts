import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateReviewedBriefPresentationSchema,
  createReviewedBriefPresentationScene,
  PresentationSceneSchema,
} from "../src/index.js";

const slide = {
  title: "Discuss the evidence",
  body: "Identify a shared theme.",
  speakerNotes: "Private cue: allow a minute for reflection.",
};
const request = () => ({
  title: "Team retrospective",
  description: "Choose an improvement for next week.",
  creationRequestId: randomUUID(),
  creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
  language: "fr-FR",
  reviewed: true,
  slides: [slide],
});

describe("reviewed Presentation brief creation", () => {
  it("requires explicit review, a stable identity and a bounded, ordered slide selection", () => {
    const input = request();
    const slides = [slide, { ...slide, title: "Agree on next steps" }];
    expect(CreateReviewedBriefPresentationSchema.parse({ ...input, slides })).toMatchObject({
      language: "fr-FR",
      slides,
    });
    for (const patch of [
      { reviewed: false },
      { creationRequestId: undefined },
      { creationContext: undefined },
      { language: undefined },
      { language: "fr-CH" },
      { slides: [] },
      { slides: [slide, slide, slide, slide] },
      { slides: [{ ...slide, mediaId: randomUUID() }] },
      { slides: [{ ...slide, body: "\u0000" }] },
      { slides: [{ ...slide, speakerNotes: "\ud800" }] },
      { slides: [{ ...slide, speakerNotes: "x".repeat(2_001) }] },
      { prompt: "Private, unreviewed context" },
    ]) {
      expect(CreateReviewedBriefPresentationSchema.safeParse({ ...input, ...patch }).success).toBe(
        false,
      );
    }
  });

  it.each([
    ["fr-FR", "fr"],
    ["zh-CN", "zh-Hans"],
    ["zh-TW", "zh-Hant"],
  ] as const)("saves the native language for %s in reading order without notes", (locale, lang) => {
    const scene = PresentationSceneSchema.parse(
      createReviewedBriefPresentationScene(slide, "review-title", "review-body", locale),
    );
    expect(scene.readingOrder).toEqual(["review-title", "review-body"]);
    expect(scene.nodes).toMatchObject([
      { id: "review-title", type: "text", role: "title", text: slide.title, lang },
      { id: "review-body", type: "text", role: "body", text: slide.body, lang },
    ]);
    expect(JSON.stringify(scene)).not.toContain(slide.speakerNotes);
  });
});
