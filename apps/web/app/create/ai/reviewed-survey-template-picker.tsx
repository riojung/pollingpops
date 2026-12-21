import type { SupportedLocale } from "@openround/contracts";
import {
  PrivateSurveyTemplateListResponseSchema,
  PrivateSurveyTemplateStructureResponseSchema,
} from "@openround/contracts/surveys";
import type { Ref } from "react";
import { privateSurveyTemplateCopy } from "../../../lib/i18n/private-survey-template-copy";
import { reviewedSurveyTemplateCopy } from "../../../lib/i18n/reviewed-survey-template-copy";
import {
  ReviewedPrivateTemplatePicker,
  useReviewedPrivateTemplate,
} from "./reviewed-private-template-picker";

const surveyTemplates = {
  endpoint: "/v1/survey-templates",
  projectionPath: "structure",
  identityChangedCode: "SURVEY_TEMPLATE_IDENTITY_CHANGED",
  parseList: (response: unknown) => PrivateSurveyTemplateListResponseSchema.parse(response),
  parseProjection: (response: unknown) =>
    PrivateSurveyTemplateStructureResponseSchema.parse(response).structure,
};

export function useReviewedSurveyTemplate(input: Parameters<typeof useReviewedPrivateTemplate>[0]) {
  const review = useReviewedPrivateTemplate(input, surveyTemplates);
  return {
    ...review,
    structure: review.projection,
    rejectStructure: review.rejectProjection,
  };
}

export function ReviewedSurveyTemplatePicker({
  review,
  locale,
  disabled,
  inputRef,
  onSelect,
}: {
  review: ReturnType<typeof useReviewedSurveyTemplate>;
  locale: SupportedLocale;
  disabled: boolean;
  inputRef: Ref<HTMLSelectElement>;
  onSelect: (id: string) => void;
}) {
  return (
    <ReviewedPrivateTemplatePicker
      review={review}
      locale={locale}
      copy={{
        ...reviewedSurveyTemplateCopy(locale),
        empty: privateSurveyTemplateCopy(locale).empty,
      }}
      disabled={disabled}
      inputRef={inputRef}
      onSelect={onSelect}
    />
  );
}
