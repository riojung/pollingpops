"use client";

import Link from "next/link";
import { CompetitionDashboard } from "../../../components/competition-dashboard";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  EventEnvelope,
  HostAction,
  InterventionType,
  RecoveryPackCardSelection,
  RoundCohostUnavailableReason,
  RoundStaffAvailability,
  SessionStaffCredential,
  SessionSnapshot,
} from "@openround/contracts";
import {
  currentRoundClientCapabilities,
  ROUND_CLIENT_UPDATE_MESSAGE,
  RoundCohostUnavailableReasonSchema,
  RoundStaffAvailabilitySchema,
} from "@openround/contracts";
import { Brand, creatorLandingHref } from "../../../components/brand";
import {
  AudiencePanel,
  enqueueAudienceRealtimeUpdate,
  type AudienceRealtimeBatch,
} from "../../../components/audience-panel";
import { ExperiencePreferences } from "../../../components/experience-preferences";
import { Countdown } from "../../../components/countdown";
import {
  HostCommandBar,
  HostStage,
  RecoveryCompass,
} from "../../../components/host-command-center";
import { JoinAccess } from "../../../components/join-access";
import { LiveRoundRecovery } from "../../../components/live-round-recovery";
import {
  deliveryPrimaryCopy,
  deliveryInterventionLabel,
  localizeDeliveryMessage,
} from "../../../lib/i18n/delivery-primary-copy";
import { useLocale } from "../../../components/locale-provider";
import { confidenceControlCopy } from "../../../lib/i18n/confidence-control-copy";
import { hostStaffCopy, type HostStaffCopyKey } from "../../../lib/i18n/host-staff-copy";
import { ParticipantIdentity } from "../../../components/participant-avatar";
import { QuestionMedia } from "../../../components/question-media";
import {
  RecoveryPackCardPicker,
  RecoveryPackLiveCardView,
} from "../../../components/recovery-pack-live-card";
import { ResponseDistributionView } from "../../../components/response-distribution";
import type { ResultChartView } from "../../../components/choice-response-chart";
import { TextModerationPanel } from "../../../components/text-moderation-panel";
import { TextLiveResults } from "../../../components/text-live-results";
import { isTextQuestion } from "../../../lib/text-response";
import { QnaPanel } from "../../../components/qna-panel";
import { apiFetch, ApiClientError, humanError } from "../../../lib/api";
import { contextualHelpHref } from "../../../lib/contextual-help-links";
import {
  createHostCredentialRecovery,
  readHostCredential,
} from "../../../lib/host-credential-recovery";
import {
  audienceContextKey,
  createAudienceRealtimeReceipt,
  createRealtimeClient,
  withRealtimeReceipt,
} from "../../../lib/realtime";
import {
  createAckRecoveryController,
  HOST_ACK_CHECKING_MESSAGE,
  HOST_ACK_TIMEOUT_MESSAGE,
} from "../../../lib/realtime-mutation-recovery";
import { experienceThemeStyle, experienceColorScheme } from "../../../lib/theme";
import { clientUuid } from "../../../lib/uuid";
import { startModalInitialFocus } from "../../../lib/modal-initial-focus";
import { createHostCommandController, type HostPhaseCommand } from "../../../lib/host-phase";
import {
  getLegacyPhaseActions,
  getLegacyRecoveryActions,
  type LegacyHostCommand,
} from "../../../lib/legacy-host-phase";

import styles from "./host-workspace.module.css";
import liveTheme from "../../../components/round-live-theme.module.css";

type Ack<T> = { data?: T; error?: { code: string; message: string } };
type StaffAction = "cohost" | "embed" | "presenter" | "revoke";
type StaffRead = {
  sessionId: string;
  data: {
    credentials: SessionStaffCredential[];
    availability: RoundStaffAvailability;
    legacyAvailability: boolean;
  } | null;
};
const STAFF_ERROR_KEYS = {
  cohost: "Could not create the cohost link.",
  embed: "Could not create the secure embed link.",
  presenter: "Could not open the presenter view.",
  revoke: "Could not revoke this staff credential.",
} as const;
const COHOST_REASON_COPY = {
  room_coverage: "This Round was started without cohost access.",
  operator_policy: "Cohost links are disabled for this workspace by your Polling Pops operator.",
  plan_limit: "This workspace's current plan doesn't include cohost links.",
} as const satisfies Record<RoundCohostUnavailableReason, HostStaffCopyKey>;
const EMBED_ORIGINS_REQUIRED =
  "Ask a workspace owner to add at least one HTTPS embed origin in Account settings, then create a new embed link.";
const STAFF_AVAILABILITY_UNKNOWN = "Round staff availability couldn't be checked.";

const ACK_TIMEOUT_MS = 10_000;
const SYNC_GRACE_MS = 5_000;

const HOST_PHASE_MESSAGE_KEYS = {
  Lobby: "live.host.phase.lobby",
  "Question open": "live.host.phase.questionOpen",
  "Recheck open": "live.host.phase.recheckOpen",
  Paused: "live.host.phase.paused",
  Diagnose: "live.host.phase.diagnose",
  "Recheck locked": "live.host.phase.recheckLocked",
  "Recheck evidence": "live.host.phase.recheckEvidence",
  "Verify recovery": "live.host.phase.verifyRecovery",
  "Choose the next step": "live.host.phase.chooseNext",
  "Intervention in progress": "live.host.phase.intervention",
  Standings: "live.host.phase.standings",
  Complete: "live.host.phase.complete",
} as const;

const LEGACY_COMMAND_MESSAGE_KEYS = {
  "Start round": "live.host.command.startRound",
  "Lock answers": "live.host.command.lockAnswers",
  Pause: "live.host.command.pause",
  Resume: "live.host.command.resume",
  "Reveal answer": "live.host.command.revealAnswer",
  "Show standings": "live.host.command.showStandings",
  "Continue after recheck": "live.host.command.continueAfterRecheck",
  "Finish round": "live.host.command.finishRound",
  "Finish intervention": "live.host.command.finishIntervention",
  "Start peer discussion": "live.host.command.startDiscussion",
  "Work an example": "live.host.command.example",
  "Open linked recheck": "live.host.command.openLinkedRecheck",
  "Recheck by revote": "live.host.command.recheckByRevote",
} as const;

export default function HostPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const { locale, t } = useLocale();
  const copy = deliveryPrimaryCopy(locale);
  const staffCopy = hostStaffCopy(locale);
  const confidenceCopy = confidenceControlCopy[locale];
  const socket = useMemo(createRealtimeClient, []);
  const numberFormatter = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const snapshotRef = useRef<SessionSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [commandPending, setCommandPending] = useState(false);
  const [responseChart, setResponseChart] = useState<ResultChartView>("bars");
  const [pendingConfidence, setPendingConfidence] = useState<boolean | null>(null);
  const [staffPending, setStaffPending] = useState(false);
  const [presenterPending, setPresenterPending] = useState(false);
  const staffWriteLock = useRef(false);
  const presenterWriteLock = useRef(false);
  const [presenterOperation, setPresenterOperation] = useState<"presenter" | "embed" | null>(null);
  const [pendingStaffCredentialId, setPendingStaffCredentialId] = useState<string | null>(null);
  const [staffActionError, setStaffActionError] = useState<{
    action: StaffAction;
    credentialId?: string;
    message?: HostStaffCopyKey;
    detail?: string;
  } | null>(null);
  const [staffNotice, setStaffNotice] = useState<"Staff access revoked." | null>(null);
  const [error, setError] = useState("");
  const errorView = localizeDeliveryMessage(locale, error);
  const [reportId, setReportId] = useState("");
  const [mediaCredential, setMediaCredential] = useState("");
  const [textReadAuthorized, setTextReadAuthorized] = useState(false);
  const [textReadEpoch, setTextReadEpoch] = useState(0);
  const [qnaRevision, setQnaRevision] = useState(0);
  const [audienceSyncRevision, setAudienceSyncRevision] = useState(0);
  const [audienceRealtimeBatch, setAudienceRealtimeBatch] = useState<AudienceRealtimeBatch | null>(
    null,
  );
  const audiencePanelKey = useMemo(
    () => (mediaCredential ? `${sessionId}:moderator:${clientUuid()}` : `${sessionId}:moderator`),
    [mediaCredential, sessionId],
  );
  const [staffRead, setStaffRead] = useState<StaffRead | null>(null);
  const [staffRefreshing, setStaffRefreshing] = useState(false);
  const staffReadRequest = useRef<AbortController | null>(null);
  const activeSession = useRef(sessionId);
  activeSession.current = sessionId;
  const cohostDenialVersion = useRef(0);
  const [cohostDenial, setCohostDenial] = useState<{
    sessionId: string;
    reason: RoundCohostUnavailableReason;
    version: number;
  } | null>(null);
  const [cohostLabel, setCohostLabel] = useState("");
  const [cohostLink, setCohostLink] = useState("");
  const [embedLink, setEmbedLink] = useState("");
  const [embedCopyStatus, setEmbedCopyStatus] = useState<HostStaffCopyKey | null>(null);
  const [cohostCopyStatus, setCohostCopyStatus] = useState<HostStaffCopyKey | null>(null);
  const currentStaff = staffRead?.sessionId === sessionId ? staffRead : null;
  const staffData = currentStaff?.data;
  const staffAvailability = staffData?.availability;
  const staffCredentials = staffData?.credentials ?? [];
  const cohostDenied = cohostDenial?.sessionId === sessionId ? cohostDenial.reason : undefined;
  const cohostingAvailable = staffAvailability?.cohosting === true && !cohostDenied;
  const cohostReason = cohostDenied ?? staffAvailability?.cohostingUnavailableReason;
  const embedNeedsOrigins = staffAvailability?.embedOriginsConfigured === false;
  const embedNotice = embedNeedsOrigins
    ? EMBED_ORIGINS_REQUIRED
    : staffData?.legacyAvailability === false &&
        staffAvailability?.embedOriginsConfigured === undefined
      ? STAFF_AVAILABILITY_UNKNOWN
      : undefined;
  const [creatorHref, setCreatorHref] = useState<ReturnType<typeof creatorLandingHref> | null>(
    null,
  );
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [audienceTab, setAudienceTab] = useState<"participants" | "pulse" | "qna" | "chat">(
    "participants",
  );
  const audienceButtonRef = useRef<HTMLButtonElement>(null);
  const audienceDrawerRef = useRef<HTMLDivElement>(null);
  const audienceCloseRef = useRef<HTMLButtonElement>(null);
  const syncHostRef = useRef<() => void>(() => undefined);
  const commandRecoveryRef = useRef<ReturnType<typeof createAckRecoveryController<null>> | null>(
    null,
  );
  const recoverHostCredentialRef = useRef<
    ((error: NonNullable<Ack<unknown>["error"]>, rejectedToken: string) => Promise<boolean>) | null
  >(null);

  if (!commandRecoveryRef.current) {
    commandRecoveryRef.current = createAckRecoveryController({
      acknowledgementTimeoutMs: ACK_TIMEOUT_MS,
      reconciliationTimeoutMs: SYNC_GRACE_MS,
      onPendingChange: (pending) => {
        setCommandPending(pending);
        if (!pending) setPendingConfidence(null);
      },
      onReconciliationRequested: () => {
        setError(HOST_ACK_CHECKING_MESSAGE);
        syncHostRef.current();
      },
      onExpired: () => setError(HOST_ACK_TIMEOUT_MESSAGE),
    });
  }

  function clearPendingCommand(commandId?: string) {
    return Boolean(commandRecoveryRef.current?.settle(commandId));
  }

  const applySnapshot = useCallback((incoming: SessionSnapshot) => {
    if (incoming.sessionId !== activeSession.current) return false;
    const current = snapshotRef.current;
    const sameSession = current?.sessionId === incoming.sessionId;
    if (sameSession && incoming.version < current.version) return false;
    // A late snapshot must not re-expose counts withdrawn after a participant removal.
    const keepInvalidated =
      sameSession &&
      current.roundId === incoming.roundId &&
      current.liveRecoveryInvalidated &&
      !incoming.liveRecoveryInvalidated;
    const next: SessionSnapshot = keepInvalidated
      ? { ...incoming, liveRecoveryInvalidated: true }
      : incoming;
    snapshotRef.current = next;
    setSnapshot(next);
    return true;
  }, []);

  useEffect(() => {
    let disposed = false;
    let activeHostToken = "";
    let sync: () => void = () => undefined;
    const credential = readHostCredential(sessionStorage, sessionId, window.location.hash, () =>
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`),
    );
    const recovery = createHostCredentialRecovery(sessionStorage, sessionId);

    const missingCredentialMessage =
      "This tab does not have a host credential. Sign in as a workspace owner or editor, or open the original host link.";

    const requestControlPass = async () => {
      const { token } = await apiFetch<{ token: string }>(
        `/v1/sessions/${sessionId}/control-pass`,
        {
          method: "POST",
          body: "{}",
        },
      );
      if (disposed) return null;
      recovery.save(token);
      activeHostToken = token;
      setMediaCredential(token);
      return token;
    };

    const setControlPassError = (caught: unknown) => {
      if (disposed) return;
      setError(
        (caught as { status?: number }).status === 401
          ? missingCredentialMessage
          : humanError(caught),
      );
    };

    const recoverHostCredential = async (
      syncError: NonNullable<Ack<unknown>["error"]>,
      rejectedToken: string,
    ) => {
      if (disposed || rejectedToken !== activeHostToken) return false;
      setTextReadAuthorized(false);
      setTextReadEpoch((current) => current + 1);
      if (credential.kind === "cohost") {
        setError(syncError.message);
        return false;
      }
      if (!recovery.claim(syncError.code, rejectedToken)) {
        setError(syncError.message);
        return false;
      }
      try {
        const token = await requestControlPass();
        if (!token) return false;
        sync();
        return true;
      } catch (caught) {
        setControlPassError(caught);
        return false;
      }
    };
    recoverHostCredentialRef.current = recoverHostCredential;

    const connect = (hostToken: string) => {
      if (disposed) return;
      activeHostToken = hostToken;
      setMediaCredential(hostToken);
      sync = () => {
        const attemptedToken = activeHostToken;
        socket.emit(
          "sync.request",
          {
            sessionId,
            role: "host",
            clientCapabilities: currentRoundClientCapabilities(),
            hostToken: attemptedToken,
            lastSeq: snapshotRef.current?.seq ?? 0,
          },
          (response: Ack<{ snapshot: SessionSnapshot }>) => {
            if (disposed || attemptedToken !== activeHostToken) return;
            if (response.error) {
              void recoverHostCredential(response.error, attemptedToken);
              return;
            }
            if (response.data) {
              recovery.succeeded();
              setTextReadAuthorized(socket.connected);
              setQnaRevision((current) => current + 1);
              if (!commandRecoveryRef.current?.current()) setError("");
              applySnapshot(response.data.snapshot);
            }
          },
        );
      };
      const update = withRealtimeReceipt(
        (envelope: EventEnvelope<{ snapshot: SessionSnapshot; reportId?: string }>) => {
          const previous = snapshotRef.current;
          if (envelope.sessionId === activeSession.current && envelope.payload.reportId)
            setReportId(envelope.payload.reportId);
          if (!applySnapshot(envelope.payload.snapshot)) return;
          if (
            envelope.type === "lobby.updated" ||
            audienceContextKey(envelope.payload.snapshot) !== audienceContextKey(previous)
          ) {
            setAudienceSyncRevision((current) => current + 1);
          }
          if (envelope.type === "response.moderated") setTextReadEpoch((current) => current + 1);
        },
      );
      const qnaUpdate = withRealtimeReceipt(() => setQnaRevision((current) => current + 1));
      const audienceUpdate = createAudienceRealtimeReceipt((gap, envelope) => {
        setAudienceRealtimeBatch((current) =>
          enqueueAudienceRealtimeUpdate(current, { gap, envelope }),
        );
        if (envelope.type.startsWith("qna.")) setQnaRevision((current) => current + 1);
      });
      socket.on("connect", () => {
        setTextReadAuthorized(false);
        setConnected(true);
        if (!commandRecoveryRef.current?.current()) setError("");
        setAudienceSyncRevision((current) => current + 1);
        sync();
      });
      socket.on("disconnect", () => {
        setConnected(false);
        setTextReadAuthorized(false);
        setTextReadEpoch((current) => current + 1);
      });
      for (const event of [
        "lobby.updated",
        "question.open",
        "question.locked",
        "question.reveal",
        "checkpoint.insight",
        "intervention.updated",
        "recheck.open",
        "leaderboard.updated",
        "game.finished",
        "session.snapshot",
        "response.moderated",
      ])
        socket.on(event, update);
      for (const event of [
        "qna.question.created",
        "qna.question.updated",
        "qna.reply.created",
        "qna.reply.updated",
        "qna.vote.updated",
        "qna.settings.updated",
        "qna.spotlight.updated",
      ])
        socket.on(event, qnaUpdate);
      for (const event of [
        "audience.settings.updated",
        "audience.signal.updated",
        "audience.summary.updated",
        "chat.message.created",
        "chat.message.updated",
        "chat.message.removed",
        "chat.message.pinned",
        "chat.reaction.updated",
        "audience.moderation.updated",
        "audience.event",
      ])
        socket.on(event, audienceUpdate);
      syncHostRef.current = sync;
      socket.on("client.update.required", () => setError(ROUND_CLIENT_UPDATE_MESSAGE));
      socket.connect();
    };

    const existingToken = credential.token;
    if (existingToken) {
      connect(existingToken);
    } else {
      void requestControlPass()
        .then((token) => {
          if (token) connect(token);
        })
        .catch(setControlPassError);
    }

    return () => {
      disposed = true;
      commandRecoveryRef.current?.dispose();
      syncHostRef.current = () => undefined;
      if (recoverHostCredentialRef.current === recoverHostCredential) {
        recoverHostCredentialRef.current = null;
      }
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [applySnapshot, sessionId, socket]);

  const loadStaff = useCallback(async () => {
    if (activeSession.current !== sessionId) return;
    staffReadRequest.current?.abort();
    const request = new AbortController();
    staffReadRequest.current = request;
    const { signal } = request;
    // Only a read started after a denial can clear it.
    const denialVersionAtRead = cohostDenialVersion.current;
    setStaffRefreshing(true);
    try {
      const response = await apiFetch<{
        credentials: SessionStaffCredential[];
        availability?: unknown;
      }>(`/v1/sessions/${sessionId}/staff`, { signal });
      const legacyAvailability = response.availability === undefined;
      let availability = RoundStaffAvailabilitySchema.safeParse(response.availability).data ?? {};
      if (legacyAvailability) {
        // Older servers expose only the room entitlement; it cannot explain a denial.
        const room = await apiFetch<{ entitlements: { cohosting?: boolean } }>(
          `/v1/sessions/${sessionId}/entitlements`,
          { signal },
        ).catch(() => null);
        if (typeof room?.entitlements?.cohosting === "boolean") {
          availability = { cohosting: room.entitlements.cohosting };
        }
      }
      if (!signal.aborted && activeSession.current === sessionId) {
        setStaffRead({
          sessionId,
          data: { credentials: response.credentials, availability, legacyAvailability },
        });
        if (availability.cohosting !== undefined) {
          setCohostDenial((current) =>
            current?.sessionId === sessionId && current.version <= denialVersionAtRead
              ? null
              : current,
          );
        }
        if (availability.embedOriginsConfigured === true) {
          setStaffActionError((current) =>
            current?.action === "embed" && current.message === EMBED_ORIGINS_REQUIRED
              ? null
              : current,
          );
        }
      }
    } catch (caught) {
      if (signal.aborted || activeSession.current !== sessionId) return;
      const transient =
        !(caught instanceof ApiClientError) || caught.status >= 500 || caught.status === 429;
      setStaffRead(transient ? { sessionId, data: null } : null);
    } finally {
      if (!signal.aborted && activeSession.current === sessionId) setStaffRefreshing(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void loadStaff();
    return () => staffReadRequest.current?.abort();
  }, [loadStaff]);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    apiFetch<{ productFeatures?: { workspaceShell?: boolean } }>("/v1/auth/me", { signal })
      .then(({ productFeatures }) => {
        if (signal.aborted) return;
        setCreatorHref(
          creatorLandingHref({ workspaceShell: productFeatures?.workspaceShell === true }),
        );
      })
      .catch(() => {
        if (!signal.aborted) setCreatorHref(null);
      });
    return () => request.abort();
  }, [sessionId]);

  useEffect(() => {
    if (!audienceOpen) return;
    const cancelInitialFocus = startModalInitialFocus({
      dialog: () => audienceDrawerRef.current,
      target: () => audienceCloseRef.current,
    });
    const manageDrawerFocus = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setAudienceOpen(false);
        window.requestAnimationFrame(() => audienceButtonRef.current?.focus());
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [
        ...(audienceDrawerRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
        ) ?? []),
      ].filter((element) => element.offsetParent !== null);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (!audienceDrawerRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", manageDrawerFocus);
    return () => {
      cancelInitialFocus();
      window.removeEventListener("keydown", manageDrawerFocus);
    };
  }, [audienceOpen]);

  useEffect(() => {
    if (snapshot?.phase !== "finished" || reportId) return;
    apiFetch<{ report: { id: string } }>(`/v1/sessions/${sessionId}/report`)
      .then(({ report }) => setReportId(report.id))
      .catch(() => undefined);
  }, [reportId, sessionId, snapshot?.phase]);

  function command(
    action: HostAction,
    options: {
      participantId?: string;
      interventionType?: InterventionType;
      recheckMode?: "linked" | "revote";
      recoveryPackCard?: RecoveryPackCardSelection;
      answerId?: string;
      responseStatus?: "approved" | "removed";
      confidenceEnabled?: boolean;
    } = {},
  ) {
    if (!snapshot || commandPending) return;
    if (!connected) {
      setError("Wait for the connection to recover before using host controls.");
      return;
    }
    const hostToken = mediaCredential;
    if (!hostToken) return;
    setError("");
    const commandId = clientUuid();
    if (!commandRecoveryRef.current?.begin(commandId, null)) return;
    setPendingConfidence(action === "confidence.set" ? (options.confidenceEnabled ?? null) : null);
    socket.emit(
      "host.command",
      {
        sessionId,
        hostToken,
        commandId,
        expectedVersion: snapshot.version,
        clientCapabilities: currentRoundClientCapabilities(),
        action,
        ...options,
      },
      (response: Ack<{ snapshot: SessionSnapshot }>) => {
        if (!clearPendingCommand(commandId)) return;
        if (response.error) {
          if (response.error.code === "UNAUTHORIZED" && recoverHostCredentialRef.current) {
            void recoverHostCredentialRef.current(response.error, hostToken);
            return;
          }
          setError(response.error.message);
          socket.emit(
            "sync.request",
            {
              sessionId,
              role: "host",
              hostToken,
              lastSeq: snapshotRef.current?.seq ?? 0,
              clientCapabilities: currentRoundClientCapabilities(),
            },
            (sync: Ack<{ snapshot: SessionSnapshot }>) => {
              if (sync.data) applySnapshot(sync.data.snapshot);
            },
          );
        } else if (response.data) {
          applySnapshot(response.data.snapshot);
        } else {
          setError(HOST_ACK_TIMEOUT_MESSAGE);
          syncHostRef.current();
        }
      },
    );
  }

  async function presenterAccess(requireEmbedPolicy: boolean) {
    let token = sessionStorage.getItem(`openround:presenter:${sessionId}`);
    let embedPolicyKey = sessionStorage.getItem(`openround:presenter-policy:${sessionId}`);
    let embedAllowedOrigins: string[];
    try {
      embedAllowedOrigins = JSON.parse(
        sessionStorage.getItem(`openround:presenter-origins:${sessionId}`) ?? "[]",
      ) as string[];
    } catch {
      embedAllowedOrigins = [];
    }
    if (!token || requireEmbedPolicy) {
      const created = await apiFetch<{
        token: string;
        credential: SessionStaffCredential;
        embedPolicyKey?: string;
        embedAllowedOrigins?: string[];
      }>(`/v1/sessions/${sessionId}/staff`, {
        method: "POST",
        body: JSON.stringify({
          role: "presenter",
          label: staffCopy(requireEmbedPolicy ? "Secure presenter embed" : "Presenter popout"),
        }),
      });
      token = created.token;
      embedPolicyKey = created.embedPolicyKey ?? null;
      embedAllowedOrigins = created.embedAllowedOrigins ?? [];
      sessionStorage.setItem(`openround:presenter:${sessionId}`, token);
      if (embedPolicyKey) {
        sessionStorage.setItem(`openround:presenter-policy:${sessionId}`, embedPolicyKey);
        sessionStorage.setItem(
          `openround:presenter-origins:${sessionId}`,
          JSON.stringify(embedAllowedOrigins),
        );
      }
      await loadStaff();
    }
    return { token, embedPolicyKey, embedAllowedOrigins };
  }

  async function presenter() {
    if (presenterWriteLock.current) return;
    presenterWriteLock.current = true;
    setStaffActionError(null);
    setPresenterOperation("presenter");
    setPresenterPending(true);
    try {
      await presenterAccess(false);
      window.open(
        `/present/${sessionId}`,
        `openround-presenter-${sessionId}`,
        "popup,width=1440,height=900",
      );
    } catch (caught) {
      setStaffFailure("presenter", caught);
    } finally {
      presenterWriteLock.current = false;
      setPresenterOperation(null);
      setPresenterPending(false);
    }
  }

  async function createEmbedLink() {
    if (presenterWriteLock.current || !staffData || embedNotice) return;
    presenterWriteLock.current = true;
    setStaffActionError(null);
    setEmbedCopyStatus(null);
    setPresenterOperation("embed");
    setPresenterPending(true);
    try {
      const access = await presenterAccess(true);
      if (!access.embedPolicyKey) {
        setStaffActionError({
          action: "embed",
          message: "A secure embed policy could not be created.",
        });
        return;
      }
      if (access.embedAllowedOrigins.length === 0) {
        setStaffActionError({
          action: "embed",
          message: EMBED_ORIGINS_REQUIRED,
        });
        return;
      }
      const url = new URL(
        `/embed/present/${sessionId}/${access.embedPolicyKey}`,
        window.location.origin,
      );
      url.hash = new URLSearchParams({ credential: access.token }).toString();
      setEmbedLink(url.toString());
    } catch (caught) {
      setStaffFailure("embed", caught);
    } finally {
      presenterWriteLock.current = false;
      setPresenterOperation(null);
      setPresenterPending(false);
    }
  }

  async function copyStaffLink(kind: "embed" | "cohost") {
    const link = kind === "embed" ? embedLink : cohostLink;
    const setStatus = kind === "embed" ? setEmbedCopyStatus : setCohostCopyStatus;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setStatus(kind === "embed" ? "Secure embed link copied." : "Cohost link copied.");
    } catch {
      setStatus("Copy was blocked. Select and copy the shown link.");
    }
  }

  async function createCohost() {
    if (staffWriteLock.current || !cohostingAvailable) return;
    staffWriteLock.current = true;
    setStaffActionError(null);
    setStaffNotice(null);
    setCohostCopyStatus(null);
    setPendingStaffCredentialId(null);
    setStaffPending(true);
    try {
      const created = await apiFetch<{ token: string; credential: SessionStaffCredential }>(
        `/v1/sessions/${sessionId}/staff`,
        {
          method: "POST",
          body: JSON.stringify({
            role: "cohost",
            label: cohostLabel.trim() || staffCopy("Cohost"),
            expiresInMinutes: 240,
          }),
        },
      );
      const url = new URL(`/host/${sessionId}`, window.location.origin);
      url.hash = new URLSearchParams({ cohost: created.token }).toString();
      setCohostLink(url.toString());
      setCohostLabel("");
      await loadStaff();
    } catch (caught) {
      if (activeSession.current !== sessionId) return;
      const reason =
        caught instanceof ApiClientError && caught.code === "ENTITLEMENT_LIMIT"
          ? RoundCohostUnavailableReasonSchema.safeParse(caught.details?.cohostingUnavailableReason)
              .data
          : undefined;
      if (reason) setCohostDenial({ sessionId, reason, version: ++cohostDenialVersion.current });
      else setStaffFailure("cohost", caught);
    } finally {
      staffWriteLock.current = false;
      setStaffPending(false);
    }
  }

  async function revokeStaff(credentialId: string) {
    if (staffWriteLock.current) return;
    staffWriteLock.current = true;
    setStaffActionError(null);
    setStaffNotice(null);
    setPendingStaffCredentialId(credentialId);
    setStaffPending(true);
    try {
      await apiFetch(`/v1/sessions/${sessionId}/staff/${credentialId}`, { method: "DELETE" });
      setStaffNotice("Staff access revoked.");
      await loadStaff();
    } catch (caught) {
      setStaffFailure("revoke", caught, credentialId);
    } finally {
      staffWriteLock.current = false;
      setPendingStaffCredentialId(null);
      setStaffPending(false);
    }
  }

  function setStaffFailure(action: StaffAction, caught: unknown, credentialId?: string) {
    setStaffActionError({
      action,
      credentialId,
      ...(caught instanceof Error ? { detail: caught.message } : {}),
    });
  }

  function staffError(action: StaffAction) {
    if (staffActionError?.action !== action) return null;
    return (
      <p className="error" id={`staff-${action}-error`} lang={locale} role="alert">
        {staffCopy(staffActionError.message ?? STAFF_ERROR_KEYS[action])}
        {staffActionError.detail ? (
          <>
            {" "}
            {staffCopy("Service message")}: <span lang="en-CA">{staffActionError.detail}</span>
          </>
        ) : null}
      </p>
    );
  }

  function sendHostPhaseCommand(item: HostPhaseCommand) {
    command(item.action, {
      ...(item.interventionType ? { interventionType: item.interventionType } : {}),
      ...(item.recheckMode ? { recheckMode: item.recheckMode } : {}),
    });
  }
  const phaseController = snapshot
    ? createHostCommandController({
        getSnapshot: () => snapshot,
        execute: sendHostPhaseCommand,
      })
    : null;
  const phaseView = phaseController?.view() ?? null;
  const phaseMessageKey = phaseView
    ? HOST_PHASE_MESSAGE_KEYS[phaseView.phaseLabel as keyof typeof HOST_PHASE_MESSAGE_KEYS]
    : undefined;
  const localizedPhaseLabel = phaseMessageKey ? t(phaseMessageKey) : phaseView?.phaseLabel;
  function runPhaseCommand(item: HostPhaseCommand) {
    phaseController?.execute(item);
  }
  function runLegacyCommand(item: LegacyHostCommand) {
    sendHostPhaseCommand(item);
  }
  const uxBeta = snapshot?.uxBeta === true;
  const standingsStage =
    snapshot?.phase === "finished" ||
    (snapshot?.phase === "leaderboard" &&
      snapshot.roundKind === "main" &&
      Boolean(
        snapshot.competitionStandings || snapshot.settings.resultVisibility === "leaderboard",
      ));
  const legacyPhaseActions = snapshot ? getLegacyPhaseActions(snapshot) : [];
  const legacyRecoveryActions = snapshot ? getLegacyRecoveryActions(snapshot) : [];
  const legacyCommandLabel = (item: LegacyHostCommand) => {
    const messageKey =
      LEGACY_COMMAND_MESSAGE_KEYS[item.label as keyof typeof LEGACY_COMMAND_MESSAGE_KEYS];
    return (
      <span lang={messageKey ? locale : "en-CA"}>{messageKey ? t(messageKey) : item.label}</span>
    );
  };

  const pendingConfidenceValue = commandPending ? pendingConfidence : null;
  const inheritedConfidence =
    pendingConfidenceValue === null &&
    snapshot?.settings.confidenceEnabled === undefined &&
    !snapshot?.question;
  const confidenceControl = snapshot ? (
    <div className="host-confidence-control" lang={locale}>
      <label htmlFor="live-confidence-enabled" title={confidenceCopy.help}>
        <input
          aria-label={confidenceCopy.label}
          aria-checked={inheritedConfidence ? "mixed" : undefined}
          aria-describedby="live-confidence-help"
          checked={
            pendingConfidenceValue ??
            snapshot.settings.confidenceEnabled ??
            (snapshot.question ? (snapshot.question.confidence ?? "off") !== "off" : true)
          }
          disabled={commandPending || !connected || snapshot.phase === "finished"}
          id="live-confidence-enabled"
          onChange={(event) =>
            command("confidence.set", { confidenceEnabled: event.target.checked })
          }
          ref={(input) => {
            if (input) input.indeterminate = inheritedConfidence;
          }}
          type="checkbox"
        />
        <span>{confidenceCopy.shortLabel}</span>
      </label>
      <span className="sr-only" id="live-confidence-help">
        {confidenceCopy.help}
        {inheritedConfidence ? ` ${confidenceCopy.inherited}` : ""}
      </span>
    </div>
  ) : null;

  return (
    <div
      className={`live-shell ${styles.shell} ${liveTheme.shell}`}
      data-corners={snapshot?.experienceTheme.tokens.corners}
      data-motion={snapshot?.experienceTheme.motion}
      data-pattern={snapshot?.experienceTheme.tokens.pattern}
      data-typography={snapshot?.experienceTheme.tokens.typography}
      data-ux-beta={uxBeta}
      data-workspace-color-mode={snapshot?.brandTheme?.colorMode}
      data-experience-color-scheme={experienceColorScheme(snapshot?.experienceTheme)}
      style={experienceThemeStyle(snapshot?.experienceTheme)}
    >
      <header className={`shell live-topbar ${styles.topbar}`} inert={audienceOpen}>
        <span lang="">
          <Brand href={creatorHref ?? "/"} inverted name={snapshot?.brandTheme?.organizationName} />
        </span>
        <div className="button-row">
          <ExperiencePreferences />
          <a
            className="button-quiet small-button"
            href={creatorHref ? contextualHelpHref("live") : "/resources/guides/hosting-and-qr"}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t("workspace.help")} <span aria-hidden="true">↗</span>
          </a>
          <span className="connection" data-connected={connected} lang={locale} role="status">
            <span className="connection-dot" aria-hidden="true" />
            {connected ? t("live.common.connected") : copy("Reconnecting…")}
          </span>
          <button
            aria-describedby={
              staffActionError?.action === "presenter" ? "staff-presenter-error" : undefined
            }
            className="button-quiet small-button round-presenter-button"
            aria-label={
              presenterOperation === "presenter"
                ? staffCopy("Opening presenter view…")
                : copy("Presenter view")
            }
            disabled={presenterPending}
            lang={locale}
            onClick={() => void presenter()}
            type="button"
          >
            <svg
              aria-hidden="true"
              className="round-presenter-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <rect x="3" y="4" width="18" height="13" rx="2" />
              <path d="M8 21h8M12 17v4M8 9h8M8 12h5" />
            </svg>
            <span className="round-presenter-label">
              {presenterOperation === "presenter"
                ? staffCopy("Opening presenter view…")
                : copy("Presenter view")}
            </span>
          </button>
          {staffError("presenter")}
        </div>
      </header>
      <main
        className={`shell ${styles.workspace}${uxBeta ? " host-command-center" : ""}`}
        id="main"
        inert={audienceOpen}
      >
        <p aria-atomic="true" aria-live="polite" className="sr-only">
          {phaseView ? (
            <>
              <span>{copy("Host phase")}: </span>
              <span lang={phaseMessageKey ? locale : "en-CA"}>{localizedPhaseLabel}</span>.
            </>
          ) : (
            <span>{copy("Connecting host controls.")}</span>
          )}
        </p>
        {error ? (
          <p className="error" lang={locale} role="alert">
            {!errorView.known ? `${copy("Service message")}: ` : ""}
            <span lang={errorView.language}>{errorView.text}</span>
          </p>
        ) : null}
        {!snapshot ? (
          <section className="live-card" lang={locale}>
            <p>{copy("Synchronizing host controls…")}</p>
            <Link href="/library">{t("workspace.nav.library")}</Link>
          </section>
        ) : (
          <>
            {uxBeta ? (
              <section
                aria-label={copy("Room readiness")}
                className={`round-session-summary ${styles.sessionSummary}`}
                lang={locale}
              >
                <div className={styles.roomCode}>
                  <span>{copy("Round code")}</span>
                  <strong>{snapshot.code}</strong>
                </div>
                <div>
                  <span>{copy("progress")}</span>
                  <strong>
                    {snapshot.questionPosition === null || snapshot.questionPosition === undefined
                      ? t("live.host.phase.lobby")
                      : `${numberFormatter.format(snapshot.questionPosition + 1)} / ${numberFormatter.format(snapshot.questionCount)}`}
                  </strong>
                </div>
                <div>
                  <span>{t("live.host.joined")}</span>
                  <strong>{numberFormatter.format(snapshot.participants.length)}</strong>
                </div>
                <div>
                  <span>{t("live.host.answered")}</span>
                  <strong>{numberFormatter.format(snapshot.answerCount)}</strong>
                </div>
              </section>
            ) : null}
            {uxBeta && phaseView ? (
              <HostCommandBar
                compact
                context={
                  <span lang={phaseMessageKey ? locale : "en-CA"}>{localizedPhaseLabel}</span>
                }
                busy={commandPending}
                fallback={
                  reportId ? (
                    <Link className="button" href={`/report/${reportId}`} lang={locale}>
                      {copy("Open report")}
                    </Link>
                  ) : null
                }
                leading={
                  <>
                    {confidenceControl}
                    {snapshot.phase === "lobby" ? (
                      <button
                        className="button-quiet"
                        disabled={commandPending}
                        lang={locale}
                        onClick={() =>
                          command(snapshot.lobbyLocked ? "unlock_lobby" : "lock_lobby")
                        }
                        type="button"
                      >
                        {copy(snapshot.lobbyLocked ? "Unlock lobby" : "Lock lobby")}
                      </button>
                    ) : null}
                  </>
                }
                quickActions={
                  <button
                    aria-controls="host-audience-drawer"
                    aria-expanded={audienceOpen}
                    className="button-quiet"
                    lang={locale}
                    onClick={() => {
                      if (!audienceOpen) setAudienceSyncRevision((current) => current + 1);
                      setAudienceOpen((open) => !open);
                    }}
                    ref={audienceButtonRef}
                    type="button"
                  >
                    {copy("Audience")}
                  </button>
                }
                onCommand={runPhaseCommand}
                phaseView={phaseView}
                primaryDisabled={
                  phaseView.primary?.action === "start" && snapshot.participants.length === 0
                }
                trailing={
                  snapshot.phase !== "lobby" && snapshot.phase !== "finished" ? (
                    <button
                      className="button-danger"
                      disabled={commandPending}
                      lang={locale}
                      onClick={() =>
                        window.confirm(copy("End this session now?")) && command("end")
                      }
                      type="button"
                    >
                      {copy("End")}
                    </button>
                  ) : null
                }
              />
            ) : null}
            <div
              className={`host-grid ${styles.workGrid}${uxBeta ? " host-layout" : ""}`}
              data-phase={snapshot.phase}
              data-results-stage={standingsStage || undefined}
              data-testid="host-session"
            >
              <div className={styles.mainColumn}>
                <HostStage
                  enhanced={uxBeta}
                  className={`${styles.stage}${standingsStage ? ` host-results-stage ${styles.resultsStage}` : ""}`}
                >
                  {snapshot.phase === "lobby" ? (
                    <>
                      <p className="eyebrow" lang={locale}>
                        {copy("Round code")}
                      </p>
                      <h1 className="live-lobby-heading" lang={locale}>
                        {copy("Join this round")}
                      </h1>
                      <div
                        className="session-code"
                        aria-label={`${copy("Round code")} ${snapshot.code.split("").join(" ")}`}
                        lang={locale}
                      >
                        {snapshot.code}
                      </div>
                      <p className="lead" lang={locale}>
                        {copy("Share the code or QR. Start when the room is ready.")}
                      </p>
                      <ul className="roster" aria-label={copy("Participant roster")} lang={locale}>
                        {snapshot.participants.map((participant) => (
                          <li key={participant.id}>
                            <span>
                              <span lang="">
                                <ParticipantIdentity
                                  avatarId={participant.avatarId}
                                  nickname={participant.nickname}
                                />
                              </span>
                              {participant.connected ? "" : ` · ${t("live.audience.offline")}`}
                            </span>
                            <button
                              aria-label={`Remove ${participant.nickname}`}
                              className="roster-kick"
                              disabled={commandPending}
                              onClick={() => command("kick", { participantId: participant.id })}
                              type="button"
                            >
                              {t("live.audience.remove")}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {snapshot.question && !standingsStage ? (
                    <>
                      <div
                        className="page-heading"
                        style={{ alignItems: "center", marginBottom: 18 }}
                      >
                        <span className="status-pill" lang={phaseMessageKey ? locale : "en-CA"}>
                          {localizedPhaseLabel ?? snapshot.phase.replaceAll("_", " ")}
                        </span>
                        {snapshot.phase === "question_open" ? (
                          snapshot.settings.timeMode === "flex" ? (
                            <span className="muted" lang={locale} role="status">
                              {t("live.common.flexOpen")}
                            </span>
                          ) : (
                            <Countdown deadline={snapshot.deadline} />
                          )
                        ) : null}
                      </div>
                      <h1 className="host-question-prompt" lang="">
                        {snapshot.question.prompt}
                      </h1>
                      <QuestionMedia
                        altText={snapshot.question.mediaAlt}
                        credential={mediaCredential}
                        mediaId={snapshot.question.mediaId}
                        sessionId={sessionId}
                      />
                      {snapshot.question.type === "poll" &&
                      (snapshot.question.maxSelections ?? 1) > 1 ? (
                        <p className="muted">
                          {t("live.roundPlay.pollSelectionInstructions", {
                            limit: snapshot.question.maxSelections ?? 1,
                          })}
                        </p>
                      ) : null}
                      {snapshot.question.type === "ranking" ? (
                        <p className="muted">
                          {t("live.ranking.instructions", {
                            count: snapshot.question.rankCount ?? snapshot.question.choices.length,
                            total: snapshot.question.choices.length,
                          })}
                        </p>
                      ) : null}
                      {snapshot.question.choices.length > 0 ? (
                        <div className="answer-grid">
                          {snapshot.question.choices.map((choice, index) => (
                            <div
                              className="answer-button"
                              data-correct={
                                snapshot.correctResponse?.kind === "choice" &&
                                snapshot.correctResponse.choiceIds.includes(choice.id)
                                  ? true
                                  : undefined
                              }
                              key={choice.id}
                            >
                              <span aria-hidden="true">{String.fromCharCode(65 + index)}.</span>{" "}
                              <span lang="">{choice.label}</span>
                            </div>
                          ))}
                        </div>
                      ) : snapshot.question.type === "numeric" ? (
                        <p className="notice" lang={locale}>
                          {copy("Numeric response")}
                          {snapshot.question.unit ? (
                            <>
                              {" "}
                              · <span lang="">{snapshot.question.unit}</span>
                            </>
                          ) : null}
                          {snapshot.correctResponse?.kind === "numeric" ? (
                            <>
                              {" "}
                              · {copy("Accepted value")}:{" "}
                              <span lang="">{snapshot.correctResponse.value}</span>
                            </>
                          ) : null}
                        </p>
                      ) : snapshot.question.rating ? (
                        <p className="notice" lang={locale}>
                          {copy("Rating")} {numberFormatter.format(snapshot.question.rating.min)}–
                          {numberFormatter.format(snapshot.question.rating.max)}:{" "}
                          <span lang="">{snapshot.question.rating.minLabel}</span> →{" "}
                          <span lang="">{snapshot.question.rating.maxLabel}</span>.
                        </p>
                      ) : null}
                      {snapshot.explanation ? (
                        <p className="notice" lang="">
                          {snapshot.explanation}
                        </p>
                      ) : null}
                      {connected &&
                      textReadAuthorized &&
                      mediaCredential &&
                      snapshot.sessionId === sessionId &&
                      snapshot.roundId &&
                      snapshot.roundKind === "linked_recheck" &&
                      (snapshot.phase === "question_reveal" || snapshot.phase === "leaderboard") ? (
                        <LiveRoundRecovery
                          key={`${sessionId}:${snapshot.roundId}`}
                          sessionId={sessionId}
                          roundId={snapshot.roundId}
                          credential={mediaCredential}
                          invalidated={snapshot.liveRecoveryInvalidated === true}
                        />
                      ) : null}
                      {snapshot.phase === "intervention" && snapshot.recoveryPackCard ? (
                        <RecoveryPackLiveCardView card={snapshot.recoveryPackCard} />
                      ) : null}
                    </>
                  ) : null}
                  {snapshot.phase === "finished" ? (
                    <div className={`host-completion-summary ${styles.completion}`}>
                      <div>
                        <p className="eyebrow">{t("live.presenter.roundComplete")}</p>
                        <h1 className="host-complete-heading" lang={locale}>
                          {copy("Results are ready.")}
                        </h1>
                        <p className="lead" lang={locale}>
                          {copy("{count} participants completed this live round.", {
                            count: numberFormatter.format(snapshot.participants.length),
                          })}
                        </p>
                      </div>
                      {reportId ? (
                        !uxBeta ? (
                          <Link className="button" href={`/report/${reportId}`}>
                            {copy("Open report")}
                          </Link>
                        ) : null
                      ) : (
                        <p className="notice">{copy("Finalizing the report…")}</p>
                      )}
                    </div>
                  ) : null}
                  {snapshot.roundProtocol?.requiredCapabilities.some(
                    (capability) =>
                      capability === "response.open_text" || capability === "response.word_cloud",
                  ) ? (
                    <TextModerationPanel
                      liveWordCloud={
                        snapshot.question?.type === "word_cloud" &&
                        snapshot.settings.wordCloudMode === "live"
                      }
                      sessionId={sessionId}
                      roundId={
                        snapshot.question && isTextQuestion(snapshot.question.type)
                          ? snapshot.roundId
                          : null
                      }
                      version={snapshot.version}
                      phase={snapshot.phase}
                      credential={textReadAuthorized ? mediaCredential : ""}
                      freshness={textReadEpoch}
                      disabled={commandPending || !connected || snapshot.phase === "finished"}
                      onModerate={(answerId, responseStatus) =>
                        command("response.moderate", { answerId, responseStatus })
                      }
                    />
                  ) : null}
                </HostStage>
                {snapshot.competitionStandings && snapshot.phase !== "lobby" ? (
                  <CompetitionDashboard
                    variant="host"
                    headingLevel={snapshot.phase === "leaderboard" ? 1 : 2}
                    standings={snapshot.competitionStandings}
                    finished={snapshot.phase === "finished"}
                    compact={!standingsStage}
                    summary={!standingsStage}
                  />
                ) : snapshot.settings.resultVisibility === "leaderboard" &&
                  snapshot.phase !== "lobby" ? (
                  <ol style={{ paddingLeft: 24, lineHeight: 1.8 }}>
                    {snapshot.participants.slice(0, 5).map((participant) => (
                      <li key={participant.id}>
                        <ParticipantIdentity
                          avatarId={participant.avatarId}
                          nickname={participant.nickname}
                        />
                        {" · "}
                        {numberFormatter.format(participant.score)}
                      </li>
                    ))}
                  </ol>
                ) : null}
                {snapshot.phase === "finished" &&
                snapshot.question?.type === "word_cloud" &&
                snapshot.settings.wordCloudMode === "live" &&
                snapshot.roundId ? (
                  <TextLiveResults
                    liveWordCloud
                    sessionId={sessionId}
                    roundId={snapshot.roundId}
                    version={snapshot.version}
                    phase={snapshot.phase}
                    credential={textReadAuthorized ? mediaCredential : ""}
                    freshness={textReadEpoch}
                    role="host"
                  />
                ) : null}
              </div>
              <RecoveryCompass
                showCounts={!uxBeta}
                collapsible={uxBeta && standingsStage}
                phaseView={phaseView!}
                showSteps={uxBeta}
                snapshot={snapshot}
              >
                {snapshot.phase === "question_reveal" &&
                snapshot.roundKind === "main" &&
                snapshot.recoveryPackCards?.length ? (
                  <RecoveryPackCardPicker
                    key={snapshot.roundId}
                    cards={snapshot.recoveryPackCards}
                    disabled={commandPending || !connected}
                    onStart={(recoveryPackCard, interventionType) =>
                      command("intervention.start", { recoveryPackCard, interventionType })
                    }
                  />
                ) : null}
                {snapshot.phase === "lobby" ? <JoinAccess code={snapshot.code} editable /> : null}
                {snapshot.question &&
                isTextQuestion(snapshot.question.type) &&
                snapshot.roundId &&
                !(
                  snapshot.phase === "finished" &&
                  snapshot.question.type === "word_cloud" &&
                  snapshot.settings.wordCloudMode === "live"
                ) ? (
                  <TextLiveResults
                    liveWordCloud={
                      snapshot.question.type === "word_cloud" &&
                      snapshot.settings.wordCloudMode === "live"
                    }
                    sessionId={sessionId}
                    roundId={snapshot.roundId}
                    version={snapshot.version}
                    phase={snapshot.phase}
                    credential={textReadAuthorized ? mediaCredential : ""}
                    freshness={textReadEpoch}
                    headingLevel={3}
                    role="host"
                  />
                ) : null}
                {(uxBeta ||
                  snapshot.question?.type === "ranking" ||
                  (snapshot.question?.type === "poll" &&
                    (snapshot.question.maxSelections ?? 1) > 1)) &&
                snapshot.responseDistribution ? (
                  <ResponseDistributionView
                    chart={{ view: responseChart, onChange: setResponseChart }}
                    distribution={snapshot.responseDistribution}
                  />
                ) : null}
                {!uxBeta && legacyRecoveryActions.length > 0 ? (
                  <div className="host-controls" lang={locale} style={{ marginBottom: 18 }}>
                    <strong>
                      {snapshot.phase === "question_locked"
                        ? copy("Recover understanding")
                        : copy("Intervene and verify")}
                    </strong>
                    {legacyRecoveryActions.map((item) => (
                      <button
                        className={item.className}
                        disabled={commandPending}
                        key={`${item.action}:${item.interventionType ?? item.recheckMode ?? ""}`}
                        onClick={() => runLegacyCommand(item)}
                        type="button"
                      >
                        {legacyCommandLabel(item)}
                      </button>
                    ))}
                  </div>
                ) : null}
                {snapshot.phase === "intervention" && snapshot.intervention ? (
                  <p className="notice" lang={locale}>
                    {copy(
                      "Active intervention: {type}. Finish it before revealing or rechecking.",
                      { type: deliveryInterventionLabel(locale, snapshot.intervention.type) },
                    )}
                  </p>
                ) : null}
                {!uxBeta ? (
                  <div className="host-controls" lang={locale}>
                    {confidenceControl}
                    {legacyPhaseActions.map((item) => (
                      <button
                        className={item.className}
                        disabled={
                          commandPending ||
                          (item.action === "start" && snapshot.participants.length === 0)
                        }
                        key={item.action}
                        onClick={() => runLegacyCommand(item)}
                        type="button"
                      >
                        {legacyCommandLabel(item)}
                      </button>
                    ))}
                    {snapshot.phase === "lobby" ? (
                      <button
                        className="button-quiet"
                        disabled={commandPending}
                        onClick={() =>
                          command(snapshot.lobbyLocked ? "unlock_lobby" : "lock_lobby")
                        }
                        type="button"
                      >
                        {copy(snapshot.lobbyLocked ? "Unlock lobby" : "Lock lobby")}
                      </button>
                    ) : null}
                    {snapshot.phase !== "lobby" && snapshot.phase !== "finished" ? (
                      <button
                        className="button-danger"
                        disabled={commandPending}
                        onClick={() =>
                          window.confirm(copy("End this session now?")) && command("end")
                        }
                        type="button"
                      >
                        {copy("End session")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {currentStaff ? (
                  <details className="staff-management" lang={locale}>
                    <summary>{staffCopy("Round staff")}</summary>
                    {staffData ? (
                      <>
                        <p className="muted">
                          {staffCopy(
                            "Cohosts can run this round. Presenter credentials remain read-only. Links expire automatically and can be revoked here.",
                          )}
                        </p>
                        {cohostingAvailable ? (
                          <label className="field" htmlFor="cohost-label">
                            <span>{staffCopy("Co-host label")}</span>
                            <input
                              className="input"
                              id="cohost-label"
                              lang=""
                              maxLength={80}
                              onChange={(event) => setCohostLabel(event.target.value)}
                              placeholder={staffCopy("Teaching assistant")}
                              value={cohostLabel}
                            />
                          </label>
                        ) : null}
                        <button
                          aria-describedby={
                            !cohostingAvailable
                              ? "staff-cohost-availability"
                              : staffActionError?.action === "cohost"
                                ? "staff-cohost-error"
                                : undefined
                          }
                          className="button-quiet small-button"
                          disabled={staffPending || !cohostingAvailable}
                          onClick={() => void createCohost()}
                          type="button"
                        >
                          {staffCopy(
                            staffPending && pendingStaffCredentialId === null
                              ? "Creating cohost link…"
                              : "Create cohost link",
                          )}
                        </button>
                        {!cohostingAvailable ? (
                          <p
                            className="notice"
                            id="staff-cohost-availability"
                            role={cohostDenied ? "alert" : undefined}
                          >
                            {staffCopy(
                              cohostReason
                                ? COHOST_REASON_COPY[cohostReason]
                                : staffAvailability?.cohosting === undefined
                                  ? STAFF_AVAILABILITY_UNKNOWN
                                  : "Cohost links are unavailable for this Round.",
                            )}
                            {cohostReason === "plan_limit" ? (
                              <>
                                {" "}
                                <Link href="/pricing">{staffCopy("Compare plans")}</Link>.
                              </>
                            ) : null}
                          </p>
                        ) : null}
                        {staffError("cohost")}
                        {cohostLink ? (
                          <div className="notice staff-share-link">
                            <strong role="status">{staffCopy("Share this link once")}</strong>
                            <p>
                              {staffCopy(
                                "Save it before leaving this tab. Anyone with this link can run this round until it expires or is revoked.",
                              )}
                            </p>
                            <a href={cohostLink} lang="" rel="noreferrer">
                              {cohostLink}
                            </a>
                            <button
                              className="button-quiet small-button"
                              onClick={() => void copyStaffLink("cohost")}
                              type="button"
                            >
                              {staffCopy("Copy cohost link")}
                            </button>
                            {cohostCopyStatus ? (
                              <span role="status">{staffCopy(cohostCopyStatus)}</span>
                            ) : null}
                          </div>
                        ) : null}
                        <hr className="staff-divider" />
                        <h3>{staffCopy("Presenter embed")}</h3>
                        <p className="muted">
                          {staffCopy(
                            "Creates a read-only presenter link restricted to the workspace's configured HTTPS origins. The credential is carried in the URL fragment and removed after opening.",
                          )}
                        </p>
                        <button
                          aria-describedby={
                            embedNotice
                              ? "staff-embed-availability"
                              : staffActionError?.action === "embed"
                                ? "staff-embed-error"
                                : undefined
                          }
                          className="button-quiet small-button"
                          disabled={presenterPending || Boolean(embedNotice)}
                          onClick={() => void createEmbedLink()}
                          type="button"
                        >
                          {staffCopy(
                            presenterOperation === "embed"
                              ? "Creating secure embed link…"
                              : "Create secure embed link",
                          )}
                        </button>
                        {embedNotice ? (
                          <p className="notice" id="staff-embed-availability">
                            {staffCopy(embedNotice)}
                          </p>
                        ) : null}
                        {!(
                          embedNeedsOrigins && staffActionError?.message === EMBED_ORIGINS_REQUIRED
                        )
                          ? staffError("embed")
                          : null}
                        {embedLink ? (
                          <div className="notice staff-share-link">
                            <strong role="status">
                              {staffCopy("Embed this read-only presenter URL")}
                            </strong>
                            <p>
                              {staffCopy(
                                "Save this read-only link before leaving this tab. It can be used on the configured origins until it expires or is revoked.",
                              )}
                            </p>
                            <a href={embedLink} lang="" rel="noreferrer">
                              {embedLink}
                            </a>
                            <button
                              className="button-quiet small-button"
                              onClick={() => void copyStaffLink("embed")}
                              type="button"
                            >
                              {staffCopy("Copy embed link")}
                            </button>
                            {embedCopyStatus ? (
                              <span role="status">{staffCopy(embedCopyStatus)}</span>
                            ) : null}
                          </div>
                        ) : null}
                        {staffCredentials.length > 0 ? (
                          <ul className="staff-list">
                            {staffCredentials.map((credential) => (
                              <li key={credential.id}>
                                <span>
                                  <strong lang={credential.label ? "" : locale}>
                                    {credential.label || staffCopy(credential.role)}
                                  </strong>{" "}
                                  · {staffCopy(credential.role)}
                                  {credential.revokedAt ? ` · ${staffCopy("revoked")}` : ""}
                                </span>
                                {!credential.revokedAt ? (
                                  <button
                                    aria-describedby={
                                      staffActionError?.action === "revoke" &&
                                      staffActionError.credentialId === credential.id
                                        ? "staff-revoke-error"
                                        : undefined
                                    }
                                    aria-label={
                                      pendingStaffCredentialId === credential.id
                                        ? `${staffCopy("Revoking…")} ${credential.label || staffCopy(credential.role)}`
                                        : staffCopy("Revoke access for {label}", {
                                            label: credential.label || staffCopy(credential.role),
                                          })
                                    }
                                    className="button-danger small-button"
                                    disabled={staffPending}
                                    onClick={() => void revokeStaff(credential.id)}
                                    type="button"
                                  >
                                    {staffCopy(
                                      pendingStaffCredentialId === credential.id
                                        ? "Revoking…"
                                        : "Revoke",
                                    )}
                                  </button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="muted">{staffCopy("No staff credentials yet.")}</p>
                        )}
                        {staffError("revoke")}
                        {staffNotice ? <p role="status">{staffCopy(staffNotice)}</p> : null}
                      </>
                    ) : (
                      <p className="error" role="alert">
                        {staffCopy(STAFF_AVAILABILITY_UNKNOWN)}
                      </p>
                    )}
                    <button
                      className="button-quiet small-button"
                      disabled={staffRefreshing || staffPending || presenterPending}
                      onClick={() => void loadStaff()}
                      type="button"
                    >
                      {staffCopy("Refresh availability")}
                    </button>
                  </details>
                ) : null}
              </RecoveryCompass>
            </div>
            {!uxBeta && mediaCredential ? (
              <>
                {snapshot.phase !== "finished" ? (
                  <AudiencePanel
                    key={audiencePanelKey}
                    onKick={(participantId) => command("kick", { participantId })}
                    realtimeBatch={audienceRealtimeBatch}
                    role="moderator"
                    sessionId={sessionId}
                    syncRevision={audienceSyncRevision}
                    token={mediaCredential}
                  />
                ) : null}
                <QnaPanel
                  revision={qnaRevision}
                  role="moderator"
                  sessionFinished={snapshot.phase === "finished"}
                  sessionId={sessionId}
                  token={mediaCredential}
                />
              </>
            ) : null}
          </>
        )}
      </main>
      {snapshot && mediaCredential && uxBeta ? (
        <div
          aria-hidden={!audienceOpen}
          aria-labelledby="audience-drawer-title"
          aria-modal="true"
          className="audience-drawer"
          data-open={audienceOpen || undefined}
          data-testid="audience-drawer"
          id="host-audience-drawer"
          inert={!audienceOpen}
          ref={audienceDrawerRef}
          role="dialog"
        >
          <div className="audience-drawer-heading">
            <div>
              <p className="eyebrow" lang={locale}>
                {copy("Audience")}
              </p>
              <h2 id="audience-drawer-title" lang={locale}>
                {copy("Participants and conversation")}
              </h2>
            </div>
            <button
              aria-label={copy("Close audience tools")}
              className="button-quiet small-button"
              onClick={() => {
                setAudienceOpen(false);
                window.requestAnimationFrame(() => audienceButtonRef.current?.focus());
              }}
              ref={audienceCloseRef}
              type="button"
            >
              {t("delivery.site.close")}
            </button>
          </div>
          <div
            aria-label={copy("Audience views")}
            className="audience-tabs"
            lang={locale}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const tabs = ["participants", "pulse", "qna", "chat"] as const;
              const currentIndex = tabs.indexOf(audienceTab);
              const direction = event.key === "ArrowRight" ? 1 : -1;
              const next = tabs[(currentIndex + direction + tabs.length) % tabs.length]!;
              setAudienceTab(next);
              document.getElementById(`audience-tab-${next}`)?.focus();
            }}
            role="tablist"
          >
            <button
              aria-controls="host-audience-panel"
              aria-selected={audienceTab === "participants"}
              id="audience-tab-participants"
              onClick={() => setAudienceTab("participants")}
              role="tab"
              tabIndex={audienceTab === "participants" ? 0 : -1}
              type="button"
            >
              <span lang={locale}>
                {t("live.common.participants")} (
                {numberFormatter.format(snapshot.participants.length)})
              </span>
            </button>
            <button
              aria-controls="host-audience-panel"
              aria-selected={audienceTab === "pulse"}
              id="audience-tab-pulse"
              onClick={() => setAudienceTab("pulse")}
              role="tab"
              tabIndex={audienceTab === "pulse" ? 0 : -1}
              type="button"
            >
              <span lang={locale}>{t("live.audience.pulseShort")}</span>
            </button>
            <button
              aria-controls="host-qna-panel"
              aria-selected={audienceTab === "qna"}
              id="audience-tab-qna"
              onClick={() => setAudienceTab("qna")}
              role="tab"
              tabIndex={audienceTab === "qna" ? 0 : -1}
              type="button"
            >
              Q&amp;A
            </button>
            <button
              aria-controls="host-audience-panel"
              aria-selected={audienceTab === "chat"}
              id="audience-tab-chat"
              onClick={() => setAudienceTab("chat")}
              role="tab"
              tabIndex={audienceTab === "chat" ? 0 : -1}
              type="button"
            >
              <span lang={locale}>{t("live.audience.chat")}</span>
            </button>
          </div>
          <div
            aria-labelledby={`audience-tab-${audienceTab}`}
            hidden={audienceTab === "qna"}
            id="host-audience-panel"
            role="tabpanel"
          >
            {snapshot.phase !== "finished" ? (
              <AudiencePanel
                key={audiencePanelKey}
                onKick={(participantId) => command("kick", { participantId })}
                realtimeBatch={audienceRealtimeBatch}
                role="moderator"
                sessionId={sessionId}
                syncRevision={audienceSyncRevision}
                token={mediaCredential}
                view={audienceTab === "qna" ? "participants" : audienceTab}
              />
            ) : (
              <p className="muted" lang={locale}>
                {copy("Audience controls close when the round finishes.")}
              </p>
            )}
          </div>
          <div
            aria-labelledby="audience-tab-qna"
            hidden={audienceTab !== "qna"}
            id="host-qna-panel"
            role="tabpanel"
          >
            <QnaPanel
              revision={qnaRevision}
              role="moderator"
              sessionFinished={snapshot.phase === "finished"}
              sessionId={sessionId}
              token={mediaCredential}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
