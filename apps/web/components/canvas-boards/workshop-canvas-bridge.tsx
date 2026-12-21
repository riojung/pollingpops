"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  CANVAS_SCHEMA_VERSION,
  type CanvasBoardCreate,
  type CanvasBoardGuestView,
  type CanvasExportRegion,
  type CanvasTemplateId,
  type IdeaBoardView,
  type WorkshopCanvasLayoutRef,
} from "@openround/contracts";
import { ApiClientError } from "../../lib/api";
import {
  boardLaunchErrorKey,
  boardLaunchUnavailableKey,
  type BoardLaunchNoticeKey,
} from "../../lib/board-launch-availability";
import { canvasTemplateBrowserMessages } from "../../lib/i18n/canvas-template-browser-messages";
import { workshopLayoutCopy } from "../../lib/i18n/workshop-layout-copy";
import { clientUuid } from "../../lib/uuid";
import { CanvasTemplateBrowserDialog } from "../idea-boards/canvas-template-library";
import { useLocale } from "../locale-provider";
import { useWorkspace } from "../workspace/workspace-provider";
import { createCanvasWithOutcome } from "./canvas-client";
import { CanvasReadOnlySurface } from "./canvas-surface";
import { CanvasGuestFacilitation } from "./canvas-guest-facilitation";
import {
  readGuestWorkshopCanvas,
  readWorkshopCanvas,
  watchGuestWorkshopCanvas,
} from "./workshop-canvas-client";
import guestStyles from "./workshop-canvas-guest.module.css";
import { WorkshopLayoutDialog } from "./workshop-layout-dialog";

export type WorkshopCanvasAttempt = { actorId: string; input: CanvasBoardCreate };

type WorkshopCanvasLookup =
  | { status: "missing" | "failed" }
  | { status: "found"; canvasId: string; alreadyAttached?: boolean };
type WorkshopCanvasScope = { key: string };

export function WorkshopCanvasLauncher({
  board,
  disabled = false,
  attempt,
  launchDenial,
  onLaunchDenialChange,
}: {
  board: IdeaBoardView;
  disabled?: boolean;
  attempt: RefObject<WorkshopCanvasAttempt | null>;
  launchDenial: BoardLaunchNoticeKey | undefined;
  onLaunchDenialChange: (key: BoardLaunchNoticeKey | undefined) => void;
}) {
  const { locale, t } = useLocale();
  const layoutCopy = workshopLayoutCopy(locale);
  const { creator, canEdit, productFeatures } = useWorkspace();
  const router = useRouter();
  const [lookup, setLookup] = useState<
    (WorkshopCanvasLookup & { scope: WorkshopCanvasScope }) | null
  >(null);
  const [creating, setCreating] = useState<WorkshopCanvasScope | null>(null);
  const [createFailure, setCreateFailure] = useState<{
    scope: WorkshopCanvasScope;
    layoutUnavailable: boolean;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [browser, setBrowser] = useState<{
    scope: WorkshopCanvasScope;
    opener: HTMLButtonElement;
    kind: "starter" | "layout";
  } | null>(null);
  const active = useRef<{
    scope: WorkshopCanvasScope;
    controller: AbortController;
    inFlight: boolean;
  } | null>(null);
  const launchButton = useRef<HTMLButtonElement>(null);
  const reuseButton = useRef<HTMLButtonElement>(null);
  const attachedCanvasLink = useRef<HTMLAnchorElement>(null);
  const focusAfterLaunch = useRef<WorkshopCanvasScope | null>(null);
  const launchNoticeId = useId();
  const attachmentStatusId = `${launchNoticeId}-attachment`;
  const scopeKey = JSON.stringify([
    board.id,
    creator?.userId,
    creator?.workspaceId,
    canEdit,
    refresh,
  ]);
  const activeScope = useRef<WorkshopCanvasScope>({ key: scopeKey });
  if (activeScope.current.key !== scopeKey) activeScope.current = { key: scopeKey };
  const scope = activeScope.current;
  const current = lookup?.scope === scope ? lookup : null;
  const found = current?.status === "found" ? current : null;
  const alreadyAttached = found?.alreadyAttached;
  const busy = creating === scope;
  function matchingAttempt() {
    const retained = attempt.current;
    return retained &&
      retained.actorId === creator?.userId &&
      retained.input.workspaceId === creator.workspaceId &&
      retained.input.sourceBoardId === board.id
      ? retained
      : null;
  }
  const previousAttempt = matchingAttempt();
  const launchUnavailable = boardLaunchUnavailableKey(
    productFeatures?.canvasBoardsLaunchUnavailableReason,
  );
  const launchNotice = launchDenial ?? launchUnavailable;
  const canLaunch =
    (productFeatures?.canvasBoards || launchUnavailable) &&
    (board.status === "draft" || board.status === "collecting");
  const canStart = Boolean(
    creator &&
    canEdit &&
    !disabled &&
    !busy &&
    !found &&
    (previousAttempt || (canLaunch && !launchUnavailable)),
  );
  const canBrowse = canStart && !previousAttempt && current?.status === "missing";
  const openBrowser = canBrowse && browser?.scope === scope ? browser : null;
  const view = useRef({ canStart, canBrowse, openBrowser });
  view.current = { canStart, canBrowse, openBrowser };

  useEffect(() => {
    const controller = new AbortController();
    active.current = { scope, controller, inFlight: false };
    function resolveLookup(result: WorkshopCanvasLookup) {
      if (controller.signal.aborted || activeScope.current !== scope) return;
      setLookup((previous) =>
        previous?.scope === scope && previous.status === "found" ? previous : { ...result, scope },
      );
    }
    void readWorkshopCanvas(board.id, controller.signal)
      .then((canvas) => resolveLookup({ status: "found", canvasId: canvas.id }))
      .catch((error) => {
        resolveLookup({
          status: error instanceof ApiClientError && error.status === 404 ? "missing" : "failed",
        });
      });
    return () => controller.abort();
  }, [board.id, scope]);

  useEffect(() => {
    if (browser && !openBrowser) setBrowser(null);
  }, [browser, openBrowser]);

  useEffect(() => {
    if (focusAfterLaunch.current !== scope || busy) return;
    const target = alreadyAttached
      ? attachedCanvasLink.current
      : createFailure?.layoutUnavailable
        ? reuseButton.current
        : launchButton.current;
    if (!target) return;
    focusAfterLaunch.current = null;
    if (document.activeElement === document.body) target.focus();
  }, [alreadyAttached, busy, createFailure, launchDenial, scope]);

  function closeBrowser() {
    if (view.current.openBrowser !== openBrowser) return;
    view.current.openBrowser = null;
    setBrowser(null);
  }

  async function open(selection?: {
    templateId?: CanvasTemplateId | null;
    workshopLayout?: WorkshopCanvasLayoutRef;
  }) {
    const request = active.current;
    if (
      !creator ||
      request?.scope !== scope ||
      activeScope.current !== scope ||
      !view.current.canStart ||
      request.controller.signal.aborted ||
      request.inFlight
    )
      return;
    const retained = matchingAttempt();
    if (selection && (!view.current.canBrowse || retained)) return;
    const { controller } = request;
    const isCurrent = () => !controller.signal.aborted && activeScope.current === scope;
    request.inFlight = true;
    setCreating(scope);
    setCreateFailure(null);
    if (current?.status === "failed") setLookup(null);
    onLaunchDenialChange(undefined);
    try {
      const input =
        retained?.input ??
        ({
          schemaVersion: CANVAS_SCHEMA_VERSION,
          workspaceId: creator.workspaceId,
          title: board.title,
          boardType: "workshop",
          sourceBoardId: board.id,
          operationId: clientUuid(),
          ...(selection?.templateId ? { templateId: selection.templateId } : {}),
          ...(selection?.workshopLayout ? { workshopLayout: selection.workshopLayout } : {}),
        } satisfies CanvasBoardCreate);
      attempt.current = { actorId: creator.userId, input };
      const { board: canvas, outcome } = await createCanvasWithOutcome(input, controller.signal, {
        userId: creator.userId,
        workspaceId: input.workspaceId,
      });
      if (isCurrent()) {
        const existing = outcome === "existing";
        attempt.current = null;
        focusAfterLaunch.current = existing ? scope : null;
        setLookup({ status: "found", scope, canvasId: canvas.id, alreadyAttached: existing });
        if (!existing) router.push(`/canvas/${canvas.id}`);
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiClientError && error.status < 500 && error.status !== 429)
        attempt.current = null;
      const launchError = boardLaunchErrorKey(error);
      if (launchError) onLaunchDenialChange(launchError);
      else
        setCreateFailure({
          scope,
          layoutUnavailable:
            error instanceof ApiClientError && error.code === "WORKSHOP_LAYOUT_UNAVAILABLE",
        });
    } finally {
      request.inFlight = false;
      if (isCurrent()) setCreating(null);
    }
  }
  if (!found && (!canEdit || (!canLaunch && !previousAttempt))) return null;
  return (
    <div>
      {found ? (
        <Link
          ref={attachedCanvasLink}
          className="button-quiet"
          href={`/canvas/${found.canvasId}`}
          aria-describedby={alreadyAttached ? attachmentStatusId : undefined}
        >
          {t("canvas.workshop.open")}
        </Link>
      ) : (
        <>
          <div className="button-row">
            <button
              ref={launchButton}
              className="button-quiet"
              type="button"
              disabled={!canStart}
              aria-describedby={launchNotice ? launchNoticeId : undefined}
              onClick={() => void open()}
            >
              {t(previousAttempt ? "boards.retry" : "canvas.workshop.add")}
            </button>
            {canBrowse ? (
              <>
                <button
                  className="button-quiet"
                  type="button"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    if (activeScope.current === scope && view.current.canBrowse)
                      setBrowser({ scope, opener: event.currentTarget, kind: "starter" });
                  }}
                >
                  {canvasTemplateBrowserMessages(locale).explore}
                </button>
                <button
                  ref={reuseButton}
                  className="button-quiet"
                  type="button"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    if (activeScope.current === scope && view.current.canBrowse)
                      setBrowser({ scope, opener: event.currentTarget, kind: "layout" });
                  }}
                >
                  {layoutCopy.open}
                </button>
              </>
            ) : null}
          </div>
          {launchNotice ? (
            <p id={launchNoticeId} role={launchDenial ? "alert" : undefined}>
              {t(launchNotice)}
            </p>
          ) : null}
          {current?.status === "failed" || createFailure?.scope === scope ? (
            <p className="error" role="alert">
              {createFailure?.scope === scope && createFailure.layoutUnavailable
                ? layoutCopy.stale
                : t("canvas.workshop.loadError")}
              {current?.status === "failed" ? (
                <button
                  type="button"
                  className="button-quiet"
                  disabled={busy}
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  {t("boards.retry")}
                </button>
              ) : null}
            </p>
          ) : null}
          {openBrowser?.kind === "starter" ? (
            <CanvasTemplateBrowserDialog
              returnFocus={openBrowser.opener}
              onClose={closeBrowser}
              onUse={(templateId) => {
                if (view.current.openBrowser !== openBrowser) return;
                closeBrowser();
                focusAfterLaunch.current = scope;
                void open({ templateId });
              }}
            />
          ) : null}
          {openBrowser?.kind === "layout" && creator ? (
            <WorkshopLayoutDialog
              userId={creator.userId}
              workspaceId={creator.workspaceId}
              targetBoardId={board.id}
              returnFocus={openBrowser.opener}
              onClose={closeBrowser}
              onUse={(workshopLayout) => {
                if (view.current.openBrowser !== openBrowser) return;
                closeBrowser();
                focusAfterLaunch.current = scope;
                void open({ workshopLayout });
              }}
            />
          ) : null}
        </>
      )}
      <div id={attachmentStatusId} role="status">
        {alreadyAttached ? t("canvas.workshop.alreadyAttached") : null}
      </div>
    </div>
  );
}

export function PublishedWorkshopCanvas({
  sourceBoardId,
  token,
  onAvailabilityChange,
  renderCanvas,
}: {
  sourceBoardId: string;
  token: string;
  onAvailabilityChange?: (available: boolean) => void;
  renderCanvas?: (context: { board: CanvasBoardGuestView; onInteract: () => void }) => ReactNode;
}) {
  const { t } = useLocale();
  const [followRegion, setFollowRegion] = useState<CanvasExportRegion | null>(null);
  const [navigation, setNavigation] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    sourceId: string;
    board: CanvasBoardGuestView;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const availabilityObserver = useRef(onAvailabilityChange);
  availabilityObserver.current = onAvailabilityChange;
  const authoring = Boolean(renderCanvas);
  useEffect(() => {
    if (authoring) {
      setFollowRegion(null);
      setNavigation((value) => value + 1);
    }
  }, [authoring]);
  useEffect(() => {
    const active = new AbortController();
    let inFlight = false;
    let again = false;
    let notifyTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setSnapshot(null);
    setFailed(false);
    async function refresh() {
      if (active.signal.aborted) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      do {
        again = false;
        try {
          const board = await readGuestWorkshopCanvas(sourceBoardId, token, active.signal);
          if (active.signal.aborted) return;
          setFailed(false);
          setSnapshot((previous) => {
            if (
              previous?.sourceId === sourceBoardId &&
              (previous.board.canvasSeq > board.canvasSeq ||
                previous.board.sourceBoard.revision > board.sourceBoard.revision)
            )
              return previous;
            return { sourceId: sourceBoardId, board };
          });
        } catch (error) {
          if (active.signal.aborted) return;
          const unavailable =
            error instanceof ApiClientError && [401, 403, 404, 410].includes(error.status);
          if (unavailable) setSnapshot(null);
          setFailed(!unavailable);
        }
      } while (again && !active.signal.aborted);
      inFlight = false;
    }
    const poll = setInterval(() => void refresh(), 5000);
    function schedule() {
      if (notifyTimer || active.signal.aborted) return;
      notifyTimer = setTimeout(() => {
        notifyTimer = undefined;
        void refresh();
      }, 500);
    }
    function revoke() {
      setSnapshot(null);
      setFailed(false);
      active.abort();
      clearInterval(poll);
    }
    async function watch() {
      if (active.signal.aborted) return;
      try {
        await watchGuestWorkshopCanvas(sourceBoardId, token, active.signal, schedule, revoke);
      } catch (error) {
        if (active.signal.aborted) return;
        if (error instanceof ApiClientError && [401, 403, 410].includes(error.status)) {
          revoke();
          return;
        }
      }
      if (!active.signal.aborted) retryTimer = setTimeout(() => void watch(), 5000);
    }
    void refresh();
    void watch();
    return () => {
      active.abort();
      clearInterval(poll);
      if (notifyTimer) clearTimeout(notifyTimer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [sourceBoardId, token, refreshKey]);
  const board = snapshot?.sourceId === sourceBoardId ? snapshot.board : null;
  const available = Boolean(board);
  useEffect(() => {
    availabilityObserver.current?.(available);
  }, [available]);
  if (!board)
    return failed ? (
      <p className="error" role="alert">
        {t("canvas.workshop.loadError")}{" "}
        <button
          type="button"
          className="button-quiet"
          onClick={() => setRefreshKey((value) => value + 1)}
        >
          {t("boards.retry")}
        </button>
      </p>
    ) : null;
  const onInteract = () => {
    setFollowRegion(null);
    setNavigation((value) => value + 1);
  };
  if (renderCanvas)
    return <div className={guestStyles.published}>{renderCanvas({ board, onInteract })}</div>;
  return (
    <div className={guestStyles.published}>
      <div className={guestStyles.liveTools}>
        <h2>{t("canvas.workshop.published")}</h2>
        <CanvasGuestFacilitation
          boardId={board.id}
          sourceBoardId={sourceBoardId}
          token={token}
          canvasSeq={board.canvasSeq}
          objects={board.objects}
          cancelKey={navigation}
          onFollow={setFollowRegion}
        />
      </div>
      <CanvasReadOnlySurface
        fill
        objects={board.objects}
        canvasId={board.id}
        sourceBoardId={sourceBoardId}
        sourceBoard={board.sourceBoard}
        guestToken={token}
        label={t("canvas.workshop.published")}
        followRegion={followRegion}
        onInteract={onInteract}
      />
    </div>
  );
}
