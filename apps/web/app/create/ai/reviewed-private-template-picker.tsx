import type { SupportedLocale } from "@openround/contracts";
import { useEffect, useId, useState, type Ref } from "react";
import { starterPreviewCopy } from "../../../lib/i18n/starter-preview-copy";
import styles from "./reviewed-private-template-picker.module.css";
import { readReviewedTemplate } from "./reviewed-template-request";

type TemplateSummary = { id: string; title: string };
type ScopedChoice = TemplateSummary & { scope: string };
type ProjectionRef = { ref: { id: string } };

export function useReviewedPrivateTemplate<Projection extends ProjectionRef>(
  {
    actorId,
    workspaceId,
    enabled,
    onIdentityChanged,
  }: {
    actorId: string;
    workspaceId: string;
    enabled: boolean;
    onIdentityChanged: () => void;
  },
  config: {
    endpoint: string;
    projectionPath: string;
    identityChangedCode: string;
    parseList: (response: unknown) => { templates: TemplateSummary[] };
    parseProjection: (response: unknown) => Projection;
  },
) {
  const scope = new URLSearchParams({
    expectedActorId: actorId,
    expectedWorkspaceId: workspaceId,
  }).toString();
  const [revision, setRevision] = useState(0);
  const [catalog, setCatalog] = useState<{
    scope: string;
    revision: number;
    templates: TemplateSummary[] | null;
  } | null>(null);
  const [selected, setSelected] = useState<ScopedChoice | null>(null);
  const [loaded, setLoaded] = useState<{
    choice: ScopedChoice;
    projection: Projection | null;
  } | null>(null);
  const choice = enabled && selected?.scope === scope ? selected : null;
  const templates =
    enabled && catalog?.scope === scope && catalog.revision === revision
      ? catalog.templates
      : undefined;
  const projection = choice && loaded?.choice === choice ? loaded.projection : undefined;

  useEffect(() => {
    if (!enabled) return;
    return readReviewedTemplate(
      `${config.endpoint}?${scope}`,
      (response) => {
        const { templates } = config.parseList(response);
        setCatalog({
          scope,
          revision,
          templates: templates.map(({ id, title }) => ({ id, title })),
        });
      },
      () => setCatalog({ scope, revision, templates: null }),
      onIdentityChanged,
      config.identityChangedCode,
    );
  }, [config, enabled, onIdentityChanged, revision, scope]);

  useEffect(() => {
    if (!choice) return;
    return readReviewedTemplate(
      `${config.endpoint}/${encodeURIComponent(choice.id)}/${config.projectionPath}?${scope}`,
      (response) => {
        const projection = config.parseProjection(response);
        if (projection.ref.id !== choice.id) throw new Error("Unexpected template reference");
        setLoaded({ choice, projection });
      },
      () => setLoaded({ choice, projection: null }),
      onIdentityChanged,
      config.identityChangedCode,
    );
  }, [choice, config, onIdentityChanged, scope]);

  const reload = () => setRevision((previous) => previous + 1);
  return {
    choice,
    templates,
    projection,
    reload,
    select(id: string) {
      const template = templates?.find((candidate) => candidate.id === id);
      if (!id || template) setSelected(template ? { ...template, scope } : null);
    },
    retryProjection() {
      if (choice) setSelected({ ...choice });
    },
    rejectProjection() {
      if (choice) setLoaded({ choice, projection: null });
      reload();
    },
  };
}

export function ReviewedPrivateTemplatePicker({
  review,
  locale,
  copy,
  disabled,
  inputRef,
  onSelect,
}: {
  review: ReturnType<typeof useReviewedPrivateTemplate>;
  locale: SupportedLocale;
  copy: { label: string; noTemplate: string; guide: string; unavailable: string; empty: string };
  disabled: boolean;
  inputRef: Ref<HTMLSelectElement>;
  onSelect: (id: string) => void;
}) {
  const previewCopy = starterPreviewCopy(locale);
  const helpId = useId();
  const { templates, choice, projection } = review;
  const choiceListed = templates?.some(({ id }) => id === choice?.id);

  return (
    <div className={styles.template}>
      <label className="field">
        <span>{copy.label}</span>
        <select
          aria-describedby={helpId}
          className="select"
          dir="auto"
          disabled={disabled || (!choice && !templates?.length)}
          onChange={(event) => onSelect(event.currentTarget.value)}
          ref={inputRef}
          value={choice?.id ?? ""}
        >
          <option value="">{copy.noTemplate}</option>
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
      {choice && projection === undefined ? (
        <p role="status" className="muted">
          {previewCopy.loading}
        </p>
      ) : null}
      {projection === null ? (
        <p role="alert" className="error">
          {copy.unavailable}
        </p>
      ) : null}
      {!disabled && projection === null && choiceListed ? (
        <div className="button-row">
          <button className="button-quiet" onClick={review.retryProjection} type="button">
            {previewCopy.retry}
          </button>
        </div>
      ) : null}
      {templates === null ? (
        <div className="button-row">
          <p role="status">{previewCopy.catalogError}</p>
          <button
            className="button-quiet"
            disabled={disabled}
            onClick={review.reload}
            type="button"
          >
            {previewCopy.retry}
          </button>
        </div>
      ) : null}
      {!choice && templates?.length === 0 ? (
        <p role="status" className="muted">
          {copy.empty}
        </p>
      ) : null}
    </div>
  );
}
