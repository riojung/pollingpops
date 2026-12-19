"use client";

import type { SupportedLocale } from "@openround/contracts";
import type { SurveyDraft } from "@openround/contracts/surveys";
import { useState } from "react";
import { reviewedSurveyCopy } from "../../lib/i18n/reviewed-survey-copy";
import { surveyPagesCopy } from "../../lib/i18n/survey-pages-copy";
import { SurveyResponseControl, type SurveyResponseText } from "../survey-controls";
import { SurveyPagedReader } from "../survey-paged-reader";
import styles from "../survey-paged-reader.module.css";

export function SurveyTemplateQuestions({
  draft,
  locale,
}: {
  draft: SurveyDraft;
  locale: SupportedLocale;
}) {
  const [pageIndex, setPageIndex] = useState(0);
  const copy = reviewedSurveyCopy(locale);
  const responseText: SurveyResponseText = {
    language: "",
    locale,
    required: copy.required.toLocaleLowerCase(locale),
    optional: copy.optional.toLocaleLowerCase(locale),
  };
  if (draft.schemaVersion === 3) {
    return (
      <SurveyPagedReader
        content={draft}
        locale={locale}
        pageIndex={pageIndex}
        preview
        responseText={responseText}
        onBack={() => setPageIndex((index) => Math.max(0, index - 1))}
        onNext={() => setPageIndex((index) => Math.min(draft.pages.length - 1, index + 1))}
      />
    );
  }
  return (
    <div className={styles.reader} lang={locale}>
      <p className="notice">{surveyPagesCopy(locale).reviewOnly}</p>
      {draft.items.map(({ question, required }) => (
        <div className={`card ${styles.question}`} key={question.id}>
          <SurveyResponseControl
            question={question}
            required={required}
            text={responseText}
            disabled
          />
        </div>
      ))}
    </div>
  );
}
