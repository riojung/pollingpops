import { useId, useLayoutEffect, useRef, useState } from "react";
import type { PresentationQnaTranscriptPage } from "@openround/contracts";
import { useLocale } from "../../../../components/locale-provider";
import styles from "../../../../components/presentation-live/presentation-live.module.css";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../../../lib/api";
import { formatDateTime, formatNumber } from "../../../../lib/i18n/format";
import { presentationQnaTranscriptCopy } from "../../../../lib/i18n/presentation-qna-transcript-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../../lib/idle-session";
import {
  fetchPresentationQnaTranscript,
  fetchPresentationQnaTranscriptCsv,
} from "../../../../lib/presentation-qna-transcript-client";
import { downloadPresentationReportFile } from "../../../../lib/presentation-report-export";
import workspace from "./report-workspace.module.css";

type Pending = "read" | "more" | "csv";
type Notice =
  | "changed"
  | "loadFailed"
  | "unavailable"
  | "downloadFailed"
  | "downloadStarted"
  | "downloadUnavailable"
  | "downloadTooLarge";

interface TranscriptView {
  opened: boolean;
  page: PresentationQnaTranscriptPage | null;
  pending: Pending | null;
  notice: Notice | null;
}

const initialView: TranscriptView = { opened: false, page: null, pending: null, notice: null };
const authorityEvents = [
  AUTH_CHANGE_EVENT,
  SESSION_LOGOUT_EVENT,
  SESSION_EXPIRED_EVENT,
  "polling-pops:workspace-updated",
];

function readDenied(error: ApiClientError) {
  return [401, 403, 404, 410].includes(error.status) || error.code === "QNA_TRANSCRIPT_NOT_READY";
}

export function PresentationQnaTranscript({
  sessionId,
  canDownload,
  canUseReport,
}: {
  sessionId: string;
  canDownload: boolean;
  canUseReport: () => boolean;
}) {
  const headingId = useId();
  const { locale, t } = useLocale();
  const copy = presentationQnaTranscriptCopy(locale);
  const [view, setView] = useState<TranscriptView | null>(initialView);
  const currentView = useRef<TranscriptView | null>(initialView);
  const request = useRef<AbortController | null>(null);
  const primaryAction = useRef<HTMLButtonElement>(null);
  const moreAction = useRef<HTMLButtonElement>(null);
  const downloadAction = useRef<HTMLButtonElement>(null);
  const questionList = useRef<HTMLOListElement>(null);
  const focusAfterUpdate = useRef<{
    from: HTMLButtonElement;
    questionIndex?: number;
  } | null>(null);

  function publish(next: TranscriptView | null) {
    currentView.current = next;
    setView(next);
  }

  useLayoutEffect(() => {
    currentView.current = initialView;
    function stop() {
      currentView.current = null;
      request.current?.abort();
      request.current = null;
    }
    function invalidate() {
      stop();
      setView(null);
    }
    // The report keys this panel by its read authority. Session events also stop pending
    // requests immediately while the report waits for its account refresh or redirect.
    authorityEvents.forEach((event) => window.addEventListener(event, invalidate));
    return () => {
      stop();
      authorityEvents.forEach((event) => window.removeEventListener(event, invalidate));
    };
  }, []);

  useLayoutEffect(() => {
    const target = focusAfterUpdate.current;
    focusAfterUpdate.current = null;
    if (!target) return;
    const triggerRemoved = !target.from.isConnected;
    if (document.activeElement !== (triggerRemoved ? document.body : target.from)) return;
    const question =
      target.questionIndex === undefined
        ? null
        : questionList.current?.children.item(target.questionIndex);
    if (question && question instanceof HTMLElement) question.focus();
    else if (triggerRemoved) primaryAction.current?.focus();
  }, [view]);

  function begin(pending: Pending, page: PresentationQnaTranscriptPage | null) {
    if (!view || currentView.current !== view || request.current || !canUseReport()) return null;
    const controller = new AbortController();
    request.current = controller;
    publish({ opened: true, page, pending, notice: null });
    return controller;
  }

  function current(controller: AbortController) {
    return request.current === controller && !controller.signal.aborted && canUseReport();
  }

  function complete(
    page: PresentationQnaTranscriptPage | null,
    notice: Notice | null,
    action?: HTMLButtonElement | null,
    questionIndex?: number,
  ) {
    if (action && document.activeElement === action)
      focusAfterUpdate.current = { from: action, questionIndex };
    request.current = null;
    publish({ opened: true, page, pending: null, notice });
  }

  async function read(more = false) {
    const previous = more ? view?.page : null;
    if (more && !previous?.nextCursor) return;
    const controller = begin(more ? "more" : "read", previous ?? null);
    if (!controller) return;
    try {
      const page = await fetchPresentationQnaTranscript(
        sessionId,
        previous?.nextCursor ?? null,
        controller.signal,
      );
      if (!current(controller)) return;
      if (!previous || page.status !== "available") {
        complete(page, null, moreAction.current);
      } else if (page.audienceSeq !== previous.audienceSeq) {
        complete(null, "changed", moreAction.current);
      } else {
        complete(
          { ...page, questions: [...previous.questions, ...page.questions] },
          null,
          moreAction.current,
          previous.questions.length,
        );
      }
    } catch (caught) {
      if (!current(controller)) return;
      let notice: Notice = "loadFailed";
      if (caught instanceof ApiClientError) {
        if (caught.code === "QNA_TRANSCRIPT_CHANGED" || (more && caught.status === 422))
          notice = "changed";
        else if (readDenied(caught)) notice = "unavailable";
      }
      complete(null, notice, moreAction.current);
    }
  }

  async function download() {
    const page = view?.page;
    if (!canDownload || !page?.canExport) return;
    const controller = begin("csv", page);
    if (!controller) return;
    try {
      const blob = await fetchPresentationQnaTranscriptCsv(sessionId, controller.signal);
      if (!current(controller)) return;
      downloadPresentationReportFile(blob, `polling-pops-presentation-qna-${sessionId}.csv`);
      if (current(controller)) complete(page, "downloadStarted");
    } catch (caught) {
      if (!current(controller)) return;
      if (caught instanceof ApiClientError) {
        if (
          caught.code === "QNA_TRANSCRIPT_SUPPRESSED" ||
          caught.code === "QNA_TRANSCRIPT_CHANGED"
        ) {
          complete(null, "changed", downloadAction.current);
          return;
        }
        if (readDenied(caught)) {
          complete(null, "unavailable", downloadAction.current);
          return;
        }
        if (caught.status === 402) {
          complete({ ...page, canExport: false }, "downloadUnavailable", downloadAction.current);
          return;
        }
        if (caught.status === 413) {
          complete(page, "downloadTooLarge");
          return;
        }
      }
      complete(page, "downloadFailed");
    }
  }

  if (!view) return null;
  const { page, pending, notice } = view;
  const primaryLabel = !view.opened
    ? "view"
    : notice === "loadFailed" || notice === "unavailable"
      ? "retry"
      : "refresh";
  let status = "";
  if (pending === "csv") status = copy("preparingCsv");
  else if (pending) status = t("live.qna.loading");
  else if (notice === "downloadStarted") status = copy(notice);
  else if (page?.status === "not_enabled") status = copy("notEnabled");
  else if (page?.status === "suppressed") status = copy("suppressed");
  else if (page?.questions.length)
    status = copy("count", formatNumber(locale, page.questions.length));
  else if (page) status = copy("empty");

  return (
    <section className={`${styles.reportCard} ${workspace.transcript}`} aria-labelledby={headingId}>
      <h2 id={headingId}>{copy("heading")}</h2>
      <p className={workspace.transcriptDescription}>{copy("description")}</p>
      <div className={`${workspace.actions} ${workspace.transcriptActions}`}>
        <button
          className="button-quiet"
          type="button"
          ref={primaryAction}
          aria-disabled={pending !== null}
          onClick={() => void read()}
        >
          {copy(primaryLabel)}
        </button>
        {canDownload && page?.canExport ? (
          <button
            className="button-quiet"
            type="button"
            ref={downloadAction}
            aria-disabled={pending !== null}
            onClick={() => void download()}
          >
            {copy("download")}
          </button>
        ) : null}
      </div>
      <p className={status ? workspace.transcriptStatus : "sr-only"} role="status">
        {status}
      </p>
      {notice && notice !== "downloadStarted" ? (
        <p className="error" role="alert">
          {copy(notice)}
        </p>
      ) : null}
      {page?.questions.length &&
      (!canDownload || !page.canExport) &&
      notice !== "downloadUnavailable" ? (
        <p className={workspace.transcriptStatus}>{copy("downloadUnavailable")}</p>
      ) : null}
      {page?.questions.length ? (
        <ol
          ref={questionList}
          className={workspace.transcriptQuestions}
          aria-busy={pending === "more"}
        >
          {page.questions.map((question) => (
            <li key={question.id} tabIndex={-1}>
              <p className={workspace.transcriptQuestion} dir="auto" lang="">
                {question.body}
              </p>
              <p className={workspace.transcriptMetadata}>
                <span>
                  {question.status === "answered"
                    ? t("live.qna.status.answered")
                    : copy("published")}
                </span>
                <span>
                  {t("live.qna.votes", { count: formatNumber(locale, question.voteCount) })}
                </span>
                <time dateTime={question.createdAt}>
                  {formatDateTime(locale, question.createdAt)}
                </time>
              </p>
            </li>
          ))}
        </ol>
      ) : null}
      {page?.nextCursor ? (
        <div className={`${workspace.actions} ${workspace.transcriptActions}`}>
          <button
            className="button-quiet"
            type="button"
            ref={moreAction}
            aria-disabled={pending !== null}
            onClick={() => void read(true)}
          >
            {copy("loadMore")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
