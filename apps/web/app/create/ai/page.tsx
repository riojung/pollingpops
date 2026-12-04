"use client";

import Link from "next/link";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { roundBriefLimits, type RoundBrief, type SupportedLocale } from "@openround/contracts";
import { useLocale } from "../../../components/locale-provider";
import { useWorkspace, WorkspaceProvider } from "../../../components/workspace/workspace-provider";
import { WorkspaceShell } from "../../../components/workspace/workspace-shell";
import { localeOptions } from "../../../lib/i18n/config";
import { creationGoalMessages } from "../../../lib/i18n/creation-goal-messages";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { canPreviewRoundBrief, previewRoundBrief } from "../../../lib/round-brief";
import styles from "./round-brief.module.css";

function BriefFields({
  brief,
  copy,
  objectiveIsExcerpt,
}: {
  brief: RoundBrief;
  copy: ReturnType<typeof roundBriefCopy>;
  objectiveIsExcerpt: boolean;
}) {
  return (
    <>
      <div className={styles.briefFields}>
        <label className="field">
          <span>{copy.title}</span>
          <input
            className="input"
            defaultValue={brief.title}
            maxLength={roundBriefLimits.title}
            spellCheck={false}
          />
        </label>
        <div className={styles.fieldPair}>
          <label className="field">
            <span>{copy.audience}</span>
            <input
              className="input"
              defaultValue={brief.audience}
              maxLength={roundBriefLimits.audience}
              spellCheck={false}
            />
          </label>
          <label className="field">
            <span>{copy.duration}</span>
            <input
              className="input"
              defaultValue={brief.durationMinutes}
              max={roundBriefLimits.durationMinutes}
              min={1}
              step={1}
              type="number"
            />
          </label>
          <label className="field">
            <span>{copy.language}</span>
            <select className="select" defaultValue={brief.language}>
              {localeOptions.map((option) => (
                <option key={option.value} lang={option.value} value={option.value}>
                  {option.nativeLabel}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{copy.style}</span>
            <input
              className="input"
              defaultValue={brief.style}
              maxLength={roundBriefLimits.style}
              spellCheck={false}
            />
          </label>
        </div>
        <label className="field">
          <span>{copy.objective}</span>
          <textarea
            aria-describedby={objectiveIsExcerpt ? "round-brief-objective-excerpt" : undefined}
            className="textarea"
            defaultValue={brief.objective}
            maxLength={roundBriefLimits.objective}
            rows={3}
            spellCheck={false}
          />
        </label>
        {objectiveIsExcerpt ? (
          <p className={`${styles.status} muted`} id="round-brief-objective-excerpt">
            {copy.objectiveExcerpt}
          </p>
        ) : null}
      </div>
      <aside className={styles.assumptions} aria-labelledby="round-brief-assumptions">
        <h3 id="round-brief-assumptions">{copy.assumptions}</h3>
        <ul>
          {brief.assumptions.map((assumption) => (
            <li key={assumption}>{assumption}</li>
          ))}
        </ul>
      </aside>
    </>
  );
}

function RoundBriefPreview({ locale }: { locale: SupportedLocale }) {
  const copy = roundBriefCopy(locale);
  const [prompt, setPrompt] = useState("");
  const [brief, setBrief] = useState<RoundBrief | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const restorePromptFocus = useRef(false);
  const focusRestoredPrompt = useCallback((field: HTMLTextAreaElement | null) => {
    if (field && restorePromptFocus.current) {
      restorePromptFocus.current = false;
      field.focus();
    }
  }, []);

  function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextBrief = previewRoundBrief(prompt, {
      audience: copy.defaultAudience,
      language: locale,
      style: copy.defaultStyle,
      assumptions: [copy.reviewDefaults, copy.checkFacts],
    });
    if (!nextBrief) return;
    setBrief(nextBrief);
    previewHeading.current?.focus();
  }

  function discardBrief() {
    restorePromptFocus.current = true;
    setBrief(null);
  }

  return (
    <div className={styles.workspace}>
      <section aria-labelledby="round-brief-chat" className={styles.chatPanel}>
        <header className={styles.panelHeader}>
          <h2 id="round-brief-chat">{copy.chat}</h2>
        </header>
        {brief ? (
          <>
            <blockquote className={styles.promptMessage} dir="auto">
              {prompt.trim()}
            </blockquote>
            <p className={styles.status} role="status">
              {copy.ready}
            </p>
          </>
        ) : (
          <form className={styles.composer} onSubmit={buildPreview}>
            <label className="field">
              <span>{copy.prompt}</span>
              <textarea
                className="textarea"
                dir="auto"
                maxLength={roundBriefLimits.prompt}
                onChange={(event) => setPrompt(event.target.value)}
                ref={focusRestoredPrompt}
                required
                rows={4}
                spellCheck={false}
                value={prompt}
              />
            </label>
            <div className={styles.actions}>
              <button className="button" disabled={!prompt.trim()} type="submit">
                {copy.previewAction}
              </button>
            </div>
          </form>
        )}
      </section>
      <section aria-labelledby="round-brief-preview" className={styles.previewPanel}>
        <header className={styles.panelHeader}>
          <h2 id="round-brief-preview" ref={previewHeading} tabIndex={-1}>
            {copy.previewTitle}
          </h2>
        </header>
        {brief ? (
          <>
            <BriefFields
              brief={brief}
              copy={copy}
              objectiveIsExcerpt={brief.objective !== prompt.trim()}
            />
            <div className={styles.actions}>
              <button className="button-quiet" onClick={discardBrief} type="button">
                {copy.discard}
              </button>
            </div>
          </>
        ) : (
          <div className={styles.emptyState}>
            <p>{copy.empty}</p>
          </div>
        )}
      </section>
    </div>
  );
}

function CreateAiContent() {
  const { locale } = useLocale();
  const { creator, canEdit, productFeatures } = useWorkspace();
  if (!creator || !canPreviewRoundBrief(canEdit, productFeatures)) {
    return <p role="status">{roundBriefCopy(locale).unavailable}</p>;
  }
  return <RoundBriefPreview key={`${creator.userId}:${creator.workspaceId}`} locale={locale} />;
}

export default function CreateAiPage() {
  const { locale } = useLocale();
  const copy = roundBriefCopy(locale);
  return (
    <WorkspaceProvider>
      <WorkspaceShell
        actions={
          <Link className="button-quiet" href="/create">
            {creationGoalMessages(locale).allGoals}
          </Link>
        }
        description={copy.description}
        eyebrow={copy.previewOnly}
        title={copy.create}
        translationLevel="full"
      >
        <CreateAiContent />
      </WorkspaceShell>
    </WorkspaceProvider>
  );
}
