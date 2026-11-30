"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { EXPERIENCE_PREFERENCES_KEY } from "../lib/experience-motion";
import { getSoundCuesStatus, subscribeSoundCues, unlockSoundCues } from "../lib/sound";
import type { RoomAudioControls } from "../lib/use-room-audio";
import { useLocale } from "./locale-provider";
import styles from "./experience-preferences.module.css";

type Preferences = { highContrast: boolean; reducedMotion: boolean; muted: boolean };

const defaults: Preferences = { highContrast: false, reducedMotion: false, muted: true };
const temporaryPreferences = new WeakMap<Document, Preferences>();

const soundUnavailable = () => "unavailable" as const;

function SoundCueActivation({ onActivate }: { onActivate: (button: HTMLButtonElement) => void }) {
  const { t } = useLocale();
  const status = useSyncExternalStore(subscribeSoundCues, getSoundCuesStatus, soundUnavailable);
  if (status !== "needs-activation") return null;
  return (
    <button
      className="button-quiet small-button"
      onClick={(event) => onActivate(event.currentTarget)}
      type="button"
    >
      {t("live.preferences.enableSound")}
    </button>
  );
}

function RoomAudioPreference({
  controls,
  trigger,
}: {
  controls: RoomAudioControls;
  trigger: RefObject<HTMLElement | null>;
}) {
  const { t } = useLocale();
  const audioRef = useCallback(
    (audio: HTMLDivElement | null) => {
      if (!audio) return;
      return () => {
        // A room phase change can remove the focused Stop button.
        if (audio.contains(audio.ownerDocument.activeElement)) {
          trigger.current?.focus({ preventScroll: true });
        }
      };
    },
    [trigger],
  );

  return (
    <div className={styles.roomAudio} ref={audioRef}>
      <button className={styles.roomAudioButton} type="button" onClick={controls.toggle}>
        {t(
          controls.status === "playing" || controls.status === "starting"
            ? "live.experience.stopRoomAudio"
            : "live.experience.playRoomAudio",
        )}
      </button>
      <p>{t("live.experience.roomAudioHelp")}</p>
      <p className={controls.status === "unavailable" ? undefined : "sr-only"} role="status">
        {controls.status === "unavailable" ? t("live.experience.roomAudioUnavailable") : ""}
      </p>
    </div>
  );
}

export function ExperiencePreferences({
  soundCues,
  appearance = "round",
  roomAudio,
}: {
  soundCues?: boolean;
  appearance?: "round" | "surface";
  roomAudio?: RoomAudioControls;
} = {}) {
  const { t } = useLocale();
  const [preferences, setPreferences] = useState(defaults);
  const [ready, setReady] = useState(false);
  const trigger = useRef<HTMLElement>(null);

  useEffect(() => {
    function load() {
      let next = temporaryPreferences.get(document);
      if (!next) {
        try {
          const saved = JSON.parse(localStorage.getItem(EXPERIENCE_PREFERENCES_KEY) ?? "null");
          next = {
            highContrast: saved?.highContrast === true,
            reducedMotion: saved?.reducedMotion === true,
            muted: saved?.muted !== false,
          };
        } catch {
          next = defaults;
        }
      }
      setPreferences(next);
      setReady(true);
    }

    function onStorage(event: StorageEvent) {
      if (
        event.storageArea === window.localStorage &&
        (event.key === null || event.key === EXPERIENCE_PREFERENCES_KEY)
      ) {
        temporaryPreferences.delete(document);
        load();
      }
    }

    window.addEventListener("storage", onStorage);
    load();
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    // Mount effects can replay before their state updates commit in Strict Mode.
    // Keep the saved and pre-hydration DOM choices intact until the read finishes.
    if (!ready) return;
    document.documentElement.dataset.openroundContrast = preferences.highContrast
      ? "high"
      : "theme";
    document.documentElement.dataset.openroundMotion = preferences.reducedMotion
      ? "reduced"
      : "theme";
    document.documentElement.dataset.openroundMuted = preferences.muted ? "true" : "false";
  }, [preferences, ready]);

  function update(update: Partial<Preferences>) {
    const next = { ...preferences, ...update };
    setPreferences(next);
    try {
      localStorage.setItem(EXPERIENCE_PREFERENCES_KEY, JSON.stringify(next));
      temporaryPreferences.delete(document);
    } catch {
      // Keep same-page choices when moving the controls into or out of the stage toolbar.
      temporaryPreferences.set(document, next);
    }
  }

  return (
    <>
      {soundCues && ready && !preferences.muted ? (
        <SoundCueActivation
          onActivate={async (button) => {
            await unlockSoundCues();
            if (
              getSoundCuesStatus() === "ready" &&
              (document.activeElement === button || document.activeElement === document.body)
            )
              trigger.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
      <details
        className={`experience-preferences ${styles.preferences}${appearance === "surface" ? ` ${styles.surface}` : ""}`}
      >
        <summary className={styles.trigger} ref={trigger}>
          <svg
            aria-hidden="true"
            className={styles.icon}
            fill="none"
            focusable="false"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.7"
            viewBox="0 0 20 20"
          >
            <path d="M3 6h14M3 14h14" />
            <path d="M7 3v6M13 11v6" />
          </svg>
          <span className={styles.label}>{t("live.preferences.summary")}</span>
        </summary>
        <div className={styles.panel}>
          {appearance === "round" ? (
            <label className="checkbox-field">
              <input
                checked={preferences.highContrast}
                onChange={(event) => update({ highContrast: event.target.checked })}
                type="checkbox"
              />
              <span>{t("live.preferences.highContrast")}</span>
            </label>
          ) : null}
          <label className="checkbox-field">
            <input
              checked={preferences.reducedMotion}
              onChange={(event) => update({ reducedMotion: event.target.checked })}
              type="checkbox"
            />
            <span>{t("live.preferences.reduceMotion")}</span>
          </label>
          {soundCues !== false ? (
            <label className="checkbox-field">
              <input
                checked={preferences.muted}
                onChange={(event) => {
                  update({ muted: event.target.checked });
                  if (!event.target.checked && soundCues) void unlockSoundCues();
                }}
                type="checkbox"
              />
              <span>{t("live.preferences.muteSound")}</span>
            </label>
          ) : null}
          {roomAudio ? <RoomAudioPreference controls={roomAudio} trigger={trigger} /> : null}
        </div>
      </details>
    </>
  );
}
