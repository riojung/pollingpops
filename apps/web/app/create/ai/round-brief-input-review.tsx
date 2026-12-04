import type { ReactNode, Ref } from "react";
import type { RoundBriefInputs, SupportedLocale } from "@openround/contracts";
import { localeOptions } from "../../../lib/i18n/config";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import styles from "./round-brief.module.css";

export function RoundBriefInputReview({
  prompt,
  inputs,
  locale,
  briefLocale,
  approved,
  headingRef,
  children,
}: {
  prompt: string;
  inputs: RoundBriefInputs;
  locale: SupportedLocale;
  briefLocale: SupportedLocale;
  approved: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const copy = roundBriefInputCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const { round, starter } = inputs;
  const languageLabel = localeOptions.find((option) => option.value === briefLocale)?.nativeLabel;

  return (
    <section aria-labelledby="round-brief-review-title" className={styles.turnReview}>
      <h3 id="round-brief-review-title" ref={headingRef} tabIndex={-1}>
        {copy.review}
      </h3>
      <p className="muted">{approved ? copy.approved : copy.reviewDescription}</p>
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
      {children}
    </section>
  );
}
