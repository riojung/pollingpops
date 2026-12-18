import { useId, useRef, type Ref } from "react";
import Link from "next/link";
import {
  roundQuestionProposalLimits,
  type ExperiencePresetId,
  type QuizContent,
  type RoundBriefInputs,
  type RoundQuestionProposal,
  type RoundQuestionRevision,
  type SupportedLocale,
} from "@openround/contracts";
import { experiencePresets, resolveExperienceTheme } from "@openround/experience";
import { useLocale } from "../../../components/locale-provider";
import { useWorkspace } from "../../../components/workspace/workspace-provider";
import { confidenceControlCopy } from "../../../lib/i18n/confidence-control-copy";
import { importPreviewCopy } from "../../../lib/i18n/import-preview-copy";
import { packSourceConfidence, packSourceDelivery } from "../../../lib/i18n/pack-source-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundQuestionRevisionCopy } from "../../../lib/i18n/round-question-revision-copy";
import { roundQuestionRewriteCopy } from "../../../lib/i18n/round-question-rewrite-copy";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { RoundRehearsal } from "../../quiz/[id]/preview/round-rehearsal";
import styles from "./round-brief.module.css";
import { RoundQuestionProposalEditor } from "./round-question-proposal-editor";
import {
  RoundQuestionProposalImage,
  type ProposalImageControls,
} from "./round-question-proposal-image";
import { RoundTemplateSeedSummary } from "./round-template-seed";

export function RoundQuestionProposalPreview({
  proposal,
  selectedQuestionIds,
  selectionValid,
  editedQuestionIds,
  editingQuestionId,
  experiencePresetId,
  privateTemplate,
  excerpts,
  language,
  locale,
  onApply,
  onBack,
  onCancelEdit,
  onDiscard,
  onEditQuestion,
  onExperiencePresetChange,
  onRehearse,
  onRewriteQuestion,
  onSaveEdit,
  onToggleQuestion,
  onUndoEdit,
  pending,
  rewriteButtonRef,
  error,
  applyError,
  applyLocked,
  draftId,
  headingRef,
  imageControls,
}: {
  proposal: RoundQuestionProposal;
  selectedQuestionIds: string[];
  selectionValid: boolean;
  editedQuestionIds: string[];
  editingQuestionId?: string;
  experiencePresetId: ExperiencePresetId;
  privateTemplate?: RoundBriefInputs["privateTemplate"];
  excerpts: RoundBriefExcerptSelection | null;
  language: SupportedLocale;
  locale: SupportedLocale;
  onApply?: () => void;
  onBack: () => void;
  onCancelEdit: () => void;
  onDiscard: () => void;
  onEditQuestion: (id: string) => void;
  onExperiencePresetChange?: (id: ExperiencePresetId) => void;
  onRehearse: () => void;
  onRewriteQuestion?: (id: string) => void;
  onSaveEdit: (revision: RoundQuestionRevision) => boolean;
  onToggleQuestion: (id: string) => void;
  onUndoEdit: (id: string) => void;
  pending: boolean;
  rewriteButtonRef: (id: string, button: HTMLButtonElement | null) => void;
  error: string | null;
  applyError: string | null;
  applyLocked: boolean;
  draftId?: string;
  headingRef: Ref<HTMLHeadingElement>;
  imageControls?: ProposalImageControls;
}) {
  const { t } = useLocale();
  const presetDescriptionId = useId();
  const copy = roundQuestionProposalCopy(locale);
  const revisionCopy = roundQuestionRevisionCopy(locale);
  const rewriteCopy = roundQuestionRewriteCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const confidence = confidenceControlCopy[locale];
  const explanation = importPreviewCopy(locale).explanation;
  const linkedRecheck = packSourceDelivery(locale, "recheck");
  const { intervention } = proposal;
  const hasLinkedRecheck = proposal.draft.questions.some(({ delivery }) => delivery === "recheck");
  const locators = new Map(excerpts?.sections.map(({ id, locator }) => [id, locator]));
  const reviewLocked = applyLocked || Boolean(editingQuestionId);
  const questionActionsDisabled = pending || reviewLocked;
  const rehearseDisabled = questionActionsDisabled || !selectionValid;
  const applyDisabled = pending || Boolean(editingQuestionId) || !selectionValid || !onApply;
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const restoreEditFocus = useRef<string | null>(null);

  return (
    <section aria-labelledby="round-question-proposals" className={styles.previewPanel}>
      <header className={styles.panelHeader}>
        <h2 id="round-question-proposals" ref={headingRef} tabIndex={-1}>
          {copy.title}
        </h2>
        <p>{copy.verifyKeys}</p>
        {hasLinkedRecheck ? <p>{copy.verifyRecheck}</p> : null}
        <p id="round-question-selection-guide">
          {hasLinkedRecheck ? copy.selectionGuide : copy.standaloneSelectionGuide}
        </p>
        <p id="round-question-apply-guide">
          {intervention ? copy.applyGuide : copy.standaloneApplyGuide}
        </p>
        {privateTemplate ? (
          <RoundTemplateSeedSummary
            experiencePresetId={experiencePresetId}
            locale={locale}
            proposal={proposal}
            seed={privateTemplate}
          />
        ) : null}
        {onExperiencePresetChange ? (
          <div className={styles.proposalExperience}>
            <label className="field">
              <span>{t("live.experience.presetLabel")}</span>
              <select
                aria-describedby={presetDescriptionId}
                className="select"
                disabled={questionActionsDisabled}
                onChange={(event) =>
                  onExperiencePresetChange(event.currentTarget.value as ExperiencePresetId)
                }
                value={experiencePresetId}
              >
                {experiencePresets.map(({ preset: { id } }) => (
                  <option key={id} value={id}>
                    {t(`live.experience.preset.${id}.name`)}
                  </option>
                ))}
              </select>
            </label>
            <p id={presetDescriptionId}>
              {t(`live.experience.preset.${experiencePresetId}.description`)}
            </p>
          </div>
        ) : null}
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
        {pending && !imageControls?.transfer ? (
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
        const promptId = `${headingId}-prompt`;
        const citations = proposal.citations.filter(({ questionId }) => questionId === question.id);
        const editing = editingQuestionId === question.id;
        const edited = editedQuestionIds.includes(question.id);
        const canEditChoices =
          question.choices.length >= roundQuestionProposalLimits.minChoices &&
          question.choices.length <= roundQuestionProposalLimits.maxChoices;
        const image = imageControls?.records?.[question.id];
        const selected = selectedQuestionIds.includes(question.id);

        return (
          <div className={styles.proposalGroup} key={question.id}>
            {recheck && intervention ? (
              <article aria-labelledby="round-question-intervention" className={styles.inputCard}>
                <h3 id="round-question-intervention">{copy.intervention}</h3>
                <strong dir="auto" lang={language}>
                  {intervention.title}
                </strong>
                <p dir="auto" lang={language}>
                  {intervention.body}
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
                  checked={selected}
                  disabled={questionActionsDisabled}
                  onChange={() => onToggleQuestion(question.id)}
                  type="checkbox"
                />
                <span dir="auto" id={promptId} lang={language}>
                  {question.prompt}
                </span>
              </label>
              {editing ? (
                <RoundQuestionProposalEditor
                  language={language}
                  locale={locale}
                  onCancel={() => {
                    restoreEditFocus.current = question.id;
                    onCancelEdit();
                  }}
                  onSave={(revision) => {
                    if (!onSaveEdit(revision)) return false;
                    restoreEditFocus.current = question.id;
                    return true;
                  }}
                  question={question}
                />
              ) : (
                <>
                  {canEditChoices ? (
                    <div className={styles.actions}>
                      <button
                        aria-describedby={promptId}
                        className="button-quiet small-button"
                        disabled={questionActionsDisabled}
                        onClick={() => onEditQuestion(question.id)}
                        ref={(button) => {
                          if (button) {
                            editButtons.current.set(question.id, button);
                            if (restoreEditFocus.current === question.id) {
                              button.focus();
                              restoreEditFocus.current = null;
                            }
                          } else {
                            editButtons.current.delete(question.id);
                          }
                        }}
                        type="button"
                      >
                        {revisionCopy.edit}
                      </button>
                      {onRewriteQuestion ? (
                        <button
                          aria-describedby={promptId}
                          className="button-quiet small-button"
                          disabled={questionActionsDisabled}
                          onClick={() => onRewriteQuestion(question.id)}
                          ref={(button) => rewriteButtonRef(question.id, button)}
                          type="button"
                        >
                          {rewriteCopy.start}
                        </button>
                      ) : null}
                      {edited ? (
                        <button
                          aria-describedby={promptId}
                          className="button-quiet small-button"
                          disabled={questionActionsDisabled}
                          onClick={() => {
                            editButtons.current.get(question.id)?.focus();
                            onUndoEdit(question.id);
                          }}
                          type="button"
                        >
                          {revisionCopy.undo}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {edited ? (
                    <p>
                      {revisionCopy.recheckEdit}
                      {recheck || question.linkedRecheckQuestionId ? ` ${copy.verifyRecheck}` : ""}
                    </p>
                  ) : null}
                  <h4>{copy.choices}</h4>
                  <ul className={styles.proposalList}>
                    {question.choices.map((choice) => (
                      <li key={choice.id}>
                        <p dir="auto" lang={language}>
                          {choice.label}
                        </p>
                        {choice.feedback && (edited || !choice.isCorrect) ? (
                          <p>
                            <span className="muted">
                              {choice.isCorrect
                                ? revisionCopy.correctFeedback
                                : copy.distractorFeedback}
                            </span>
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
                </>
              )}
              {question.linkedRecheckQuestionId ? (
                <p>
                  <a href={`#proposed-question-${question.linkedRecheckQuestionId}`}>
                    {linkedRecheck}
                  </a>
                </p>
              ) : null}
              {imageControls &&
              (imageControls.uploadsEnabled || image?.mediaId || image?.scanMediaId) ? (
                <RoundQuestionProposalImage
                  controls={imageControls}
                  disabled={questionActionsDisabled || !selected}
                  locale={locale}
                  question={question}
                />
              ) : null}
              {citations.length ? (
                <>
                  <h4>{edited ? revisionCopy.originalExcerpts : copy.citations}</h4>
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
        <button className="button-quiet" disabled={reviewLocked} onClick={onBack} type="button">
          {copy.back}
        </button>
        <button
          className="button-quiet"
          disabled={questionActionsDisabled}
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
  const { brandTheme } = useWorkspace();
  const experienceTheme = resolveExperienceTheme({
    category: draft.category ?? "general",
    presetId: draft.experiencePreset?.id,
    brandTheme,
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
