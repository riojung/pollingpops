import { describe, expect, it } from "vitest";
import { RoundBriefInputRequestSchema, RoundBriefInputsSchema } from "../src/index";

const context = {
  actorId: "11111111-1111-4111-8111-aaaaaaaaaaaa",
  workspaceId: "22222222-2222-4222-8222-bbbbbbbbbbbb",
};
const round = { id: "33333333-3333-4333-8333-cccccccccccc", revision: 0, digest: "a".repeat(64) };
const starter = {
  id: "feedback-skills",
  locale: "fr-FR",
  contentVersion: "launch-collection-v3",
  digest: "b".repeat(64),
};

describe("Round brief source review contracts", () => {
  it("resolves selected IDs and verifies exact pinned references", () => {
    const resolve = {
      ...context,
      mode: "resolve",
      roundId: round.id,
      starter: { id: starter.id, locale: starter.locale },
    };
    const verify = { ...context, mode: "verify", round, starter };
    expect(RoundBriefInputRequestSchema.parse(resolve)).toEqual(resolve);
    expect(RoundBriefInputRequestSchema.parse(verify)).toEqual(verify);
  });

  it("rejects empty selections, unpinned claims and request text", () => {
    for (const request of [
      { ...context, mode: "resolve" },
      { ...context, mode: "verify", round: { id: round.id } },
      { ...context, mode: "verify", starter: { ...starter, locale: "unknown" } },
      { ...context, mode: "resolve", roundId: round.id, prompt: "Private prompt" },
      { ...context, mode: "verify", round: { ...round, digest: "short" } },
    ]) {
      expect(RoundBriefInputRequestSchema.safeParse(request).success).toBe(false);
    }
  });

  it("allows a bounded source projection and rejects unexpected content", () => {
    const selected = { round: { ref: round, title: "Round title", description: "Source notes" } };
    expect(RoundBriefInputsSchema.parse(selected)).toEqual(selected);
    expect(
      RoundBriefInputsSchema.safeParse({ round: { ...selected.round, questions: [] } }).success,
    ).toBe(false);
  });
});
