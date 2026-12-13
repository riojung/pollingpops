import type { PoolClient } from "pg";
import { lockPostgresAuthoringWorkspaceState } from "./authoring-workspace-state.js";
import { lockPresentationAssistanceActors } from "./presentation-assistance-identity.js";

export function canCancelPresentationAiJob(status: string): boolean {
  return status === "pending" || status === "processing" || status === "ready";
}

export type PresentationAiActiveClaim = {
  jobId: string;
  attempt: number;
  leaseToken: string;
  now: Date;
};

type PostgresPresentationAiJobTable =
  | "presentation_assistance_jobs"
  | "presentation_text_assistance_jobs"
  | "presentation_question_suggestions_jobs";

export async function getPostgresPresentationAiClaimCandidates(
  client: PoolClient,
  table: PostgresPresentationAiJobTable,
  now: Date,
) {
  const availableAt =
    table === "presentation_text_assistance_jobs"
      ? "job.available_at"
      : "COALESCE(job.localized_available_at,job.available_at)";
  const { rows } = await client.query<{
    id: string;
    workspace_id: string;
    presentation_id: string;
    created_by: string | null;
  }>(
    `SELECT job.id,job.workspace_id,job.presentation_id,job.created_by FROM ${table} job
       WHERE job.status IN('pending','processing') AND ${availableAt}<=$1
         AND (job.lease_until IS NULL OR job.lease_until<=$1) AND job.expires_at>$1
         AND NOT EXISTS (
           SELECT 1 FROM workspaces workspace JOIN organizations organization
             ON organization.id=workspace.organization_id
           WHERE workspace.id=job.workspace_id AND workspace.deletion_started_at IS NULL
             AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspace.id)
             AND organization.status<>'closed'
             AND (workspace.platform_status='suspended' OR organization.status='suspended')
         )
       ORDER BY job.created_at,job.id LIMIT 50`,
    [now],
  );
  return rows;
}

export async function lockPostgresPresentationAiEditors(
  client: PoolClient,
  input: { workspaceId: string; presentationId: string; actorId: string },
  exclusive = false,
  creatorIds: string[] = [],
): Promise<Set<string> | "suspended" | null> {
  // Match erasure's actor -> workspace/member -> presentation -> job lock order.
  // Lock requester and creators together before touching workspace rows.
  const actors = [...new Set([input.actorId, ...creatorIds])].sort();
  const activeActors = new Set(
    (await lockPresentationAssistanceActors(client, actors)).rows.map((row) => row.id),
  );
  if (!activeActors.has(input.actorId)) return null;
  const workspaceState = await lockPostgresAuthoringWorkspaceState(
    client,
    input.workspaceId,
    exclusive,
  );
  if (workspaceState === "suspended") return workspaceState;
  if (workspaceState !== "active") return null;
  const members = await client.query<{ user_id: string }>(
    "SELECT user_id FROM workspace_members WHERE workspace_id=$1 AND user_id=ANY($2::uuid[]) AND role IN('owner','editor') ORDER BY user_id FOR SHARE",
    [input.workspaceId, actors],
  );
  const permitted = new Set(
    members.rows.filter((row) => activeActors.has(row.user_id)).map((row) => row.user_id),
  );
  if (!permitted.has(input.actorId)) return null;
  const presentation = await client.query(
    "SELECT id FROM presentations WHERE workspace_id=$1 AND id=$2 AND status<>'archived' FOR SHARE",
    [input.workspaceId, input.presentationId],
  );
  return presentation.rowCount === 1 ? permitted : null;
}

export async function hasActivePostgresPresentationAiClaim(
  client: PoolClient,
  table: PostgresPresentationAiJobTable,
  { jobId, attempt, leaseToken, now }: PresentationAiActiveClaim,
): Promise<boolean> {
  const result = await client.query(
    `SELECT 1 FROM ${table} job
      JOIN users actor ON actor.id=job.created_by AND actor.deleted_at IS NULL
      JOIN workspace_members member ON member.workspace_id=job.workspace_id
        AND member.user_id=actor.id AND member.role IN('owner','editor')
      JOIN workspaces workspace ON workspace.id=job.workspace_id
        AND workspace.platform_status='active' AND workspace.deletion_started_at IS NULL
      JOIN organizations organization ON organization.id=workspace.organization_id
        AND organization.status='active'
      JOIN presentations presentation ON presentation.id=job.presentation_id
        AND presentation.workspace_id=job.workspace_id AND presentation.status<>'archived'
      WHERE job.id=$1 AND job.status='processing' AND job.attempts=$2
        AND job.lease_token=$3 AND job.lease_until IS NOT NULL
        AND least(job.lease_until,job.expires_at)>greatest($4::timestamptz,clock_timestamp())
        AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=job.workspace_id)`,
    [jobId, attempt, leaseToken, now],
  );
  return result.rowCount === 1;
}

export async function lockActivePostgresPresentationAiClaim(
  client: PoolClient,
  table: PostgresPresentationAiJobTable,
  { jobId, attempt, leaseToken, now }: PresentationAiActiveClaim,
) {
  // Read the clock after the job row is locked. Lock waits can outlast the original lease.
  const result = await client.query(
    `WITH locked_job AS MATERIALIZED (
       SELECT * FROM ${table}
       WHERE id=$1 AND status='processing' AND attempts=$2 AND lease_token=$3
       FOR UPDATE
     )
     SELECT * FROM locked_job WHERE lease_until IS NOT NULL
       AND least(lease_until,expires_at)>greatest($4::timestamptz,clock_timestamp())`,
    [jobId, attempt, leaseToken, now],
  );
  return result.rows[0];
}
