import {
  getRoundBriefCreatorBySession,
  type CreatorContext,
  type Repository,
  type RoundBriefJobIdentity,
} from "@openround/db";
import { resolveEffectiveCreator } from "./auth.js";
import type { AppConfig } from "./config.js";
import { resolveWorkspaceFeatures } from "./feature-policy.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

export function canEditRoundBrief(creator: CreatorContext) {
  return creator.role === "owner" || creator.role === "editor";
}

async function roundBriefBuilderAuthorization(
  repository: Repository,
  config: AppConfig,
  { workspaceId, plan }: CreatorContext,
) {
  const [restricted, features] = await Promise.all([
    workspaceOrganizationRestricted(repository, workspaceId),
    resolveWorkspaceFeatures(repository, config, workspaceId, plan),
  ]);
  return !restricted && features.enabled("builderV2")
    ? { featurePolicyRevision: features.policyRevision }
    : null;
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
