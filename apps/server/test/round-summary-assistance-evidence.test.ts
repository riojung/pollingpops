import type { AggregateSessionSummary, SummaryQuestion } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import {
  reviewRoundSummaryEvidence,
  selectRoundSummaryEvidence,
} from "../src/round-summary-assistance-evidence.js";
import { summaryFixture } from "./fixtures/session-summary.js";

function scoredQuestion(index: number, overrides: Partial<SummaryQuestion> = {}): SummaryQuestion {
  return {
    index,
    prompt: "Private authored checkpoint title",
    type: "single_select",
    purpose: "assessed",
    respondents: 7,
    accuracy: { correct: 5, responses: 7, percent: 71.4 },
    suppression: "none",
    measure: "respondents",
    maxSelections: 1,
    results: [{ label: "Private authored answer label", value: 5 }],
    ...overrides,
  };
}

function projectedRound(overrides: Partial<AggregateSessionSummary> = {}): AggregateSessionSummary {
  return {
    ...summaryFixture(),
    responseCount: 40,
    questionCount: 2,
    initialAccuracy: { correct: 10, responses: 14, percent: 71.4 },
    questions: [scoredQuestion(0), scoredQuestion(1, { type: "numeric" })],
    recovery: [
      { kind: "linked", label: "Private linked prompt", eligible: 9, recovered: 4, percent: 44.4 },
      { kind: "revote", label: "Private revote prompt", eligible: 6, recovered: 2, percent: 33.3 },
    ],
    ...overrides,
  };
}

describe("approved Round summary evidence", () => {
  it("offers only the eligible count triples and states dependencies for the total", () => {
    const summary = projectedRound();
    const assessedRecoveryPositions = new Set([0, 1]);
    const inventory = reviewRoundSummaryEvidence(summary, [], assessedRecoveryPositions);

    expect(inventory.initialAccuracyRequires).toEqual(["question-1", "question-2"]);
    expect(inventory.eligibleEvidence.map((row) => row.id)).toEqual([
      "question-1",
      "question-2",
      "recovery-1",
      "recovery-2",
    ]);
    expect(inventory.selectedEvidence).toEqual([]);
    expect(JSON.stringify(inventory)).not.toContain("Private");

    const partial = reviewRoundSummaryEvidence(
      summary,
      ["initial-accuracy", "question-1"],
      assessedRecoveryPositions,
    );
    expect(partial.ineligibleEvidenceIds).toEqual(["initial-accuracy"]);
    expect(partial.selectedEvidence).toEqual([]);

    const valid = reviewRoundSummaryEvidence(
      summary,
      ["initial-accuracy", "question-1", "question-2"],
      assessedRecoveryPositions,
    );
    expect(valid.ineligibleEvidenceIds).toEqual([]);
    expect(valid.selectedEvidence.map((row) => row.id)).toEqual([
      "initial-accuracy",
      "question-1",
      "question-2",
    ]);
  });

  it("withholds a Round total that overlaps a below-floor checkpoint", () => {
    const summary = projectedRound({
      questionCount: 2,
      initialAccuracy: { correct: 8, responses: 11, percent: 72.7 },
      questions: [
        scoredQuestion(0),
        scoredQuestion(1, {
          respondents: null,
          accuracy: null,
          suppression: "insufficient_sample",
          results: [],
        }),
      ],
      recovery: [],
    });

    expect(
      selectRoundSummaryEvidence(summary, ["initial-accuracy", "question-1", "question-2"]),
    ).toStrictEqual([
      { id: "question-1", kind: "question_accuracy", numerator: 5, denominator: 7, percent: 71.4 },
    ]);
    expect(selectRoundSummaryEvidence(summary, ["initial-accuracy"])).toEqual([]);
    expect(
      reviewRoundSummaryEvidence(summary, ["initial-accuracy", "question-1"], new Set()),
    ).toEqual({
      initialAccuracyRequires: null,
      eligibleEvidence: [
        {
          id: "question-1",
          kind: "question_accuracy",
          numerator: 5,
          denominator: 7,
          percent: 71.4,
        },
      ],
      ineligibleEvidenceIds: ["initial-accuracy"],
      selectedEvidence: [],
    });
  });

  it("requires approval for each assessed checkpoint before releasing the Round total", () => {
    expect(
      selectRoundSummaryEvidence(projectedRound(), ["initial-accuracy", "question-1"]),
    ).toStrictEqual([
      { id: "question-1", kind: "question_accuracy", numerator: 5, denominator: 7, percent: 71.4 },
    ]);
  });

  it.each([
    { correct: 10, responses: 15, percent: 66.7 },
    { correct: 11, responses: 14, percent: 78.6 },
  ])(
    "withholds a Round total that does not reconcile with approved checkpoints (%j)",
    (initialAccuracy) => {
      const evidence = selectRoundSummaryEvidence(projectedRound({ initialAccuracy }), [
        "initial-accuracy",
        "question-1",
        "question-2",
      ]);

      expect(evidence.map((row) => row.id)).toEqual(["question-1", "question-2"]);
    },
  );

  it("copies only approved exact count triples in projection order", () => {
    const summary = projectedRound({
      questionCount: 3,
      questions: [
        scoredQuestion(0),
        scoredQuestion(1, { type: "numeric" }),
        scoredQuestion(2, {
          type: "open_text",
          purpose: "opinion",
          suppression: "participant_text",
          accuracy: null,
          results: [],
        }),
      ],
    });
    const input = structuredClone(summary);

    expect(
      selectRoundSummaryEvidence(summary, [
        "recovery-2",
        "question-2",
        "initial-accuracy",
        "recovery-1",
        "question-1",
      ]),
    ).toStrictEqual([
      {
        id: "initial-accuracy",
        kind: "initial_accuracy",
        numerator: 10,
        denominator: 14,
        percent: 71.4,
      },
      {
        id: "question-1",
        kind: "question_accuracy",
        numerator: 5,
        denominator: 7,
        percent: 71.4,
      },
      {
        id: "question-2",
        kind: "question_accuracy",
        numerator: 5,
        denominator: 7,
        percent: 71.4,
      },
      {
        id: "recovery-1",
        kind: "linked_recovery",
        numerator: 4,
        denominator: 9,
        percent: 44.4,
      },
      {
        id: "recovery-2",
        kind: "revote_recovery",
        numerator: 2,
        denominator: 6,
        percent: 33.3,
      },
    ]);
    expect(summary).toStrictEqual(input);
  });

  it("withholds suppressed, opinion, unscored and missing checkpoints", () => {
    const questions = [
      scoredQuestion(0, { purpose: "opinion" }),
      scoredQuestion(1, { type: "ranking" }),
      scoredQuestion(2, { suppression: "participant_text" }),
      scoredQuestion(3, { suppression: "insufficient_sample" }),
      scoredQuestion(4, { suppression: "unavailable" }),
      scoredQuestion(5, { accuracy: null }),
      scoredQuestion(6, { respondents: null }),
      scoredQuestion(7, { type: "constructor" }),
    ];
    const summary = projectedRound({ questions, questionCount: questions.length });

    expect(
      selectRoundSummaryEvidence(summary, [
        ...questions.map(({ index }) => `question-${index + 1}`),
        "question-9",
      ]),
    ).toEqual([]);
  });

  it("keeps valid evidence under its original ID when other approvals are invalid", () => {
    const summary = projectedRound({
      initialAccuracy: null,
      questions: [
        scoredQuestion(0, { respondents: 6 }),
        scoredQuestion(1, { accuracy: { correct: 5, responses: 7, percent: 72 } }),
      ],
      recovery: [
        { kind: "linked", label: "", eligible: 4, recovered: 1, percent: 25 },
        { kind: "revote", label: "", eligible: 6, recovered: 0, percent: 0 },
      ],
    });

    expect(
      selectRoundSummaryEvidence(summary, [
        "__proto__",
        "question-01",
        "question-1",
        "question-2",
        "initial-accuracy",
        "recovery-1",
        "recovery-2",
      ]),
    ).toStrictEqual([
      { id: "recovery-2", kind: "revote_recovery", numerator: 0, denominator: 6, percent: 0 },
    ]);
  });

  it.each([
    { correct: -1, responses: 5, percent: 0 },
    { correct: 6, responses: 5, percent: 100 },
    { correct: 1.5, responses: 5, percent: 30 },
    { correct: 5, responses: 5.5, percent: 90.9 },
    { correct: 1, responses: 4, percent: 25 },
    { correct: 32, responses: 64, percent: 50 },
    { correct: 10, responses: 14, percent: Number.NaN },
    { correct: 10, responses: 14, percent: 71.41 },
  ])("withholds malformed initial accuracy %j", (initialAccuracy) => {
    const evidence = selectRoundSummaryEvidence(projectedRound({ initialAccuracy }), [
      "initial-accuracy",
      "question-1",
      "question-2",
    ]);

    expect(evidence.map((row) => row.id)).toEqual(["question-1", "question-2"]);
  });

  it("withholds recovery when its count, denominator, or rate does not reconcile", () => {
    const summary = projectedRound({
      recovery: [
        { kind: "linked", label: "", eligible: 14, recovered: 7, percent: 50 },
        { kind: "revote", label: "", eligible: 5, recovered: 6, percent: 100 },
        { kind: "linked", label: "", eligible: 6, recovered: 3, percent: 49 },
      ],
    });

    expect(selectRoundSummaryEvidence(summary, ["recovery-1", "recovery-2", "recovery-3"])).toEqual(
      [],
    );
  });

  it("withholds all evidence when approval IDs or question positions are ambiguous", () => {
    const summary = projectedRound();

    expect(selectRoundSummaryEvidence(summary, ["question-1", "question-1", "recovery-1"])).toEqual(
      [],
    );
    expect(
      selectRoundSummaryEvidence(
        projectedRound({ questions: [scoredQuestion(0), scoredQuestion(0)] }),
        ["question-1", "question-2"],
      ),
    ).toEqual([]);
    expect(
      selectRoundSummaryEvidence(
        projectedRound({ questions: [scoredQuestion(1), scoredQuestion(0)] }),
        ["question-1", "question-2"],
      ),
    ).toEqual([]);
  });

  it("requires explicit bounded approvals and a sufficient Round sample", () => {
    const approval = ["initial-accuracy"];
    const summary = projectedRound();

    expect(selectRoundSummaryEvidence(summary, [])).toEqual([]);
    expect(selectRoundSummaryEvidence(summary, ["unknown"])).toEqual([]);
    expect(
      selectRoundSummaryEvidence(summary, [
        ...approval,
        ...Array.from({ length: 12 }, (_, index) => `unknown-${index}`),
      ]),
    ).toEqual([]);
    expect(selectRoundSummaryEvidence(projectedRound({ kind: "presentation" }), approval)).toEqual(
      [],
    );
    expect(selectRoundSummaryEvidence(projectedRound({ kind: "survey" }), approval)).toEqual([]);
    expect(selectRoundSummaryEvidence(projectedRound({ participantCount: 4 }), approval)).toEqual(
      [],
    );
  });
});
