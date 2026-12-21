import type {
  PrivateIdeaBoardTemplateDraft,
  PrivateIdeaBoardTemplateSettings,
} from "@openround/contracts";
import { ideaBoardSetupCopy } from "../../lib/i18n/idea-board-setup-copy";
import { privateIdeaBoardTemplateCopy } from "../../lib/i18n/private-idea-board-template-copy";
import { useLocale } from "../locale-provider";
import styles from "./boards.module.css";
import setupStyles from "./idea-board-setup-editor.module.css";

export function IdeaBoardTemplateSettingsSummary({
  settings,
}: {
  settings: PrivateIdeaBoardTemplateSettings;
}) {
  const { locale, t } = useLocale();
  const copy = privateIdeaBoardTemplateCopy(locale);
  return (
    <dl className={setupStyles.reviewedSettings}>
      <div>
        <dt>{t("boards.identity")}</dt>
        <dd>{t(settings.identityMode === "alias" ? "boards.alias" : "boards.anonymous")}</dd>
      </div>
      <div>
        <dt>{t("boards.moderation")}</dt>
        <dd>{settings.moderationEnabled ? copy.moderationOn : copy.moderationOff}</dd>
      </div>
      <div>
        <dt>{t("boards.budget")}</dt>
        <dd>{new Intl.NumberFormat(locale).format(settings.voteBudget)}</dd>
      </div>
    </dl>
  );
}

export function PrivateIdeaBoardTemplatePreview({
  draft,
}: {
  draft: PrivateIdeaBoardTemplateDraft;
}) {
  const { locale } = useLocale();
  const setup = ideaBoardSetupCopy(locale);
  const notes = draft.facilitatorNotes;

  return (
    <div className={setupStyles.fields}>
      <IdeaBoardTemplateSettingsSummary settings={draft} />
      {notes && (notes.agenda || notes.suggestedGroups.length || notes.starterIdeas.length) ? (
        <div className={setupStyles.fields}>
          <h3>{setup.notes}</h3>
          {notes.agenda ? (
            <div>
              <h4>{setup.agenda}</h4>
              <p className={styles.body} dir="auto" lang={notes.language ?? ""}>
                {notes.agenda}
              </p>
            </div>
          ) : null}
          {[
            { label: setup.groups, values: notes.suggestedGroups },
            { label: setup.starters, values: notes.starterIdeas },
          ].map(({ label, values }) =>
            values.length ? (
              <div key={label}>
                <h4>{label}</h4>
                <ul lang={notes.language ?? ""}>
                  {values.map((value, index) => (
                    <li className={styles.body} dir="auto" key={index}>
                      {value}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  );
}
