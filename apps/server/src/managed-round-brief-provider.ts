import { managedAuthoringAiSettingsRoute } from "@openround/control-plane";
import { cloudAiModelPreset } from "@openround/control-plane/cloud-ai-provider-presets";
import { createAuthoringAiCloudSettingsRepository, type Repository } from "@openround/db";
import type { AppConfig } from "./config.js";
import type { RoundBriefPurpose } from "./round-brief-access.js";
import {
  configuredRoundBriefProvider,
  roundBriefMaxInputTokens,
  type AuthoringAiProviderConfig,
} from "./round-brief-generation.js";

export async function readManagedRoundBriefProvider(
  repository: Repository,
  config: AppConfig,
  purpose: RoundBriefPurpose,
): Promise<AuthoringAiProviderConfig | null | undefined> {
  const key = config.AUTHORING_AI_SETTINGS_CREDENTIAL_KEY;
  const { active } = await createAuthoringAiCloudSettingsRepository(repository).get();
  if (!active) return undefined;
  if (!key) return null;

  const route = managedAuthoringAiSettingsRoute(active, purpose, key);
  if (!route) return null;
  const { profile, apiKey, fingerprint, cloudAiProviderId } = route;
  const model = cloudAiModelPreset(active.provider, profile.model);
  if (!model) return null;
  return {
    endpoint: profile.endpoint,
    apiKey,
    providerName: profile.provider,
    modelName: profile.model,
    deployment: { id: profile.id, revision: profile.revision, fingerprint },
    managed: {
      revision: active.revision,
      consent: { provider: cloudAiProviderId, model: profile.model, approval: fingerprint },
      budget: {
        monthlyAttemptLimit: active.monthlyAttemptLimit,
        monthlyTokenLimit: active.monthlyTokenLimit,
        monthlyUsdMicrosLimit: active.monthlyUsdMicrosLimit,
        profile: {
          endpoint: profile.endpoint,
          provider: profile.provider,
          model: profile.model,
          billingAccount: "managed-cloud",
          inputTokenLimit: roundBriefMaxInputTokens,
          pricing: model.pricing,
        },
      },
    },
  };
}

export async function readRoundBriefProvider(
  repository: Repository,
  config: AppConfig,
  purpose: RoundBriefPurpose,
) {
  const managed = await readManagedRoundBriefProvider(repository, config, purpose);
  return managed === undefined ? configuredRoundBriefProvider(config) : managed;
}

export function roundBriefConfirmation(provider: AuthoringAiProviderConfig | null) {
  return provider?.managed?.consent.approval ?? provider?.publicProvider;
}

export function managedRoundBriefBudgetDisabled(provider: AuthoringAiProviderConfig) {
  const budget = provider.managed?.budget;
  return (
    budget?.monthlyAttemptLimit === 0 ||
    budget?.monthlyTokenLimit === 0 ||
    budget?.monthlyUsdMicrosLimit === 0
  );
}
