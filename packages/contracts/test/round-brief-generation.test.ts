import { describe, expect, it } from "vitest";
import {
  RoundBriefGenerationRequestSchema,
  RoundBriefGenerationSchema,
  roundBriefExcerptLimits,
} from "../src/index";

const excerpt = { id: "page-2", locator: "Page 2", text: "  The valve opens at dawn.\n" };
const request = { prompt: "Draft a safety Round", language: "en-CA", excerpts: [excerpt] };

describe("Round brief generation contracts", () => {
  it("preserves approved excerpt bytes and permits turns without excerpts", () => {
    expect(RoundBriefGenerationRequestSchema.parse(request)).toEqual(request);
    expect(RoundBriefGenerationRequestSchema.parse({ ...request, excerpts: [] }).excerpts).toEqual(
      [],
    );
  });

  it("rejects extra context, empty text and ambiguous excerpt IDs", () => {
    for (const candidate of [
      { ...request, history: ["Earlier prompt"] },
      { ...request, excerpts: [{ ...excerpt, sourceName: "private.pdf" }] },
      { ...request, excerpts: [{ ...excerpt, text: " " }] },
      {
        ...request,
        excerpts: [{ ...excerpt, text: "x".repeat(1 + roundBriefExcerptLimits.sectionCharacters) }],
      },
      { ...request, excerpts: [excerpt, { ...excerpt, locator: "Page 3" }] },
      {
        ...request,
        excerpts: Array.from({ length: 1 + roundBriefExcerptLimits.selectedSections }, (_, id) => ({
          ...excerpt,
          id: String(id),
        })),
      },
    ]) {
      expect(RoundBriefGenerationRequestSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it("requires a nonempty exact quote for every cited summary point", () => {
    const brief = {
      title: "Safety",
      audience: "New operators",
      durationMinutes: 15,
      language: "en-CA",
      style: "Discussion",
      objective: "Review startup timing",
      assumptions: ["Participants have read the handout."],
    };
    const point = {
      text: "The excerpt gives a startup time.",
      citations: [{ sourceId: excerpt.id, quote: excerpt.text }],
    };
    expect(RoundBriefGenerationSchema.parse({ brief, summary: [point] }).summary).toEqual([point]);
    expect(
      RoundBriefGenerationSchema.safeParse({ brief, summary: [{ ...point, citations: [] }] })
        .success,
    ).toBe(false);
    expect(
      RoundBriefGenerationSchema.safeParse({
        brief,
        summary: [{ ...point, citations: [{ sourceId: excerpt.id, quote: "\n " }] }],
      }).success,
    ).toBe(false);
  });
});
