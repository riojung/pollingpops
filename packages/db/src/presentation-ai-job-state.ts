import type { PoolClient } from "pg";

export function canCancelPresentationAiJob(status: string): boolean {
  return status === "pending" || status === "processing" || status === "ready";
}

export type PresentationAiActiveClaim = {
  jobId: string;
  attempt: number;
  leaseToken: string;
  now: Date;
};

export async function hasActivePostgresPresentationAiClaim(
  client: PoolClient,
  table:
    | "presentation_assistance_jobs"
    | "presentation_text_assistance_jobs"
    | "presentation_question_suggestions_jobs",
  { jobId, attempt, leaseToken, now }: PresentationAiActiveClaim,
): Promise<boolean> {
  const result = await client.query(
    `SELECT 1 FROM ${table} WHERE id=$1 AND status='processing' AND attempts=$2
      AND lease_token=$3 AND lease_until>$4 AND expires_at>$4`,
    [jobId, attempt, leaseToken, now],
  );
  return result.rowCount === 1;
}
