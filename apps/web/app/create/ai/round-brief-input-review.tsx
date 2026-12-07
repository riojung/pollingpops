import type { ReactNode, Ref } from "react";
import type {
  RoundBrief,
  RoundBriefInputs,
  RoundQuestionRevision,
  SupportedLocale,
} from "@openround/contracts";
import { localeOptions } from "../../../lib/i18n/config";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefExcerptCopy } from "../../../lib/i18n/round-brief-excerpt-copy";
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundQuestionRewriteCopy } from "../../../lib/i18n/round-question-rewrite-copy";
import { sourcePresentationCopy } from "../../../lib/i18n/source-presentation-copy";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { RoundBriefReviewFields } from "./round-brief-review-fields";
import { RoundQuestionRewriteFields } from "./round-question-rewrite-panel";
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
            <p dir="auto">{text}</p>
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
  presentationBrief,
  questionBrief,
  rewriteQuestion,
  revision,
  headingRef,
  children,
}: {
  prompt: string;
  inputs?: RoundBriefInputs;
  excerpts: RoundBriefExcerptSelection | null;
  locale: SupportedLocale;
  briefLocale: SupportedLocale;
  approved: boolean;
  generate: boolean;
  presentationBrief?: RoundBrief;
  questionBrief?: RoundBrief;
  rewriteQuestion?: RoundQuestionRevision;
  revision: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const copy = roundBriefInputCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const generationCopy = roundBriefGenerationCopy(locale);
  const revisionCopy = roundBriefRevisionCopy(locale);
  const proposalCopy = roundQuestionProposalCopy(locale);
  const rewriteCopy = roundQuestionRewriteCopy(locale);
  const brief = presentationBrief ?? questionBrief;
  const slideCopy = sourcePresentationCopy(locale);
  const draftHeading = presentationBrief ? slideCopy.reviewInputs : proposalCopy.review;
  const draftConsent = presentationBrief ? slideCopy.consent : proposalCopy.consent;
  const round = inputs?.round;
  const starter = inputs?.starter;
  const languageLabel = localeOptions.find((option) => option.value === briefLocale)?.nativeLabel;

  return (
    <section aria-labelledby="round-brief-review-title" className={styles.turnReview}>
      <h3 id="round-brief-review-title" ref={headingRef} tabIndex={-1}>
        {rewriteQuestion ? rewriteCopy.reviewTitle : brief ? draftHeading : copy.review}
      </h3>
      <p className="muted">
        {rewriteQuestion
          ? rewriteCopy.consent
          : brief
            ? draftConsent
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
      {excerpts ? (
        <RoundBriefExcerptReview
          excerpts={excerpts}
          locale={locale}
          providerInputs={Boolean(rewriteQuestion || presentationBrief)}
        />
      ) : revision || questionBrief ? (
        <p className="muted">{revisionCopy.noExcerpts}</p>
      ) : null}
      {children}
    </section>
  );
}
