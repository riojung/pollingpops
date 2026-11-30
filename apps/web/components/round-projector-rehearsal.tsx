"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ExperienceThemeSnapshot } from "@openround/contracts";
import {
  getExperienceMotionReduced,
  useExperienceHighContrast,
  useExperienceMotionReduced,
} from "../lib/experience-motion";
import { playPresenterCueSample } from "../lib/sound";
import { experienceColorScheme, experienceThemeStyle } from "../lib/theme";
import { useLocale } from "./locale-provider";
import { ResponseDistributionView } from "./response-distribution";
import type { ResultChartView } from "./choice-response-chart";
import styles from "./round-projector-rehearsal.module.css";
import liveTheme from "./round-live-theme.module.css";

const soundCues = {
  open: "live.host.command.startRound",
  lock: "live.host.command.lockAnswers",
  reveal: "live.host.command.revealAnswer",
  finish: "live.host.command.finishRound",
} as const;

type SampleCue = keyof typeof soundCues;

export function RoundProjectorRehearsal({ theme }: { theme: ExperienceThemeSnapshot }) {
  const { t } = useLocale();
  const selectId = useId();
  const [cue, setCue] = useState<SampleCue>("reveal");
  const [revealCount, setRevealCount] = useState(0);
  const [animateReveal, setAnimateReveal] = useState(false);
  const [responseChart, setResponseChart] = useState<ResultChartView>("bars");
  const [soundUnavailable, setSoundUnavailable] = useState(false);
  const sample = useRef<HTMLElement>(null);
  const soundRequest = useRef<AbortController | null>(null);
  const reducedMotion = useExperienceMotionReduced(revealCount > 0);
  const highContrast = useExperienceHighContrast(revealCount > 0);

  useLayoutEffect(
    () => () => {
      soundRequest.current?.abort();
    },
    [],
  );

  useLayoutEffect(() => {
    // Bring the chart into view before the browser paints the first animation frame.
    if (revealCount > 0) {
      sample.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [revealCount]);

  useEffect(() => {
    if (!animateReveal) return;
    if (reducedMotion) {
      setAnimateReveal(false);
      return;
    }
    const timeout = window.setTimeout(() => setAnimateReveal(false), 600);
    return () => window.clearTimeout(timeout);
  }, [animateReveal, revealCount, reducedMotion]);

  async function auditionCue() {
    soundRequest.current?.abort();
    const request = new AbortController();
    soundRequest.current = request;
    setSoundUnavailable(false);
    const played = await playPresenterCueSample(theme, cue, request.signal);
    if (!request.signal.aborted) setSoundUnavailable(!played);
  }

  return (
    <details
      className={styles.rehearsal}
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          soundRequest.current?.abort();
          setAnimateReveal(false);
        }
      }}
    >
      <summary>{t("live.experience.rehearseProjector")}</summary>
      <p className="muted">{t("live.experience.rehearsalHelp")}</p>
      <div className={styles.controls}>
        <button
          className="button-quiet small-button"
          onClick={() => {
            setAnimateReveal(
              responseChart === "bars" && theme.motion !== "calm" && !getExperienceMotionReduced(),
            );
            setRevealCount((count) => count + 1);
          }}
          type="button"
        >
          {t("live.experience.previewReveal")}
        </button>
        {theme.soundCue === "none" ? (
          <p className="muted">{t("live.experience.silentPreset")}</p>
        ) : (
          <>
            <label className="field" htmlFor={selectId}>
              <span>{t("live.experience.soundCueLabel")}</span>
              <select
                className="select"
                id={selectId}
                onChange={(event) => {
                  soundRequest.current?.abort();
                  setSoundUnavailable(false);
                  setCue(event.target.value as SampleCue);
                }}
                value={cue}
              >
                {Object.entries(soundCues).map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <button className="button-quiet small-button" onClick={auditionCue} type="button">
              {t("live.experience.playSoundCue")}
            </button>
          </>
        )}
      </div>
      {soundUnavailable ? (
        <p role="status">{t("live.experience.soundPreviewUnavailable")}</p>
      ) : null}
      <p className="sr-only" role="status">
        {revealCount > 0 ? t("live.experience.sampleResults") : ""}
      </p>
      {revealCount > 0 ? (
        <section
          aria-label={t("live.experience.sampleResults")}
          className={`live-shell ${liveTheme.shell} ${styles.sample}`}
          data-corners={theme.tokens.corners}
          data-experience-color-scheme={experienceColorScheme(theme)}
          data-experience-contrast={highContrast ? "high" : undefined}
          data-motion={theme.motion}
          data-pattern={theme.tokens.pattern}
          data-typography={theme.tokens.typography}
          ref={sample}
          style={experienceThemeStyle(theme)}
        >
          <h3>{t("live.experience.sampleResults")}</h3>
          <ResponseDistributionView
            animate={animateReveal && !reducedMotion}
            chart={{
              view: responseChart,
              onChange: (view) => {
                setAnimateReveal(false);
                setResponseChart(view);
              },
            }}
            distribution={{
              kind: "choice",
              respondents: 5,
              totalSelections: 5,
              percentBasis: "responses",
              buckets: [
                { value: "a", label: t("live.experience.previewChoiceA"), count: 3, percent: 60 },
                { value: "b", label: t("live.experience.previewChoiceB"), count: 2, percent: 40 },
              ],
            }}
            key={revealCount}
            variant="presenter"
          />
        </section>
      ) : null}
    </details>
  );
}
