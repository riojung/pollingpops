"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  UpdateIdeaBoardSetupSchema,
  type IdeaBoardHostCommand,
  type IdeaBoardHostView,
  type UpdateIdeaBoardSetup,
} from "@openround/contracts";
import { apiFetch, ApiClientError } from "../../lib/api";
import {
  boardLaunchErrorKey,
  boardLaunchUnavailableKey,
  type BoardLaunchNoticeKey,
} from "../../lib/board-launch-availability";
import {
  commandIdeaBoard,
  fetchIdeaBoard,
  ideaBoardCommandIntent,
  ideaBoardPath,
  updateIdeaBoardSetup,
} from "../../lib/idea-board-client";
import { clientUuid } from "../../lib/uuid";
import { formatDateTime } from "../../lib/i18n/format";
import { privateIdeaBoardTemplateCopy } from "../../lib/i18n/private-idea-board-template-copy";
import { PrivateTemplateSaveReview } from "../workspace/private-template-save-review";
import { ideaBoardSetupCopy } from "../../lib/i18n/idea-board-setup-copy";
import { useLocale } from "../locale-provider";
import { useWorkspace } from "../workspace/workspace-provider";
import { WorkspaceShell } from "../workspace/workspace-shell";
import { IdeaBoardIdeas } from "./idea-list";
import { IdeaContent } from "./idea-content";
import styles from "./boards.module.css";
import {
  WorkshopCanvasLauncher,
  type WorkshopCanvasAttempt,
} from "../canvas-boards/workshop-canvas-bridge";
import { GuestInvitationDialog } from "./guest-invitation-dialog";
import { canvasSharingMessages } from "../../lib/i18n/canvas-sharing-messages";
import { guidedWorkshopCopy } from "../../lib/i18n/guided-workshop-messages";
import { WorkshopLifecycleControls } from "./workshop-lifecycle";
import { BoardAnalytics } from "./board-analytics";
import {
  IdeaBoardSetupEditor,
  type IdeaBoardSetupFields,
  type IdeaBoardSetupPhase,
} from "./idea-board-setup-editor";

type LoadedBoard = { scope: string; board: IdeaBoardHostView };
type SetupDraft = { scope: string; revision: number; fields: IdeaBoardSetupFields };

function newerBoard(previous: LoadedBoard | null, scope: string, board: IdeaBoardHostView) {
  return previous?.scope === scope && previous.board.revision > board.revision
    ? previous
    : { scope, board };
}

function boardUnavailable(caught: unknown) {
  return caught instanceof ApiClientError && [401, 403, 404, 410].includes(caught.status);
}

function sameSetupSuggestions(edited: string[], saved: string[]) {
  return (
    saved.every((value, index) => value === edited[index]) &&
    edited.slice(saved.length).every((value) => value === "")
  );
}

function sameSetupFields(edited: IdeaBoardSetupFields, saved: IdeaBoardSetupFields) {
  return (
    edited.title === saved.title &&
    edited.description === saved.description &&
    edited.notes.agenda === saved.notes.agenda &&
    sameSetupSuggestions(edited.notes.suggestedGroups, saved.notes.suggestedGroups) &&
    sameSetupSuggestions(edited.notes.starterIdeas, saved.notes.starterIdeas)
  );
}

async function updateSetupWithDeadline(
  id: string,
  input: UpdateIdeaBoardSetup,
  scope: AbortSignal,
) {
  scope.throwIfAborted();
  const attempt = new AbortController();
  const signal = AbortSignal.any([scope, attempt.signal]);
  const deadline = setTimeout(
    () => attempt.abort(new DOMException("Setup save timed out", "TimeoutError")),
    15_000,
  );
  let onAbort: (() => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    // Stop waiting at the deadline even if the request has yet to settle after being aborted.
    return await Promise.race([interrupted, updateIdeaBoardSetup(id, input, signal)]);
  } finally {
    clearTimeout(deadline);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function BoardDeletionDialog({
  busy,
  onCancel,
  onDelete,
}: {
  busy: boolean;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      role="alertdialog"
      aria-label={t("boards.delete")}
      aria-describedby="board-delete-prompt"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <p id="board-delete-prompt">{t("boards.deleteConfirm")}</p>
      <div className={styles.actions}>
        <button
          ref={cancel}
          type="button"
          className="button-quiet"
          disabled={busy}
          onClick={onCancel}
        >
          {t("boards.cancel")}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onDelete}>
          {t("boards.delete")}
        </button>
      </div>
    </dialog>
  );
}

function BoardPrivateTemplateSave({
  id,
  actorId,
  workspaceId,
  revision,
  saved,
  disabled,
}: {
  id: string;
  actorId: string;
  workspaceId: string;
  revision: number;
  saved: boolean;
  disabled: boolean;
}) {
  const { locale } = useLocale();
  const copy = privateIdeaBoardTemplateCopy(locale);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  return (
    <>
      <button
        className="button-quiet"
        type="button"
        disabled={!pending && (disabled || !saved)}
        onClick={() => setOpen(true)}
      >
        {copy.save.start}
      </button>
      <PrivateTemplateSaveReview
        kind="idea-board"
        source={{ id, actorId, workspaceId, revision }}
        saved={saved}
        allowNewSave
        open={open}
        onClose={() => setOpen(false)}
        onPendingChange={setPending}
      />
    </>
  );
}

export function BoardHost({ id }: { id: string }) {
  const { t, locale } = useLocale();
  const sharingCopy = canvasSharingMessages(locale);
  const workshopCopy = guidedWorkshopCopy(locale);
  const { creator, canEdit, productFeatures, refreshAccount } = useWorkspace();
  const router = useRouter();
  const actorId = creator?.userId;
  const workspaceId = creator?.workspaceId;
  const boardScope =
    actorId && workspaceId ? JSON.stringify([id, actorId, workspaceId, canEdit]) : undefined;
  const [loaded, setLoaded] = useState<LoadedBoard | null>(null);
  const [setupDraft, setSetupDraft] = useState<SetupDraft | null>(null);
  const [setupFeedback, setSetupFeedback] = useState<IdeaBoardSetupPhase>("idle");
  const [error, setError] = useState<
    | false
    | "boards.error"
    | "boards.unavailable"
    | "approval"
    | { action: "collect" | "reopen"; key: BoardLaunchNoticeKey; roundNumber: number }
  >(false);
  const [canvasLaunchDenial, setCanvasLaunchDenial] = useState<BoardLaunchNoticeKey>();
  const [notice, setNotice] = useState<
    "boards.saved" | "boards.copied" | "boards.copyFailed" | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [link, setLink] = useState("");
  const controller = useRef<AbortController | null>(null);
  const pending = useRef<ReturnType<typeof ideaBoardCommandIntent> | null>(null);
  const setupAttempt = useRef<UpdateIdeaBoardSetup | null>(null);
  const canvasAttempt = useRef<WorkshopCanvasAttempt | null>(null);
  const needsRebase = useRef(false);
  const inFlight = useRef(false);
  const scope = useRef(boardScope);
  scope.current = boardScope;
  const board = loaded && loaded.scope === boardScope ? loaded.board : null;
  const savedSetup =
    canEdit && board?.facilitatorSetup
      ? {
          title: board.title,
          description: board.description,
          notes: {
            agenda: board.facilitatorSetup.agenda,
            suggestedGroups: board.facilitatorSetup.suggestedGroups,
            starterIdeas: board.facilitatorSetup.starterIdeas,
          },
        }
      : null;
  const edits = setupDraft?.scope === boardScope ? setupDraft : null;
  const setupPhase =
    edits &&
    setupFeedback !== "saving" &&
    setupFeedback !== "uncertain" &&
    (edits.revision !== board?.revision || board?.status !== "draft")
      ? "conflict"
      : setupFeedback;
  const roundNumber = board?.roundNumber ?? 1;
  const activeRound = useRef(roundNumber);
  activeRound.current = roundNumber;
  const pendingHeading = useRef<HTMLHeadingElement>(null);
  const votingHintId = `board-voting-hint-${id}`;
  const launchNoticeId = `board-launch-notice-${id}`;
  const launchUnavailable = boardLaunchUnavailableKey(
    productFeatures?.ideaBoardsLaunchUnavailableReason,
  );
  const launchDenial =
    typeof error === "object" && error.roundNumber === roundNumber ? error : undefined;
  const collectNotice = launchDenial?.action === "collect" ? launchDenial.key : launchUnavailable;

  useEffect(() => {
    if (board && pending.current && (pending.current.command.roundNumber ?? 1) !== roundNumber) {
      pending.current = null;
      needsRebase.current = false;
      setError(false);
    }
  }, [roundNumber, board]);

  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLink(`${window.location.origin}/board/${id}`);
    pending.current = null;
    setupAttempt.current = null;
    const attempt = canvasAttempt.current;
    if (
      attempt &&
      (attempt.input.sourceBoardId !== id ||
        (actorId && attempt.actorId !== actorId) ||
        (workspaceId && attempt.input.workspaceId !== workspaceId))
    )
      canvasAttempt.current = null;
    setInviting(false);
    setDeleting(false);
    setGroupName("");
    setNotice(null);
    setSetupDraft(null);
    setSetupFeedback("idle");
    needsRebase.current = false;
    inFlight.current = false;
    setBusy(false);
    setError(false);
    setCanvasLaunchDenial(undefined);
    async function poll() {
      if (!boardScope || active.signal.aborted) return;
      try {
        const value = await fetchIdeaBoard(id, active.signal);
        if (active.signal.aborted || scope.current !== boardScope) return;
        setLoaded((previous) => newerBoard(previous, boardScope, value));
        timer = setTimeout(() => void poll(), 5_000);
      } catch (caught) {
        if (!active.signal.aborted && scope.current === boardScope) {
          if (boardUnavailable(caught)) {
            setLoaded(null);
            setSetupDraft(null);
            setSetupFeedback("idle");
            setupAttempt.current = null;
          }
          setError("boards.error");
          timer = setTimeout(() => void poll(), 5_000);
        }
      }
    }
    void poll();
    return () => {
      active.abort();
      if (timer) clearTimeout(timer);
    };
  }, [actorId, boardScope, id, workspaceId]);

  async function refresh() {
    if (!boardScope || scope.current !== boardScope) return false;
    const signal = controller.current?.signal;
    try {
      const value = await fetchIdeaBoard(id, signal);
      if (scope.current === boardScope && !signal?.aborted) {
        setLoaded((previous) => newerBoard(previous, boardScope, value));
        if (!pending.current) setError(false);
        return true;
      }
    } catch (caught) {
      if (scope.current === boardScope && !signal?.aborted) {
        const unavailable = boardUnavailable(caught);
        if (unavailable) {
          setLoaded(null);
          setSetupDraft(null);
          setSetupFeedback("idle");
          setupAttempt.current = null;
        }
        setError(unavailable ? "boards.unavailable" : "boards.error");
      }
    }
    return false;
  }
  async function refreshHost() {
    void refresh();
    if (
      !launchUnavailable &&
      !launchDenial &&
      !canvasLaunchDenial &&
      !productFeatures?.canvasBoardsLaunchUnavailableReason
    )
      return;
    const signal = controller.current?.signal;
    await refreshAccount();
    if (scope.current === boardScope && !signal?.aborted)
      setCanvasLaunchDenial((current) => (current === canvasLaunchDenial ? undefined : current));
  }

  function editSetup(fields: IdeaBoardSetupFields) {
    if (
      !savedSetup ||
      board?.status !== "draft" ||
      !boardScope ||
      scope.current !== boardScope ||
      inFlight.current ||
      setupAttempt.current ||
      pending.current ||
      setupPhase === "conflict"
    )
      return;
    setSetupDraft(
      sameSetupFields(fields, savedSetup)
        ? null
        : { scope: boardScope, revision: edits?.revision ?? board.revision, fields },
    );
    setSetupFeedback("idle");
  }

  async function saveSetup() {
    const signal = controller.current?.signal;
    if (
      !savedSetup ||
      !board ||
      !boardScope ||
      !actorId ||
      !workspaceId ||
      !signal ||
      signal.aborted ||
      scope.current !== boardScope ||
      inFlight.current ||
      pending.current
    )
      return;
    if (!setupAttempt.current) {
      if (!edits || board.status !== "draft" || setupPhase === "conflict") return;
      const { notes, ...fields } = edits.fields;
      const candidate = UpdateIdeaBoardSetupSchema.safeParse({
        ...fields,
        notes: {
          agenda: notes.agenda,
          suggestedGroups: notes.suggestedGroups.filter((value) => value.trim()),
          starterIdeas: notes.starterIdeas.filter((value) => value.trim()),
        },
        idempotencyKey: clientUuid(),
        setupContext: { userId: actorId, workspaceId },
        expectedRevision: edits.revision,
      });
      if (!candidate.success) {
        setSetupFeedback("invalid");
        return;
      }
      setupAttempt.current = candidate.data;
    }
    const operation = setupAttempt.current;
    inFlight.current = true;
    setSetupFeedback("saving");
    try {
      const result = await updateSetupWithDeadline(id, operation, signal);
      if (scope.current !== boardScope || signal.aborted || setupAttempt.current !== operation)
        return;
      setupAttempt.current = null;
      setLoaded((previous) => newerBoard(previous, boardScope, result.board));
      setSetupDraft(null);
      setSetupFeedback("saved");
    } catch (caught) {
      if (scope.current !== boardScope || signal.aborted || setupAttempt.current !== operation)
        return;
      if (
        !(caught instanceof ApiClientError) ||
        caught.status >= 500 ||
        [408, 429].includes(caught.status)
      ) {
        setSetupFeedback("uncertain");
        return;
      }
      setupAttempt.current = null;
      if (caught.code === "SETUP_CONTEXT_CHANGED" || boardUnavailable(caught)) {
        setLoaded(null);
        setSetupDraft(null);
        setSetupFeedback("idle");
        setError("boards.unavailable");
        if (caught.code === "SETUP_CONTEXT_CHANGED") await refreshAccount();
      } else if (caught.code === "STALE_DRAFT") {
        setSetupFeedback("conflict");
        await refresh();
      } else {
        setSetupFeedback(caught.status === 422 ? "invalid" : "error");
        if (caught.status === 409 || caught.status === 422) await refresh();
      }
    } finally {
      if (scope.current === boardScope && !signal.aborted) inFlight.current = false;
    }
  }

  function discardSetup() {
    if (scope.current !== boardScope || inFlight.current || setupAttempt.current || pending.current)
      return;
    setSetupDraft(null);
    setSetupFeedback("idle");
  }

  async function reloadSetup() {
    if (!(await refresh()) || scope.current !== boardScope) return;
    setSetupDraft(null);
    setSetupFeedback("idle");
  }

  async function command(value?: IdeaBoardHostCommand): Promise<boolean> {
    if (
      !board ||
      !canEdit ||
      !boardScope ||
      scope.current !== boardScope ||
      inFlight.current ||
      setupAttempt.current
    )
      return false;
    if (value?.type === "start_voting" && !board.ideas.some((idea) => idea.status === "approved")) {
      setError("approval");
      return false;
    }
    if (pending.current && (pending.current.command.roundNumber ?? 1) !== roundNumber) {
      pending.current = null;
      needsRebase.current = false;
      if (!value) return false;
    }
    if (edits && (pending.current?.command ?? value)?.type === "collect") return false;
    if (
      !pending.current &&
      launchUnavailable &&
      (value?.type === "collect" || value?.type === "reopen")
    )
      return false;
    try {
      if (pending.current && needsRebase.current) {
        pending.current = ideaBoardCommandIntent(board.revision, pending.current.command);
        needsRebase.current = false;
      }
      if (!pending.current && value)
        pending.current = ideaBoardCommandIntent(board.revision, { ...value, roundNumber });
    } catch {
      setError("boards.error");
      return false;
    }
    if (!pending.current) return false;
    const operation = pending.current;
    const operationRound = operation.command.roundNumber ?? 1;
    const signal = controller.current?.signal;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    setNotice(null);
    try {
      const result = await commandIdeaBoard(id, operation, signal);
      if (scope.current !== boardScope || signal?.aborted) return false;
      pending.current = null;
      needsRebase.current = false;
      setLoaded((previous) => newerBoard(previous, boardScope, result));
      setGroupName("");
      setNotice("boards.saved");
      return true;
    } catch (caught) {
      if (scope.current !== boardScope || signal?.aborted) return false;
      if (operationRound !== activeRound.current) {
        pending.current = null;
        needsRebase.current = false;
        return false;
      }
      if (caught instanceof ApiClientError && caught.code === "STALE_DRAFT")
        needsRebase.current = true;
      else if (caught instanceof ApiClientError && caught.status < 500 && caught.status !== 429)
        pending.current = null;
      const action = operation.command.type;
      const launchKey =
        action === "collect" || action === "reopen" ? boardLaunchErrorKey(caught) : undefined;
      await refresh();
      if (scope.current !== boardScope || signal?.aborted || operationRound !== activeRound.current)
        return false;
      setError(
        launchKey && (action === "collect" || action === "reopen")
          ? { action, key: launchKey, roundNumber: operationRound }
          : caught instanceof ApiClientError && caught.status === 422 && action === "start_voting"
            ? "approval"
            : "boards.error",
      );
      return false;
    } finally {
      if (scope.current === boardScope && !signal?.aborted) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  async function removeBoard() {
    if (
      creator?.role !== "owner" ||
      !boardScope ||
      scope.current !== boardScope ||
      inFlight.current ||
      setupAttempt.current
    )
      return;
    const signal = controller.current?.signal;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      await apiFetch(ideaBoardPath(id), { method: "DELETE", signal });
      if (!signal?.aborted && scope.current === boardScope) router.push("/boards");
    } catch {
      if (!signal?.aborted && scope.current === boardScope) setError("boards.error");
    } finally {
      if (!signal?.aborted && scope.current === boardScope) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("boards.copied");
    } catch {
      setNotice("boards.copyFailed");
    }
  }
  function createGroup(event: FormEvent) {
    event.preventDefault();
    try {
      void command({ type: "group.create", id: clientUuid(), name: groupName.trim() });
    } catch {
      setError("boards.error");
    }
  }
  const collecting = board?.status === "collecting";
  const commandLocked = busy || pending.current !== null;
  const setupLocked = setupPhase === "saving" || setupPhase === "uncertain";
  const locked = commandLocked || setupLocked;
  const unsavedSetupHintId = edits && !setupLocked ? `board-unsaved-setup-${id}` : undefined;
  const collectHints = [unsavedSetupHintId, collectNotice ? launchNoticeId : undefined]
    .filter(Boolean)
    .join(" ");
  return (
    <WorkspaceShell
      title={board?.title ?? t("boards.title")}
      titleLanguage={board ? "" : undefined}
      description={board?.description}
      requireBeta={false}
      translationLevel="full"
      actions={
        <>
          {board ? (
            <WorkshopCanvasLauncher
              board={board}
              disabled={locked}
              attempt={canvasAttempt}
              launchDenial={canvasLaunchDenial}
              onLaunchDenialChange={setCanvasLaunchDenial}
            />
          ) : null}
          {board && canEdit && actorId && workspaceId ? (
            <BoardPrivateTemplateSave
              key={boardScope}
              id={board.id}
              actorId={actorId}
              workspaceId={workspaceId}
              revision={board.revision}
              saved={edits === null}
              disabled={locked}
            />
          ) : null}
          <Link className="button-quiet" href="/boards">
            {t("boards.back")}
          </Link>
        </>
      }
    >
      {error && (typeof error === "string" || !board) ? (
        <p className="error" role="alert">
          {error === "approval"
            ? workshopCopy.approvalChanged
            : t(typeof error === "object" ? error.key : error)}{" "}
          <button
            type="button"
            className="button-quiet"
            disabled={busy}
            onClick={() => (pending.current ? void command() : void refresh())}
          >
            {t("boards.retry")}
          </button>
        </p>
      ) : null}
      <p role="status" aria-live="polite">
        {notice ? t(notice) : ""}
      </p>
      {!board && !error ? <p role="status">{t("boards.loading")}</p> : null}
      {board ? (
        <>
          {savedSetup ? (
            <IdeaBoardSetupEditor
              fields={edits?.fields ?? savedSetup}
              fromPrivateTemplate={board.facilitatorSetup?.source === "private_template"}
              phase={setupPhase}
              editable={board.status === "draft"}
              disabled={commandLocked}
              hasEdits={edits !== null}
              onChange={editSetup}
              onSave={saveSetup}
              onDiscard={discardSetup}
              onReload={reloadSetup}
            />
          ) : null}
          <section className={styles.panel}>
            <p className={styles.status}>{t(`boards.${board.status}`)}</p>
            <p>{t("boards.expiry", { date: formatDateTime(locale, board.closesAt) })}</p>
            <p>{t("boards.disclosure")}</p>
            <label className={styles.field}>
              {t("boards.link")}
              <input readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <div className={styles.actions}>
              <button type="button" className="button-quiet" onClick={() => void copy()}>
                {t("boards.copy")}
              </button>
              {canEdit && board.status !== "closed" ? (
                <button
                  type="button"
                  className="button"
                  disabled={locked}
                  onClick={() => setInviting(true)}
                >
                  {sharingCopy.guestTitle}
                </button>
              ) : null}
              <button
                type="button"
                className="button-quiet"
                disabled={busy}
                onClick={() => void refreshHost()}
              >
                {t("boards.refresh")}
              </button>
              {canEdit && board.status === "draft" ? (
                <button
                  type="button"
                  className="button"
                  disabled={locked || Boolean(edits) || Boolean(launchUnavailable)}
                  aria-describedby={collectHints || undefined}
                  onClick={() => void command({ type: "collect" })}
                >
                  {t("boards.collect")}
                </button>
              ) : null}
              {canEdit && collecting ? (
                <button
                  type="button"
                  className="button"
                  disabled={locked || !board.ideas.some((idea) => idea.status === "approved")}
                  aria-describedby={
                    !board.ideas.some((idea) => idea.status === "approved")
                      ? votingHintId
                      : undefined
                  }
                  onClick={() => void command({ type: "start_voting" })}
                >
                  {t("boards.startVoting")}
                </button>
              ) : null}
              {canEdit && board.status !== "closed" ? (
                <button
                  type="button"
                  className="button-quiet"
                  disabled={locked}
                  onClick={() => void command({ type: "close" })}
                >
                  {t("boards.close")}
                </button>
              ) : null}
            </div>
            {canEdit && board.status === "draft" && unsavedSetupHintId ? (
              <p id={unsavedSetupHintId}>{ideaBoardSetupCopy(locale).unsaved}</p>
            ) : null}
            {canEdit && board.status === "draft" && collectNotice ? (
              <p
                id={launchNoticeId}
                className={launchDenial?.action === "collect" ? "error" : undefined}
                role={launchDenial?.action === "collect" ? "alert" : undefined}
              >
                {t(collectNotice)}
              </p>
            ) : null}
            <WorkshopLifecycleControls
              board={board}
              canReopen={canEdit}
              disabled={locked}
              launchUnavailable={launchUnavailable ? t(launchUnavailable) : undefined}
              reopenError={launchDenial?.action === "reopen" ? t(launchDenial.key) : undefined}
              onReopen={(windowDays) => command({ type: "reopen", windowDays })}
              onRetryReopen={
                !busy && pending.current?.command.type === "reopen" ? () => command() : undefined
              }
            />
            {canEdit && collecting && !board.ideas.some((idea) => idea.status === "approved") ? (
              <div className={styles.workshopHint}>
                <p id={votingHintId}>{workshopCopy.votingNeedsApproved}</p>
                {board.ideas.some((idea) => idea.status === "pending") ? (
                  <button
                    type="button"
                    className={styles.reviewLink}
                    onClick={() => pendingHeading.current?.focus()}
                  >
                    {workshopCopy.reviewBeforeVoting}
                  </button>
                ) : null}
              </div>
            ) : null}
            {collecting ? <p>{t("boards.freezeNote")}</p> : null}
            {canEdit && collecting ? (
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={board.ideasVisible}
                  disabled={locked}
                  onChange={(event) =>
                    void command({ type: "visibility", visible: event.target.checked })
                  }
                />
                {t("boards.visible")}
              </label>
            ) : null}
          </section>
          <BoardAnalytics key={board.id} board={board} />
          {inviting && canEdit && board.status !== "closed" ? (
            <GuestInvitationDialog
              sourceBoardId={board.id}
              title={board.title}
              onClose={() => setInviting(false)}
            />
          ) : null}
          {canEdit && collecting ? (
            <div className={styles.layout}>
              <section className={styles.panel}>
                <h2 ref={pendingHeading} tabIndex={-1}>
                  {t("boards.pending")}
                </h2>
                <p className={styles.muted}>{t("boards.removeNote")}</p>
                <ul className={styles.list}>
                  {board.ideas
                    .filter((idea) => idea.status === "pending")
                    .map((idea) => (
                      <li className={styles.idea} key={idea.id}>
                        <IdeaContent boardId={id} idea={idea} />
                        {idea.alias ? (
                          <p dir="auto" lang="">
                            {idea.alias}
                          </p>
                        ) : null}
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className="button"
                            disabled={locked}
                            onClick={() =>
                              void command({
                                type: "moderate",
                                ideaId: idea.id,
                                status: "approved",
                              })
                            }
                          >
                            {t("boards.approve")}
                          </button>
                          <button
                            type="button"
                            className="button-quiet"
                            disabled={locked}
                            onClick={() =>
                              void command({ type: "moderate", ideaId: idea.id, status: "removed" })
                            }
                          >
                            {t("boards.remove")}
                          </button>
                        </div>
                      </li>
                    ))}
                </ul>
                {!board.ideas.some((idea) => idea.status === "pending") ? (
                  <p>{t("boards.noIdeas")}</p>
                ) : null}
              </section>
              <section className={styles.panel}>
                <h2>{t("boards.groups")}</h2>
                <form className={styles.form} onSubmit={createGroup}>
                  <label>
                    {t("boards.groupName")}
                    <input
                      maxLength={80}
                      required
                      disabled={locked || board.groups.length >= 20}
                      value={groupName}
                      onChange={(event) => setGroupName(event.target.value)}
                    />
                  </label>
                  <button
                    type="submit"
                    className="button-quiet"
                    disabled={locked || !groupName.trim() || board.groups.length >= 20}
                  >
                    {t("boards.addGroup")}
                  </button>
                </form>
                <ul className={styles.list}>
                  {board.groups.map((group) => (
                    <li key={group.id}>
                      <span lang="" dir="auto">
                        {group.name}
                      </span>{" "}
                      <button
                        type="button"
                        className="button-quiet"
                        disabled={locked}
                        aria-label={`${t("boards.deleteGroup")}: ${group.name}`}
                        onClick={() => void command({ type: "group.delete", groupId: group.id })}
                      >
                        {t("boards.deleteGroup")}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          ) : null}
          <section className={styles.panel}>
            <h2>{t("boards.approved")}</h2>
            {canEdit && collecting ? (
              <ul className={styles.list}>
                {board.ideas
                  .filter((idea) => idea.status === "approved")
                  .map((idea, index) => (
                    <li className={styles.idea} key={idea.id}>
                      <IdeaContent boardId={id} idea={idea} />
                      {idea.alias ? (
                        <p className={styles.muted} lang="" dir="auto">
                          {idea.alias}
                        </p>
                      ) : null}
                      <div className={styles.field}>
                        <label htmlFor={`board-group-${idea.id}`}>
                          {t("boards.assignGroup", { number: index + 1 })}
                        </label>
                        <select
                          id={`board-group-${idea.id}`}
                          value={idea.groupId ?? ""}
                          disabled={locked}
                          onChange={(event) =>
                            void command({
                              type: "idea.group",
                              ideaId: idea.id,
                              groupId: event.target.value || null,
                            })
                          }
                        >
                          <option value="">{t("boards.ungrouped")}</option>
                          {board.groups.map((group) => (
                            <option value={group.id} key={group.id}>
                              {group.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="button-quiet"
                        disabled={locked}
                        onClick={() =>
                          void command({ type: "moderate", ideaId: idea.id, status: "removed" })
                        }
                      >
                        {t("boards.remove")}
                      </button>
                    </li>
                  ))}
              </ul>
            ) : (
              <IdeaBoardIdeas board={board} />
            )}
          </section>
          {creator?.role === "owner" ? (
            <section className={styles.panel}>
              {deleting ? (
                <BoardDeletionDialog
                  busy={busy || setupLocked}
                  onCancel={() => setDeleting(false)}
                  onDelete={() => void removeBoard()}
                />
              ) : (
                <button
                  type="button"
                  className="button-quiet"
                  disabled={busy || setupLocked}
                  onClick={() => setDeleting(true)}
                >
                  {t("boards.delete")}
                </button>
              )}
            </section>
          ) : null}
        </>
      ) : null}
    </WorkspaceShell>
  );
}
