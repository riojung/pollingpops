"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  RoundBriefInputsSchema,
  RoundBriefJobSchema,
  roundBriefGenerationMatchesInput,
  roundBriefLimits,
  type CreateRoundBriefJob,
  type RoundBrief,
  type RoundBriefGenerationRequest,
  type RoundBriefGenerationResponse,
  type RoundBriefInputRequest,
  type RoundBriefInputs,
  type RoundBriefJob,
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
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { canPreviewRoundBrief, previewRoundBrief } from "../../../lib/round-brief";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import { clientUuid } from "../../../lib/uuid";
import { RoundBriefExcerptPicker } from "./round-brief-excerpt-picker";
import { RoundBriefExcerptReview, RoundBriefInputReview } from "./round-brief-input-review";
import { RoundBriefRevisionHistory, type RevisionHistory } from "./round-brief-revision-history";
import { RoundBriefSourceSummary } from "./round-brief-source-summary";
import {
  RoundBriefSourcePicker,
  type RoundBriefSourceSelection,
} from "./round-brief-source-picker";
import styles from "./round-brief.module.css";

type TurnInputs = {
  prompt: string;
  locale: SupportedLocale;
  inputs?: RoundBriefInputs;
  excerpts: RoundBriefExcerptSelection | null;
  generate: boolean;
};

type TurnReview = { turn: TurnInputs; history?: RevisionHistory };

type GenerationAttempt = {
  id: string;
  turn: TurnInputs;
  input: RoundBriefGenerationRequest;
  admitted: boolean;
};
type GenerationStatus =
  "submitting" | "unconfirmed" | "pending" | "processing" | "paused" | "canceled";
type GenerationError =
  | "approvalUnconfirmed"
  | "cancelUnconfirmed"
  | "expired"
  | "failed"
  | "inputTooLarge"
  | "limit"
  | "resultPaused"
  | "statusUnavailable"
  | "unavailable";

type AcceptedTurn = {
  key: number;
  turn: TurnInputs;
  result: RoundBriefGenerationResponse;
  reviewed: boolean;
};

type RevisionDraft = {
  prompt: string;
  excerpts: RoundBriefExcerptSelection | null;
  needsExcerptSelection: boolean;
};

const generationPath = "/v1/authoring/round-brief/generation";
const generationWaitMs = 60_000;

function waitForGenerationPoll(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 1_000);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function generationExcerpts(selection: RoundBriefExcerptSelection | null) {
  return selection?.sections.map(({ id, locator, text }) => ({ id, locator, text })) ?? [];
}

function reviewRevisionHistory(accepted: AcceptedTurn, turn: TurnInputs): RevisionHistory {
  if (
    JSON.stringify(generationExcerpts(accepted.turn.excerpts)) !==
    JSON.stringify(generationExcerpts(turn.excerpts))
  ) {
    return { state: "excerptsChanged" };
  }
  if (!accepted.result.historyReceipt) return { state: "historyUnavailable" };
  return {
    state: "available",
    selected: false,
    previous: {
      prompt: accepted.turn.prompt,
      brief: accepted.result.brief,
      receipt: accepted.result.historyReceipt,
    },
  };
}

function generationIdentityChanged(error: unknown) {
  return (
    error instanceof ApiClientError &&
    (error.status === 401 || (error.status === 409 && error.code === "CONFLICT"))
  );
}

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
  onIdentityChanged,
}: {
  locale: SupportedLocale;
  actorId: string;
  workspaceId: string;
  onIdentityChanged: () => void;
}) {
  const copy = roundBriefCopy(locale);
  const generationCopy = roundBriefGenerationCopy(locale);
  const inputCopy = roundBriefInputCopy(locale);
  const revisionCopy = roundBriefRevisionCopy(locale);
  const [prompt, setPrompt] = useState("");
  const [accepted, setAccepted] = useState<AcceptedTurn | null>(null);
  const [revisionDraft, setRevisionDraft] = useState<RevisionDraft | null>(null);
  const [selection, setSelection] = useState<RoundBriefSourceSelection>({
    roundId: "",
    starterId: "",
  });
  const [review, setReview] = useState<TurnReview | null>(null);
  const [excerpts, setExcerpts] = useState<RoundBriefExcerptSelection | null>(null);
  const [needsExcerptSelection, setNeedsExcerptSelection] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"changed" | "inputsError" | GenerationError | null>(null);
  const [generationEnabled, setGenerationEnabled] = useState<boolean | null>(null);
  const [generationStatus, setGenerationStatus] = useState<GenerationStatus | null>(null);
  const [canceling, setCanceling] = useState(false);
  const generationAttempt = useRef<GenerationAttempt | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const restorePromptFocus = useRef(false);
  const restoreReviseButtonFocus = useRef(false);
  const displayedReview =
    review?.turn ?? (!revisionDraft && accepted?.reviewed ? accepted.turn : null);
  const composerVisible = !review && (!accepted || Boolean(revisionDraft));
  const composerPrompt = revisionDraft?.prompt ?? prompt;
  const composerExcerpts = revisionDraft ? revisionDraft.excerpts : excerpts;
  const composerNeedsExcerpts = revisionDraft?.needsExcerptSelection ?? needsExcerptSelection;
  const retainedExcerpts =
    revisionDraft?.excerpts === accepted?.turn.excerpts ? revisionDraft?.excerpts : null;
  const hasCatalogSelection = !revisionDraft && Boolean(selection.roundId || selection.starterId);
  const checkingAvailability = generationEnabled === null && !hasCatalogSelection;
  const generationParams = new URLSearchParams({
    expectedActorId: actorId,
    expectedWorkspaceId: workspaceId,
  });
  const generationEndpoint = `${generationPath}?${generationParams}`;
  const generationOpen = generationStatus !== null && generationStatus !== "canceled";
  const generationLocked = Boolean(review?.turn.generate && (pending || generationOpen));

  const focusReviewHeading = useCallback((heading: HTMLHeadingElement | null) => {
    heading?.focus();
  }, []);
  const focusReviseButton = useCallback((button: HTMLButtonElement | null) => {
    if (button && restoreReviseButtonFocus.current) {
      restoreReviseButtonFocus.current = false;
      button.focus();
    }
  }, []);
  const updateExcerpts = useCallback(
    (selected: RoundBriefExcerptSelection | null, needsSelection: boolean) => {
      setExcerpts(selected);
      setNeedsExcerptSelection(needsSelection);
      setError(null);
    },
    [],
  );
  const updateRevisionExcerpts = useCallback(
    (selected: RoundBriefExcerptSelection | null, needsSelection: boolean) => {
      setRevisionDraft((draft) =>
        draft ? { ...draft, excerpts: selected, needsExcerptSelection: needsSelection } : draft,
      );
    },
    [],
  );
  useEffect(() => {
    if (!composerVisible || pending || !restorePromptFocus.current) return;
    restorePromptFocus.current = false;
    promptField.current?.focus();
  }, [composerVisible, pending]);
  useEffect(
    () => () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    },
    [],
  );
  useEffect(() => {
    if (generationStatus === "canceled" && !pending) approveButton.current?.focus();
  }, [generationStatus, pending]);
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    const timeout = window.setTimeout(() => {
      request.abort();
      setGenerationEnabled(false);
    }, 8_000);
    void apiFetch<{ enabled: boolean }>(generationEndpoint, {
      cache: "no-store",
      signal,
    })
      .then(
        (availability) => {
          if (!signal.aborted) setGenerationEnabled(availability?.enabled === true);
        },
        (error: unknown) => {
          if (signal.aborted) return;
          if (generationIdentityChanged(error)) onIdentityChanged();
          else setGenerationEnabled(false);
        },
      )
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      request.abort();
    };
  }, [generationEndpoint, onIdentityChanged]);

  function showResult(turn: TurnInputs, result: RoundBriefGenerationResponse, reviewed: boolean) {
    setAccepted((previous) => ({ key: (previous?.key ?? 0) + 1, turn, result, reviewed }));
    setReview(null);
    setRevisionDraft(null);
    previewHeading.current?.focus();
  }

  function showLocalBrief(turn: TurnInputs, reviewed: boolean) {
    const defaults = roundBriefCopy(turn.locale);
    const starter = turn.inputs?.starter;
    const nextBrief = previewRoundBrief(turn.prompt, {
      audience: starter?.audience ?? defaults.defaultAudience,
      durationMinutes: starter?.durationMinutes,
      language: turn.locale,
      style: defaults.defaultStyle,
      assumptions: [defaults.reviewDefaults, defaults.checkFacts],
    });
    if (!nextBrief) return;
    showResult(turn, { brief: nextBrief, summary: [] }, reviewed);
  }

  function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const turnPrompt = composerPrompt.trim();
    if (
      !turnPrompt ||
      composerNeedsExcerpts ||
      !composerVisible ||
      checkingAvailability ||
      activeRequest.current
    )
      return;
    const generate = Boolean(revisionDraft) || (!hasCatalogSelection && generationEnabled === true);
    const turn = { prompt: turnPrompt, locale, excerpts: composerExcerpts, generate };
    if (revisionDraft && accepted) {
      setReview({ turn, history: reviewRevisionHistory(accepted, turn) });
      return;
    }
    if (!hasCatalogSelection) {
      if (excerpts || generate) setReview({ turn });
      else showLocalBrief(turn, false);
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
        setReview({ turn: { ...turn, inputs } });
      },
    );
  }

  async function runRequest(
    send: (signal: AbortSignal) => Promise<void>,
    onError: (error: unknown) => void,
    timeoutMs?: number,
  ) {
    if (activeRequest.current) return;
    const request = new AbortController();
    activeRequest.current = request;
    setPending(true);
    setError(null);
    let timedOut = false;
    const timeout = timeoutMs
      ? window.setTimeout(() => {
          timedOut = true;
          request.abort();
        }, timeoutMs)
      : undefined;
    try {
      await send(request.signal);
    } catch (error) {
      if (activeRequest.current === request && !request.signal.aborted) onError(error);
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest.current === request) {
        activeRequest.current = null;
        if (timedOut) onError(null);
        if (!request.signal.aborted || timedOut) setPending(false);
      }
    }
  }

  function fetchInputs(body: RoundBriefInputRequest, accept: (inputs: RoundBriefInputs) => void) {
    return runRequest(
      async (signal) => {
        const result = await apiFetch("/v1/authoring/round-brief/inputs", {
          method: "POST",
          body: JSON.stringify(body),
          cache: "no-store",
          signal,
        });
        if (!signal.aborted) accept(RoundBriefInputsSchema.parse(result));
      },
      (error) => {
        if (error instanceof ApiClientError && [401, 403, 404, 409].includes(error.status))
          inputsChanged();
        else setError("inputsError");
      },
    );
  }

  function jobEndpoint(id: string, action = "") {
    return `${generationPath}/${encodeURIComponent(id)}${action}?${generationParams}`;
  }

  function clearGenerationAttempt() {
    generationAttempt.current = null;
    setGenerationStatus(null);
  }

  function showGenerationFailure({ input, turn }: GenerationAttempt, code?: string) {
    if (code === "ROUND_BRIEF_INPUT_TOO_LARGE") setError("inputTooLarge");
    else if (code === "ROUND_BRIEF_GENERATION_LIMIT") setError("limit");
    else if (code === "ROUND_BRIEF_GENERATION_UNAVAILABLE") setError("unavailable");
    else if (input.history && code === "ROUND_BRIEF_HISTORY_TOO_LARGE") {
      setReview({ turn, history: { state: "reapprove", reason: "historyTooLarge" } });
    } else if (input.history && code === "ROUND_BRIEF_HISTORY_STALE") {
      setAccepted((previous) =>
        previous
          ? { ...previous, result: { ...previous.result, historyReceipt: undefined } }
          : previous,
      );
      setReview({ turn, history: { state: "reapprove", reason: "historyStale" } });
    } else setError("failed");
  }

  function acceptGenerationJob(raw: unknown, attempt: GenerationAttempt): RoundBriefJob["status"] {
    const job = RoundBriefJobSchema.parse(raw);
    if (job.id !== attempt.id) throw new Error("The Round brief job ID does not match.");
    if (job.status === "pending" || job.status === "processing") {
      attempt.admitted = true;
      setGenerationStatus(job.status);
      return job.status;
    }

    clearGenerationAttempt();
    if (job.result && roundBriefGenerationMatchesInput(job.result, attempt.input)) {
      showResult(attempt.turn, job.result, true);
    } else if (job.status === "canceled") setGenerationStatus("canceled");
    else if (job.status === "expired") setError("expired");
    else showGenerationFailure(attempt, job.errorCode);
    return job.status;
  }

  async function pollGeneration(
    attempt: GenerationAttempt,
    signal: AbortSignal,
    initialResponse = apiFetch(jobEndpoint(attempt.id), { cache: "no-store", signal }),
  ) {
    let response = await initialResponse;
    while (!signal.aborted) {
      const status = acceptGenerationJob(response, attempt);
      if (status !== "pending" && status !== "processing") return;
      await waitForGenerationPoll(signal);
      if (signal.aborted) return;
      response = await apiFetch(jobEndpoint(attempt.id), { cache: "no-store", signal });
    }
  }

  function handleGenerationAccessError(error: unknown, attempt: GenerationAttempt) {
    if (generationIdentityChanged(error)) {
      onIdentityChanged();
      return true;
    }
    if (!(error instanceof ApiClientError)) return false;
    if (error.status === 503 && error.code === "ROUND_BRIEF_RESULT_PAUSED") {
      attempt.admitted = true;
      setGenerationStatus("paused");
      setError("resultPaused");
      return true;
    }
    // An unconfirmed submission can still be admitting when a status read returns 404.
    if (
      attempt.admitted &&
      error.status === 404 &&
      error.code === "ROUND_BRIEF_GENERATION_UNAVAILABLE"
    ) {
      clearGenerationAttempt();
      showGenerationFailure(attempt, error.code);
      return true;
    }
    return false;
  }

  function generateBrief({ turn, history }: TurnReview) {
    if (activeRequest.current || generationAttempt.current) return;
    const attempt: GenerationAttempt = {
      id: clientUuid(),
      admitted: false,
      turn,
      input: {
        prompt: turn.prompt,
        language: turn.locale,
        excerpts: generationExcerpts(turn.excerpts),
        ...(history?.state === "available" && history.selected
          ? { history: history.previous }
          : {}),
      },
    };
    generationAttempt.current = attempt;
    setGenerationStatus("submitting");
    void runRequest(
      (signal) => {
        const body: CreateRoundBriefJob = { requestId: attempt.id, ...attempt.input };
        return pollGeneration(
          attempt,
          signal,
          apiFetch(generationEndpoint, {
            method: "POST",
            body: JSON.stringify(body),
            cache: "no-store",
            signal,
          }),
        );
      },
      (error) => {
        if (handleGenerationAccessError(error, attempt)) return;
        if (attempt.admitted) setError("statusUnavailable");
        else if (
          error instanceof ApiClientError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408
        ) {
          clearGenerationAttempt();
          showGenerationFailure(attempt, error.code);
        } else {
          setGenerationStatus("unconfirmed");
          setError("approvalUnconfirmed");
        }
      },
      generationWaitMs,
    );
  }

  function checkGenerationStatus() {
    const attempt = generationAttempt.current;
    if (!attempt) return;
    void runRequest(
      (signal) => pollGeneration(attempt, signal),
      (error) => {
        if (!handleGenerationAccessError(error, attempt))
          setError(generationStatus === "paused" ? "resultPaused" : "statusUnavailable");
      },
      generationWaitMs,
    );
  }

  function cancelGeneration() {
    const attempt = generationAttempt.current;
    if (!attempt || canceling || generationStatus === "paused") return;
    activeRequest.current?.abort();
    activeRequest.current = null;
    if (!attempt.admitted) setGenerationStatus("unconfirmed");
    setCanceling(true);
    void runRequest(
      async (signal) => {
        const response = await apiFetch(jobEndpoint(attempt.id, "/cancel"), {
          method: "POST",
          cache: "no-store",
          signal,
        });
        if (signal.aborted) return;
        const status = acceptGenerationJob(response, attempt);
        if (status === "pending" || status === "processing") setError("cancelUnconfirmed");
      },
      (error) => {
        if (!handleGenerationAccessError(error, attempt)) setError("cancelUnconfirmed");
      },
      8_000,
    ).finally(() => setCanceling(false));
  }

  function approveInputs() {
    if (!review) return;
    const { turn } = review;
    if (turn.generate) {
      void generateBrief(review);
      return;
    }
    const reviewedInputs = turn.inputs;
    if (!reviewedInputs) {
      showLocalBrief(turn, true);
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
        showLocalBrief(turn, true);
      },
    );
  }

  function continueWithPreview() {
    if (!review || generationAttempt.current) return;
    setError(null);
    clearGenerationAttempt();
    showLocalBrief({ ...review.turn, generate: false }, true);
  }

  function inputsChanged() {
    restorePromptFocus.current = true;
    setReview(null);
    setError("changed");
  }

  function closeReview() {
    if (generationAttempt.current) return false;
    activeRequest.current?.abort();
    activeRequest.current = null;
    setPending(false);
    clearGenerationAttempt();
    setError(null);
    setReview(null);
    return true;
  }

  function backToInputs() {
    if (closeReview()) restorePromptFocus.current = true;
  }

  function startRevision() {
    if (!accepted?.turn.generate) return;
    restorePromptFocus.current = true;
    setRevisionDraft({
      prompt: "",
      excerpts: accepted.turn.excerpts,
      needsExcerptSelection: false,
    });
  }

  function cancelRevision() {
    if (!closeReview()) return;
    restorePromptFocus.current = false;
    restoreReviseButtonFocus.current = true;
    setRevisionDraft(null);
  }

  function discardBrief() {
    backToInputs();
    setAccepted(null);
  }

  function selectHistory(selected: boolean) {
    if (generationAttempt.current) return;
    clearGenerationAttempt();
    setError(null);
    setReview((current) =>
      current?.history?.state === "available"
        ? { ...current, history: { ...current.history, selected } }
        : current,
    );
  }

  const canRetryGeneration =
    generationStatus === "canceled" ||
    error === "expired" ||
    error === "failed" ||
    error === "limit" ||
    error === "unavailable";
  const approvalLabel = review?.history
    ? review.history.state === "reapprove"
      ? revisionCopy.approveWithoutHistory
      : revisionCopy.approve
    : review?.turn.generate
      ? canRetryGeneration
        ? generationCopy.retry
        : generationCopy.approve
      : pending
        ? inputCopy.checking
        : inputCopy.approve;
  const generationMessage = canceling
    ? generationCopy.canceling
    : generationStatus === "pending"
      ? generationCopy.queued
      : generationStatus === "processing"
        ? generationCopy.generating
        : generationStatus === "canceled"
          ? generationCopy.canceled
          : generationStatus === "submitting"
            ? generationCopy.submitting
            : null;

  return (
    <div className={styles.workspace}>
      <section aria-labelledby="round-brief-chat" className={styles.chatPanel}>
        <header className={styles.panelHeader}>
          <h2 id="round-brief-chat">{copy.chat}</h2>
        </header>
        {error ? (
          <p className="error" role="alert">
            {error === "changed" || error === "inputsError"
              ? inputCopy[error]
              : generationCopy[error]}
          </p>
        ) : null}
        {displayedReview ? (
          <RoundBriefInputReview
            approved={!review}
            briefLocale={displayedReview.locale}
            excerpts={displayedReview.excerpts}
            generate={displayedReview.generate}
            headingRef={review ? focusReviewHeading : undefined}
            inputs={displayedReview.inputs}
            locale={locale}
            prompt={displayedReview.prompt}
            revision={Boolean(review?.history)}
          >
            {review?.history ? (
              <RoundBriefRevisionHistory
                disabled={generationLocked}
                history={review.history}
                locale={locale}
                onSelect={selectHistory}
              />
            ) : null}
            {review ? (
              <div className={styles.actions}>
                {error !== "inputTooLarge" ? (
                  <button
                    className="button"
                    disabled={pending || generationOpen}
                    onClick={approveInputs}
                    ref={approveButton}
                    type="button"
                  >
                    {approvalLabel}
                  </button>
                ) : null}
                {generationOpen && !pending ? (
                  <button className="button" onClick={checkGenerationStatus} type="button">
                    {generationCopy.checkStatus}
                  </button>
                ) : null}
                {generationOpen && generationStatus !== "paused" ? (
                  <button
                    className="button-quiet"
                    disabled={canceling}
                    onClick={cancelGeneration}
                    type="button"
                  >
                    {generationCopy.cancel}
                  </button>
                ) : null}
                {(canRetryGeneration || error === "inputTooLarge") && !revisionDraft ? (
                  <button className="button-quiet" onClick={continueWithPreview} type="button">
                    {generationCopy.browserPreview}
                  </button>
                ) : null}
                <button
                  className="button-quiet"
                  disabled={generationLocked}
                  onClick={backToInputs}
                  type="button"
                >
                  {inputCopy.back}
                </button>
                {revisionDraft ? (
                  <button
                    className="button-quiet"
                    disabled={generationLocked}
                    onClick={cancelRevision}
                    type="button"
                  >
                    {revisionCopy.cancel}
                  </button>
                ) : null}
              </div>
            ) : null}
            {generationMessage && !error ? (
              <p className={styles.status} role="status">
                {generationMessage}
              </p>
            ) : null}
          </RoundBriefInputReview>
        ) : accepted && !revisionDraft ? (
          <>
            <blockquote className={styles.promptMessage} dir="auto">
              {accepted.turn.prompt}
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
                <span>{revisionDraft ? revisionCopy.prompt : copy.prompt}</span>
                <textarea
                  className="textarea"
                  dir="auto"
                  disabled={pending}
                  maxLength={roundBriefLimits.prompt}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (revisionDraft) {
                      setRevisionDraft((draft) => (draft ? { ...draft, prompt: value } : draft));
                    } else setPrompt(value);
                  }}
                  ref={promptField}
                  required
                  rows={4}
                  spellCheck={false}
                  value={composerPrompt}
                />
              </label>
              {revisionDraft ? null : (
                <RoundBriefSourcePicker
                  disabled={pending}
                  locale={locale}
                  onChange={(value) => {
                    setSelection(value);
                    setError(null);
                  }}
                  selection={selection}
                />
              )}
              {retainedExcerpts ? (
                <RoundBriefExcerptReview excerpts={retainedExcerpts} locale={locale}>
                  <div className={styles.actions}>
                    <button
                      className="button-quiet"
                      onClick={() => updateRevisionExcerpts(null, false)}
                      type="button"
                    >
                      {revisionCopy.removeExcerpts}
                    </button>
                  </div>
                </RoundBriefExcerptReview>
              ) : null}
            </>
          ) : null}
          <div hidden={Boolean(revisionDraft)}>
            <RoundBriefExcerptPicker
              actorId={actorId}
              disabled={!composerVisible || Boolean(revisionDraft) || pending}
              locale={locale}
              needsSelection={needsExcerptSelection}
              onChange={updateExcerpts}
              workspaceId={workspaceId}
            />
          </div>
          {revisionDraft ? (
            <RoundBriefExcerptPicker
              actorId={actorId}
              disabled={!composerVisible || pending}
              locale={locale}
              needsSelection={revisionDraft.needsExcerptSelection}
              onChange={updateRevisionExcerpts}
              workspaceId={workspaceId}
            />
          ) : null}
          <div className={styles.actions}>
            <button
              className="button"
              disabled={
                pending || checkingAvailability || composerNeedsExcerpts || !composerPrompt.trim()
              }
              type="submit"
            >
              {pending || checkingAvailability
                ? inputCopy.checking
                : revisionDraft || hasCatalogSelection || excerpts || generationEnabled
                  ? inputCopy.review
                  : copy.previewAction}
            </button>
            {revisionDraft ? (
              <button className="button-quiet" onClick={cancelRevision} type="button">
                {revisionCopy.cancel}
              </button>
            ) : null}
          </div>
        </form>
      </section>
      <section aria-labelledby="round-brief-preview" className={styles.previewPanel}>
        <header className={styles.panelHeader}>
          <h2 id="round-brief-preview" ref={previewHeading} tabIndex={-1}>
            {copy.previewTitle}
          </h2>
          {revisionDraft ? <p>{revisionCopy.currentBrief}</p> : null}
        </header>
        {accepted ? (
          <>
            <BriefFields
              key={accepted.key}
              brief={accepted.result.brief}
              copy={copy}
              objectiveIsExcerpt={
                !accepted.turn.generate && accepted.result.brief.objective !== accepted.turn.prompt
              }
            />
            {accepted.result.summary.length && accepted.turn.excerpts ? (
              <RoundBriefSourceSummary
                briefLanguage={accepted.result.brief.language}
                excerpts={accepted.turn.excerpts.sections}
                locale={locale}
                summary={accepted.result.summary}
              />
            ) : null}
            {!revisionDraft ? (
              <div className={styles.actions}>
                {accepted.turn.generate ? (
                  <button
                    className="button"
                    onClick={startRevision}
                    ref={focusReviseButton}
                    type="button"
                  >
                    {revisionCopy.revise}
                  </button>
                ) : null}
                <button className="button-quiet" onClick={discardBrief} type="button">
                  {copy.discard}
                </button>
              </div>
            ) : null}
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
  const invalidate = useCallback(() => setInvalidatedIdentity(identity), [identity]);
  useEffect(() => {
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    events.forEach((event) => window.addEventListener(event, invalidate));
    return () => events.forEach((event) => window.removeEventListener(event, invalidate));
  }, [invalidate]);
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
      onIdentityChanged={invalidate}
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
