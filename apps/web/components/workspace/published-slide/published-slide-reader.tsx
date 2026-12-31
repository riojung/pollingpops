"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LibraryPublishedSlideSchema, type LibraryPublishedSlide } from "@openround/contracts";
import { useLocale } from "../../locale-provider";
import { AUTH_CHANGE_EVENT, apiFetch, isRetryableReadError } from "../../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { publishedSlideCopy } from "../../../lib/i18n/published-slide-copy";
import { useWorkspace, WorkspaceProvider } from "../workspace-provider";
import styles from "./published-slide-reader.module.css";

type SlideIds = Pick<LibraryPublishedSlide, "presentationId" | "versionId" | "slideId">;
type ReadResult =
  { status: "ready"; slide: LibraryPublishedSlide } | { status: "unavailable" | "error" };

const SlideIdsSchema = LibraryPublishedSlideSchema.pick({
  presentationId: true,
  versionId: true,
  slideId: true,
});

async function readSlide(path: string, ids: SlideIds, signal: AbortSignal): Promise<ReadResult> {
  try {
    const result = LibraryPublishedSlideSchema.safeParse(
      await apiFetch(path, { signal, cache: "no-store" }),
    );
    if (
      result.success &&
      result.data.presentationId === ids.presentationId &&
      result.data.versionId === ids.versionId &&
      result.data.slideId === ids.slideId
    ) {
      return { status: "ready", slide: result.data };
    }
    return { status: "unavailable" };
  } catch (error) {
    return { status: isRetryableReadError(error) ? "error" : "unavailable" };
  }
}

function PublishedSlideContent(props: SlideIds) {
  const presentationId = props.presentationId.toLowerCase();
  const versionId = props.versionId.toLowerCase();
  const { slideId } = props;
  const valid = SlideIdsSchema.safeParse({ presentationId, versionId, slideId }).success;
  const { locale, t } = useLocale();
  const copy = publishedSlideCopy(locale);
  const { creator, loading, error, productFeatures, refreshAccount } = useWorkspace();
  const actor = creator ? JSON.stringify([creator.userId, creator.workspaceId]) : null;
  const [stoppedActor, setStoppedActor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; result: ReadResult } | null>(null);
  const path = `/v1/library/presentations/${presentationId}/versions/${versionId}/slides/${slideId}`;
  const canRead =
    valid &&
    !loading &&
    !error &&
    actor !== null &&
    actor !== stoppedActor &&
    productFeatures?.workspaceShell === true;
  const key = canRead ? JSON.stringify([path, actor, attempt]) : null;
  const currentKey = useRef(key);
  currentKey.current = key;
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    setSnapshot(null);
    if (key === null) return;
    const active = new AbortController();
    controller.current = active;
    void readSlide(path, { presentationId, versionId, slideId }, active.signal).then((result) => {
      if (!active.signal.aborted && currentKey.current === key) setSnapshot({ key, result });
    });
    return () => active.abort();
  }, [key, path, presentationId, versionId, slideId]);

  useEffect(() => {
    const clear = () => {
      controller.current?.abort();
      setSnapshot(null);
    };
    const revalidate = () => {
      clear();
      setAttempt((current) => current + 1);
    };
    const refreshAuthority = () => {
      revalidate();
      void refreshAccount();
    };
    const stop = () => {
      clear();
      setStoppedActor(actor);
    };
    const resume = () => {
      if (document.visibilityState !== "hidden") revalidate();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) revalidate();
    };
    window.addEventListener(AUTH_CHANGE_EVENT, refreshAuthority);
    window.addEventListener(SESSION_EXPIRED_EVENT, stop);
    window.addEventListener(SESSION_LOGOUT_EVENT, stop);
    window.addEventListener("polling-pops:workspace-updated", revalidate);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, refreshAuthority);
      window.removeEventListener(SESSION_EXPIRED_EVENT, stop);
      window.removeEventListener(SESSION_LOGOUT_EVENT, stop);
      window.removeEventListener("polling-pops:workspace-updated", revalidate);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [actor, refreshAccount]);

  const result = key === snapshot?.key ? snapshot.result : null;
  const slide = result?.status === "ready" ? result.slide : null;
  const retry = valid && (Boolean(error) || result?.status === "error");
  const unavailable =
    !valid || (!loading && !error && !canRead) || result?.status === "unavailable";
  const message = unavailable
    ? copy.unavailable
    : retry
      ? copy.error
      : !slide
        ? t("common.loading")
        : "";

  return (
    <main className={styles.reader} lang={locale}>
      <Link className="button-quiet" href="/library">
        {copy.back}
      </Link>
      <h1 ref={heading} tabIndex={-1}>
        {copy.title}
      </h1>
      <div role="status" className={styles.status}>
        {message ? <p>{message}</p> : null}
      </div>
      {retry ? (
        <button
          className="button-quiet"
          type="button"
          onClick={() => {
            heading.current?.focus();
            if (error) void refreshAccount();
            else setAttempt((current) => current + 1);
          }}
        >
          {t("workspace.retry")}
        </button>
      ) : null}
      {slide ? (
        <article className={styles.slide} aria-labelledby="published-slide-presentation">
          <h2 id="published-slide-presentation" lang="" dir="auto">
            {slide.presentationTitle}
          </h2>
          {slide.texts.map(({ role, text, lang }, index) => {
            const Text = role === "title" ? "h3" : "p";
            return (
              <Text key={index} lang={lang ?? ""} dir="auto">
                {text}
              </Text>
            );
          })}
        </article>
      ) : null}
    </main>
  );
}

export function PublishedSlideReader(props: SlideIds) {
  return (
    <WorkspaceProvider>
      <PublishedSlideContent {...props} />
    </WorkspaceProvider>
  );
}
