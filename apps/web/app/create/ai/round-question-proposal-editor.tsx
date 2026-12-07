import { useCallback, useState, type FormEvent } from "react";
import {
  roundQuestionRevisionLimits,
  type RoundQuestionProposal,
  type RoundQuestionRevision,
  type SupportedLocale,
} from "@openround/contracts";
import { importPreviewCopy } from "../../../lib/i18n/import-preview-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundQuestionRevisionCopy } from "../../../lib/i18n/round-question-revision-copy";
import styles from "./round-brief.module.css";

type ProposedQuestion = RoundQuestionProposal["draft"]["questions"][number];

function normalizeLineEndings(text: string) {
  return text.replace(/\r\n?/gu, "\n");
}

export function questionRevisionFields(question: ProposedQuestion): RoundQuestionRevision {
  return {
    questionId: question.id,
    prompt: question.prompt,
    explanation: question.explanation,
    choices: question.choices.map(({ label, isCorrect, feedback }) => ({
      label,
      isCorrect,
      feedback: feedback ?? "",
    })),
  };
}

export function RoundQuestionProposalEditor({
  question,
  language,
  locale,
  onCancel,
  onSave,
}: {
  question: ProposedQuestion;
  language: SupportedLocale;
  locale: SupportedLocale;
  onCancel: () => void;
  onSave: (revision: RoundQuestionRevision) => boolean;
}) {
  const copy = roundQuestionRevisionCopy(locale);
  const limits = roundQuestionRevisionLimits;
  const [failedSaves, setFailedSaves] = useState(0);
  const focusPrompt = useCallback((field: HTMLTextAreaElement | null) => field?.focus(), []);
  const focusError = useCallback((error: HTMLParagraphElement | null) => error?.focus(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    function textValue(name: string, original: string) {
      const entered = normalizeLineEndings(String(form.get(name) ?? ""));
      // Textareas normalize line endings. Keep the original bytes for unchanged fields.
      return entered === normalizeLineEndings(original) ? original : entered;
    }
    const correctChoice = form.get("correct");
    const revision: RoundQuestionRevision = {
      questionId: question.id,
      prompt: textValue("prompt", question.prompt),
      explanation: textValue("explanation", question.explanation),
      choices: question.choices.map(({ id, label, feedback }) => ({
        label: textValue(`label-${id}`, label),
        isCorrect: correctChoice === id,
        feedback: textValue(`feedback-${id}`, feedback ?? ""),
      })),
    };
    if (!onSave(revision)) setFailedSaves((count) => count + 1);
  }

  return (
    <form
      aria-label={copy.edit}
      className={styles.questionEditor}
      onChange={() => setFailedSaves(0)}
      onSubmit={submit}
    >
      <label className="field">
        <span>{copy.prompt}</span>
        <textarea
          className="textarea"
          defaultValue={question.prompt}
          dir="auto"
          lang={language}
          maxLength={limits.prompt}
          name="prompt"
          ref={focusPrompt}
          required
          rows={2}
        />
      </label>
      <label className="field">
        <span>{importPreviewCopy(locale).explanation}</span>
        <textarea
          className="textarea"
          defaultValue={question.explanation}
          dir="auto"
          lang={language}
          maxLength={limits.explanation}
          name="explanation"
          required
          rows={2}
        />
      </label>
      <fieldset className={styles.choiceEditor}>
        <legend>{roundQuestionProposalCopy(locale).choices}</legend>
        {question.choices.map((choice, index) => {
          const number = String(index + 1);
          return (
            <div className={styles.editableChoice} key={choice.id}>
              <label className="field">
                <span>{copy.choice.replace("{number}", number)}</span>
                <textarea
                  className="textarea"
                  defaultValue={choice.label}
                  dir="auto"
                  lang={language}
                  maxLength={limits.choiceLabel}
                  name={`label-${choice.id}`}
                  required
                  rows={2}
                />
              </label>
              <label className="field">
                <span>{copy.feedback.replace("{number}", number)}</span>
                <textarea
                  className="textarea"
                  defaultValue={choice.feedback}
                  dir="auto"
                  lang={language}
                  maxLength={limits.choiceFeedback}
                  name={`feedback-${choice.id}`}
                  required
                  rows={2}
                />
              </label>
              <label className={styles.proposalChoice}>
                <input
                  defaultChecked={choice.isCorrect}
                  name="correct"
                  required
                  type="radio"
                  value={choice.id}
                />
                <span>{copy.correct.replace("{number}", number)}</span>
              </label>
            </div>
          );
        })}
      </fieldset>
      {failedSaves > 0 ? (
        <p key={failedSaves} className="error" ref={focusError} role="alert" tabIndex={-1}>
          {copy.invalid}
        </p>
      ) : null}
      <div className={styles.actions}>
        <button className="button" type="submit">
          {copy.save}
        </button>
        <button className="button-quiet" onClick={onCancel} type="button">
          {copy.cancel}
        </button>
      </div>
    </form>
  );
}
