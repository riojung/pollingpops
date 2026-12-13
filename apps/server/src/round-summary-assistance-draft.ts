import { resolveRoundSummarySelection } from "@openround/control-plane";
import type { RoundSummaryBoundEvidence } from "./round-summary-assistance-binding.js";
import type { RoundSummaryEvidence } from "./round-summary-assistance-evidence.js";

export {
  RoundSummarySelectionSchema,
  RoundSummaryUnsupportedEvidenceError,
  roundSummaryAssistanceSystemPrompt,
  roundSummarySelectionResponseSchema,
  roundSummarySystemPrompt,
} from "@openround/control-plane";

function observationText(evidence: RoundSummaryEvidence): string {
  const { id, kind, numerator, denominator, percent } = evidence;
  const roundedToLimit =
    (percent === 0 && numerator > 0) || (percent === 100 && numerator < denominator);
  const result = `(${percent}%${roundedToLimit ? ", rounded" : ""}).`;

  switch (kind) {
    case "initial_accuracy":
      return `${numerator} of ${denominator} scored initial responses across the Round were correct ${result}`;
    case "question_accuracy":
      return `${numerator} of ${denominator} responses to question ${id.slice("question-".length)} were correct ${result}`;
    case "linked_recovery":
    case "revote_recovery": {
      const followUp = kind === "linked_recovery" ? "linked recheck" : "revote";
      return `${numerator} of the ${denominator} participants who answered the original question incorrectly and also answered the ${followUp} were correct on the ${followUp} ${result}`;
    }
  }
}

function nextStepText(evidence: RoundSummaryEvidence): string {
  switch (evidence.kind) {
    case "initial_accuracy":
      return "Review the initial accuracy results and consider which concept to check again.";
    case "question_accuracy":
      return `Review the results for question ${evidence.id.slice("question-".length)} and consider checking the same concept again.`;
    case "linked_recovery":
      return "Review the linked recheck results and consider checking the same concept again.";
    case "revote_recovery":
      return "Review the revote results and consider checking the same concept again.";
  }
}

/** Materialize parsed model selections against the approved evidence snapshot. */
export function materializeRoundSummaryDraft(raw: unknown, approved: RoundSummaryBoundEvidence) {
  const { binding, evidence } = approved;
  const { observations, nextSteps } = resolveRoundSummarySelection(raw, evidence);

  return {
    purpose: "private_review" as const,
    binding,
    evidence,
    observations: observations.map(({ evidenceId, index, row }) => ({
      evidenceId,
      evidencePointer: `/evidence/${index}`,
      evidenceRevision: binding.evidenceRevision,
      text: observationText(row),
    })),
    nextSteps: nextSteps.map(({ evidenceId, index, row, action }) => ({
      evidenceId,
      evidencePointer: `/evidence/${index}`,
      evidenceRevision: binding.evidenceRevision,
      action,
      text: nextStepText(row),
    })),
  };
}
