import type { PresentationStageSnapshot } from "@openround/contracts";
import { useCallback, type RefObject } from "react";
import { formatNumber } from "../../lib/i18n/format";
import { ChoiceResponseChart, type ResultChartView } from "../choice-response-chart";
import { useLocale } from "../locale-provider";
import styles from "./opinion-results.module.css";

export function PresentationSingleChoicePollResults({
  summary,
  choices,
  view,
  onChange,
  focusFallbackRef,
}: {
  summary: NonNullable<PresentationStageSnapshot["singleChoicePollSummary"]>;
  choices: ReadonlyArray<{ id: string; label: string }>;
  view: ResultChartView;
  onChange: (view: ResultChartView) => void;
  focusFallbackRef: RefObject<HTMLElement | null>;
}) {
  const { locale, t } = useLocale();
  const resultsRef = useCallback(
    (results: HTMLElement | null) => {
      if (!results) return;
      return () => {
        // Transfer focus before React removes the focused chart control.
        if (results.contains(results.ownerDocument.activeElement)) {
          focusFallbackRef.current?.focus({ preventScroll: true });
        }
      };
    },
    [focusFallbackRef],
  );
  const counts = new Map(summary.choiceCounts.map(({ choiceId, count }) => [choiceId, count]));
  const distribution = {
    totalSelections: summary.responseCount,
    buckets: choices.map(({ id, label }) => {
      // The stage snapshot validates that every authored option has a count.
      const count = counts.get(id)!;
      return { value: id, label, count, percent: (count / summary.responseCount) * 100 };
    }),
  };
  const title = t("live.experience.pollResults");
  return (
    <section
      ref={resultsRef}
      aria-label={title}
      className={`${styles.results} ${styles.compact} ${styles.singleChoice}`}
    >
      <h2>{title}</h2>
      <p>
        {t("live.distribution.respondents", { count: formatNumber(locale, summary.responseCount) })}
      </p>
      <ChoiceResponseChart distribution={distribution} presenter view={view} onChange={onChange} />
    </section>
  );
}
