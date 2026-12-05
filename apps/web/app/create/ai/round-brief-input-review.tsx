import type { ReactNode, Ref } from "react";
import type { RoundBriefInputs, SupportedLocale } from "@openround/contracts";
import { localeOptions } from "../../../lib/i18n/config";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefExcerptCopy } from "../../../lib/i18n/round-brief-excerpt-copy";
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import styles from "./round-brief.module.css";

export function RoundBriefExcerptReview({
  excerpts,
  locale,
  children,
}: {
  excerpts: RoundBriefExcerptSelection;
  locale: SupportedLocale;
  children?: ReactNode;
}) {
  const copy = roundBriefExcerptCopy(locale);
  return (
    <div className={styles.inputCard}>
      <h4>{copy.selectedExcerpts}</h4>
      <strong dir="auto">{excerpts.sourceName}</strong>
      {excerpts.truncated ? <p className="muted">{copy.sourceLimited}</p> : null}
      <ol className={styles.reviewExcerpts}>
        {excerpts.sections.map(({ id, locator, text, truncated }) => (
          <li key={id}>
            <strong lang="en-CA">{locator}</strong>
            <p dir="auto">{text}</p>
            {truncated ? <p className="muted">{copy.sectionLimited}</p> : null}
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
  revision: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const copy = roundBriefInputCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const generationCopy = roundBriefGenerationCopy(locale);
  const revisionCopy = roundBriefRevisionCopy(locale);
  const round = inputs?.round;
  const starter = inputs?.starter;
  const languageLabel = localeOptions.find((option) => option.value === briefLocale)?.nativeLabel;

  return (
    <section aria-labelledby="round-brief-review-title" className={styles.turnReview}>
      <h3 id="round-brief-review-title" ref={headingRef} tabIndex={-1}>
        {copy.review}
      </h3>
      <p className="muted">
        {approved
          ? copy.approved
          : revision
            ? revisionCopy.consent
            : generate
              ? generationCopy.consent
              : copy.reviewDescription}
      </p>
      {!approved && generate && inputs ? <p className="muted">{copy.catalogConsent}</p> : null}
      {!approved && generate ? <p className="muted">{generationCopy.retention}</p> : null}
      <div className={styles.inputCard}>
        <h4>{copy.prompt}</h4>
        <p dir="auto">{prompt}</p>
        <p className="muted">
          {briefCopy.language} · <span lang={briefLocale}>{languageLabel ?? briefLocale}</span>
        </p>
      </div>
      {round ? (
        <div className={styles.inputCard}>
          <h4>{copy.libraryRound}</h4>
          <p className="muted">
            {copy.sourcePurpose} · {copy.revision} {round.ref.revision}
          </p>
          <strong dir="auto">{round.title}</strong>
          {round.description ? <p dir="auto">{round.description}</p> : null}
        </div>
      ) : null}
      {starter ? (
        <div className={styles.inputCard} lang={starter.ref.locale}>
          <h4 lang={locale}>{copy.starter}</h4>
          <p className="muted" lang={locale}>
            {copy.starterPurpose} · {copy.revision} {starter.ref.contentVersion} ·{" "}
            {starter.ref.locale}
          </p>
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
        </div>
      ) : null}
      {excerpts ? (
        <RoundBriefExcerptReview excerpts={excerpts} locale={locale} />
      ) : revision ? (
        <p className="muted">{revisionCopy.noExcerpts}</p>
      ) : null}
      {children}
    </section>
  );
}
