import type { Repository } from "@openround/db";
import { createAuthoringAiExecutionBudget } from "./authoring-ai-execution.js";
import {
  configuredAuthoringAiFallbackArgs,
  configuredAuthoringAiProviderArgs,
  createAuthoringAiPolicy,
} from "./authoring-ai-policy.js";
import {
  OpenAiCompatibleAuthoringAssistant,
  type AuthoringAssistant,
} from "./authoring-assistant.js";
import type { AppConfig } from "./config.js";
import { localOllamaLoopbackProvider } from "./local-ollama.js";
import {
  OpenAiCompatiblePresentationAssistanceProvider,
  presentationAssistanceProviderAvailable,
  type PresentationAssistanceProvider,
} from "./presentation-assistance-provider.js";
import {
  OpenAiCompatiblePresentationQuestionSuggestionsProvider,
  presentationQuestionSuggestionsProviderAvailable,
  type PresentationQuestionSuggestionsProvider,
} from "./presentation-question-suggestions-provider.js";
import {
  OpenAiCompatiblePresentationTextAssistanceProvider,
  presentationTextAssistanceProviderAvailable,
  type PresentationTextAssistanceProvider,
} from "./presentation-text-assistance-provider.js";
import {
  configuredRoundBriefProvider,
  roundBriefMaxInputTokens,
} from "./round-brief-generation.js";

type Overrides = {
  authoringAssistant?: AuthoringAssistant | null;
  presentationAssistanceProvider?: PresentationAssistanceProvider | null;
  presentationTextAssistanceProvider?: PresentationTextAssistanceProvider | null;
  presentationQuestionSuggestionsProvider?: PresentationQuestionSuggestionsProvider | null;
};

export function configureAuthoringAiProviders(
  repository: Repository,
  config: AppConfig,
  overrides: Overrides = {},
) {
  const configuredPrimaryArgs = configuredAuthoringAiProviderArgs(config);
  const fallbackArgs = configuredAuthoringAiFallbackArgs(config);
  type AdapterArgs = [...NonNullable<typeof configuredPrimaryArgs>, responseFormat?: "json_schema"];
  const primaryArgs: AdapterArgs | null = configuredPrimaryArgs && [...configuredPrimaryArgs];
  // Registry approval tests JSON-object mode. The direct Qwen3 development preset
  // has its own JSON Schema qualification for the adapters that opt in below.
  const local = localOllamaLoopbackProvider(config);
  const structuredPrimaryArgs: AdapterArgs | null = local
    ? [local.endpoint, local.apiKey, local.modelName, local.providerName, undefined, "json_schema"]
    : primaryArgs;

  function route<Provider>(
    Adapter: new (...args: AdapterArgs) => Provider,
    override: Provider | null | undefined,
    available: (provider: Provider | null) => boolean = Boolean,
    args: AdapterArgs | null = primaryArgs,
  ) {
    const primary = override !== undefined ? override : args ? new Adapter(...args) : null;
    return {
      primary: available(primary) ? primary : null,
      fallback: fallbackArgs && override === undefined ? new Adapter(...fallbackArgs) : null,
    };
  }

  const round = route(
    OpenAiCompatibleAuthoringAssistant,
    overrides.authoringAssistant,
    undefined,
    structuredPrimaryArgs,
  );
  const outline = route(
    OpenAiCompatiblePresentationAssistanceProvider,
    overrides.presentationAssistanceProvider,
    presentationAssistanceProviderAvailable,
    structuredPrimaryArgs,
  );
  const text = route(
    OpenAiCompatiblePresentationTextAssistanceProvider,
    overrides.presentationTextAssistanceProvider,
    presentationTextAssistanceProviderAvailable,
    structuredPrimaryArgs,
  );
  const questions = route(
    OpenAiCompatiblePresentationQuestionSuggestionsProvider,
    overrides.presentationQuestionSuggestionsProvider,
    presentationQuestionSuggestionsProviderAvailable,
    structuredPrimaryArgs,
  );
  const brief = configuredRoundBriefProvider(config);
  const executionBudget = createAuthoringAiExecutionBudget(repository, config);
  // The development presets can report tokens before the operator supplies billing rates.
  const meteredRoundBriefBudget =
    brief && !executionBudget.usage
      ? {
          ...executionBudget,
          usage: {
            primary: {
              endpoint: brief.endpoint,
              provider: brief.providerName,
              model: brief.modelName,
              billingAccount: brief.deployment
                ? `local-gemini-${brief.deployment.revision}`
                : "local-ollama",
              inputTokenLimit: roundBriefMaxInputTokens,
            },
            fallback: undefined,
            monthlyTokenLimit: null,
            monthlyUsdMicrosLimit: null,
          },
        }
      : executionBudget;
  const roundBriefExecutionBudget = {
    ...meteredRoundBriefBudget,
    concurrentLimit: Math.min(1, executionBudget.concurrentLimit),
  };
  const policy = createAuthoringAiPolicy(
    repository,
    config,
    {
      round_source: Boolean(round.primary),
      round_brief: Boolean(brief),
      presentation_outline: Boolean(outline.primary),
      presentation_text: Boolean(text.primary),
      presentation_questions: Boolean(questions.primary),
    },
    {
      round_source: Boolean(round.fallback),
      round_brief: false,
      presentation_outline: Boolean(outline.fallback),
      presentation_text: Boolean(text.fallback),
      presentation_questions: Boolean(questions.fallback),
    },
  );
  return {
    round,
    outline,
    text,
    questions,
    policy,
    executionBudget,
    roundBriefExecutionBudget,
  };
}
