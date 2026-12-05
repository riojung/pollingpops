import type {
  RoundBriefExcerptSection,
  RoundBriefGeneration,
  SupportedLocale,
} from "@openround/contracts";
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import styles from "./round-brief.module.css";

export function RoundBriefSourceSummary({
  briefLanguage,
  excerpts,
  locale,
  summary,
}: {
  briefLanguage: SupportedLocale;
  excerpts: RoundBriefExcerptSection[];
  locale: SupportedLocale;
  summary: RoundBriefGeneration["summary"];
}) {
  const copy = roundBriefGenerationCopy(locale);
  const locators = new Map(excerpts.map(({ id, locator }) => [id, locator]));

  return (
    <section aria-labelledby="round-brief-source-summary" className={styles.sourceSummary}>
      <h3 id="round-brief-source-summary">{copy.summary}</h3>
      <p className="muted">{copy.summaryDescription}</p>
      <ul>
        {summary.map(({ text, citations }, pointIndex) => (
          <li key={pointIndex}>
            <p dir="auto" lang={briefLanguage}>
              {text}
            </p>
            <ul>
              {citations.map(({ sourceId, quote }, citationIndex) => (
                <li key={citationIndex}>
                  <strong dir="auto" lang="en-CA">
                    {locators.get(sourceId)}
                  </strong>
                  <blockquote dir="auto">{quote}</blockquote>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
