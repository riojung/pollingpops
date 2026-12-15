import { useEffect, useState } from "react";
import type { QuestionDraft, SupportedLocale } from "@openround/contracts";
import { MediaEditor, type MediaEditorState } from "../../../components/editor/media-editor";
import { useLocale } from "../../../components/locale-provider";
import { apiFetch } from "../../../lib/api";
import { roundQuestionImageCopy } from "../../../lib/i18n/round-question-image-copy";
import styles from "./round-brief.module.css";

export type QuestionImageReview = {
  mediaAlt: string;
  mediaId?: string;
  scanMediaId?: string;
  error?: "description" | "upload" | "scan" | "rejected";
};

export type ProposalImageControls = {
  records: Readonly<Partial<Record<string, QuestionImageReview>>> | undefined;
  transfer: { questionId: string; phase: "uploading" | "scanning" } | null;
  uploadsEnabled: boolean;
  onAltChange: (questionId: string, alt: string) => void;
  onUpload: (questionId: string, file: File) => void;
  onRetryScan: (questionId: string) => void;
  onDiscardScan: (questionId: string) => void;
  onRemove: (questionId: string) => void;
};

export function RoundQuestionProposalImage({
  question,
  locale,
  controls,
  disabled,
}: {
  question: QuestionDraft;
  locale: SupportedLocale;
  controls: ProposalImageControls;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const copy = roundQuestionImageCopy(locale);
  const { id: questionId } = question;
  const image = controls.records?.[questionId];
  const mediaId = image?.mediaId ?? null;
  const mediaAlt = image?.mediaAlt ?? null;
  const [preview, setPreview] = useState<{ mediaId: string; url: string } | null>(null);
  const mediaState: MediaEditorState =
    controls.transfer?.questionId === questionId ? controls.transfer.phase : "idle";
  const awaitingScan = Boolean(image?.scanMediaId);
  const error = image?.error;

  // Fetch a new private URL when returning from rehearsal or replacing an attachment.
  useEffect(() => {
    if (!mediaId) return;
    const request = new AbortController();
    void apiFetch<{ downloadUrl: string }>(`/v1/media/${mediaId}`, {
      cache: "no-store",
      signal: request.signal,
    })
      .then(({ downloadUrl }) => {
        if (!request.signal.aborted) setPreview({ mediaId, url: downloadUrl });
      })
      .catch(() => {
        if (!request.signal.aborted) setPreview({ mediaId, url: "" });
      });
    return () => request.abort();
  }, [mediaId]);

  return (
    <>
      <MediaEditor
        disabled={disabled}
        idPrefix={`proposal-image-${questionId}`}
        mediaPreviewUrl={preview?.mediaId === mediaId ? preview.url : ""}
        mediaState={mediaState}
        mediaUploadsEnabled={controls.uploadsEnabled}
        onRemoveImage={() => controls.onRemove(questionId)}
        onUpdateQuestion={(update) =>
          controls.onAltChange(
            questionId,
            update({ ...question, mediaId, mediaAlt }).mediaAlt ?? "",
          )
        }
        onUploadImage={(file) => {
          if (file) controls.onUpload(questionId, file);
        }}
        question={{ mediaId, mediaAlt }}
        uploadBlocked={awaitingScan}
        uxBeta
      />
      {error ? (
        <p className="error" role="alert">
          {error === "description" ? t("reportRound.editor.describeImage") : copy[error]}
        </p>
      ) : null}
      {awaitingScan ? (
        <div className={styles.actions}>
          <button
            className="button-quiet small-button"
            disabled={disabled}
            onClick={() => controls.onRetryScan(questionId)}
            type="button"
          >
            {copy.retry}
          </button>
          <button
            className="button-quiet small-button"
            disabled={disabled}
            onClick={() => controls.onDiscardScan(questionId)}
            type="button"
          >
            {copy.discard}
          </button>
        </div>
      ) : null}
    </>
  );
}
