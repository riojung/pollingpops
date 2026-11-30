"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import {
  getExperienceMotionReduced,
  useExperienceHighContrast,
  useExperienceMotionReduced,
} from "../lib/experience-motion";
import { useLocale } from "./locale-provider";
import styles from "./team-recognition.module.css";

const maxTeamNameLength = 48;
const reasons = [
  ["collaboration", "live.experience.teamRecognition.reason.collaboration"],
  ["explanation", "live.experience.teamRecognition.reason.explanation"],
  ["persistence", "live.experience.teamRecognition.reason.persistence"],
  ["inclusion", "live.experience.teamRecognition.reason.inclusion"],
] as const;

type Recognition = { teamName: string; reason: (typeof reasons)[number][1]; animate: boolean };

export function TeamRecognition({
  allowMotion = true,
  focusFallbackRef,
}: { allowMotion?: boolean; focusFallbackRef?: RefObject<HTMLElement | null> } = {}) {
  const { t } = useLocale();
  const id = useId();
  const [draftName, setDraftName] = useState("");
  const [recognition, setRecognition] = useState<Recognition | null>(null);
  const highContrast = useExperienceHighContrast(true);
  const reducedMotion = useExperienceMotionReduced(recognition !== null);
  const launcher = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const nameHeading = useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);

  const root = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      return () => {
        const hadFocus = element.contains(element.ownerDocument.activeElement);
        // A live snapshot can remove the finale while its dialog has focus.
        dialog.current?.close();
        if (hadFocus) focusFallbackRef?.current?.focus({ preventScroll: true });
      };
    },
    [focusFallbackRef],
  );

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal?.open) return;
    modal.scrollTop = 0;
    if (!recognition) {
      nameField.current?.focus({ preventScroll: true });
      return;
    }
    nameHeading.current?.focus({ preventScroll: true });
    if (!recognition.animate || getExperienceMotionReduced()) return;
    const reveal = card.current?.animate?.(
      [
        { opacity: 0.72, transform: "translateY(8px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { id: "team-recognition", duration: 440, easing: "cubic-bezier(0.2, 0.75, 0.25, 1)" },
    );
    animation.current = reveal ?? null;
    return () => {
      reveal?.cancel();
      animation.current = null;
    };
  }, [recognition]);

  useLayoutEffect(() => {
    if (reducedMotion) animation.current?.cancel();
  }, [reducedMotion]);

  const teamName = draftName.trim();

  function openRecognition() {
    setDraftName("");
    setRecognition(null);
    form.current?.reset();
    dialog.current?.showModal();
    nameField.current?.focus({ preventScroll: true });
  }

  function showRecognition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = new FormData(event.currentTarget).get("reason");
    const reason = reasons.find(([value]) => value === selected);
    if (!teamName || teamName.length > maxTeamNameLength || !reason) return;
    setRecognition({ teamName, reason: reason[1], animate: allowMotion });
    setDraftName("");
  }

  function onClose() {
    if (dialog.current?.open) return;
    setDraftName("");
    setRecognition(null);
    launcher.current?.focus({ preventScroll: true });
  }

  return (
    <div className={styles.root} data-contrast={highContrast ? "high" : undefined} ref={root}>
      <button
        aria-haspopup="dialog"
        className={styles.button}
        onClick={openRecognition}
        ref={launcher}
        type="button"
      >
        {t("live.experience.teamRecognition.open")}
      </button>
      <dialog
        aria-describedby={recognition ? undefined : `${id}-help`}
        aria-labelledby={`${id}-title`}
        className={styles.dialog}
        data-revealed={recognition ? "true" : undefined}
        onClose={onClose}
        onKeyDown={(event) => {
          // Leave Escape to the dialog while keeping the Stage in slide-only view.
          if (event.key === "Escape") event.stopPropagation();
        }}
        ref={dialog}
      >
        {recognition ? (
          <div className={styles.card} data-testid="team-recognition-card" ref={card}>
            <div aria-hidden="true" className={styles.emblem} />
            <h2 className={styles.cardTitle} id={`${id}-title`}>
              {t("live.experience.teamRecognition.title")}
            </h2>
            <h3
              aria-describedby={`${id}-reason`}
              className={styles.teamName}
              dir="auto"
              lang=""
              ref={nameHeading}
              tabIndex={-1}
            >
              {recognition.teamName}
            </h3>
            <p className={styles.reason} id={`${id}-reason`}>
              {t(recognition.reason)}
            </p>
          </div>
        ) : (
          <>
            <h2 className={styles.title} id={`${id}-title`}>
              {t("live.experience.teamRecognition.title")}
            </h2>
            <p className={styles.help} id={`${id}-help`}>
              {t("live.experience.teamRecognition.help")}
            </p>
            <form className={styles.form} id={`${id}-draft`} ref={form} onSubmit={showRecognition}>
              <label className={styles.field}>
                {t("live.experience.teamRecognition.teamName")}
                <input
                  autoComplete="off"
                  dir="auto"
                  maxLength={maxTeamNameLength}
                  onChange={(event) => setDraftName(event.currentTarget.value)}
                  ref={nameField}
                  required
                  type="text"
                  value={draftName}
                />
              </label>
              <label className={styles.field}>
                {t("live.experience.teamRecognition.reason")}
                <select defaultValue={reasons[0][0]} name="reason" required>
                  {reasons.map(([value, label]) => (
                    <option key={value} value={value}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </label>
            </form>
          </>
        )}
        <div className={styles.actions}>
          {recognition ? (
            <button className={styles.button} onClick={() => setRecognition(null)} type="button">
              {t("live.experience.teamRecognition.another")}
            </button>
          ) : (
            <button
              className={`${styles.button} ${styles.primary}`}
              disabled={!teamName}
              form={`${id}-draft`}
              type="submit"
            >
              {t("live.experience.teamRecognition.show")}
            </button>
          )}
          <button className={styles.button} onClick={() => dialog.current?.close()} type="button">
            {t("live.experience.teamRecognition.close")}
          </button>
        </div>
      </dialog>
    </div>
  );
}
