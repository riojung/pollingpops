"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type {
  ContentSlideDraft,
  PresentationDraft,
  PresentationSceneDesign,
  SupportedLocale,
  StarterGuide,
} from "@openround/contracts";
import {
  isNativePresentationTemplateId,
  nativePresentationTemplateThumbnail,
} from "../../lib/presentation-native-templates";
import {
  allPresentationTemplates,
  presentationTemplateForLocale,
  type PresentationTemplateId,
} from "../../lib/presentation-templates";
import { useLocale } from "../locale-provider";
import { canvasAssetsMessages } from "../../lib/i18n/canvas-assets-messages";
import { privatePresentationTemplateCopy } from "../../lib/i18n/private-presentation-template-copy";
import { presentationTemplateCopy } from "../../lib/i18n/presentation-template-copy";
import { formatNumber } from "../../lib/i18n/format";
import { sectionsSpatialCopy } from "../../lib/i18n/sections-spatial-copy";
import { resolvePresentationContentDesign } from "../../lib/presentation-activity-design";
import { contentSlideTitle, presentationInteractionTargets } from "../../lib/presentation-builder";
import { templateGuideCopy } from "../../lib/i18n/template-guide-copy";
import { branchNavigationCopy } from "../presentation/branch-navigation-copy";
import { ContentSlideView } from "../presentation/content-slide-view";
import type { NativeSceneInteractionRuntime } from "../presentation/native-scene-interaction-view";
import { handleModalKeyDown } from "../presentation/presentation-modal-focus";
import { PresentationThumbnailImage } from "../presentation/presentation-thumbnail-image";
import styles from "./presentation-template-preview.module.css";
import type { PrivatePresentationPreview } from "./private-presentation-preview";
import { TemplateGuide } from "./template-guide";

function templateThumbnail(
  templateId: PresentationTemplateId,
  locale: SupportedLocale,
): ContentSlideDraft | undefined {
  if (isNativePresentationTemplateId(templateId))
    return nativePresentationTemplateThumbnail(templateId, locale);
  const template = presentationTemplateForLocale(templateId, locale);
  const templateIndex = allPresentationTemplates.findIndex((entry) => entry.id === templateId);
  const opening = template.blocks.find((block) => block.kind === "content");
  if (!opening || opening.kind !== "content") return undefined;
  // Thumbnail IDs are stable across server rendering and hydration. The first
  // content slide uses the same title/body layout as the instantiated template.
  const id = (offset: number) =>
    `00000000-0000-4000-8000-${((templateIndex + 1) * 100 + offset).toString(16).padStart(12, "0")}`;
  return {
    id: id(0),
    kind: "content",
    layout: "title_body",
    textElements: [
      { id: id(1), role: "title", text: opening.title, region: "middle_center", order: 0 },
      { id: id(2), role: "body", text: opening.body, region: "middle_center", order: 1 },
    ],
    mediaId: null,
    mediaAlt: null,
    speakerNotes: opening.notes,
  };
}

/** A real shared-renderer first slide, scaled to a stable thumbnail size. */
export function PresentationTemplateThumbnail({
  templateId,
  locale = "en-CA",
}: {
  templateId: PresentationTemplateId;
  locale?: SupportedLocale;
}) {
  const block = useMemo(() => templateThumbnail(templateId, locale), [templateId, locale]);
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const measure = () => setWidth(node.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={container}
      className={styles.thumbnail}
      aria-hidden="true"
      inert
      data-template-thumbnail={templateId}
      data-native-template-thumbnail={
        isNativePresentationTemplateId(templateId) ? templateId : undefined
      }
    >
      <div className={styles.thumbnailScene} style={{ transform: `scale(${width / 960})` }}>
        {block ? (
          <ContentSlideView
            block={block}
            contentLocale={locale}
            variant="preview"
            staticThumbnail
          />
        ) : null}
      </div>
    </div>
  );
}

export function PresentationTemplateSlide({
  block,
  contentLocale = "en-CA",
  design,
  interactionRuntime,
  privatePreview,
}: {
  block: PresentationDraft["blocks"][number];
  contentLocale?: SupportedLocale;
  design?: PresentationSceneDesign;
  interactionRuntime?: NativeSceneInteractionRuntime;
  privatePreview?: PrivatePresentationPreview;
}) {
  const { locale } = useLocale();
  const copy = presentationTemplateCopy(locale);
  const scope = privatePreview?.scope;
  const imageCopy = scope && canvasAssetsMessages(locale);
  const renderImage =
    scope && imageCopy
      ? (mediaId: string, altText: string | null) => (
          <PresentationThumbnailImage
            scope={scope}
            mediaId={mediaId}
            altText={altText}
            onVerification={privatePreview?.onVerification}
            labels={{
              loading: imageCopy["canvas.assets.imageLoading"],
              unavailable: imageCopy["canvas.assets.imageUnavailable"],
            }}
          />
        )
      : undefined;
  if (block.kind === "content")
    return (
      <ContentSlideView
        block={block}
        contentLocale={contentLocale}
        designOverride={design}
        interactionRuntime={interactionRuntime}
        media={block.mediaId && renderImage?.(block.mediaId, block.mediaAlt ?? null)}
        renderSceneImage={renderImage}
        variant="preview"
      />
    );
  return (
    <article className={styles.activity} lang={contentLocale}>
      <p lang={locale}>{copy("Audience activity")}</p>
      <h1>{block.question.prompt}</h1>
      {block.question.mediaId && renderImage ? (
        <div className={styles.activityImage} lang="">
          {renderImage(block.question.mediaId, block.question.mediaAlt ?? null)}
        </div>
      ) : null}
      {"choices" in block.question ? (
        <ul>
          {block.question.choices.map((choice) => (
            <li key={choice.id}>{choice.label}</li>
          ))}
        </ul>
      ) : block.question.type === "rating" ? (
        <p>
          {block.question.minLabel} ({block.question.min}) — {block.question.maxLabel} (
          {block.question.max})
        </p>
      ) : null}
    </article>
  );
}

function renderTemplateSlide({
  draft,
  index,
  contentLocale,
  locale,
  onNavigate,
  reviewStage,
  privatePreview,
}: {
  draft: PresentationDraft;
  index: number;
  contentLocale: SupportedLocale;
  locale: SupportedLocale;
  onNavigate: (index: number) => void;
  reviewStage?: RefObject<HTMLDivElement | null>;
  privatePreview?: PrivatePresentationPreview;
}) {
  const copy = presentationTemplateCopy(locale);
  const branchCopy = branchNavigationCopy(locale);
  const targetCopy = sectionsSpatialCopy(locale);
  const block = draft.blocks[index];
  if (!block) return null;
  const position = copy("Slide {number} of {count}", {
    number: formatNumber(locale, index + 1),
    count: formatNumber(locale, draft.blocks.length),
  });
  const reviewTargets = reviewStage
    ? presentationInteractionTargets(draft, block.id, block.kind === "question")
    : undefined;
  const branches = reviewStage && block.kind === "question" ? block.branches : undefined;

  function targetIndex(targetId: string | null) {
    const id = targetId?.toLowerCase();
    return reviewTargets?.some((target) => target.id.toLowerCase() === id)
      ? draft.blocks.findIndex((candidate) => candidate.id.toLowerCase() === id)
      : -1;
  }

  function goToSlide(target: number) {
    if (target < 0) return;
    // Preserve focus when the activating control is removed with the source slide.
    reviewStage?.current?.focus({ preventScroll: true });
    reviewStage?.current?.scrollIntoView({
      block: "start",
      inline: "nearest",
      behavior: "instant",
    });
    onNavigate(target);
  }

  return (
    <>
      <div className={styles.controls}>
        <button
          type="button"
          className="button-quiet"
          disabled={index === 0}
          onClick={() => onNavigate(index - 1)}
        >
          {copy("Previous slide")}
        </button>
        <p role="status">{position}</p>
        <button
          type="button"
          className="button-quiet"
          disabled={index >= draft.blocks.length - 1}
          onClick={() => onNavigate(index + 1)}
        >
          {copy("Next slide")}
        </button>
      </div>
      <div
        ref={reviewStage}
        className={styles.stage}
        data-template-preview-slide={index + 1}
        lang={reviewStage ? locale : contentLocale}
        role={reviewStage ? "region" : undefined}
        aria-label={reviewStage ? position : undefined}
        tabIndex={reviewStage ? 0 : undefined}
      >
        <PresentationTemplateSlide
          key={privatePreview?.visit}
          block={block}
          contentLocale={contentLocale}
          design={resolvePresentationContentDesign(draft.blocks, block.id)}
          privatePreview={privatePreview}
          interactionRuntime={
            reviewTargets && block.kind === "content"
              ? {
                  mode: "review",
                  navigationTargets: reviewTargets.map(({ id }) => ({
                    blockId: id,
                    available: true,
                    blockedReason: null,
                  })),
                  onNavigate: (_nodeId, id) => goToSlide(targetIndex(id)),
                }
              : undefined
          }
        />
        {branches?.length ? (
          <section className={styles.branches}>
            <h2>{branchCopy("Answer branches")}</h2>
            <ul>
              {branches.map((branch, branchIndex) => {
                const target = targetIndex(branch.targetBlockId);
                const destination = draft.blocks[target];
                const title = destination
                  ? (destination.kind === "question"
                      ? destination.question.prompt
                      : contentSlideTitle(destination)
                    ).trim()
                  : "";
                const label = branch.label.trim();
                const branchName = (
                  <bdi lang={label ? contentLocale : locale}>
                    {label ||
                      branchCopy("Branch {number}", {
                        number: formatNumber(locale, branchIndex + 1),
                      })}
                  </bdi>
                );
                return (
                  <li key={branch.id}>
                    {destination ? (
                      <button
                        type="button"
                        className={`button-quiet ${styles.branchAction}`}
                        onClick={() => goToSlide(target)}
                      >
                        {branchName}
                        <span aria-hidden="true">→</span>
                        <span>
                          {targetCopy(
                            destination.kind === "question"
                              ? "Activity {number}"
                              : "Slide {number}",
                            { number: formatNumber(locale, target + 1) },
                          )}
                          {title ? (
                            <>
                              {" "}
                              · <bdi lang={contentLocale}>{title}</bdi>
                            </>
                          ) : null}
                        </span>
                      </button>
                    ) : (
                      <>
                        {branchName} · {branchCopy("This branch target is unavailable.")}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

export function PresentationTemplateSlides({
  draft,
  contentLocale,
  privatePreview,
}: {
  draft: PresentationDraft;
  contentLocale: SupportedLocale;
  privatePreview?: PrivatePresentationPreview;
}) {
  const { locale } = useLocale();
  const [index, setIndex] = useState(0);
  const reviewStage = useRef<HTMLDivElement>(null);
  const copy = privatePresentationTemplateCopy(locale);
  return (
    <>
      {privatePreview?.failed ? (
        <div className={styles.imageRetry} lang={locale}>
          {privatePreview.canRetry ? (
            <p key="failed" role="alert">
              {copy.previewImageUnavailable}
            </p>
          ) : (
            <p key="retrying" role="status">
              {canvasAssetsMessages(locale)["canvas.assets.imageLoading"]}
            </p>
          )}
          <button
            className="button-quiet"
            type="button"
            disabled={!privatePreview.canRetry}
            onClick={() => {
              reviewStage.current?.focus({ preventScroll: true });
              privatePreview.retry();
            }}
          >
            {copy.retryImages}
          </button>
        </div>
      ) : null}
      {renderTemplateSlide({
        draft,
        index: privatePreview?.slide ?? index,
        contentLocale,
        locale,
        onNavigate: privatePreview?.navigate ?? setIndex,
        reviewStage,
        privatePreview,
      })}
    </>
  );
}

export function PresentationTemplatePreview({
  draft,
  contentLocale = "en-CA",
  onClose,
  guide,
}: {
  draft: PresentationDraft;
  contentLocale?: SupportedLocale;
  onClose: () => void;
  guide?: StarterGuide;
}) {
  const { locale } = useLocale();
  const copy = presentationTemplateCopy(locale);
  const guideCopy = templateGuideCopy(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const block = draft.blocks[index];
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.showModal();
    return () => {
      node?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-label={copy("Presentation template preview")}
      lang={locale}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        handleModalKeyDown(event, onClose);
        if (event.defaultPrevented) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("a,input,textarea,select,summary,[contenteditable='true']")) return;
        const next =
          event.key === "ArrowRight"
            ? Math.min(draft.blocks.length - 1, index + 1)
            : event.key === "ArrowLeft"
              ? Math.max(0, index - 1)
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? draft.blocks.length - 1
                  : null;
        if (next === null) return;
        event.preventDefault();
        setIndex(next);
      }}
    >
      <header className={styles.header}>
        <div>
          <h2 lang={contentLocale}>{draft.title}</h2>
          <p>{copy("Read-only template preview. Example information is illustrative.")}</p>
        </div>
        <button type="button" className="button-quiet" onClick={onClose}>
          {copy("Close preview")}
        </button>
      </header>
      {renderTemplateSlide({ draft, index, contentLocale, locale, onNavigate: setIndex })}
      {guide ? (
        <TemplateGuide guide={guide} contentLocale={contentLocale} uiLocale={locale} />
      ) : null}
      {block?.kind === "content" && block.speakerNotes ? (
        <details className={styles.notes} data-template-notes>
          <summary>{guideCopy("Presenter guide")}</summary>
          <p>{guideCopy("Template notes explain how to adapt and present this example.")}</p>
          <div lang={contentLocale}>{block.speakerNotes}</div>
        </details>
      ) : null}
      <p className={styles.keyboard}>
        {copy(
          "Use Left and Right arrow keys, Home or End to navigate. Escape closes the preview. When a table or chart has focus, these keys scroll its data; use the slide buttons to navigate.",
        )}
      </p>
    </dialog>
  );
}
