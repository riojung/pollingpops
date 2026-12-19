"use client";

import {
  CreateReviewedBriefIdeaBoardSchema,
  CreateRoundBriefDraftResponseSchema,
  RoundBriefSchema,
  SupportedLocaleSchema,
  roundBriefLimits,
  type AiCreationIntent,
  type CreateRoundBriefDraft,
  type RoundBrief,
  type SupportedLocale,
} from "@openround/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useLocale } from "../../../components/locale-provider";
import { ApiClientError, apiFetch } from "../../../lib/api";
import { aiCreationDirectionCopy } from "../../../lib/i18n/ai-creation-direction-copy";
import { localeOptions } from "../../../lib/i18n/config";
import { reviewedIdeaBoardCopy } from "../../../lib/i18n/reviewed-idea-board-copy";
import { reviewedPresentationCopy } from "../../../lib/i18n/reviewed-presentation-copy";
import { reviewedSurveyCopy } from "../../../lib/i18n/reviewed-survey-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { workspaceDiscoveryCopy } from "../../../lib/i18n/workspace-discovery-messages";
import { clientUuid } from "../../../lib/uuid";
import styles from "./round-brief.module.css";

type DraftError = "draftUnconfirmed" | "draftUnavailable" | "draftInvalid";

export function RoundBriefDraftEditor({
  actorId,
  brief,
  children,
  direction,
  formatAvailability,
  followUpSurveyActionButtonRef,
  locale,
  previewOnly,
  objectiveIsExcerpt,
  onBriefChange,
  onDiscard,
  onIdentityChanged,
  onReviewIdeaBoard,
  onReviewFollowUpSurvey,
  onReviewPresentation,
  onReviewQuestions,
  onReviewSurvey,
  onRevise,
  onViewProposals,
  questionActionButtonRef,
  questionReviewBlocked,
  questionReviewPending,
  presentationActionLabel,
  presentationActionButtonRef,
  reviseButtonRef,
  revising,
  surveyActionButtonRef,
  surveyActionLabel,
  ideaBoardActionLabel,
  ideaBoardActionButtonRef,
  workspaceId,
}: {
  actorId: string;
  brief: RoundBrief;
  children?: ReactNode;
  direction?: AiCreationIntent;
  formatAvailability: Record<AiCreationIntent["format"], boolean>;
  followUpSurveyActionButtonRef: Ref<HTMLButtonElement>;
  previewOnly: boolean;
  locale: SupportedLocale;
  objectiveIsExcerpt: boolean;
  onBriefChange?: () => void;
  onDiscard: () => void;
  onIdentityChanged: () => void;
  onReviewIdeaBoard?: (brief: RoundBrief) => void;
  onReviewFollowUpSurvey?: (brief: RoundBrief) => void;
  onReviewPresentation?: (brief: RoundBrief) => void;
  onReviewQuestions?: (brief: RoundBrief) => void;
  onReviewSurvey?: (brief: RoundBrief) => void;
  onRevise?: () => void;
  onViewProposals?: () => void;
  questionActionButtonRef: Ref<HTMLButtonElement>;
  questionReviewBlocked: boolean;
  questionReviewPending: boolean;
  presentationActionLabel?: string;
  presentationActionButtonRef: Ref<HTMLButtonElement>;
  reviseButtonRef: Ref<HTMLButtonElement>;
  revising: boolean;
  surveyActionButtonRef: Ref<HTMLButtonElement>;
  surveyActionLabel?: string;
  ideaBoardActionLabel?: string;
  ideaBoardActionButtonRef?: Ref<HTMLButtonElement>;
  workspaceId: string;
}) {
  const router = useRouter();
  const { t } = useLocale();
  const directionCopy = aiCreationDirectionCopy(locale);
  const discovery = workspaceDiscoveryCopy(locale);
  const formatLabel = {
    round: t("common.round"),
    presentation: t("common.presentation"),
    survey: discovery.survey,
    board: discovery.ideaBoard,
  };
  const copy = roundBriefCopy(locale);
  const inputCopy = roundBriefInputCopy(locale);
  const proposalCopy = roundQuestionProposalCopy(locale);
  const [fields, setFields] = useState(brief);
  const [duration, setDuration] = useState(String(brief.durationMinutes));
  const [attempt, setAttempt] = useState<CreateRoundBriefDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<DraftError | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const locked = Boolean(attempt || savedId);
  const draftHref = savedId ? `/quiz/${savedId}` : null;
  const { title, objective } = fields;
  const boardTitleInvalid =
    Boolean(onReviewIdeaBoard) &&
    !CreateReviewedBriefIdeaBoardSchema.shape.title.safeParse(title).success;
  const validBrief =
    onReviewIdeaBoard ||
    onReviewPresentation ||
    onReviewSurvey ||
    onReviewFollowUpSurvey ||
    (onReviewQuestions && !onViewProposals)
      ? RoundBriefSchema.safeParse({ ...fields, durationMinutes: Number(duration) }).data
      : undefined;
  const questionAction =
    onViewProposals ??
    (validBrief && onReviewQuestions ? () => onReviewQuestions(validBrief) : undefined);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      requestRef.current = null;
    },
    [],
  );

  async function saveDraft() {
    if (requestRef.current || revising || questionReviewPending || savedId || !title.trim()) return;

    // Keep the exact reviewed fields and ID together until the server confirms the write.
    const input = attempt ?? {
      requestId: clientUuid(),
      title: title.trim(),
      description: objective.trim(),
    };
    const query = new URLSearchParams({
      expectedActorId: actorId,
      expectedWorkspaceId: workspaceId,
    });
    const request = new AbortController();
    requestRef.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    setAttempt(input);
    setSaving(true);
    setError(null);

    try {
      const response = await apiFetch(`/v1/authoring/round-brief/drafts?${query}`, {
        body: JSON.stringify(input),
        cache: "no-store",
        method: "POST",
        signal: request.signal,
      });
      const { quiz } = CreateRoundBriefDraftResponseSchema.parse(response);
      if (requestRef.current !== request) return;
      setSavedId(quiz.id);
      router.replace(`/quiz/${quiz.id}`);
    } catch (caught) {
      if (requestRef.current !== request) return;
      if (caught instanceof ApiClientError) {
        if (caught.status === 401 || caught.code === "ROUND_BRIEF_IDENTITY_CHANGED") {
          onIdentityChanged();
          return;
        }
        if (caught.code === "VALIDATION_ERROR") {
          setAttempt(null);
          setError("draftInvalid");
          return;
        }
        if (
          (caught.status === 403 && caught.code === "UNAUTHORIZED") ||
          caught.code === "ROUND_BRIEF_DRAFT_UNAVAILABLE"
        ) {
          // A temporary access change can mask an earlier successful write.
          if (!attempt) setAttempt(null);
          setError("draftUnavailable");
          return;
        }
        if (
          caught.code === "IDEMPOTENCY_CONFLICT" ||
          caught.code === "ROUND_BRIEF_DRAFT_TARGET_UNAVAILABLE"
        ) {
          setAttempt(null);
          setError("draftUnavailable");
          return;
        }
      }
      setError("draftUnconfirmed");
    } finally {
      window.clearTimeout(timeout);
      if (requestRef.current === request) {
        requestRef.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <>
      {previewOnly ? <p className={styles.inputCard}>{directionCopy.previewOnly}</p> : null}
      {direction ? (
        <div className={styles.recommendation}>
          <span>{directionCopy.recommended}</span>
          <strong>{formatLabel[direction.format]}</strong>
          {!formatAvailability[direction.format] ? <p>{directionCopy.unavailable}</p> : null}
        </div>
      ) : null}
      <fieldset
        className={styles.briefFields}
        disabled={locked || questionReviewPending}
        onChange={onBriefChange}
      >
        <label className="field">
          <span>{copy.title}</span>
          <input
            aria-describedby={boardTitleInvalid ? "round-brief-board-title-error" : undefined}
            aria-invalid={boardTitleInvalid || undefined}
            className="input"
            maxLength={roundBriefLimits.title}
            onChange={(event) => setFields({ ...fields, title: event.target.value })}
            required
            spellCheck={false}
            value={title}
          />
        </label>
        {boardTitleInvalid ? (
          <p className="error" id="round-brief-board-title-error" role="alert">
            {reviewedIdeaBoardCopy(locale).invalidTitle}
          </p>
        ) : null}
        <div className={styles.fieldPair}>
          <label className="field">
            <span>{copy.audience}</span>
            <input
              className="input"
              maxLength={roundBriefLimits.audience}
              onChange={(event) => setFields({ ...fields, audience: event.target.value })}
              spellCheck={false}
              value={fields.audience}
            />
          </label>
          <label className="field">
            <span>{copy.duration}</span>
            <input
              className="input"
              max={roundBriefLimits.durationMinutes}
              min={1}
              onChange={(event) => setDuration(event.target.value)}
              step={1}
              type="number"
              value={duration}
            />
          </label>
          <label className="field">
            <span>{copy.language}</span>
            <select
              className="select"
              onChange={(event) =>
                setFields({ ...fields, language: SupportedLocaleSchema.parse(event.target.value) })
              }
              value={fields.language}
            >
              {localeOptions.map((option) => (
                <option key={option.value} lang={option.value} value={option.value}>
                  {option.nativeLabel}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{copy.style}</span>
            <input
              className="input"
              maxLength={roundBriefLimits.style}
              onChange={(event) => setFields({ ...fields, style: event.target.value })}
              spellCheck={false}
              value={fields.style}
            />
          </label>
        </div>
        <label className="field">
          <span>{copy.objective}</span>
          <textarea
            aria-describedby={objectiveIsExcerpt ? "round-brief-objective-excerpt" : undefined}
            className="textarea"
            maxLength={roundBriefLimits.objective}
            onChange={(event) => setFields({ ...fields, objective: event.target.value })}
            rows={3}
            spellCheck={false}
            value={objective}
          />
        </label>
        {objectiveIsExcerpt ? (
          <p className={`${styles.status} muted`} id="round-brief-objective-excerpt">
            {copy.objectiveExcerpt}
          </p>
        ) : null}
      </fieldset>
      <aside className={styles.assumptions} aria-labelledby="round-brief-assumptions">
        <h3 id="round-brief-assumptions">{copy.assumptions}</h3>
        <ul>
          {brief.assumptions.map((assumption) => (
            <li key={assumption}>{assumption}</li>
          ))}
        </ul>
      </aside>
      {children}
      {!revising ? (
        <div className={styles.draftHandoff}>
          {error ? (
            <p className="error" role="alert">
              {copy[error]}
            </p>
          ) : null}
          {draftHref ? (
            <div className={styles.actions}>
              <Link className="button" href={draftHref}>
                {copy.openDraft}
              </Link>
            </div>
          ) : (
            <>
              {!direction || (direction.format === "round" && !onReviewQuestions) ? (
                <p className={`${styles.status} muted`}>{copy.draftGuide}</p>
              ) : null}
              <div className={styles.actions}>
                {onReviewPresentation ? (
                  <button
                    className={direction?.format === "presentation" ? "button" : "button-quiet"}
                    disabled={locked || questionReviewPending || !validBrief}
                    onClick={() => validBrief && onReviewPresentation(validBrief)}
                    ref={presentationActionButtonRef}
                    type="button"
                  >
                    {presentationActionLabel ?? reviewedPresentationCopy(locale).review}
                  </button>
                ) : null}
                {onReviewSurvey ? (
                  <button
                    className={direction?.format === "survey" ? "button" : "button-quiet"}
                    disabled={locked || questionReviewPending || !validBrief}
                    onClick={() => validBrief && onReviewSurvey(validBrief)}
                    ref={surveyActionButtonRef}
                    type="button"
                  >
                    {surveyActionLabel ?? reviewedSurveyCopy(locale).review}
                  </button>
                ) : null}
                {onReviewIdeaBoard ? (
                  <button
                    className={direction?.format === "board" ? "button" : "button-quiet"}
                    disabled={locked || questionReviewPending || !validBrief || boardTitleInvalid}
                    onClick={() =>
                      validBrief && !boardTitleInvalid && onReviewIdeaBoard(validBrief)
                    }
                    ref={ideaBoardActionButtonRef}
                    type="button"
                  >
                    {ideaBoardActionLabel ?? reviewedIdeaBoardCopy(locale).review}
                  </button>
                ) : null}
                {onReviewQuestions || onViewProposals ? (
                  <button
                    aria-describedby={
                      questionReviewBlocked ? "round-question-catalog-error" : undefined
                    }
                    className={direction?.format === "round" ? "button" : "button-quiet"}
                    disabled={
                      locked || questionReviewBlocked || questionReviewPending || !questionAction
                    }
                    onClick={questionAction}
                    ref={questionActionButtonRef}
                    type="button"
                  >
                    {questionReviewPending
                      ? inputCopy.checking
                      : onViewProposals
                        ? proposalCopy.view
                        : proposalCopy.review}
                  </button>
                ) : null}
                <button
                  className={
                    direction && (direction.format !== "round" || onReviewQuestions)
                      ? "button-quiet"
                      : "button"
                  }
                  disabled={saving || questionReviewPending || !title.trim()}
                  onClick={saveDraft}
                  type="button"
                >
                  {saving ? copy.creatingDraft : attempt ? copy.retryDraft : copy.createDraft}
                </button>
                {onRevise ? (
                  <button
                    className="button-quiet"
                    disabled={locked || questionReviewPending}
                    onClick={onRevise}
                    ref={reviseButtonRef}
                    type="button"
                  >
                    {roundBriefRevisionCopy(locale).revise}
                  </button>
                ) : null}
                <button
                  className="button-quiet"
                  disabled={locked || questionReviewPending}
                  onClick={onDiscard}
                  type="button"
                >
                  {copy.discard}
                </button>
              </div>
              {direction?.followUpSurvey ? (
                <div className={styles.inputCard}>
                  <h3>{directionCopy.followUpSurvey}</h3>
                  <p lang={brief.language}>{direction.followUpSurvey}</p>
                  <p>
                    {formatAvailability.survey
                      ? directionCopy.followUpGuide
                      : directionCopy.unavailable}
                  </p>
                  {onReviewFollowUpSurvey ? (
                    <div className={styles.actions}>
                      <button
                        className="button-quiet"
                        disabled={locked || questionReviewPending || !validBrief}
                        onClick={() => validBrief && onReviewFollowUpSurvey(validBrief)}
                        ref={followUpSurveyActionButtonRef}
                        type="button"
                      >
                        {directionCopy.followUpSurvey}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
