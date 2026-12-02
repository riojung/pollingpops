import {
  authoringAiOperations,
  WorkspaceAuthoringAiSettingsSchema,
  type AuthoringAiOperation,
  type WorkspaceAuthoringAiSettings,
} from "@openround/contracts";
import { fingerprintAuthoringAiProvider } from "@openround/control-plane";
import {
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  type Repository,
} from "@openround/db";
import type { AppConfig } from "./config.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";

type Decision = WorkspaceAuthoringAiSettings["operations"][AuthoringAiOperation];
export type AuthoringAiGenerationDecision = "allowed" | "paused" | "denied";
export const AUTHORING_AI_PAUSE_RETRY_MS = 5_000;

export function configuredAuthoringAiProviderArgs(config: AppConfig) {
  if (config.AUTHORING_AI_MODE !== "openai_compatible" || !config.AUTHORING_AI_ENDPOINT)
    return null;
  return [
    config.AUTHORING_AI_ENDPOINT,
    config.AUTHORING_AI_API_KEY,
    config.AUTHORING_AI_MODEL,
    config.AUTHORING_AI_PROVIDER_NAME,
  ] as const;
}

export function createAuthoringAiPolicy(
  repository: Repository,
  config: AppConfig,
  providers: Record<AuthoringAiOperation, boolean>,
) {
  const platform = createPlatformRepository(repository);
  const profile = config.AUTHORING_AI_PROVIDER_PROFILE;
  const registry = createAuthoringAiRegistryRepository(repository);
  const profileMatches =
    !profile ||
    (profile.endpoint === config.AUTHORING_AI_ENDPOINT &&
      profile.provider === config.AUTHORING_AI_PROVIDER_NAME &&
      profile.model === config.AUTHORING_AI_MODEL &&
      Boolean(profile.credentialRef) === Boolean(config.AUTHORING_AI_API_KEY));

  const fingerprint = profile && fingerprintAuthoringAiProvider(profile);

  function decision(
    operation: AuthoringAiOperation,
    disabled: AuthoringAiOperation[],
    paused: boolean,
    presentationsEnabled: boolean,
    deleting: boolean,
    registryApproved: boolean,
  ): Decision {
    if (disabled.includes(operation))
      return { enabled: false, available: false, reason: "workspace_disabled" };
    if (paused || profile?.status === "paused")
      return { enabled: true, available: false, reason: "operator_paused" };
    if (!providers[operation] || !profileMatches)
      return { enabled: true, available: false, reason: "provider_unavailable" };
    if (
      deleting ||
      (operation !== "round_source" && !presentationsEnabled) ||
      (profile && (!profile.structuredOutput || !profile.operations.includes(operation)))
    )
      return { enabled: true, available: false, reason: "operation_unavailable" };
    if (!registryApproved) return { enabled: true, available: false, reason: "operator_paused" };
    return { enabled: true, available: true };
  }

  async function approvalAllowsGeneration() {
    if (!config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL) return true;
    if (!profile || !profileMatches) return false;
    const row = await registry.get(profile.id, profile.revision);
    return row?.status === "approved" && row.fingerprint === fingerprint;
  }

  async function snapshot(workspaceId: string, includePresentation: boolean) {
    const [disabled, control, presentationsEnabled, deleting] = await Promise.all([
      repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId),
      platform.getWorkerControl("authoring"),
      includePresentation
        ? workspaceFeatureEnabled(repository, config, workspaceId, "presentations")
        : true,
      repository.workspaceDeletionStarted(workspaceId),
    ]);
    // Read approval last so a revocation during the other checks takes effect for this decision.
    const registryApproved = await approvalAllowsGeneration();
    return [
      disabled,
      Boolean(control?.paused),
      presentationsEnabled,
      deleting,
      registryApproved,
    ] as const;
  }

  async function resolve(operation: AuthoringAiOperation, workspaceId: string) {
    return decision(operation, ...(await snapshot(workspaceId, operation !== "round_source")));
  }

  return {
    async settings(workspaceId: string) {
      const state = await snapshot(workspaceId, true);
      return WorkspaceAuthoringAiSettingsSchema.parse({
        operations: Object.fromEntries(
          authoringAiOperations.map((operation) => [operation, decision(operation, ...state)]),
        ),
      });
    },
    canGenerate(operation: AuthoringAiOperation) {
      return async (workspaceId: string) => (await resolve(operation, workspaceId)).available;
    },
    generationDecision(operation: AuthoringAiOperation) {
      return async (workspaceId: string): Promise<AuthoringAiGenerationDecision> => {
        const current = await resolve(operation, workspaceId);
        if (current.available) return "allowed";
        return current.reason === "operator_paused" ? "paused" : "denied";
      };
    },
  };
}

export type AuthoringAiPolicy = ReturnType<typeof createAuthoringAiPolicy>;
