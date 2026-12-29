import {
  PrivatePresentationTemplateListResponseSchema,
  PrivatePresentationTemplateStyleResponseSchema,
  presentationBriefSlideLimits,
  type SupportedLocale,
} from "@openround/contracts";
import { useEffect, useId, useState, type Ref } from "react";
import { useLocale } from "../../../components/locale-provider";
import { privatePresentationTemplateCopy } from "../../../lib/i18n/private-presentation-template-copy";
import { reviewedPresentationImageCopy } from "../../../lib/i18n/reviewed-presentation-image-copy";
import { reviewedPresentationStyleCopy } from "../../../lib/i18n/reviewed-presentation-style-copy";
import { starterPreviewCopy } from "../../../lib/i18n/starter-preview-copy";
import styles from "./reviewed-brief-presentation.module.css";
import { readReviewedTemplate } from "./reviewed-template-request";

const endpoint = "/v1/presentation-templates";
const identityChangedCode = "PRESENTATION_TEMPLATE_IDENTITY_CHANGED";

type TemplateSummary = { id: string; title: string };
type ScopedChoice = TemplateSummary & { scope: string };
type Catalog = { scope: string; revision: number; templates: TemplateSummary[] | null };
type ReviewedTemplate = ReturnType<typeof PrivatePresentationTemplateStyleResponseSchema.parse>;
const templateModes = ["style", "layout", "both", "sections", "polls", "images"] as const;
type TemplateMode = (typeof templateModes)[number];
type RejectedTemplatePart = "style" | "layout" | "sections" | "polls";

function projectionForProposal<Projection extends { slots: readonly unknown[] }>(
  projection: Projection | undefined,
  slideCount: number,
) {
  // Only filter availability. The pin still covers every slot in the returned projection.
  return projection?.slots.some((slot, index) => index < slideCount && slot != null)
    ? projection
    : undefined;
}

export function useReviewedPresentationTemplateStyle({
  actorId,
  workspaceId,
  slideCount,
  enabled,
  onIdentityChanged,
}: {
  actorId: string;
  workspaceId: string;
  slideCount: number;
  enabled: boolean;
  onIdentityChanged: () => void;
}) {
  const scope = new URLSearchParams({
    expectedActorId: actorId,
    expectedWorkspaceId: workspaceId,
  }).toString();
  const reviewScope =
    slideCount > presentationBriefSlideLimits.standard.max ? `${scope}&slotRange=extended` : scope;
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [styleRevision, setStyleRevision] = useState(0);
  const [selection, setSelection] = useState<ScopedChoice | null>(null);
  const [mode, setMode] = useState<TemplateMode>("style");
  const [includeSections, setIncludeSections] = useState(false);
  const [includePolls, setIncludePolls] = useState(false);
  const [loaded, setLoaded] = useState<{
    choice: ScopedChoice;
    revision: number;
    response: ReviewedTemplate | null;
    rejected?: RejectedTemplatePart;
  } | null>(null);
  const choice = selection?.scope === reviewScope ? selection : null;
  const templates =
    catalog?.scope === scope && catalog.revision === catalogRevision
      ? catalog.templates
      : undefined;
  const selected =
    enabled && choice && loaded?.choice === choice && loaded.revision === styleRevision
      ? loaded
      : null;
  const style = selected?.response === null ? null : selected?.response.style;
  const structure = projectionForProposal(
    selected?.response?.diagramStructure ??
      selected?.response?.chartStructure ??
      selected?.response?.structure,
    slideCount,
  );
  const sections =
    selected?.rejected === "sections"
      ? undefined
      : projectionForProposal(selected?.response?.sections, slideCount);
  const polls =
    selected?.rejected === "polls"
      ? undefined
      : projectionForProposal(selected?.response?.polls, slideCount);
  const activeMode = choice ? mode : "style";
  const usesLayout = activeMode === "layout" || activeMode === "both";
  const usesStyle = activeMode === "style" || activeMode === "both";
  const usesSections = Boolean(choice && (activeMode === "sections" || includeSections));
  const usesPolls = Boolean(choice && (activeMode === "polls" || includePolls));
  const sectionsUnavailable =
    usesSections &&
    Boolean(selected?.rejected === "sections" || (selected && !selected.rejected && !sections));
  const layoutUnavailable = Boolean(
    selected?.rejected === "layout" || (style && usesLayout && !structure),
  );
  const pollsUnavailable =
    usesPolls && Boolean(selected?.rejected === "polls" || (style && !polls));

  useEffect(() => {
    if (!enabled) return;
    return readReviewedTemplate(
      `${endpoint}?${scope}`,
      (response) => {
        const { templates } = PrivatePresentationTemplateListResponseSchema.parse(response);
        setCatalog({
          scope,
          revision: catalogRevision,
          templates: templates.map(({ id, title }) => ({ id, title })),
        });
      },
      () => setCatalog({ scope, revision: catalogRevision, templates: null }),
      onIdentityChanged,
      identityChangedCode,
    );
  }, [catalogRevision, enabled, onIdentityChanged, scope]);

  useEffect(() => {
    if (!enabled || !choice) return;
    return readReviewedTemplate(
      `${endpoint}/${encodeURIComponent(choice.id)}/style?${choice.scope}`,
      (response) => {
        const template = PrivatePresentationTemplateStyleResponseSchema.parse(response);
        if (
          template.style.ref.id !== choice.id ||
          (template.structure && template.structure.ref.id !== choice.id) ||
          (template.chartStructure && template.chartStructure.ref.id !== choice.id) ||
          (template.diagramStructure && template.diagramStructure.ref.id !== choice.id) ||
          (template.sections && template.sections.ref.id !== choice.id) ||
          (template.polls && template.polls.ref.id !== choice.id)
        ) {
          throw new Error("Unexpected template reference");
        }
        setLoaded({ choice, revision: styleRevision, response: template });
      },
      () => setLoaded({ choice, revision: styleRevision, response: null }),
      onIdentityChanged,
      identityChangedCode,
    );
  }, [choice, enabled, onIdentityChanged, styleRevision]);

  const reloadTemplates = () => setCatalogRevision((current) => current + 1);
  function select(id: string) {
    const template = templates?.find((item) => item.id === id);
    if (id && !template) return;
    setMode("style");
    setIncludeSections(false);
    setIncludePolls(false);
    setSelection(template ? { ...template, scope: reviewScope } : null);
  }
  return {
    choice,
    templates,
    style,
    structure,
    sections,
    polls,
    layoutUnavailable,
    sectionsUnavailable,
    pollsUnavailable,
    mode: activeMode,
    usesLayout,
    usesStyle,
    usesSections,
    usesPolls,
    setMode(next: TemplateMode) {
      if (next === "sections") {
        if (!sections) return;
        setIncludeSections(false);
      } else if (next === "polls") {
        if (!polls) return;
        setIncludePolls(false);
        setIncludeSections(false);
      } else if (next !== "style" && next !== "images" && !structure) return;
      setMode(next);
    },
    setIncludeSections(include: boolean) {
      if (!include || sections) setIncludeSections(include);
    },
    removeSections() {
      if (activeMode !== "sections") {
        setIncludeSections(false);
      } else if (usesPolls) {
        setIncludePolls(false);
        setMode("polls");
      } else select("");
    },
    setIncludePolls(include: boolean) {
      if (!include || polls) setIncludePolls(include);
    },
    removePolls() {
      if (activeMode === "polls") select("");
      else setIncludePolls(false);
    },
    select,
    reloadTemplates,
    leaveImagesOnly() {
      if (activeMode !== "images") return;
      if (usesSections) {
        setIncludeSections(false);
        setMode("sections");
      } else if (usesPolls) {
        setIncludePolls(false);
        setMode("polls");
      } else {
        select("");
      }
    },
    retryStyle() {
      // Keep the scoped template selection stable so image approval survives a settings retry.
      if (choice) setStyleRevision((current) => current + 1);
    },
    reject(part: RejectedTemplatePart) {
      if (choice) {
        setLoaded({
          choice,
          revision: styleRevision,
          response: part === "sections" || part === "polls" ? (selected?.response ?? null) : null,
          rejected: part,
        });
      }
      reloadTemplates();
    },
  };
}

export function ReviewedPresentationStylePicker({
  review,
  locale,
  disabled,
  inputRef,
  hasImages,
}: {
  review: ReturnType<typeof useReviewedPresentationTemplateStyle>;
  locale: SupportedLocale;
  disabled: boolean;
  inputRef: Ref<HTMLSelectElement>;
  hasImages: boolean;
}) {
  const { t } = useLocale();
  const copy = reviewedPresentationStyleCopy(locale);
  const previewCopy = starterPreviewCopy(locale);
  const inputId = useId();
  const helpId = `${inputId}-help`;
  const modeHelpId = `${inputId}-mode-help`;
  const sectionsHelpId = `${inputId}-sections-help`;
  const pollsHelpId = `${inputId}-polls-help`;
  const {
    templates,
    choice,
    style,
    structure,
    sections,
    polls,
    mode,
    layoutUnavailable,
    sectionsUnavailable,
    pollsUnavailable,
  } = review;
  const choiceListed = templates?.some(({ id }) => id === choice?.id);
  const availableParts = {
    style,
    layout: structure,
    both: structure,
    sections,
    polls,
    images: hasImages,
  };
  const modeLabels = { ...copy.modes, images: reviewedPresentationImageCopy(locale).mode };
  const availableModes = templateModes.filter(
    (option) => option === mode || option === "style" || availableParts[option],
  );
  const modeDescription = [
    structure && modeHelpId,
    sections && sectionsHelpId,
    polls && pollsHelpId,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={styles.templateStyle}>
      <label className="field" htmlFor={inputId}>
        <span>{copy.label}</span>
        <select
          aria-describedby={helpId}
          className="select"
          dir="auto"
          disabled={disabled || (!choice && !templates?.length)}
          id={inputId}
          onChange={(event) => review.select(event.currentTarget.value)}
          ref={inputRef}
          value={choice?.id ?? ""}
        >
          <option value="">{copy.defaultStyle}</option>
          {choice && !choiceListed ? (
            <option disabled value={choice.id} lang="">
              {choice.title}
            </option>
          ) : null}
          {templates?.map(({ id, title }) => (
            <option key={id} value={id} lang="">
              {title}
            </option>
          ))}
        </select>
      </label>
      <p className="muted" id={helpId}>
        {copy.guide}
      </p>
      {choice && style === undefined ? (
        <p role="status" className="muted">
          {previewCopy.loading}
        </p>
      ) : null}
      {choice && (style || hasImages || mode === "images") && availableModes.length > 1 ? (
        <>
          <label className="field">
            <span>{copy.modeLabel}</span>
            <select
              aria-describedby={modeDescription || undefined}
              className="select"
              disabled={disabled}
              onChange={(event) => {
                const selectedMode = templateModes.find(
                  (option) => option === event.currentTarget.value,
                );
                if (selectedMode) review.setMode(selectedMode);
              }}
              value={mode}
            >
              {availableModes.map((option) => (
                <option
                  key={option}
                  value={option}
                  disabled={option !== mode && option !== "style" && !availableParts[option]}
                >
                  {modeLabels[option]}
                </option>
              ))}
            </select>
          </label>
          {structure ? (
            <p className="muted" id={modeHelpId}>
              {copy.modeGuide}
            </p>
          ) : null}
        </>
      ) : null}
      {sections && mode !== "sections" && mode !== "polls" ? (
        <label className={styles.check}>
          <input
            aria-describedby={sectionsHelpId}
            checked={review.usesSections}
            disabled={disabled}
            onChange={(event) => review.setIncludeSections(event.currentTarget.checked)}
            type="checkbox"
          />
          <span>{copy.includeSections}</span>
        </label>
      ) : null}
      {sections ? (
        <p className="muted" id={sectionsHelpId}>
          {copy.sectionsGuide}
        </p>
      ) : null}
      {polls && mode !== "polls" ? (
        <label className={styles.check}>
          <input
            aria-describedby={pollsHelpId}
            checked={review.usesPolls}
            disabled={disabled}
            onChange={(event) => review.setIncludePolls(event.currentTarget.checked)}
            type="checkbox"
          />
          <span>{copy.includePolls}</span>
        </label>
      ) : null}
      {polls ? (
        <p className="muted" id={pollsHelpId}>
          {copy.pollsGuide}
        </p>
      ) : null}
      {style && review.usesStyle ? (
        <div role="status" className="muted">
          <p>
            {t("live.experience.presetLabel")} ·{" "}
            {t(`live.experience.preset.${style.experiencePreset.id}.name`)}
          </p>
          {style.slideTransition ? (
            <p>
              {t("live.experience.stageTransition")} ·{" "}
              {t(`live.experience.stageTransition.${style.slideTransition}`)}
            </p>
          ) : null}
        </div>
      ) : null}
      {(style === null && mode !== "images") || layoutUnavailable || sectionsUnavailable ? (
        <p role="alert" className="error">
          {sectionsUnavailable
            ? copy.sectionsUnavailable
            : layoutUnavailable
              ? copy.layoutUnavailable
              : copy.unavailable}
        </p>
      ) : null}
      {pollsUnavailable ? (
        <p role="alert" className="error">
          {copy.pollsUnavailable}
        </p>
      ) : null}
      {!disabled && style && layoutUnavailable ? (
        <div className="button-row">
          <button className="button-quiet" onClick={() => review.setMode("style")} type="button">
            {copy.modes.style}
          </button>
        </div>
      ) : null}
      {!disabled &&
      ((style === null && mode !== "images") || sectionsUnavailable || pollsUnavailable) &&
      choiceListed ? (
        <div className="button-row">
          <button className="button-quiet" onClick={review.retryStyle} type="button">
            {previewCopy.retry}
          </button>
        </div>
      ) : null}
      {!choice && templates === undefined ? (
        <p role="status" className="muted">
          {t("common.loading")}
        </p>
      ) : null}
      {templates === null ? (
        <div className="button-row">
          <p role="status">{previewCopy.catalogError}</p>
          <button
            className="button-quiet"
            disabled={disabled}
            onClick={review.reloadTemplates}
            type="button"
          >
            {previewCopy.retry}
          </button>
        </div>
      ) : null}
      {!choice && templates?.length === 0 ? (
        <p role="status" className="muted">
          {privatePresentationTemplateCopy(locale).empty}
        </p>
      ) : null}
    </div>
  );
}
