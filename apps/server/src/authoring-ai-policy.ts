import {
  authoringAiOperations,
  WorkspaceAuthoringAiSettingsSchema,
  type AuthoringAiOperation,
  type WorkspaceAuthoringAiSettings,
} from "@openround/contracts";
import {
  fingerprintAuthoringAiProvider,
  resolveAuthoringAiCredential,
} from "@openround/control-plane";
import { createAuthoringAiRegistryRepository, type Repository } from "@openround/db";
import type { AppConfig } from "./config.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";

type Decision = WorkspaceAuthoringAiSettings["operations"][AuthoringAiOperation];
type Route = "primary" | "fallback";
type Resolution = Decision & { route?: Route };
export type AuthoringAiGenerationDecision = "allowed" | "paused" | "denied";
export type AuthoringAiWorkerDecision<Provider> =
  AuthoringAiGenerationDecision | { provider: Provider };
export const AUTHORING_AI_PAUSE_RETRY_MS = 5_000;

type ProviderArguments = readonly [
  endpoint: string,
  apiKey: string | undefined,
  model: string,
  provider: string,
  qualifiedModelVersion?: string,
];

export function configuredAuthoringAiProviderArgs(config: AppConfig): ProviderArguments | null {
  if (config.AUTHORING_AI_MODE !== "openai_compatible" || !config.AUTHORING_AI_ENDPOINT)
    return null;
  const profile = config.AUTHORING_AI_PROVIDER_PROFILE;
  const apiKey = profile
    ? resolveAuthoringAiCredential(
        profile,
        config.AUTHORING_AI_CREDENTIALS,
        config.AUTHORING_AI_API_KEY,
      )?.apiKey
    : config.AUTHORING_AI_API_KEY;
  const args = [
    config.AUTHORING_AI_ENDPOINT,
    apiKey,
    config.AUTHORING_AI_MODEL,
    config.AUTHORING_AI_PROVIDER_NAME,
  ] as const;
  return config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL && profile
    ? [...args, profile.modelVersion]
    : args;
}

export function configuredAuthoringAiFallbackArgs(config: AppConfig): ProviderArguments | null {
  const profile = config.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE;
  if (
    config.AUTHORING_AI_MODE !== "openai_compatible" ||
    !config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL ||
    !profile
  )
    return null;
  const credential = resolveAuthoringAiCredential(profile, config.AUTHORING_AI_CREDENTIALS);
  return credential
    ? [profile.endpoint, credential.apiKey, profile.model, profile.provider, profile.modelVersion]
    : null;
}

export function createAuthoringAiPolicy(
  repository: Repository,
  config: AppConfig,
  providers: Record<AuthoringAiOperation, boolean>,
  fallbackProviders?: Record<AuthoringAiOperation, boolean>,
) {
  const registry = createAuthoringAiRegistryRepository(repository);
  const primary = config.AUTHORING_AI_PROVIDER_PROFILE;
  const standby = config.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE;
  const primaryMatches =
    !primary ||
    (primary.endpoint === config.AUTHORING_AI_ENDPOINT &&
      primary.provider === config.AUTHORING_AI_PROVIDER_NAME &&
      primary.model === config.AUTHORING_AI_MODEL);
  const primaryCredentialMatches =
    !primary ||
    ((Boolean(primary.credentialRef) || !config.AUTHORING_AI_API_KEY) &&
      Boolean(
        resolveAuthoringAiCredential(
          primary,
          config.AUTHORING_AI_CREDENTIALS,
          config.AUTHORING_AI_API_KEY,
        ),
      ));
  const standbyAvailable = !!configuredAuthoringAiFallbackArgs(config);
  const approvalRequired = config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL;
  const candidates = {
    primary:
      approvalRequired && primaryCredentialMatches && primary
        ? {
            id: primary.id,
            revision: primary.revision,
            fingerprint: fingerprintAuthoringAiProvider(primary),
          }
        : undefined,
    fallback:
      standbyAvailable && standby?.status === "active"
        ? {
            id: standby.id,
            revision: standby.revision,
            fingerprint: fingerprintAuthoringAiProvider(standby),
          }
        : undefined,
  };

  async function snapshot(workspaceId: string, includePresentation: boolean) {
    const [disabled, presentationsEnabled, deleting] = await Promise.all([
      repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId),
      includePresentation
        ? workspaceFeatureEnabled(repository, config, workspaceId, "presentations")
        : true,
      repository.workspaceDeletionStarted(workspaceId),
    ]);
    // Sample operator pause and registry approval together as the final database read.
    const dispatch = await registry.getDispatchState(candidates);
    return {
      disabled,
      presentationsEnabled,
      deleting,
      ...dispatch,
    };
  }

  function select(
    operation: AuthoringAiOperation,
    {
      disabled,
      paused,
      presentationsEnabled,
      deleting,
      primaryApproved,
      fallbackApproved,
    }: Awaited<ReturnType<typeof snapshot>>,
  ): Resolution {
    if (disabled.includes(operation))
      return { enabled: false, available: false, reason: "workspace_disabled" };
    if (paused || primary?.status === "paused")
      return { enabled: true, available: false, reason: "operator_paused" };
    if (!providers[operation] || !primaryMatches)
      return { enabled: true, available: false, reason: "provider_unavailable" };
    if (
      deleting ||
      (operation !== "round_source" && !presentationsEnabled) ||
      (primary && (!primary.structuredOutput || !primary.operations.includes(operation)))
    )
      return { enabled: true, available: false, reason: "operation_unavailable" };

    if (primaryCredentialMatches && (!approvalRequired || primaryApproved))
      return { enabled: true, available: true, route: "primary" };

    const standbySupportsOperation =
      standbyAvailable &&
      (fallbackProviders?.[operation] ?? true) &&
      standby?.structuredOutput &&
      standby.operations.includes(operation);
    if (standbySupportsOperation && fallbackApproved)
      return { enabled: true, available: true, route: "fallback" };

    return {
      enabled: true,
      available: false,
      reason:
        primaryCredentialMatches || standbySupportsOperation
          ? "operator_paused"
          : "provider_unavailable",
    };
  }

  async function resolve(operation: AuthoringAiOperation, workspaceId: string) {
    return select(operation, await snapshot(workspaceId, operation !== "round_source"));
  }

  function generationStatus(current: Resolution): AuthoringAiGenerationDecision {
    if (current.route) return "allowed";
    return current.reason === "operator_paused" ? "paused" : "denied";
  }

  return {
    async settings(workspaceId: string) {
      const state = await snapshot(workspaceId, true);
      const operations = authoringAiOperations.map((operation) => {
        const { enabled, available, reason } = select(operation, state);
        return [operation, { enabled, available, ...(reason ? { reason } : {}) }] as const;
      });
      return WorkspaceAuthoringAiSettingsSchema.parse({
        operations: Object.fromEntries(operations),
      });
    },
    canGenerate(operation: AuthoringAiOperation) {
      return async (workspaceId: string) => (await resolve(operation, workspaceId)).available;
    },
    generationDecision(operation: AuthoringAiOperation) {
      return async (workspaceId: string) => generationStatus(await resolve(operation, workspaceId));
    },
    workerDecision<Provider>(operation: AuthoringAiOperation, fallback: Provider | null) {
      return async (workspaceId: string): Promise<AuthoringAiWorkerDecision<Provider>> => {
        const current = await resolve(operation, workspaceId);
        if (current.route === "fallback") return fallback ? { provider: fallback } : "denied";
        return generationStatus(current);
      };
    },
  };
}

export type AuthoringAiPolicy = ReturnType<typeof createAuthoringAiPolicy>;
