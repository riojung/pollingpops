import type { SessionSnapshot } from "@openround/contracts";
import type { CSSProperties } from "react";
import { formatNumber } from "../lib/i18n/format";
import styles from "./choice-response-chart.module.css";
import { useLocale } from "./locale-provider";
import distributionStyles from "./response-distribution.module.css";

type ChoiceDistribution = Extract<
  NonNullable<SessionSnapshot["responseDistribution"]>,
  {
    kind: "choice";
  }
>;

function ChoiceDonut({ distribution }: { distribution: ChoiceDistribution }) {
  let cumulativeCount = 0;
  const arcs = distribution.buckets.flatMap((bucket, index) => {
    if (bucket.count === 0) return [];

    const start = cumulativeCount / distribution.totalSelections;
    cumulativeCount += bucket.count;
    const end = cumulativeCount / distribution.totalSelections;

    return (
      <span
        className={styles.arc}
        data-choice-index={index + 1}
        key={bucket.value}
        style={{ "--arc-start": `${start * 100}%`, "--arc-end": `${end * 100}%` } as CSSProperties}
      />
    );
  });

  return arcs.length > 0 ? (
    <div aria-hidden="true" className={styles.donut} data-result-chart="donut">
      {arcs}
    </div>
  ) : null;
}

export function ChoiceResponseChart({
  distribution,
  view,
  presenter,
}: {
  distribution: ChoiceDistribution;
  view: "bars" | "donut" | "table";
  presenter: boolean;
}) {
  const { locale, t } = useLocale();
  const showDonut = view === "donut" && distribution.totalSelections > 0;

  return (
    <div className={`${styles.layout}${presenter ? ` ${styles.presenter}` : ""}`}>
      {showDonut ? <ChoiceDonut distribution={distribution} /> : null}
      <div className={styles.results}>
        <table className={styles.table}>
          <caption className="sr-only">{t("live.distribution.resultTable")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("live.distribution.choiceColumn")}</th>
              <th scope="col">{t("live.distribution.responsesColumn")}</th>
              <th scope="col">{t("live.distribution.responseShareColumn")}</th>
            </tr>
          </thead>
          <tbody>
            {distribution.buckets.map((bucket, index) => (
              <tr key={bucket.value}>
                <th lang="" scope="row">
                  {showDonut && bucket.count > 0 ? (
                    <span
                      aria-hidden="true"
                      className={styles.swatch}
                      data-choice-index={index + 1}
                    />
                  ) : null}
                  <bdi>{bucket.label}</bdi>
                </th>
                <td>{formatNumber(locale, bucket.count)}</td>
                <td>
                  {formatNumber(locale, bucket.percent / 100, {
                    style: "percent",
                    maximumFractionDigits: 2,
                  })}
                  {view === "bars" ? (
                    <span
                      aria-hidden="true"
                      className={`distribution-track ${distributionStyles.track} ${styles.track}`}
                    >
                      <span style={{ width: `${bucket.percent}%` }} />
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
