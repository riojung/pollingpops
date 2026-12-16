import type { SupportedLocale } from "@openround/contracts";
import type { SurveyDraft } from "@openround/contracts/surveys";
import { useEffect, useRef, useState } from "react";
import { SurveyResponseControl } from "../../../components/survey-controls";
import { SurveyPagedReader } from "../../../components/survey-paged-reader";
import { reviewedSurveyCopy } from "../../../lib/i18n/reviewed-survey-copy";
import { surveyPageAuthoringCopy } from "../../../lib/i18n/survey-page-authoring-copy";
import { surveyPagesCopy } from "../../../lib/i18n/survey-pages-copy";
import styles from "./reviewed-brief-survey.module.css";
import briefStyles from "./round-brief.module.css";

export function ReviewedBriefSurveyPreview({
  draft,
  language,
  locale,
  onBack,
}: {
  draft: SurveyDraft;
  language: SupportedLocale;
  locale: SupportedLocale;
  onBack: () => void;
}) {
  const copy = reviewedSurveyCopy(locale);
  const heading = useRef<HTMLHeadingElement>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const responseText = {
    language,
    locale,
    required: copy.required.toLocaleLowerCase(locale),
    optional: copy.optional.toLocaleLowerCase(locale),
  };
  useEffect(() => heading.current?.focus(), []);

  return (
    <section
      aria-labelledby="reviewed-survey-preview-heading"
      className={briefStyles.previewPanel}
      lang={locale}
    >
      <header className={briefStyles.panelHeader}>
        <h2 id="reviewed-survey-preview-heading" ref={heading} tabIndex={-1}>
          {surveyPageAuthoringCopy(locale).readonlyTitle}
        </h2>
      </header>
      <div className={styles.previewIntro} lang={language} dir="auto">
        <h3>{draft.title}</h3>
        <p>{draft.description}</p>
      </div>
      {draft.schemaVersion === 3 ? (
        <SurveyPagedReader
          content={draft}
          locale={locale}
          pageIndex={pageIndex}
          preview
          responseText={responseText}
          onBack={() => setPageIndex((index) => Math.max(0, index - 1))}
          onNext={() => setPageIndex((index) => Math.min(draft.pages.length - 1, index + 1))}
        />
      ) : (
        <>
          <p className="notice">{surveyPagesCopy(locale).reviewOnly}</p>
          {draft.items.map(({ question, required }) => (
            <div className="card" key={question.id}>
              <SurveyResponseControl
                question={question}
                required={required}
                text={responseText}
                disabled
              />
            </div>
          ))}
        </>
      )}
      <div className={briefStyles.actions}>
        <button className="button-quiet" onClick={onBack} type="button">
          {copy.backToReview}
        </button>
      </div>
    </section>
  );
}
