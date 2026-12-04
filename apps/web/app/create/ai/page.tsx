"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  RoundBriefInputsSchema,
  roundBriefLimits,
  type RoundBrief,
  type RoundBriefInputRequest,
  type RoundBriefInputs,
  type SupportedLocale,
} from "@openround/contracts";
import { useLocale } from "../../../components/locale-provider";
import { useWorkspace, WorkspaceProvider } from "../../../components/workspace/workspace-provider";
import { WorkspaceShell } from "../../../components/workspace/workspace-shell";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { localeOptions } from "../../../lib/i18n/config";
import { creationGoalMessages } from "../../../lib/i18n/creation-goal-messages";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { canPreviewRoundBrief, previewRoundBrief } from "../../../lib/round-brief";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { RoundBriefExcerptPicker } from "./round-brief-excerpt-picker";
import { RoundBriefInputReview } from "./round-brief-input-review";
import {
  RoundBriefSourcePicker,
  type RoundBriefSourceSelection,
} from "./round-brief-source-picker";
import styles from "./round-brief.module.css";

function BriefFields({
  brief,
  copy,
  objectiveIsExcerpt,
}: {
  brief: RoundBrief;
  copy: ReturnType<typeof roundBriefCopy>;
  objectiveIsExcerpt: boolean;
}) {
  return (
    <>
      <div className={styles.briefFields}>
        <label className="field">
          <span>{copy.title}</span>
          <input
            className="input"
            defaultValue={brief.title}
            maxLength={roundBriefLimits.title}
            spellCheck={false}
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
            defaultValue={brief.objective}
            maxLength={roundBriefLimits.objective}
            rows={3}
            spellCheck={false}
          />
        </label>
        {objectiveIsExcerpt ? (
          <p className={`${styles.status} muted`} id="round-brief-objective-excerpt">
            {copy.objectiveExcerpt}
          </p>
        ) : null}
      </div>
      <aside className={styles.assumptions} aria-labelledby="round-brief-assumptions">
        <h3 id="round-brief-assumptions">{copy.assumptions}</h3>
        <ul>
          {brief.assumptions.map((assumption) => (
            <li key={assumption}>{assumption}</li>
          ))}
        </ul>
      </aside>
    </>
  );
}

function RoundBriefPreview({
  locale,
  actorId,
  workspaceId,
}: {
  locale: SupportedLocale;
  actorId: string;
  workspaceId: string;
}) {
  const copy = roundBriefCopy(locale);
  const inputCopy = roundBriefInputCopy(locale);
  const [prompt, setPrompt] = useState("");
  const [brief, setBrief] = useState<RoundBrief | null>(null);
  const [selection, setSelection] = useState<RoundBriefSourceSelection>({
    roundId: "",
    starterId: "",
  });
  const [review, setReview] = useState<{
    prompt: string;
    locale: SupportedLocale;
    inputs?: RoundBriefInputs;
    excerpts: RoundBriefExcerptSelection | null;
  } | null>(null);
  const [excerpts, setExcerpts] = useState<RoundBriefExcerptSelection | null>(null);
  const [needsExcerptSelection, setNeedsExcerptSelection] = useState(false);
  const [pending, setPending] = useState(false);
  const [inputError, setInputError] = useState<"changed" | "inputsError" | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const restorePromptFocus = useRef(false);
  const composerVisible = !review && !brief;
  const focusReviewHeading = useCallback((heading: HTMLHeadingElement | null) => {
    heading?.focus();
  }, []);
  const updateExcerpts = useCallback(
    (selected: RoundBriefExcerptSelection | null, needsSelection: boolean) => {
      setExcerpts(selected);
      setNeedsExcerptSelection(needsSelection);
      setInputError(null);
    },
    [],
  );
  useEffect(() => {
    if (!composerVisible || pending || !restorePromptFocus.current) return;
    restorePromptFocus.current = false;
    promptField.current?.focus();
  }, [composerVisible, pending]);
  useEffect(() => () => activeRequest.current?.abort(), []);

  const hasCatalogSelection = Boolean(selection.roundId || selection.starterId);

  function showBrief(
    turnPrompt: string,
    turnLocale: SupportedLocale,
    starter?: RoundBriefInputs["starter"],
  ) {
    const defaults = roundBriefCopy(turnLocale);
    const nextBrief = previewRoundBrief(turnPrompt, {
      audience: starter?.audience ?? defaults.defaultAudience,
      durationMinutes: starter?.durationMinutes,
      language: turnLocale,
      style: defaults.defaultStyle,
      assumptions: [defaults.reviewDefaults, defaults.checkFacts],
    });
    if (!nextBrief) return;
    setBrief(nextBrief);
    previewHeading.current?.focus();
  }

  function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const turnPrompt = prompt.trim();
    if (!turnPrompt || needsExcerptSelection || !composerVisible || activeRequest.current) return;
    const turn = { prompt: turnPrompt, locale, excerpts };
    if (!hasCatalogSelection) {
      if (excerpts) setReview(turn);
      else showBrief(turnPrompt, locale);
      return;
    }
    const { roundId, starterId } = selection;
    void fetchInputs(
      {
        mode: "resolve",
        actorId,
        workspaceId,
        roundId: roundId || undefined,
        starter: starterId ? { id: starterId, locale } : undefined,
      },
      (inputs) => {
        if (
          inputs.round?.ref.id !== (roundId || undefined) ||
          inputs.starter?.ref.id !== (starterId || undefined) ||
          (inputs.starter && inputs.starter.ref.locale !== locale)
        ) {
          inputsChanged();
          return;
        }
        setReview({ ...turn, inputs });
      },
    );
  }

  async function fetchInputs(
    body: RoundBriefInputRequest,
    accept: (inputs: RoundBriefInputs) => void,
  ) {
    if (activeRequest.current) return;
    const request = new AbortController();
    activeRequest.current = request;
    setPending(true);
    setInputError(null);
    try {
      const result = await apiFetch("/v1/authoring/round-brief/inputs", {
        method: "POST",
        body: JSON.stringify(body),
        cache: "no-store",
        signal: request.signal,
      });
      if (!request.signal.aborted) accept(RoundBriefInputsSchema.parse(result));
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiClientError && [401, 403, 404, 409].includes(error.status))
        inputsChanged();
      else setInputError("inputsError");
    } finally {
      if (activeRequest.current === request && !request.signal.aborted) {
        activeRequest.current = null;
        setPending(false);
      }
    }
  }

  function approveInputs() {
    if (!review) return;
    const reviewedInputs = review.inputs;
    if (!reviewedInputs) {
      showBrief(review.prompt, review.locale);
      return;
    }
    void fetchInputs(
      {
        mode: "verify",
        actorId,
        workspaceId,
        round: reviewedInputs.round?.ref,
        starter: reviewedInputs.starter?.ref,
      },
      (inputs) => {
        // Review remains valid only for the exact displayed projection.
        if (JSON.stringify(inputs) !== JSON.stringify(reviewedInputs)) {
          inputsChanged();
          return;
        }
        showBrief(review.prompt, review.locale, inputs.starter);
      },
    );
  }

  function inputsChanged() {
    restorePromptFocus.current = true;
    setReview(null);
    setInputError("changed");
  }

  function discardBrief() {
    activeRequest.current?.abort();
    activeRequest.current = null;
    restorePromptFocus.current = true;
    setPending(false);
    setInputError(null);
    setReview(null);
    setBrief(null);
  }

  return (
    <div className={styles.workspace}>
      <section aria-labelledby="round-brief-chat" className={styles.chatPanel}>
        <header className={styles.panelHeader}>
          <h2 id="round-brief-chat">{copy.chat}</h2>
        </header>
        {inputError ? (
          <p className="error" role="alert">
            {inputCopy[inputError]}
          </p>
        ) : null}
        {review ? (
          <RoundBriefInputReview
            approved={Boolean(brief)}
            briefLocale={review.locale}
            excerpts={review.excerpts}
            headingRef={focusReviewHeading}
            inputs={review.inputs}
            locale={locale}
            prompt={review.prompt}
          >
            {brief ? null : (
              <div className={styles.actions}>
                <button className="button" disabled={pending} onClick={approveInputs} type="button">
                  {pending ? inputCopy.checking : inputCopy.approve}
                </button>
                <button className="button-quiet" onClick={discardBrief} type="button">
                  {inputCopy.back}
                </button>
              </div>
            )}
          </RoundBriefInputReview>
        ) : brief ? (
          <>
            <blockquote className={styles.promptMessage} dir="auto">
              {prompt.trim()}
            </blockquote>
            <p className={styles.status} role="status">
              {copy.ready}
            </p>
          </>
        ) : null}
        <form className={styles.composer} hidden={!composerVisible} onSubmit={buildPreview}>
          {composerVisible ? (
            <>
              <label className="field">
                <span>{copy.prompt}</span>
                <textarea
                  className="textarea"
                  dir="auto"
                  disabled={pending}
                  maxLength={roundBriefLimits.prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  ref={promptField}
                  required
                  rows={4}
                  spellCheck={false}
                  value={prompt}
                />
              </label>
              <RoundBriefSourcePicker
                disabled={pending}
                locale={locale}
                onChange={(value) => {
                  setSelection(value);
                  setInputError(null);
                }}
                selection={selection}
              />
            </>
          ) : null}
          <RoundBriefExcerptPicker
            actorId={actorId}
            disabled={!composerVisible || pending}
            locale={locale}
            needsSelection={needsExcerptSelection}
            onChange={updateExcerpts}
            workspaceId={workspaceId}
          />
          <div className={styles.actions}>
            <button
              className="button"
              disabled={pending || needsExcerptSelection || !prompt.trim()}
              type="submit"
            >
              {pending
                ? inputCopy.checking
                : hasCatalogSelection || excerpts
                  ? inputCopy.review
                  : copy.previewAction}
            </button>
          </div>
        </form>
      </section>
      <section aria-labelledby="round-brief-preview" className={styles.previewPanel}>
        <header className={styles.panelHeader}>
          <h2 id="round-brief-preview" ref={previewHeading} tabIndex={-1}>
            {copy.previewTitle}
          </h2>
        </header>
        {brief ? (
          <>
            <BriefFields
              brief={brief}
              copy={copy}
              objectiveIsExcerpt={brief.objective !== (review?.prompt ?? prompt.trim())}
            />
            <div className={styles.actions}>
              <button className="button-quiet" onClick={discardBrief} type="button">
                {copy.discard}
              </button>
            </div>
          </>
        ) : (
          <div className={styles.emptyState}>
            <p>{copy.empty}</p>
          </div>
        )}
      </section>
    </div>
  );
}

function CreateAiContent() {
  const { locale } = useLocale();
  const { creator, canEdit, productFeatures } = useWorkspace();
  const identity = creator ? `${creator.userId}:${creator.workspaceId}` : null;
  const [invalidatedIdentity, setInvalidatedIdentity] = useState<string | null>(null);
  useEffect(() => {
    const invalidate = () => setInvalidatedIdentity(identity);
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    events.forEach((event) => window.addEventListener(event, invalidate));
    return () => events.forEach((event) => window.removeEventListener(event, invalidate));
  }, [identity]);
  if (
    !creator ||
    identity === invalidatedIdentity ||
    !canPreviewRoundBrief(canEdit, productFeatures)
  ) {
    return <p role="status">{roundBriefCopy(locale).unavailable}</p>;
  }
  return (
    <RoundBriefPreview
      key={identity}
      actorId={creator.userId}
      workspaceId={creator.workspaceId}
      locale={locale}
    />
  );
}

export default function CreateAiPage() {
  const { locale } = useLocale();
  const copy = roundBriefCopy(locale);
  return (
    <WorkspaceProvider>
      <WorkspaceShell
        actions={
          <Link className="button-quiet" href="/create">
            {creationGoalMessages(locale).allGoals}
          </Link>
        }
        description={copy.description}
        eyebrow={copy.previewOnly}
        title={copy.create}
        translationLevel="full"
      >
        <CreateAiContent />
      </WorkspaceShell>
    </WorkspaceProvider>
  );
}
