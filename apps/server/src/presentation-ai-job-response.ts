import {
  PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
  PRESENTATION_AI_JOB_CONTRACT_MEDIA_TYPE,
  presentationProposalV1Content,
} from "@openround/contracts";

export function acceptsPresentationAiJobMediaType(accept: string | undefined, mediaType: string) {
  return (accept ?? "").split(",").some((entry) => {
    const [type, ...params] = entry
      .toLowerCase()
      .split(";")
      .map((part) => part.trim());
    if (type !== mediaType) return false;
    const quality = params.find((part) => part.startsWith("q="));
    if (quality === undefined) return true;
    const weight = Number(quality.slice(2));
    return weight > 0 && weight <= 1;
  });
}

export function presentationAiJobResponse<
  Job extends {
    canceledAt?: string;
    requestContract?: unknown;
    proposal: { modelVersion?: string } | null;
  },
>(job: Job, accept: string | undefined): Job {
  const acceptedTypes = accept?.split(",").map((type) => type.trim().toLowerCase());
  if (acceptedTypes?.includes(PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE)) return job;

  // Earlier editors validate strict shapes for both the job and the nested proposal.
  const legacyJob = { ...job };
  delete legacyJob.canceledAt;
  if (acceptedTypes?.includes(PRESENTATION_AI_JOB_CONTRACT_MEDIA_TYPE)) return legacyJob;

  delete legacyJob.requestContract;
  if (job.proposal) legacyJob.proposal = presentationProposalV1Content(job.proposal);
  return legacyJob;
}
