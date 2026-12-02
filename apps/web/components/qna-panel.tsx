"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  QnaPage,
  QnaQuestion,
  QnaSettings,
  QnaSpotlightCommand,
  QnaSpotlightResponse,
  ScopedQnaCommand,
  ScopedQnaPage,
} from "@openround/contracts";
import { apiFetch, ApiClientError, humanError, isRetryableReadError } from "../lib/api";
import { createPresentationQnaClient } from "../lib/presentation-qna";
import { clientUuid } from "../lib/uuid";
import { createInFlightRefreshCoalescer, createReadRetryScheduler } from "../lib/refresh-queue";
import { useLocale } from "./locale-provider";
import type { MessageKey } from "../lib/i18n/catalog";
import {
  localizeQnaModerationError,
  localizeQnaSelfName,
  qnaModerationCopy,
} from "../lib/i18n/qna-moderation-copy";

type QnaPanelProps = {
  role: "participant" | "moderator" | "observer";
  sessionId: string;
  token: string;
  revision: number;
  scopeKind?: "round" | "presentation";
  sessionFinished?: boolean;
  pollSpotlight?: boolean;
};

type PanelPage = QnaPage & Partial<Pick<ScopedQnaPage, "audienceSeq" | "lifecycle">>;
type PendingAction = {
  key: string;
  command: ScopedQnaCommand;
  success: MessageKey | "";
  done?: () => void;
};

export function QnaPanel({
  role,
  sessionId,
  token,
  revision,
  scopeKind = "round",
  sessionFinished = false,
  pollSpotlight = false,
}: QnaPanelProps) {
  const { locale, t } = useLocale();
  const copy = qnaModerationCopy(locale);
  const [page, setPage] = useState<PanelPage | null>(null);
  const [questionBody, setQuestionBody] = useState("");
  const [replyBodies, setReplyBodies] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<MessageKey | "">("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [spotlightBusy, setSpotlightBusy] = useState(false);
  const spotlightTrigger = useRef<HTMLButtonElement | null>(null);
  const spotlightStatus = useRef<HTMLParagraphElement>(null);
  const spotlitQuestionStatus = useRef<HTMLSpanElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const loadRequest = useRef(0);
  const refreshQueue = useRef(createInFlightRefreshCoalescer<void>());
  const readRetry = useRef(createReadRetryScheduler());
  const pageSequence = useRef<number | undefined>(undefined);
  const generation = useRef(0);
  const pendingRef = useRef<PendingAction | null>(null);
  const writeInFlight = useRef(false);
  const scoped = useMemo(
    () => (scopeKind === "presentation" ? createPresentationQnaClient(sessionId, token) : null),
    [scopeKind, sessionId, token],
  );
  const spotlightHelpId = `${scopeKind}-qna-spotlight-help`;
  const statusLabel = (status: QnaQuestion["status"]) => t(`live.qna.status.${status}`);

  const request = useCallback(
    <T,>(path: string, init: RequestInit = {}) =>
      apiFetch<T>(path, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${token}` },
      }),
    [token],
  );

  const load = useCallback(
    async (
      cursor?: string,
      mode: "replace" | "append" | "spotlight" = "replace",
    ): Promise<void> => {
      if (!token) return;
      const key = `${scopeKind}:${sessionId}:${role}:${token}`;
      const spotlightOnly = mode === "spotlight";
      if (spotlightOnly && (writeInFlight.current || refreshQueue.current.isActive(key))) return;
      const currentGeneration = generation.current;
      await refreshQueue.current.run(
        key,
        async () => {
          if (currentGeneration !== generation.current) return;
          let append = mode === "append";
          // Invalidate only when a read starts, not when another refresh is queued.
          const requestId = ++loadRequest.current;
          const signal = spotlightOnly ? AbortSignal.timeout(3_000) : undefined;
          if (!spotlightOnly) readRetry.current.clearPending();
          try {
            const query = new URLSearchParams({ limit: "30" });
            if (cursor) query.set("cursor", cursor);
            const includeSpotlight = role === "moderator";
            let loaded: PanelPage = scoped
              ? await scoped.page({
                  cursor,
                  includeSpotlight,
                  limit: spotlightOnly ? 1 : 30,
                  signal,
                })
              : await request<QnaPage>(
                  `/v1/sessions/${sessionId}/qna/questions?${query.toString()}`,
                  { cache: "no-store" },
                );
            if (requestId !== loadRequest.current || currentGeneration !== generation.current)
              return;
            if (scoped && spotlightOnly && loaded.audienceSeq === pageSequence.current) {
              // Spotlight updates leave the audience sequence unchanged. Retain any loaded pages.
              setPage((current) =>
                current && current.spotlightQuestionId !== loaded.spotlightQuestionId
                  ? { ...current, spotlightQuestionId: loaded.spotlightQuestionId }
                  : current,
              );
              return;
            }
            if (
              scoped &&
              (append || spotlightOnly) &&
              loaded.audienceSeq !== pageSequence.current
            ) {
              // A changed sequence invalidates older pages: they may contain removed content.
              loaded = await scoped.page({ includeSpotlight, signal });
              append = false;
              if (requestId !== loadRequest.current || currentGeneration !== generation.current)
                return;
            }
            if (
              loaded.audienceSeq !== undefined &&
              pageSequence.current !== undefined &&
              loaded.audienceSeq < pageSequence.current
            )
              return;
            pageSequence.current = loaded.audienceSeq;
            setPage((current) =>
              loaded &&
              loaded.audienceSeq !== undefined &&
              current?.audienceSeq &&
              loaded.audienceSeq < current.audienceSeq
                ? current
                : append && current
                  ? {
                      ...loaded,
                      questions: [
                        ...new Map(
                          [...current.questions, ...loaded.questions].map((question) => [
                            question.id,
                            question,
                          ]),
                        ).values(),
                      ],
                    }
                  : loaded,
            );
            setError("");
            readRetry.current.reset();
          } catch (caught) {
            if (requestId !== loadRequest.current || currentGeneration !== generation.current)
              return;
            if (spotlightOnly && (signal?.aborted || isRetryableReadError(caught))) return;
            if (
              scoped ||
              (caught instanceof ApiClientError && [401, 403, 404].includes(caught.status))
            ) {
              setPage(null);
            } else if (
              role === "moderator" &&
              caught instanceof ApiClientError &&
              caught.code === "QNA_DISABLED"
            ) {
              setPage((current) =>
                current
                  ? {
                      ...current,
                      settings: { ...current.settings, enabled: false },
                      spotlightQuestionId: undefined,
                    }
                  : current,
              );
            }
            setError(humanError(caught));
            if (isRetryableReadError(caught)) {
              readRetry.current.schedule(() => {
                if (currentGeneration === generation.current) void load();
              });
            } else readRetry.current.reset();
          }
        },
        true,
      );
    },
    [request, role, scoped, scopeKind, sessionId, token],
  );

  useEffect(() => {
    generation.current += 1;
    pageSequence.current = undefined;
    readRetry.current.reset();
    setPage(null);
    pendingRef.current = null;
    writeInFlight.current = false;
    setPending(null);
    setQuestionBody("");
    setReplyBodies({});
    setBusyKey("");
    setSpotlightBusy(false);
    spotlightTrigger.current = null;
    setError("");
    setNotice("");
    return () => {
      generation.current += 1;
      loadRequest.current += 1;
      readRetry.current.reset();
    };
  }, [sessionId, token, scopeKind, role]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  async function runScoped(action: PendingAction) {
    if (!scoped || writeInFlight.current) return;
    writeInFlight.current = true;
    const currentGeneration = generation.current;
    pendingRef.current = action;
    setPending(action);
    setBusyKey(action.key);
    setError("");
    setNotice("");
    try {
      await scoped.command(action.command);
      if (currentGeneration !== generation.current) return;
      pendingRef.current = null;
      setPending(null);
      action.done?.();
      setNotice(action.success);
      await load();
    } catch (caught) {
      if (currentGeneration !== generation.current) return;
      // Keep the exact command/key on uncertain delivery; never synthesize a second intent.
      if (caught instanceof ApiClientError && caught.status < 500) {
        pendingRef.current = null;
        setPending(null);
        await load();
      }
      setError(humanError(caught));
    } finally {
      if (currentGeneration === generation.current) {
        writeInFlight.current = false;
        setBusyKey("");
      }
    }
  }

  async function perform(
    key: string,
    action: () => Promise<unknown>,
    success: MessageKey | "" = "",
  ) {
    setBusyKey(key);
    setError("");
    setNotice("");
    try {
      await action();
      if (success) setNotice(success);
      await load();
    } catch (caught) {
      setError(humanError(caught));
    } finally {
      setBusyKey("");
    }
  }

  async function submitQuestion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = questionBody.trim();
    if (!body) return;
    if (scoped) {
      if (pendingRef.current) return;
      await runScoped({
        key: "new-question",
        command: { type: "question.create", body, idempotencyKey: clientUuid() },
        success:
          page?.settings.moderationMode === "pre"
            ? "live.qna.questionSentForReview"
            : "live.qna.questionShared",
        done: () => setQuestionBody(""),
      });
      return;
    }
    await perform(
      "new-question",
      async () => {
        await request(`/v1/sessions/${sessionId}/qna/questions`, {
          method: "POST",
          body: JSON.stringify({ body }),
        });
        setQuestionBody("");
      },
      page?.settings.moderationMode === "pre"
        ? "live.qna.questionSentForReview"
        : "live.qna.questionShared",
    );
  }

  async function submitReply(questionId: string) {
    if (role === "observer" || scoped) return;
    const body = replyBodies[questionId]?.trim();
    if (!body) return;
    await perform(
      `reply:${questionId}`,
      async () => {
        await request(`/v1/sessions/${sessionId}/qna/questions/${questionId}/replies`, {
          method: "POST",
          body: JSON.stringify({ body }),
        });
        setReplyBodies((current) => ({ ...current, [questionId]: "" }));
      },
      role === "moderator" ? "live.qna.replyPublished" : "live.qna.replySubmitted",
    );
  }

  async function setVote(question: QnaQuestion) {
    if (scoped) {
      if (pendingRef.current) return;
      await runScoped({
        key: `vote:${question.id}`,
        command: {
          type: "vote.set",
          questionId: question.id,
          voted: !question.votedByMe,
          idempotencyKey: clientUuid(),
        },
        success: "",
      });
      return;
    }
    await perform(`vote:${question.id}`, () =>
      request(`/v1/sessions/${sessionId}/qna/questions/${question.id}/vote`, {
        method: question.votedByMe ? "DELETE" : "POST",
      }),
    );
  }

  async function moderate(
    question: QnaQuestion,
    status: QnaQuestion["status"],
    banParticipant = false,
  ) {
    if (scoped) {
      if (pendingRef.current || !page?.audienceSeq) return;
      await runScoped({
        key: `moderate:${question.id}`,
        command: {
          type: "question.moderate",
          questionId: question.id,
          status,
          label: question.label,
          banAuthor: banParticipant,
          expectedAudienceSeq: page.audienceSeq,
          idempotencyKey: clientUuid(),
        },
        success: "",
      });
      return;
    }
    await perform(`moderate:${question.id}`, () =>
      request(`/v1/sessions/${sessionId}/qna/questions/${question.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status, label: question.label, banParticipant }),
      }),
    );
  }

  async function moderateReply(replyId: string, status: "pending" | "published" | "removed") {
    await perform(`moderate-reply:${replyId}`, () =>
      request(`/v1/sessions/${sessionId}/qna/replies/${replyId}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    );
  }

  async function updateSettings(update: Partial<QnaSettings>) {
    if (scoped) {
      if (pendingRef.current || !page?.audienceSeq) return;
      await runScoped({
        key: "settings",
        command: {
          type: "settings.update",
          settings: { ...page.settings, ...update, participantReplies: false },
          expectedAudienceSeq: page.audienceSeq,
          idempotencyKey: clientUuid(),
        },
        success: "",
      });
      return;
    }
    await perform("settings", async () => {
      const settings = await request<QnaSettings>(`/v1/sessions/${sessionId}/qna/settings`, {
        method: "PATCH",
        body: JSON.stringify(update),
      });
      setPage((current) => (current ? { ...current, settings } : current));
    });
  }

  const settings = page?.settings;
  const visibleQuestions = page?.questions ?? [];
  const closed = page?.lifecycle === "closed";
  const mutationDisabled = closed || !!busyKey || !!pending || spotlightBusy;
  const spotlightQuestionId = page?.spotlightQuestionId;
  const showSpotlightControls =
    role === "moderator" &&
    !sessionFinished &&
    !closed &&
    settings?.enabled &&
    spotlightQuestionId !== undefined;
  const displayError = localizeQnaModerationError(locale, error);

  useEffect(() => {
    if (!scoped || !pollSpotlight || !showSpotlightControls) return;
    const timer = window.setInterval(() => void load(undefined, "spotlight"), 3_000);
    return () => window.clearInterval(timer);
  }, [scoped, pollSpotlight, showSpotlightControls, load]);

  useEffect(() => {
    const trigger = spotlightTrigger.current;
    if (spotlightBusy || !trigger) return;
    spotlightTrigger.current = null;
    if (document.activeElement !== document.body && document.activeElement !== trigger) return;
    const target = trigger.isConnected
      ? trigger
      : (spotlitQuestionStatus.current ?? spotlightStatus.current ?? refreshButton.current);
    target?.focus();
  }, [spotlightBusy]);

  async function updateSpotlight(command: QnaSpotlightCommand, trigger: HTMLButtonElement) {
    if (!showSpotlightControls || mutationDisabled || writeInFlight.current) return;
    const currentGeneration = generation.current;
    writeInFlight.current = true;
    if (document.activeElement === trigger) spotlightTrigger.current = trigger;
    setSpotlightBusy(true);
    setError("");
    setNotice("");
    let failed = false;
    try {
      if (scoped) {
        await scoped.setSpotlight({
          questionId: command.action === "show" ? command.questionId : null,
          expectedQuestionId: spotlightQuestionId,
        });
      } else {
        await request<QnaSpotlightResponse>(`/v1/sessions/${sessionId}/qna/spotlight`, {
          method: "PATCH",
          body: JSON.stringify(command),
          signal: AbortSignal.timeout(8_000),
        });
      }
    } catch {
      failed = true;
    }
    if (currentGeneration !== generation.current) return;
    await load();
    if (currentGeneration !== generation.current) return;
    if (failed)
      setError("Could not update the projector spotlight. Check its status and try again.");
    writeInFlight.current = false;
    setSpotlightBusy(false);
  }

  return (
    <section className="panel qna-panel" lang={locale} aria-labelledby={`qna-heading-${role}`}>
      <div className="qna-heading">
        <div>
          <p className="eyebrow">{t("live.qna.eyebrow")}</p>
          <h2 id={`qna-heading-${role}`}>{t("live.qna.title")}</h2>
        </div>
        <button
          className="button-quiet small-button"
          onClick={() => void load()}
          ref={refreshButton}
          type="button"
        >
          {t("live.qna.refresh")}
        </button>
      </div>

      {error ? (
        <p className="error" lang={displayError.language} role="alert">
          {displayError.text}
        </p>
      ) : null}
      {notice ? (
        <p className="success" role="status">
          {t(notice)}
        </p>
      ) : null}
      {scoped ? (
        <p className="notice">
          {copy(
            "The facilitator can see your session alias. Anonymous public display hides it from the room, not from the facilitator.",
          )}
        </p>
      ) : null}
      {closed ? (
        <p className="notice">{copy("This Presentation has ended. Q&A is now read-only.")}</p>
      ) : null}
      {pending && !busyKey ? (
        <button className="button" onClick={() => void runScoped(pending)} type="button">
          {copy("Retry the same Q&A action")}
        </button>
      ) : null}

      {role === "moderator" && settings ? (
        <fieldset
          className="qna-settings"
          disabled={scoped ? mutationDisabled : busyKey === "settings"}
        >
          <legend>{t("live.qna.controls")}</legend>
          <label className="checkbox-field">
            <input
              checked={settings.enabled}
              onChange={(event) => void updateSettings({ enabled: event.target.checked })}
              type="checkbox"
            />
            {t("live.qna.enable")}
          </label>
          <label className="field qna-setting-field">
            <span className="field-label">{t("live.qna.publicNames")}</span>
            <select
              className="select"
              onChange={(event) =>
                void updateSettings({
                  displayMode: event.target.value as QnaSettings["displayMode"],
                })
              }
              value={settings.displayMode}
            >
              <option value="anonymous_public">{t("live.qna.anonymousToParticipants")}</option>
              <option value="alias_public">{t("live.qna.showAliases")}</option>
            </select>
          </label>
          <label className="field qna-setting-field">
            <span className="field-label">{t("live.qna.moderation")}</span>
            <select
              className="select"
              onChange={(event) =>
                void updateSettings({
                  moderationMode: event.target.value as QnaSettings["moderationMode"],
                })
              }
              value={settings.moderationMode}
            >
              <option value="pre">{t("live.qna.reviewBeforePublishing")}</option>
              <option value="post">{t("live.qna.publishImmediately")}</option>
            </select>
          </label>
          {!scoped ? (
            <label className="checkbox-field">
              <input
                checked={settings.participantReplies}
                onChange={(event) =>
                  void updateSettings({ participantReplies: event.target.checked })
                }
                type="checkbox"
              />
              {t("live.qna.allowParticipantReplies")}
            </label>
          ) : null}
        </fieldset>
      ) : null}

      {showSpotlightControls ? (
        <div className="qna-spotlight-controls">
          <p className="muted" id={spotlightHelpId}>
            {copy(
              scoped
                ? "Showing a question temporarily covers the Presentation stage. Hide the spotlight to restore the live stage."
                : "Showing a question temporarily replaces the projector view. Participant devices stay the same. Hide the spotlight to return to the Round.",
            )}
          </p>
          <div className="button-row">
            <p aria-atomic="true" ref={spotlightStatus} role="status" tabIndex={-1}>
              {copy(spotlightQuestionId ? "Question on projector" : "No question on projector")}
            </p>
            {spotlightQuestionId ? (
              <button
                className="button-quiet small-button"
                disabled={mutationDisabled}
                onClick={(event) =>
                  void updateSpotlight(
                    { action: "hide", questionId: spotlightQuestionId },
                    event.currentTarget,
                  )
                }
                type="button"
              >
                {copy("Hide spotlight")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {role === "participant" && settings?.enabled && !closed ? (
        <form className="qna-compose" onSubmit={(event) => void submitQuestion(event)}>
          <label className="field" htmlFor="qna-question-body">
            <span className="field-label">{t("live.qna.askFacilitator")}</span>
            <textarea
              className="textarea"
              id="qna-question-body"
              lang={questionBody.trim() ? "" : locale}
              maxLength={1_000}
              onChange={(event) => setQuestionBody(event.target.value)}
              placeholder={t("live.qna.questionPlaceholder")}
              value={questionBody}
            />
          </label>
          <div className="button-row">
            <button
              className="button"
              disabled={
                (scoped ? mutationDisabled : busyKey === "new-question") || !questionBody.trim()
              }
              type="submit"
            >
              {busyKey === "new-question" ? t("live.qna.sending") : t("live.qna.askQuestion")}
            </button>
            <small className="muted">
              {settings.moderationMode === "pre"
                ? t("live.qna.reviewNotice")
                : t("live.qna.immediateNotice")}
            </small>
          </div>
        </form>
      ) : role === "participant" && settings && !closed ? (
        <p className="notice">{t("live.qna.paused")}</p>
      ) : null}

      {!page && !error ? (
        <p className="muted" role="status">
          {t("live.qna.loading")}
        </p>
      ) : null}
      {page && visibleQuestions.length === 0 ? (
        <p className="qna-empty">{t("live.qna.empty")}</p>
      ) : null}
      <ol className="qna-list">
        {visibleQuestions.map((question) => {
          const authorName = localizeQnaSelfName(locale, role, question.author, "question");
          return (
            <li className="qna-question" key={question.id}>
              <div className="qna-question-meta">
                <span>
                  <strong lang={authorName.language}>{authorName.text}</strong> ·{" "}
                  {statusLabel(question.status)}
                </span>
                <span>{t("live.qna.votes", { count: question.voteCount })}</span>
              </div>
              <p className="qna-question-body" lang="">
                {question.body}
              </p>
              {question.label ? (
                <span className="status-pill" lang="">
                  {question.label}
                </span>
              ) : null}

              {role === "participant" &&
              ["published", "answered"].includes(question.status) &&
              !closed ? (
                <button
                  aria-pressed={question.votedByMe}
                  className="button-quiet small-button"
                  disabled={scoped ? mutationDisabled : busyKey === `vote:${question.id}`}
                  onClick={() => void setVote(question)}
                  type="button"
                >
                  {question.votedByMe ? t("live.qna.removeVote") : t("live.qna.sameQuestion")}
                </button>
              ) : null}

              {role === "moderator" ? (
                <fieldset
                  className="button-row qna-moderation-actions"
                  disabled={scoped ? mutationDisabled : false}
                >
                  <legend className="sr-only">{t("live.qna.controls")}</legend>
                  {showSpotlightControls && question.status === "published" ? (
                    spotlightQuestionId === question.id ? (
                      <span className="status-pill" ref={spotlitQuestionStatus} tabIndex={-1}>
                        {copy("On projector")}
                      </span>
                    ) : (
                      <button
                        aria-describedby={spotlightHelpId}
                        className="button-quiet small-button"
                        disabled={mutationDisabled}
                        onClick={(event) =>
                          void updateSpotlight(
                            { action: "show", questionId: question.id },
                            event.currentTarget,
                          )
                        }
                        type="button"
                      >
                        {copy("Show on projector")}
                      </button>
                    )
                  ) : null}
                  {scoped && question.status === "published" ? (
                    <button
                      className="button-quiet small-button"
                      onClick={() => void moderate(question, "answered")}
                      type="button"
                    >
                      {copy("Mark answered")}
                    </button>
                  ) : null}
                  {question.status === "pending" ? (
                    <button
                      className="button small-button"
                      disabled={busyKey === `moderate:${question.id}`}
                      onClick={() => void moderate(question, "published")}
                      type="button"
                    >
                      {t("live.qna.publish")}
                    </button>
                  ) : null}
                  {!["dismissed", "removed"].includes(question.status) ? (
                    <button
                      className="button-quiet small-button"
                      disabled={busyKey === `moderate:${question.id}`}
                      onClick={() => void moderate(question, "dismissed")}
                      type="button"
                    >
                      {t("live.qna.dismiss")}
                    </button>
                  ) : null}
                  {question.status !== "removed" ? (
                    <button
                      className="button-danger small-button"
                      disabled={busyKey === `moderate:${question.id}`}
                      onClick={() => void moderate(question, "removed")}
                      type="button"
                    >
                      {t("live.qna.remove")}
                    </button>
                  ) : null}
                  {(question.moderationParticipantId || scoped) && question.status !== "removed" ? (
                    <button
                      className="button-danger small-button"
                      disabled={busyKey === `moderate:${question.id}`}
                      onClick={() =>
                        window.confirm(t("live.qna.removeAndBlockConfirm")) &&
                        void moderate(question, "removed", true)
                      }
                      type="button"
                    >
                      {t("live.qna.removeAndBlock")}
                    </button>
                  ) : null}
                </fieldset>
              ) : null}

              {question.replies.length > 0 ? (
                <ul className="qna-replies" aria-label={t("live.qna.replies")}>
                  {question.replies.map((reply) => {
                    const replyName = localizeQnaSelfName(locale, role, reply.author, "reply");
                    return (
                      <li key={reply.id}>
                        <p>
                          <strong lang={replyName.language}>{replyName.text}</strong> ·{" "}
                          <span lang="">{reply.body}</span>
                        </p>
                        {role === "moderator" && reply.status === "pending" ? (
                          <div className="button-row">
                            <button
                              className="button-quiet small-button"
                              disabled={busyKey === `moderate-reply:${reply.id}`}
                              onClick={() => void moderateReply(reply.id, "published")}
                              type="button"
                            >
                              {t("live.qna.publishReply")}
                            </button>
                            <button
                              className="button-danger small-button"
                              disabled={busyKey === `moderate-reply:${reply.id}`}
                              onClick={() => void moderateReply(reply.id, "removed")}
                              type="button"
                            >
                              {t("live.qna.removeReply")}
                            </button>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {!scoped &&
              (role === "moderator" ||
                (role === "participant" &&
                  settings?.participantReplies &&
                  ["published", "answered"].includes(question.status))) &&
              question.status !== "removed" ? (
                <div className="qna-reply-compose">
                  <label className="field" htmlFor={`qna-reply-${question.id}`}>
                    <span className="field-label">
                      {role === "moderator"
                        ? t("live.qna.facilitatorReply")
                        : t("live.qna.addReply")}
                    </span>
                    <textarea
                      className="textarea"
                      id={`qna-reply-${question.id}`}
                      lang=""
                      maxLength={1_000}
                      onChange={(event) =>
                        setReplyBodies((current) => ({
                          ...current,
                          [question.id]: event.target.value,
                        }))
                      }
                      value={replyBodies[question.id] ?? ""}
                    />
                  </label>
                  <button
                    className="button-quiet small-button"
                    disabled={
                      busyKey === `reply:${question.id}` || !replyBodies[question.id]?.trim()
                    }
                    onClick={() => void submitReply(question.id)}
                    type="button"
                  >
                    {t("live.qna.reply")}
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {page?.nextCursor ? (
        <button
          className="button-quiet"
          onClick={() => void load(page.nextCursor ?? undefined, "append")}
          type="button"
        >
          {t("live.qna.loadOlder")}
        </button>
      ) : null}
    </section>
  );
}
