"use client";

import {
  CreateRoundBriefDraftResponseSchema,
  roundBriefLimits,
  type CreateRoundBriefDraft,
  type RoundBrief,
  type SupportedLocale,
} from "@openround/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ApiClientError, apiFetch } from "../../../lib/api";
import { localeOptions } from "../../../lib/i18n/config";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { clientUuid } from "../../../lib/uuid";
import styles from "./round-brief.module.css";

type DraftError = "draftUnconfirmed" | "draftUnavailable" | "draftInvalid";

export function RoundBriefDraftEditor({
  actorId,
  brief,
  children,
  locale,
  objectiveIsExcerpt,
  onDiscard,
  onIdentityChanged,
  onRevise,
  reviseButtonRef,
  revising,
  workspaceId,
}: {
  actorId: string;
  brief: RoundBrief;
  children?: ReactNode;
  locale: SupportedLocale;
  objectiveIsExcerpt: boolean;
  onDiscard: () => void;
  onIdentityChanged: () => void;
  onRevise?: () => void;
  reviseButtonRef: Ref<HTMLButtonElement>;
  revising: boolean;
  workspaceId: string;
}) {
  const router = useRouter();
  const copy = roundBriefCopy(locale);
  const [title, setTitle] = useState(brief.title);
  const [objective, setObjective] = useState(brief.objective);
  const [attempt, setAttempt] = useState<CreateRoundBriefDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<DraftError | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const locked = Boolean(attempt || savedId);
  const draftHref = savedId ? `/quiz/${savedId}` : null;

  useEffect(
    () => () => {
      requestRef.current?.abort();
      requestRef.current = null;
    },
    [],
  );

  async function saveDraft() {
    if (requestRef.current || revising || savedId || !title.trim()) return;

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
      <fieldset className={styles.briefFields} disabled={locked}>
        <label className="field">
          <span>{copy.title}</span>
          <input
            className="input"
            maxLength={roundBriefLimits.title}
            onChange={(event) => setTitle(event.target.value)}
            required
            spellCheck={false}
            value={title}
          />
        </label>
        <div className={styles.fieldPair}>
          <label className="field">
            <span>{copy.audience}</span>
            <input
              className="input"
              defaultValue={brief.audience}
              maxLength={roundBriefLimits.audience}
              spellCheck={false}
            />
          </label>
          <label className="field">
            <span>{copy.duration}</span>
            <input
              className="input"
              defaultValue={brief.durationMinutes}
              max={roundBriefLimits.durationMinutes}
              min={1}
              step={1}
              type="number"
            />
          </label>
          <label className="field">
            <span>{copy.language}</span>
            <select className="select" defaultValue={brief.language}>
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
              defaultValue={brief.style}
              maxLength={roundBriefLimits.style}
              spellCheck={false}
            />
          </label>
        </div>
        <label className="field">
          <span>{copy.objective}</span>
          <textarea
            aria-describedby={objectiveIsExcerpt ? "round-brief-objective-excerpt" : undefined}
            className="textarea"
            maxLength={roundBriefLimits.objective}
            onChange={(event) => setObjective(event.target.value)}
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
              <p className={`${styles.status} muted`}>{copy.draftGuide}</p>
              <div className={styles.actions}>
                <button
                  className="button"
                  disabled={saving || !title.trim()}
                  onClick={saveDraft}
                  type="button"
                >
                  {saving ? copy.creatingDraft : attempt ? copy.retryDraft : copy.createDraft}
                </button>
                {onRevise ? (
                  <button
                    className="button-quiet"
                    disabled={locked}
                    onClick={onRevise}
                    ref={reviseButtonRef}
                    type="button"
                  >
                    {roundBriefRevisionCopy(locale).revise}
                  </button>
                ) : null}
                <button
                  className="button-quiet"
                  disabled={locked}
                  onClick={onDiscard}
                  type="button"
                >
                  {copy.discard}
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
