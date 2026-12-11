import { describe, expect, it } from "vitest";
import { bindRoundSummaryEvidence } from "../src/round-summary-assistance-binding.js";
import {
  materializeRoundSummaryDraft,
  RoundSummaryUnsupportedEvidenceError,
} from "../src/round-summary-assistance-draft.js";
import type { RoundSummaryEvidence } from "../src/round-summary-assistance-evidence.js";

const evidence = [
  { id: "initial-accuracy", kind: "initial_accuracy", numerator: 13, denominator: 20, percent: 65 },
  { id: "question-3", kind: "question_accuracy", numerator: 4, denominator: 6, percent: 66.7 },
  { id: "recovery-1", kind: "linked_recovery", numerator: 4, denominator: 7, percent: 57.1 },
  { id: "recovery-2", kind: "revote_recovery", numerator: 5, denominator: 8, percent: 62.5 },
  { id: "question-6", kind: "question_accuracy", numerator: 6, denominator: 6, percent: 100 },
] as const satisfies readonly RoundSummaryEvidence[];

const correctiveStep = { evidenceId: "question-3", action: "review_and_recheck" };

function bindFixtureEvidence(rows: readonly RoundSummaryEvidence[] = evidence) {
  return bindRoundSummaryEvidence(
    { kind: "synthetic_fixture", fixtureId: "draft-test", fixtureRevision: "a".repeat(64) },
    rows,
  );
}

const approved = bindFixtureEvidence();

describe("materializeRoundSummaryDraft", () => {
  it("renders exact accuracy metrics with revision-bound citations and local JSON Pointers", () => {
    const raw = {
      observations: ["question-3", "initial-accuracy", "recovery-2"],
      nextSteps: [correctiveStep, { evidenceId: "recovery-2", action: "review_and_recheck" }],
    };
    const draft = materializeRoundSummaryDraft(raw, approved);
    const { evidenceRevision } = approved.binding;

    expect(draft.binding).toBe(approved.binding);
    expect(draft.evidence).toBe(approved.evidence);
    expect(draft).toEqual({
      purpose: "private_review",
      binding: approved.binding,
      evidence,
      observations: [
        {
          evidenceId: "question-3",
          evidencePointer: "/evidence/1",
          evidenceRevision,
          text: "4 of 6 responses to question 3 were correct (66.7%).",
        },
        {
          evidenceId: "initial-accuracy",
          evidencePointer: "/evidence/0",
          evidenceRevision,
          text: "13 of 20 scored initial responses across the Round were correct (65%).",
        },
        {
          evidenceId: "recovery-2",
          evidencePointer: "/evidence/3",
          evidenceRevision,
          text: "5 of the 8 participants who answered the original question incorrectly and also answered the revote were correct on the revote (62.5%).",
        },
      ],
      nextSteps: [
        {
          ...correctiveStep,
          evidencePointer: "/evidence/1",
          evidenceRevision,
          text: "Review the results for question 3 and consider checking the same concept again.",
        },
        {
          evidenceId: "recovery-2",
          evidencePointer: "/evidence/3",
          evidenceRevision,
          action: "review_and_recheck",
          text: "Review the revote results and consider checking the same concept again.",
        },
      ],
    });

    const decoded = JSON.parse(JSON.stringify(draft)) as typeof draft;
    for (const row of [...decoded.observations, ...decoded.nextSteps]) {
      expect(row.evidenceRevision).toBe(decoded.binding.evidenceRevision);
      const [, property, index] = row.evidencePointer.split("/");
      expect(property).toBe("evidence");
      expect(decoded.evidence[Number(index)]?.id).toBe(row.evidenceId);
    }
  });

  it("preserves the exact linked recheck and revote denominators and allows zero next steps", () => {
    const draft = materializeRoundSummaryDraft(
      { observations: ["recovery-1", "recovery-2"], nextSteps: [] },
      approved,
    );
    expect(draft.observations.map(({ text }) => text)).toEqual([
      "4 of the 7 participants who answered the original question incorrectly and also answered the linked recheck were correct on the linked recheck (57.1%).",
      "5 of the 8 participants who answered the original question incorrectly and also answered the revote were correct on the revote (62.5%).",
    ]);
    expect(draft.nextSteps).toEqual([]);
  });

  it.each([
    { numerator: 9_999, percent: 100 },
    { numerator: 1, percent: 0 },
  ])(
    "qualifies rounded $percent% and uses exact counts to test incompleteness",
    ({ numerator, percent }) => {
      const draft = materializeRoundSummaryDraft(
        { observations: ["question-3"], nextSteps: [correctiveStep] },
        bindFixtureEvidence([{ ...evidence[1], numerator, denominator: 10_000, percent }]),
      );
      expect(draft.observations[0]?.text).toBe(
        `${numerator} of 10000 responses to question 3 were correct (${percent}%, rounded).`,
      );
      expect(draft.nextSteps).toHaveLength(1);
    },
  );

  it("keeps unexpected metadata off the evidence rows in the draft", () => {
    const evidenceWithPrivateText = [{ ...evidence[1], prompt: "PRIVATE_SYNTHETIC_TEXT" }];
    const draft = materializeRoundSummaryDraft(
      { observations: ["question-3"], nextSteps: [correctiveStep] },
      bindFixtureEvidence(evidenceWithPrivateText),
    );
    expect(draft.evidence).toEqual([evidence[1]]);
    expect(JSON.stringify(draft)).not.toContain("PRIVATE_SYNTHETIC_TEXT");
  });

  it.each([
    ["unapproved evidence ID", { observations: ["question-1"], nextSteps: [] }],
    ["string lookalike", { observations: ["question-3\n"], nextSteps: [] }],
    ["prototype key ID", { observations: ["constructor"], nextSteps: [] }],
    ["duplicate observations", { observations: ["question-3", "question-3"], nextSteps: [] }],
    ["zero observations", { observations: [], nextSteps: [] }],
    [
      "too many observations",
      {
        observations: ["question-3", "initial-accuracy", "recovery-1", "recovery-2"],
        nextSteps: [],
      },
    ],
    ["missing next steps", { observations: ["question-3"] }],
    [
      "duplicate steps",
      { observations: ["question-3"], nextSteps: [correctiveStep, correctiveStep] },
    ],
    [
      "too many steps",
      {
        observations: ["question-3", "recovery-1", "recovery-2"],
        nextSteps: [
          correctiveStep,
          { ...correctiveStep, evidenceId: "recovery-1" },
          { ...correctiveStep, evidenceId: "recovery-2" },
        ],
      },
    ],
    [
      "invalid step evidence",
      {
        observations: ["question-3"],
        nextSteps: [{ ...correctiveStep, evidenceId: "question-1" }],
      },
    ],
    [
      "step attached to unselected evidence",
      { observations: ["initial-accuracy"], nextSteps: [correctiveStep] },
    ],
    [
      "step attached to a complete outcome",
      {
        observations: ["question-6"],
        nextSteps: [{ ...correctiveStep, evidenceId: "question-6" }],
      },
    ],
    [
      "unsupported action",
      {
        observations: ["question-3"],
        nextSteps: [{ ...correctiveStep, action: "PRIVATE_MODEL_PROSE_AND_999_PERCENT" }],
      },
    ],
    [
      "model-supplied prose",
      {
        observations: ["question-3"],
        nextSteps: [],
        summary: "PRIVATE_MODEL_PROSE_AND_999_PERCENT",
      },
    ],
    [
      "model-supplied metrics",
      { observations: [{ evidenceId: "question-3", percent: 999 }], nextSteps: [] },
    ],
    [
      "model-supplied step text",
      {
        observations: ["question-3"],
        nextSteps: [{ ...correctiveStep, text: "PRIVATE_MODEL_PROSE_AND_999_PERCENT" }],
      },
    ],
    [
      "model-supplied step pointer",
      {
        observations: ["question-3"],
        nextSteps: [{ ...correctiveStep, evidencePointer: "/evidence/0" }],
      },
    ],
    [
      "model-supplied evidence revision",
      {
        observations: ["question-3"],
        nextSteps: [{ ...correctiveStep, evidenceRevision: "a".repeat(64) }],
      },
    ],
    [
      "prototype key field",
      JSON.parse('{"observations":["question-3"],"nextSteps":[],"__proto__":{}}'),
    ],
  ])("rejects %s without echoing model content", (_name, raw) => {
    expect(() => materializeRoundSummaryDraft(raw, approved)).toThrow(
      /^Invalid Round summary assistance output$/,
    );
  });

  it("distinguishes unsupported evidence and action codes from malformed output", () => {
    const unsupportedEvidence = { observations: ["question-1"], nextSteps: [] };
    const unsupportedAction = {
      observations: ["question-3"],
      nextSteps: [{ ...correctiveStep, action: "publish" }],
    };
    for (const raw of [unsupportedEvidence, unsupportedAction]) {
      expect(() => materializeRoundSummaryDraft(raw, approved)).toThrow(
        RoundSummaryUnsupportedEvidenceError,
      );
    }
    expect(() =>
      materializeRoundSummaryDraft({ observations: ["question-3"] }, approved),
    ).not.toThrow(RoundSummaryUnsupportedEvidenceError);
  });

  it("rejects duplicate IDs in the approved evidence snapshot", () => {
    expect(() =>
      materializeRoundSummaryDraft(
        { observations: ["question-3"], nextSteps: [] },
        bindFixtureEvidence([evidence[1], { ...evidence[1], numerator: 6, percent: 100 }]),
      ),
    ).toThrow(RoundSummaryUnsupportedEvidenceError);
  });

  it("produces no draft when no evidence was approved", () => {
    expect(() =>
      materializeRoundSummaryDraft(
        { observations: ["question-3"], nextSteps: [] },
        bindFixtureEvidence([]),
      ),
    ).toThrow(/^Invalid Round summary assistance output$/);
  });
});
