import {
  PresentationTextLanguageSchema,
  SourceAuthoringJobRequestV1Schema,
} from "@openround/contracts";
import {
  AuthoringJobRequestConflictError,
  AuthoringJobUnavailableError,
  type AuditInput,
  type AuthoringJobRecord,
  type AuthoringJobRequestIdentity,
  type AuthoringRoundApplyIdentity,
  type AuthoringRoundApplyResult,
  type QuizRecord,
} from "./types.js";

export const authoringJobSourceAccessLost = "The source author is no longer available";

export function authoringJobAdmissionAudit(job: AuthoringJobRecord, requestId: string): AuditInput {
  return {
    workspaceId: job.workspaceId,
    actorId: job.createdBy,
    action: "authoring.job.create",
    targetType: "authoring_job",
    targetId: job.id,
    requestId,
    metadata: { sourceType: job.sourceType },
  };
}

export function authoringRoundApplyAudit(
  jobId: string,
  quiz: QuizRecord,
  requestId: string,
): AuditInput {
  return {
    workspaceId: quiz.workspaceId,
    actorId: quiz.lastEditedBy ?? null,
    action: "authoring.job.apply",
    targetType: "quiz",
    targetId: quiz.id,
    requestId,
    metadata: { authoringJobId: jobId },
  };
}

export function parseAuthoringJobAdmission(input: AuthoringJobRecord) {
  const requestContract = input.requestContract
    ? SourceAuthoringJobRequestV1Schema.parse(input.requestContract)
    : null;
  const outputLocale = PresentationTextLanguageSchema.nullish().parse(input.outputLocale) ?? null;
  if (
    (requestContract && requestContract.sourceDigest !== input.sourceDigest) ||
    (outputLocale && !requestContract)
  )
    throw new AuthoringJobRequestConflictError();
  return { requestContract, outputLocale };
}

export function matchAuthoringJobRequest(
  input: AuthoringJobRequestIdentity,
  prior: AuthoringJobRecord | null,
  now: Date,
) {
  if (!prior || prior.expiresAt <= now) throw new AuthoringJobUnavailableError();
  const request = SourceAuthoringJobRequestV1Schema.parse(input.requestContract);
  if (
    prior.createdBy !== input.createdBy ||
    prior.sourceType !== input.sourceType ||
    prior.sourceName !== input.sourceName ||
    prior.sourceMimeType !== input.sourceMimeType ||
    prior.sourceDigest !== input.sourceDigest ||
    prior.requestContract?.requestId !== request.requestId ||
    prior.requestContract.operation !== request.operation ||
    prior.requestContract.destination !== request.destination ||
    prior.requestContract.sourceDigest !== request.sourceDigest ||
    prior.requestContract.inputLocale !== request.inputLocale ||
    (prior.outputLocale ?? null) !== (input.outputLocale ?? null)
  )
    throw new AuthoringJobRequestConflictError();
  return prior;
}

export function authoringRoundApplyResult(
  input: AuthoringRoundApplyIdentity,
  quiz: QuizRecord | null,
): AuthoringRoundApplyResult {
  if (!quiz) throw new AuthoringJobUnavailableError();
  return {
    quiz,
    receipt: {
      schemaVersion: 1,
      mutationId: input.mutationId,
      jobId: input.jobId,
      destination: "round",
      artifactId: quiz.id,
    },
  };
}
