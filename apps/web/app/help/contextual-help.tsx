"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useLocale } from "../../components/locale-provider";
import { useWorkspace } from "../../components/workspace/workspace-provider";
import {
  contextualHelpEvidence,
  contextualHelpTopic,
  contextualHelpTopics,
  workspaceHelpStepPermissions,
  type ContextualHelpTopic,
} from "../../lib/contextual-help";
import {
  contextualHelpAvailability,
  type ContextualHelpAvailability,
} from "../../lib/contextual-help-availability";
import { formatDate } from "../../lib/i18n/format";
import styles from "./contextual-help.module.css";

const actionLabels = {
  "/account": "pages.help.support.openSettings",
  "/create": "contextualHelp.openCreate",
  "/dashboard": "pages.help.openDashboard",
  "/library": "pages.common.openLibrary",
  "/results": "pages.common.viewResults",
  "/sessions": "pages.common.openSessions",
} as const;

type TopicSelection = ContextualHelpTopic | "invalid" | undefined;

function ContextualHelpSelection({ initialTopic }: { initialTopic: TopicSelection }) {
  const { locale, t } = useLocale();
  const {
    creator,
    workspace,
    productFeatures,
    entitlements,
    csvExportUnavailableReason,
    loading,
    error,
  } = useWorkspace();
  const [selection, setSelection] = useState(initialTopic);
  const topic = selection === "invalid" ? undefined : selection;
  const currentWorkspace = !loading && !error && Boolean(creator);
  const workspacePermissions = currentWorkspace ? workspace?.permissions : undefined;
  const availability: ContextualHelpAvailability =
    topic && currentWorkspace
      ? contextualHelpAvailability(topic, {
          role: creator?.role,
          productFeatures,
          entitlements,
          csvExportUnavailableReason,
          workspacePermissions,
        })
      : { state: "unknown" };
  const classicSetup = topic === "setup" && availability.href === "/dashboard";
  const evidence = topic
    ? contextualHelpEvidence(
        topic,
        availability.reason === "preview_only"
          ? "preview-only"
          : classicSetup
            ? "classic-setup"
            : undefined,
      )
    : null;
  const showTaskStatus = topic !== "workspace" || availability.state !== "available";

  return (
    <>
      <div className={styles.picker}>
        <label htmlFor="contextual-help-task">{t("contextualHelp.task")}</label>
        <select
          id="contextual-help-task"
          onChange={(event) => setSelection(contextualHelpTopic(event.target.value))}
          value={topic ?? ""}
        >
          <option value="">{t("contextualHelp.choose")}</option>
          {contextualHelpTopics.map((option) => (
            <option key={option} value={option}>
              {t(`contextualHelp.${option}`)}
            </option>
          ))}
        </select>
      </div>
      <div aria-atomic="true" role="status">
        {evidence && showTaskStatus ? (
          <div className={styles.availability} data-state={availability.state}>
            <p>{t(`contextualHelp.${availability.reason ?? availability.state}`)}</p>
            {topic === "export" && availability.state === "unavailable" ? (
              <p>{t("contextualHelp.exportNote")}</p>
            ) : null}
          </div>
        ) : selection && !evidence ? (
          <p className={styles.fallback}>{t("contextualHelp.noEvidence")}</p>
        ) : null}
      </div>
      {evidence ? (
        <div className={styles.answer}>
          {availability.state === "available" ? (
            <Link className="button" href={availability.href}>
              {t(actionLabels[availability.href])}
            </Link>
          ) : null}
          <h3>{t("contextualHelp.guideSteps")}</h3>
          <ol className={styles.steps} lang="en-CA">
            {evidence.steps.map((step) => {
              const permission =
                topic === "workspace" && workspaceHelpStepPermissions.get(step.title);
              const granted = permission ? workspacePermissions?.[permission] : undefined;
              const accessMessage =
                granted === true
                  ? "contextualHelp.permission_granted"
                  : granted === false
                    ? "contextualHelp.workspace_unavailable"
                    : "contextualHelp.unknown";
              return (
                <li key={step.title}>
                  <strong>{step.title}</strong>
                  <p>{step.body}</p>
                  {permission ? (
                    <p className={styles.stepAccess} lang={locale}>
                      {t(accessMessage)}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <footer className={styles.source}>
            <Link href={evidence.href} lang="en-CA">
              {evidence.guideTitle}
            </Link>
            <time dateTime={evidence.reviewedOn}>
              {t("contextualHelp.reviewedOn", {
                date: formatDate(locale, evidence.reviewedOn, {
                  dateStyle: "long",
                  timeZone: "UTC",
                }),
              })}
            </time>
          </footer>
        </div>
      ) : null}
    </>
  );
}

function ContextualHelpFromQuery() {
  const requestedTopics = useSearchParams()?.getAll("topic") ?? [];
  const initialTopic =
    requestedTopics.length === 0
      ? undefined
      : (contextualHelpTopic(requestedTopics.length === 1 ? requestedTopics[0] : undefined) ??
        "invalid");

  return <ContextualHelpSelection initialTopic={initialTopic} key={initialTopic ?? "none"} />;
}

export function ContextualHelp() {
  const { locale, t } = useLocale();
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    // The workspace shell can finish loading after the browser processes the fragment.
    if (window.location.hash === "#contextual-help") {
      section.current?.focus({ preventScroll: true });
      section.current?.scrollIntoView();
    }
  }, []);

  return (
    <section
      aria-labelledby="contextual-help-title"
      className={styles.panel}
      id="contextual-help"
      lang={locale}
      ref={section}
      tabIndex={-1}
    >
      <header className={styles.heading}>
        <h2 id="contextual-help-title">{t("contextualHelp.title")}</h2>
        <p>{t("contextualHelp.description")}</p>
      </header>
      <Suspense fallback={null}>
        <ContextualHelpFromQuery />
      </Suspense>
      <a className={styles.browse} href="#feature-guides">
        {t("contextualHelp.browseGuides")}
      </a>
    </section>
  );
}
