"use client";

import Link from "next/link";
import { ScoredResponseReceipt } from "../../../components/scored-response-receipt";
import {
  ParticipantCompletion,
  ParticipantSessionState,
} from "../../../components/participant-session-state";
import { OptionalConfidenceControl } from "../../../components/optional-confidence-control";
import { useParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  AnswerAck,
  ConfidenceValue,
  EventEnvelope,
  ExperienceThemeSnapshot,
  ResponsePayload,
  SessionSnapshot,
} from "@openround/contracts";
import {
  currentRoundClientCapabilities,
  ROUND_CLIENT_UPDATE_MESSAGE,
  normalizeTextResponse,
  textResponseCharacterLimit,
} from "@openround/contracts";
import { Brand } from "../../../components/brand";
import { CompetitionDashboard } from "../../../components/competition-dashboard";
import {
  enqueueAudienceRealtimeUpdate,
  type AudienceRealtimeBatch,
} from "../../../components/audience-panel";
import { ExperiencePreferences } from "../../../components/experience-preferences";
import { Countdown } from "../../../components/countdown";
import {
  deliveryPrimaryCopy,
  deliveryInterventionLabel,
  localizeDeliveryMessage,
  livePhaseMessageKeys,
} from "../../../lib/i18n/delivery-primary-copy";
import { useLocale } from "../../../components/locale-provider";
import { LivePollChoices } from "../../../components/live-poll-choices";
import { RankingChoices } from "../../../components/ranking-choices";
import { TextResponseControl } from "../../../components/text-response-control";
import { TextLiveResults } from "../../../components/text-live-results";
import { isTextQuestion, textResponseError, textResponseReceipt } from "../../../lib/text-response";
import { initialRanking, rankingCount } from "../../../lib/ranking-response";
import { ParticipantAvatar, ParticipantIdentity } from "../../../components/participant-avatar";
import { QuestionMedia } from "../../../components/question-media";
import { RecoveryPackLiveCardView } from "../../../components/recovery-pack-live-card";
import {
  getExperienceMotionReduced,
  useExperienceMotionReduced,
} from "../../../lib/experience-motion";
import { formatNumber } from "../../../lib/i18n/format";
import { participantSubmissionCopy } from "../../../lib/i18n/participant-submission-copy";
import { confidenceControlCopy } from "../../../lib/i18n/confidence-control-copy";
import {
  audienceContextKey,
  createAudienceRealtimeReceipt,
  createRealtimeClient,
  withRealtimeReceipt,
} from "../../../lib/realtime";
import { experienceColorScheme, experienceThemeStyle } from "../../../lib/theme";
import { roundLiveCueFor } from "../../../lib/round-live-cues";
import { playRoundParticipantCue } from "../../../lib/sound";
import { clientUuid } from "../../../lib/uuid";
import {
  participantRevealState,
  participantResponseControlsDisabled,
  participantResponseView,
  multipleSelectionPoll,
  togglePollSelection,
  usesAutomaticChoiceSubmission,
  usesImmediateChoiceSubmission,
  type LocalResponseReceipt,
} from "../../../lib/participant-response";
import {
  createAckRecoveryController,
  PARTICIPANT_ACK_CHECKING_MESSAGE,
  PARTICIPANT_ACK_TIMEOUT_MESSAGE,
  participantSubmissionRecovery,
  type AckRecoveryController,
} from "../../../lib/realtime-mutation-recovery";
import styles from "./participant-page.module.css";
import { RoundParticipantSidebar } from "./round-participant-sidebar";
import { participantResponseFooterVisible } from "./round-participant-submission";
import liveTheme from "../../../components/round-live-theme.module.css";
import { liveWordCloudCopy } from "../../../lib/i18n/live-word-cloud-copy";

type Ack<T> = { data?: T; error?: { code: string; message: string } };
type ParticipantSubmission = {
  idempotencyKey: string;
  roundId: string;
  response: ResponsePayload;
  confidence: ConfidenceValue | null;
};
type ParticipantEntrance = {
  cue: NonNullable<ReturnType<typeof roundLiveCueFor>>;
  motion: Exclude<ExperienceThemeSnapshot["motion"], "calm">;
};

const ACK_TIMEOUT_MS = 10_000;
const SYNC_GRACE_MS = 5_000;
const LOCALIZED_VALUE_MARKER = "\uFFFC";

export default function PlayerPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const { locale, t } = useLocale();
  const copy = deliveryPrimaryCopy(locale);
  const tRef = useRef(t);
  tRef.current = t;
  const socket = useMemo(createRealtimeClient, []);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const snapshotRef = useRef<SessionSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const errorView = localizeDeliveryMessage(locale, error);
  const [errorIsEnglish, setErrorIsEnglish] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [automaticSaveFailed, setAutomaticSaveFailed] = useState(false);
  const [acknowledged, setAcknowledged] = useState<AnswerAck | null>(null);
  const [localReceipt, setLocalReceipt] = useState<LocalResponseReceipt | null>(null);
  const [retryableSubmission, setRetryableSubmission] = useState<ParticipantSubmission | null>(
    null,
  );
  const [mediaCredential, setMediaCredential] = useState("");
  const [textReadAuthorized, setTextReadAuthorized] = useState(false);
  const [textReadEpoch, setTextReadEpoch] = useState(0);
  const [selectedChoiceIds, setSelectedChoiceIds] = useState<string[]>([]);
  const [choiceDraftRequiresSubmit, setChoiceDraftRequiresSubmit] = useState(false);
  const [rankingChoiceIds, setRankingChoiceIds] = useState<string[]>([]);
  const [textValue, setTextValue] = useState("");
  const [numericValue, setNumericValue] = useState("");
  const [ratingValue, setRatingValue] = useState<number | null>(null);
  const [confidence, setConfidence] = useState<ConfidenceValue | null>(null);
  const [qnaRevision, setQnaRevision] = useState(0);
  const [audienceSyncRevision, setAudienceSyncRevision] = useState(0);
  const [audienceRealtimeBatch, setAudienceRealtimeBatch] = useState<AudienceRealtimeBatch | null>(
    null,
  );
  const [entrance, setEntrance] = useState<ParticipantEntrance | null>(null);
  const appliedEntrance = useRef<ParticipantEntrance | null>(null);
  const stage = useRef<HTMLElement>(null);
  const reducedMotion = useExperienceMotionReduced();
  const audiencePanelKey = useMemo(
    () =>
      mediaCredential ? `${sessionId}:participant:${clientUuid()}` : `${sessionId}:participant`,
    [mediaCredential, sessionId],
  );
  const syncParticipantRef = useRef<() => void>(() => undefined);
  const submissionRecoveryRef = useRef<AckRecoveryController<ParticipantSubmission> | null>(null);
  const automaticSubmissionRef = useRef<string | null>(null);

  if (!submissionRecoveryRef.current) {
    submissionRecoveryRef.current = createAckRecoveryController({
      acknowledgementTimeoutMs: ACK_TIMEOUT_MS,
      reconciliationTimeoutMs: SYNC_GRACE_MS,
      onPendingChange: setSubmitting,
      onReconciliationRequested: () => {
        setError(PARTICIPANT_ACK_CHECKING_MESSAGE);
        setErrorIsEnglish(true);
        syncParticipantRef.current();
      },
      onExpired: ({ context }) => {
        const current = snapshotRef.current;
        if (current?.roundId === context.roundId && current.phase === "question_open") {
          setRetryableSubmission(context);
          setError(PARTICIPANT_ACK_TIMEOUT_MESSAGE);
          setErrorIsEnglish(true);
        } else {
          setRetryableSubmission(null);
          setLocalReceipt(null);
          setError(tRef.current("live.roundPlay.responseUnconfirmed"));
          setErrorIsEnglish(false);
        }
      },
    });
  }

  function clearPendingSubmission(idempotencyKey?: string) {
    return Boolean(submissionRecoveryRef.current?.settle(idempotencyKey));
  }

  function resetResponse(question: SessionSnapshot["question"] = null) {
    automaticSubmissionRef.current = null;
    setAutomaticSaveFailed(false);
    clearPendingSubmission();
    setAcknowledged(null);
    setLocalReceipt(null);
    setRetryableSubmission(null);
    setSelectedChoiceIds([]);
    setChoiceDraftRequiresSubmit(false);
    setTextValue("");
    setRankingChoiceIds(question?.type === "ranking" ? initialRanking(question) : []);
    setNumericValue("");
    setRatingValue(null);
    setConfidence(null);
    setError("");
    setErrorIsEnglish(false);
  }

  function reconcilePendingSubmission(nextSnapshot: SessionSnapshot) {
    const pending = submissionRecoveryRef.current?.current();
    if (!pending) {
      if (nextSnapshot.myResponse || nextSnapshot.myResponseAccepted) {
        if (nextSnapshot.myResponseAccepted) {
          setTextValue("");
          setLocalReceipt(null);
        }
        setRetryableSubmission(null);
        setError((current) =>
          current === PARTICIPANT_ACK_TIMEOUT_MESSAGE ||
          current === PARTICIPANT_ACK_CHECKING_MESSAGE
            ? ""
            : current,
        );
      }
      return;
    }
    const resolution = participantSubmissionRecovery(pending.context.roundId, nextSnapshot);
    if (resolution !== "saved") return;
    if (!clearPendingSubmission(pending.id)) return;
    setRetryableSubmission(null);
    if (nextSnapshot.myResponseAccepted) {
      setTextValue("");
      setLocalReceipt(null);
    }
    setError("");
    setErrorIsEnglish(false);
  }

  useLayoutEffect(() => {
    const isNew = appliedEntrance.current !== entrance;
    appliedEntrance.current = entrance;
    if (!entrance || !isNew || reducedMotion) return;

    const entranceElement = stage.current?.querySelector<HTMLElement>(
      `[data-participant-entrance="${entrance.cue}"]`,
    );
    const target = entranceElement?.querySelector<HTMLElement>("h1") ?? entranceElement;
    const lively = entrance.motion === "lively";
    const animation = target?.animate?.(
      [
        { opacity: lively ? 0.8 : 0.88, transform: `translateY(${lively ? 8 : 4}px)` },
        { opacity: 1, transform: "translateY(0)" },
      ],
      {
        id: `round-participant-${entrance.cue}`,
        duration: lively ? 440 : 260,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    );
    return () => animation?.cancel();
  }, [entrance, reducedMotion]);

  useEffect(() => {
    const token = sessionStorage.getItem(`openround:participant:${sessionId}`);
    if (!token) {
      setError(tRef.current("live.roundPlay.joinAgain"));
      setErrorIsEnglish(false);
      return;
    }
    setMediaCredential(token);
    let synchronized = false;
    let connectionEpoch = 0;
    function canApplySnapshot(next: SessionSnapshot) {
      const previous = snapshotRef.current;
      return (
        next.sessionId === sessionId &&
        (previous?.sessionId !== sessionId || next.seq >= previous.seq)
      );
    }
    function applySnapshot(next: SessionSnapshot, cue?: ParticipantEntrance["cue"]) {
      const previous = snapshotRef.current;
      const changedCheckpoint = next.roundId !== previous?.roundId;
      if (changedCheckpoint) resetResponse(next.question);
      else reconcilePendingSubmission(next);
      if (changedCheckpoint || next.phase !== previous?.phase) {
        const { motion } = next.experienceTheme;
        setEntrance(
          cue && motion !== "calm" && !getExperienceMotionReduced() ? { cue, motion } : null,
        );
      }
      snapshotRef.current = next;
      setSnapshot(next);
    }
    const sync = () => {
      const requestedEpoch = connectionEpoch;
      socket.emit(
        "sync.request",
        {
          sessionId,
          role: "participant",
          clientCapabilities: currentRoundClientCapabilities(),
          participantToken: token,
          lastSeq: snapshotRef.current?.sessionId === sessionId ? snapshotRef.current.seq : 0,
        },
        (response: Ack<{ snapshot: SessionSnapshot }>) => {
          if (!socket.connected || requestedEpoch !== connectionEpoch) return;
          if (response.error) {
            setTextReadAuthorized(false);
            setTextReadEpoch((current) => current + 1);
            setError(response.error.message);
            setErrorIsEnglish(true);
          }
          const next = response.data?.snapshot;
          if (next?.sessionId === sessionId) {
            // Sync establishes a baseline, even if a newer live projection arrived first.
            if (canApplySnapshot(next)) applySnapshot(next);
            synchronized = true;
            setTextReadAuthorized(true);
          }
        },
      );
    };
    syncParticipantRef.current = sync;
    const update = withRealtimeReceipt((envelope: EventEnvelope<{ snapshot: SessionSnapshot }>) => {
      const next = envelope.payload.snapshot;
      if (!socket.connected || !canApplySnapshot(next)) return;
      const previous = snapshotRef.current;
      const liveCue = synchronized ? roundLiveCueFor(previous, next, envelope.type) : undefined;
      const cue = liveCue === "reveal" && !next.answerRevealed ? undefined : liveCue;
      if (cue) playRoundParticipantCue(next.experienceTheme, cue);
      if (audienceContextKey(next) !== audienceContextKey(previous)) {
        setAudienceSyncRevision((current) => current + 1);
      }
      applySnapshot(next, cue);
      if (envelope.type === "response.moderated") setTextReadEpoch((current) => current + 1);
    });
    const qnaUpdate = withRealtimeReceipt(() => setQnaRevision((current) => current + 1));
    const audienceUpdate = createAudienceRealtimeReceipt((gap, envelope) => {
      const spotlightUpdated = envelope.type === "qna.spotlight.updated";
      // A spotlight update advances the receipt's sequence without changing participant data.
      if (spotlightUpdated && !gap) return;
      setAudienceRealtimeBatch((current) =>
        enqueueAudienceRealtimeUpdate(current, { gap, envelope }),
      );
      if (!spotlightUpdated && envelope.type.startsWith("qna.")) {
        setQnaRevision((current) => current + 1);
      }
    });
    socket.on("connect", () => {
      connectionEpoch += 1;
      synchronized = false;
      setEntrance(null);
      setTextReadAuthorized(false);
      setConnected(true);
      setError((current) =>
        current === PARTICIPANT_ACK_TIMEOUT_MESSAGE || current === PARTICIPANT_ACK_CHECKING_MESSAGE
          ? current
          : "",
      );
      setAudienceSyncRevision((current) => current + 1);
      sync();
    });
    socket.on("disconnect", () => {
      connectionEpoch += 1;
      synchronized = false;
      setEntrance(null);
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
    ])
      socket.on(event, qnaUpdate);
    for (const event of [
      "audience.settings.updated",
      "audience.summary.updated",
      "chat.message.created",
      "chat.message.updated",
      "chat.message.removed",
      "chat.message.pinned",
      "chat.reaction.updated",
      "audience.event",
    ])
      socket.on(event, audienceUpdate);
    socket.on("client.update.required", () => {
      setError(ROUND_CLIENT_UPDATE_MESSAGE);
      setErrorIsEnglish(true);
    });
    socket.connect();
    return () => {
      connectionEpoch += 1;
      submissionRecoveryRef.current?.dispose();
      syncParticipantRef.current = () => undefined;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [sessionId, socket]);

  function sendSubmission(submission: ParticipantSubmission) {
    if (!connected) {
      setError(t("live.roundPlay.waitConnection"));
      setErrorIsEnglish(false);
      return;
    }
    const participantToken = sessionStorage.getItem(`openround:participant:${sessionId}`);
    if (!participantToken) return;
    const attemptId = clientUuid();
    if (!submissionRecoveryRef.current?.begin(attemptId, submission)) return;
    setAutomaticSaveFailed(false);
    setError("");
    setErrorIsEnglish(false);
    setAcknowledged(null);
    setRetryableSubmission(null);
    setLocalReceipt({ response: submission.response, confidence: submission.confidence });
    socket.emit(
      "answer.submit",
      {
        sessionId,
        roundId: submission.roundId,
        response: submission.response,
        confidence: submission.confidence ?? undefined,
        participantToken,
        idempotencyKey: submission.idempotencyKey,
        clientCapabilities: currentRoundClientCapabilities(),
      },
      (response: Ack<AnswerAck>) => {
        if (!clearPendingSubmission(attemptId)) return;
        if (response.error) {
          setAutomaticSaveFailed(true);
          setRetryableSubmission(null);
          setLocalReceipt(null);
          setError(response.error.message);
          setErrorIsEnglish(true);
        } else if (response.data) {
          setAcknowledged(response.data);
          if (response.data.accepted) {
            if (submission.response.kind === "text") {
              setTextValue("");
              setLocalReceipt(null);
            }
            setRetryableSubmission(null);
            setError("");
            setErrorIsEnglish(false);
          } else {
            setAutomaticSaveFailed(true);
            setRetryableSubmission(null);
            setLocalReceipt(null);
            setError(
              response.data.code === "ANSWER_LATE"
                ? t("live.roundPlay.late")
                : t("live.roundPlay.responseRejected"),
            );
            setErrorIsEnglish(false);
          }
        } else {
          setRetryableSubmission(submission);
          setError(PARTICIPANT_ACK_TIMEOUT_MESSAGE);
          setErrorIsEnglish(true);
        }
      },
    );
  }

  function submitResponse(response: ResponsePayload, selectedConfidence = confidence) {
    if (
      !snapshot?.roundId ||
      snapshot.phase !== "question_open" ||
      acknowledged?.accepted ||
      snapshot.myResponse ||
      snapshot.myResponseAccepted ||
      submitting ||
      retryableSubmission
    )
      return;
    sendSubmission({
      idempotencyKey: `${sessionId}:${snapshot.roundId}:${clientUuid()}`,
      roundId: snapshot.roundId,
      response,
      confidence: snapshot.question?.confidence === "off" ? null : (selectedConfidence ?? null),
    });
  }

  function retrySubmission() {
    if (!retryableSubmission || submitting || snapshot?.myResponse || snapshot?.myResponseAccepted)
      return;
    if (snapshot?.roundId !== retryableSubmission.roundId || snapshot.phase !== "question_open") {
      resetResponse();
      setError(t("live.roundPlay.closed"));
      setErrorIsEnglish(false);
      return;
    }
    sendSubmission(retryableSubmission);
  }

  function chooseChoice(choiceId: string) {
    const question = snapshot?.question;
    if (
      !question ||
      snapshot.phase !== "question_open" ||
      acknowledged?.accepted ||
      snapshot.myResponse ||
      snapshot.myResponseAccepted ||
      submitting ||
      retryableSubmission
    )
      return;
    if (question.type === "multi_select" || multipleSelectionPoll(question)) {
      setSelectedChoiceIds((current) =>
        question.type === "poll"
          ? togglePollSelection(current, choiceId, question.maxSelections ?? 1)
          : current.includes(choiceId)
            ? current.filter((selected) => selected !== choiceId)
            : [...current, choiceId],
      );
      setError("");
      setErrorIsEnglish(false);
      return;
    }
    setSelectedChoiceIds([choiceId]);
    setError("");
    setErrorIsEnglish(false);
    if (snapshot.uxBeta === true) return;
    if (!immediateChoiceSubmission) {
      // Keep this draft explicit even if the host turns confidence off mid-question.
      setChoiceDraftRequiresSubmit(true);
      return;
    }
    submitResponse(
      question.type === "poll"
        ? { kind: "poll", choiceIds: [choiceId] }
        : { kind: "choice", choiceIds: [choiceId] },
    );
  }

  function submitSelectedResponse() {
    const question = snapshot?.question;
    if (!question) return;
    if (isTextQuestion(question.type)) {
      const validation = textResponseError(question.type, textValue);
      if (validation) {
        setError(
          t(`live.text.error.${validation}`, { limit: textResponseCharacterLimit(question.type) }),
        );
        setErrorIsEnglish(false);
        return;
      }
      submitResponse({ kind: "text", value: normalizeTextResponse(textValue, question.type) });
    } else if (question.type === "ranking") {
      if (rankingChoiceIds.length !== rankingCount(question)) {
        setError(t("live.ranking.chooseCount", { count: rankingCount(question) }));
        setErrorIsEnglish(false);
        return;
      }
      submitResponse({ kind: "ranking", choiceIds: rankingChoiceIds });
    } else if (["single_select", "true_false", "multi_select"].includes(question.type)) {
      if (selectedChoiceIds.length === 0) {
        setError(t("live.roundPlay.chooseAnswer"));
        setErrorIsEnglish(false);
        return;
      }
      submitResponse({ kind: "choice", choiceIds: selectedChoiceIds });
    } else if (question.type === "poll") {
      if (
        selectedChoiceIds.length < 1 ||
        selectedChoiceIds.length > (question.maxSelections ?? 1)
      ) {
        setError(
          t(
            multipleSelectionPoll(question)
              ? "live.roundPlay.chooseMultiplePoll"
              : "live.roundPlay.choosePoll",
            { limit: question.maxSelections ?? 1 },
          ),
        );
        setErrorIsEnglish(false);
        return;
      }
      submitResponse({ kind: "poll", choiceIds: selectedChoiceIds });
    } else if (question.type === "numeric") {
      if (!numericValue.trim()) {
        setError(t("live.roundPlay.enterNumeric"));
        setErrorIsEnglish(false);
        return;
      }
      submitResponse({
        kind: "numeric",
        value: numericValue,
        unit: question.unit ?? undefined,
      });
    } else if (ratingValue !== null) {
      submitResponse({ kind: "rating", value: ratingValue });
    } else {
      setError(t("live.roundPlay.chooseRatingError"));
      setErrorIsEnglish(false);
    }
  }

  const myRow = snapshot?.participants.find(
    (participant) => participant.id === snapshot.myParticipantId,
  );
  const revealed = snapshot ? participantRevealState(snapshot).revealed : false;
  const durableResponse = participantResponseView(
    snapshot?.myResponse,
    snapshot?.myConfidence,
    acknowledged,
    localReceipt,
    snapshot?.myResponseAccepted,
  );
  const retryResponse = retryableSubmission?.response;
  const retryChoiceIds =
    retryResponse?.kind === "choice" || retryResponse?.kind === "poll"
      ? retryResponse.choiceIds
      : [];
  const displayedChoiceIds = retryableSubmission
    ? retryChoiceIds
    : durableResponse.choiceIds.length
      ? durableResponse.choiceIds
      : selectedChoiceIds;
  const displayedRankingIds = retryableSubmission
    ? retryResponse?.kind === "ranking"
      ? retryResponse.choiceIds
      : []
    : durableResponse.saved
      ? durableResponse.rankingChoiceIds
      : rankingChoiceIds;
  const responseSaved = durableResponse.saved;
  const displayedNumericValue = retryableSubmission
    ? retryResponse?.kind === "numeric"
      ? retryResponse.value
      : ""
    : durableResponse.saved
      ? durableResponse.numericValue
      : numericValue;
  const displayedRatingValue = retryableSubmission
    ? retryResponse?.kind === "rating"
      ? retryResponse.value
      : null
    : durableResponse.saved
      ? durableResponse.ratingValue
      : ratingValue;
  const displayedConfidence = retryableSubmission
    ? retryableSubmission.confidence
    : durableResponse.saved
      ? durableResponse.confidence
      : confidence;
  const responseControlsDisabled = participantResponseControlsDisabled({
    questionOpen: snapshot?.phase === "question_open",
    saved: responseSaved,
    submitting: submitting || Boolean(retryableSubmission),
  });
  const uxBeta = snapshot?.uxBeta === true;
  const automaticChoiceSubmission = usesAutomaticChoiceSubmission(snapshot);
  const immediateChoiceSubmission =
    usesImmediateChoiceSubmission(snapshot) && !choiceDraftRequiresSubmit;

  // Include confidence only if already chosen; it never delays saving an answer.
  // Fence each draft before sending so snapshots/rejections cannot resubmit it.
  useEffect(() => {
    if (
      !automaticChoiceSubmission ||
      snapshot?.phase !== "question_open" ||
      !snapshot.roundId ||
      !connected ||
      responseSaved ||
      submitting ||
      retryableSubmission ||
      selectedChoiceIds.length !== 1
    )
      return;
    const selectedConfidence = snapshot.question?.confidence === "off" ? null : confidence;
    const signature = `${snapshot.roundId}:${selectedChoiceIds[0]}:${selectedConfidence ?? "off"}`;
    if (automaticSubmissionRef.current === signature) return;
    automaticSubmissionRef.current = signature;
    submitResponse({ kind: "choice", choiceIds: selectedChoiceIds }, selectedConfidence);
  });
  useEffect(() => {
    if (snapshot?.question?.confidence === "off") setConfidence(null);
  }, [snapshot?.question?.confidence]);
  const hasResponseDraft =
    displayedChoiceIds.length > 0 ||
    displayedRankingIds.length > 0 ||
    displayedNumericValue.trim().length > 0 ||
    displayedRatingValue !== null ||
    textValue.trim().length > 0 ||
    (automaticChoiceSubmission && displayedConfidence !== null);
  const showSubmitControls = participantResponseFooterVisible(snapshot, {
    immediateChoiceSubmission,
    saved: responseSaved,
    pending: submitting,
    retryable: Boolean(retryableSubmission),
    failed: automaticSaveFailed,
    error,
    hasDraft: hasResponseDraft,
  });
  const submissionCopy = participantSubmissionCopy[locale];
  const confidenceCopy = confidenceControlCopy[locale];
  const optionalConfidence =
    snapshot?.question && snapshot.question.confidence !== "off" ? (
      <OptionalConfidenceControl
        value={displayedConfidence}
        disabled={responseControlsDisabled}
        onChange={(value) => {
          setConfidence(value);
          setError("");
          setErrorIsEnglish(false);
        }}
      />
    ) : null;
  const showAutomaticSavedReceipt = automaticChoiceSubmission && responseSaved && !revealed;
  const closedWithoutResponse =
    snapshot &&
    ["question_locked", "question_reveal", "leaderboard"].includes(snapshot.phase) &&
    !responseSaved &&
    !submitting &&
    !retryableSubmission;
  const [checkpointOpenBefore, checkpointOpenAfter = ""] = t("live.presenter.checkpointOpen", {
    prompt: LOCALIZED_VALUE_MARKER,
  }).split(LOCALIZED_VALUE_MARKER);
  const [roundStatusBefore, roundStatusAfter = ""] = t("live.presenter.roundStatus", {
    status: LOCALIZED_VALUE_MARKER,
  }).split(LOCALIZED_VALUE_MARKER);
  const [reviewItemBefore, reviewItemAfter = ""] = t("live.roundPlay.reviewItem", {
    item: LOCALIZED_VALUE_MARKER,
  }).split(LOCALIZED_VALUE_MARKER);

  return (
    <div
      className={`live-shell participant-shell ${liveTheme.shell}`}
      data-corners={snapshot?.experienceTheme.tokens.corners}
      data-motion={snapshot?.experienceTheme.motion}
      data-pattern={snapshot?.experienceTheme.tokens.pattern}
      data-typography={snapshot?.experienceTheme.tokens.typography}
      data-ux-beta={uxBeta}
      data-workspace-color-mode={snapshot?.brandTheme?.colorMode}
      data-experience-color-scheme={experienceColorScheme(snapshot?.experienceTheme)}
      style={experienceThemeStyle(snapshot?.experienceTheme)}
    >
      <header className={`shell live-topbar ${styles.topbar}`}>
        <Brand inverted name={snapshot?.brandTheme?.organizationName} />
        <div className="button-row">
          <ExperiencePreferences
            soundCues={snapshot ? snapshot.experienceTheme.soundCue !== "none" : false}
          />
          <span
            aria-label={t("live.roundPlay.connectionAria")}
            className="connection"
            data-connected={connected}
            role="status"
          >
            <span className="connection-dot" aria-hidden="true" />
            {connected ? t("live.common.connected") : t("live.common.connecting")}
          </span>
        </div>
      </header>
      <main ref={stage} className={`shell live-stage ${styles.stage}`} data-phase={snapshot?.phase}>
        {snapshot ? (
          <div className={styles.sessionContext} data-participant-entrance="lock">
            {uxBeta ? (
              <ParticipantSessionState snapshot={snapshot} saved={responseSaved} />
            ) : (
              <p role="status">{t(livePhaseMessageKeys[snapshot.phase])}</p>
            )}
            {myRow ? (
              <ParticipantIdentity avatarId={myRow.avatarId} nickname={myRow.nickname} />
            ) : null}
          </div>
        ) : null}
        <div className={styles.workspace} data-has-sidebar={Boolean(snapshot && mediaCredential)}>
          <div className={styles.primary}>
            <p aria-atomic="true" aria-live="polite" className="sr-only">
              {snapshot?.phase === "question_open" ? (
                uxBeta ? (
                  <span lang={locale}>
                    {t("live.host.phase.questionOpen")}:{" "}
                    {snapshot.question?.prompt ? (
                      <span lang="">{snapshot.question.prompt}</span>
                    ) : (
                      t("live.roundSetup.item.question")
                    )}
                  </span>
                ) : snapshot.question?.prompt ? (
                  <>
                    {checkpointOpenBefore}
                    <span lang="">{snapshot.question.prompt}</span>
                    {checkpointOpenAfter}
                  </>
                ) : (
                  t("live.presenter.checkpointOpen", {
                    prompt: t("live.presenter.newCheckpoint"),
                  })
                )
              ) : snapshot?.phase === "finished" ? (
                t("live.presenter.complete")
              ) : snapshot ? (
                <>
                  {roundStatusBefore}
                  <span lang={locale}>{t(livePhaseMessageKeys[snapshot.phase])}</span>
                  {roundStatusAfter}
                </>
              ) : (
                <span lang={locale}>{t("live.roundPlay.syncing")}</span>
              )}
            </p>
            {error && !showSubmitControls ? (
              <section className={`live-card ${styles.card}`}>
                <p className="error" lang={locale} role="alert">
                  {errorIsEnglish ? (
                    <>
                      {!errorView.known ? `${copy("Service message")}: ` : ""}
                      <span lang={errorView.language}>{errorView.text}</span>
                    </>
                  ) : (
                    error
                  )}
                </p>
                {!snapshot ? (
                  <Link className="button" href="/join" lang={locale}>
                    {copy("Join again")}
                  </Link>
                ) : null}
              </section>
            ) : null}
            {!snapshot && !error ? (
              <section className={`live-card ${styles.card}`}>
                <p>{t("live.roundPlay.syncing")}</p>
              </section>
            ) : null}
            {snapshot?.phase === "lobby" ? (
              <section className={`live-card ${styles.card} ${styles.lobby}`}>
                <p className="eyebrow">{t("live.roundPlay.youAreIn")}</p>
                <div className="participant-hero-identity">
                  <ParticipantAvatar avatarId={myRow?.avatarId} size="large" />
                  <h1 className={styles.title}>
                    {myRow?.nickname ? (
                      <span lang="">{myRow.nickname}</span>
                    ) : (
                      <span lang={locale}>{copy("Ready")}</span>
                    )}
                  </h1>
                </div>
                <div className={styles.lobbyWaiting}>
                  <span aria-hidden="true" className={styles.waitingMark}>
                    <i />
                    <i />
                    <i />
                  </span>
                  <p className="lead">{t("live.roundPlay.facilitatorStarts")}</p>
                </div>
                <p className={styles.lobbyCount}>
                  {t("live.common.joinedCount", {
                    count: formatNumber(locale, snapshot.participants.length),
                  })}
                </p>
              </section>
            ) : null}
            {snapshot?.question && snapshot.phase !== "finished" ? (
              <section
                className={`live-card ${styles.card} ${styles.task}`}
                data-testid="participant-task"
                data-review={revealed || undefined}
              >
                <div className={`page-heading ${styles.taskHeading}`}>
                  <span className="status-pill" lang={locale}>
                    {copy(
                      snapshot.roundKind === "main"
                        ? uxBeta
                          ? "Question {current} of {total}"
                          : "Checkpoint {current} of {total}"
                        : "Recheck {current} of {total}",
                      {
                        current: formatNumber(
                          locale,
                          (snapshot.questionPosition ?? snapshot.questionIndex ?? 0) + 1,
                        ),
                        total: formatNumber(locale, snapshot.questionCount),
                      },
                    )}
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
                <progress
                  aria-label={copy("Question {current} of {total}", {
                    current: formatNumber(
                      locale,
                      (snapshot.questionPosition ?? snapshot.questionIndex ?? 0) + 1,
                    ),
                    total: formatNumber(locale, snapshot.questionCount),
                  })}
                  className={styles.questionProgress}
                  max={Math.max(1, snapshot.questionCount)}
                  value={(snapshot.questionPosition ?? snapshot.questionIndex ?? 0) + 1}
                />
                <h1 className={styles.title} data-participant-entrance="open" lang="">
                  {snapshot.question.prompt}
                </h1>
                <span lang="">
                  <QuestionMedia
                    altText={snapshot.question.mediaAlt}
                    credential={mediaCredential}
                    mediaId={snapshot.question.mediaId}
                    sessionId={sessionId}
                  />
                </span>
                {snapshot.phase === "paused" ? (
                  <p className="notice" lang={locale}>
                    {copy("The facilitator paused this question.")}
                  </p>
                ) : null}
                {snapshot.phase === "intervention" ? (
                  <p className="notice" lang={locale}>
                    {copy("The facilitator started an intervention.")}
                    {snapshot.intervention
                      ? ` · ${deliveryInterventionLabel(locale, snapshot.intervention.type)}`
                      : ""}
                  </p>
                ) : null}
                {snapshot.phase === "intervention" && snapshot.recoveryPackCard ? (
                  <RecoveryPackLiveCardView card={snapshot.recoveryPackCard} />
                ) : null}
                {immediateChoiceSubmission &&
                snapshot.phase === "question_open" &&
                !responseSaved &&
                !showSubmitControls ? (
                  <p className="notice" lang={locale}>
                    {snapshot.question.confidence === "off"
                      ? submissionCopy.autoChooseAnswer
                      : confidenceCopy.autoOptional}
                  </p>
                ) : null}
                {!immediateChoiceSubmission &&
                snapshot.phase === "question_open" &&
                !responseSaved &&
                !showSubmitControls ? (
                  <p className="notice" lang={locale}>
                    {submissionCopy.chooseResponse}
                  </p>
                ) : null}
                {automaticChoiceSubmission ? optionalConfidence : null}
                {isTextQuestion(snapshot.question.type) ? (
                  responseSaved ? null : (
                    <TextResponseControl
                      type={snapshot.question.type}
                      liveWordCloud={
                        snapshot.question.type === "word_cloud" &&
                        snapshot.settings.wordCloudMode === "live"
                      }
                      value={retryResponse?.kind === "text" ? retryResponse.value : textValue}
                      disabled={responseControlsDisabled}
                      onChange={(value) => {
                        setTextValue(value);
                        setError("");
                        setErrorIsEnglish(false);
                      }}
                    />
                  )
                ) : snapshot.question.type === "ranking" ? (
                  <RankingChoices
                    question={snapshot.question}
                    selectedChoiceIds={displayedRankingIds}
                    disabled={responseControlsDisabled}
                    onChange={(selected) => {
                      setRankingChoiceIds(selected);
                      setError("");
                      setErrorIsEnglish(false);
                    }}
                  />
                ) : multipleSelectionPoll(snapshot.question) ? (
                  <LivePollChoices
                    question={snapshot.question}
                    selectedChoiceIds={displayedChoiceIds}
                    disabled={responseControlsDisabled}
                    onChoose={chooseChoice}
                  />
                ) : ["single_select", "true_false", "multi_select", "poll"].includes(
                    snapshot.question.type,
                  ) ? (
                  <div className="answer-grid" aria-label={t("live.roundPlay.answerChoices")}>
                    {snapshot.question.choices.map((choice, index) => {
                      const selected = displayedChoiceIds.includes(choice.id);
                      const revealState = participantRevealState(snapshot, selected);
                      return (
                        <button
                          aria-pressed={selected}
                          className="answer-button"
                          data-correct={revealState.selectedCorrect || undefined}
                          data-incorrect={revealState.selectedIncorrect || undefined}
                          data-selected={selected || undefined}
                          disabled={responseControlsDisabled}
                          key={choice.id}
                          onClick={() => chooseChoice(choice.id)}
                          type="button"
                        >
                          <span aria-hidden="true" style={{ marginRight: 10 }}>
                            {String.fromCharCode(65 + index)}.
                          </span>
                          <span lang="">{choice.label}</span>
                          {selected ? (
                            <span aria-hidden="true" className="answer-selection-check">
                              ✓
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : snapshot.question.type === "numeric" ? (
                  <label className="field">
                    <span>
                      {t("live.presentationPlay.numericResponse")}
                      {snapshot.question.unit ? (
                        <>
                          {" "}
                          <span lang="">{snapshot.question.unit}</span>
                        </>
                      ) : null}
                    </span>
                    <input
                      className="input"
                      disabled={responseControlsDisabled}
                      inputMode="decimal"
                      onChange={(event) => {
                        setNumericValue(event.target.value);
                        setError("");
                      }}
                      value={displayedNumericValue}
                    />
                  </label>
                ) : snapshot.question.rating ? (
                  <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
                    <legend className="field-label">{t("live.roundPlay.chooseRating")}</legend>
                    <div className="answer-grid">
                      {Array.from(
                        {
                          length: snapshot.question.rating.max - snapshot.question.rating.min + 1,
                        },
                        (_, index) => snapshot.question!.rating!.min + index,
                      ).map((value) => (
                        <button
                          aria-pressed={displayedRatingValue === value}
                          className="answer-button"
                          data-selected={displayedRatingValue === value || undefined}
                          disabled={responseControlsDisabled}
                          key={value}
                          onClick={() => {
                            setRatingValue(value);
                            setError("");
                          }}
                          type="button"
                        >
                          {formatNumber(locale, value)}
                          {displayedRatingValue === value ? (
                            <span aria-hidden="true" className="answer-selection-check">
                              ✓
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                    <p className="muted">
                      <span lang="">{snapshot.question.rating.minLabel}</span> ·{" "}
                      <span lang="">{snapshot.question.rating.maxLabel}</span>
                    </p>
                  </fieldset>
                ) : null}
                {!automaticChoiceSubmission ? optionalConfidence : null}
                {showSubmitControls ? (
                  <div className="participant-submit-bar" data-testid="response-status">
                    <div className="participant-submit-message">
                      {retryableSubmission ? (
                        <p className="muted" lang={locale}>
                          {copy(
                            "Your original response is unchanged. Retry uses the same save request so it cannot create a second answer.",
                          )}
                        </p>
                      ) : (
                        <>
                          {hasResponseDraft && !submitting && !automaticChoiceSubmission ? (
                            <strong lang={locale}>{submissionCopy.unsaved}</strong>
                          ) : null}
                          {!error ? (
                            <p className="muted" lang={locale} role="status">
                              {submitting
                                ? t("live.common.saving")
                                : automaticSaveFailed
                                  ? t("live.roundPlay.responseRejected")
                                  : automaticChoiceSubmission
                                    ? !connected
                                      ? t("live.roundPlay.waitConnection")
                                      : submissionCopy.autoChooseAnswer
                                    : hasResponseDraft
                                      ? submissionCopy.submitToSave
                                      : submissionCopy.chooseResponse}
                            </p>
                          ) : null}
                        </>
                      )}
                      {error ? (
                        <p className="error" role="alert" lang={locale}>
                          {errorIsEnglish ? (
                            <>
                              {!errorView.known ? `${copy("Service message")}: ` : ""}
                              <span lang={errorView.language}>{errorView.text}</span>
                            </>
                          ) : (
                            error
                          )}
                        </p>
                      ) : null}
                    </div>
                    {!automaticChoiceSubmission ||
                    retryableSubmission ||
                    automaticSaveFailed ||
                    error ? (
                      <button
                        className="button"
                        disabled={submitting || !connected}
                        onClick={retryableSubmission ? retrySubmission : submitSelectedResponse}
                        type="button"
                      >
                        {submitting
                          ? t("live.common.saving")
                          : retryableSubmission || automaticSaveFailed
                            ? t("live.roundPlay.retry")
                            : t("live.roundPlay.submit")}
                      </button>
                    ) : null}
                  </div>
                ) : showAutomaticSavedReceipt ? (
                  <div className="participant-submit-bar">
                    <p
                      className="success"
                      role="status"
                      lang={locale}
                      aria-label={t("live.roundPlay.saveStatusAria")}
                    >
                      {submissionCopy.saved}
                    </p>
                  </div>
                ) : closedWithoutResponse ? (
                  <div className="participant-submit-bar">
                    <p data-testid="response-not-saved" role="status" lang={locale}>
                      {automaticSubmissionRef.current
                        ? t("live.roundPlay.responseUnconfirmed")
                        : submissionCopy.closed}
                    </p>
                  </div>
                ) : null}
                {responseSaved && isTextQuestion(snapshot.question.type) ? (
                  <p className="success" role="status" lang={locale}>
                    {snapshot.question.type === "word_cloud" &&
                    snapshot.settings.wordCloudMode === "live" &&
                    snapshot.myResponseModerationStatus !== "removed"
                      ? liveWordCloudCopy(locale, "saved")
                      : t(textResponseReceipt(snapshot.myResponseModerationStatus))}
                  </p>
                ) : responseSaved && !revealed && !showAutomaticSavedReceipt ? (
                  <p
                    aria-label={t("live.roundPlay.saveStatusAria")}
                    className="success"
                    lang={locale}
                    role="status"
                  >
                    {submissionCopy.saved}
                  </p>
                ) : null}
                {isTextQuestion(snapshot.question.type) && snapshot.roundId ? (
                  <TextLiveResults
                    sessionId={sessionId}
                    roundId={snapshot.roundId}
                    liveWordCloud={
                      snapshot.question.type === "word_cloud" &&
                      snapshot.settings.wordCloudMode === "live"
                    }
                    version={snapshot.version}
                    phase={snapshot.phase}
                    credential={textReadAuthorized ? mediaCredential : ""}
                    freshness={textReadEpoch}
                    role="participant"
                  />
                ) : null}
                {revealed ? (
                  <div
                    className={snapshot.myCorrect ? "success" : "notice"}
                    data-participant-entrance="reveal"
                  >
                    <strong>
                      {snapshot.question.purpose === "opinion" && responseSaved ? (
                        t("live.presentationPlay.responseRecorded")
                      ) : snapshot.myCorrect === true ? (
                        <span lang={locale}>{copy("Correct")}</span>
                      ) : snapshot.myCorrect === false ? (
                        <>
                          {reviewItemBefore}
                          <span lang={locale}>
                            {t(
                              uxBeta
                                ? "live.roundSetup.item.question"
                                : "live.roundSetup.item.checkpoint",
                            )}
                          </span>
                          {reviewItemAfter}
                        </>
                      ) : (
                        t("live.roundPlay.answerRevealed")
                      )}
                    </strong>
                    {snapshot.explanation ? <div lang="">{snapshot.explanation}</div> : null}
                    {snapshot.feedback ? <div lang="">{snapshot.feedback}</div> : null}
                  </div>
                ) : null}
              </section>
            ) : null}
            {snapshot?.phase === "finished" && snapshot.competitionStandings ? (
              <div
                className={styles.resultsStage}
                data-participant-entrance="finish"
                data-testid="participant-final-results"
              >
                <CompetitionDashboard
                  variant="participant"
                  headingLevel={1}
                  standings={snapshot.competitionStandings}
                  finished
                  participantId={snapshot.myParticipantId ?? undefined}
                />
              </div>
            ) : null}
            {snapshot?.phase === "finished" ? (
              snapshot.question?.type === "word_cloud" &&
              snapshot.settings.wordCloudMode === "live" &&
              snapshot.roundId ? (
                <TextLiveResults
                  sessionId={sessionId}
                  roundId={snapshot.roundId}
                  version={snapshot.version}
                  phase={snapshot.phase}
                  credential={textReadAuthorized ? mediaCredential : ""}
                  freshness={textReadEpoch}
                  role="participant"
                  liveWordCloud
                />
              ) : null
            ) : null}
            {snapshot?.phase === "finished" ? (
              <section className={`live-card ${styles.card} ${styles.completion}`}>
                <p className="eyebrow">{t("live.presenter.roundComplete")}</p>
                {snapshot.competitionStandings ? (
                  <h2 className={styles.title}>{t("live.roundPlay.complete")}</h2>
                ) : (
                  <h1 className={styles.title} data-participant-entrance="finish">
                    {t("live.roundPlay.complete")}
                  </h1>
                )}
                {myRow ? (
                  <p>
                    <ParticipantIdentity
                      avatarId={myRow.avatarId}
                      nickname={myRow.nickname}
                      size="medium"
                    />
                  </p>
                ) : null}
                <ParticipantCompletion snapshot={snapshot} score={myRow?.score} />
                <ScoredResponseReceipt responseSummary={snapshot.myScoredResponseSummary} />
              </section>
            ) : null}
          </div>
          {snapshot && mediaCredential ? (
            <RoundParticipantSidebar
              snapshot={snapshot}
              sessionId={sessionId}
              token={mediaCredential}
              audiencePanelKey={audiencePanelKey}
              realtimeBatch={audienceRealtimeBatch}
              audienceSyncRevision={audienceSyncRevision}
              qnaRevision={qnaRevision}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
