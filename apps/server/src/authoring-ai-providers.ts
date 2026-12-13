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
import { localRoundBriefProvider, roundBriefMaxInputTokens } from "./round-brief-generation.js";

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
  const primaryArgs = configuredAuthoringAiProviderArgs(config);
  const fallbackArgs = configuredAuthoringAiFallbackArgs(config);

  function route<Provider>(
    Adapter: new (...args: NonNullable<typeof primaryArgs>) => Provider,
    override: Provider | null | undefined,
    available: (provider: Provider | null) => boolean = Boolean,
  ) {
    const primary =
      override !== undefined ? override : primaryArgs ? new Adapter(...primaryArgs) : null;
    return {
      primary: available(primary) ? primary : null,
      fallback: fallbackArgs && override === undefined ? new Adapter(...fallbackArgs) : null,
    };
  }

  const round = route(OpenAiCompatibleAuthoringAssistant, overrides.authoringAssistant);
  // The registry probe qualifies JSON-object mode. Strict outline output is
  // reserved for the direct development preset verified with local Qwen3.
  const localOutline =
    overrides.presentationAssistanceProvider === undefined
      ? localOllamaLoopbackProvider(config)
      : null;
  const outline = localOutline
    ? {
        primary: new OpenAiCompatiblePresentationAssistanceProvider(
          localOutline.endpoint,
          localOutline.apiKey,
          localOutline.modelName,
          localOutline.providerName,
          undefined,
          "json_schema",
        ),
        fallback: null,
      }
    : route(
        OpenAiCompatiblePresentationAssistanceProvider,
        overrides.presentationAssistanceProvider,
        presentationAssistanceProviderAvailable,
      );
  const text = route(
    OpenAiCompatiblePresentationTextAssistanceProvider,
    overrides.presentationTextAssistanceProvider,
    presentationTextAssistanceProviderAvailable,
  );
  const questions = route(
    OpenAiCompatiblePresentationQuestionSuggestionsProvider,
    overrides.presentationQuestionSuggestionsProvider,
    presentationQuestionSuggestionsProviderAvailable,
  );
  const brief = localRoundBriefProvider(config);
  const executionBudget = createAuthoringAiExecutionBudget(repository, config);
  // The local model reports token usage even when the operator has no billing profile.
  const meteredRoundBriefBudget =
    brief && !executionBudget.usage
      ? {
          ...executionBudget,
          usage: {
            primary: {
              endpoint: brief.endpoint,
              provider: brief.providerName,
              model: brief.modelName,
              billingAccount: "local-ollama",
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
