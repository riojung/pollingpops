"use client";

import { useEffect, useId, useRef, useState } from "react";
import { EditorIcon } from "./presentation-editor-chrome";
import {
  findPresentationRecheckCueHeading,
  hasPresentationRecheckCue,
  PRESENTATION_RECHECK_CUE,
} from "./presentation-recheck-cue";
import styles from "./presentation-speaker-notes.module.css";

const NOTES_LIMIT = 2000;

function prepareRecheckCue(notes: string) {
  if (hasPresentationRecheckCue(notes))
    return { reason: "These notes already have a recheck cue." };
  const next = notes ? `${notes}\n\n${PRESENTATION_RECHECK_CUE}` : PRESENTATION_RECHECK_CUE;
  if (next.length > NOTES_LIMIT)
    return { reason: "Make room in these notes to add a recheck cue." };
  return { next };
}

interface SpeakerNotesEditorProps {
  value: string;
  onChange: (value: string, intent?: "insert-cue") => void;
  onPreview: () => void;
  disabled?: boolean;
  previewDisabled?: boolean;
  previewDisabledReason?: string;
  /** Identifies the selected slide so an open editor closes when the selection changes. */
  sourceKey?: string;
}

/** Both writing surfaces edit the same controlled draft; closing never commits a second copy. */
export function SpeakerNotesEditor(props: SpeakerNotesEditorProps) {
  const {
    value,
    disabled = false,
    previewDisabled = false,
    previewDisabledReason,
    sourceKey,
  } = props;
  const scope = sourceKey ?? "";
  const id = useId();
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const inlineInput = useRef<HTMLTextAreaElement>(null);
  const expandedInput = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  const active = useRef<string | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const expanded = expandedFor !== null && expandedFor === scope && !disabled;
  if (disabled || (active.current !== null && active.current !== scope)) active.current = null;

  function close() {
    active.current = null;
    setExpandedFor(null);
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current = null;
    };
  }, []);
  useEffect(() => {
    if (expandedFor !== null && !expanded) setExpandedFor(null);
  }, [expandedFor, expanded]);
  useEffect(() => {
    if (!expanded) return;
    const target = dialog.current;
    if (target && !target.open) target.showModal();
    const fit = () => {
      if (!target?.isConnected) return;
      const viewport = window.visualViewport;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const scale = target.getBoundingClientRect().width / target.offsetWidth || 1;
      const availableWidth = Math.max(1, (width - 24) / scale);
      const availableHeight = Math.max(1, (height - 24) / scale);
      target.style.position = "fixed";
      target.style.inset = "auto";
      target.style.margin = "0";
      target.style.width = `${Math.min(920, availableWidth)}px`;
      target.style.maxWidth = `${availableWidth}px`;
      target.style.maxHeight = `${availableHeight}px`;
      target.style.setProperty("--notes-dialog-height", `${Math.min(780, availableHeight - 2)}px`);
      const bounds = target.getBoundingClientRect();
      target.style.left = `${((viewport?.offsetLeft ?? 0) + Math.max(12, (width - bounds.width) / 2)) / scale}px`;
      target.style.top = `${((viewport?.offsetTop ?? 0) + Math.max(12, (height - bounds.height) / 2)) / scale}px`;
    };
    fit();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", fit);
      window.visualViewport?.addEventListener("resize", fit);
      window.visualViewport?.addEventListener("scroll", fit);
    }
    const layout = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    if (typeof document !== "undefined") layout?.observe(document.documentElement);
    expandedInput.current?.focus({ preventScroll: true });
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", fit);
        window.visualViewport?.removeEventListener("resize", fit);
        window.visualViewport?.removeEventListener("scroll", fit);
      }
      layout?.disconnect();
      if (target?.open) target.close();
      if (trigger.current?.isConnected && !trigger.current.disabled)
        trigger.current.focus({ preventScroll: true });
      else if (section.current?.isConnected) section.current.focus({ preventScroll: true });
    };
  }, [expanded]);

  function canEdit() {
    return mounted.current && !latest.current.disabled && latest.current.sourceKey === sourceKey;
  }
  function change(next: string, fromExpanded = false) {
    if (!canEdit() || (fromExpanded && active.current !== scope)) return;
    latest.current.onChange(next.slice(0, NOTES_LIMIT));
  }
  function addRecheckCue() {
    if (!canEdit()) return;
    const { next } = prepareRecheckCue(latest.current.value);
    if (next === undefined) return;
    latest.current.onChange(next, "insert-cue");
    inlineInput.current?.focus();
  }
  function expand() {
    if (!canEdit() || active.current !== null) return;
    active.current = scope;
    setExpandedFor(scope);
  }

  const count = `${value.length.toLocaleString("en-CA")} / 2,000 characters`;
  const recheckCue = prepareRecheckCue(value);
  return (
    <section
      ref={section}
      className={styles.editor}
      aria-label="Speaker notes editor"
      tabIndex={-1}
      lang="en-CA"
    >
      <div className={styles.heading}>
        <label htmlFor={`${id}-notes`}>Speaker notes</label>
        <span className={styles.privateBadge}>
          <EditorIcon name="eye-off" /> Private
        </span>
      </div>
      <p className={styles.help} id={`${id}-privacy`}>
        For your eyes only. The audience never sees these notes.
      </p>
      <textarea
        id={`${id}-notes`}
        ref={inlineInput}
        className={styles.textarea}
        value={value}
        onChange={(event) => change(event.target.value)}
        disabled={disabled}
        maxLength={NOTES_LIMIT}
        rows={14}
        lang={value.trim() ? "" : "en-CA"}
        aria-describedby={`${id}-privacy ${id}-limit`}
        placeholder="Write your talking points, transitions and reminders…"
      />
      <div className={styles.limit} id={`${id}-limit`}>
        <span>Up to 2,000 characters per slide.</span>
        <span className={styles.count}>{count}</span>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          disabled={disabled || recheckCue.reason !== undefined}
          aria-describedby={recheckCue.reason ? `${id}-recheck-help` : undefined}
          onClick={addRecheckCue}
        >
          <EditorIcon name="plus" /> Add recheck cue
        </button>
        {recheckCue.reason ? (
          <p className={styles.help} id={`${id}-recheck-help`}>
            {recheckCue.reason}
          </p>
        ) : null}
        <button ref={trigger} type="button" disabled={disabled} onClick={expand}>
          <EditorIcon name="notes" /> Expand notes editor
        </button>
        <button
          type="button"
          disabled={previewDisabled}
          aria-describedby={
            previewDisabled && previewDisabledReason ? `${id}-preview-help` : undefined
          }
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            if (!latest.current.previewDisabled) latest.current.onPreview();
          }}
        >
          <EditorIcon name="preview" /> Preview presenter view
        </button>
      </div>
      {previewDisabled && previewDisabledReason ? (
        <p className={styles.help} id={`${id}-preview-help`}>
          {previewDisabledReason}
        </p>
      ) : null}
      {expanded ? (
        <dialog
          ref={dialog}
          className={styles.dialog}
          aria-modal="true"
          aria-labelledby={`${id}-expanded-title`}
          aria-describedby={`${id}-expanded-privacy`}
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onClose={close}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.stopPropagation();
          }}
        >
          <div className={styles.dialogLayout}>
            <header className={styles.dialogHeader}>
              <div>
                <span className={styles.privateBadge}>
                  <EditorIcon name="eye-off" /> Private notes
                </span>
                <h2 id={`${id}-expanded-title`}>Room to write</h2>
                <p className={styles.help} id={`${id}-expanded-privacy`}>
                  The audience never sees these notes. Edits update this slide’s draft.
                </p>
              </div>
              <button
                type="button"
                className={styles.close}
                aria-label="Close notes editor"
                onClick={close}
              >
                <EditorIcon name="close" />
              </button>
            </header>
            <div className={styles.writingArea}>
              <label className={styles.expandedLabel} htmlFor={`${id}-expanded-notes`}>
                Speaker notes
              </label>
              <textarea
                id={`${id}-expanded-notes`}
                ref={expandedInput}
                className={`${styles.textarea} ${styles.expandedTextarea}`}
                value={value}
                onChange={(event) => change(event.target.value, true)}
                disabled={disabled}
                maxLength={NOTES_LIMIT}
                lang={value.trim() ? "" : "en-CA"}
                aria-describedby={`${id}-expanded-count`}
                placeholder="Write your talking points, transitions and reminders…"
                autoFocus
              />
            </div>
            <footer className={styles.dialogFooter}>
              <span className={styles.count} id={`${id}-expanded-count`}>
                {count}
              </span>
              <button type="button" onClick={close}>
                Done writing
              </button>
            </footer>
          </div>
        </dialog>
      ) : null}
    </section>
  );
}

/** Render only after the author explicitly selects private presenter preview. */
export function PresenterNotesPanel({
  notes,
  slideNumber,
  totalSlides,
}: {
  notes: string;
  slideNumber?: number;
  totalSlides?: number;
}) {
  const heading = findPresentationRecheckCueHeading(notes);
  const hasNotes = Boolean(notes.trim());
  const notesText = hasNotes
    ? notes
    : "No speaker notes for this slide yet. Add them in the Notes tab to rehearse your cues.";

  return (
    <section className={styles.presenterPanel} aria-label="Private presenter notes" lang="en-CA">
      <div className={styles.presenterHeading}>
        <h2>Speaker notes</h2>
        {slideNumber !== undefined ? (
          <span className={styles.slideNumber}>
            Slide {slideNumber}
            {totalSlides !== undefined ? ` of ${totalSlides}` : ""}
          </span>
        ) : null}
      </div>
      <details className={styles.presenterPrivacy}>
        <summary>
          <EditorIcon name="eye-off" /> Private · Draft rehearsal
          <EditorIcon name="chevron-down" />
        </summary>
        <div>
          <p className={styles.help}>Only you can see these notes. The audience never sees them.</p>
          <p className={styles.rehearsalHelp}>
            This rehearsal shows your draft notes. Live presenter notes use the published version
            that started the session.
          </p>
        </div>
      </details>
      <div
        className={styles.notesBody}
        role="group"
        aria-label="Speaker notes text"
        tabIndex={0}
        data-preview-notes-scroll
      >
        <p lang={hasNotes ? "" : "en-CA"}>
          {heading ? (
            <>
              {notes.slice(0, heading.start)}
              <span data-preview-recheck-cue>{notes.slice(heading.start, heading.end)}</span>
              {notes.slice(heading.end)}
            </>
          ) : (
            notesText
          )}
        </p>
      </div>
    </section>
  );
}
