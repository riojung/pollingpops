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
  const outline = route(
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
  const policy = createAuthoringAiPolicy(
    repository,
    config,
    {
      round_source: Boolean(round.primary),
      presentation_outline: Boolean(outline.primary),
      presentation_text: Boolean(text.primary),
      presentation_questions: Boolean(questions.primary),
    },
    {
      round_source: Boolean(round.fallback),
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
    executionBudget: createAuthoringAiExecutionBudget(repository, config),
  };
}
