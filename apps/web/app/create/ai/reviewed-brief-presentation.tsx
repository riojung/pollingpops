"use client";

import {
  CreateReviewedBriefPresentationSchema,
  CreateSourcePresentationBriefDraftSchema,
  InsertSourcePresentationBriefSlidesSchema,
  applyPrivatePresentationTemplateSceneStyle,
  createReviewedBriefPresentationChartNode,
  createReviewedBriefPresentationScene,
  createSourcePresentationBriefSlideScene,
  parseSourcePresentationDiagram,
  privatePresentationTemplateFillMaxLength,
  PrivatePresentationTemplateFillTextSchema,
  privatePresentationTemplatePollSlot,
  privatePresentationTemplateStructureSlotMatches,
  reviewPrivatePresentationTemplateSections,
  sourcePresentationBriefPollTimerSeconds,
  sourcePresentationBriefRecommendedTheme,
  type PrivatePresentationTemplateImageSlot,
  type PrivatePresentationTemplateStructureSlot,
  type PrivatePresentationTemplateStyle,
  type ReviewedBriefPresentationSlide,
  type RoundBrief,
  type RoundBriefGenerationResponse,
  type SourcePresentationBriefChart,
  type SourcePresentationBriefDiagram,
  type SourcePresentationBriefTheme,
  type SupportedLocale,
} from "@openround/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { NativeSceneDataView } from "../../../components/presentation/native-scene-data-view";
import { NativeSceneFitFeedback } from "../../../components/presentation/native-scene-fit-feedback";
import { NativeSceneView } from "../../../components/presentation/native-scene-view";
import type { PresentationThumbnailMediaScope } from "../../../components/presentation/presentation-thumbnail-media";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { aiCreationDirectionCopy } from "../../../lib/i18n/ai-creation-direction-copy";
import { formatNumber } from "../../../lib/i18n/format";
import { reviewedPresentationCopy } from "../../../lib/i18n/reviewed-presentation-copy";
import { reviewedPresentationDesignCopy } from "../../../lib/i18n/reviewed-presentation-design-copy";
import { reviewedPresentationImageCopy } from "../../../lib/i18n/reviewed-presentation-image-copy";
import { reviewedPresentationInsertionCopy } from "../../../lib/i18n/reviewed-presentation-insertion-copy";
import {
  reviewedPresentationPlaceholderCopy,
  reviewedPresentationStyleCopy,
} from "../../../lib/i18n/reviewed-presentation-style-copy";
import { reviewedBriefGenerationCopy } from "../../../lib/i18n/reviewed-brief-generation-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { sourcePresentationCopy } from "../../../lib/i18n/source-presentation-copy";
import { starterPreviewCopy } from "../../../lib/i18n/starter-preview-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { clientUuid } from "../../../lib/uuid";
import styles from "./reviewed-brief-presentation.module.css";
import {
  ReviewedPresentationInsertionPicker,
  type ReviewedPresentationInsertionTarget,
} from "./reviewed-presentation-insertion-picker";
import {
  ReviewedPresentationStylePicker,
  useReviewedPresentationTemplateStyle,
} from "./reviewed-presentation-style-picker";
import {
  renderReviewedPresentationImage,
  ReviewedPresentationTemplateImage,
  useReviewedPresentationTemplateImages,
} from "./reviewed-presentation-template-images";

export function reviewedBriefSlides(brief: RoundBrief): ReviewedBriefPresentationSlide[] {
  const copy = reviewedPresentationCopy(brief.language);
  const briefCopy = roundBriefCopy(brief.language);
  return [
    {
      title: brief.title,
      body: brief.objective,
      speakerNotes: [
        `${briefCopy.audience}: ${brief.audience}`,
        `${briefCopy.duration}: ${formatNumber(brief.language, brief.durationMinutes)}`,
        `${briefCopy.style}: ${brief.style}`,
        "",
        briefCopy.assumptions,
        ...brief.assumptions.map((assumption) => `• ${assumption}`),
      ].join("\n"),
    },
    {
      title: copy.discussionTitle,
      body: copy.discussionBody,
      speakerNotes: copy.discussionCue,
    },
    {
      title: copy.nextStepsTitle,
      body: copy.nextStepsBody,
      speakerNotes: copy.nextStepsCue,
    },
  ];
}

function SlidePreview({
  slide,
  chart,
  diagram,
  diagramStepCount,
  locale,
  language,
  index,
  slideCount,
  theme,
  templateStyle,
  templateSlot,
  imageSlot,
  imageScope,
  placeholderText,
}: {
  slide: ReviewedBriefPresentationSlide;
  chart?: SourcePresentationBriefChart;
  diagram?: SourcePresentationBriefDiagram;
  diagramStepCount?: number;
  locale: SupportedLocale;
  language: SupportedLocale;
  index: number;
  slideCount: number;
  theme?: SourcePresentationBriefTheme;
  templateStyle?: PrivatePresentationTemplateStyle;
  templateSlot?: PrivatePresentationTemplateStructureSlot | null;
  imageSlot?: PrivatePresentationTemplateImageSlot;
  imageScope?: PresentationThumbnailMediaScope;
  placeholderText?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  const { scene, layout } = useMemo(() => {
    if (!theme)
      return { scene: createReviewedBriefPresentationScene(slide, "title", "body", language) };
    let nextNode = 0;
    const visual = chart ? { chart } : diagram ? { diagram } : undefined;
    const recommended = createSourcePresentationBriefSlideScene(
      slide,
      {
        index,
        slideCount,
        theme,
        language,
        visual,
        structureSlot: templateSlot ?? undefined,
        imageSlot,
        placeholderText,
      },
      () => `node-${nextNode++}`,
    );
    return {
      layout: recommended.layout,
      scene: applyPrivatePresentationTemplateSceneStyle(recommended.scene, templateStyle),
    };
  }, [
    chart,
    diagram,
    imageSlot,
    index,
    language,
    placeholderText,
    slide,
    slideCount,
    templateSlot,
    templateStyle,
    theme,
  ]);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => {
      if (node.clientWidth > 0) setScale(node.clientWidth / 1280);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  const templateCopy = reviewedPresentationStyleCopy(locale);
  const visualKind = chart ? "chart" : diagram ? "diagram" : undefined;
  const usesTemplateLayout =
    imageSlot ||
    privatePresentationTemplateStructureSlotMatches(templateSlot, visualKind, diagramStepCount);
  const visualFallback =
    diagram && templateSlot?.diagram
      ? templateCopy.diagramStepCountFallback
      : templateCopy.visualFallback;
  const slotFallback = templateSlot?.diagram
    ? templateCopy.diagramRequiredFallback
    : templateSlot?.chart
      ? templateCopy.chartRequiredFallback
      : templateCopy.slotFallback;
  return (
    <div ref={root}>
      <div ref={viewport} className={styles.viewport} aria-hidden="true" inert>
        <div className={styles.plane} style={{ transform: `scale(${scale})` }}>
          <NativeSceneView
            scene={scene}
            fixedLayout
            motionStatic
            locale={locale}
            contentLocale={language}
            renderImage={
              imageScope &&
              ((id, alt) => renderReviewedPresentationImage(imageScope, locale, id, alt))
            }
          />
        </div>
      </div>
      <NativeSceneFitFeedback root={root} scene={scene} locale={locale} />
      {layout ? (
        <p className={styles.layoutNote}>
          {usesTemplateLayout
            ? templateCopy.appliedLayout
            : reviewedPresentationDesignCopy(locale).layouts[layout]}
        </p>
      ) : null}
      {templateSlot !== undefined && !usesTemplateLayout ? (
        <p className={styles.layoutNote}>{visualKind ? visualFallback : slotFallback}</p>
      ) : null}
    </div>
  );
}

type DraftError =
  | "draftUnconfirmed"
  | "draftInvalid"
  | "unavailable"
  | "stale"
  | "paused"
  | "destinationChanged"
  | "destinationUnavailable"
  | "insertionLimit";

type SaveAttempt = { body: string; presentationId?: string };

export type SourcePresentationSlideReview = {
  jobId: string;
  proposalRevision: string;
  basis?: "reviewed-brief";
  slides: NonNullable<RoundBriefGenerationResponse["presentationProposal"]>["slides"];
};

function SectionPreview({
  groups,
  source,
  selection,
  pollSelection,
  language,
  locale,
}: {
  groups: ReturnType<typeof reviewPrivatePresentationTemplateSections>;
  source: SourcePresentationSlideReview;
  selection: number[];
  pollSelection: number[];
  language: SupportedLocale;
  locale: SupportedLocale;
}) {
  const copy = reviewedPresentationStyleCopy(locale);
  const pollLabel = sourcePresentationCopy(locale).participantPoll;
  const grouped = new Set(groups.flatMap((group) => group.slideIndices));
  const ungrouped = source.slides.flatMap((_, index) =>
    selection.includes(index) && !grouped.has(index) ? [index] : [],
  );

  function listSlides(indices: number[]) {
    return (
      <ul>
        {indices.map((index) => {
          const slide = source.slides[index];
          if (!slide) return null;
          const interaction = pollSelection.includes(index) ? slide.interaction : undefined;
          return (
            <li key={index}>
              <bdi lang={language}>{slide.title}</bdi>
              {interaction ? (
                <p>
                  {pollLabel} · <bdi lang={language}>{interaction.prompt}</bdi>
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section
      aria-labelledby="reviewed-presentation-sections-preview"
      className={styles.sectionPreview}
    >
      <h3 id="reviewed-presentation-sections-preview">{copy.sectionsPreview}</h3>
      {groups.map(({ title, slideIndices }) => (
        <div key={slideIndices[0]}>
          <strong lang={language} dir="auto">
            {title}
          </strong>
          {listSlides(slideIndices)}
        </div>
      ))}
      {ungrouped.length ? (
        <div>
          <strong>{copy.sectionsOutside}</strong>
          {listSlides(ungrouped)}
        </div>
      ) : null}
    </section>
  );
}

export function ReviewedBriefPresentation({
  actorId,
  workspaceId,
  brief,
  locale,
  available,
  source,
  onBack,
  onIdentityChanged,
  onReviewFollowUpSurvey,
}: {
  actorId: string;
  workspaceId: string;
  brief: RoundBrief;
  locale: SupportedLocale;
  available: boolean;
  source?: SourcePresentationSlideReview;
  onBack: () => void;
  onIdentityChanged: () => void;
  onReviewFollowUpSurvey?: (savedPresentationId: string) => void;
}) {
  const router = useRouter();
  const copy = reviewedPresentationCopy(locale);
  const designCopy = reviewedPresentationDesignCopy(locale);
  const imageCopy = reviewedPresentationImageCopy(locale);
  const templateCopy = reviewedPresentationStyleCopy(locale);
  const placeholderCopy = reviewedPresentationPlaceholderCopy(locale);
  const insertionCopy = reviewedPresentationInsertionCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const sourceCopy = sourcePresentationCopy(locale);
  const slides = useMemo(() => source?.slides ?? reviewedBriefSlides(brief), [brief, source]);
  const diagramStepsBySlide = useMemo(
    () =>
      source?.slides.map(({ diagram }) => diagram && parseSourcePresentationDiagram(diagram.quote)),
    [source],
  );
  const [selection, setSelection] = useState<number[]>([]);
  const [pollSelection, setPollSelection] = useState<number[]>([]);
  const [chartSelection, setChartSelection] = useState<number | null>(null);
  const [diagramSelection, setDiagramSelection] = useState<number | null>(null);
  const [placeholderEdits, setPlaceholderEdits] = useState<{
    key: string;
    values: Record<number, string>;
  } | null>(null);
  const [attempt, setAttempt] = useState<SaveAttempt | null>(null);
  const [insertionOpen, setInsertionOpen] = useState(false);
  const [refreshDestination, setRefreshDestination] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<DraftError | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const insertionButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const templateSelect = useRef<HTMLSelectElement>(null);
  const focusTemplateSelect = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const availability = useRef(available);
  availability.current = available;
  const locked = Boolean(attempt || savedId);
  const canSave = available && selection.length > 0 && error !== "stale";
  const styleReview = useReviewedPresentationTemplateStyle({
    actorId,
    workspaceId,
    slideCount: slides.length,
    enabled: available && Boolean(source),
    onIdentityChanged,
  });
  const imageReview = useReviewedPresentationTemplateImages({
    actorId,
    workspaceId,
    choice: styleReview.choice,
    enabled: available && Boolean(source),
    onIdentityChanged,
  });
  const templateStyle =
    !insertionOpen && styleReview.usesStyle ? (styleReview.style ?? undefined) : undefined;
  const templateStructure =
    !insertionOpen && styleReview.usesLayout ? styleReview.structure : undefined;
  const templateFillKey =
    templateStructure &&
    `${workspaceId}:${actorId}:${source?.jobId}:${source?.proposalRevision}:${templateStructure.ref.id}:${templateStructure.ref.digest}`;
  const placeholderValues =
    placeholderEdits?.key === templateFillKey ? placeholderEdits?.values : undefined;
  const fillableSlides = slides.map((_, index) => {
    const placeholder = templateStructure?.slots[index]?.placeholder;
    if (
      !placeholder ||
      !selection.includes(index) ||
      chartSelection === index ||
      diagramSelection === index
    )
      return undefined;
    const value = placeholderValues?.[index] ?? "";
    const parsed = value.trim()
      ? PrivatePresentationTemplateFillTextSchema.safeParse(value)
      : undefined;
    return { placeholder, value, text: parsed?.data, invalid: parsed?.success === false };
  });
  const hasInvalidFill = fillableSlides.some((fill) => fill?.invalid);
  const templateSections =
    !insertionOpen && styleReview.usesSections ? styleReview.sections : undefined;
  const templatePolls = !insertionOpen && styleReview.usesPolls ? styleReview.polls : undefined;
  const templateImages = insertionOpen ? undefined : imageReview.images;
  const hasTemplateImages = Boolean(
    templateImages?.slots.some((slot, index) => slot && slides[index]),
  );
  const imageIndices = templateImages
    ? slides.flatMap((_, index) =>
        selection.includes(index) &&
        imageReview.approvals.includes(index) &&
        index !== chartSelection &&
        index !== diagramSelection
          ? [index]
          : [],
      )
    : [];
  const imagesPending = imageIndices.some((index) => {
    const image = templateImages?.slots[index]?.image;
    return image && imageReview.verification[image.mediaId] !== "loaded";
  });
  const needsImageApproval =
    imageReview.requiresApproval || (styleReview.mode === "images" && imageIndices.length === 0);
  const imageStatus =
    imageReview.error === "load"
      ? imageCopy.loadError
      : !needsImageApproval
        ? null
        : imageReview.pending
          ? starterPreviewCopy(locale).loading
          : imageReview.requiresApproval && !hasTemplateImages
            ? imageCopy.approvalExpired
            : imageCopy.approveOrRemove;
  const canRetryImageReview =
    imageReview.error ||
    (imageReview.requiresApproval && !imageReview.pending && !hasTemplateImages);
  const templatePollSlots =
    templatePolls &&
    source?.slides.map(
      ({ interaction }, index) =>
        interaction &&
        privatePresentationTemplatePollSlot(templatePolls, index, interaction.choices.length),
    );
  const sectionGroups = templateSections
    ? reviewPrivatePresentationTemplateSections(templateSections, slides, selection)
    : [];
  const noApplicableSections = Boolean(
    templateSections && selection.length && !sectionGroups.length,
  );
  const noApplicableLayout = Boolean(
    templateStructure &&
    !selection.some((index) => {
      const diagramStepCount =
        index === diagramSelection ? diagramStepsBySlide?.[index]?.length : undefined;
      return privatePresentationTemplateStructureSlotMatches(
        templateStructure.slots[index],
        index === chartSelection ? "chart" : diagramStepCount ? "diagram" : undefined,
        diagramStepCount,
      );
    }),
  );
  const noApplicablePolls = Boolean(
    templatePollSlots &&
    !selection.some((index) => pollSelection.includes(index) && templatePollSlots[index]),
  );
  const theme = source && sourcePresentationBriefRecommendedTheme(source.slides);
  const canCreate =
    canSave &&
    Boolean(
      attempt ||
      !source ||
      !styleReview.choice ||
      ((styleReview.style || styleReview.mode === "images") &&
        !needsImageApproval &&
        !imagesPending &&
        (!styleReview.usesLayout ||
          (templateStructure && !noApplicableLayout && !hasInvalidFill)) &&
        (!styleReview.usesSections || sectionGroups.length) &&
        (!styleReview.usesPolls || (templatePolls && !noApplicablePolls))),
    );
  const errors: Record<DraftError, string> = {
    draftInvalid: briefCopy.draftInvalid,
    draftUnconfirmed: insertionOpen ? insertionCopy.unconfirmed : briefCopy.draftUnconfirmed,
    unavailable: copy.unavailable,
    stale: sourceCopy.stale,
    paused: sourceCopy.resultPaused,
    destinationChanged: insertionCopy.changed,
    destinationUnavailable: insertionCopy.unavailable,
    insertionLimit: insertionCopy.limit,
  };
  const errorText = !available ? copy.unavailable : error && errors[error];
  const createDescription = [
    noApplicableLayout && "reviewed-presentation-template-layout-required",
    noApplicableSections && "reviewed-presentation-template-sections-required",
    noApplicablePolls && "reviewed-presentation-template-polls-required",
    needsImageApproval && "reviewed-presentation-template-image-status",
  ]
    .filter(Boolean)
    .join(" ");

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (!focusTemplateSelect.current) return;
    focusTemplateSelect.current = false;
    templateSelect.current?.focus();
  }, [
    styleReview.style,
    styleReview.sectionsUnavailable,
    styleReview.pollsUnavailable,
    imageReview.error,
  ]);
  useEffect(() => {
    function stopRequest() {
      requestRef.current?.abort();
      requestRef.current = null;
    }
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    events.forEach((event) => window.addEventListener(event, stopRequest));
    return () => {
      stopRequest();
      events.forEach((event) => window.removeEventListener(event, stopRequest));
    };
  }, []);
  useEffect(() => {
    if (!available && requestRef.current) {
      requestRef.current.abort();
      requestRef.current = null;
      setSaving(false);
      setError("unavailable");
    }
  }, [available]);

  async function saveDraft(destination?: ReviewedPresentationInsertionTarget) {
    if (!availability.current || !canSave || requestRef.current || savedId) return;
    if (!insertionOpen && !canCreate) return;
    if (insertionOpen && !destination && !attempt?.presentationId) return;
    let pending = attempt;
    if (!pending) {
      const requestId = clientUuid();
      const review = { creationContext: { actorId, workspaceId }, reviewed: true };
      const slideIndices = slides.flatMap((_, index) => (selection.includes(index) ? [index] : []));
      const interactionIndices = slideIndices.filter(
        (index) => source?.slides[index]?.interaction && pollSelection.includes(index),
      );
      const templateFills = fillableSlides.flatMap((fill, slideIndex) =>
        fill?.text ? [{ slideIndex, text: fill.text }] : [],
      );
      const sourceSelection = source && {
        ...review,
        jobId: source.jobId,
        proposalRevision: source.proposalRevision,
        slideIndices,
        ...(interactionIndices.length ? { interactionIndices } : {}),
        ...(chartSelection !== null &&
        slideIndices.includes(chartSelection) &&
        source.slides[chartSelection]?.chart
          ? { chartSlideIndex: chartSelection }
          : {}),
        ...(diagramSelection !== null &&
        slideIndices.includes(diagramSelection) &&
        diagramStepsBySlide?.[diagramSelection]
          ? { diagramSlideIndex: diagramSelection }
          : {}),
      };
      if (destination && !sourceSelection) return;
      const input = destination
        ? InsertSourcePresentationBriefSlidesSchema.safeParse({
            ...sourceSelection,
            mutationId: requestId,
            expectedRevision: destination.expectedRevision,
            afterBlockId: destination.afterBlockId,
          })
        : sourceSelection
          ? CreateSourcePresentationBriefDraftSchema.safeParse({
              ...sourceSelection,
              creationRequestId: requestId,
              ...(templateStyle ? { templateStyle: templateStyle.ref } : {}),
              ...(templateStructure ? { templateStructure: templateStructure.ref } : {}),
              ...(templateSections ? { templateSections: templateSections.ref } : {}),
              ...(templatePolls ? { templatePolls: templatePolls.ref } : {}),
              ...(templateImages && imageIndices.length
                ? { templateImages: { ...templateImages.ref, slideIndices: imageIndices } }
                : {}),
              ...(templateFills.length ? { templateFills } : {}),
            })
          : CreateReviewedBriefPresentationSchema.safeParse({
              title: brief.title,
              description: brief.objective,
              language: brief.language,
              ...review,
              creationRequestId: requestId,
              slides: slides.filter((_, index) => selection.includes(index)),
            });
      if (!input.success) {
        setError("draftInvalid");
        return;
      }
      pending = { body: JSON.stringify(input.data), presentationId: destination?.id };
    }
    const request = new AbortController();
    requestRef.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    setAttempt(pending);
    setSaving(true);
    setError(null);
    try {
      const response = await apiFetch<{ presentation?: { id: unknown } }>(
        pending.presentationId
          ? `/v1/presentations/${pending.presentationId}/blocks/source-brief-proposals`
          : source
            ? "/v1/presentations/source-brief-drafts"
            : "/v1/presentations/reviewed-brief-drafts",
        { method: "POST", cache: "no-store", body: pending.body, signal: request.signal },
      );
      if (requestRef.current !== request || !availability.current) return;
      const id = CreateReviewedBriefPresentationSchema.shape.creationRequestId.safeParse(
        response?.presentation?.id,
      );
      if (
        !id.success ||
        request.signal.aborted ||
        (pending.presentationId && id.data !== pending.presentationId)
      ) {
        setError("draftUnconfirmed");
        return;
      }
      setSavedId(id.data);
      if (!onReviewFollowUpSurvey || pending.presentationId)
        router.replace(`/presentation/${id.data}`);
    } catch (caught) {
      if (requestRef.current !== request || !availability.current) return;
      if (caught instanceof ApiClientError) {
        if (caught.status === 401 || caught.code === "PRESENTATION_BRIEF_IDENTITY_CHANGED") {
          onIdentityChanged();
          return;
        }
        if (!pending.presentationId && caught.code === "PRESENTATION_TEMPLATE_IMAGES_UNAVAILABLE") {
          focusTemplateSelect.current = true;
          setAttempt(null);
          imageReview.reject();
          return;
        }
        const rejectedTemplatePart =
          caught.code === "PRESENTATION_TEMPLATE_POLLS_UNAVAILABLE"
            ? "polls"
            : caught.code === "PRESENTATION_TEMPLATE_SECTIONS_UNAVAILABLE"
              ? "sections"
              : caught.code === "PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE"
                ? "layout"
                : caught.code === "PRESENTATION_TEMPLATE_STYLE_UNAVAILABLE"
                  ? "style"
                  : null;
        if (!pending.presentationId && rejectedTemplatePart) {
          focusTemplateSelect.current = true;
          setAttempt(null);
          styleReview.reject(rejectedTemplatePart);
          return;
        }
        if (pending.presentationId) {
          if (caught.code === "PRESENTATION_BRIEF_TARGET_INCOMPATIBLE") {
            setAttempt(null);
            setRefreshDestination((revision) => revision + 1);
            return;
          }
          const destinationError =
            caught.code === "STALE_DRAFT" || caught.code === "PRESENTATION_BRIEF_ANCHOR_UNAVAILABLE"
              ? "destinationChanged"
              : caught.code === "PRESENTATION_BRIEF_TARGET_UNAVAILABLE"
                ? "destinationUnavailable"
                : caught.code === "PRESENTATION_BRIEF_INSERTION_LIMIT"
                  ? "insertionLimit"
                  : null;
          if (destinationError) {
            setAttempt(null);
            setError(destinationError);
            if (destinationError !== "insertionLimit") {
              setRefreshDestination((revision) => revision + 1);
            }
            return;
          }
        }
        if (
          caught.code === "VALIDATION_ERROR" ||
          caught.code === "CREATION_TARGET_DELETED" ||
          caught.code === "CONFLICT" ||
          (source && caught.code === "PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE")
        ) {
          setAttempt(null);
          const nextError =
            caught.code === "VALIDATION_ERROR" ? "draftInvalid" : source ? "stale" : "unavailable";
          setError(nextError);
          if (pending.presentationId && nextError === "stale") {
            setInsertionOpen(false);
            requestAnimationFrame(() => backButton.current?.focus());
          }
          return;
        }
        if (
          caught.status === 403 ||
          caught.status === 404 ||
          (source && caught.code === "ROUND_BRIEF_RESULT_PAUSED")
        ) {
          // An access denial on a retry can mask a successful first write.
          if (!attempt) setAttempt(null);
          setError(caught.code === "ROUND_BRIEF_RESULT_PAUSED" ? "paused" : "unavailable");
          return;
        }
      }
      setError("draftUnconfirmed");
    } finally {
      window.clearTimeout(timeout);
      if (requestRef.current === request) {
        requestRef.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <section
      aria-labelledby="reviewed-presentation-heading"
      className={styles.review}
      lang={locale}
    >
      <header>
        <h2 id="reviewed-presentation-heading" ref={heading} tabIndex={-1}>
          {copy.review}
        </h2>
        <p id="reviewed-presentation-guide">{copy.guide}</p>
        {!source ? <p>{aiCreationDirectionCopy(locale).previewOnly}</p> : null}
        {source ? (
          <p>
            {source.basis === "reviewed-brief"
              ? reviewedBriefGenerationCopy(locale).review
              : sourceCopy.checkClaims}
          </p>
        ) : null}
      </header>
      <dl className={styles.metadata}>
        <div>
          <dt>{briefCopy.title}</dt>
          <dd lang={brief.language}>{brief.title}</dd>
        </div>
        <div>
          <dt>{copy.description}</dt>
          <dd lang={brief.language}>{brief.objective}</dd>
        </div>
      </dl>
      {theme && !templateStyle?.sceneDesign ? (
        <p className={styles.themeNote}>
          <strong>{designCopy.suggestedTheme}</strong> · {designCopy.themes[theme]}
        </p>
      ) : null}
      {source && available && !insertionOpen ? (
        <>
          <ReviewedPresentationStylePicker
            review={styleReview}
            locale={locale}
            disabled={locked || error === "stale"}
            inputRef={templateSelect}
            hasImages={hasTemplateImages}
          />
          {imageStatus && !locked ? (
            <div className={styles.templateStyle}>
              <p
                role={imageReview.error === "approval" ? "alert" : "status"}
                className="muted"
                id="reviewed-presentation-template-image-status"
              >
                {imageStatus}
              </p>
              <div className="button-row">
                {canRetryImageReview ? (
                  <button
                    className="button-quiet"
                    disabled={error === "stale"}
                    onClick={() => {
                      imageReview.retry();
                      templateSelect.current?.focus();
                    }}
                    type="button"
                  >
                    {imageReview.requiresApproval
                      ? imageCopy.reviewAgain
                      : starterPreviewCopy(locale).retry}
                  </button>
                ) : null}
                {needsImageApproval ? (
                  <button
                    className="button-quiet"
                    disabled={error === "stale"}
                    onClick={() => {
                      imageReview.remove();
                      styleReview.leaveImagesOnly();
                      templateSelect.current?.focus();
                    }}
                    type="button"
                  >
                    {imageCopy.remove}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {sectionGroups.length ? (
            <SectionPreview
              groups={sectionGroups}
              source={source}
              selection={selection}
              pollSelection={pollSelection}
              language={brief.language}
              locale={locale}
            />
          ) : null}
          {!locked && (styleReview.sectionsUnavailable || noApplicableSections) ? (
            <div className={styles.templateStyle}>
              {noApplicableSections ? (
                <p
                  className="muted"
                  role="status"
                  id="reviewed-presentation-template-sections-required"
                >
                  {templateCopy.noApplicableSections}
                </p>
              ) : null}
              <div className="button-row">
                <button
                  className="button-quiet"
                  disabled={error === "stale"}
                  onClick={() => {
                    styleReview.removeSections();
                    templateSelect.current?.focus();
                  }}
                  type="button"
                >
                  {templateCopy.removeSections}
                </button>
              </div>
            </div>
          ) : null}
          {!locked && (styleReview.pollsUnavailable || noApplicablePolls) ? (
            <div className={styles.templateStyle}>
              {noApplicablePolls ? (
                <p
                  className="muted"
                  role="status"
                  id="reviewed-presentation-template-polls-required"
                >
                  {templateCopy.noApplicablePolls}
                </p>
              ) : null}
              <div className="button-row">
                <button
                  className="button-quiet"
                  disabled={error === "stale"}
                  onClick={() => {
                    styleReview.removePolls();
                    templateSelect.current?.focus();
                  }}
                  type="button"
                >
                  {templateCopy.removePolls}
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      <fieldset
        aria-labelledby="reviewed-presentation-heading"
        aria-describedby="reviewed-presentation-guide"
        className={styles.slides}
        disabled={locked || !available}
      >
        {slides.map((slide, index) => {
          const number = formatNumber(locale, index + 1);
          const label = copy.includeSlide.replace("{number}", number);
          const [before, after] = label.split("{title}");
          const { chart, citations, diagram, interaction } = source?.slides[index] ?? {};
          const slideSelected = selection.includes(index);
          const chartSelected = chartSelection === index;
          const diagramSelected = diagramSelection === index;
          const diagramSteps = diagramStepsBySlide?.[index];
          const chartGuideId = `reviewed-presentation-chart-${index}-guide`;
          const diagramGuideId = `reviewed-presentation-diagram-${index}-guide`;
          const diagramTitleId = `reviewed-presentation-diagram-${index}-title`;
          const pollGuideId = `reviewed-presentation-poll-${index}-guide`;
          const pollTimerId = `reviewed-presentation-poll-${index}-timer`;
          const pollSlot = templatePollSlots?.[index];
          const imageSlot = templateImages?.slots[index];
          const imageApproved = imageIndices.includes(index);
          const fill = fillableSlides[index];
          const hasPlaceholderText = Boolean(fill?.value.trim());
          const canSelectSourceVisual = slideSelected && !imageApproved && !hasPlaceholderText;
          const fieldId = `reviewed-presentation-placeholder-${index}`;
          return (
            <div className={styles.slide} key={index}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={slideSelected}
                  onChange={(event) => {
                    const include = event.target.checked;
                    setSelection((current) =>
                      include ? [...current, index] : current.filter((item) => item !== index),
                    );
                    if (!include) {
                      setPollSelection((current) => current.filter((item) => item !== index));
                      imageReview.approve(index, false);
                      if (chartSelected) setChartSelection(null);
                      if (diagramSelected) setDiagramSelection(null);
                    }
                  }}
                />
                <span>
                  {before}
                  <span lang={brief.language}>{slide.title}</span>
                  {after}
                </span>
              </label>
              {fill && templateFillKey ? (
                <div className={styles.placeholder}>
                  <label className="field" htmlFor={fieldId}>
                    <span className="muted">{placeholderCopy.label}</span>
                    <bdi lang="">{fill.placeholder.label}</bdi>
                    <input
                      aria-describedby={`${fieldId}-guide`}
                      aria-invalid={fill.invalid || undefined}
                      className="input"
                      dir="auto"
                      disabled={error === "stale"}
                      id={fieldId}
                      lang={brief.language}
                      maxLength={privatePresentationTemplateFillMaxLength}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setPlaceholderEdits((current) => ({
                          key: templateFillKey,
                          values: {
                            ...(current?.key === templateFillKey ? current.values : {}),
                            [index]: value,
                          },
                        }));
                      }}
                      type="text"
                      value={fill.value}
                    />
                  </label>
                  <p className="muted" id={`${fieldId}-guide`}>
                    {fill.invalid ? placeholderCopy.invalid : placeholderCopy.guide}
                  </p>
                </div>
              ) : null}
              <SlidePreview
                slide={slide}
                chart={chartSelected ? chart : undefined}
                diagram={diagramSelected && diagramSteps ? diagram : undefined}
                diagramStepCount={diagramSelected ? diagramSteps?.length : undefined}
                locale={locale}
                language={brief.language}
                index={index}
                slideCount={slides.length}
                theme={theme}
                templateStyle={templateStyle}
                placeholderText={fill?.text}
                templateSlot={
                  templateStructure ? (templateStructure.slots[index] ?? null) : undefined
                }
                imageSlot={imageApproved && imageSlot ? imageSlot : undefined}
                imageScope={imageApproved ? imageReview.scope : undefined}
              />
              <p className={styles.text} lang={brief.language}>
                {slide.body}
              </p>
              {imageSlot && imageReview.scope ? (
                <ReviewedPresentationTemplateImage
                  index={index}
                  locale={locale}
                  scope={imageReview.scope}
                  image={imageSlot.image}
                  approved={imageApproved}
                  slideSelected={slideSelected}
                  visualSelected={chartSelected || diagramSelected}
                  sourceVisual={Boolean(chart || (diagram && diagramSteps))}
                  verification={imageReview.verification[imageSlot.image.mediaId]}
                  onVerification={imageReview.onVerification}
                  onApprove={(include) => {
                    if (!include || (slideSelected && !chartSelected && !diagramSelected))
                      imageReview.approve(index, include);
                  }}
                />
              ) : null}
              {chart ? (
                <div className={styles.chart}>
                  <h3>{sourceCopy.sourceChart}</h3>
                  <NativeSceneDataView
                    node={createReviewedBriefPresentationChartNode(chart, "chart")}
                    locale={locale}
                  />
                  <div className={styles.visualSource}>
                    <strong lang="en-CA">{chart.locator}</strong>
                    <blockquote className={styles.text} dir="auto" lang="">
                      {chart.quote}
                    </blockquote>
                  </div>
                  <p id={chartGuideId} className="muted">
                    {sourceCopy.chartGuide}
                    {hasPlaceholderText ? ` ${placeholderCopy.visualConflict}` : null}
                  </p>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      aria-describedby={chartGuideId}
                      checked={chartSelected}
                      disabled={!canSelectSourceVisual}
                      onChange={(event) => {
                        if (event.target.checked && !canSelectSourceVisual) return;
                        if (event.target.checked) imageReview.approve(index, false);
                        setChartSelection(event.target.checked ? index : null);
                      }}
                    />
                    <span>{sourceCopy.includeChart.replace("{number}", number)}</span>
                  </label>
                </div>
              ) : null}
              {diagram && diagramSteps ? (
                <div className={styles.diagram}>
                  <h3 id={diagramTitleId}>{sourceCopy.sourceDiagram}</h3>
                  <ol aria-labelledby={diagramTitleId} className={styles.text} lang="">
                    {diagramSteps.map((step, stepIndex) => (
                      <li key={stepIndex} dir="auto">
                        {step}
                      </li>
                    ))}
                  </ol>
                  <div className={styles.visualSource}>
                    <strong lang="en-CA">{diagram.locator}</strong>
                    <blockquote className={styles.text} dir="auto" lang="">
                      {diagram.quote}
                    </blockquote>
                  </div>
                  <p id={diagramGuideId} className="muted">
                    {sourceCopy.diagramGuide}
                    {hasPlaceholderText ? ` ${placeholderCopy.visualConflict}` : null}
                  </p>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      aria-describedby={diagramGuideId}
                      checked={diagramSelected}
                      disabled={!canSelectSourceVisual}
                      onChange={(event) => {
                        if (event.target.checked && !canSelectSourceVisual) return;
                        if (event.target.checked) imageReview.approve(index, false);
                        setDiagramSelection(event.target.checked ? index : null);
                      }}
                    />
                    <span>{sourceCopy.includeDiagram.replace("{number}", number)}</span>
                  </label>
                </div>
              ) : null}
              {interaction ? (
                <div className={styles.poll}>
                  <h3>{sourceCopy.participantPoll}</h3>
                  <p lang={brief.language} dir="auto">
                    {interaction.prompt}
                  </p>
                  <ul lang={brief.language}>
                    {interaction.choices.map((choice) => (
                      <li key={choice} dir="auto">
                        {choice}
                      </li>
                    ))}
                  </ul>
                  <p id={pollGuideId} className="muted">
                    {sourceCopy.pollGuide}
                  </p>
                  {templatePolls ? (
                    <p id={pollTimerId} className="muted">
                      {(pollSlot
                        ? templateCopy.appliedPollTimer
                        : templateCopy.defaultPollTimer
                      ).replace(
                        "{seconds}",
                        formatNumber(
                          locale,
                          pollSlot?.timeLimitSeconds ?? sourcePresentationBriefPollTimerSeconds,
                        ),
                      )}
                    </p>
                  ) : null}
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      aria-describedby={
                        templatePolls ? `${pollGuideId} ${pollTimerId}` : pollGuideId
                      }
                      checked={pollSelection.includes(index)}
                      disabled={!slideSelected}
                      onChange={(event) => {
                        const include = event.target.checked;
                        setPollSelection((current) =>
                          include ? [...current, index] : current.filter((item) => item !== index),
                        );
                      }}
                    />
                    <span>{sourceCopy.includePoll.replace("{number}", number)}</span>
                  </label>
                </div>
              ) : null}
              {citations?.length ? (
                <div className={styles.citations}>
                  <h3>{sourceCopy.citations}</h3>
                  <ul>
                    {citations.map(({ sourceId, locator, quote }, citationIndex) => (
                      <li key={`${sourceId}:${citationIndex}`}>
                        <strong lang="en-CA">{locator}</strong>
                        <blockquote className={styles.text} dir="auto" lang="">
                          {quote}
                        </blockquote>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <details className={styles.notes}>
                <summary>{copy.facilitatorCues}</summary>
                <p className="muted">{copy.privateCues}</p>
                <p className={styles.text} lang={brief.language}>
                  {slide.speakerNotes}
                </p>
              </details>
            </div>
          );
        })}
      </fieldset>
      <footer className={styles.footer}>
        <p role="status" className="muted">
          {copy.selectedSlides
            .replace("{count}", formatNumber(locale, selection.length))
            .replace("{total}", formatNumber(locale, slides.length))}
        </p>
        {errorText ? (
          <p role="alert" className="error">
            {errorText}
          </p>
        ) : null}
        {noApplicableLayout && !locked ? (
          <p role="status" className="muted" id="reviewed-presentation-template-layout-required">
            {templateCopy.noApplicableLayout}
          </p>
        ) : null}
        {insertionOpen && !savedId ? (
          <ReviewedPresentationInsertionPicker
            available={available}
            canSave={canSave}
            locale={locale}
            locked={locked}
            onCancel={() => {
              setInsertionOpen(false);
              if (error !== "stale") setError(null);
              requestAnimationFrame(() => insertionButton.current?.focus());
            }}
            onConfirm={(destination) => void saveDraft(destination)}
            onIdentityChanged={onIdentityChanged}
            refresh={refreshDestination}
            retry={Boolean(attempt?.presentationId)}
            saving={saving}
            workspaceId={workspaceId}
          />
        ) : (
          <div className="button-row">
            {savedId ? (
              <Link className="button" href={`/presentation/${savedId}`}>
                {copy.openDraft}
              </Link>
            ) : (
              <button
                className="button"
                type="button"
                disabled={saving || !canCreate}
                aria-describedby={locked ? undefined : createDescription || undefined}
                onClick={() => void saveDraft()}
              >
                {saving
                  ? briefCopy.creatingDraft
                  : attempt
                    ? briefCopy.retryDraft
                    : copy.createDraft}
              </button>
            )}
            {savedId && onReviewFollowUpSurvey ? (
              <button
                className="button-quiet"
                type="button"
                onClick={() => onReviewFollowUpSurvey(savedId)}
              >
                {aiCreationDirectionCopy(locale).followUpSurvey}
              </button>
            ) : null}
            {source && !savedId ? (
              <button
                className="button-quiet"
                type="button"
                ref={insertionButton}
                disabled={locked || !canSave}
                onClick={() => {
                  setError(null);
                  imageReview.clearVerification();
                  setInsertionOpen(true);
                }}
              >
                {insertionCopy.open}
              </button>
            ) : null}
            <button
              className="button-quiet"
              type="button"
              disabled={locked}
              ref={backButton}
              onClick={onBack}
            >
              {roundQuestionProposalCopy(locale).back}
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}
