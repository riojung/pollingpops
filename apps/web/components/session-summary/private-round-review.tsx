"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import { formatNumber } from "../../lib/i18n/format";
import {
  roundPrivateReviewCopy,
  type RoundPrivateReviewCopyKey,
} from "../../lib/i18n/round-private-review-copy";
import {
  evidenceReplacements,
  fetchPrivateRoundReview,
  fetchRoundEvidence,
  generateFirstRoundDraft,
  matchesExactRoundEvidence,
  resolveRoundReviewCitation,
  ROUND_DRAFT_OBSERVATION_LIMIT,
  ROUND_REVIEW_EVIDENCE_LIMIT,
  saveFirstRoundDraft,
  savePrivateRoundReview,
  updateReviewRow,
  type PrivateRoundReview,
  type RoundEvidenceSelection,
  type RoundReviewCitation,
  type RoundReviewEvidence,
  type RoundReviewRow,
  type RoundReviewRows,
  type RoundReviewSection,
  type RoundReviewSource,
  type RoundReviewState,
} from "../../lib/round-private-review";
import { useLocale } from "../locale-provider";
import { handleModalKeyDown } from "../presentation/presentation-modal-focus";
import shared from "./summary.module.css";
import styles from "./private-round-review.module.css";

type Copy = ReturnType<typeof roundPrivateReviewCopy>;

type EvidenceView = {
  kind: "evidence";
  inventory: RoundEvidenceSelection;
  chosen: string[];
  verified: RoundEvidenceSelection | null;
};

type DraftView = {
  kind: "draft";
  current: PrivateRoundReview;
  rows: RoundReviewRows;
  confirming: boolean;
  citation: (RoundReviewCitation & { section: RoundReviewSection; index: number }) | null;
};

type ReviewView =
  | EvidenceView
  | DraftView
  | {
      kind:
        | "loading"
        | "unavailable"
        | "storageUnavailable"
        | "expired"
        | "failed"
        | "conflict"
        | "evidenceChanged";
    };

type ReviewAction =
  | "loading"
  | "checkingEvidence"
  | "checkingCitation"
  | "savingDraft"
  | "generatingDraft"
  | "saving";

type DraftCreation = "manual" | "generate";

const authorityEvents = [
  AUTH_CHANGE_EVENT,
  SESSION_EXPIRED_EVENT,
  SESSION_LOGOUT_EVENT,
  "polling-pops:workspace-updated",
];

function generationError(error: unknown): RoundPrivateReviewCopyKey | null {
  if (!(error instanceof ApiClientError)) return null;
  if (error.status === 503 && error.code === "SUMMARY_GENERATION_UNAVAILABLE") {
    return "generationUnavailable";
  }
  if (error.status === 409 && error.code === "SUMMARY_GENERATION_IN_PROGRESS") {
    return "generationInProgress";
  }
  if (error.status === 409 && error.code === "SUMMARY_DRAFT_ALREADY_SAVED") {
    return "generationDraftAlreadySaved";
  }
  if (error.status === 502 && error.code === "SUMMARY_GENERATION_FAILED") {
    return "generationFailed";
  }
  if (error.status === 429 && error.code === "RATE_LIMITED") {
    return "generationRateLimited";
  }
  if (error.status === 429 && error.code === "SUMMARY_USAGE_BUDGET_EXHAUSTED") {
    return "generationBudgetExhausted";
  }
  return null;
}

function draftView(current: PrivateRoundReview): DraftView {
  return {
    kind: "draft",
    current,
    rows: {
      observations: current.review.observations.map(({ evidenceId, hidden }) => ({
        evidenceId,
        hidden,
      })),
      nextSteps: current.review.nextSteps.map(({ evidenceId, hidden }) => ({ evidenceId, hidden })),
    },
    confirming: false,
    citation: null,
  };
}

async function readReview(source: RoundReviewSource, signal: AbortSignal): Promise<ReviewView> {
  const current = await fetchPrivateRoundReview(source, signal);
  if (current) return draftView(current);
  const inventory = await fetchRoundEvidence(source, [], signal);
  return { kind: "evidence", inventory, chosen: [], verified: null };
}

function rowNumber(copy: Copy, evidence: RoundReviewEvidence) {
  return formatNumber(copy.language, Number(evidence.id.split("-")[1]));
}

const evidenceLabels = {
  initial_accuracy: "initial",
  question_accuracy: "question",
  linked_recovery: "linked",
  revote_recovery: "revote",
} as const;

const observationLabels = {
  initial_accuracy: "initialObservation",
  question_accuracy: "questionObservation",
  linked_recovery: "linkedObservation",
  revote_recovery: "revoteObservation",
} as const;

const actionLabels = {
  initial_accuracy: "initialStep",
  question_accuracy: "questionStep",
  linked_recovery: "linkedStep",
  revote_recovery: "revoteStep",
} as const;

function evidenceLabel(copy: Copy, evidence: RoundReviewEvidence) {
  return copy.text(evidenceLabels[evidence.kind], { number: rowNumber(copy, evidence) });
}

function countValues(copy: Copy, evidence: RoundReviewEvidence) {
  const { numerator, denominator, percent } = evidence;
  const rounded = (percent === 0 && numerator > 0) || (percent === 100 && numerator < denominator);
  const formattedPercent = formatNumber(copy.language, percent / 100, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return {
    numerator: formatNumber(copy.language, numerator),
    denominator: formatNumber(copy.language, denominator),
    percent: rounded ? copy.text("rounded", { percent: formattedPercent }) : formattedPercent,
  };
}

function observation(copy: Copy, evidence: RoundReviewEvidence) {
  return copy.text(observationLabels[evidence.kind], {
    ...countValues(copy, evidence),
    number: rowNumber(copy, evidence),
  });
}

export function PrivateRoundReviewButton(source: RoundReviewSource) {
  const { locale } = useLocale();
  const copy = roundPrivateReviewCopy(locale);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        className="button-quiet"
        type="button"
        lang={copy.language}
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus();
          setOpen(true);
        }}
      >
        {copy.text("open")}
      </button>
      {open ? <PrivateRoundReviewDialog {...source} onClose={close} /> : null}
    </>
  );
}

function PrivateRoundReviewDialog({
  reportId,
  sessionId,
  onClose,
}: RoundReviewSource & { onClose: () => void }) {
  const { locale } = useLocale();
  const copy = roundPrivateReviewCopy(locale);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scope = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const [view, setView] = useState<ReviewView>({ kind: "loading" });
  const [busy, setBusy] = useState<ReviewAction | null>(null);
  const [error, setError] = useState<RoundPrivateReviewCopyKey | null>(null);
  const [saved, setSaved] = useState(false);

  const run = useCallback(
    async (action: ReviewAction, task: (signal: AbortSignal) => Promise<ReviewView>) => {
      const signal = scope.current?.signal;
      if (!signal || signal.aborted || pending.current) return;
      pending.current = true;
      setBusy(action);
      setError(null);
      setSaved(false);
      if (action === "loading") setView({ kind: "loading" });

      try {
        const next = await task(signal);
        if (signal.aborted) return;
        setView(next);
        setSaved(
          action === "saving" && next.kind === "draft" && next.current.review.state === "editing",
        );
      } catch (caught) {
        if (signal.aborted) return;
        const generationMessage = action === "generatingDraft" ? generationError(caught) : null;
        if (caught instanceof ApiClientError && [401, 403, 404, 410].includes(caught.status)) {
          setView({ kind: "unavailable" });
        } else if (
          caught instanceof ApiClientError &&
          caught.code === "PRIVATE_REVIEW_UNAVAILABLE"
        ) {
          setView({ kind: "storageUnavailable" });
        } else if (generationMessage) {
          setError(generationMessage);
        } else if (caught instanceof ApiClientError && caught.status === 409) {
          setView({
            kind: caught.code === "EVIDENCE_REVIEW_CHANGED" ? "evidenceChanged" : "conflict",
          });
        } else if (action === "loading") {
          setView({ kind: "failed" });
        } else if (action === "checkingCitation") {
          setError("citationFailed");
        } else if (caught instanceof ApiClientError && caught.status === 422) {
          setError(action === "saving" ? "invalidReview" : "invalidEvidence");
        } else {
          setError("saveFailed");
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
    () => void run("loading", (signal) => readReview({ reportId, sessionId }, signal)),
    [reportId, sessionId, run],
  );

  const close = useCallback(() => {
    scope.current?.abort();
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
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [close, load]);

  const expiresAt =
    view.kind === "draft"
      ? view.current.approval.expiresAt
      : view.kind === "evidence"
        ? (view.verified ?? view.inventory).expiresAt
        : undefined;
  useEffect(() => {
    if (!expiresAt) return;
    const expiry = Date.parse(expiresAt);
    let timeout: number;
    function checkExpiry() {
      const remaining = expiry - Date.now();
      if (remaining > 0) {
        timeout = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
        return;
      }
      scope.current?.abort();
      setView({ kind: "expired" });
      setBusy(null);
      setError(null);
      setSaved(false);
    }
    checkExpiry();
    return () => window.clearTimeout(timeout);
  }, [expiresAt]);

  const stage =
    view.kind === "draft"
      ? view.current.review.state
      : view.kind === "evidence" && view.verified
        ? "verified"
        : view.kind;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) bodyRef.current?.focus();
  }, [stage]);

  const source = { reportId, sessionId };
  function verifyEvidence(chosen: EvidenceView) {
    void run("checkingEvidence", async (signal) => {
      const selection = await fetchRoundEvidence(source, chosen.chosen, signal);
      if (!matchesExactRoundEvidence(selection, chosen.chosen)) {
        throw new ApiClientError("Cannot verify the exact selection", "VALIDATION_ERROR", 422);
      }
      return { ...chosen, verified: selection };
    });
  }

  function createDraft(selection: RoundEvidenceSelection, method: DraftCreation) {
    const generate = method === "generate";
    const create = generate ? generateFirstRoundDraft : saveFirstRoundDraft;
    void run(generate ? "generatingDraft" : "savingDraft", async (signal) =>
      draftView(await create(source, selection, signal)),
    );
  }

  function saveDraftReview(draft: DraftView, state: RoundReviewState) {
    void run("saving", async (signal) =>
      draftView(await savePrivateRoundReview(source, draft.current, state, draft.rows, signal)),
    );
  }

  function checkCitation(draft: DraftView, section: RoundReviewSection, index: number) {
    const row = draft.rows[section][index]!;
    void run("checkingCitation", async (signal) => {
      const citation = await resolveRoundReviewCitation(
        source,
        draft.current,
        row.evidenceId,
        signal,
      );
      return { ...draft, citation: { ...citation, section, index } };
    });
  }

  const status = busy ?? (saved ? "saved" : null);
  const feedback = (
    <>
      <p className={status ? "muted" : "sr-only"} role="status">
        {status ? copy.text(status) : null}
      </p>
      {error ? (
        <p className="error" role="alert">
          {copy.text(error)}
        </p>
      ) : null}
    </>
  );

  return (
    <dialog
      ref={dialogRef}
      className={`${shared.dialog} ${styles.dialog}`}
      aria-labelledby="private-round-review-title"
      aria-describedby="private-round-review-description"
      lang={copy.language}
      onKeyDown={(event) => handleModalKeyDown(event, close)}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className={shared.heading}>
        <h2 id="private-round-review-title">{copy.text("title")}</h2>
        <button ref={closeRef} className="button-quiet small-button" type="button" onClick={close}>
          {copy.text("close")}
        </button>
      </div>
      <div className={`${shared.dialogBody} ${styles.body}`} ref={bodyRef} tabIndex={-1}>
        <p className="muted" id="private-round-review-description">
          {copy.text("description")}
        </p>
        {stage === "verified" ? null : feedback}
        {view.kind === "evidence" ? (
          <EvidenceSetup
            copy={copy}
            view={view}
            busy={busy !== null}
            feedback={stage === "verified" ? feedback : null}
            onChange={(next) => {
              setView(next);
              setError(null);
            }}
            onVerify={() => verifyEvidence(view)}
            onCreateDraft={createDraft}
          />
        ) : null}
        {view.kind === "draft" ? (
          <DraftReview
            copy={copy}
            view={view}
            busy={busy !== null}
            onChange={(next) => {
              setView(next);
              setSaved(false);
              setError(null);
            }}
            onSave={(state) => saveDraftReview(view, state)}
            onCitation={(section, index) => checkCitation(view, section, index)}
          />
        ) : null}
        {view.kind === "unavailable" ||
        view.kind === "storageUnavailable" ||
        view.kind === "expired" ||
        view.kind === "failed" ||
        view.kind === "conflict" ||
        view.kind === "evidenceChanged" ? (
          <>
            <p role="alert">{copy.text(view.kind)}</p>
            {view.kind !== "unavailable" && view.kind !== "expired" ? (
              <button type="button" className="button-quiet" onClick={load}>
                {copy.text("reload")}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </dialog>
  );
}

function EvidenceSetup({
  copy,
  view,
  busy,
  feedback,
  onChange,
  onVerify,
  onCreateDraft,
}: {
  copy: Copy;
  view: EvidenceView;
  busy: boolean;
  feedback: ReactNode;
  onChange: (next: EvidenceView) => void;
  onVerify: () => void;
  onCreateDraft: (selection: RoundEvidenceSelection, method: DraftCreation) => void;
}) {
  const { inventory, chosen, verified } = view;
  const limit = formatNumber(copy.language, ROUND_REVIEW_EVIDENCE_LIMIT);
  if (verified) {
    const canGenerate = verified.canGenerateDraft === true;
    return (
      <section className={styles.stack} aria-labelledby="round-confirm-evidence">
        <h3 id="round-confirm-evidence">{copy.text("confirmEvidence")}</h3>
        <p className="muted">
          {copy.text("confirmEvidenceHelp", {
            count: formatNumber(
              copy.language,
              Math.min(ROUND_DRAFT_OBSERVATION_LIMIT, verified.selectedEvidence.length),
            ),
          })}
        </p>
        <ul className={styles.evidenceList}>
          {verified.selectedEvidence.map((evidence) => (
            <li key={evidence.id} className={styles.verifiedRow}>
              <strong>{evidenceLabel(copy, evidence)}</strong>
              <span>{observation(copy, evidence)}</span>
            </li>
          ))}
        </ul>
        {canGenerate ? (
          <p className="muted" id="round-generate-draft-help">
            {copy.text("generateDraftHelp")}
          </p>
        ) : null}
        {feedback}
        <div className={shared.actions}>
          <button
            type="button"
            className="button"
            aria-disabled={busy}
            onClick={() => {
              if (!busy) onCreateDraft(verified, "manual");
            }}
          >
            {copy.text("saveDraft")}
          </button>
          {canGenerate ? (
            <button
              type="button"
              className="button-quiet"
              aria-describedby="round-generate-draft-help"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) onCreateDraft(verified, "generate");
              }}
            >
              {copy.text("generateDraft")}
            </button>
          ) : null}
          <button
            type="button"
            className="button-quiet"
            disabled={busy}
            onClick={() => onChange({ ...view, verified: null })}
          >
            {copy.text("editSelection")}
          </button>
        </div>
      </section>
    );
  }

  if (!inventory.eligibleEvidence.length) return <p role="status">{copy.text("noEvidence")}</p>;

  const initialId = "initial-accuracy";
  const prerequisites = inventory.initialAccuracyRequires;
  const allRequiredChosen = prerequisites?.every((id) => chosen.includes(id)) === true;
  const atLimit = chosen.length >= ROUND_REVIEW_EVIDENCE_LIMIT;

  function setChosen(id: string, checked: boolean) {
    if (busy) return;
    const next = checked ? [...chosen, id] : chosen.filter((value) => value !== id);
    onChange({
      ...view,
      chosen:
        prerequisites?.includes(id) && !checked
          ? next.filter((value) => value !== initialId)
          : next,
    });
  }

  return (
    <fieldset className={styles.stack}>
      <legend>{copy.text("selectEvidence")}</legend>
      <p className="muted">{copy.text("chooseHelp", { limit })}</p>
      <p className="muted" role="status">
        {copy.text("selectedCount", { count: formatNumber(copy.language, chosen.length), limit })}
      </p>
      <div className={styles.evidenceList}>
        {inventory.eligibleEvidence.map((evidence) => (
          <label key={evidence.id} className={styles.choice}>
            <input
              type="checkbox"
              checked={chosen.includes(evidence.id)}
              disabled={busy || (atLimit && !chosen.includes(evidence.id))}
              onChange={(event) => setChosen(evidence.id, event.currentTarget.checked)}
            />
            <strong>{evidenceLabel(copy, evidence)}</strong>
            <span className={styles.choiceCounts}>
              {copy.text("counts", countValues(copy, evidence))}
            </span>
          </label>
        ))}
        {prerequisites ? (
          <label className={styles.choice}>
            <input
              type="checkbox"
              checked={chosen.includes(initialId)}
              disabled={busy || !allRequiredChosen || (atLimit && !chosen.includes(initialId))}
              onChange={(event) => setChosen(initialId, event.currentTarget.checked)}
            />
            <strong>{copy.text("initial")}</strong>
            <span className={styles.choiceCounts}>{copy.text("initialRequires")}</span>
          </label>
        ) : null}
      </div>
      <div className={shared.actions}>
        <button
          type="button"
          className="button"
          aria-disabled={busy || !chosen.length}
          onClick={() => {
            if (!busy && chosen.length) onVerify();
          }}
        >
          {copy.text("checkSelection")}
        </button>
      </div>
    </fieldset>
  );
}

function DraftReview({
  copy,
  view,
  busy,
  onChange,
  onSave,
  onCitation,
}: {
  copy: Copy;
  view: DraftView;
  busy: boolean;
  onChange: (next: DraftView) => void;
  onSave: (state: RoundReviewState) => void;
  onCitation: (section: RoundReviewSection, index: number) => void;
}) {
  const { rows, current, confirming } = view;
  const approved = current.review.state === "approved";
  const editable = !approved && !confirming;
  const canApprove = rows.observations.some(({ hidden }) => !hidden);

  function changeRow(section: RoundReviewSection, index: number, replacement: RoundReviewRow) {
    if (!editable || busy) return;
    const next = updateReviewRow(current.draft.evidence, rows, section, index, replacement);
    if (rows !== next) onChange({ ...view, rows: next, citation: null });
  }

  return (
    <div className={styles.stack}>
      {approved ? (
        <p className={styles.approved} role="status">
          {copy.text("approved")}
        </p>
      ) : (
        <p className="muted">{copy.text("editHelp")}</p>
      )}
      {(["observations", "nextSteps"] as const).map((section) => (
        <section key={section} className={styles.stack} aria-labelledby={`round-review-${section}`}>
          <h3 id={`round-review-${section}`}>{copy.text(section)}</h3>
          {rows[section].length ? (
            <ul className={styles.evidenceList}>
              {rows[section].map((row, index) => {
                const evidence = current.draft.evidence.find(({ id }) => id === row.evidenceId)!;
                const label = evidenceLabel(copy, evidence);
                const citation =
                  view.citation?.section === section && view.citation.index === index
                    ? view.citation
                    : null;
                const citationPanel = `round-review-citation-${section}-${index}`;
                const linkRequired =
                  section === "nextSteps" &&
                  !rows.observations.some(
                    (item) => item.evidenceId === row.evidenceId && !item.hidden,
                  );

                return (
                  <li key={index} className={styles.draftRow}>
                    <div className={styles.rowHeading}>
                      <strong>{label}</strong>
                      {row.hidden ? (
                        <span className={styles.hiddenLabel}>{copy.text("hidden")}</span>
                      ) : null}
                    </div>
                    <p>
                      {section === "observations"
                        ? observation(copy, evidence)
                        : copy.text(actionLabels[evidence.kind], {
                            number: rowNumber(copy, evidence),
                          })}
                    </p>
                    <div className={styles.citation}>
                      <button
                        className="button-quiet small-button"
                        type="button"
                        aria-expanded={citation !== null}
                        aria-controls={citationPanel}
                        aria-label={copy.text(citation ? "hideCitationLabel" : "citationLabel", {
                          source: label,
                        })}
                        aria-disabled={busy}
                        onClick={() => {
                          if (busy) return;
                          if (citation) onChange({ ...view, citation: null });
                          else onCitation(section, index);
                        }}
                      >
                        {copy.text(citation ? "hideCitation" : "citation")}
                      </button>
                      <div id={citationPanel} hidden={!citation}>
                        {citation ? (
                          <>
                            <p>{copy.text("counts", countValues(copy, citation.evidence))}</p>
                            <p>
                              {copy.text("citationSource")} <code>{citation.reportPointer}</code>
                            </p>
                          </>
                        ) : null}
                      </div>
                    </div>
                    {editable ? (
                      <div className={styles.rowActions}>
                        <label className={styles.replacement}>
                          <span>{copy.text("replacement")}</span>
                          <select
                            value={row.evidenceId}
                            aria-label={copy.text("replacementLabel", { source: label })}
                            disabled={busy}
                            onChange={(event) =>
                              changeRow(section, index, {
                                evidenceId: event.currentTarget.value,
                                hidden: row.hidden,
                              })
                            }
                          >
                            {evidenceReplacements(current.draft.evidence, rows, section, index).map(
                              (candidate) => (
                                <option
                                  key={candidate.id}
                                  value={candidate.id}
                                  disabled={
                                    section === "nextSteps" &&
                                    candidate.id !== row.evidenceId &&
                                    !row.hidden &&
                                    !rows.observations.some(
                                      (item) => item.evidenceId === candidate.id && !item.hidden,
                                    )
                                  }
                                >
                                  {evidenceLabel(copy, candidate)}
                                </option>
                              ),
                            )}
                          </select>
                        </label>
                        <button
                          className="button-quiet small-button"
                          type="button"
                          aria-label={copy.text(row.hidden ? "showRow" : "hideRow", {
                            source: label,
                          })}
                          aria-describedby={linkRequired ? `round-review-link-${index}` : undefined}
                          disabled={busy || (row.hidden && linkRequired)}
                          onClick={() => changeRow(section, index, { ...row, hidden: !row.hidden })}
                        >
                          {copy.text(row.hidden ? "show" : "hide")}
                        </button>
                        {linkRequired ? (
                          <p className="muted" id={`round-review-link-${index}`}>
                            {copy.text("linkRequired")}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">{copy.text("noNextSteps")}</p>
          )}
        </section>
      ))}
      {!approved ? (
        <div className={styles.footer}>
          {confirming ? <p role="status">{copy.text("confirmHelp")}</p> : null}
          {!canApprove ? <p className="muted">{copy.text("showObservation")}</p> : null}
          <div className={shared.actions}>
            <button
              type="button"
              className="button"
              aria-disabled={busy || !canApprove}
              onClick={() => {
                if (busy || !canApprove) return;
                if (confirming) onSave("approved");
                else onChange({ ...view, confirming: true });
              }}
            >
              {copy.text(confirming ? "confirmApproval" : "approve")}
            </button>
            <button
              type="button"
              className="button-quiet"
              aria-disabled={busy}
              onClick={() => {
                if (busy) return;
                if (confirming) onChange({ ...view, confirming: false });
                else onSave("editing");
              }}
            >
              {copy.text(confirming ? "cancelApproval" : "save")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
