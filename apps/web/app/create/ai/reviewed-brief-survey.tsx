import type { RoundBrief, SourceSurveyBriefProposal, SupportedLocale } from "@openround/contracts";
import {
  createReviewedBriefSurveyDraft,
  CreateReviewedBriefSurveyResponseSchema,
  CreateReviewedBriefSurveySchema,
  CreateSourceSurveyBriefDraftSchema,
  reviewedBriefSurveyRatingRange,
  type CreateReviewedBriefSurvey,
  type SurveyDraft,
} from "@openround/contracts/surveys";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { aiCreationDirectionCopy } from "../../../lib/i18n/ai-creation-direction-copy";
import { formatNumber } from "../../../lib/i18n/format";
import { reviewedSurveyCopy } from "../../../lib/i18n/reviewed-survey-copy";
import { reviewedBriefGenerationCopy } from "../../../lib/i18n/reviewed-brief-generation-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { surveyPageAuthoringCopy } from "../../../lib/i18n/survey-page-authoring-copy";
import { surveyPagesCopy } from "../../../lib/i18n/survey-pages-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { clientUuid } from "../../../lib/uuid";
import { ReviewedBriefSurveyPreview } from "./reviewed-brief-survey-preview";
import styles from "./reviewed-brief-survey.module.css";
import briefStyles from "./round-brief.module.css";

type SurveyItem = CreateReviewedBriefSurvey["items"][number];
type CitedSurveyItem = SourceSurveyBriefProposal["questions"][number];
type ReviewItem = SurveyItem & {
  included: boolean;
  startsPage: boolean;
  citations?: CitedSurveyItem["citations"];
};
export interface SourceSurveyQuestionReview {
  jobId: string;
  proposalRevision: string;
  basis?: "reviewed-brief";
  questions: CitedSurveyItem[];
}
type DraftError =
  "draftUnconfirmed" | "invalid" | "unavailable" | "pagesUnavailable" | "paused" | "stale";

export function reviewedBriefSurveyItems({ title, language }: RoundBrief): SurveyItem[] {
  const copy = reviewedSurveyCopy(language);
  return [
    {
      required: false,
      question: {
        type: "poll",
        prompt: copy.pollPrompt.replace("{title}", () => title),
        choices: [copy.yes, copy.no, copy.notSure],
      },
    },
    {
      required: true,
      question: {
        type: "rating",
        prompt: copy.ratingPrompt.replace("{title}", () => title),
        minLabel: copy.minLabel,
        maxLabel: copy.maxLabel,
      },
    },
  ];
}

export function reviewedSurveyPageLayout(
  items: readonly Pick<ReviewItem, "included" | "startsPage">[],
) {
  const pageBreaks: number[] = [];
  let approvedCount = 0;
  // Number the approved sequence, which can have gaps in the original proposal.
  const questionPages = items.map(({ included, startsPage }) => {
    if (!included) return null;
    if (approvedCount > 0 && startsPage) pageBreaks.push(approvedCount);
    approvedCount++;
    return pageBreaks.length + 1;
  });
  return { pageBreaks, questionPages };
}

export function reviewedSurveyPlan(brief: RoundBrief, items: readonly ReviewItem[]) {
  const selected = items.flatMap(({ included, question, required }, index) =>
    included ? [{ index, question, required }] : [],
  );
  const { pageBreaks, questionPages } = reviewedSurveyPageLayout(items);
  return {
    draftInput: {
      title: brief.title,
      description: brief.objective,
      items: selected.map(({ required, question }) => ({ required, question })),
      ...(pageBreaks.length ? { pageBreaks } : {}),
    },
    selection: selected.map(({ index, required }) => ({ index, required })),
    questionPages,
  };
}

export function ReviewedBriefSurvey({
  actorId,
  workspaceId,
  brief,
  locale,
  available,
  pagesEnabled,
  source,
  onBack,
  onIdentityChanged,
}: {
  actorId: string;
  workspaceId: string;
  brief: RoundBrief;
  locale: SupportedLocale;
  available: boolean;
  pagesEnabled: boolean;
  source?: SourceSurveyQuestionReview;
  onBack: () => void;
  onIdentityChanged: () => void;
}) {
  const router = useRouter();
  const copy = reviewedSurveyCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const pageCopy = surveyPagesCopy(locale);
  const [items, setItems] = useState<ReviewItem[]>(() =>
    (source?.questions ?? reviewedBriefSurveyItems(brief)).map((item) => ({
      ...item,
      included: false,
      startsPage: false,
    })),
  );
  const [attempt, setAttempt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<DraftError | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [previewDraft, setPreviewDraft] = useState<SurveyDraft | null>(null);
  const creationRequestId = useRef<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const returningFromPreview = useRef(false);
  const availability = useRef(available);
  availability.current = available;
  const { draftInput, selection, questionPages } = reviewedSurveyPlan(brief, items);
  const { pageBreaks } = draftInput;
  const grouped = Boolean(pageBreaks);
  const pagesBlocked = grouped && !pagesEnabled && !attempt && !savedId;
  const hasSelection = selection.length > 0;
  const canSave = available && hasSelection && error !== "stale" && !pagesBlocked;
  const locked = Boolean(attempt || savedId);
  const displayError = !available
    ? "unavailable"
    : (error ?? (pagesBlocked ? "pagesUnavailable" : null));
  const errorText =
    displayError === "draftUnconfirmed"
      ? briefCopy.draftUnconfirmed
      : displayError === "paused"
        ? roundBriefGenerationCopy(locale).resultPaused
        : displayError && copy[displayError];

  useEffect(() => {
    if (previewDraft) return;
    const button = previewButton.current;
    (returningFromPreview.current && button && !button.disabled
      ? button
      : heading.current
    )?.focus();
    returningFromPreview.current = false;
  }, [previewDraft]);
  useEffect(() => {
    if (error && !saving && available)
      (error === "stale" || !canSave ? backButton.current : saveButton.current)?.focus();
  }, [available, canSave, error, saving]);
  useEffect(() => {
    function stopRequest() {
      requestRef.current?.abort();
      requestRef.current = null;
    }
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    events.forEach((event) => window.addEventListener(event, stopRequest));
    return () => {
      stopRequest();
      events.forEach((event) => window.removeEventListener(event, stopRequest));
    };
  }, []);
  useEffect(() => {
    if (!available && requestRef.current) {
      requestRef.current.abort();
      requestRef.current = null;
      setSaving(false);
      setError("unavailable");
    }
  }, [available]);

  function updateItem(
    index: number,
    changes: Partial<Pick<ReviewItem, "included" | "required" | "startsPage">>,
  ) {
    setItems((current) =>
      current.map((item, offset) => (offset === index ? { ...item, ...changes } : item)),
    );
    if (error === "pagesUnavailable") setError(null);
  }

  function parseReviewedBriefRequest(creationRequestId: string) {
    return CreateReviewedBriefSurveySchema.safeParse({
      creationRequestId,
      creationContext: { actorId, workspaceId },
      reviewed: true,
      ...draftInput,
      language: brief.language,
    });
  }

  function openPreview() {
    try {
      const input = source ? draftInput : parseReviewedBriefRequest(clientUuid()).data;
      if (!input) {
        setError("invalid");
        return;
      }
      setPreviewDraft(createReviewedBriefSurveyDraft(input, clientUuid));
    } catch {
      setError("invalid");
    }
  }

  async function saveDraft() {
    if (!availability.current || !canSave || requestRef.current || savedId) return;
    let body = attempt;
    if (!body) {
      const id = creationRequestId.current ?? clientUuid();
      const input = source
        ? CreateSourceSurveyBriefDraftSchema.safeParse({
            creationRequestId: id,
            creationContext: { actorId, workspaceId },
            reviewed: true,
            ...(grouped ? { pageBreaks } : {}),
            jobId: source.jobId,
            proposalRevision: source.proposalRevision,
            selection,
          })
        : parseReviewedBriefRequest(id);
      if (!input.success) {
        setError("invalid");
        return;
      }
      // A revised layout still uses the same creation ID in case an earlier write arrives late.
      creationRequestId.current = id;
      body = JSON.stringify(input.data);
    }
    const request = new AbortController();
    requestRef.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    setAttempt(body);
    setSaving(true);
    setError(null);
    try {
      const response = await apiFetch(
        source ? "/v1/surveys/source-brief-drafts" : "/v1/surveys/reviewed-brief-drafts",
        { method: "POST", body, cache: "no-store", signal: request.signal },
      );
      if (requestRef.current !== request || !availability.current) return;
      if (request.signal.aborted) throw new Error("Draft creation timed out");
      const { survey } = CreateReviewedBriefSurveyResponseSchema.parse(response);
      setSavedId(survey.id);
      router.replace(`/surveys/${survey.id}`);
    } catch (caught) {
      if (requestRef.current !== request || !availability.current) return;
      if (caught instanceof ApiClientError) {
        if (caught.status === 401 || caught.code === "SURVEY_BRIEF_IDENTITY_CHANGED") {
          onIdentityChanged();
          return;
        }
        if (
          source &&
          (caught.code === "SURVEY_BRIEF_PROPOSAL_UNAVAILABLE" || caught.code === "CONFLICT")
        ) {
          setAttempt(null);
          setError("stale");
          return;
        }
        if (caught.code === "SURVEY_PAGES_NOT_ENABLED") {
          // The page grant is checked after exact receipt recovery for this operation.
          setAttempt(null);
          setError("pagesUnavailable");
          return;
        }
        if (
          caught.code === "VALIDATION_ERROR" ||
          caught.status === 403 ||
          caught.status === 404 ||
          caught.code === "ROUND_BRIEF_RESULT_PAUSED"
        ) {
          // A denial during retry can mask an earlier successful write.
          if (!attempt) setAttempt(null);
          setError(
            caught.code === "VALIDATION_ERROR"
              ? "invalid"
              : caught.code === "ROUND_BRIEF_RESULT_PAUSED"
                ? "paused"
                : "unavailable",
          );
          return;
        }
        if (caught.code === "IDEMPOTENCY_CONFLICT") {
          setAttempt(null);
          setError("unavailable");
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

  if (previewDraft) {
    return (
      <ReviewedBriefSurveyPreview
        draft={previewDraft}
        language={brief.language}
        locale={locale}
        onBack={() => {
          returningFromPreview.current = true;
          setPreviewDraft(null);
        }}
      />
    );
  }

  return (
    <section
      aria-labelledby="reviewed-survey-heading"
      className={briefStyles.previewPanel}
      lang={locale}
    >
      <header className={briefStyles.panelHeader}>
        <h2 id="reviewed-survey-heading" ref={heading} tabIndex={-1}>
          {copy.review}
        </h2>
        <p>{copy.guide}</p>
        {!source ? <p>{aiCreationDirectionCopy(locale).previewOnly}</p> : null}
        {source ? (
          <p>
            {source.basis === "reviewed-brief"
              ? reviewedBriefGenerationCopy(locale).review
              : copy.checkWording}
          </p>
        ) : null}
      </header>
      <dl className={styles.metadata}>
        <div>
          <dt>{briefCopy.title}</dt>
          <dd lang={brief.language} dir="auto">
            {brief.title}
          </dd>
        </div>
        <div>
          <dt>{copy.description}</dt>
          <dd lang={brief.language} dir="auto">
            {brief.objective}
          </dd>
        </div>
      </dl>
      <ol className={styles.items}>
        {items.map(({ citations, included, question, required, startsPage }, index) => (
          <li key={question.prompt}>
            <fieldset
              className={styles.question}
              disabled={locked || !available || error === "stale"}
              lang={brief.language}
            >
              <legend dir="auto">{question.prompt}</legend>
              {question.type === "poll" ? (
                <ul className={styles.choices}>
                  {question.choices.map((choice) => (
                    <li key={choice}>{choice}</li>
                  ))}
                </ul>
              ) : (
                <dl className={styles.scale}>
                  <div>
                    <dt>{formatNumber(brief.language, reviewedBriefSurveyRatingRange.min)}</dt>
                    <dd>{question.minLabel}</dd>
                  </div>
                  <div>
                    <dt>{formatNumber(brief.language, reviewedBriefSurveyRatingRange.max)}</dt>
                    <dd>{question.maxLabel}</dd>
                  </div>
                </dl>
              )}
              {citations?.length ? (
                <div className={styles.citations}>
                  <strong lang={locale}>{copy.citations}</strong>
                  <ul>
                    {citations.map(({ sourceId, locator, quote }) => (
                      <li key={`${sourceId}:${quote}`}>
                        <span lang="en-CA">{locator}</span>
                        <blockquote dir="auto" lang="">
                          {quote}
                        </blockquote>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className={styles.controls} lang={locale}>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={included}
                    onChange={(event) =>
                      updateItem(
                        index,
                        event.target.checked
                          ? { included: true }
                          : { included: false, startsPage: false },
                      )
                    }
                  />
                  <span>{copy.include}</span>
                </label>
                <label className="field">
                  <span>{copy.response}</span>
                  <select
                    className="select"
                    value={required ? "required" : "optional"}
                    onChange={(event) =>
                      updateItem(index, { required: event.target.value === "required" })
                    }
                  >
                    <option value="optional">{copy.optional}</option>
                    <option value="required">{copy.required}</option>
                  </select>
                </label>
              </div>
              {included && (pagesEnabled || grouped) ? (
                <div className={styles.pagePlacement} lang={locale}>
                  <strong>
                    {pageCopy.untitledPage.replace(
                      "{page}",
                      formatNumber(locale, questionPages[index]!),
                    )}
                  </strong>
                  {index !== selection[0]?.index && (pagesEnabled || startsPage) ? (
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={startsPage}
                        onChange={(event) =>
                          updateItem(index, { startsPage: event.target.checked })
                        }
                      />
                      <span>{copy.startPage}</span>
                    </label>
                  ) : null}
                </div>
              ) : null}
            </fieldset>
          </li>
        ))}
      </ol>
      <div role="status">
        {hasSelection ? (
          <dl className={styles.metadata}>
            <div>
              <dt>{copy.estimatedLength}</dt>
              <dd>{copy.oneMinute}</dd>
            </div>
          </dl>
        ) : null}
      </div>
      {errorText ? (
        <p role="alert" className="error">
          {errorText}
        </p>
      ) : null}
      <div className={briefStyles.actions}>
        {savedId ? (
          <Link className="button" href={`/surveys/${savedId}`}>
            {copy.openDraft}
          </Link>
        ) : (
          <>
            <button
              className="button-quiet"
              type="button"
              disabled={locked}
              onClick={onBack}
              ref={backButton}
            >
              {roundQuestionProposalCopy(locale).back}
            </button>
            <button
              className="button-quiet"
              type="button"
              disabled={!available || !hasSelection || error === "stale" || locked}
              onClick={openPreview}
              ref={previewButton}
            >
              {surveyPageAuthoringCopy(locale).preview}
            </button>
            <button
              className="button"
              disabled={!canSave || saving}
              onClick={() => void saveDraft()}
              ref={saveButton}
              type="button"
            >
              {saving ? briefCopy.creatingDraft : attempt ? briefCopy.retryDraft : copy.createDraft}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
