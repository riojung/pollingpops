import {
  getRoundBriefCreatorBySession,
  readRoundBriefDispatchState,
  type CreatorContext,
  type Repository,
  type RoundBriefJob,
  type RoundBriefJobIdentity,
  type RoundBriefJobRepository,
  type RoundBriefJobState,
} from "@openround/db";
import type { FastifyReply } from "fastify";
import { resolveEffectiveCreator } from "./auth.js";
import {
  AUTHORING_AI_PAUSE_RETRY_MS,
  type AuthoringAiGenerationDecision,
} from "./authoring-ai-policy.js";
import type { AppConfig } from "./config.js";
import { resolveWorkspaceFeatures } from "./feature-policy.js";
import { localRoundBriefProvider } from "./round-brief-generation.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

export function canEditRoundBrief(creator: CreatorContext) {
  return creator.role === "owner" || creator.role === "editor";
}

export async function roundBriefWorkspaceAccess(
  repository: Repository,
  config: AppConfig,
  { workspaceId, plan }: CreatorContext,
) {
  const [restricted, features] = await Promise.all([
    workspaceOrganizationRestricted(repository, workspaceId),
    resolveWorkspaceFeatures(repository, config, workspaceId, plan),
  ]);
  return !restricted
    ? {
        builderEnabled: features.enabled("builderV2"),
        presentationsEnabled: features.enabled("presentations"),
        featurePolicyRevision: features.policyRevision,
      }
    : null;
}

async function roundBriefBuilderAuthorization(
  repository: Repository,
  config: AppConfig,
  creator: CreatorContext,
  requirePresentations = false,
) {
  const access = await roundBriefWorkspaceAccess(repository, config, creator);
  return access?.builderEnabled && (!requirePresentations || access.presentationsEnabled)
    ? { featurePolicyRevision: access.featurePolicyRevision }
    : null;
}

export async function roundBriefWorkspaceEligible(
  repository: Repository,
  config: AppConfig,
  creator: CreatorContext,
  requirePresentations = false,
) {
  return Boolean(
    await roundBriefBuilderAuthorization(repository, config, creator, requirePresentations),
  );
}

export async function roundBriefSessionAuthorization(
  repository: Repository,
  config: AppConfig,
  identity: Omit<RoundBriefJobIdentity, "id"> & { sessionId: string; now: Date },
  requirePresentations = false,
) {
  const recorded = await getRoundBriefCreatorBySession(repository, identity);
  if (!recorded) return null;
  const creator = await resolveEffectiveCreator(repository, config, recorded);
  return canEditRoundBrief(creator)
    ? roundBriefBuilderAuthorization(repository, config, creator, requirePresentations)
    : null;
}

export type RoundBriefResultServices = {
  repository: Repository;
  config: AppConfig;
  generationDecision: (workspaceId: string) => Promise<AuthoringAiGenerationDecision>;
};

export async function roundBriefTurnGenerationDecision(
  {
    repository,
    generationDecision,
  }: Pick<RoundBriefResultServices, "repository" | "generationDecision">,
  workspaceId: string,
  sourcePresentation: boolean,
): Promise<AuthoringAiGenerationDecision> {
  if (
    sourcePresentation &&
    (await repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId)).includes(
      "presentation_outline",
    )
  )
    return "denied";
  return generationDecision(workspaceId);
}

type RoundBriefResultAccess =
  { state: "readable"; job: RoundBriefJobState } | { state: "missing" | "denied" | "paused" };

export async function readRoundBriefReadyResult(
  services: RoundBriefResultServices,
  jobs: RoundBriefJobRepository,
  job: RoundBriefJob,
  session: { sessionId: string; workspaceId: string | null } | null,
): Promise<RoundBriefResultAccess> {
  const { repository, config } = services;
  const { sessionId, actorId, workspaceId } = job;
  if (session?.sessionId !== sessionId || session.workspaceId !== workspaceId)
    return { state: "missing" };
  const identity = { sessionId, actorId, workspaceId };
  const sourcePresentation = Boolean(job.output?.presentationProposal);
  if (
    !localRoundBriefProvider(config) ||
    !(await roundBriefSessionAuthorization(
      repository,
      config,
      { ...identity, now: new Date() },
      sourcePresentation,
    ))
  )
    return { state: "denied" };

  const decision = await roundBriefTurnGenerationDecision(
    services,
    workspaceId,
    sourcePresentation,
  );
  // The result may have expired or been canceled while we read the policy.
  const current = await jobs.get(job, new Date());
  if (!current) return { state: "missing" };
  const dispatch = await readRoundBriefDispatchState(repository, {
    ...identity,
    now: new Date(),
    presentation: sourcePresentation,
  });
  if (dispatch === "identity_changed") return { state: "missing" };
  if (decision === "denied" || dispatch === "unavailable") return { state: "denied" };
  if (current.status === "ready" && (decision === "paused" || dispatch === "paused"))
    return { state: "paused" };
  return { state: "readable", job: current };
}

export function sendRoundBriefResultPaused(reply: FastifyReply) {
  return reply
    .header("retry-after", String(AUTHORING_AI_PAUSE_RETRY_MS / 1_000))
    .code(503)
    .send({
      error: {
        code: "ROUND_BRIEF_RESULT_PAUSED",
        message: "The Round brief result is temporarily unavailable",
        requestId: reply.request.id,
      },
    });
}
