import {
  QuestionTypeSchema,
  questionPurpose,
  questionTypeDefinition,
  type AggregateSessionSummary,
  type QuizDraft,
  type Report,
} from "@openround/contracts";
import { projectedRoundRecovery } from "./session-summary-projection.js";

export const MAX_ROUND_SUMMARY_EVIDENCE_ROWS = 12;
const MINIMUM_RESPONDENTS: AggregateSessionSummary["minimumRespondents"] = 5;

export type RoundSummaryEvidence = {
  id: string;
  kind: "initial_accuracy" | "question_accuracy" | "linked_recovery" | "revote_recovery";
  numerator: number;
  denominator: number;
  percent: number;
};

function roundSummaryEvidence(
  summary: AggregateSessionSummary,
  assessedRecoveryPositions?: ReadonlySet<number>,
) {
  if (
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
    return null;
  }

  const evidence: RoundSummaryEvidence[] = [];
  const exactEvidence = (
    id: string,
    kind: RoundSummaryEvidence["kind"],
    numerator: number,
    denominator: number,
    percent: number,
    maximumDenominator: number,
  ): RoundSummaryEvidence | undefined => {
    if (
      Number.isSafeInteger(numerator) &&
      Number.isSafeInteger(denominator) &&
      denominator >= MINIMUM_RESPONDENTS &&
      denominator <= maximumDenominator &&
      numerator >= 0 &&
      numerator <= denominator &&
      percent === Math.round((numerator / denominator) * 1000) / 10
    ) {
      return { id, kind, numerator, denominator, percent };
    }
  };

  for (const [index, question] of summary.questions.entries()) {
    // Index mismatches make question approvals ambiguous for the whole projection.
    if (question?.index !== index) return null;

    const id = `question-${index + 1}`;
    const accuracy = question.accuracy;
    if (
      question.suppression !== "none" ||
      question.purpose !== "assessed" ||
      !accuracy ||
      question.respondents !== accuracy.responses
    ) {
      continue;
    }
    const type = QuestionTypeSchema.safeParse(question.type);
    if (type.success && questionTypeDefinition(type.data).scored) {
      const row = exactEvidence(
        id,
        "question_accuracy",
        accuracy.correct,
        accuracy.responses,
        accuracy.percent,
        summary.responseCount,
      );
      if (row) evidence.push(row);
    }
  }

  const initial = summary.initialAccuracy;
  const checkpointIds = evidence.map((row) => row.id);
  const assessedCount = summary.questions.filter(
    (question) => question.purpose !== "opinion",
  ).length;
  let initialEvidence: RoundSummaryEvidence | undefined;
  // The complete set must fit in the same approval as the total and fully account for it.
  if (
    initial &&
    checkpointIds.length < MAX_ROUND_SUMMARY_EVIDENCE_ROWS &&
    checkpointIds.length === assessedCount &&
    evidence.reduce((total, row) => total + row.numerator, 0) === initial.correct &&
    evidence.reduce((total, row) => total + row.denominator, 0) === initial.responses
  ) {
    initialEvidence = exactEvidence(
      "initial-accuracy",
      "initial_accuracy",
      initial.correct,
      initial.responses,
      initial.percent,
      summary.responseCount,
    );
  }

  for (const [index, recovery] of summary.recovery.entries()) {
    if (assessedRecoveryPositions?.has(index) === false) continue;
    if (recovery?.kind !== "linked" && recovery?.kind !== "revote") continue;
    const row = exactEvidence(
      `recovery-${index + 1}`,
      recovery.kind === "linked" ? "linked_recovery" : "revote_recovery",
      recovery.recovered,
      recovery.eligible,
      recovery.percent,
      summary.participantCount,
    );
    if (row) evidence.push(row);
  }

  return { evidence, initialEvidence, checkpointIds };
}

function approvedEvidence(
  inventory: ReturnType<typeof roundSummaryEvidence>,
  approvedIds: readonly string[],
) {
  if (
    !inventory ||
    !Array.isArray(approvedIds) ||
    approvedIds.length === 0 ||
    approvedIds.length > MAX_ROUND_SUMMARY_EVIDENCE_ROWS
  ) {
    return [];
  }
  const approved = new Set(approvedIds);
  if (approved.size !== approvedIds.length) return [];

  const { evidence, initialEvidence, checkpointIds } = inventory;
  const selected = evidence.filter((row) => approved.has(row.id));
  // A total never leaves this selector unless all its contributors are approved together.
  if (
    initialEvidence &&
    approved.has(initialEvidence.id) &&
    checkpointIds.every((id) => approved.has(id))
  ) {
    selected.unshift(initialEvidence);
  }
  return selected;
}

/** Select count triples from a frozen Round projection using its original evidence positions. */
export function selectRoundSummaryEvidence(
  summary: AggregateSessionSummary,
  approvedIds: readonly string[],
): RoundSummaryEvidence[] {
  return approvedEvidence(roundSummaryEvidence(summary), approvedIds);
}

/** Check both checkpoints against the delivered quiz while preserving projection positions. */
export function assessedRoundRecoveryPositions(report: Report, quiz: QuizDraft) {
  const assessed = new Set(
    quiz.questions
      .filter(
        (question) =>
          questionTypeDefinition(question.type).scored && questionPurpose(question) !== "opinion",
      )
      .map((question) => question.id),
  );
  const positions = new Set<number>();
  for (const [index, row] of projectedRoundRecovery(report).entries()) {
    if (assessed.has(row.sourceQuestionId) && assessed.has(row.recheckQuestionId))
      positions.add(index);
  }
  return positions;
}

/** Preview a proposed selection for private review, with no partial acceptance. */
export function reviewRoundSummaryEvidence(
  summary: AggregateSessionSummary,
  evidenceIds: readonly string[],
  assessedRecoveryPositions: ReadonlySet<number>,
) {
  const inventory = roundSummaryEvidence(summary, assessedRecoveryPositions);
  const selected = approvedEvidence(inventory, evidenceIds);
  const selectedIds = new Set(selected.map((row) => row.id));
  const ineligibleEvidenceIds = evidenceIds.filter((id) => !selectedIds.has(id));
  return {
    eligibleEvidence: inventory?.evidence ?? [],
    initialAccuracyRequires: inventory?.initialEvidence ? inventory.checkpointIds : null,
    selectedEvidence: ineligibleEvidenceIds.length === 0 ? selected : [],
    ineligibleEvidenceIds,
  };
}
