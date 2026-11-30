import type { PresentationOpinionResultSummary, SupportedLocale } from "@openround/contracts";
import type { MessageKey } from "../../lib/i18n/catalog";
import { formatNumber, pluralCategory } from "../../lib/i18n/format";
import styles from "./opinion-results.module.css";

function OpinionResultValue({ value, share }: { value: string | number; share?: number }) {
  return share === undefined ? (
    <td>{value}</td>
  ) : (
    <td>
      {value}
      <span aria-hidden="true" className={styles.chartTrack}>
        <span className={styles.chartFill} data-opinion-result-bar style={{ width: `${share}%` }} />
      </span>
    </td>
  );
}

export function PresentationOpinionResults({
  summary,
  compact = false,
  showChart = false,
  samplePollLocale,
}: {
  summary: PresentationOpinionResultSummary;
  compact?: boolean;
  showChart?: boolean;
  samplePollLocale?: {
    locale: SupportedLocale;
    t: (key: MessageKey, values?: Record<string, string | number>) => string;
  };
}) {
  const samplePoll = summary.kind === "poll" ? samplePollLocale : undefined;
  const maximumWeightedPoints = Math.max(1, summary.responseCount * summary.choices.length);
  return (
    <section
      aria-label={samplePoll?.t("live.experience.samplePoll.region") ?? "Opinion results"}
      className={`${styles.results}${compact ? ` ${styles.compact}` : ""}`}
      lang={samplePoll?.locale ?? "en-CA"}
    >
      <h2>
        {summary.kind === "ranking"
          ? "Ranking results"
          : (samplePoll?.t("live.experience.samplePoll.title") ?? "Poll results")}
      </h2>
      <p>
        {samplePoll
          ? samplePoll.t(
              pluralCategory(samplePoll.locale, summary.responseCount) === "one"
                ? "live.experience.samplePoll.respondentsOne"
                : "live.experience.samplePoll.respondentsOther",
              { count: formatNumber(samplePoll.locale, summary.responseCount) },
            )
          : `${summary.responseCount} ${summary.responseCount === 1 ? "respondent" : "respondents"}. These opinions are unscored.`}
      </p>
      {summary.kind === "poll" ? (
        <p>
          {samplePoll
            ? samplePoll.t("live.experience.samplePoll.percentages", {
                maximum: formatNumber(samplePoll.locale, 1, { style: "percent" }),
              })
            : "Percentages count respondents who selected each choice. Multiple selections can total more than 100%."}
        </p>
      ) : compact ? (
        <p>
          Rank weights start at {summary.choices.length} and decrease by one per position. Unranked
          choices receive zero.
        </p>
      ) : (
        <p>
          Each respondent ranked {summary.rankCount} of {summary.choices.length} choices. First
          place receives {summary.choices.length} weighted points, decreasing by one per position.
          Unranked choices receive zero; these are result weights, not participant scores.
        </p>
      )}
      {!summary.responseCount ? (
        <p>{samplePoll?.t("live.experience.samplePoll.empty") ?? "No responses were recorded."}</p>
      ) : null}
      <div
        role="group"
        aria-label={samplePoll?.t("live.experience.samplePoll.table") ?? "Opinion result table"}
        tabIndex={0}
        className={styles.scroll}
        data-opinion-results-scroll
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.target !== event.currentTarget ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            !["ArrowLeft", "ArrowRight"].includes(event.key) ||
            event.currentTarget.scrollWidth <= event.currentTarget.clientWidth
          )
            return;
          event.preventDefault();
          event.currentTarget.scrollBy({ left: event.key === "ArrowRight" ? 80 : -80 });
        }}
      >
        <table className={summary.kind === "ranking" ? styles.rankingTable : undefined}>
          <caption>
            {summary.kind === "ranking"
              ? "Ranking results by choice"
              : (samplePoll?.t("live.experience.samplePoll.caption") ??
                "Poll selections by choice")}
          </caption>
          <thead>
            <tr>
              <th scope="col">{samplePoll?.t("live.experience.samplePoll.choice") ?? "Choice"}</th>
              {summary.kind === "poll" ? (
                <>
                  <th scope="col">
                    {samplePoll?.t("live.experience.samplePoll.selections") ?? "Selections"}
                  </th>
                  <th scope="col">
                    {samplePoll?.t("live.experience.samplePoll.respondents") ?? "Respondents (%)"}
                  </th>
                </>
              ) : (
                <>
                  <th scope="col">Weighted points</th>
                  <th scope="col">Ranked by</th>
                  <th scope="col">Average rank</th>
                  {Array.from({ length: summary.rankCount }, (_, index) => (
                    <th scope="col" key={index}>
                      Rank {index + 1}
                    </th>
                  ))}
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {summary.kind === "poll"
              ? summary.choices.map((choice) => (
                  <tr key={choice.choiceId}>
                    <th scope="row" lang={samplePoll?.locale ?? ""}>
                      {choice.label}
                    </th>
                    <td>
                      {samplePoll ? formatNumber(samplePoll.locale, choice.count) : choice.count}
                    </td>
                    <OpinionResultValue
                      value={
                        samplePoll
                          ? formatNumber(samplePoll.locale, choice.percentOfRespondents / 100, {
                              style: "percent",
                              maximumFractionDigits: 2,
                            })
                          : `${Number(choice.percentOfRespondents.toFixed(2))}%`
                      }
                      share={showChart ? choice.percentOfRespondents : undefined}
                    />
                  </tr>
                ))
              : summary.choices.map((choice) => (
                  <tr key={choice.choiceId}>
                    <th scope="row" lang="">
                      {choice.label}
                    </th>
                    <OpinionResultValue
                      value={choice.weightedScore}
                      share={
                        showChart ? (choice.weightedScore / maximumWeightedPoints) * 100 : undefined
                      }
                    />
                    <td>{choice.rankedRespondents}</td>
                    <td>
                      {choice.averageRank === null ? "—" : Number(choice.averageRank.toFixed(2))}
                    </td>
                    {choice.rankCounts.map((count, index) => (
                      <td key={index}>{count}</td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
