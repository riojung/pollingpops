import type { RoundBriefGenerationRequest, SupportedLocale } from "@openround/contracts";
import { localeOptions } from "../../../lib/i18n/config";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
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
  const briefCopy = roundBriefCopy(locale);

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
                className={styles.historyBrief}
              >
                <h5 id="round-brief-previous-generated">{copy.previousBrief}</h5>
                <dl>
                  <dt>{briefCopy.title}</dt>
                  <dd dir="auto" lang={history.previous.brief.language}>
                    {history.previous.brief.title}
                  </dd>
                  <dt>{briefCopy.audience}</dt>
                  <dd dir="auto" lang={history.previous.brief.language}>
                    {history.previous.brief.audience}
                  </dd>
                  <dt>{briefCopy.duration}</dt>
                  <dd>{history.previous.brief.durationMinutes}</dd>
                  <dt>{briefCopy.language}</dt>
                  <dd lang={history.previous.brief.language}>
                    {
                      localeOptions.find(
                        (option) => option.value === history.previous.brief.language,
                      )?.nativeLabel
                    }{" "}
                    ({history.previous.brief.language})
                  </dd>
                  <dt>{briefCopy.style}</dt>
                  <dd dir="auto" lang={history.previous.brief.language}>
                    {history.previous.brief.style}
                  </dd>
                  <dt>{briefCopy.objective}</dt>
                  <dd dir="auto" lang={history.previous.brief.language}>
                    {history.previous.brief.objective}
                  </dd>
                  <dt>{briefCopy.assumptions}</dt>
                  <dd>
                    <ul lang={history.previous.brief.language}>
                      {history.previous.brief.assumptions.map((assumption, index) => (
                        <li dir="auto" key={index}>
                          {assumption}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </dl>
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
