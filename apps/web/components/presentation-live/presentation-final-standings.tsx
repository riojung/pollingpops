import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import type { PresentationStageFinalStandings } from "@openround/contracts";
import { competitionPlace, competitionText } from "../../lib/i18n/competition-copy";
import { formatNumber } from "../../lib/i18n/format";
import { useLocale } from "../locale-provider";
import styles from "./presentation-final-standings.module.css";

export function PresentationFinalStandings({
  standings,
  reducedMotion,
  focusFallbackRef,
  children,
}: {
  standings: PresentationStageFinalStandings;
  reducedMotion: boolean;
  focusFallbackRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const { locale, t } = useLocale();
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const rootRef = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      return () => {
        if (element.contains(element.ownerDocument.activeElement)) {
          focusFallbackRef.current?.focus({ preventScroll: true });
        }
      };
    },
    [focusFallbackRef],
  );

  useLayoutEffect(() => {
    if (revealed) heading.current?.focus();
  }, [revealed]);

  return (
    <div className={styles.root} ref={rootRef}>
      {revealed ? null : children}
      <section
        aria-labelledby={revealed ? `${id}-title` : undefined}
        className={styles.finale}
        data-motion={revealed && !reducedMotion ? "on" : undefined}
        data-presentation-final-standings={revealed ? "true" : undefined}
        hidden={!revealed}
        id={`${id}-podium`}
      >
        {revealed ? (
          <>
            <h1 className={styles.heading} id={`${id}-title`} ref={heading} tabIndex={-1}>
              {competitionText(locale, "finalTitle")}
            </h1>
            <ol
              className={styles.podium}
              aria-label={competitionText(locale, "podium")}
              role="list"
            >
              {standings.entries.map(({ rank, score, tied }) => (
                <li className={styles.place} data-rank={rank} key={rank}>
                  <span className={styles.rank}>{competitionPlace(locale, rank)}</span>
                  <strong className={styles.score}>{formatNumber(locale, score)}</strong>
                  <span className={styles.unit}>{competitionText(locale, "points")}</span>
                  {tied ? (
                    <span className={styles.tie}>{competitionText(locale, "tied")}</span>
                  ) : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </section>
      <button
        aria-controls={`${id}-podium`}
        aria-expanded={revealed}
        className={revealed ? "button-quiet" : "button"}
        onClick={(event) => {
          if (revealed) event.currentTarget.focus({ preventScroll: true });
          setRevealed(!revealed);
        }}
        type="button"
      >
        {t(
          revealed ? "live.experience.hideFinalStandings" : "live.experience.revealFinalStandings",
        )}
      </button>
    </div>
  );
}
