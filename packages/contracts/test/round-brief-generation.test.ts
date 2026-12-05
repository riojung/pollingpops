import { describe, expect, it } from "vitest";
import {
  RoundBriefGenerationRequestSchema,
  RoundBriefGenerationResponseSchema,
  RoundBriefGenerationSchema,
  roundBriefExcerptLimits,
} from "../src/index";

const excerpt = { id: "page-2", locator: "Page 2", text: "  The valve opens at dawn.\n" };
const request = { prompt: "Draft a safety Round", language: "en-CA", excerpts: [excerpt] };
const brief = {
  title: "Safety",
  audience: "New operators",
  durationMinutes: 15,
  language: "en-CA",
  style: "Discussion",
  objective: "Review startup timing",
  assumptions: ["Participants have read the handout."],
};
const receipt = `1796400000000.${"a".repeat(64)}`;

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

  it("admits one bounded previous turn and rejects unreviewed history fields", () => {
    const history = { prompt: request.prompt, brief, receipt };
    const revision = { ...request, prompt: "Make it shorter", history };
    expect(RoundBriefGenerationRequestSchema.parse(revision)).toEqual(revision);
    for (const invalid of [
      { ...history, summary: [] },
      { ...history, prompt: "z".repeat(2_001) },
      { ...history, receipt: "unbound" },
      { prompt: history.prompt, brief },
      [history, history],
    ]) {
      expect(
        RoundBriefGenerationRequestSchema.safeParse({ ...revision, history: invalid }).success,
      ).toBe(false);
    }
  });

  it("keeps transport-only history receipts separate from model output", () => {
    const modelOutput = { brief, summary: [] };
    const response = { ...modelOutput, historyReceipt: receipt };
    expect(RoundBriefGenerationSchema.safeParse(response).success).toBe(false);
    expect(RoundBriefGenerationResponseSchema.parse(response)).toEqual(response);
    expect(RoundBriefGenerationResponseSchema.parse(modelOutput)).toEqual(modelOutput);
  });

  it("requires a nonempty exact quote for every cited summary point", () => {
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
