import { useEffect, useId, useState } from "react";
import {
  PrivateRoundTemplateListResponseSchema,
  RoundTemplateSeedModeSchema,
  roundQuestionProposalLimits,
  type ExperiencePresetId,
  type RoundBriefInputs,
  type RoundQuestionProposal,
  type RoundTemplateSeedMode,
  type SupportedLocale,
} from "@openround/contracts";
import { useLocale } from "../../../components/locale-provider";
import { apiFetch } from "../../../lib/api";
import { confidenceControlCopy } from "../../../lib/i18n/confidence-control-copy";
import { importPreviewCopy } from "../../../lib/i18n/import-preview-copy";
import { packSourceConfidence, packSourceDelivery } from "../../../lib/i18n/pack-source-copy";
import { privateRoundTemplateCopy } from "../../../lib/i18n/private-round-template-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundNavigationCopy } from "../../../lib/i18n/round-navigation-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundTemplateSeedCopy } from "../../../lib/i18n/round-template-seed-copy";
import styles from "./round-brief.module.css";

export type RoundTemplateSelection = { id: string; mode?: RoundTemplateSeedMode };
export type RoundTemplateReviewError =
  "structureUnavailable" | "styleUnavailable" | "stale" | "retry";

type TemplateSummary = ReturnType<
  typeof PrivateRoundTemplateListResponseSchema.parse
>["templates"][number];
type TemplateList = Pick<TemplateSummary, "id" | "title">[];

export function RoundTemplateSeedPicker({
  actorId,
  workspaceId,
  locale,
  selection,
  error,
  checking,
  disabled,
  onChange,
}: {
  actorId: string;
  workspaceId: string;
  locale: SupportedLocale;
  selection?: RoundTemplateSelection;
  error?: RoundTemplateReviewError;
  checking: boolean;
  disabled: boolean;
  onChange: (selection?: RoundTemplateSelection) => void;
}) {
  const [expanded, setExpanded] = useState(Boolean(selection));
  const [catalog, setCatalog] = useState<TemplateList | "loading" | "error">("loading");
  const [retry, setRetry] = useState(0);
  const controlsId = useId();
  const copy = roundTemplateSeedCopy(locale);
  const inputCopy = roundBriefInputCopy(locale);

  useEffect(() => {
    if (!expanded) return;
    const request = new AbortController();
    const query = new URLSearchParams({
      expectedActorId: actorId,
      expectedWorkspaceId: workspaceId,
    });

    async function load() {
      try {
        const { templates } = PrivateRoundTemplateListResponseSchema.parse(
          await apiFetch(`/v1/round-templates?${query}`, {
            cache: "no-store",
            signal: request.signal,
          }),
        );
        if (!request.signal.aborted) setCatalog(templates.map(({ id, title }) => ({ id, title })));
      } catch {
        if (!request.signal.aborted) setCatalog("error");
      }
    }

    void load();
    return () => request.abort();
  }, [actorId, workspaceId, expanded, retry]);

  const templates = Array.isArray(catalog) ? catalog : [];

  function toggle() {
    if (!expanded) setCatalog("loading");
    setExpanded(!expanded);
  }

  return (
    <div className={styles.templateSeedPicker}>
      <div>
        <button
          aria-controls={controlsId}
          aria-expanded={expanded}
          className="button-quiet"
          disabled={disabled}
          onClick={toggle}
          type="button"
        >
          {copy.add}
        </button>
      </div>
      <div className={styles.inputCard} hidden={!expanded} id={controlsId}>
        <label className="field">
          <span>{copy.template}</span>
          <select
            className="select"
            dir="auto"
            disabled={disabled || (!selection && !templates.length)}
            onChange={(event) => {
              const id = event.currentTarget.value;
              onChange(templates.some((template) => template.id === id) ? { id } : undefined);
            }}
            value={selection?.id ?? ""}
          >
            <option value="">{inputCopy.none}</option>
            {selection && !templates.some(({ id }) => id === selection.id) ? (
              <option value={selection.id}>{inputCopy.selected}</option>
            ) : null}
            {templates.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        {selection ? (
          <label className="field">
            <span>{copy.mode}</span>
            <select
              aria-describedby={`${controlsId}-eligibility`}
              className="select"
              disabled={disabled}
              onChange={(event) => {
                const mode = RoundTemplateSeedModeSchema.safeParse(event.currentTarget.value);
                onChange({ id: selection.id, mode: mode.success ? mode.data : undefined });
              }}
              value={selection.mode ?? ""}
            >
              <option disabled value="">
                {copy.chooseMode}
              </option>
              {RoundTemplateSeedModeSchema.options.map((mode) => (
                <option key={mode} value={mode}>
                  {copy[mode]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className={styles.status} id={`${controlsId}-eligibility`}>
          {copy.eligibility}
        </p>
        {catalog === "loading" || checking ? (
          <p className={styles.status} role="status">
            {checking ? copy.checking : inputCopy.loading}
          </p>
        ) : null}
        {catalog === "error" ? (
          <div>
            <p className={styles.status} role="alert">
              {inputCopy.loadError}
            </p>
            <button
              className="button-quiet"
              disabled={disabled}
              onClick={() => {
                setCatalog("loading");
                setRetry((count) => count + 1);
              }}
              type="button"
            >
              {inputCopy.retry}
            </button>
          </div>
        ) : null}
        {Array.isArray(catalog) && !catalog.length ? (
          <p className={styles.status}>{privateRoundTemplateCopy(locale).empty}</p>
        ) : null}
      </div>
      {error ? (
        <div>
          <p className={styles.status} role="alert">
            {error === "retry" ? inputCopy.inputsError : copy[error]}
          </p>
          {selection?.mode && (error === "retry" || error === "stale") ? (
            <button
              className="button-quiet"
              disabled={disabled}
              onClick={() => onChange(selection)}
              type="button"
            >
              {inputCopy.retry}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RoundTemplateSeedSummary({
  locale,
  seed,
  proposal,
  experiencePresetId,
}: {
  locale: SupportedLocale;
  seed: NonNullable<RoundBriefInputs["privateTemplate"]>;
  proposal?: RoundQuestionProposal;
  experiencePresetId?: ExperiencePresetId;
}) {
  const { t } = useLocale();
  const copy = roundTemplateSeedCopy(locale);
  const proposalCopy = roundQuestionProposalCopy(locale);
  const settingsCopy = importPreviewCopy(locale);
  const navigationCopy = roundNavigationCopy(locale);
  const { structure } = seed;
  const presetId = seed.experiencePreset && (experiencePresetId ?? seed.experiencePreset.id);
  const heading = proposal ? <h3>{copy.applied}</h3> : <h4>{copy.template}</h4>;

  return (
    <div className={styles.inputCard}>
      {heading}
      <strong dir="auto">{seed.title}</strong>
      <p>{copy[seed.ref.mode]}</p>
      {proposal ? null : <p>{copy.newQuestions}</p>}
      {presetId ? (
        <p>
          {t("live.experience.presetLabel")} · {t(`live.experience.preset.${presetId}.name`)}
        </p>
      ) : null}
      {structure ? (
        <ol className={styles.reviewExcerpts}>
          {structure.map((settings, index) => {
            const question = proposal?.draft.questions[index];
            const { purpose, timeLimitSeconds, basePoints, confidence } = question ?? settings;
            const delivery = question
              ? (question.delivery ?? "main")
              : (settings.delivery ?? (index === structure.length - 1 ? "recheck" : "main"));
            const choiceCount =
              question?.choices.length ??
              settings.choiceCount ??
              roundQuestionProposalLimits.defaultChoices;
            const purposeLabel =
              purpose === "diagnostic" ? proposalCopy.diagnostic : proposalCopy.practice;
            const recheck = delivery === "recheck";
            return (
              <li key={index}>
                <strong>{recheck ? packSourceDelivery(locale, "recheck") : purposeLabel}</strong>
                <p>
                  {recheck ? `${purposeLabel} · ` : null}
                  {navigationCopy("{count} choices", { count: choiceCount })}
                  {" · "}
                  {settingsCopy.timeLimit.replace("{seconds}", String(timeLimitSeconds))}
                  {" · "}
                  {settingsCopy.points.replace("{count}", String(basePoints))}
                  {" · "}
                  {confidenceControlCopy[locale].shortLabel} ·{" "}
                  {packSourceConfidence(locale, confidence)}
                </p>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
