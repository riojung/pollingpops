import type {
  IdeaBoardFacilitatorNotes,
  PrivateIdeaBoardTemplateSettings,
  SupportedLocale,
} from "@openround/contracts";
import guestStyles from "../../../components/idea-boards/board-guest.module.css";
import boardStyles from "../../../components/idea-boards/boards.module.css";
import { IdeaBoardTemplateSettingsSummary } from "../../../components/idea-boards/private-idea-board-template-preview";
import { useLocale } from "../../../components/locale-provider";
import { ideaBoardSetupCopy } from "../../../lib/i18n/idea-board-setup-copy";
import { reviewedIdeaBoardCopy } from "../../../lib/i18n/reviewed-idea-board-copy";
import styles from "./reviewed-brief-idea-board-preview.module.css";

export function ReviewedBriefIdeaBoardPreview({
  locale,
  language,
  title,
  description,
  notes,
  settings,
}: {
  locale: SupportedLocale;
  language: SupportedLocale;
  title: string;
  description: string;
  notes: IdeaBoardFacilitatorNotes;
  settings?: PrivateIdeaBoardTemplateSettings;
}) {
  const { t } = useLocale();
  const copy = reviewedIdeaBoardCopy(locale);
  const setupCopy = ideaBoardSetupCopy(locale);
  const { agenda, suggestedGroups, starterIdeas } = notes;
  const lists = [
    { label: setupCopy.groups, values: suggestedGroups },
    { label: setupCopy.starters, values: starterIdeas },
  ].filter(({ values }) => values.length > 0);

  return (
    <section className={styles.preview} aria-labelledby="idea-board-workshop-preview-heading">
      <h3 id="idea-board-workshop-preview-heading">{copy.preview}</h3>
      <div className={styles.views}>
        <section className={styles.view} aria-labelledby="idea-board-participant-preview-heading">
          <h4 id="idea-board-participant-preview-heading">{copy.participantPreview}</h4>
          <div className={styles.participantHeader}>
            <p className={styles.boardTitle} dir="auto" lang={language}>
              {title}
            </p>
            <p className={styles.draft}>{t("boards.draft")}</p>
          </div>
          <div className={`${guestStyles.prompt} ${styles.prompt}`}>
            <h5>{t("boards.prompt")}</h5>
            {description ? (
              <p className={boardStyles.body} dir="auto" lang={language}>
                {description}
              </p>
            ) : (
              <p className={boardStyles.muted}>{copy.noPrompt}</p>
            )}
          </div>
          <p className={`${guestStyles.card} ${styles.status}`}>{t("boards.notOpen")}</p>
        </section>
        <section
          className={`${styles.view} ${styles.facilitator}`}
          aria-labelledby="idea-board-facilitator-preview-heading"
        >
          <header>
            <h4 id="idea-board-facilitator-preview-heading">{copy.facilitatorPreview}</h4>
            <p className={boardStyles.muted}>{setupCopy.notes}</p>
          </header>
          {settings ? <IdeaBoardTemplateSettingsSummary settings={settings} /> : null}
          {agenda ? (
            <div className={styles.field}>
              <h5>{setupCopy.agenda}</h5>
              <p className={boardStyles.body} dir="auto" lang={language}>
                {agenda}
              </p>
            </div>
          ) : null}
          {lists.map(({ label, values }) => (
            <div key={label} className={styles.field}>
              <h5>{label}</h5>
              <ul className={styles.details} role="list">
                {values.map((text, index) => (
                  <li key={index} className={boardStyles.body} dir="auto" lang={language}>
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!agenda && !lists.length ? <p className={boardStyles.muted}>{copy.noNotes}</p> : null}
        </section>
      </div>
    </section>
  );
}
