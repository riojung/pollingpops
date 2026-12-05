import {
  getRoundBriefCreatorBySession,
  type CreatorContext,
  type Repository,
  type RoundBriefJobIdentity,
} from "@openround/db";
import { resolveEffectiveCreator } from "./auth.js";
import type { AppConfig } from "./config.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

export function canEditRoundBrief(creator: CreatorContext) {
  return creator.role === "owner" || creator.role === "editor";
}

export async function roundBriefWorkspaceEligible(
  repository: Repository,
  config: AppConfig,
  { workspaceId, plan }: CreatorContext,
) {
  const [restricted, builderEnabled] = await Promise.all([
    workspaceOrganizationRestricted(repository, workspaceId),
    workspaceFeatureEnabled(repository, config, workspaceId, "builderV2", plan),
  ]);
  return !restricted && builderEnabled;
}

export async function roundBriefSessionAccess(
  repository: Repository,
  config: AppConfig,
  identity: Omit<RoundBriefJobIdentity, "id"> & { sessionId: string; now: Date },
) {
  const recorded = await getRoundBriefCreatorBySession(repository, identity);
  if (!recorded) return "identity_changed";
  const creator = await resolveEffectiveCreator(repository, config, recorded);
  return canEditRoundBrief(creator) &&
    (await roundBriefWorkspaceEligible(repository, config, creator))
    ? "allowed"
    : "unavailable";
}
