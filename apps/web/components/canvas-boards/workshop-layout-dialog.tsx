import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  instantiateWorkshopCanvasLayout,
  type WorkshopCanvasLayoutRef,
  type WorkshopCanvasLayoutResponse,
} from "@openround/contracts";
import { AUTH_CHANGE_EVENT } from "../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import { canvasToolCopy } from "../../lib/i18n/canvas-tool-messages";
import { workshopLayoutCopy } from "../../lib/i18n/workshop-layout-copy";
import styles from "../idea-boards/canvas-template-library.module.css";
import { useLocale } from "../locale-provider";
import { CanvasReadOnlySurface } from "./canvas-surface";
import { listWorkshopCanvasLayouts, readWorkshopCanvasLayout } from "./workshop-canvas-client";

type Layout = WorkshopCanvasLayoutResponse["layout"];
type Catalog = Awaited<ReturnType<typeof listWorkshopCanvasLayouts>>;
type Preview =
  | { status: "loading" | "failed"; canvasId: string }
  | { status: "ready"; canvasId: string; layout: Layout };
const identityEvents = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];

export function WorkshopLayoutDialog({
  userId,
  workspaceId,
  targetBoardId,
  returnFocus,
  onClose,
  onUse,
}: {
  userId: string;
  workspaceId: string;
  targetBoardId: string;
  returnFocus: HTMLElement;
  onClose: () => void;
  onUse: (ref: WorkshopCanvasLayoutRef) => void;
}) {
  const { locale, t } = useLocale();
  const copy = workshopLayoutCopy(locale);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const canvasSelector = useRef<HTMLSelectElement>(null);
  const loadMoreButton = useRef<HTMLButtonElement>(null);
  const focusAfterPaging = useRef<HTMLButtonElement | null>(null);
  const catalogRequest = useRef<AbortController | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const [catalog, setCatalog] = useState<Catalog>({ canvases: [], nextCursor: null });
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "failed">("loading");
  const [preview, setPreview] = useState<Preview | null>(null);
  const layout = preview?.status === "ready" ? preview.layout : null;

  const loadPage = useCallback(
    async (cursor: string | null) => {
      if (catalogRequest.current) return;
      const controller = new AbortController();
      catalogRequest.current = controller;
      setCatalogState("loading");
      try {
        const { canvases, nextCursor } = await listWorkshopCanvasLayouts(
          { userId, workspaceId, targetBoardId },
          controller.signal,
          cursor,
        );
        if (controller.signal.aborted) return;
        if (cursor && !nextCursor && document.activeElement === loadMoreButton.current)
          focusAfterPaging.current = loadMoreButton.current;
        setCatalog((previous) => ({
          canvases: cursor ? [...previous.canvases, ...canvases] : canvases,
          nextCursor,
        }));
        setCatalogState("ready");
      } catch {
        if (!controller.signal.aborted) setCatalogState("failed");
      } finally {
        if (catalogRequest.current === controller) catalogRequest.current = null;
      }
    },
    [targetBoardId, userId, workspaceId],
  );

  useEffect(() => {
    void loadPage(null);
    return () => {
      catalogRequest.current?.abort();
      catalogRequest.current = null;
      previewRequest.current?.abort();
      previewRequest.current = null;
    };
  }, [loadPage]);
  useLayoutEffect(() => {
    const previous = focusAfterPaging.current;
    focusAfterPaging.current = null;
    if (previous && !previous.isConnected && document.activeElement === document.body)
      canvasSelector.current?.focus();
  }, [catalog.nextCursor]);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    heading.current?.focus();
    return () => {
      node?.close();
      if (returnFocus.isConnected && !returnFocus.closest("[inert]")) returnFocus.focus();
    };
  }, [returnFocus]);
  useEffect(() => {
    function closeOnIdentityChange() {
      catalogRequest.current?.abort();
      previewRequest.current?.abort();
      onClose();
    }
    identityEvents.forEach((event) => window.addEventListener(event, closeOnIdentityChange));
    return () =>
      identityEvents.forEach((event) => window.removeEventListener(event, closeOnIdentityChange));
  }, [onClose]);

  async function loadPreview(canvasId: string) {
    previewRequest.current?.abort();
    if (!catalog.canvases.some((canvas) => canvas.id === canvasId)) {
      setPreview(null);
      return;
    }
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreview({ status: "loading", canvasId });
    try {
      const layout = await readWorkshopCanvasLayout(
        canvasId,
        { userId, workspaceId },
        controller.signal,
      );
      if (!controller.signal.aborted) setPreview({ status: "ready", canvasId, layout });
    } catch {
      if (!controller.signal.aborted) setPreview({ status: "failed", canvasId });
    }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.browser}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-guide`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className={styles.browserHeader}>
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>
          {copy.open}
        </h2>
        <button className="button-quiet" type="button" onClick={onClose}>
          {canvasToolCopy(locale).close}
        </button>
      </header>
      <div className={styles.browserBody}>
        <p id={`${id}-guide`}>{copy.guide}</p>
        <label className="field">
          <span>{copy.source}</span>
          <select
            className="select"
            dir="auto"
            ref={canvasSelector}
            value={preview?.canvasId ?? ""}
            disabled={!catalog.canvases.length}
            onChange={(event) => void loadPreview(event.currentTarget.value)}
          >
            <option value="">{copy.choose}</option>
            {catalog.canvases.map((canvas) => (
              <option key={canvas.id} value={canvas.id} lang="">
                {canvas.title}
              </option>
            ))}
          </select>
        </label>
        {catalogState === "loading" ? <p role="status">{copy.loading}</p> : null}
        {catalogState === "ready" && !catalog.canvases.length && !catalog.nextCursor ? (
          <p role="status">{copy.empty}</p>
        ) : null}
        {catalogState === "failed" ? (
          <div className="button-row">
            <p role="alert">{copy.catalogError}</p>
            {!catalog.nextCursor ? (
              <button className="button-quiet" type="button" onClick={() => void loadPage(null)}>
                {t("boards.retry")}
              </button>
            ) : null}
          </div>
        ) : null}
        {catalog.nextCursor ? (
          <button
            ref={loadMoreButton}
            aria-disabled={catalogState === "loading"}
            className="button-quiet"
            type="button"
            onClick={() => {
              if (catalogState !== "loading") void loadPage(catalog.nextCursor);
            }}
          >
            {catalogState === "failed" ? t("boards.retry") : copy.more}
          </button>
        ) : null}
        <div role="status">
          {preview?.status === "loading" ? <p>{copy.loading}</p> : null}
          {layout && layout.ref.format === undefined ? <p>{copy.topLevelOnly}</p> : null}
        </div>
        {preview?.status === "failed" ? (
          <div className="button-row">
            <p role="alert">{copy.previewError}</p>
            <button
              className="button-quiet"
              type="button"
              onClick={() => void loadPreview(preview.canvasId)}
            >
              {t("boards.retry")}
            </button>
          </div>
        ) : null}
        {layout ? <WorkshopLayoutPreview layout={layout} label={copy.preview} /> : null}
      </div>
      <footer className={styles.browserFooter}>
        <button
          className="button"
          type="button"
          disabled={!layout}
          onClick={() => {
            if (layout) onUse(layout.ref);
          }}
        >
          {copy.use}
        </button>
      </footer>
    </dialog>
  );
}

function WorkshopLayoutPreview({ layout, label }: { layout: Layout; label: string }) {
  let nextId = 0;
  const objects = instantiateWorkshopCanvasLayout(
    layout.objects,
    () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`,
  ).map((object) => ({ ...object, version: 1 }));
  return <CanvasReadOnlySurface objects={objects} label={label} insideDialog />;
}
