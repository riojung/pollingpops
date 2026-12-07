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
        featurePolicyRevision: features.policyRevision,
      }
    : null;
}

async function roundBriefBuilderAuthorization(
  repository: Repository,
  config: AppConfig,
  creator: CreatorContext,
) {
  const access = await roundBriefWorkspaceAccess(repository, config, creator);
  return access?.builderEnabled ? { featurePolicyRevision: access.featurePolicyRevision } : null;
}

export async function roundBriefWorkspaceEligible(
  repository: Repository,
  config: AppConfig,
  creator: CreatorContext,
) {
  return Boolean(await roundBriefBuilderAuthorization(repository, config, creator));
}

export async function roundBriefSessionAuthorization(
  repository: Repository,
  config: AppConfig,
  identity: Omit<RoundBriefJobIdentity, "id"> & { sessionId: string; now: Date },
) {
  const recorded = await getRoundBriefCreatorBySession(repository, identity);
  if (!recorded) return null;
  const creator = await resolveEffectiveCreator(repository, config, recorded);
  return canEditRoundBrief(creator)
    ? roundBriefBuilderAuthorization(repository, config, creator)
    : null;
}

export type RoundBriefResultServices = {
  repository: Repository;
  config: AppConfig;
  generationDecision: (workspaceId: string) => Promise<AuthoringAiGenerationDecision>;
};

type RoundBriefResultAccess =
  { state: "readable"; job: RoundBriefJobState } | { state: "missing" | "denied" | "paused" };

export async function readRoundBriefReadyResult(
  { repository, config, generationDecision }: RoundBriefResultServices,
  jobs: RoundBriefJobRepository,
  job: RoundBriefJob,
  session: { sessionId: string; workspaceId: string | null } | null,
): Promise<RoundBriefResultAccess> {
  const { sessionId, actorId, workspaceId } = job;
  if (session?.sessionId !== sessionId || session.workspaceId !== workspaceId)
    return { state: "missing" };
  const identity = { sessionId, actorId, workspaceId };
  if (
    !localRoundBriefProvider(config) ||
    !(await roundBriefSessionAuthorization(repository, config, { ...identity, now: new Date() }))
  )
    return { state: "denied" };

  const decision = await generationDecision(workspaceId);
  // The result may have expired or been canceled while we read the policy.
  const current = await jobs.get(job, new Date());
  if (!current) return { state: "missing" };
  const dispatch = await readRoundBriefDispatchState(repository, { ...identity, now: new Date() });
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
