import type { SupportedLocale } from "@openround/contracts";
import {
  PrivateSurveyTemplateListResponseSchema,
  PrivateSurveyTemplateStructureResponseSchema,
} from "@openround/contracts/surveys";
import { useEffect, useId, useState, type Ref } from "react";
import { privateSurveyTemplateCopy } from "../../../lib/i18n/private-survey-template-copy";
import { reviewedSurveyTemplateCopy } from "../../../lib/i18n/reviewed-survey-template-copy";
import { starterPreviewCopy } from "../../../lib/i18n/starter-preview-copy";
import styles from "./reviewed-brief-survey.module.css";
import { readReviewedTemplate } from "./reviewed-template-request";

const endpoint = "/v1/survey-templates";
const identityChangedCode = "SURVEY_TEMPLATE_IDENTITY_CHANGED";
type Summary = { id: string; title: string };
type Choice = Summary & { scope: string };
type ReviewedTemplate = ReturnType<typeof PrivateSurveyTemplateStructureResponseSchema.parse>;

export function useReviewedSurveyTemplate({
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
  const [revision, setRevision] = useState(0);
  const [catalog, setCatalog] = useState<{
    scope: string;
    revision: number;
    templates: Summary[] | null;
  } | null>(null);
  const [selected, setSelected] = useState<Choice | null>(null);
  const [loaded, setLoaded] = useState<{
    choice: Choice;
    structure: ReviewedTemplate["structure"] | null;
  } | null>(null);
  const choice = enabled && selected?.scope === scope ? selected : null;
  const templates =
    enabled && catalog?.scope === scope && catalog.revision === revision
      ? catalog.templates
      : undefined;
  const structure = choice && loaded?.choice === choice ? loaded.structure : undefined;

  useEffect(() => {
    if (!enabled) return;
    return readReviewedTemplate(
      `${endpoint}?${scope}`,
      (response) => {
        const { templates } = PrivateSurveyTemplateListResponseSchema.parse(response);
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
    if (!choice) return;
    return readReviewedTemplate(
      `${endpoint}/${encodeURIComponent(choice.id)}/structure?${scope}`,
      (response) => {
        const { structure } = PrivateSurveyTemplateStructureResponseSchema.parse(response);
        if (structure.ref.id !== choice.id) throw new Error("Unexpected template reference");
        setLoaded({ choice, structure });
      },
      () => setLoaded({ choice, structure: null }),
      onIdentityChanged,
      identityChangedCode,
    );
  }, [choice, onIdentityChanged, scope]);

  const reload = () => setRevision((previous) => previous + 1);
  return {
    choice,
    templates,
    structure,
    reload,
    select(id: string) {
      const template = templates?.find((candidate) => candidate.id === id);
      if (!id || template) setSelected(template ? { ...template, scope } : null);
    },
    retryStructure() {
      if (choice) setSelected({ ...choice });
    },
    rejectStructure() {
      if (choice) setLoaded({ choice, structure: null });
      reload();
    },
  };
}

export function ReviewedSurveyTemplatePicker({
  review,
  locale,
  disabled,
  inputRef,
  onSelect,
}: {
  review: ReturnType<typeof useReviewedSurveyTemplate>;
  locale: SupportedLocale;
  disabled: boolean;
  inputRef: Ref<HTMLSelectElement>;
  onSelect: (id: string) => void;
}) {
  const copy = reviewedSurveyTemplateCopy(locale);
  const previewCopy = starterPreviewCopy(locale);
  const helpId = useId();
  const { templates, choice, structure } = review;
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
      {choice && structure === undefined ? (
        <p role="status" className="muted">
          {previewCopy.loading}
        </p>
      ) : null}
      {structure === null ? (
        <p role="alert" className="error">
          {copy.unavailable}
        </p>
      ) : null}
      {!disabled && structure === null && choiceListed ? (
        <div className="button-row">
          <button className="button-quiet" onClick={review.retryStructure} type="button">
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
          {privateSurveyTemplateCopy(locale).empty}
        </p>
      ) : null}
    </div>
  );
}
