import {
  PrivatePresentationTemplateListResponseSchema,
  PrivatePresentationTemplateStyleResponseSchema,
  type SupportedLocale,
} from "@openround/contracts";
import { useEffect, useId, useState, type Ref } from "react";
import { useLocale } from "../../../components/locale-provider";
import { privatePresentationTemplateCopy } from "../../../lib/i18n/private-presentation-template-copy";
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
const templateModes = ["style", "layout", "both", "sections"] as const;
type TemplateMode = (typeof templateModes)[number];
type RejectedTemplatePart = "style" | "layout" | "sections";

export function useReviewedPresentationTemplateStyle({
  actorId,
  workspaceId,
  enabled,
  onIdentityChanged,
}: {
  actorId: string;
  workspaceId: string;
  enabled: boolean;
  onIdentityChanged: () => void;
}) {
  const scope = new URLSearchParams({
    expectedActorId: actorId,
    expectedWorkspaceId: workspaceId,
  }).toString();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<ScopedChoice | null>(null);
  const [mode, setMode] = useState<TemplateMode>("style");
  const [includeSections, setIncludeSections] = useState(false);
  const [loaded, setLoaded] = useState<{
    choice: ScopedChoice;
    response: ReviewedTemplate | null;
    rejected?: RejectedTemplatePart;
  } | null>(null);
  const choice = selection?.scope === scope ? selection : null;
  const templates =
    catalog?.scope === scope && catalog.revision === revision ? catalog.templates : undefined;
  const selected = enabled && choice && loaded?.choice === choice ? loaded : null;
  const style = selected?.response === null ? null : selected?.response.style;
  const structure = selected?.response?.structure;
  const sections = selected?.rejected === "sections" ? undefined : selected?.response?.sections;
  const activeMode = choice ? mode : "style";
  const usesLayout = activeMode === "layout" || activeMode === "both";
  const usesStyle = activeMode === "style" || activeMode === "both";
  const usesSections = Boolean(choice && (activeMode === "sections" || includeSections));
  const sectionsUnavailable =
    usesSections &&
    Boolean(selected?.rejected === "sections" || (selected && !selected.rejected && !sections));
  const layoutUnavailable = Boolean(
    selected?.rejected === "layout" || (style && usesLayout && !structure),
  );

  useEffect(() => {
    if (!enabled) return;
    return readReviewedTemplate(
      `${endpoint}?${scope}`,
      (response) => {
        const { templates } = PrivatePresentationTemplateListResponseSchema.parse(response);
        setCatalog({
          scope,
          revision,
          templates: templates.map(({ id, title }) => ({ id, title })),
        });
      },
      () => setCatalog({ scope, revision, templates: null }),
      onIdentityChanged,
      identityChangedCode,
    );
  }, [enabled, onIdentityChanged, revision, scope]);

  useEffect(() => {
    if (!enabled || !choice) return;
    return readReviewedTemplate(
      `${endpoint}/${encodeURIComponent(choice.id)}/style?${scope}`,
      (response) => {
        const template = PrivatePresentationTemplateStyleResponseSchema.parse(response);
        if (
          template.style.ref.id !== choice.id ||
          (template.structure && template.structure.ref.id !== choice.id) ||
          (template.sections && template.sections.ref.id !== choice.id)
        ) {
          throw new Error("Unexpected template reference");
        }
        setLoaded({ choice, response: template });
      },
      () => setLoaded({ choice, response: null }),
      onIdentityChanged,
      identityChangedCode,
    );
  }, [choice, enabled, onIdentityChanged, scope]);

  const reloadTemplates = () => setRevision((current) => current + 1);
  function select(id: string) {
    const template = templates?.find((item) => item.id === id);
    if (id && !template) return;
    setMode("style");
    setIncludeSections(false);
    setSelection(template ? { ...template, scope } : null);
  }
  return {
    choice,
    templates,
    style,
    structure,
    sections,
    layoutUnavailable,
    sectionsUnavailable,
    mode: activeMode,
    usesLayout,
    usesStyle,
    usesSections,
    setMode(next: TemplateMode) {
      if (next === "sections") {
        if (!sections) return;
        setIncludeSections(false);
      } else if (next !== "style" && !structure) return;
      setMode(next);
    },
    setIncludeSections(include: boolean) {
      if (!include || sections) setIncludeSections(include);
    },
    removeSections() {
      if (activeMode === "sections") select("");
      else setIncludeSections(false);
    },
    select,
    reloadTemplates,
    retryStyle() {
      if (choice) setSelection({ ...choice });
    },
    reject(part: RejectedTemplatePart) {
      if (choice) {
        setLoaded({
          choice,
          response: part === "sections" ? (selected?.response ?? null) : null,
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
}: {
  review: ReturnType<typeof useReviewedPresentationTemplateStyle>;
  locale: SupportedLocale;
  disabled: boolean;
  inputRef: Ref<HTMLSelectElement>;
}) {
  const { t } = useLocale();
  const copy = reviewedPresentationStyleCopy(locale);
  const previewCopy = starterPreviewCopy(locale);
  const inputId = useId();
  const helpId = `${inputId}-help`;
  const modeHelpId = `${inputId}-mode-help`;
  const sectionsHelpId = `${inputId}-sections-help`;
  const {
    templates,
    choice,
    style,
    structure,
    sections,
    mode,
    layoutUnavailable,
    sectionsUnavailable,
  } = review;
  const choiceListed = templates?.some(({ id }) => id === choice?.id);
  const availableModes = templateModes.filter((option) => {
    if (option === mode || option === "style") return true;
    return option === "sections" ? sections : structure;
  });
  const modeDescription = [structure && modeHelpId, sections && sectionsHelpId]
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
      {style && (structure || sections || mode === "sections") ? (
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
                  disabled={option === "sections" ? !sections : option !== "style" && !structure}
                >
                  {copy.modes[option]}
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
      {sections && mode !== "sections" ? (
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
      {style === null || layoutUnavailable || sectionsUnavailable ? (
        <p role="alert" className="error">
          {sectionsUnavailable
            ? copy.sectionsUnavailable
            : layoutUnavailable
              ? copy.layoutUnavailable
              : copy.unavailable}
        </p>
      ) : null}
      {!disabled && style && layoutUnavailable ? (
        <div className="button-row">
          <button className="button-quiet" onClick={() => review.setMode("style")} type="button">
            {copy.modes.style}
          </button>
        </div>
      ) : null}
      {!disabled && (style === null || sectionsUnavailable) && choiceListed ? (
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
