"use client";

import { ROUND_DEBRIEF_NEXT_ACTION_MAX, ROUND_DEBRIEF_OBSERVATION_MAX } from "@openround/contracts";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../lib/api";
import {
  fetchPrivateRoundDebrief,
  fetchRoundDebriefAvailability,
  previewRoundDebriefFinding,
  savePrivateRoundDebrief,
  validRoundDebriefFields,
  type PrivateRoundDebrief,
  type RoundDebriefCandidate,
  type RoundDebriefFields,
  type RoundDebriefFinding,
  type RoundDebriefPreview,
} from "../../lib/private-round-debrief";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import { formatNumber } from "../../lib/i18n/format";
import { privateRoundDebriefCopy } from "../../lib/i18n/private-round-debrief-copy";
import {
  evidenceLabel,
  measuredEvidence,
  roundPrivateReviewCopy,
} from "../../lib/i18n/round-private-review-copy";
import type { RoundReviewSource } from "../../lib/round-private-review";
import { useLocale } from "../locale-provider";
import { handleModalKeyDown } from "../presentation/presentation-modal-focus";
import shared from "./summary.module.css";
import styles from "./private-round-debrief.module.css";

type DebriefEditor = {
  current: PrivateRoundDebrief | null;
  findings: RoundDebriefCandidate[];
  chosenId: string;
  preview: RoundDebriefPreview | null;
  fields: RoundDebriefFields;
};

type DebriefAction = "loading" | "checking" | "saving";
type DebriefError =
  "unavailable" | "failed" | "checkFailed" | "saveFailed" | "conflict" | "evidenceChanged";

const authorityEvents = [
  AUTH_CHANGE_EVENT,
  SESSION_EXPIRED_EVENT,
  SESSION_LOGOUT_EVENT,
  "polling-pops:workspace-updated",
];

function authorityDenied(error: unknown) {
  return error instanceof ApiClientError && [401, 403, 404, 410].includes(error.status);
}

function savedEditor(current: PrivateRoundDebrief): DebriefEditor {
  return {
    current,
    findings: [],
    chosenId: "",
    preview: null,
    fields: { observation: current.observation, nextAction: current.nextAction },
  };
}

async function readDebrief(source: RoundReviewSource, signal: AbortSignal): Promise<DebriefEditor> {
  const { current, findings } = await fetchPrivateRoundDebrief(source, signal);
  if (current) return savedEditor(current);
  return {
    current: null,
    findings,
    chosenId: "",
    preview: null,
    fields: { observation: "", nextAction: "" },
  };
}

export function PrivateRoundDebriefButton({ reportId, sessionId }: RoundReviewSource) {
  const { locale } = useLocale();
  const { language, text } = privateRoundDebriefCopy(locale);
  const [availability, setAvailability] = useState<
    "available" | "disabled" | "failed" | "retrying"
  >("disabled");
  const [attempt, setAttempt] = useState(0);
  const check = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useLayoutEffect(() => {
    const controller = new AbortController();
    check.current = controller;
    const invalidate = () => {
      controller.abort();
      setAvailability("disabled");
      close();
    };
    for (const event of authorityEvents) window.addEventListener(event, invalidate);
    void fetchRoundDebriefAvailability({ reportId, sessionId }, controller.signal)
      .then((enabled) => {
        if (!controller.signal.aborted) setAvailability(enabled ? "available" : "disabled");
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setAvailability(authorityDenied(error) ? "disabled" : "failed");
        }
      });
    return () => {
      controller.abort();
      for (const event of authorityEvents) window.removeEventListener(event, invalidate);
    };
  }, [reportId, sessionId, attempt, close]);

  if (availability === "disabled") return null;
  const enabled = availability === "available";
  const retrying = availability === "retrying";
  return (
    <>
      <button
        className="button-quiet"
        type="button"
        lang={language}
        aria-haspopup={enabled ? "dialog" : undefined}
        aria-disabled={retrying || undefined}
        onClick={(event) => {
          if (!check.current || check.current.signal.aborted) return;
          if (enabled) {
            event.currentTarget.focus();
            setOpen(true);
          } else if (!retrying) {
            setAvailability("retrying");
            setAttempt((previous) => previous + 1);
          }
        }}
      >
        {enabled ? text.open : retrying ? text.checkingAvailability : text.retryAvailability}
      </button>
      {enabled && open ? (
        <PrivateRoundDebriefDialog reportId={reportId} sessionId={sessionId} onClose={close} />
      ) : null}
    </>
  );
}

function PrivateRoundDebriefDialog({
  reportId,
  sessionId,
  onClose,
}: RoundReviewSource & { onClose: () => void }) {
  const { locale } = useLocale();
  const { language, text } = privateRoundDebriefCopy(locale);
  const evidenceCopy = roundPrivateReviewCopy(locale);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scope = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const [editor, setEditor] = useState<DebriefEditor | null>(null);
  const [busy, setBusy] = useState<DebriefAction | null>(null);
  const [error, setError] = useState<DebriefError | null>(null);
  const [saved, setSaved] = useState(false);

  const run = useCallback(
    async (action: DebriefAction, task: (signal: AbortSignal) => Promise<DebriefEditor>) => {
      const signal = scope.current?.signal;
      if (!signal || signal.aborted || pending.current) return;
      pending.current = true;
      setBusy(action);
      setError(null);
      setSaved(false);
      if (action === "loading") setEditor(null);

      try {
        const next = await task(signal);
        if (signal.aborted) return;
        setEditor(next);
        setSaved(action === "saving");
      } catch (caught) {
        if (signal.aborted) return;
        if (authorityDenied(caught)) {
          setEditor(null);
          setError("unavailable");
        } else if (caught instanceof ApiClientError && caught.status === 409) {
          setError(caught.code === "DEBRIEF_CHANGED" ? "conflict" : "evidenceChanged");
        } else if (action === "checking") {
          setError("checkFailed");
        } else if (
          action === "saving" &&
          (!(caught instanceof ApiClientError) || caught.status >= 500 || caught.status === 429)
        ) {
          setError("saveFailed");
        } else {
          setEditor(null);
          setError("failed");
        }
      } finally {
        if (!signal.aborted) {
          pending.current = false;
          setBusy(null);
        }
      }
    },
    [],
  );

  const load = useCallback(
    () => void run("loading", (signal) => readDebrief({ reportId, sessionId }, signal)),
    [reportId, sessionId, run],
  );

  const close = useCallback(() => {
    scope.current?.abort();
    dialogRef.current?.close();
    onClose();
  }, [onClose]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    const dialog = dialogRef.current;
    const previous = document.activeElement;
    dialog?.showModal();
    closeRef.current?.focus();
    for (const event of authorityEvents) window.addEventListener(event, close);
    load();
    return () => {
      controller.abort();
      pending.current = false;
      for (const event of authorityEvents) window.removeEventListener(event, close);
      if (dialog?.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [close, load]);

  const writing = Boolean(editor?.current || editor?.findings.length);
  const pinned = Boolean(editor?.current);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog?.open && !dialog.contains(document.activeElement)) bodyRef.current?.focus();
  }, [writing, pinned, error, busy]);

  const source = { reportId, sessionId };
  const finding = editor?.current ?? editor?.preview;
  const conflict = error === "conflict" || error === "evidenceChanged";
  const retrySave = error === "saveFailed";
  const readOnly = busy !== null || conflict || retrySave;
  const chosen = editor?.findings.find(({ evidence }) => evidence.id === editor.chosenId);
  const canReview = chosen && !readOnly && !editor?.preview;
  const canSave =
    editor &&
    finding &&
    busy === null &&
    !conflict &&
    validRoundDebriefFields(editor.fields) &&
    (editor.fields.observation.trim() !== editor.current?.observation ||
      editor.fields.nextAction.trim() !== editor.current?.nextAction);
  const reload = conflict || error === "failed" || retrySave;
  const status = busy ?? (saved ? "saved" : null);

  function editField(field: keyof RoundDebriefFields, value: string) {
    if (!editor || readOnly) return;
    setSaved(false);
    setEditor({ ...editor, fields: { ...editor.fields, [field]: value } });
  }

  function findingLabel({ evidence, reportPointer, sourceLabel }: RoundDebriefFinding) {
    if (evidence.kind === "question_accuracy") {
      return `${evidenceLabel(evidenceCopy, evidence)} · ${sourceLabel}`;
    }
    const row = formatNumber(language, Number(reportPointer.slice("/recovery/".length)) + 1);
    const recoveryLabel =
      evidence.kind === "linked_recovery" ? text.linkedRecoveryRow : text.revoteRecoveryRow;
    return recoveryLabel(row, sourceLabel);
  }

  return (
    <dialog
      ref={dialogRef}
      className={`${shared.dialog} ${styles.dialog}`}
      aria-labelledby="private-round-debrief-title"
      aria-describedby="private-round-debrief-description"
      lang={language}
      onKeyDown={(event) => handleModalKeyDown(event, close)}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className={shared.heading}>
        <h2 id="private-round-debrief-title">{text.title}</h2>
        <button ref={closeRef} type="button" className="button-quiet small-button" onClick={close}>
          {text.close}
        </button>
      </div>
      <div className={shared.dialogBody} ref={bodyRef} tabIndex={-1}>
        <p className="muted" id="private-round-debrief-description">
          {text.description}
        </p>
        <p className={status ? "muted" : "sr-only"} role="status">
          {status ? text[status] : null}
        </p>
        {error ? (
          <p className="error" role="alert">
            {text[error]}
          </p>
        ) : null}
        {reload ? (
          <div className={shared.actions}>
            <button className="button-quiet" type="button" onClick={load}>
              {text.reload}
            </button>
          </div>
        ) : null}
        {editor && !writing ? <p>{text.empty}</p> : null}
        {editor && writing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave || !finding) return;
              void run("saving", async (signal) =>
                savedEditor(await savePrivateRoundDebrief(source, finding, editor.fields, signal)),
              );
            }}
          >
            <section className={styles.evidence} aria-labelledby="private-round-debrief-evidence">
              <h3 id="private-round-debrief-evidence">{text.evidence}</h3>
              {!editor.current ? (
                <>
                  <label className={shared.field}>
                    <span className="field-label">{text.chooseFinding}</span>
                    <select
                      className="select"
                      value={editor.chosenId}
                      disabled={readOnly}
                      onChange={(event) => {
                        setEditor({
                          ...editor,
                          chosenId: event.currentTarget.value,
                          preview: null,
                        });
                        setError(null);
                      }}
                    >
                      <option value="">{text.selectFinding}</option>
                      {editor.findings.map((finding) => (
                        <option key={finding.evidence.id} value={finding.evidence.id}>
                          {findingLabel(finding)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className={shared.actions}>
                    <button
                      className="button-quiet"
                      type="button"
                      aria-disabled={!canReview}
                      onClick={() => {
                        if (!canReview) return;
                        void run("checking", async (signal) => ({
                          ...editor,
                          preview: await previewRoundDebriefFinding(source, chosen, signal),
                        }));
                      }}
                    >
                      {text.reviewFinding}
                    </button>
                  </div>
                </>
              ) : null}
              {finding && error !== "evidenceChanged" ? (
                <div className={styles.finding}>
                  <strong>{findingLabel(finding)}</strong>
                  <p>{measuredEvidence(evidenceCopy, finding.evidence)}</p>
                  {!editor.current ? <p className="muted">{text.pinned}</p> : null}
                </div>
              ) : null}
            </section>
            <label className={shared.field}>
              <span className="field-label">{text.observation}</span>
              <textarea
                className="textarea"
                value={editor.fields.observation}
                maxLength={ROUND_DEBRIEF_OBSERVATION_MAX}
                autoComplete="off"
                readOnly={readOnly}
                onChange={(event) => editField("observation", event.currentTarget.value)}
              />
            </label>
            <label className={shared.field}>
              <span className="field-label">{text.nextAction}</span>
              <textarea
                className="textarea"
                value={editor.fields.nextAction}
                maxLength={ROUND_DEBRIEF_NEXT_ACTION_MAX}
                autoComplete="off"
                readOnly={readOnly}
                onChange={(event) => editField("nextAction", event.currentTarget.value)}
              />
            </label>
            <div className={shared.actions}>
              <button className="button" type="submit" aria-disabled={!canSave}>
                {retrySave ? text.retrySave : text.save}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}
