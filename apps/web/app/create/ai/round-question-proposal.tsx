import type { Ref } from "react";
import type { RoundQuestionProposal, SupportedLocale } from "@openround/contracts";
import { resolveExperienceTheme } from "@openround/experience";
import { confidenceControlCopy } from "../../../lib/i18n/confidence-control-copy";
import { importPreviewCopy } from "../../../lib/i18n/import-preview-copy";
import { packSourceConfidence, packSourceDelivery } from "../../../lib/i18n/pack-source-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { RoundRehearsal } from "../../quiz/[id]/preview/round-rehearsal";
import styles from "./round-brief.module.css";

export function RoundQuestionProposalPreview({
  proposal,
  excerpts,
  language,
  locale,
  onBack,
  onDiscard,
  onRehearse,
  pending,
  error,
  headingRef,
}: {
  proposal: RoundQuestionProposal;
  excerpts: RoundBriefExcerptSelection | null;
  language: SupportedLocale;
  locale: SupportedLocale;
  onBack: () => void;
  onDiscard: () => void;
  onRehearse: () => void;
  pending: boolean;
  error: string | null;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const copy = roundQuestionProposalCopy(locale);
  const confidence = confidenceControlCopy[locale];
  const explanation = importPreviewCopy(locale).explanation;
  const linkedRecheck = packSourceDelivery(locale, "recheck");
  const locators = new Map(excerpts?.sections.map(({ id, locator }) => [id, locator]));

  return (
    <section aria-labelledby="round-question-proposals" className={styles.previewPanel}>
      <header className={styles.panelHeader}>
        <h2 id="round-question-proposals" ref={headingRef} tabIndex={-1}>
          {copy.title}
        </h2>
        <p>{copy.verifyKeys}</p>
        <p>{copy.verifyRecheck}</p>
        <div className={styles.actions}>
          <button
            aria-disabled={pending || undefined}
            className={`button ${styles.rehearseButton}`}
            onClick={pending ? undefined : onRehearse}
            type="button"
          >
            {copy.rehearse}
          </button>
        </div>
        {pending ? <p role="status">{roundBriefInputCopy(locale).checking}</p> : null}
      </header>
      {error ? (
        <p className="error" role="alert">
          {error}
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
              <p dir="auto" lang={language}>
                {question.prompt}
              </p>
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
        <button className="button-quiet" onClick={onBack} type="button">
          {copy.back}
        </button>
        <button className="button-quiet" disabled={pending} onClick={onDiscard} type="button">
          {copy.discard}
        </button>
      </div>
    </section>
  );
}

export function RoundQuestionProposalRehearsal({
  proposal,
  language,
  locale,
  onBack,
  headingRef,
}: {
  proposal: RoundQuestionProposal;
  language: SupportedLocale;
  locale: SupportedLocale;
  onBack: () => void;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const copy = roundQuestionProposalCopy(locale);
  const { draft, intervention } = proposal;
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
