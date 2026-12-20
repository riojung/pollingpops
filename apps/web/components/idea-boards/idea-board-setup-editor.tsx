"use client";

import type { IdeaBoardFacilitatorNotes } from "@openround/contracts";
import { privateIdeaBoardTemplateCopy } from "../../lib/i18n/private-idea-board-template-copy";
import { ideaBoardSetupCopy } from "../../lib/i18n/idea-board-setup-copy";
import { useLocale } from "../locale-provider";
import styles from "./boards.module.css";
import setupStyles from "./idea-board-setup-editor.module.css";

export interface IdeaBoardSetupFields {
  title: string;
  description: string;
  notes: IdeaBoardFacilitatorNotes;
}

export type IdeaBoardSetupPhase =
  "idle" | "saving" | "saved" | "uncertain" | "conflict" | "invalid" | "error";

const indexes = [0, 1, 2] as const;

export function IdeaBoardSetupEditor({
  fields,
  fromPrivateTemplate,
  phase,
  editable,
  disabled,
  hasEdits,
  onChange,
  onSave,
  onDiscard,
  onReload,
}: {
  fields: IdeaBoardSetupFields;
  fromPrivateTemplate?: boolean;
  phase: IdeaBoardSetupPhase;
  editable: boolean;
  disabled: boolean;
  hasEdits: boolean;
  onChange: (fields: IdeaBoardSetupFields) => void;
  onSave: () => Promise<void>;
  onDiscard: () => void;
  onReload: () => Promise<void>;
}) {
  const { locale, t } = useLocale();
  const copy = ideaBoardSetupCopy(locale);
  const privateDescription = fromPrivateTemplate
    ? privateIdeaBoardTemplateCopy(locale).notesFromTemplate
    : copy.privateDescription;
  const waitingForReceipt = phase === "saving" || phase === "uncertain";
  const showForm = editable || waitingForReceipt || hasEdits;
  const inputsDisabled = disabled || waitingForReceipt || !editable || phase === "conflict";
  const { notes } = fields;
  const { agenda, suggestedGroups, starterIdeas } = notes;
  function updateSuggestion(
    field: "suggestedGroups" | "starterIdeas",
    index: number,
    text: string,
  ) {
    const values = indexes.map((position) =>
      position === index ? text : (notes[field][position] ?? ""),
    );
    onChange({ ...fields, notes: { ...notes, [field]: values } });
  }
  return (
    <section className={styles.panel} aria-labelledby="idea-board-setup-heading">
      <h2 id="idea-board-setup-heading">{showForm ? copy.draft : copy.notes}</h2>
      {showForm ? (
        <form
          className={styles.form}
          aria-busy={phase === "saving"}
          onSubmit={(event) => {
            event.preventDefault();
            void onSave();
          }}
        >
          <fieldset className={setupStyles.fields} disabled={inputsDisabled}>
            <legend>{copy.participantDetails}</legend>
            <label>
              {t("boards.boardTitle")}
              <input
                dir="auto"
                lang=""
                maxLength={160}
                required
                value={fields.title}
                onChange={(event) => onChange({ ...fields, title: event.target.value })}
              />
            </label>
            <label>
              {copy.description}
              <textarea
                dir="auto"
                lang=""
                maxLength={2000}
                value={fields.description}
                onChange={(event) => onChange({ ...fields, description: event.target.value })}
              />
            </label>
          </fieldset>
          <fieldset className={setupStyles.fields} disabled={inputsDisabled}>
            <legend>{copy.notes}</legend>
            <p className={styles.muted}>{privateDescription}</p>
            <label>
              {copy.agenda}
              <textarea
                dir="auto"
                lang=""
                maxLength={400}
                value={agenda}
                onChange={(event) =>
                  onChange({ ...fields, notes: { ...notes, agenda: event.target.value } })
                }
              />
            </label>
            <div className={setupStyles.suggestions}>
              {indexes.map((index) => (
                <label key={index}>
                  {copy.suggestedGroup.replace("{number}", String(index + 1))}
                  <input
                    dir="auto"
                    lang=""
                    maxLength={80}
                    value={suggestedGroups[index] ?? ""}
                    onChange={(event) =>
                      updateSuggestion("suggestedGroups", index, event.target.value)
                    }
                  />
                </label>
              ))}
            </div>
            <div className={setupStyles.suggestions}>
              {indexes.map((index) => (
                <label key={index}>
                  {copy.starterIdea.replace("{number}", String(index + 1))}
                  <textarea
                    dir="auto"
                    lang=""
                    maxLength={300}
                    value={starterIdeas[index] ?? ""}
                    onChange={(event) =>
                      updateSuggestion("starterIdeas", index, event.target.value)
                    }
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <div className={setupStyles.feedback}>
            {phase === "uncertain" ||
            phase === "conflict" ||
            phase === "invalid" ||
            phase === "error" ? (
              <p role="alert" className="error">
                {phase === "conflict" && !editable ? copy.closed : copy[phase]}
              </p>
            ) : null}
            {phase === "conflict" ? (
              <button type="button" className="button-quiet" onClick={() => void onReload()}>
                {copy.reload}
              </button>
            ) : (
              <button
                type="submit"
                className="button"
                disabled={
                  disabled ||
                  phase === "saving" ||
                  (phase !== "uncertain" && (!hasEdits || !fields.title.trim()))
                }
              >
                {phase === "uncertain" ? copy.retry : copy.save}
              </button>
            )}
            {hasEdits && !inputsDisabled ? (
              <button type="button" className="button-quiet" onClick={onDiscard}>
                {copy.discard}
              </button>
            ) : null}
          </div>
        </form>
      ) : (
        <div className={setupStyles.fields}>
          <p className={styles.muted}>{privateDescription}</p>
          {agenda ? (
            <div>
              <h3>{copy.agenda}</h3>
              <p className={styles.body} dir="auto" lang="">
                {agenda}
              </p>
            </div>
          ) : null}
          {[
            { label: copy.groups, values: suggestedGroups },
            { label: copy.starters, values: starterIdeas },
          ].map(({ label, values }) =>
            values.length ? (
              <div key={label}>
                <h3>{label}</h3>
                <ul>
                  {values.map((value, index) => (
                    <li key={index} className={styles.body} dir="auto" lang="">
                      {value}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </div>
      )}
      <p className={setupStyles.status} role="status">
        {phase === "saved" ? copy.saved : ""}
      </p>
    </section>
  );
}
