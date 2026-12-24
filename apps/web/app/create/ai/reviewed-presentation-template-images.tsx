import {
  PrivatePresentationTemplateImagesResponseSchema,
  type PrivatePresentationTemplateImageSlot,
  type SupportedLocale,
} from "@openround/contracts";
import { useCallback, useEffect, useState } from "react";
import {
  PresentationThumbnailImage,
  type ThumbnailImageVerification,
} from "../../../components/presentation/presentation-thumbnail-image";
import {
  retryPresentationThumbnailMedia,
  type PresentationThumbnailMediaScope,
} from "../../../components/presentation/presentation-thumbnail-media";
import { canvasAssetsMessages } from "../../../lib/i18n/canvas-assets-messages";
import { formatNumber } from "../../../lib/i18n/format";
import { reviewedPresentationImageCopy } from "../../../lib/i18n/reviewed-presentation-image-copy";
import { starterPreviewCopy } from "../../../lib/i18n/starter-preview-copy";
import styles from "./reviewed-brief-presentation.module.css";
import { readReviewedTemplate } from "./reviewed-template-request";

type Choice = { id: string; scope: string };
type ImageReview = {
  choice: Choice;
  revision: number;
  images: ReturnType<typeof PrivatePresentationTemplateImagesResponseSchema.parse>["images"];
  approvals: number[];
  verification: Record<string, ThumbnailImageVerification>;
  error?: "load" | "approval";
};

function imageLabels(locale: SupportedLocale) {
  const copy = canvasAssetsMessages(locale);
  return {
    loading: copy["canvas.assets.imageLoading"],
    unavailable: copy["canvas.assets.imageUnavailable"],
  };
}

export function useReviewedPresentationTemplateImages({
  actorId,
  workspaceId,
  choice,
  enabled,
  onIdentityChanged,
}: {
  actorId: string;
  workspaceId: string;
  choice: Choice | null;
  enabled: boolean;
  onIdentityChanged: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [stored, setStored] = useState<ImageReview | null>(null);
  const [recovery, setRecovery] = useState<{ choice: Choice; removed: boolean } | null>(null);
  const imageRecovery = recovery?.choice === choice ? recovery : null;
  const canRead = enabled && !imageRecovery?.removed;
  const review =
    canRead && stored?.choice === choice && stored.revision === revision ? stored : null;
  const images = review?.images;
  const scope: PresentationThumbnailMediaScope | undefined =
    images && choice
      ? {
          actorKey: `${actorId}:${workspaceId}`,
          presentationId: choice.id,
          expectedIdentity: { actorId, workspaceId },
        }
      : undefined;

  useEffect(() => {
    if (!canRead || !choice) return;
    return readReviewedTemplate(
      `/v1/presentation-templates/${encodeURIComponent(choice.id)}/images?${choice.scope}`,
      (response) => {
        const { images } = PrivatePresentationTemplateImagesResponseSchema.parse(response);
        if (images && images.ref.id !== choice.id) throw new Error("Unexpected template reference");
        setStored({ choice, revision, images, approvals: [], verification: {} });
      },
      () =>
        setStored({
          choice,
          revision,
          images: null,
          approvals: [],
          verification: {},
          error: "load",
        }),
      onIdentityChanged,
      "PRESENTATION_TEMPLATE_IDENTITY_CHANGED",
    );
  }, [choice, canRead, onIdentityChanged, revision]);

  const onVerification = useCallback(
    (mediaId: string, status: ThumbnailImageVerification) =>
      setStored((previous) => {
        if (!images || previous?.images !== images || previous.verification[mediaId] === status)
          return previous;
        return { ...previous, verification: { ...previous.verification, [mediaId]: status } };
      }),
    [images],
  );

  return {
    images,
    scope,
    approvals: review?.approvals ?? [],
    verification: review?.verification ?? {},
    error: review?.error,
    pending: Boolean(canRead && choice && !review),
    requiresApproval: Boolean(imageRecovery && !imageRecovery.removed && !review?.approvals.length),
    onVerification,
    approve(index: number, include: boolean) {
      if (!review || !images) return;
      const slot = images.slots[index];
      if (!slot || (include && review.verification[slot.image.mediaId] !== "loaded")) return;
      setStored((previous) => {
        if (previous?.images !== images || previous.approvals.includes(index) === include)
          return previous;
        const approvals = include
          ? [...previous.approvals, index]
          : previous.approvals.filter((approved) => approved !== index);
        return { ...previous, approvals };
      });
    },
    clearVerification() {
      if (review) setStored({ ...review, verification: {} });
    },
    retry() {
      setRevision((current) => current + 1);
    },
    reject() {
      if (!review) return;
      setRecovery({ choice: review.choice, removed: false });
      setStored({ ...review, images: null, approvals: [], verification: {}, error: "approval" });
    },
    remove() {
      if (choice) setRecovery({ choice, removed: true });
    },
  };
}

export function renderReviewedPresentationImage(
  scope: PresentationThumbnailMediaScope,
  locale: SupportedLocale,
  mediaId: string,
  altText: string | null,
) {
  return (
    <PresentationThumbnailImage
      scope={scope}
      mediaId={mediaId}
      altText={altText}
      labels={imageLabels(locale)}
    />
  );
}

export function ReviewedPresentationTemplateImage({
  index,
  locale,
  scope,
  image,
  approved,
  slideSelected,
  visualSelected,
  sourceVisual,
  verification,
  onVerification,
  onApprove,
}: {
  index: number;
  locale: SupportedLocale;
  scope: PresentationThumbnailMediaScope;
  image: PrivatePresentationTemplateImageSlot["image"];
  approved: boolean;
  slideSelected: boolean;
  visualSelected: boolean;
  sourceVisual: boolean;
  verification: ThumbnailImageVerification | undefined;
  onVerification: (mediaId: string, status: ThumbnailImageVerification) => void;
  onApprove: (include: boolean) => void;
}) {
  const copy = reviewedPresentationImageCopy(locale);
  const labels = imageLabels(locale);
  const conflict = sourceVisual && (visualSelected || approved);
  const guideId = `reviewed-presentation-template-image-${index}-guide`;
  return (
    <div className={styles.templateImage}>
      <div className={styles.imageThumbnail} lang="">
        <PresentationThumbnailImage
          scope={scope}
          mediaId={image.mediaId}
          altText={image.altText}
          labels={labels}
          onVerification={onVerification}
        />
      </div>
      {verification === "unavailable" ? (
        <button
          className="button-quiet"
          onClick={() => retryPresentationThumbnailMedia(scope, image.mediaId)}
          type="button"
        >
          {starterPreviewCopy(locale).retry}
        </button>
      ) : null}
      <label className={styles.check}>
        <input
          type="checkbox"
          aria-describedby={conflict ? guideId : undefined}
          checked={approved}
          disabled={!slideSelected || visualSelected || (!approved && verification !== "loaded")}
          onChange={(event) => onApprove(event.target.checked)}
        />
        <span>{copy.include.replace("{number}", formatNumber(locale, index + 1))}</span>
      </label>
      {conflict ? (
        <p id={guideId} className="muted">
          {copy.visualConflict}
        </p>
      ) : null}
    </div>
  );
}
