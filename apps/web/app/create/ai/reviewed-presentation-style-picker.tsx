import {
  PrivatePresentationTemplateListResponseSchema,
  PrivatePresentationTemplateStyleResponseSchema,
  type SupportedLocale,
} from "@openround/contracts";
import { useEffect, useId, useState, type Ref } from "react";
import { useLocale } from "../../../components/locale-provider";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { privatePresentationTemplateCopy } from "../../../lib/i18n/private-presentation-template-copy";
import { reviewedPresentationStyleCopy } from "../../../lib/i18n/reviewed-presentation-style-copy";
import { starterPreviewCopy } from "../../../lib/i18n/starter-preview-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import styles from "./reviewed-brief-presentation.module.css";

const endpoint = "/v1/presentation-templates";
const sessionEvents = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];

type TemplateSummary = { id: string; title: string };
type ScopedChoice = TemplateSummary & { scope: string };
type Catalog = { scope: string; revision: number; templates: TemplateSummary[] | null };
type ReviewedTemplate = ReturnType<typeof PrivatePresentationTemplateStyleResponseSchema.parse>;
const templateModes = ["style", "layout", "both"] as const;
type TemplateMode = (typeof templateModes)[number];

function readTemplate(
  path: string,
  accept: (response: unknown) => void,
  onError: () => void,
  onIdentityChanged: () => void,
) {
  const request = new AbortController();
  let active = true;
  const timeout = window.setTimeout(() => request.abort(), 15_000);
  function stop() {
    active = false;
    request.abort();
    window.clearTimeout(timeout);
    sessionEvents.forEach((event) => window.removeEventListener(event, stop));
  }
  sessionEvents.forEach((event) => window.addEventListener(event, stop));

  void apiFetch(path, { cache: "no-store", signal: request.signal })
    .then((response) => {
      if (active && !request.signal.aborted) accept(response);
    })
    .catch((error: unknown) => {
      if (!active) return;
      if (
        error instanceof ApiClientError &&
        (error.status === 401 ||
          error.code === "UNAUTHORIZED" ||
          error.code === "PRESENTATION_TEMPLATE_IDENTITY_CHANGED")
      ) {
        stop();
        onIdentityChanged();
      } else {
        onError();
      }
    })
    .finally(() => window.clearTimeout(timeout));
  return stop;
}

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
  const [loaded, setLoaded] = useState<{
    choice: ScopedChoice;
    response: ReviewedTemplate | null;
    layoutRejected?: boolean;
  } | null>(null);
  const choice = selection?.scope === scope ? selection : null;
  const templates =
    catalog?.scope === scope && catalog.revision === revision ? catalog.templates : undefined;
  const selected = enabled && choice && loaded?.choice === choice ? loaded : null;
  const style = selected?.response === null ? null : selected?.response.style;
  const structure = selected?.response?.structure;
  const layoutUnavailable = Boolean(
    selected?.layoutRejected || (style && mode !== "style" && !structure),
  );

  useEffect(() => {
    if (!enabled) return;
    return readTemplate(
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
    );
  }, [enabled, onIdentityChanged, revision, scope]);

  useEffect(() => {
    if (!enabled || !choice) return;
    return readTemplate(
      `${endpoint}/${encodeURIComponent(choice.id)}/style?${scope}`,
      (response) => {
        const template = PrivatePresentationTemplateStyleResponseSchema.parse(response);
        if (
          template.style.ref.id !== choice.id ||
          (template.structure && template.structure.ref.id !== choice.id)
        ) {
          throw new Error("Unexpected template reference");
        }
        setLoaded({ choice, response: template });
      },
      () => setLoaded({ choice, response: null }),
      onIdentityChanged,
    );
  }, [choice, enabled, onIdentityChanged, scope]);

  const reloadTemplates = () => setRevision((current) => current + 1);
  return {
    choice,
    templates,
    style,
    structure,
    layoutUnavailable,
    mode,
    setMode(next: TemplateMode) {
      if (next === "style" || structure) setMode(next);
    },
    reloadTemplates,
    select(id: string) {
      const template = templates?.find((item) => item.id === id);
      if (id && !template) return;
      setMode("style");
      setSelection(template ? { ...template, scope } : null);
    },
    retryStyle() {
      if (choice) setSelection({ ...choice });
    },
    rejectStyle(layoutRejected: boolean) {
      if (choice) setLoaded({ choice, response: null, layoutRejected });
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
  const { templates, choice, style, structure, mode, layoutUnavailable } = review;
  const choiceListed = templates?.some(({ id }) => id === choice?.id);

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
      {structure ? (
        <>
          <label className="field">
            <span>{copy.modeLabel}</span>
            <select
              aria-describedby={modeHelpId}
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
              {templateModes.map((option) => (
                <option key={option} value={option}>
                  {copy.modes[option]}
                </option>
              ))}
            </select>
          </label>
          <p className="muted" id={modeHelpId}>
            {copy.modeGuide}
          </p>
        </>
      ) : null}
      {style && mode !== "layout" ? (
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
      {style === null || layoutUnavailable ? (
        <p role="alert" className="error">
          {layoutUnavailable ? copy.layoutUnavailable : copy.unavailable}
        </p>
      ) : null}
      {!disabled && style && layoutUnavailable ? (
        <div className="button-row">
          <button className="button-quiet" onClick={() => review.setMode("style")} type="button">
            {copy.modes.style}
          </button>
        </div>
      ) : null}
      {!disabled && style === null && choiceListed ? (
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
