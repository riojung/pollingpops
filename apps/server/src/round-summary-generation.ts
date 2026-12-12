import type { RoundSummaryDraftSelection } from "@openround/db";
import { AuthoringAiProviderError, requestAuthoringAiOutput } from "./authoring-ai-transport.js";
import type { AppConfig } from "./config.js";
import { hasOllamaProxyConfiguration, localOllamaLoopbackProvider } from "./local-ollama.js";
import type { RoundSummaryBoundEvidence } from "./round-summary-assistance-binding.js";
import {
  materializeRoundSummaryDraft,
  roundSummarySelectionResponseSchema,
  roundSummarySystemPrompt,
} from "./round-summary-assistance-draft.js";
import { MAX_ROUND_SUMMARY_EVIDENCE_ROWS } from "./round-summary-assistance-evidence.js";

function roundSummaryProvider(config: AppConfig) {
  if (
    config.AUTHORING_AI_MONTHLY_TOKEN_LIMIT !== undefined ||
    config.AUTHORING_AI_PRIMARY_USAGE_PROFILE ||
    hasOllamaProxyConfiguration()
  )
    return null;
  return localOllamaLoopbackProvider(config);
}

export function roundSummaryProviderAvailable(config: AppConfig): boolean {
  return roundSummaryProvider(config) !== null;
}

export async function generateRoundSummarySelection(
  bound: RoundSummaryBoundEvidence,
  config: AppConfig,
  beforeFetch: () => void,
): Promise<RoundSummaryDraftSelection> {
  const provider = roundSummaryProvider(config);
  if (
    !provider ||
    !bound.evidence.length ||
    bound.evidence.length > MAX_ROUND_SUMMARY_EVIDENCE_ROWS
  )
    throw new AuthoringAiProviderError("provider_unavailable", false);

  const evidence = bound.evidence.map(({ id, kind, numerator, denominator, percent }) => ({
    id,
    kind,
    numerator,
    denominator,
    percent,
  }));
  const raw = await requestAuthoringAiOutput({
    ...provider,
    operation: "round_summary",
    ollamaContextTokens: 16_384,
    messages: [
      { role: "system", content: roundSummarySystemPrompt },
      { role: "user", content: JSON.stringify({ evidence }) },
    ],
    responseSchema: roundSummarySelectionResponseSchema(evidence),
    beforeFetch,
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
