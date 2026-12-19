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
import { featureResolver, resolveWorkspaceFeatures } from "./feature-policy.js";
import {
  assertRoundBriefStarterCurrent,
  privateTemplateUsesStyle,
  resolveRoundBriefCatalog,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";
import { readRoundBriefProvider } from "./managed-round-brief-provider.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

export function canEditRoundBrief(creator: CreatorContext) {
  return creator.role === "owner" || creator.role === "editor";
}

export type RoundBriefPurpose = "round" | "presentation" | "survey" | "board";

export async function roundBriefWorkspaceAccess(
  repository: Repository,
  config: AppConfig,
  { workspaceId, plan }: CreatorContext,
  requiresRoundExperiences = false,
) {
  const [restricted, features, runtime] = await Promise.all([
    workspaceOrganizationRestricted(repository, workspaceId),
    resolveWorkspaceFeatures(repository, config, workspaceId, plan),
    requiresRoundExperiences ? repository.getOperationalFeatures() : undefined,
  ]);
  return !restricted
    ? {
        builderEnabled: features.enabled("builderV2"),
        presentationsEnabled: features.enabled("presentations"),
        surveysEnabled: features.enabled("surveys"),
        boardsEnabled: features.enabled("ideaBoards"),
        roundExperiencesEnabled:
          features.enabled("roundExperiences") && runtime?.roundExperiences === true,
        featurePolicyRevision: features.policyRevision,
      }
    : null;
}

async function roundBriefBuilderAuthorization(
  repository: Repository,
  config: AppConfig,
  creator: CreatorContext,
  purpose: RoundBriefPurpose,
  requiresRoundExperiences = false,
) {
  const access = await roundBriefWorkspaceAccess(
    repository,
    config,
    creator,
    requiresRoundExperiences,
  );
  return access?.builderEnabled &&
    (!requiresRoundExperiences || access.roundExperiencesEnabled) &&
    (purpose !== "presentation" || access.presentationsEnabled) &&
    (purpose !== "survey" || access.surveysEnabled) &&
    (purpose !== "board" || access.boardsEnabled)
    ? { featurePolicyRevision: access.featurePolicyRevision }
    : null;
}

export async function roundBriefWorkspaceEligible(
  repository: Repository,
  config: AppConfig,
  creator: CreatorContext,
  purpose: RoundBriefPurpose = "round",
) {
  return Boolean(await roundBriefBuilderAuthorization(repository, config, creator, purpose));
}

export async function roundBriefSessionAuthorization(
  repository: Repository,
  config: AppConfig,
  identity: Omit<RoundBriefJobIdentity, "id"> & { sessionId: string; now: Date },
  purpose: RoundBriefPurpose = "round",
  requiresRoundExperiences = false,
) {
  const recorded = await getRoundBriefCreatorBySession(repository, identity);
  if (!recorded) return null;
  const creator = await resolveEffectiveCreator(repository, config, recorded);
  return canEditRoundBrief(creator)
    ? roundBriefBuilderAuthorization(repository, config, creator, purpose, requiresRoundExperiences)
    : null;
}

export type RoundBriefResultServices = {
  repository: Repository;
  config: AppConfig;
  generationDecision: (
    workspaceId: string,
    purpose?: RoundBriefPurpose,
  ) => Promise<AuthoringAiGenerationDecision>;
};

export async function roundBriefTurnGenerationDecision(
  {
    repository,
    generationDecision,
  }: Pick<RoundBriefResultServices, "repository" | "generationDecision">,
  workspaceId: string,
  purpose: RoundBriefPurpose,
): Promise<AuthoringAiGenerationDecision> {
  if (
    purpose === "presentation" &&
    (await repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId)).includes(
      "presentation_outline",
    )
  )
    return "denied";
  return generationDecision(workspaceId, purpose);
}

export async function roundBriefResultDecision(
  services: RoundBriefResultServices,
  workspaceId: string,
  purpose: RoundBriefPurpose,
): Promise<AuthoringAiGenerationDecision> {
  const { repository, config } = services;
  if (!(await readRoundBriefProvider(repository, config, purpose))) return "denied";
  return roundBriefTurnGenerationDecision(services, workspaceId, purpose);
}

type RoundBriefResultAccess =
  | { state: "readable"; job: RoundBriefJobState; featurePolicyRevision?: number }
  | { state: "missing" | "denied" | "paused" | "catalog_stale" };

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
  const purpose = job.output?.boardProposal
    ? "board"
    : job.output?.surveyProposal
      ? "survey"
      : job.output?.presentationProposal
        ? "presentation"
        : "round";
  if (purpose === "survey" || purpose === "board") {
    const decision = await roundBriefResultDecision(services, workspaceId, purpose);
    if (decision === "denied") return { state: "denied" };
    const access = await jobs.readReadyCitedProposal(
      { ...identity, id: job.id, communityMode: config.COMMUNITY_MODE, purpose },
      (plan, rules) => {
        const features = featureResolver(rules, config, plan, workspaceId);
        return (
          features.enabled("builderV2") &&
          features.enabled(purpose === "survey" ? "surveys" : "ideaBoards")
        );
      },
    );
    if (access.state !== "readable") return access;
    const starter = access.job.proposalReview?.catalog?.starter;
    try {
      if (starter) assertRoundBriefStarterCurrent(starter);
    } catch (error) {
      if (error instanceof RoundBriefCatalogStaleError) return { state: "missing" };
      throw error;
    }
    return access.job.status === "ready" && decision === "paused" ? { state: "paused" } : access;
  }
  const catalog = job.proposalReview?.catalog;
  const template = catalog?.privateTemplate;
  let catalogCurrent = true;
  if (template) {
    try {
      await resolveRoundBriefCatalog(repository, identity, catalog);
    } catch (error) {
      if (!(error instanceof RoundBriefCatalogStaleError)) throw error;
      catalogCurrent = false;
    }
  }
  // The template lookup can wait for a concurrent write. Sample session and policy afterward.
  const authorization = await roundBriefSessionAuthorization(
    repository,
    config,
    { ...identity, now: new Date() },
    purpose,
    privateTemplateUsesStyle(template),
  );
  if (!authorization) return { state: "denied" };

  const decision = await roundBriefResultDecision(services, workspaceId, purpose);
  // The result may have expired or been canceled while we read the policy.
  const current = await jobs.get(job, new Date());
  if (!current) return { state: "missing" };
  const dispatch = await readRoundBriefDispatchState(repository, {
    ...identity,
    now: new Date(),
    presentation: purpose === "presentation",
  });
  if (dispatch === "identity_changed") return { state: "missing" };
  if (decision === "denied" || dispatch === "unavailable") return { state: "denied" };
  if (current.status === "ready" && (decision === "paused" || dispatch === "paused"))
    return { state: "paused" };
  if (current.status === "ready" && !catalogCurrent) return { state: "catalog_stale" };
  return {
    state: "readable",
    job: current,
    featurePolicyRevision: authorization.featurePolicyRevision,
  };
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
