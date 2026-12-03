import {
  PRESENTATION_AI_JOB_CONTRACT_MEDIA_TYPE,
  presentationProposalV1Content,
} from "@openround/contracts";

export function presentationAiJobResponse<
  Job extends { requestContract?: unknown; proposal: { modelVersion?: string } | null },
>(job: Job, accept: string | undefined): Job {
  if (
    accept
      ?.split(",")
      .some((type) => type.trim().toLowerCase() === PRESENTATION_AI_JOB_CONTRACT_MEDIA_TYPE)
  )
    return job;

  // Earlier editors validate strict v1 shapes for both the job and the nested proposal.
  const legacyJob = { ...job };
  delete legacyJob.requestContract;
  if (job.proposal) legacyJob.proposal = presentationProposalV1Content(job.proposal);
  return legacyJob;
}
