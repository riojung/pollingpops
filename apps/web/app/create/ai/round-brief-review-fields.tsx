import type { RoundBrief, SupportedLocale } from "@openround/contracts";
import { localeOptions } from "../../../lib/i18n/config";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import styles from "./round-brief.module.css";

export function RoundBriefReviewFields({
  brief,
  locale,
}: {
  brief: RoundBrief;
  locale: SupportedLocale;
}) {
  const copy = roundBriefCopy(locale);
  const languageLabel = localeOptions.find(
    (option) => option.value === brief.language,
  )?.nativeLabel;

  return (
    <dl className={styles.reviewFields}>
      <dt>{copy.title}</dt>
      <dd dir="auto" lang={brief.language}>
        {brief.title}
      </dd>
      <dt>{copy.audience}</dt>
      <dd dir="auto" lang={brief.language}>
        {brief.audience}
      </dd>
      <dt>{copy.duration}</dt>
      <dd>{brief.durationMinutes}</dd>
      <dt>{copy.language}</dt>
      <dd lang={brief.language}>
        {languageLabel} ({brief.language})
      </dd>
      <dt>{copy.style}</dt>
      <dd dir="auto" lang={brief.language}>
        {brief.style}
      </dd>
      <dt>{copy.objective}</dt>
      <dd dir="auto" lang={brief.language}>
        {brief.objective}
      </dd>
      <dt>{copy.assumptions}</dt>
      <dd>
        <ul lang={brief.language}>
          {brief.assumptions.map((assumption, index) => (
            <li dir="auto" key={index}>
              {assumption}
            </li>
          ))}
        </ul>
      </dd>
    </dl>
  );
}
