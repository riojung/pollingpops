import {
  QuestionTypeSchema,
  questionTypeDefinition,
  type AggregateSessionSummary,
} from "@openround/contracts";

export const MAX_ROUND_SUMMARY_EVIDENCE_ROWS = 12;
const MINIMUM_RESPONDENTS: AggregateSessionSummary["minimumRespondents"] = 5;

export type RoundSummaryEvidence = {
  id: string;
  kind: "initial_accuracy" | "question_accuracy" | "linked_recovery" | "revote_recovery";
  numerator: number;
  denominator: number;
  percent: number;
};

/** Select count triples from a frozen Round projection using its original evidence positions. */
export function selectRoundSummaryEvidence(
  summary: AggregateSessionSummary,
  approvedIds: readonly string[],
): RoundSummaryEvidence[] {
  if (
    !Array.isArray(approvedIds) ||
    approvedIds.length === 0 ||
    approvedIds.length > MAX_ROUND_SUMMARY_EVIDENCE_ROWS ||
    summary?.kind !== "round" ||
    summary.schemaVersion !== 1 ||
    summary.minimumRespondents !== MINIMUM_RESPONDENTS ||
    !Number.isSafeInteger(summary.participantCount) ||
    summary.participantCount < MINIMUM_RESPONDENTS ||
    !Number.isSafeInteger(summary.responseCount) ||
    summary.responseCount < MINIMUM_RESPONDENTS ||
    !Array.isArray(summary.questions) ||
    summary.questions.length !== summary.questionCount ||
    summary.questions.length > 200 ||
    !Array.isArray(summary.recovery) ||
    summary.recovery.length > 200
  ) {
    return [];
  }

  const approved = new Set<string>(approvedIds);
  if (approved.size !== approvedIds.length) return [];

  const evidence: RoundSummaryEvidence[] = [];
  const addEvidence = (
    id: string,
    kind: RoundSummaryEvidence["kind"],
    numerator: number,
    denominator: number,
    percent: number,
    maximumDenominator: number,
  ) => {
    if (
      approved.has(id) &&
      Number.isSafeInteger(numerator) &&
      Number.isSafeInteger(denominator) &&
      denominator >= MINIMUM_RESPONDENTS &&
      denominator <= maximumDenominator &&
      numerator >= 0 &&
      numerator <= denominator &&
      percent === Math.round((numerator / denominator) * 1000) / 10
    ) {
      evidence.push({ id, kind, numerator, denominator, percent });
    }
  };

  const initial = summary.initialAccuracy;
  if (initial) {
    addEvidence(
      "initial-accuracy",
      "initial_accuracy",
      initial.correct,
      initial.responses,
      initial.percent,
      summary.responseCount,
    );
  }

  for (const [index, question] of summary.questions.entries()) {
    // Index mismatches make question approvals ambiguous for the whole projection.
    if (question?.index !== index) return [];

    const id = `question-${index + 1}`;
    const accuracy = question.accuracy;
    if (
      !approved.has(id) ||
      question.suppression !== "none" ||
      question.purpose !== "assessed" ||
      !accuracy ||
      question.respondents !== accuracy.responses
    ) {
      continue;
    }
    const type = QuestionTypeSchema.safeParse(question.type);
    if (type.success && questionTypeDefinition(type.data).scored) {
      addEvidence(
        id,
        "question_accuracy",
        accuracy.correct,
        accuracy.responses,
        accuracy.percent,
        summary.responseCount,
      );
    }
  }

  const [initialEvidence, ...checkpoints] = evidence;
  if (initialEvidence?.kind === "initial_accuracy") {
    // Release the overlapping total only when approved checkpoint counts already account for it.
    const assessedCount = summary.questions.filter(
      (question) => question.purpose !== "opinion",
    ).length;
    if (
      checkpoints.length !== assessedCount ||
      checkpoints.reduce((total, row) => total + row.numerator, 0) !== initialEvidence.numerator ||
      checkpoints.reduce((total, row) => total + row.denominator, 0) !== initialEvidence.denominator
    ) {
      evidence.shift();
    }
  }

  for (const [index, row] of summary.recovery.entries()) {
    if (row?.kind !== "linked" && row?.kind !== "revote") continue;
    addEvidence(
      `recovery-${index + 1}`,
      row.kind === "linked" ? "linked_recovery" : "revote_recovery",
      row.recovered,
      row.eligible,
      row.percent,
      summary.participantCount,
    );
  }

  return evidence;
}
