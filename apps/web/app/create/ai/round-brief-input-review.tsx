import type { ReactNode, Ref } from "react";
import {
  presentationBriefSlideLimits,
  roundBriefGoogleProvider,
  sourceIdeaBoardBriefSources,
  sourceSurveyBriefSources,
  type RoundBrief,
  type RoundBriefCloudProvider,
  type RoundBriefGenerationRequest,
  type RoundBriefInputs,
  type RoundQuestionRevision,
  type SupportedLocale,
} from "@openround/contracts";
import { localeOptions } from "../../../lib/i18n/config";
import { reviewedBriefGenerationCopy } from "../../../lib/i18n/reviewed-brief-generation-copy";
import { reviewedIdeaBoardCopy } from "../../../lib/i18n/reviewed-idea-board-copy";
import { reviewedSurveyCopy } from "../../../lib/i18n/reviewed-survey-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefExcerptCopy } from "../../../lib/i18n/round-brief-excerpt-copy";
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import { roundBriefCloudConsent } from "../../../lib/i18n/round-brief-cloud-consent";
import { roundBriefGoogleConsent } from "../../../lib/i18n/round-brief-google-consent";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundQuestionRewriteCopy } from "../../../lib/i18n/round-question-rewrite-copy";
import { sourcePresentationCopy } from "../../../lib/i18n/source-presentation-copy";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { RoundBriefReviewFields } from "./round-brief-review-fields";
import { RoundQuestionRewriteFields } from "./round-question-rewrite-panel";
import { RoundTemplateSeedSummary } from "./round-template-seed";
import styles from "./round-brief.module.css";

export function RoundBriefExcerptReview({
  excerpts,
  locale,
  children,
  providerInputs = false,
}: {
  excerpts: RoundBriefExcerptSelection;
  locale: SupportedLocale;
  children?: ReactNode;
  providerInputs?: boolean;
}) {
  const copy = roundBriefExcerptCopy(locale);
  return (
    <div className={styles.inputCard}>
      <h4>{copy.selectedExcerpts}</h4>
      {!providerInputs ? <strong dir="auto">{excerpts.sourceName}</strong> : null}
      {!providerInputs && excerpts.truncated ? <p className="muted">{copy.sourceLimited}</p> : null}
      <ol className={styles.reviewExcerpts}>
        {excerpts.sections.map(({ id, locator, text, truncated }) => (
          <li key={id}>
            <strong lang="en-CA">{locator}</strong>
            {providerInputs ? (
              <span dir="ltr">
                {" "}
                · <code>{id}</code>
              </span>
            ) : null}
            <p className={providerInputs ? styles.providerExcerpt : undefined} dir="auto">
              {text}
            </p>
            {!providerInputs && truncated ? <p className="muted">{copy.sectionLimited}</p> : null}
          </li>
        ))}
      </ol>
      {children}
    </div>
  );
}

export function RoundBriefInputReview({
  prompt,
  inputs,
  excerpts,
  locale,
  briefLocale,
  approved,
  generate,
  provider,
  cloudProvider,
  providerAccess,
  boardBrief,
  briefOnly,
  hasPresentationChartSources,
  hasPresentationDiagramSources,
  presentationBrief,
  presentationLength,
  questionBrief,
  surveyBrief,
  rewriteQuestion,
  revision,
  headingRef,
  templatePicker,
  children,
}: {
  prompt: string;
  inputs?: RoundBriefInputs;
  excerpts: RoundBriefExcerptSelection | null;
  locale: SupportedLocale;
  briefLocale: SupportedLocale;
  approved: boolean;
  generate: boolean;
  provider?: typeof roundBriefGoogleProvider;
  cloudProvider?: RoundBriefCloudProvider;
  providerAccess?: "checking" | "unavailable";
  boardBrief?: RoundBrief;
  briefOnly?: true;
  hasPresentationChartSources?: boolean;
  hasPresentationDiagramSources?: boolean;
  presentationBrief?: RoundBrief;
  presentationLength?: {
    value: RoundBriefGenerationRequest["presentationLength"];
    disabled: boolean;
    onChange: (length: RoundBriefGenerationRequest["presentationLength"]) => void;
  };
  questionBrief?: RoundBrief;
  surveyBrief?: RoundBrief;
  rewriteQuestion?: RoundQuestionRevision;
  revision: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  templatePicker?: ReactNode;
  children?: ReactNode;
}) {
  const copy = roundBriefInputCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const generationCopy = roundBriefGenerationCopy(locale);
  const revisionCopy = roundBriefRevisionCopy(locale);
  const proposalCopy = roundQuestionProposalCopy(locale);
  const rewriteCopy = roundQuestionRewriteCopy(locale);
  const brief = presentationBrief ?? questionBrief ?? surveyBrief ?? boardBrief;
  const slideCopy = sourcePresentationCopy(locale);
  const surveyCopy = reviewedSurveyCopy(locale);
  const boardCopy = reviewedIdeaBoardCopy(locale);
  const draftCopy = boardBrief
    ? boardCopy
    : surveyBrief
      ? surveyCopy
      : presentationBrief
        ? slideCopy
        : { reviewInputs: proposalCopy.review, consent: proposalCopy.consent };
  const consent = briefOnly ? reviewedBriefGenerationCopy(locale).consent : draftCopy.consent;
  const projectSources = briefOnly
    ? undefined
    : boardBrief
      ? sourceIdeaBoardBriefSources
      : surveyBrief
        ? sourceSurveyBriefSources
        : undefined;
  const round = projectSources ? undefined : inputs?.round;
  const starter = projectSources ? undefined : inputs?.starter;
  const languageLabel = localeOptions.find((option) => option.value === briefLocale)?.nativeLabel;
  const cloudDisclosure =
    providerAccess === "checking"
      ? copy.checking
      : providerAccess === "unavailable"
        ? generationCopy.unavailable
        : cloudProvider
          ? roundBriefCloudConsent(locale, cloudProvider)
          : provider === roundBriefGoogleProvider
            ? roundBriefGoogleConsent[locale]
            : undefined;

  return (
    <section aria-labelledby="round-brief-review-title" className={styles.turnReview}>
      <h3 id="round-brief-review-title" ref={headingRef} tabIndex={-1}>
        {rewriteQuestion ? rewriteCopy.reviewTitle : brief ? draftCopy.reviewInputs : copy.review}
      </h3>
      <p className="muted">
        {!approved && generate && cloudDisclosure
          ? cloudDisclosure
          : rewriteQuestion
            ? rewriteCopy.consent
            : brief
              ? consent
              : approved
                ? copy.approved
                : revision
                  ? revisionCopy.consent
                  : generate
                    ? generationCopy.consent
                    : copy.reviewDescription}
      </p>
      {!approved && generate && inputs && !brief ? (
        <p className="muted">{copy.catalogConsent}</p>
      ) : null}
      {!approved && generate ? <p className="muted">{generationCopy.retention}</p> : null}
      <div className={styles.inputCard}>
        {brief && !rewriteQuestion ? (
          <>
            <h4>{briefCopy.previewTitle}</h4>
            <RoundBriefReviewFields brief={brief} locale={locale} />
          </>
        ) : (
          <>
            <h4>{rewriteQuestion ? rewriteCopy.direction : copy.prompt}</h4>
            <p dir="auto">{prompt}</p>
            <p className="muted">
              {briefCopy.language} · <span lang={briefLocale}>{languageLabel ?? briefLocale}</span>
            </p>
          </>
        )}
      </div>
      {presentationBrief && !approved && generate && presentationLength ? (
        <div className={styles.inputCard}>
          <label className={`field ${styles.presentationLength}`}>
            <span>{slideCopy.length}</span>
            <select
              aria-describedby="round-brief-presentation-length-help"
              className="select"
              disabled={presentationLength.disabled}
              onChange={(event) =>
                presentationLength.onChange(
                  event.currentTarget.value === "extended" ? "extended" : undefined,
                )
              }
              value={presentationLength.value ?? "standard"}
            >
              <option value="standard">
                {slideCopy.standardLength.replace(
                  "{max}",
                  String(presentationBriefSlideLimits.standard.max),
                )}
              </option>
              <option value="extended">
                {slideCopy.extendedLength
                  .replace("{min}", String(presentationBriefSlideLimits.extended.min))
                  .replace("{max}", String(presentationBriefSlideLimits.extended.max))}
              </option>
            </select>
          </label>
          <p className="muted" id="round-brief-presentation-length-help">
            {slideCopy.lengthGuide}
          </p>
        </div>
      ) : null}
      {rewriteQuestion ? (
        <div className={styles.inputCard}>
          <h4>{rewriteCopy.currentQuestion}</h4>
          <RoundQuestionRewriteFields
            language={briefLocale}
            locale={locale}
            question={rewriteQuestion}
          />
        </div>
      ) : null}
      {round ? (
        <div className={styles.inputCard}>
          <h4>{copy.libraryRound}</h4>
          {!rewriteQuestion ? (
            <p className="muted">
              {copy.sourcePurpose} · {copy.revision} {round.ref.revision}
            </p>
          ) : null}
          <strong dir="auto">{round.title}</strong>
          {round.description ? <p dir="auto">{round.description}</p> : null}
          {questionBrief && !rewriteQuestion ? (
            <details>
              <summary>{proposalCopy.pinnedReference}</summary>
              <p dir="ltr">
                <code>{round.ref.id}</code>
              </p>
              <p dir="ltr">
                <code>{round.ref.digest}</code>
              </p>
            </details>
          ) : null}
        </div>
      ) : null}
      {starter ? (
        <div className={styles.inputCard} lang={starter.ref.locale}>
          <h4 lang={locale}>{copy.starter}</h4>
          {!rewriteQuestion ? (
            <p className="muted" lang={locale}>
              {copy.starterPurpose} · {copy.revision} {starter.ref.contentVersion} ·{" "}
              {starter.ref.locale}
            </p>
          ) : null}
          <strong dir="auto">{starter.title}</strong>
          {starter.description ? <p dir="auto">{starter.description}</p> : null}
          {starter.audience ? (
            <p>
              <span lang={locale}>{briefCopy.audience}</span> · {starter.audience}
            </p>
          ) : null}
          {starter.durationMinutes !== undefined ? (
            <p lang={locale}>
              {briefCopy.duration} · {starter.durationMinutes}
            </p>
          ) : null}
          {questionBrief && !rewriteQuestion ? (
            <details>
              <summary lang={locale}>{proposalCopy.pinnedReference}</summary>
              <p dir="ltr">
                <code>{starter.ref.id}</code>
              </p>
              <p dir="ltr">
                <code>{starter.ref.digest}</code>
              </p>
            </details>
          ) : null}
        </div>
      ) : null}
      {templatePicker}
      {questionBrief && inputs?.privateTemplate ? (
        <RoundTemplateSeedSummary locale={locale} seed={inputs.privateTemplate} />
      ) : null}
      {projectSources ? (
        <div className={styles.inputCard}>
          <h4>{boardBrief ? boardCopy.approvedSources : surveyCopy.approvedSources}</h4>
          <ol className={styles.reviewExcerpts}>
            {projectSources(excerpts?.sections ?? [], inputs).map(({ id, locator, text }) => (
              <li key={id}>
                <strong lang="en-CA">{locator}</strong>
                <span dir="ltr">
                  {" "}
                  · <code>{id}</code>
                </span>
                <p className={styles.providerExcerpt} dir="auto" lang="">
                  {text}
                </p>
              </li>
            ))}
          </ol>
        </div>
      ) : excerpts ? (
        <RoundBriefExcerptReview
          excerpts={excerpts}
          locale={locale}
          providerInputs={Boolean(rewriteQuestion || presentationBrief)}
        >
          {hasPresentationChartSources ? <p className="muted">{slideCopy.chartConsent}</p> : null}
          {hasPresentationDiagramSources ? (
            <p className="muted">{slideCopy.diagramConsent}</p>
          ) : null}
        </RoundBriefExcerptReview>
      ) : revision || questionBrief ? (
        <p className="muted">{revisionCopy.noExcerpts}</p>
      ) : null}
      {children}
    </section>
  );
}
