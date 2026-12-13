import { useRef, useState } from "react";
import {
  authoringAiOperations,
  WorkspaceAuthoringAiSettingsSchema,
  type AuthoringAiOperation,
  type WorkspaceAuthoringAiSettings,
} from "@openround/contracts";
import { useLocale } from "../../components/locale-provider";
import { apiFetch, type ApiClientError } from "../../lib/api";
import type { AccountMessageKey } from "../../lib/i18n/domains/account";
import { SettingsSectionRead } from "./settings-section-read";
import { useOwnerSettingsSection, type SettingsAuthority } from "./use-owner-settings-section";
import { isWorkspaceSettingsConflict, workspaceSettingsPath } from "./workspace-settings-request";
import styles from "./account.module.css";

type OperationSettings = NonNullable<
  WorkspaceAuthoringAiSettings["operations"][AuthoringAiOperation]
>;

const operationLabels = {
  round_source: "account.ai.sourceDrafting",
  round_brief: "account.ai.roundBrief",
  round_summary: "account.ai.roundSummary",
  presentation_outline: "account.ai.presentationOutline",
  presentation_text: "account.ai.presentationText",
  presentation_questions: "account.ai.presentationQuestions",
} as const satisfies Record<AuthoringAiOperation, AccountMessageKey>;

const unavailableReasons = {
  workspace_disabled: "account.ai.workspaceDisabled",
  provider_unavailable: "account.ai.providerUnavailable",
  operation_unavailable: "account.ai.operationUnavailable",
  operator_paused: "account.ai.operatorPaused",
} as const satisfies Record<NonNullable<OperationSettings["reason"]>, AccountMessageKey>;

async function requestWorkspaceAiSettings(workspaceId: string, init: RequestInit) {
  const response = await apiFetch<unknown>(
    workspaceSettingsPath("/v1/account/workspace/ai", workspaceId),
    init,
  );
  return WorkspaceAuthoringAiSettingsSchema.parse(response);
}

function loadWorkspaceAiSettings(workspaceId: string, signal: AbortSignal) {
  return requestWorkspaceAiSettings(workspaceId, { signal });
}

export function useWorkspaceAiSettings(
  authority: SettingsAuthority | null,
  selected: boolean,
  onWorkspaceConflict: (error: ApiClientError, authoritySignal: AbortSignal) => void,
) {
  const section = useOwnerSettingsSection(
    authority,
    selected,
    loadWorkspaceAiSettings,
    onWorkspaceConflict,
  );
  const region = useRef<HTMLElement | null>(null);
  const pending = useRef<SettingsAuthority | null>(null);
  const [mutation, setMutation] = useState<{
    authority: SettingsAuthority;
    status: "saving" | "saved" | "error";
  } | null>(null);

  async function onChange(operation: AuthoringAiOperation, enabled: boolean) {
    if (!authority || pending.current === authority || !section.isReady()) return;
    const { creator, signal } = authority;
    const current = () => pending.current === authority && section.isCurrent();
    pending.current = authority;
    setMutation({ authority, status: "saving" });
    try {
      const data = await requestWorkspaceAiSettings(creator.workspaceId, {
        method: "PATCH",
        body: JSON.stringify({ operation, enabled }),
        signal,
      });
      if (!current()) return;
      section.replaceData(data);
      setMutation({ authority, status: "saved" });
    } catch (caught) {
      if (!current()) return;
      if (isWorkspaceSettingsConflict(caught)) {
        onWorkspaceConflict(caught, signal);
      } else {
        const content = region.current?.querySelector("[data-account-section-content]");
        if (content?.contains(document.activeElement)) region.current?.focus();
        setMutation({ authority, status: "error" });
        section.refresh();
      }
    } finally {
      if (pending.current === authority) pending.current = null;
    }
  }

  return {
    region,
    state: section.state,
    onRetry: section.retry,
    onChange,
    saveStatus: mutation?.authority === authority ? mutation.status : null,
  };
}

export function WorkspaceAiSettings({
  region,
  state,
  onRetry,
  onChange,
  saveStatus,
}: ReturnType<typeof useWorkspaceAiSettings>) {
  const { t } = useLocale();
  const saving = saveStatus === "saving";
  return (
    <section
      aria-labelledby="account-ai-title"
      className={`panel ${styles.sectionReadRegion}`}
      data-account-settings-section=""
      id="account-ai-section"
      ref={region}
      tabIndex={-1}
    >
      <h2 id="account-ai-title">{t("account.ai.title")}</h2>
      <p className="muted">{t("account.ai.description")}</p>
      <div className={styles.sectionReadStatus} role="status">
        {saving ? <p>{t("account.common.saving")}</p> : null}
        {saveStatus === "saved" ? <p className="success">{t("account.ai.saved")}</p> : null}
      </div>
      {saveStatus === "error" ? (
        <p className="error" role="alert">
          {t("account.ai.saveUnconfirmed")}
        </p>
      ) : null}
      <SettingsSectionRead status={state.status} onRetry={onRetry}>
        {state.status === "ready" ? (
          <ul className={styles.aiOperations} role="list">
            {authoringAiOperations.map((operation) => {
              const settings = state.data.operations[operation];
              if (!settings) return null;
              const { enabled, available, reason } = settings;
              const availabilityId = `account-ai-availability-${operation}`;
              const availability = available
                ? "account.ai.available"
                : reason
                  ? unavailableReasons[reason]
                  : "account.ai.unavailable";
              return (
                <li key={operation}>
                  <label className="checkbox-field">
                    <input
                      aria-describedby={availabilityId}
                      aria-disabled={saving || undefined}
                      checked={enabled}
                      onChange={(event) => void onChange(operation, event.currentTarget.checked)}
                      type="checkbox"
                    />
                    {t(operationLabels[operation])}
                  </label>
                  <p className="muted" id={availabilityId}>
                    {t(availability)}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : null}
      </SettingsSectionRead>
    </section>
  );
}
