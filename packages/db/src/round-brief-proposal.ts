import { createHash } from "node:crypto";
import {
  RoundBriefCatalogRefsSchema,
  RoundQuestionProposalSchema,
  type RoundBriefCatalogRefs,
  type RoundBriefGeneration,
  type RoundQuestionProposal,
} from "@openround/contracts";
import type { RoundBriefDispatchState } from "./authoring-ai-registry.js";
import { RoundImportError } from "./round-imports.js";

export const roundBriefJobExtension = "round_brief_jobs";

export const roundBriefExperiencesEnabledSql = `coalesce((
  SELECT round_experiences_enabled FROM operational_settings WHERE id = 'global'
), true)`;

export const roundBriefFeaturePolicyRevisionSql = `coalesce((
  SELECT (data ->> 'revision')::bigint FROM platform_records
  WHERE kind = 'feature_policy' AND id = 'global'
), 0)`;

export interface RoundBriefProposalReview {
  catalog?: RoundBriefCatalogRefs;
}

export function roundBriefCatalogRoundDigest(
  workspaceId: string,
  { id, revision }: { id: string; revision: number },
  { title, description }: { title: string; description: string },
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "round-brief-round-v1",
        workspaceId,
        { id, revision },
        { title, description },
      ]),
    )
    .digest("hex");
}

export function roundQuestionProposalRevision(proposal: RoundQuestionProposal): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "round-question-proposal-review-v1",
        RoundQuestionProposalSchema.parse(proposal),
      ]),
    )
    .digest("hex");
}

export function assertReviewedRoundBriefProposal(
  {
    output,
    proposalReview,
  }: {
    output: RoundBriefGeneration | null;
    proposalReview?: RoundBriefProposalReview | null;
  },
  proposalRevision: string,
): RoundBriefProposalReview {
  const catalog = RoundBriefCatalogRefsSchema.optional().safeParse(proposalReview?.catalog);
  if (
    !proposalReview ||
    typeof proposalReview !== "object" ||
    Array.isArray(proposalReview) ||
    !catalog.success ||
    !output?.proposal ||
    roundQuestionProposalRevision(output.proposal) !== proposalRevision
  )
    throw new RoundImportError("ROUND_PROPOSAL_UNAVAILABLE");
  return { catalog: catalog.data };
}

export function assertRoundBriefProposalDispatchAllowed(state: RoundBriefDispatchState) {
  if (state === "paused") throw new RoundImportError("ROUND_PROPOSAL_PAUSED");
  if (state === "unavailable") throw new RoundImportError("ROUND_PROPOSAL_ACCESS_DENIED");
  if (state === "identity_changed") throw new RoundImportError("ROUND_PROPOSAL_UNAVAILABLE");
}
