import type { PoolClient } from "pg";
import type { RoundSummaryApprovalRecord } from "./round-summary-approvals.js";

type ReviewedEvidence = { evidenceId: string; hidden: boolean };

type ReviewSelection = {
  state: "editing" | "approved";
  observations: ReviewedEvidence[];
  nextSteps: ReviewedEvidence[];
};

export type RoundSummaryDraftReviewInput = ReviewSelection & { expectedRevision: number };

export type RoundSummaryDraftReviewRecord = ReviewSelection & { revision: number; updatedAt: Date };

export type RoundSummaryDraftReview = {
  approval: RoundSummaryApprovalRecord;
  review: RoundSummaryDraftReviewRecord | null;
};

export type SaveRoundSummaryDraftReviewResult =
  | { status: "saved"; approval: RoundSummaryApprovalRecord; review: RoundSummaryDraftReviewRecord }
  | { status: "conflict" };

export function copyDraftReviewInput(
  input: RoundSummaryDraftReviewInput,
): RoundSummaryDraftReviewInput {
  return {
    expectedRevision: input.expectedRevision,
    state: input.state,
    observations: input.observations.map(({ evidenceId, hidden }) => ({ evidenceId, hidden })),
    nextSteps: input.nextSteps.map(({ evidenceId, hidden }) => ({ evidenceId, hidden })),
  };
}

export function validDraftReview(
  input: RoundSummaryDraftReviewInput,
  approval: RoundSummaryApprovalRecord,
) {
  const draft = approval.draft?.selection;
  const observations = new Map(
    input.observations.map(({ evidenceId, hidden }) => [evidenceId, hidden]),
  );
  return (
    draft &&
    Number.isInteger(input.expectedRevision) &&
    input.expectedRevision >= 0 &&
    input.expectedRevision < 2_147_483_647 &&
    (input.state === "editing" || input.state === "approved") &&
    input.observations.length === draft.observations.length &&
    observations.size === input.observations.length &&
    input.observations.every(
      ({ evidenceId, hidden }) =>
        approval.evidenceIds.includes(evidenceId) && typeof hidden === "boolean",
    ) &&
    input.nextSteps.length === draft.nextSteps.length &&
    new Set(input.nextSteps.map(({ evidenceId }) => evidenceId)).size === input.nextSteps.length &&
    input.nextSteps.every(
      ({ evidenceId, hidden }) =>
        typeof hidden === "boolean" &&
        approval.evidenceIds.includes(evidenceId) &&
        (hidden || observations.get(evidenceId) === false),
    ) &&
    (input.state === "editing" || input.observations.some(({ hidden }) => !hidden))
  );
}

function sameReviewedEvidence(left: ReviewedEvidence[], right: ReviewedEvidence[]) {
  return (
    left.length === right.length &&
    left.every(
      ({ evidenceId, hidden }, index) =>
        evidenceId === right[index]?.evidenceId && hidden === right[index]?.hidden,
    )
  );
}

export function replayedDraftReview(
  input: RoundSummaryDraftReviewInput,
  current: RoundSummaryDraftReviewRecord,
) {
  return (
    current.revision === input.expectedRevision + 1 &&
    current.state === input.state &&
    sameReviewedEvidence(current.observations, input.observations) &&
    sameReviewedEvidence(current.nextSteps, input.nextSteps)
  );
}

type ReviewRow = {
  revision: number;
  state: ReviewSelection["state"];
  observation_ids: string[];
  hidden_observation_ids: string[];
  next_step_ids: string[];
  hidden_next_step_ids: string[];
  updated_at: Date;
};

function mapReview(row: ReviewRow): RoundSummaryDraftReviewRecord {
  return {
    revision: row.revision,
    state: row.state,
    observations: row.observation_ids.map((evidenceId) => ({
      evidenceId,
      hidden: row.hidden_observation_ids.includes(evidenceId),
    })),
    nextSteps: row.next_step_ids.map((evidenceId) => ({
      evidenceId,
      hidden: row.hidden_next_step_ids.includes(evidenceId),
    })),
    updatedAt: row.updated_at,
  };
}

export async function scopePostgresDraftReview(
  client: PoolClient,
  approval: RoundSummaryApprovalRecord,
) {
  await client.query(
    `SELECT set_config('app.round_summary_review_approval_id',$1,true),
            set_config('app.round_summary_review_session_id',$2,true)`,
    [approval.id, approval.sessionId],
  );
}

export async function readPostgresDraftReview(client: PoolClient, approvalId: string) {
  const result = await client.query<ReviewRow>(
    "SELECT * FROM round_summary_draft_reviews WHERE approval_id=$1",
    [approvalId],
  );
  return result.rows[0] ? mapReview(result.rows[0]) : null;
}

export async function writePostgresDraftReview(
  client: PoolClient,
  approval: RoundSummaryApprovalRecord,
  input: RoundSummaryDraftReviewInput,
  now: Date,
) {
  const fields = [
    approval.id,
    input.expectedRevision,
    input.state,
    input.observations.map(({ evidenceId }) => evidenceId),
    input.observations.filter(({ hidden }) => hidden).map(({ evidenceId }) => evidenceId),
    input.nextSteps.map(({ evidenceId }) => evidenceId),
    input.nextSteps.filter(({ hidden }) => hidden).map(({ evidenceId }) => evidenceId),
    now,
  ];
  const result =
    input.expectedRevision === 0
      ? await client.query<ReviewRow>(
          `INSERT INTO round_summary_draft_reviews
             (approval_id, revision, state, observation_ids, hidden_observation_ids, next_step_ids,
              hidden_next_step_ids, updated_at)
           SELECT approval.id, $2::integer + 1, $3::text, $4::text[], $5::text[], $6::text[],
                  $7::text[], $8::timestamptz
           FROM round_summary_approvals approval
           WHERE approval.id=$1 AND approval.expires_at>greatest($8::timestamptz, clock_timestamp())
           ON CONFLICT (approval_id) DO NOTHING RETURNING *`,
          fields,
        )
      : await client.query<ReviewRow>(
          `UPDATE round_summary_draft_reviews SET revision=revision+1, state=$3,
             observation_ids=$4, hidden_observation_ids=$5, next_step_ids=$6,
             hidden_next_step_ids=$7, updated_at=greatest(updated_at,$8)
           WHERE approval_id=$1 AND revision=$2 AND state='editing' RETURNING *`,
          fields,
        );
  return result.rows[0] ? mapReview(result.rows[0]) : null;
}
