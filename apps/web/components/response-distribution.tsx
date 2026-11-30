import type { SessionSnapshot } from "@openround/contracts";
import { useId } from "react";
import { formatNumber } from "../lib/i18n/format";
import { ChoiceResponseChart } from "./choice-response-chart";
import { useLocale } from "./locale-provider";
import { RankingDistribution } from "./ranking-distribution";
import styles from "./response-distribution.module.css";

const chartViews = ["bars", "donut", "table"] as const;
export type RoundResultChartView = (typeof chartViews)[number];

type Distribution = NonNullable<SessionSnapshot["responseDistribution"]>;

function hasCompleteSingleChoiceDistribution(
  distribution: Distribution,
): distribution is Extract<Distribution, { kind: "choice" }> {
  if (distribution.kind !== "choice" || distribution.percentBasis !== "responses") return false;
  const { buckets, respondents, totalSelections } = distribution;
  return (
    respondents >= 5 &&
    respondents === totalSelections &&
    buckets.length >= 2 &&
    new Set(buckets.map((bucket) => bucket.value)).size === buckets.length &&
    buckets.reduce((sum, bucket) => sum + bucket.count, 0) === totalSelections &&
    buckets.every(
      ({ count, percent }) =>
        count >= 0 &&
        count <= respondents &&
        Number.isInteger(count) &&
        percent === Math.round((count / respondents) * 10_000) / 100,
    )
  );
}

export function ResponseDistributionView({
  animate = false,
  chart,
  distribution,
  variant = "default",
}: {
  animate?: boolean;
  chart?: { view: RoundResultChartView; onChange?: (view: RoundResultChartView) => void };
  distribution: Distribution;
  variant?: "default" | "presenter";
}) {
  const { locale, t } = useLocale();
  const chartHelpId = useId();
  const presenter = variant === "presenter";
  const sectionProps = {
    "aria-label": t("live.distribution.ariaLabel"),
    className: presenter ? `distribution-card ${styles.presenter}` : "distribution-card",
    "data-testid": presenter ? "round-presenter-distribution" : undefined,
  };
  if (distribution.kind === "ranking")
    return (
      <section {...sectionProps}>
        <strong>{t("live.distribution.title")}</strong>
        <RankingDistribution distribution={distribution} />
      </section>
    );
  if (distribution.kind === "numeric") {
    const correctPercent = Math.round((distribution.correct / distribution.respondents) * 100);
    return (
      <section {...sectionProps}>
        <strong>{t("live.distribution.title")}</strong>
        <p>
          {t("live.distribution.numericSummary", {
            correct: distribution.correct,
            incorrect: distribution.incorrect,
            percent: correctPercent,
          })}
        </p>
      </section>
    );
  }

  return (
    <section {...sectionProps} data-revealing={presenter && animate ? "true" : undefined}>
      <strong>{t("live.distribution.title")}</strong>
      <p className="muted">
        {t("live.distribution.respondents", { count: distribution.respondents })}
        {distribution.kind === "choice" && distribution.percentBasis === "respondents"
          ? t("live.distribution.multipleChoiceNote")
          : ""}
      </p>
      {chart && hasCompleteSingleChoiceDistribution(distribution) ? (
        <>
          {chart.onChange ? (
            <div className={styles.chartControls}>
              <label>
                <span>{t("live.distribution.chartView")}</span>
                <select
                  aria-describedby={chartHelpId}
                  className="select"
                  onChange={(event) =>
                    chart.onChange?.(event.currentTarget.value as RoundResultChartView)
                  }
                  value={chart.view}
                >
                  {chartViews.map((view) => (
                    <option key={view} value={view}>
                      {t(`live.distribution.chart.${view}`)}
                    </option>
                  ))}
                </select>
              </label>
              <small className="muted" id={chartHelpId}>
                {t("live.distribution.chartLocalHelp")}
              </small>
            </div>
          ) : null}
          <ChoiceResponseChart
            distribution={distribution}
            view={chart.view}
            presenter={presenter}
          />
        </>
      ) : (
        <ul className={`distribution-list ${styles.list}`}>
          {distribution.buckets.map((bucket) => (
            <li key={bucket.value}>
              <span lang="">{bucket.label}</span>
              <span aria-hidden="true" className={`distribution-track ${styles.track}`}>
                <span style={{ width: `${bucket.percent}%` }} />
              </span>
              <strong>
                {formatNumber(locale, bucket.count)} ·{" "}
                {formatNumber(locale, bucket.percent / 100, {
                  style: "percent",
                  maximumFractionDigits: 2,
                })}
              </strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
