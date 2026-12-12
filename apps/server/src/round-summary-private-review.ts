import type { RoundSummaryDraftReviewInput, RoundSummaryDraftSelection } from "@openround/db";
import { z } from "zod";
import type { RoundSummaryBoundEvidence } from "./round-summary-assistance-binding.js";
import {
  materializeRoundSummaryDraft,
  RoundSummaryUnsupportedEvidenceError,
} from "./round-summary-assistance-draft.js";

const ReviewRow = z.strictObject({ evidenceId: z.string().min(1).max(32), hidden: z.boolean() });

export const RoundSummaryDraftReviewInputSchema = z.strictObject({
  expectedRevision: z.number().int().min(0).max(2_147_483_646),
  state: z.enum(["editing", "approved"]),
  observations: z.array(ReviewRow).min(1).max(3),
  nextSteps: z.array(ReviewRow).max(2),
});

/** Regenerate the edited wording and citations from the same approved numeric evidence. */
export function materializeRoundSummaryDraftReview(
  choices: Pick<RoundSummaryDraftReviewInput, "state" | "observations" | "nextSteps">,
  original: RoundSummaryDraftSelection,
  bound: RoundSummaryBoundEvidence,
) {
  const { state, observations, nextSteps } = choices;
  const visible = new Set(observations.filter((row) => !row.hidden).map((row) => row.evidenceId));
  if (
    observations.length !== original.observations.length ||
    nextSteps.length !== original.nextSteps.length ||
    (state === "approved" && visible.size === 0) ||
    nextSteps.some(({ hidden, evidenceId }) => !hidden && !visible.has(evidenceId))
  )
    throw new RoundSummaryUnsupportedEvidenceError();

  const observationDraft = materializeRoundSummaryDraft(
    { observations: observations.map(({ evidenceId }) => evidenceId), nextSteps: [] },
    bound,
  );
  // Hidden next steps may retain the evidence from an observation the facilitator corrected.
  // Render those steps against their own approved rows while enforcing visibility above.
  const stepDraft = nextSteps.length
    ? materializeRoundSummaryDraft(
        {
          observations: nextSteps.map(({ evidenceId }) => evidenceId),
          nextSteps: nextSteps.map(({ evidenceId }) => ({
            evidenceId,
            action: "review_and_recheck",
          })),
        },
        bound,
      )
    : null;

  return {
    observations: observationDraft.observations.map((row, index) => ({
      ...row,
      hidden: observations[index]!.hidden,
    })),
    nextSteps:
      stepDraft?.nextSteps.map((row, index) => ({
        ...row,
        hidden: nextSteps[index]!.hidden,
      })) ?? [],
  };
}
