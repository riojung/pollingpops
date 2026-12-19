import type { CloudAiProviderId } from "@openround/contracts";

export type { CloudAiProviderId };

function model(
  id: string,
  label: string,
  inputUsdMicrosPerMillion: number,
  outputUsdMicrosPerMillion: number,
) {
  return Object.freeze({
    id,
    label,
    pricing: Object.freeze({ inputUsdMicrosPerMillion, outputUsdMicrosPerMillion }),
  });
}

function provider<Id extends CloudAiProviderId>(
  id: Id,
  label: string,
  endpoint: `https://${string}`,
  models: [ReturnType<typeof model>, ...ReturnType<typeof model>[]],
) {
  return Object.freeze({ id, label, endpoint, models: Object.freeze(models) });
}

// Standard paid text rates without cache-read, batch or free-tier discounts.
export const cloudAiProviderPresets = Object.freeze([
  // https://developers.openai.com/api/docs/pricing
  provider("openai", "OpenAI", "https://api.openai.com/v1/chat/completions", [
    model("gpt-5.4-mini", "GPT-5.4 mini", 750_000, 4_500_000),
    // Luna's input estimate includes its published cache-write rate.
    model("gpt-6-luna", "GPT-6 Luna", 125_000, 500_000),
  ]),
  // https://ai.google.dev/gemini-api/docs/pricing
  provider(
    "gemini",
    "Google Gemini",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    [
      model("gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", 300_000, 2_500_000),
      model("gemini-3.1-flash-lite", "Gemini 3.1 Flash-Lite", 250_000, 1_500_000),
    ],
  ),
  // https://platform.claude.com/docs/en/about-claude/pricing
  provider("claude", "Claude", "https://api.anthropic.com/v1/messages", [
    model("claude-sonnet-4-6", "Claude Sonnet 4.6", 3_000_000, 15_000_000),
    model("claude-haiku-4-5-20251001", "Claude Haiku 4.5", 1_000_000, 5_000_000),
  ]),
] as const);

export function cloudAiProviderPreset(providerId: string) {
  return cloudAiProviderPresets.find(({ id }) => id === providerId);
}

export function cloudAiModelPreset(providerId: string, modelId: string) {
  return cloudAiProviderPreset(providerId)?.models.find(({ id }) => id === modelId);
}
