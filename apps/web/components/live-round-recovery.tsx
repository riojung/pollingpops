"use client";

import { useEffect, useId, useState } from "react";
import {
  currentRoundClientCapabilities,
  LIVE_RECOVERY_MIN_PAIRED_RESPONSES,
  LiveRecoveryResponseSchema,
  type LiveRecoveryEvidence,
} from "@openround/contracts";
import { apiFetch } from "../lib/api";
import { formatNumber } from "../lib/i18n/format";
import { liveRecoveryCopy } from "../lib/i18n/live-recovery-copy";
import { useLocale } from "./locale-provider";
import styles from "./live-round-recovery.module.css";

type RecoveryRead =
  { credential: string; evidence: LiveRecoveryEvidence } | { credential: string; error: true };

export function LiveRoundRecovery({
  sessionId,
  roundId,
  credential,
  invalidated,
}: {
  sessionId: string;
  roundId: string;
  credential: string;
  invalidated: boolean;
}) {
  const { locale } = useLocale();
  const copy = liveRecoveryCopy[locale];
  const heading = useId();
  const [read, setRead] = useState<RecoveryRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = read?.credential === credential ? read : null;
  const evidence = current && "evidence" in current ? current.evidence : null;
  const measured = !invalidated && evidence?.status === "measured" ? evidence : null;
  const recoveredShare = measured ? measured.recovered / measured.initiallyIncorrectWithBoth : 0;
  const stillIncorrect = measured ? measured.initiallyIncorrectWithBoth - measured.recovered : 0;
  const number = (value: number) => formatNumber(locale, value);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({
      clientCapabilities: JSON.stringify(currentRoundClientCapabilities()),
    });
    void apiFetch<unknown>(`/v1/sessions/${sessionId}/rounds/${roundId}/live-recovery?${query}`, {
      headers: { authorization: `Bearer ${credential}` },
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => {
        if (controller.signal.aborted) return;
        const { evidence } = LiveRecoveryResponseSchema.parse(response);
        setRead({ credential, evidence });
      })
      .catch(() => {
        if (!controller.signal.aborted) setRead({ credential, error: true });
      });
    return () => controller.abort();
  }, [sessionId, roundId, credential, attempt]);

  return (
    <section aria-labelledby={heading} className={styles.card} lang={locale}>
      <h2 id={heading}>{copy.title}</h2>
      <div aria-live="polite">
        {!current ? <p>{copy.loading}</p> : null}
        {current && "error" in current ? (
          <div>
            <p>{copy.loadFailed}</p>
            <button
              className="button-quiet small-button"
              type="button"
              onClick={() => {
                setRead(null);
                setAttempt((previous) => previous + 1);
              }}
            >
              {copy.retry}
            </button>
          </div>
        ) : null}
        {measured ? (
          <>
            <div className={styles.outcome}>
              <p className={styles.readout}>
                {copy.recoveredOf
                  .replace("{recovered}", number(measured.recovered))
                  .replace("{eligible}", number(measured.initiallyIncorrectWithBoth))}
              </p>
              <span>
                {formatNumber(locale, recoveredShare, {
                  style: "percent",
                  maximumFractionDigits: 1,
                })}
              </span>
            </div>
            <div aria-hidden="true" className={styles.track}>
              <div className={styles.fill} style={{ inlineSize: `${recoveredShare * 100}%` }} />
            </div>
            <p>{copy.stillIncorrect.replace("{count}", number(stillIncorrect))}</p>
            <p className="muted">{copy.pairedDefinition}</p>
            <p className="muted">{copy.interpretation}</p>
            {stillIncorrect > 0 ? <p>{copy.nextAction}</p> : null}
          </>
        ) : null}
        {!invalidated && evidence?.status === "withheld" ? (
          <p>{copy.withheld.replace("{minimum}", number(LIVE_RECOVERY_MIN_PAIRED_RESPONSES))}</p>
        ) : null}
        {evidence && (invalidated || evidence.status === "unavailable") ? (
          <p>{copy.unavailable}</p>
        ) : null}
      </div>
      {evidence?.diagnosticPrompt ? (
        <details className={styles.detail}>
          <summary>{copy.reviewDiagnostic}</summary>
          <p>
            <strong>{copy.diagnostic}</strong>
          </p>
          <p lang="">{evidence.diagnosticPrompt}</p>
          {evidence.diagnosticExplanation ? <p lang="">{evidence.diagnosticExplanation}</p> : null}
        </details>
      ) : null}
    </section>
  );
}
