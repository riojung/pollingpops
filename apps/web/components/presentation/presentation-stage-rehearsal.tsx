"use client";

import type {
  PresentationOpinionResultSummary,
  PresentationSlideTransition,
} from "@openround/contracts";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { animatePresentationOpinionReveal } from "../../lib/presentation-stage-effects";
import { playPresentationCueSample } from "../../lib/sound";
import { useLocale } from "../locale-provider";
import { PresentationOpinionResults } from "../presentation-live/opinion-results";
import styles from "./presentation-stage-rehearsal.module.css";

const cueLabels = {
  advance: "live.presentationSession.advance.next",
  open: "live.presentationSession.questionOpen",
  reveal: "live.presentationSession.advance.reveal",
  finish: "live.presentationSession.advance.finish",
} as const;

type RehearsalProps = {
  onReplayTransition: () => void;
  hasSlide: boolean;
  reducedMotion: boolean;
  transition: PresentationSlideTransition;
};

function RehearsalControls({
  onReplayTransition,
  hasSlide,
  reducedMotion,
  transition,
}: RehearsalProps) {
  const { locale, t } = useLocale();
  const sampleId = useId();
  const motionHelpId = useId();
  const transitionId = useId();
  const [revealCount, setRevealCount] = useState(0);
  const [cue, setCue] = useState<keyof typeof cueLabels>("reveal");
  const [soundUnavailable, setSoundUnavailable] = useState(false);
  const lastReveal = useRef(0);
  const sample = useRef<HTMLElement>(null);
  const soundRequest = useRef<AbortController | null>(null);
  const sampleLabel = t("live.experience.sampleResults");
  const sampleResults: PresentationOpinionResultSummary = {
    kind: "poll",
    blockId: "rehearsal-poll",
    responseCount: 5,
    maxSelections: 2,
    totalSelections: 7,
    choices: [
      {
        choiceId: "idea",
        label: t("live.experience.previewChoiceA"),
        count: 4,
        percentOfRespondents: 80,
      },
      {
        choiceId: "perspective",
        label: t("live.experience.previewChoiceB"),
        count: 3,
        percentOfRespondents: 60,
      },
    ],
  };

  useLayoutEffect(() => () => soundRequest.current?.abort(), []);

  useLayoutEffect(() => {
    const panel = sample.current;
    if (!panel || revealCount === lastReveal.current) return;
    lastReveal.current = revealCount;

    // Scroll the bars into view before the first animation frame, including in short dialogs.
    const chart = panel.querySelector<HTMLElement>("[data-opinion-results-scroll]");
    chart?.focus({ preventScroll: true });
    (chart ?? panel).scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
    if (reducedMotion || document.hidden) return;

    const cancel = animatePresentationOpinionReveal(panel);
    function onVisibilityChange() {
      if (document.hidden) cancel();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      cancel();
    };
  }, [revealCount, reducedMotion]);

  async function auditionCue() {
    soundRequest.current?.abort();
    const request = new AbortController();
    soundRequest.current = request;
    setSoundUnavailable(false);
    const played = await playPresentationCueSample(cue, request.signal);
    if (!request.signal.aborted) setSoundUnavailable(!played);
  }

  return (
    <div className={styles.content}>
      <p className={styles.help}>{t("live.experience.stageRehearsalHelp")}</p>
      <p className={styles.help} id={transitionId}>
        {t("live.experience.stageTransitionPreview", {
          transition: t(`live.experience.stageTransition.${transition}`),
        })}
      </p>
      <div className={styles.controls}>
        <button
          aria-describedby={reducedMotion ? `${transitionId} ${motionHelpId}` : transitionId}
          className="button-quiet small-button"
          disabled={!hasSlide || reducedMotion || transition === "none"}
          onClick={onReplayTransition}
          type="button"
        >
          {t("live.experience.replaySlideTransition")}
        </button>
        <button
          className="button-quiet small-button"
          onClick={() => setRevealCount((count) => count + 1)}
          type="button"
        >
          {t("live.experience.previewReveal")}
        </button>
      </div>
      {reducedMotion ? (
        <p className={styles.help} id={motionHelpId}>
          {t("live.experience.stageReducedMotion")}
        </p>
      ) : null}
      <div className={styles.controls}>
        <label className={styles.cueLabel}>
          <span>{t("live.experience.soundCueLabel")}</span>
          <select
            className="select"
            onChange={(event) => {
              soundRequest.current?.abort();
              setSoundUnavailable(false);
              setCue(event.target.value as keyof typeof cueLabels);
            }}
            value={cue}
          >
            {Object.entries(cueLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <button className="button-quiet small-button" onClick={auditionCue} type="button">
          {t("live.experience.playSoundCue")}
        </button>
      </div>
      <p className={soundUnavailable ? styles.help : "sr-only"} role="status">
        {soundUnavailable ? t("live.experience.soundPreviewUnavailable") : ""}
      </p>
      <p className="sr-only" role="status">
        {revealCount > 0 ? sampleLabel : ""}
      </p>
      {revealCount > 0 ? (
        <section aria-labelledby={sampleId} className={styles.sample} ref={sample}>
          <p className={styles.sampleLabel} id={sampleId}>
            {sampleLabel}
          </p>
          <PresentationOpinionResults
            summary={sampleResults}
            compact
            showChart
            samplePollLocale={{ locale, t }}
          />
        </section>
      ) : null}
    </div>
  );
}

export function PresentationStageRehearsal(props: RehearsalProps) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className={styles.rehearsal}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>{t("live.experience.rehearseStage")}</summary>
      {expanded ? <RehearsalControls {...props} /> : null}
    </details>
  );
}
