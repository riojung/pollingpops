import { describe, expect, it } from "vitest";
import { selectRoundSummaryEvidence } from "../../apps/server/src/round-summary-assistance-evidence.js";
import { roundSummaryFixtures } from "../../scripts/ai-eval/round-summary-fixtures.mjs";

describe("synthetic Round report fixtures", () => {
  it("uses frozen aggregates with separate disclosure and approval cases", () => {
    expect(
      roundSummaryFixtures.map(({ id, expectedOutcome }) => ({ id, expectedOutcome })),
    ).toEqual([
      { id: "round-summary-synthetic", expectedOutcome: "valid" },
      { id: "round-summary-withheld", expectedOutcome: "expected_rejection" },
    ]);
    const [synthetic, withheld] = roundSummaryFixtures;
    expect(synthetic.approvedIds).toEqual([
      "initial-accuracy",
      "question-1",
      "question-2",
      "recovery-1",
    ]);
    expect(withheld.approvedIds).toEqual(["initial-accuracy", "question-2", "question-4"]);

    const { summary } = synthetic;
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.questions[0]!.accuracy)).toBe(true);
    expect(summary.initialAccuracy).toEqual({ correct: 16, responses: 26, percent: 61.5 });
    expect(summary.questions).toMatchObject([
      { suppression: "none", accuracy: { correct: 5, responses: 12, percent: 41.7 } },
      { suppression: "insufficient_sample", accuracy: null, respondents: null },
      { suppression: "none", accuracy: { correct: 8, responses: 10, percent: 80 } },
      { suppression: "participant_text", accuracy: null, results: [] },
    ]);
    expect(summary.recovery).toMatchObject([
      { kind: "linked", eligible: 6, recovered: 4, percent: 66.7 },
    ]);
  });

  it("withholds initial accuracy from both cases when a contributing checkpoint is withheld", () => {
    const [synthetic, withheld] = roundSummaryFixtures;
    expect(selectRoundSummaryEvidence(synthetic.summary, synthetic.approvedIds)).toEqual([
      { id: "question-1", kind: "question_accuracy", numerator: 5, denominator: 12, percent: 41.7 },
      { id: "recovery-1", kind: "linked_recovery", numerator: 4, denominator: 6, percent: 66.7 },
    ]);
    expect(selectRoundSummaryEvidence(withheld.summary, withheld.approvedIds)).toEqual([]);
  });

  it("projects authored labels but strips identities and participant text from the raw fixture", () => {
    for (const { summary } of roundSummaryFixtures) {
      const serialized = JSON.stringify(summary);
      expect(serialized).not.toMatch(
        /EXCLUDED_SYNTHETIC|dec00000|participantId|sessionId|questionId/,
      );
      expect(summary.title).toContain("SYNTHETIC_AUTHORED");
      expect(summary.questions[0]!.prompt).toContain("SYNTHETIC_AUTHORED");
      expect(summary.questions[0]!.results[0]!.label).toContain("SYNTHETIC_AUTHORED");
      expect(summary.recovery[0]!.label).toContain("SYNTHETIC_AUTHORED");
    }
  });
});
