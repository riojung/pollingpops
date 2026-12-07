import { useCallback, type FormEvent } from "react";
import {
  roundBriefLimits,
  type RoundQuestionProposal,
  type RoundQuestionRevision,
  type SupportedLocale,
} from "@openround/contracts";
import { importPreviewCopy } from "../../../lib/i18n/import-preview-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundQuestionRevisionCopy } from "../../../lib/i18n/round-question-revision-copy";
import { roundQuestionRewriteCopy } from "../../../lib/i18n/round-question-rewrite-copy";
import styles from "./round-brief.module.css";

export function RoundQuestionRewriteFields({
  question,
  language,
  locale,
}: {
  question: RoundQuestionRevision;
  language: SupportedLocale;
  locale: SupportedLocale;
}) {
  const proposalCopy = roundQuestionProposalCopy(locale);
  const revisionCopy = roundQuestionRevisionCopy(locale);
  return (
    <>
      <p dir="auto" lang={language}>
        {question.prompt}
      </p>
      <h4>{proposalCopy.choices}</h4>
      <ul className={styles.proposalList}>
        {question.choices.map(({ label, isCorrect, feedback }, index) => (
          <li key={index}>
            <p dir="auto" lang={language}>
              {label}
            </p>
            {feedback ? (
              <p>
                <span className="muted">
                  {isCorrect ? revisionCopy.correctFeedback : proposalCopy.distractorFeedback}
                </span>
                {" · "}
                <bdi lang={language}>{feedback}</bdi>
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <dl className={styles.reviewFields}>
        <dt>{proposalCopy.answerKey}</dt>
        <dd dir="auto" lang={language}>
          {question.choices.find(({ isCorrect }) => isCorrect)?.label}
        </dd>
        <dt>{importPreviewCopy(locale).explanation}</dt>
        <dd dir="auto" lang={language}>
          {question.explanation}
        </dd>
      </dl>
    </>
  );
}

export function RoundQuestionRewritePanel({
  candidate,
  direction,
  error,
  language,
  locale,
  onClose,
  onDirectionChange,
  onReview,
  onUse,
  pending,
  question,
}: {
  candidate?: RoundQuestionRevision;
  direction: string;
  error?: string;
  language: SupportedLocale;
  locale: SupportedLocale;
  onClose: () => void;
  onDirectionChange: (direction: string) => void;
  onReview: (event: FormEvent<HTMLFormElement>) => void;
  onUse: () => void;
  pending: boolean;
  question: RoundQuestionProposal["draft"]["questions"][number];
}) {
  const copy = roundQuestionRewriteCopy(locale);
  const focusDirection = useCallback((field: HTMLTextAreaElement | null) => field?.focus(), []);
  const focusResult = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);
  return (
    <section aria-labelledby="round-question-rewrite" className={styles.previewPanel}>
      <header className={styles.panelHeader}>
        <h2 id="round-question-rewrite" ref={candidate ? focusResult : undefined} tabIndex={-1}>
          {candidate ? copy.result : copy.start}
        </h2>
        {candidate ? (
          <>
            <p>{copy.verify}</p>
            {question.delivery === "recheck" || question.linkedRecheckQuestionId ? (
              <p>{roundQuestionProposalCopy(locale).verifyRecheck}</p>
            ) : null}
          </>
        ) : (
          <p dir="auto" lang={language}>
            {question.prompt}
          </p>
        )}
      </header>
      {candidate ? (
        <>
          <div className={styles.inputCard}>
            <RoundQuestionRewriteFields language={language} locale={locale} question={candidate} />
          </div>
          <div className={styles.actions}>
            <button className="button" disabled={pending} onClick={onUse} type="button">
              {copy.use}
            </button>
            <button className="button-quiet" onClick={onClose} type="button">
              {copy.discard}
            </button>
          </div>
        </>
      ) : (
        <form className={styles.questionEditor} onSubmit={onReview}>
          <label className="field">
            <span>{copy.direction}</span>
            <textarea
              className="textarea"
              dir="auto"
              maxLength={roundBriefLimits.prompt}
              onChange={(event) => onDirectionChange(event.target.value)}
              readOnly={pending}
              ref={focusDirection}
              required
              rows={3}
              value={direction}
            />
          </label>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {pending ? <p role="status">{roundBriefInputCopy(locale).checking}</p> : null}
          <div className={styles.actions}>
            <button className="button" disabled={pending || !direction.trim()} type="submit">
              {copy.review}
            </button>
            <button className="button-quiet" onClick={onClose} type="button">
              {roundBriefRevisionCopy(locale).cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
