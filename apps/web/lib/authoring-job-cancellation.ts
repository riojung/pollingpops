import { PRESENTATION_AI_JOB_CANCELLATION_ACCEPT } from "@openround/contracts";
import { ApiClientError, type apiFetch } from "./api";

export const authoringApplyCanceled = Symbol("authoringApplyCanceled");
export const AUTHORING_APPLY_CANCELED_MESSAGE = "Proposal canceled.";

export async function requestAuthoringApply<T>(
  request: () => Promise<T>,
): Promise<T | typeof authoringApplyCanceled> {
  try {
    return await request();
  } catch (error) {
    // The apply endpoint checks the exact mutation receipt before returning this code.
    if (
      error instanceof ApiClientError &&
      error.status === 409 &&
      error.code === "AUTHORING_JOB_CANCELED"
    )
      return authoringApplyCanceled;
    throw error;
  }
}

type JobState = { status: string; canceledAt?: string | null };

export function canCancelAuthoringJob(job: JobState | null) {
  return Boolean(
    job &&
    !job.canceledAt &&
    (job.status === "pending" || job.status === "processing" || job.status === "ready"),
  );
}

export function canCancelPresentationAuthoringJob(
  job: JobState | null,
  busy: string | null,
  pendingApply: boolean,
) {
  // An explicit cancellation can replace a read, but an unresolved write must remain recoverable.
  return !pendingApply && (!busy || busy === "refresh") && canCancelAuthoringJob(job);
}

export function verifyAuthoringJobCancellation(job: unknown, id: string) {
  const result = job as (JobState & { id: string }) | null;
  if (
    result?.id !== id ||
    result.status !== "failed" ||
    typeof result.canceledAt !== "string" ||
    !Number.isFinite(Date.parse(result.canceledAt))
  )
    throw new Error("Cancellation could not be confirmed. Try again or refresh the proposal.");
}

export async function cancelPresentationAuthoringJob(
  request: typeof apiFetch,
  base: string,
  id: string,
  presentationId: string,
  signal: AbortSignal,
  accept = PRESENTATION_AI_JOB_CANCELLATION_ACCEPT,
) {
  const { job } = await request<{ job: unknown }>(
    `${base}/jobs/${encodeURIComponent(id)}/cancel?presentationId=${encodeURIComponent(presentationId)}`,
    { method: "POST", headers: { Accept: accept }, signal },
  );
  verifyAuthoringJobCancellation(job, id);
  return job;
}
