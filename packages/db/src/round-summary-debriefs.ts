import { RoundDebriefNotesSchema } from "@openround/contracts";
import type { PoolClient } from "pg";
import type { RoundSummaryApprovalRecord } from "./round-summary-approvals.js";

export type RoundSummaryDebriefInput = {
  expectedRevision: number;
  observation: string;
  nextAction: string;
};

export type RoundSummaryDebriefRecord = Omit<RoundSummaryDebriefInput, "expectedRevision"> & {
  revision: number;
  updatedAt: Date;
};

export type RoundSummaryDebrief = {
  approval: RoundSummaryApprovalRecord;
  debrief: RoundSummaryDebriefRecord;
};

export type SaveRoundSummaryDebriefResult =
  | ({ status: "saved" } & RoundSummaryDebrief)
  | { status: "conflict"; approval: RoundSummaryApprovalRecord };

export function parseDebriefInput(
  input: RoundSummaryDebriefInput,
): RoundSummaryDebriefInput | null {
  const { expectedRevision, observation, nextAction } = input;
  if (
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision >= 2_147_483_647
  )
    return null;
  const notes = RoundDebriefNotesSchema.safeParse({ observation, nextAction });
  return notes.success ? { expectedRevision, ...notes.data } : null;
}

export function debriefEvidenceIsEligible({ evidenceIds }: RoundSummaryApprovalRecord) {
  return evidenceIds.length === 1 && /^(question|recovery)-[1-9][0-9]{0,2}$/.test(evidenceIds[0]!);
}

export function replayedDebrief(
  input: RoundSummaryDebriefInput,
  current: RoundSummaryDebriefRecord,
) {
  return (
    current.revision === input.expectedRevision + 1 &&
    current.observation === input.observation &&
    current.nextAction === input.nextAction
  );
}

export type DebriefRow = {
  revision: number;
  observation: string;
  next_action: string;
  updated_at: Date;
};

export function mapDebrief(row: DebriefRow): RoundSummaryDebriefRecord {
  return {
    revision: row.revision,
    observation: row.observation,
    nextAction: row.next_action,
    updatedAt: row.updated_at,
  };
}

export async function writePostgresDebrief(
  client: PoolClient,
  approval: RoundSummaryApprovalRecord,
  { expectedRevision, observation, nextAction }: RoundSummaryDebriefInput,
  now: Date,
) {
  const result =
    expectedRevision === 0
      ? await client.query<DebriefRow>(
          `INSERT INTO round_summary_debriefs
             (approval_id, workspace_id, actor_id, session_id, report_revision, disclosure_revision,
              revision, observation, next_action, updated_at)
           SELECT id, workspace_id, actor_id, session_id, report_revision, disclosure_revision,
                  1, $2, $3, $4
           FROM round_summary_approvals
           WHERE id=$1 AND expires_at>greatest($4::timestamptz, clock_timestamp())
           ON CONFLICT DO NOTHING RETURNING revision, observation, next_action, updated_at`,
          [approval.id, observation, nextAction, now],
        )
      : await client.query<DebriefRow>(
          `UPDATE round_summary_debriefs
           SET revision=revision+1, observation=$3, next_action=$4, updated_at=greatest(updated_at,$5)
           WHERE approval_id=$1 AND revision=$2 RETURNING revision, observation, next_action, updated_at`,
          [approval.id, expectedRevision, observation, nextAction, now],
        );
  return result.rows[0] ? mapDebrief(result.rows[0]) : null;
}
