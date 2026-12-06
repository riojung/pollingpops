import type { Ref } from "react";
import Link from "next/link";
import type { QuizContent, RoundQuestionProposal, SupportedLocale } from "@openround/contracts";
import { resolveExperienceTheme } from "@openround/experience";
import { confidenceControlCopy } from "../../../lib/i18n/confidence-control-copy";
import { importPreviewCopy } from "../../../lib/i18n/import-preview-copy";
import { packSourceConfidence, packSourceDelivery } from "../../../lib/i18n/pack-source-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { RoundRehearsal } from "../../quiz/[id]/preview/round-rehearsal";
import styles from "./round-brief.module.css";

export function RoundQuestionProposalPreview({
  proposal,
  selectedQuestionIds,
  selectionValid,
  excerpts,
  language,
  locale,
  onApply,
  onBack,
  onDiscard,
  onRehearse,
  onToggleQuestion,
  pending,
  error,
  applyError,
  applyLocked,
  draftId,
  headingRef,
}: {
  proposal: RoundQuestionProposal;
  selectedQuestionIds: string[];
  selectionValid: boolean;
  excerpts: RoundBriefExcerptSelection | null;
  language: SupportedLocale;
  locale: SupportedLocale;
  onApply?: () => void;
  onBack: () => void;
  onDiscard: () => void;
  onRehearse: () => void;
  onToggleQuestion: (id: string) => void;
  pending: boolean;
  error: string | null;
  applyError: string | null;
  applyLocked: boolean;
  draftId?: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const copy = roundQuestionProposalCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const confidence = confidenceControlCopy[locale];
  const explanation = importPreviewCopy(locale).explanation;
  const linkedRecheck = packSourceDelivery(locale, "recheck");
  const locators = new Map(excerpts?.sections.map(({ id, locator }) => [id, locator]));
  const rehearseDisabled = pending || applyLocked || !selectionValid;
  const applyDisabled = pending || !selectionValid || !onApply;

  return (
    <section aria-labelledby="round-question-proposals" className={styles.previewPanel}>
      <header className={styles.panelHeader}>
        <h2 id="round-question-proposals" ref={headingRef} tabIndex={-1}>
          {copy.title}
        </h2>
        <p>{copy.verifyKeys}</p>
        <p>{copy.verifyRecheck}</p>
        <p id="round-question-selection-guide">{copy.selectionGuide}</p>
        <p id="round-question-apply-guide">{copy.applyGuide}</p>
        <div className={styles.actions}>
          <button
            aria-disabled={rehearseDisabled || undefined}
            className={`button-quiet ${styles.proposalAction}`}
            onClick={rehearseDisabled ? undefined : onRehearse}
            type="button"
          >
            {copy.rehearse}
          </button>
          {draftId ? (
            <Link className="button" href={`/quiz/${draftId}`}>
              {briefCopy.openDraft}
            </Link>
          ) : (
            <button
              aria-describedby="round-question-apply-guide"
              aria-disabled={applyDisabled || undefined}
              className={`button ${styles.proposalAction}`}
              onClick={applyDisabled ? undefined : onApply}
              type="button"
            >
              {applyLocked ? (pending ? briefCopy.creatingDraft : copy.retryApply) : copy.apply}
            </button>
          )}
        </div>
        {pending ? (
          <p role="status">
            {applyLocked ? briefCopy.creatingDraft : roundBriefInputCopy(locale).checking}
          </p>
        ) : null}
      </header>
      {applyError || error ? (
        <p className="error" role="alert">
          {error ?? applyError}
        </p>
      ) : null}
      {proposal.draft.questions.map((question) => {
        const recheck = question.delivery === "recheck";
        const heading = recheck
          ? linkedRecheck
          : question.purpose === "diagnostic"
            ? copy.diagnostic
            : copy.practice;
        const headingId = `proposed-question-${question.id}`;
        const citations = proposal.citations.filter(({ questionId }) => questionId === question.id);

        return (
          <div className={styles.proposalGroup} key={question.id}>
            {recheck ? (
              <article aria-labelledby="round-question-intervention" className={styles.inputCard}>
                <h3 id="round-question-intervention">{copy.intervention}</h3>
                <strong dir="auto" lang={language}>
                  {proposal.intervention.title}
                </strong>
                <p dir="auto" lang={language}>
                  {proposal.intervention.body}
                </p>
              </article>
            ) : null}
            <article aria-labelledby={headingId} className={styles.inputCard}>
              <h3 id={headingId} tabIndex={recheck ? -1 : undefined}>
                {heading}
              </h3>
              <label className={styles.proposalChoice}>
                <input
                  aria-describedby={
                    recheck || question.linkedRecheckQuestionId
                      ? "round-question-selection-guide"
                      : undefined
                  }
                  checked={selectedQuestionIds.includes(question.id)}
                  disabled={pending || applyLocked}
                  onChange={() => onToggleQuestion(question.id)}
                  type="checkbox"
                />
                <span dir="auto" lang={language}>
                  {question.prompt}
                </span>
              </label>
              <h4>{copy.choices}</h4>
              <ul className={styles.proposalList}>
                {question.choices.map((choice) => (
                  <li key={choice.id}>
                    <p dir="auto" lang={language}>
                      {choice.label}
                    </p>
                    {choice.feedback && !choice.isCorrect ? (
                      <p>
                        <span className="muted">{copy.distractorFeedback}</span>
                        {" · "}
                        <bdi lang={language}>{choice.feedback}</bdi>
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              <dl className={styles.reviewFields}>
                <dt>{copy.answerKey}</dt>
                <dd dir="auto" lang={language}>
                  {question.choices.find(({ isCorrect }) => isCorrect)?.label}
                </dd>
                <dt>{explanation}</dt>
                <dd dir="auto" lang={language}>
                  {question.explanation}
                </dd>
                <dt>{confidence.shortLabel}</dt>
                <dd>{packSourceConfidence(locale, question.confidence)}</dd>
              </dl>
              {question.linkedRecheckQuestionId ? (
                <p>
                  <a href={`#proposed-question-${question.linkedRecheckQuestionId}`}>
                    {linkedRecheck}
                  </a>
                </p>
              ) : null}
              {citations.length ? (
                <>
                  <h4>{copy.citations}</h4>
                  <ul className={styles.proposalList}>
                    {citations.map(({ sourceId, quote }) => (
                      <li key={sourceId}>
                        <strong lang="en-CA">{locators.get(sourceId)}</strong>
                        <blockquote dir="auto">{quote}</blockquote>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </article>
          </div>
        );
      })}
      <div className={styles.actions}>
        <button className="button-quiet" disabled={applyLocked} onClick={onBack} type="button">
          {copy.back}
        </button>
        <button
          className="button-quiet"
          disabled={pending || applyLocked}
          onClick={onDiscard}
          type="button"
        >
          {copy.discard}
        </button>
      </div>
    </section>
  );
}

export function RoundQuestionProposalRehearsal({
  draft,
  intervention,
  language,
  locale,
  onBack,
  headingRef,
}: {
  draft: QuizContent;
  intervention: RoundQuestionProposal["intervention"];
  language: SupportedLocale;
  locale: SupportedLocale;
  onBack: () => void;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const copy = roundQuestionProposalCopy(locale);
  const experienceTheme = resolveExperienceTheme({
    category: draft.category ?? "general",
    presetId: draft.experiencePreset?.id,
  });

  return (
    <section aria-labelledby="round-question-rehearsal" className={styles.previewPanel}>
      <header className={styles.panelHeader}>
        <h2 id="round-question-rehearsal" ref={headingRef} tabIndex={-1}>
          {copy.rehearsal}
        </h2>
        <div className={styles.actions}>
          <button className="button-quiet small-button" onClick={onBack} type="button">
            {copy.backToProposals}
          </button>
        </div>
      </header>
      <RoundRehearsal
        draft={draft}
        experienceTheme={experienceTheme}
        proposal={{
          intervention,
          language,
          participantLabel: copy.participant,
          interventionLabel: copy.intervention,
        }}
      />
    </section>
  );
}
