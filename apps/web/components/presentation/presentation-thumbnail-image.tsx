"use client";

import { useEffect, useRef, useState } from "react";
import {
  presentationThumbnailMediaKey,
  readPresentationThumbnailMedia,
  type PresentationThumbnailMediaScope,
  type ThumbnailMediaSnapshot,
} from "./presentation-thumbnail-media";
import styles from "./presentation-editor-chrome.module.css";

export type ThumbnailImageVerification = "loading" | "loaded" | "unavailable";

export function ThumbnailImagePlaceholder({
  failed = false,
  label,
}: {
  failed?: boolean;
  label?: string;
}) {
  return (
    <div
      title={label ?? (failed ? "Image unavailable" : "Loading image")}
      role={label ? "img" : undefined}
      aria-label={label}
      className={styles.imagePlaceholder}
      data-thumbnail-image-state={failed ? "unavailable" : "loading"}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      >
        <path d="M3 4h18v16H3z m0 12 6-6 6 6 3-3 3 3 M16 8h.01" />
      </svg>
    </div>
  );
}

export function PresentationThumbnailImage({
  scope,
  mediaId,
  altText,
  labels,
  onVerification,
}: {
  scope: PresentationThumbnailMediaScope;
  mediaId: string;
  altText: string | null;
  labels?: { loading: string; unavailable: string };
  onVerification?: (mediaId: string, state: ThumbnailImageVerification) => void;
}) {
  const key = presentationThumbnailMediaKey(scope, mediaId);
  const [stored, setStored] = useState<{ key: string; snapshot: ThumbnailMediaSnapshot } | null>(
    null,
  );
  const read = useRef<ReturnType<typeof readPresentationThumbnailMedia> | null>(null);
  const latest = useRef<ThumbnailMediaSnapshot | null>(null);
  const snapshot = stored?.key === key ? stored.snapshot : { status: "loading" as const };
  useEffect(() => {
    const current = readPresentationThumbnailMedia(scope, mediaId, (snapshot) => {
      latest.current = snapshot;
      setStored({ key, snapshot });
      if (snapshot.status !== "ready") onVerification?.(mediaId, snapshot.status);
    });
    read.current = current;
    return () => {
      current.release();
      if (read.current === current) {
        read.current = null;
        latest.current = null;
      }
    };
  }, [key, mediaId, onVerification]);
  return snapshot.status === "ready" ? (
    <img
      alt={altText ?? ""}
      src={snapshot.source}
      referrerPolicy="no-referrer"
      decoding="async"
      draggable={false}
      data-thumbnail-image-state="ready"
      onLoad={
        onVerification
          ? () => {
              if (latest.current === snapshot) onVerification(mediaId, "loaded");
            }
          : undefined
      }
      onError={() => read.current?.imageFailed(snapshot.source)}
    />
  ) : (
    <ThumbnailImagePlaceholder
      failed={snapshot.status === "unavailable"}
      label={labels?.[snapshot.status]}
    />
  );
}
