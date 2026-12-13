import {
  fingerprintAuthoringAiProvider,
  hasAuthoringAiProxyConfiguration,
  isRoundSummaryHttpsEndpoint,
  localOllamaLoopbackEndpoint,
  localOllamaModel,
  localOllamaProvider,
  resolveAuthoringAiCredential,
  roundSummarySelectionResponseSchema,
  roundSummarySystemPrompt,
  ROUND_SUMMARY_OLLAMA_CONTEXT_TOKENS,
} from "@openround/control-plane";
import type { RoundSummaryDraftSelection } from "@openround/db";
import {
  AuthoringAiProviderError,
  authoringAiTransportLimits,
  requestAuthoringAiOutput,
  type AuthoringAiUsageContext,
} from "./authoring-ai-transport.js";
import type { AuthoringAiUsageProfile } from "./authoring-ai-usage-config.js";
import type { AppConfig } from "./config.js";
import type { RoundSummaryBoundEvidence } from "./round-summary-assistance-binding.js";
import { materializeRoundSummaryDraft } from "./round-summary-assistance-draft.js";
import { MAX_ROUND_SUMMARY_EVIDENCE_ROWS } from "./round-summary-assistance-evidence.js";

const ollamaInputTokenLimit =
  ROUND_SUMMARY_OLLAMA_CONTEXT_TOKENS - authoringAiTransportLimits.round_summary.maxOutputTokens;
const chatFramingTokens = 128;

export type RoundSummaryProvider = {
  endpoint: string;
  apiKey: string | undefined;
  modelName: string;
  providerName: string;
  deployment: { id: string; revision: number; fingerprint: string };
  usageProfile: AuthoringAiUsageProfile;
  ollamaContextTokens?: number;
};

export function configuredRoundSummaryProvider(config: AppConfig): RoundSummaryProvider | null {
  const profile = config.AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE;
  if (
    config.AUTHORING_AI_MODE !== "openai_compatible" ||
    !profile ||
    profile.adapter !== "openai_compatible" ||
    profile.dataClass !== "approved_report_aggregates" ||
    profile.status !== "active" ||
    !profile.structuredOutput ||
    profile.operations.length !== 1 ||
    profile.operations[0] !== "round_summary" ||
    hasAuthoringAiProxyConfiguration()
  )
    return null;

  const fingerprint = fingerprintAuthoringAiProvider(profile);
  if (config.ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT !== fingerprint) return null;

  const { id, revision, endpoint, provider: providerName, model: modelName } = profile;
  const useNativeOllama = endpoint === localOllamaLoopbackEndpoint;
  let apiKey: string | undefined;
  if (useNativeOllama) {
    if (
      config.OPENROUND_DEPLOYMENT_ENVIRONMENT !== "development" ||
      config.NODE_ENV === "production" ||
      modelName !== localOllamaModel ||
      providerName !== localOllamaProvider ||
      profile.credentialRef !== undefined ||
      profile.credentialVersion !== undefined
    )
      return null;
  } else {
    if (
      !isRoundSummaryHttpsEndpoint(endpoint) ||
      !profile.credentialRef ||
      profile.credentialRef === "AUTHORING_AI_API_KEY" ||
      !profile.credentialVersion
    )
      return null;

    apiKey = resolveAuthoringAiCredential(profile, config.AUTHORING_AI_CREDENTIALS)?.apiKey;
    if (!apiKey) return null;
  }

  const usageProfile =
    config.AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE ??
    (useNativeOllama
      ? {
          endpoint,
          provider: providerName,
          model: modelName,
          billingAccount: "round_summary_local",
          inputTokenLimit: ollamaInputTokenLimit,
          pricing: { inputUsdMicrosPerMillion: 0, outputUsdMicrosPerMillion: 0 },
        }
      : undefined);
  if (
    !usageProfile ||
    usageProfile.endpoint !== endpoint ||
    usageProfile.provider !== providerName ||
    usageProfile.model !== modelName ||
    (config.AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT !== undefined && !usageProfile.pricing)
  )
    return null;

  return {
    endpoint,
    apiKey,
    modelName,
    providerName,
    deployment: { id, revision, fingerprint },
    usageProfile,
    ...(useNativeOllama ? { ollamaContextTokens: ROUND_SUMMARY_OLLAMA_CONTEXT_TOKENS } : {}),
  };
}

function roundSummaryProviderRequest(
  bound: RoundSummaryBoundEvidence,
  provider: RoundSummaryProvider,
) {
  if (!bound.evidence.length || bound.evidence.length > MAX_ROUND_SUMMARY_EVIDENCE_ROWS)
    return null;

  const evidence = bound.evidence.map(({ id, kind, numerator, denominator, percent }) => ({
    id,
    kind,
    numerator,
    denominator,
    percent,
  }));
  const messages = [
    { role: "system" as const, content: roundSummarySystemPrompt },
    { role: "user" as const, content: JSON.stringify({ evidence }) },
  ];
  const responseSchema = roundSummarySelectionResponseSchema(evidence);
  const request = { messages, responseSchema };
  // Count UTF-8 bytes as a conservative token bound for the messages and the selection schema,
  // including JSON escaping. Leave extra room for the provider's chat framing.
  const inputBound = Buffer.byteLength(JSON.stringify(request)) + chatFramingTokens;
  const inputTokenLimit = provider.ollamaContextTokens
    ? Math.min(provider.usageProfile.inputTokenLimit, ollamaInputTokenLimit)
    : provider.usageProfile.inputTokenLimit;
  return inputBound <= inputTokenLimit ? request : null;
}

export function roundSummaryProviderInputFits(
  bound: RoundSummaryBoundEvidence,
  provider: RoundSummaryProvider,
) {
  return roundSummaryProviderRequest(bound, provider) !== null;
}

export async function generateRoundSummarySelection(
  bound: RoundSummaryBoundEvidence,
  provider: RoundSummaryProvider,
  beforeFetch: () => void,
  usage?: AuthoringAiUsageContext,
): Promise<RoundSummaryDraftSelection> {
  const request = roundSummaryProviderRequest(bound, provider);
  if (!request) throw new AuthoringAiProviderError("provider_unavailable", false);

  const { endpoint, apiKey, modelName, providerName, ollamaContextTokens } = provider;
  const raw = await requestAuthoringAiOutput({
    endpoint,
    apiKey,
    modelName,
    providerName,
    ollamaContextTokens,
    operation: "round_summary",
    ...request,
    beforeFetch,
    clientRequestId: ollamaContextTokens === undefined ? usage?.clientRequestId : undefined,
    observeUsage: usage?.observeUsage,
  });
  try {
    const draft = materializeRoundSummaryDraft(raw, bound);
    return {
      observations: draft.observations.map(({ evidenceId }) => evidenceId),
      nextSteps: draft.nextSteps.map(({ evidenceId, action }) => ({ evidenceId, action })),
    };
  } catch {
    throw new AuthoringAiProviderError("invalid_response");
  }
}
