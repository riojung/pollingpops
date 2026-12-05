import type { RoundBriefGenerationRequest, SupportedLocale } from "@openround/contracts";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { RoundBriefReviewFields } from "./round-brief-review-fields";
import styles from "./round-brief.module.css";

export type RevisionHistory =
  | {
      state: "available";
      selected: boolean;
      previous: NonNullable<RoundBriefGenerationRequest["history"]>;
    }
  | { state: "catalogChanged" | "excerptsChanged" | "historyUnavailable" }
  | { state: "reapprove"; reason: "historyStale" | "historyTooLarge" };

export function RoundBriefRevisionHistory({
  history,
  locale,
  disabled,
  onSelect,
}: {
  history: RevisionHistory;
  locale: SupportedLocale;
  disabled: boolean;
  onSelect: (selected: boolean) => void;
}) {
  const copy = roundBriefRevisionCopy(locale);

  return (
    <section aria-labelledby="round-brief-revision-history" className={styles.inputCard}>
      <h4 id="round-brief-revision-history">{copy.history}</h4>
      {history.state === "available" ? (
        <>
          <label className={styles.historyOption}>
            <input
              aria-describedby="round-brief-revision-history-description"
              checked={history.selected}
              disabled={disabled}
              onChange={(event) => onSelect(event.target.checked)}
              type="checkbox"
            />
            <span>{copy.includeHistory}</span>
          </label>
          <p className="muted" id="round-brief-revision-history-description">
            {copy.historyDescription}
          </p>
          {history.selected ? (
            <>
              <h5>{copy.previousPrompt}</h5>
              <p dir="auto">{history.previous.prompt}</p>
              <section
                aria-labelledby="round-brief-previous-generated"
                className={styles.reviewFields}
              >
                <h5 id="round-brief-previous-generated">{copy.previousBrief}</h5>
                <RoundBriefReviewFields brief={history.previous.brief} locale={locale} />
              </section>
            </>
          ) : null}
        </>
      ) : (
        <p className="muted" role={history.state === "reapprove" ? "alert" : undefined}>
          {copy[history.state === "reapprove" ? history.reason : history.state]}
        </p>
      )}
    </section>
  );
}
