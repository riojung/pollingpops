import { describe, expect, it } from "vitest";
import {
  RoundBriefGenerationRequestSchema,
  RoundBriefGenerationResponseSchema,
  RoundBriefGenerationSchema,
  RoundBriefInputsSchema,
  CreateRoundBriefJobSchema,
  RoundBriefJobSchema,
  roundBriefCatalogRefs,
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
const jobId = "b7563102-dbe4-4262-88c2-83d29c984472";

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

  it("submits only reviewed Library Round and starter references", () => {
    const round = { id: jobId, revision: 2, digest: "a".repeat(64) };
    const starter = {
      id: "feedback-skills",
      locale: "fr-FR",
      contentVersion: "launch-collection-v3",
      digest: "b".repeat(64),
    };
    const inputs = RoundBriefInputsSchema.parse({
      round: { ref: round, title: "Round title", description: "Source notes" },
      starter: { ref: starter, title: "Starter title", description: "Planning notes" },
    });
    const catalog = { round, starter };
    expect(roundBriefCatalogRefs()).toBeUndefined();
    expect(roundBriefCatalogRefs(inputs)).toEqual(catalog);
    expect(roundBriefCatalogRefs({ starter: inputs.starter })).toStrictEqual({ starter });
    expect(roundBriefCatalogRefs({ round: inputs.round })).toStrictEqual({ round });
    expect(RoundBriefGenerationRequestSchema.parse({ ...request, catalog })).toEqual({
      ...request,
      catalog,
    });
    expect(CreateRoundBriefJobSchema.parse({ ...request, catalog, requestId: jobId })).toEqual({
      ...request,
      catalog,
      requestId: jobId,
    });
    for (const invalid of [
      {},
      inputs,
      { round: { ...round, title: inputs.round?.title } },
      { round: { ...round, digest: "short" } },
      { starter: { ...starter, locale: "unknown" } },
      { starter: { ...starter, audience: "Private planning notes" } },
      { ...catalog, workspaceId: jobId },
    ]) {
      expect(
        RoundBriefGenerationRequestSchema.safeParse({ ...request, catalog: invalid }).success,
      ).toBe(false);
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

  it("accepts a keyed job admission and keeps private inputs out of status responses", () => {
    const admission = {
      ...request,
      requestId: jobId,
      history: { prompt: "Prior prompt", brief, receipt },
    };
    expect(CreateRoundBriefJobSchema.parse(admission)).toEqual(admission);
    expect(CreateRoundBriefJobSchema.safeParse(request).success).toBe(false);
    expect(RoundBriefGenerationRequestSchema.safeParse(admission).success).toBe(false);
    const pending = { id: jobId, status: "pending", expiresAt: "2026-12-04T20:00:00.000Z" };
    const result = { brief, summary: [], historyReceipt: receipt };
    expect(RoundBriefJobSchema.parse(pending)).toEqual(pending);
    expect(RoundBriefJobSchema.safeParse({ ...pending, prompt: request.prompt }).success).toBe(
      false,
    );
    expect(RoundBriefJobSchema.safeParse({ ...pending, result }).success).toBe(false);
    expect(RoundBriefJobSchema.safeParse({ ...pending, status: "ready" }).success).toBe(false);
    expect(RoundBriefJobSchema.parse({ ...pending, status: "ready", result }).result).toEqual(
      result,
    );
    expect(
      RoundBriefJobSchema.safeParse({
        ...pending,
        status: "failed",
        errorCode: "ROUND_BRIEF_HISTORY_STALE",
      }).success,
    ).toBe(true);
    expect(
      RoundBriefJobSchema.parse({
        ...pending,
        status: "failed",
        errorCode: "ROUND_BRIEF_CATALOG_STALE",
      }).errorCode,
    ).toBe("ROUND_BRIEF_CATALOG_STALE");
    expect(RoundBriefJobSchema.safeParse({ ...pending, status: "canceled", result }).success).toBe(
      false,
    );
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
