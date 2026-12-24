import type { PresentationDraft } from "@openround/contracts";
import { useCallback, useState } from "react";
import type { ThumbnailImageVerification } from "../presentation/presentation-thumbnail-image";
import {
  retryPresentationThumbnailMedia,
  type PresentationThumbnailMediaScope,
} from "../presentation/presentation-thumbnail-media";

export type PrivatePresentationPreviewMedia = {
  actorId: string;
  workspaceId: string;
  presentationId: string;
};

function imageIds(block: PresentationDraft["blocks"][number] | undefined) {
  if (!block) return [];
  if (block.kind === "content" && block.scene) {
    return block.scene.nodes.flatMap((node) => (node.type === "image" ? [node.mediaId] : []));
  }
  const id = block.kind === "content" ? block.mediaId : block.question.mediaId;
  return id ? [id] : [];
}

function initialReview(draft: PresentationDraft | undefined, scopeKey: string | undefined) {
  return {
    draft,
    scopeKey,
    slide: 0,
    visit: 0,
    visibleImages: new Map<string, ThumbnailImageVerification>(),
    failedImages: new Map<string, number>(),
  };
}

export function usePrivatePresentationPreview(
  draft: PresentationDraft | undefined,
  media: PrivatePresentationPreviewMedia | undefined,
) {
  const scope: PresentationThumbnailMediaScope | undefined = media && {
    actorKey: `${media.actorId}:${media.workspaceId}`,
    presentationId: media.presentationId,
    expectedIdentity: { actorId: media.actorId, workspaceId: media.workspaceId },
  };
  const scopeKey = scope && JSON.stringify([scope.actorKey, scope.presentationId]);
  const [stored, setStored] = useState(() => initialReview(draft, scopeKey));
  let review = stored;
  if (stored.draft !== draft || stored.scopeKey !== scopeKey) {
    review = initialReview(draft, scopeKey);
    setStored(review);
  }
  const { slide, visit, visibleImages, failedImages } = review;
  const onVerification = useCallback(
    (id: string, status: ThumbnailImageVerification) => {
      setStored((previous) => {
        if (
          previous.draft !== draft ||
          previous.scopeKey !== scopeKey ||
          previous.visit !== visit ||
          previous.visibleImages.get(id) === status
        )
          return previous;
        const visibleImages = new Map(previous.visibleImages).set(id, status);
        const failedImages = new Map(previous.failedImages);
        if (status === "unavailable") failedImages.set(id, previous.slide);
        if (status === "loaded") failedImages.delete(id);
        return { ...previous, visibleImages, failedImages };
      });
    },
    [draft, scopeKey, visit],
  );

  function navigate(to: number) {
    setStored((previous) =>
      previous.slide === to
        ? previous
        : {
            ...previous,
            slide: to,
            visit: previous.visit + 1,
            visibleImages: new Map(),
          },
    );
  }

  const failedOnSlide = [...visibleImages].filter(([, status]) => status === "unavailable");
  const failedSlides = [...failedImages.values()];
  const failedElsewhere = failedSlides.includes(slide) ? undefined : failedSlides[0];
  // Load the current slide on demand and keep observed failures blocking until the image loads.
  const blocked = Boolean(
    scope &&
    (failedImages.size ||
      imageIds(draft?.blocks[slide]).some((id) => visibleImages.get(id) !== "loaded")),
  );
  return {
    scope,
    slide,
    visit,
    blocked,
    failed: Boolean(failedImages.size),
    canRetry: Boolean(failedOnSlide.length || failedElsewhere !== undefined),
    onVerification,
    navigate,
    retry() {
      if (!scope) return;
      if (failedOnSlide.length) {
        for (const [id] of failedOnSlide) retryPresentationThumbnailMedia(scope, id);
      } else if (failedElsewhere !== undefined) {
        navigate(failedElsewhere);
      }
    },
  };
}

export type PrivatePresentationPreview = ReturnType<typeof usePrivatePresentationPreview>;
