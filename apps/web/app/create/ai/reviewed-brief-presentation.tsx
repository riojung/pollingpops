"use client";

import {
  CreateReviewedBriefPresentationSchema,
  CreateSourcePresentationBriefDraftSchema,
  createReviewedBriefPresentationScene,
  type ReviewedBriefPresentationSlide,
  type RoundBrief,
  type RoundBriefGenerationResponse,
  type SupportedLocale,
} from "@openround/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { NativeSceneFitFeedback } from "../../../components/presentation/native-scene-fit-feedback";
import { NativeSceneView } from "../../../components/presentation/native-scene-view";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { formatNumber } from "../../../lib/i18n/format";
import { reviewedPresentationCopy } from "../../../lib/i18n/reviewed-presentation-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { sourcePresentationCopy } from "../../../lib/i18n/source-presentation-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { clientUuid } from "../../../lib/uuid";
import styles from "./reviewed-brief-presentation.module.css";

export function reviewedBriefSlides(brief: RoundBrief): ReviewedBriefPresentationSlide[] {
  const copy = reviewedPresentationCopy(brief.language);
  const briefCopy = roundBriefCopy(brief.language);
  return [
    {
      title: brief.title,
      body: brief.objective,
      speakerNotes: [
        `${briefCopy.audience}: ${brief.audience}`,
        `${briefCopy.duration}: ${formatNumber(brief.language, brief.durationMinutes)}`,
        `${briefCopy.style}: ${brief.style}`,
        "",
        briefCopy.assumptions,
        ...brief.assumptions.map((assumption) => `• ${assumption}`),
      ].join("\n"),
    },
    {
      title: copy.discussionTitle,
      body: copy.discussionBody,
      speakerNotes: copy.discussionCue,
    },
    {
      title: copy.nextStepsTitle,
      body: copy.nextStepsBody,
      speakerNotes: copy.nextStepsCue,
    },
  ];
}

function SlidePreview({
  slide,
  locale,
  language,
}: {
  slide: ReviewedBriefPresentationSlide;
  locale: SupportedLocale;
  language: SupportedLocale;
}) {
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  const scene = useMemo(
    () => createReviewedBriefPresentationScene(slide, "title", "body", language),
    [language, slide],
  );
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => {
      if (node.clientWidth > 0) setScale(node.clientWidth / 1280);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  return (
    <div ref={root}>
      <div ref={viewport} className={styles.viewport} aria-hidden="true" inert>
        <div className={styles.plane} style={{ transform: `scale(${scale})` }}>
          <NativeSceneView
            scene={scene}
            fixedLayout
            motionStatic
            locale={locale}
            contentLocale={language}
          />
        </div>
      </div>
      <NativeSceneFitFeedback root={root} scene={scene} locale={locale} />
    </div>
  );
}

type DraftError = "draftUnconfirmed" | "draftInvalid" | "unavailable" | "stale" | "paused";

export type SourcePresentationSlideReview = {
  jobId: string;
  proposalRevision: string;
  slides: NonNullable<RoundBriefGenerationResponse["presentationProposal"]>["slides"];
};

export function ReviewedBriefPresentation({
  actorId,
  workspaceId,
  brief,
  locale,
  available,
  source,
  onBack,
  onIdentityChanged,
}: {
  actorId: string;
  workspaceId: string;
  brief: RoundBrief;
  locale: SupportedLocale;
  available: boolean;
  source?: SourcePresentationSlideReview;
  onBack: () => void;
  onIdentityChanged: () => void;
}) {
  const router = useRouter();
  const copy = reviewedPresentationCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const sourceCopy = sourcePresentationCopy(locale);
  const slides = useMemo(() => source?.slides ?? reviewedBriefSlides(brief), [brief, source]);
  const [selection, setSelection] = useState<number[]>([]);
  const [attempt, setAttempt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<DraftError | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const availability = useRef(available);
  availability.current = available;
  const locked = Boolean(attempt || savedId);
  const canSave = available && selection.length > 0 && error !== "stale";
  const errorText =
    !available || error === "unavailable"
      ? copy.unavailable
      : error === "stale"
        ? sourceCopy.stale
        : error === "paused"
          ? sourceCopy.resultPaused
          : error && briefCopy[error];

  useEffect(() => heading.current?.focus(), []);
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

  async function saveDraft() {
    if (!availability.current || !canSave || requestRef.current || savedId) return;
    let body = attempt;
    if (!body) {
      const creation = {
        creationRequestId: clientUuid(),
        creationContext: { actorId, workspaceId },
        reviewed: true,
      };
      const input = source
        ? CreateSourcePresentationBriefDraftSchema.safeParse({
            ...creation,
            jobId: source.jobId,
            proposalRevision: source.proposalRevision,
            slideIndices: slides.flatMap((_, index) => (selection.includes(index) ? [index] : [])),
          })
        : CreateReviewedBriefPresentationSchema.safeParse({
            title: brief.title,
            description: brief.objective,
            language: brief.language,
            ...creation,
            slides: slides.filter((_, index) => selection.includes(index)),
          });
      if (!input.success) {
        setError("draftInvalid");
        return;
      }
      body = JSON.stringify(input.data);
    }
    const request = new AbortController();
    requestRef.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    setAttempt(body);
    setSaving(true);
    setError(null);
    try {
      const response = await apiFetch<{ presentation?: { id: unknown } }>(
        source
          ? "/v1/presentations/source-brief-drafts"
          : "/v1/presentations/reviewed-brief-drafts",
        { method: "POST", cache: "no-store", body, signal: request.signal },
      );
      if (requestRef.current !== request || !availability.current) return;
      const id = CreateReviewedBriefPresentationSchema.shape.creationRequestId.safeParse(
        response?.presentation?.id,
      );
      if (!id.success || request.signal.aborted) {
        setError("draftUnconfirmed");
        return;
      }
      setSavedId(id.data);
      router.replace(`/presentation/${id.data}`);
    } catch (caught) {
      if (requestRef.current !== request || !availability.current) return;
      if (caught instanceof ApiClientError) {
        if (caught.status === 401 || caught.code === "PRESENTATION_BRIEF_IDENTITY_CHANGED") {
          onIdentityChanged();
          return;
        }
        if (
          caught.code === "VALIDATION_ERROR" ||
          caught.code === "CREATION_TARGET_DELETED" ||
          caught.code === "CONFLICT" ||
          (source && caught.code === "PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE")
        ) {
          setAttempt(null);
          setError(
            caught.code === "VALIDATION_ERROR" ? "draftInvalid" : source ? "stale" : "unavailable",
          );
          return;
        }
        if (
          caught.status === 403 ||
          caught.status === 404 ||
          (source && caught.code === "ROUND_BRIEF_RESULT_PAUSED")
        ) {
          // An access denial on a retry can mask a successful first write.
          if (!attempt) setAttempt(null);
          setError(caught.code === "ROUND_BRIEF_RESULT_PAUSED" ? "paused" : "unavailable");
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
    <section
      aria-labelledby="reviewed-presentation-heading"
      className={styles.review}
      lang={locale}
    >
      <header>
        <h2 id="reviewed-presentation-heading" ref={heading} tabIndex={-1}>
          {copy.review}
        </h2>
        <p id="reviewed-presentation-guide">{copy.guide}</p>
        {source ? <p>{sourceCopy.checkClaims}</p> : null}
      </header>
      <dl className={styles.metadata}>
        <div>
          <dt>{briefCopy.title}</dt>
          <dd lang={brief.language}>{brief.title}</dd>
        </div>
        <div>
          <dt>{copy.description}</dt>
          <dd lang={brief.language}>{brief.objective}</dd>
        </div>
      </dl>
      <fieldset
        aria-labelledby="reviewed-presentation-heading"
        aria-describedby="reviewed-presentation-guide"
        className={styles.slides}
        disabled={locked || !available}
      >
        {slides.map((slide, index) => {
          const label = copy.includeSlide.replace("{number}", formatNumber(locale, index + 1));
          const [before, after] = label.split("{title}");
          const citations = source?.slides[index]?.citations;
          return (
            <div className={styles.slide} key={index}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={selection.includes(index)}
                  onChange={(event) => {
                    const include = event.target.checked;
                    setSelection((current) =>
                      include ? [...current, index] : current.filter((item) => item !== index),
                    );
                  }}
                />
                <span>
                  {before}
                  <span lang={brief.language}>{slide.title}</span>
                  {after}
                </span>
              </label>
              <SlidePreview slide={slide} locale={locale} language={brief.language} />
              <p className={styles.text} lang={brief.language}>
                {slide.body}
              </p>
              {citations?.length ? (
                <div className={styles.citations}>
                  <h3>{sourceCopy.citations}</h3>
                  <ul>
                    {citations.map(({ sourceId, locator, quote }, citationIndex) => (
                      <li key={`${sourceId}:${citationIndex}`}>
                        <strong lang="en-CA">{locator}</strong>
                        <blockquote className={styles.text} dir="auto" lang="">
                          {quote}
                        </blockquote>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <details className={styles.notes}>
                <summary>{copy.facilitatorCues}</summary>
                <p className="muted">{copy.privateCues}</p>
                <p className={styles.text} lang={brief.language}>
                  {slide.speakerNotes}
                </p>
              </details>
            </div>
          );
        })}
      </fieldset>
      <footer className={styles.footer}>
        <p role="status" className="muted">
          {copy.selectedSlides
            .replace("{count}", formatNumber(locale, selection.length))
            .replace("{total}", formatNumber(locale, slides.length))}
        </p>
        {errorText ? (
          <p role="alert" className="error">
            {errorText}
          </p>
        ) : null}
        <div className="button-row">
          {savedId ? (
            <Link className="button" href={`/presentation/${savedId}`}>
              {copy.openDraft}
            </Link>
          ) : (
            <button
              className="button"
              type="button"
              disabled={saving || !canSave}
              onClick={() => void saveDraft()}
            >
              {saving ? briefCopy.creatingDraft : attempt ? briefCopy.retryDraft : copy.createDraft}
            </button>
          )}
          <button className="button-quiet" type="button" disabled={locked} onClick={onBack}>
            {roundQuestionProposalCopy(locale).back}
          </button>
        </div>
      </footer>
    </section>
  );
}
