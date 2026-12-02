"use client";

import { useParams } from "next/navigation";
import { CompetitionDashboard } from "../../../components/competition-dashboard";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EventEnvelope, SessionSnapshot } from "@openround/contracts";
import { currentRoundClientCapabilities, ROUND_CLIENT_UPDATE_MESSAGE } from "@openround/contracts";
import { Brand } from "../../../components/brand";
import {
  AudiencePanel,
  enqueueAudienceRealtimeUpdate,
  type AudienceRealtimeBatch,
} from "../../../components/audience-panel";
import { ExperiencePreferences } from "../../../components/experience-preferences";
import { Countdown } from "../../../components/countdown";
import { JoinAccess } from "../../../components/join-access";
import { useLocale } from "../../../components/locale-provider";
import { ParticipantIdentity } from "../../../components/participant-avatar";
import { ProjectorSpotlight } from "../../../components/projector-spotlight";
import { QuestionMedia } from "../../../components/question-media";
import { RecoveryPackLiveCardView } from "../../../components/recovery-pack-live-card";
import { ResponseDistributionView } from "../../../components/response-distribution";
import type { ResultChartView } from "../../../components/choice-response-chart";
import { TeamRecognition } from "../../../components/team-recognition";
import { TextLiveResults } from "../../../components/text-live-results";
import {
  getExperienceMotionReduced,
  useExperienceMotionReduced,
} from "../../../lib/experience-motion";
import { isTextQuestion } from "../../../lib/text-response";
import { formatNumber } from "../../../lib/i18n/format";
import { qnaModerationCopy } from "../../../lib/i18n/qna-moderation-copy";
import {
  audienceContextKey,
  createAudienceRealtimeReceipt,
  createRealtimeClient,
  withRealtimeReceipt,
} from "../../../lib/realtime";
import { experienceThemeStyle, experienceColorScheme } from "../../../lib/theme";
import { playPresenterCue } from "../../../lib/sound";
import { useRoomAudio } from "../../../lib/use-room-audio";
import { clientUuid } from "../../../lib/uuid";
import liveTheme from "../../../components/round-live-theme.module.css";
import { roundLiveCueFor } from "../../../lib/round-live-cues";
import { presenterResponseDistribution } from "./presenter-effects";
import { useProjectorSpotlight } from "./use-projector-spotlight";

type Ack<T> = { data?: T; error?: { message: string } };
type FinalStandingsDisplay = "automatic" | "held" | "revealed";

function focusRevealedStandings(heading: HTMLHeadingElement | null) {
  heading?.focus();
}

export default function PresenterPage() {
  const { sessionId, policyKey } = useParams<{ sessionId: string; policyKey?: string }>();
  const { locale, t } = useLocale();
  const tRef = useRef(t);
  tRef.current = t;
  const socket = useMemo(createRealtimeClient, []);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const snapshotRef = useRef<SessionSnapshot | null>(null);
  const [finalStandingsDisplay, setFinalStandingsDisplay] = useState<{
    sessionId: string;
    mode: FinalStandingsDisplay;
  } | null>(null);
  const finalStandingsKey = `openround:presenter-hold-final-standings:${sessionId}`;
  const closePresenterRef = useRef<HTMLButtonElement>(null);
  const [distributionReveal, setDistributionReveal] = useState<string | null>(null);
  const [responseChart, setResponseChart] = useState<ResultChartView>("bars");
  const reducedMotion = useExperienceMotionReduced();
  const [error, setError] = useState("");
  const [errorIsEnglish, setErrorIsEnglish] = useState(false);
  const [mediaCredential, setMediaCredential] = useState("");
  const [presenterSynchronized, setPresenterSynchronized] = useState(false);
  const [textReadEpoch, setTextReadEpoch] = useState(0);
  const [embedded, setEmbedded] = useState(false);
  const [audienceSyncRevision, setAudienceSyncRevision] = useState(0);
  const [audienceRealtimeBatch, setAudienceRealtimeBatch] = useState<AudienceRealtimeBatch | null>(
    null,
  );
  const audiencePanelKey = useMemo(
    () => (mediaCredential ? `${sessionId}:presenter:${clientUuid()}` : `${sessionId}:presenter`),
    [mediaCredential, sessionId],
  );

  useEffect(() => {
    if (!distributionReveal) return;
    if (reducedMotion) {
      setDistributionReveal(null);
      return;
    }
    const timeout = window.setTimeout(() => setDistributionReveal(null), 600);
    return () => window.clearTimeout(timeout);
  }, [distributionReveal, reducedMotion]);

  useEffect(() => {
    setEmbedded(window.self !== window.top);
    let holdFinalStandings = false;
    try {
      holdFinalStandings = sessionStorage.getItem(finalStandingsKey) === "held";
    } catch {
      // The hold still works in this tab for the current page when storage is restricted.
    }
    setFinalStandingsDisplay({ sessionId, mode: holdFinalStandings ? "held" : "automatic" });
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const fragmentCredential = fragment.get("credential");
    if (fragmentCredential) {
      sessionStorage.setItem(`openround:presenter:${sessionId}`, fragmentCredential);
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    const presenterToken =
      fragmentCredential ?? sessionStorage.getItem(`openround:presenter:${sessionId}`);
    if (!presenterToken) {
      setError(tRef.current("live.presenter.unauthorized"));
      setErrorIsEnglish(false);
      return;
    }
    setMediaCredential(presenterToken);
    let synchronized = false;
    const sync = () =>
      socket.emit(
        "sync.request",
        {
          sessionId,
          role: "presenter",
          clientCapabilities: currentRoundClientCapabilities(),
          hostToken: presenterToken,
          lastSeq: snapshotRef.current?.sessionId === sessionId ? snapshotRef.current.seq : 0,
        },
        (response: Ack<{ snapshot: SessionSnapshot }>) => {
          if (!socket.connected) return;
          if (response.data) {
            const next = response.data.snapshot;
            const previous = snapshotRef.current;
            if (previous?.sessionId !== next.sessionId || next.seq >= previous.seq) {
              snapshotRef.current = next;
              setSnapshot(next);
            }
            synchronized = true;
            setPresenterSynchronized(true);
            setError("");
          } else if (response.error) {
            setPresenterSynchronized(false);
            setTextReadEpoch((current) => current + 1);
            setError(response.error.message);
            setErrorIsEnglish(true);
          } else {
            setError(tRef.current("live.presenter.syncError"));
            setErrorIsEnglish(false);
          }
        },
      );
    const update = withRealtimeReceipt((envelope: EventEnvelope<{ snapshot: SessionSnapshot }>) => {
      const next = envelope.payload.snapshot;
      const previous = snapshotRef.current;
      if (
        next.sessionId !== sessionId ||
        (previous?.sessionId === sessionId && next.seq < previous.seq)
      ) {
        return;
      }
      const cue = synchronized ? roundLiveCueFor(previous, next, envelope.type) : undefined;
      if (cue) playPresenterCue(next.experienceTheme, cue);
      if (next.roundId !== previous?.roundId) setDistributionReveal(null);
      if ((cue === "lock" || cue === "reveal") && !presenterResponseDistribution(previous)) {
        const distribution = presenterResponseDistribution(next);
        if (
          (distribution?.kind === "choice" || distribution?.kind === "rating") &&
          next.experienceTheme.motion !== "calm" &&
          !getExperienceMotionReduced()
        ) {
          setDistributionReveal(next.roundId);
        }
      }
      if (audienceContextKey(next) !== audienceContextKey(previous)) {
        setAudienceSyncRevision((current) => current + 1);
      }
      snapshotRef.current = next;
      setSnapshot(next);
      if (envelope.type === "response.moderated") setTextReadEpoch((current) => current + 1);
    });
    const audienceUpdate = createAudienceRealtimeReceipt((gap, envelope) =>
      setAudienceRealtimeBatch((current) =>
        enqueueAudienceRealtimeUpdate(current, { gap, envelope }),
      ),
    );
    socket.on("client.update.required", () => {
      setError(ROUND_CLIENT_UPDATE_MESSAGE);
      setErrorIsEnglish(true);
    });
    socket.on("connect", () => {
      synchronized = false;
      setDistributionReveal(null);
      setPresenterSynchronized(false);
      setAudienceSyncRevision((current) => current + 1);
      sync();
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
    socket.on("disconnect", () => {
      synchronized = false;
      setDistributionReveal(null);
      setPresenterSynchronized(false);
      setTextReadEpoch((current) => current + 1);
    });
    socket.connect();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [finalStandingsKey, sessionId, socket]);

  function updateFinalStandingsDisplay(mode: FinalStandingsDisplay) {
    setFinalStandingsDisplay({ sessionId, mode });
    try {
      if (mode === "held") sessionStorage.setItem(finalStandingsKey, mode);
      else sessionStorage.removeItem(finalStandingsKey);
    } catch {
      // Keep the in-page choice when storage is restricted.
    }
  }

  const dedicatedPresenter = !embedded && !policyKey && snapshot?.sessionId === sessionId;
  const dedicatedPresenterReady = dedicatedPresenter && !error && presenterSynchronized;
  const spotlight = useProjectorSpotlight(
    socket,
    sessionId,
    dedicatedPresenterReady && snapshot.phase !== "finished" ? mediaCredential : "",
  );
  const spotlightTitle = qnaModerationCopy(locale)("Audience Q&A");
  const standings = snapshot?.competitionStandings;
  const mode = finalStandingsDisplay?.sessionId === sessionId ? finalStandingsDisplay.mode : null;
  const finalStandingsHeld =
    dedicatedPresenter &&
    snapshot.phase === "finished" &&
    standings?.status === "final" &&
    standings.completedScoredQuestions > 0 &&
    standings.entries.length > 1 &&
    (standings.entries[0]?.score ?? 0) > 0 &&
    (mode === "held" || mode === null);
  // A recoverable transport loss keeps the client active. A server disconnect ends access.
  const canRevealFinalStandings = finalStandingsHeld && mode === "held" && !error && socket.active;
  const showCompetitionDashboard = Boolean(
    snapshot &&
    standings &&
    !finalStandingsHeld &&
    snapshot.phase !== "lobby" &&
    (snapshot.phase === "finished" ||
      (snapshot.phase !== "intervention" && snapshot.roundKind === "main")),
  );
  const resultsStage = Boolean(
    showCompetitionDashboard &&
    snapshot?.competitionStandings?.status !== "unscored" &&
    (snapshot?.phase === "leaderboard" || snapshot?.phase === "finished"),
  );
  const distribution = presenterResponseDistribution(snapshot);
  const roomAudio = useRoomAudio(dedicatedPresenterReady && snapshot.phase === "lobby");

  return (
    <div
      className={`live-shell${snapshot ? ` ${liveTheme.shell}` : ""}${spotlight ? " presenter-spotlight-shell" : ""}`}
      data-corners={snapshot?.experienceTheme.tokens.corners}
      data-motion={snapshot?.experienceTheme.motion}
      data-pattern={snapshot?.experienceTheme.tokens.pattern}
      data-typography={snapshot?.experienceTheme.tokens.typography}
      data-workspace-color-mode={snapshot?.brandTheme?.colorMode}
      data-experience-color-scheme={experienceColorScheme(snapshot?.experienceTheme)}
      style={experienceThemeStyle(snapshot?.experienceTheme)}
    >
      <header className="shell live-topbar">
        <Brand inverted name={snapshot?.brandTheme?.organizationName} />
        <div className="button-row">
          {dedicatedPresenterReady && snapshot.phase === "finished" ? (
            <TeamRecognition
              allowMotion={snapshot.experienceTheme.motion !== "calm"}
              focusFallbackRef={closePresenterRef}
              key={snapshot.sessionId}
            />
          ) : null}
          <ExperiencePreferences
            finalStandings={
              dedicatedPresenterReady &&
              snapshot.phase !== "finished" &&
              snapshot.settings.resultVisibility === "leaderboard" &&
              (snapshot.intermediateStandingsHeld || (standings && standings.status !== "unscored"))
                ? {
                    held: mode === "held",
                    setHeld: (held) => updateFinalStandingsDisplay(held ? "held" : "automatic"),
                  }
                : undefined
            }
            roomAudio={roomAudio}
            soundCues={Boolean(
              snapshot?.experienceTheme.soundEnabled &&
              snapshot.experienceTheme.soundCue !== "none",
            )}
          />
          {!embedded ? (
            <button
              className="button-quiet small-button"
              lang="en-CA"
              onClick={() => window.close()}
              ref={closePresenterRef}
              type="button"
            >
              Close presenter
            </button>
          ) : (
            <span className="status-pill">{t("live.presenter.readOnly")}</span>
          )}
        </div>
      </header>
      <main
        className={`shell live-stage${spotlight ? " presenter-spotlight-stage" : resultsStage ? " presenter-results-stage" : ""}`}
      >
        <p aria-atomic="true" aria-live="polite" className="sr-only">
          {spotlight ? (
            <>
              {spotlightTitle}. <span lang="">{spotlight.body}</span>
            </>
          ) : snapshot?.phase === "question_open" ? (
            snapshot.question?.prompt ? (
              <>
                {t("live.presenter.checkpointOpen", { prompt: "" })}
                <span lang="">{snapshot.question.prompt}</span>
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
              {t("live.presenter.roundStatus", { status: "" })}
              <span lang="en-CA">{snapshot.phase.replaceAll("_", " ")}</span>
            </>
          ) : (
            t("live.presenter.syncing")
          )}
        </p>
        {spotlight ? <ProjectorSpotlight body={spotlight.body} title={spotlightTitle} /> : null}
        {error ? (
          <section className="live-card">
            <p className="error" lang={errorIsEnglish ? "en-CA" : undefined} role="alert">
              {error}
            </p>
          </section>
        ) : null}
        {!snapshot && !error ? (
          <section className="live-card">
            <p>{t("live.presenter.syncingProgress")}</p>
          </section>
        ) : null}
        {!spotlight && snapshot?.phase === "lobby" ? (
          <section className="live-card" style={{ textAlign: "center" }}>
            <p className="eyebrow">{t("live.presenter.joinAtSite")}</p>
            <div className="session-code">{snapshot.code}</div>
            <JoinAccess code={snapshot.code} size={220} />
            <h2 lang="en-CA">{formatNumber(locale, snapshot.participants.length)} ready</h2>
            <ul className="roster" style={{ justifyContent: "center" }}>
              {snapshot.participants.map((participant) => (
                <li key={participant.id}>
                  <ParticipantIdentity
                    avatarId={participant.avatarId}
                    nickname={participant.nickname}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {!spotlight && snapshot?.question && snapshot.phase !== "finished" && !resultsStage ? (
          <section className="live-card">
            <div className="page-heading" style={{ alignItems: "center" }}>
              <span className="status-pill">
                {snapshot.roundKind === "linked_recheck" ? (
                  t("live.presenter.linkedRecheck")
                ) : snapshot.roundKind === "revote" ? (
                  t("live.presenter.revote")
                ) : (
                  <span lang="en-CA">
                    Checkpoint{" "}
                    {formatNumber(
                      locale,
                      (snapshot.questionPosition ?? snapshot.questionIndex ?? 0) + 1,
                    )}{" "}
                    of {formatNumber(locale, snapshot.questionCount)}
                  </span>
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
            <h1 lang="" style={{ fontSize: "clamp(2.4rem, 6vw, 5rem)" }}>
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
            {snapshot.question.type === "poll" && (snapshot.question.maxSelections ?? 1) > 1 ? (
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
                {snapshot.question.choices.map((choice, index) => {
                  const correct =
                    snapshot.correctResponse?.kind === "choice" &&
                    snapshot.correctResponse.choiceIds.includes(choice.id);
                  return (
                    <div
                      className="answer-button"
                      data-correct={correct || snapshot.correctChoiceId === choice.id || undefined}
                      key={choice.id}
                    >
                      <span aria-hidden="true">{String.fromCharCode(65 + index)}.</span>{" "}
                      <span lang="">{choice.label}</span>
                    </div>
                  );
                })}
              </div>
            ) : snapshot.question.type === "numeric" ? (
              <p className="lead" lang="en-CA">
                Enter a numeric response
                {snapshot.question.unit ? (
                  <>
                    {" "}
                    in <span lang="">{snapshot.question.unit}</span>
                  </>
                ) : null}
                {snapshot.correctResponse?.kind === "numeric" ? (
                  <>
                    . Correct response: <span lang="">{snapshot.correctResponse.value}</span>
                    {snapshot.question.unit ? (
                      <>
                        {" "}
                        <span lang="">{snapshot.question.unit}</span>
                      </>
                    ) : null}
                  </>
                ) : (
                  "."
                )}
              </p>
            ) : snapshot.question.rating ? (
              <p className="lead" lang="en-CA">
                Rate from {formatNumber(locale, snapshot.question.rating.min)} (
                {<span lang="">{snapshot.question.rating.minLabel}</span>}) to{" "}
                {formatNumber(locale, snapshot.question.rating.max)} (
                {<span lang="">{snapshot.question.rating.maxLabel}</span>}).
              </p>
            ) : null}
            {snapshot.phase === "intervention" && snapshot.intervention ? (
              <p className="notice">
                {snapshot.intervention.type === "peer_discussion"
                  ? t("live.presenter.discuss")
                  : snapshot.intervention.type === "example"
                    ? t("live.presenter.example")
                    : snapshot.intervention.type === "explain"
                      ? t("live.presenter.clarifying")
                      : t("live.presenter.shortBreak")}
              </p>
            ) : null}
            {snapshot.phase === "intervention" && snapshot.recoveryPackCard ? (
              <RecoveryPackLiveCardView card={snapshot.recoveryPackCard} />
            ) : null}
            {snapshot.explanation ? (
              <p className="notice" lang="">
                {snapshot.explanation}
              </p>
            ) : null}
            {isTextQuestion(snapshot.question.type) && snapshot.roundId ? (
              <TextLiveResults
                liveWordCloud={
                  snapshot.question.type === "word_cloud" &&
                  snapshot.settings.wordCloudMode === "live"
                }
                sessionId={sessionId}
                roundId={snapshot.roundId}
                version={snapshot.version}
                phase={snapshot.phase}
                credential={presenterSynchronized ? mediaCredential : ""}
                freshness={textReadEpoch}
                role="presenter"
              />
            ) : null}
            {distribution ? (
              <ResponseDistributionView
                key={snapshot.roundId}
                animate={
                  !reducedMotion &&
                  distributionReveal !== null &&
                  distributionReveal === snapshot.roundId &&
                  (snapshot.phase === "question_locked" || snapshot.phase === "question_reveal")
                }
                chart={
                  embedded ? { view: "bars" } : { view: responseChart, onChange: setResponseChart }
                }
                distribution={distribution}
                variant="presenter"
              />
            ) : null}
            {!snapshot.competitionStandings &&
            snapshot.phase === "leaderboard" &&
            snapshot.settings.resultVisibility === "leaderboard" &&
            snapshot.settings.standingsTiming !== "on_demand" ? (
              <ol style={{ fontSize: "1.4rem", lineHeight: 1.8 }}>
                {snapshot.participants.slice(0, 5).map((participant) => (
                  <li key={participant.id}>
                    <ParticipantIdentity
                      avatarId={participant.avatarId}
                      nickname={participant.nickname}
                    />{" "}
                    · {formatNumber(locale, participant.score)}
                  </li>
                ))}
              </ol>
            ) : null}
          </section>
        ) : null}
        {!spotlight && snapshot && standings && showCompetitionDashboard ? (
          <CompetitionDashboard
            variant="presenter"
            standings={standings}
            finished={snapshot.phase === "finished"}
            compact={snapshot.phase !== "finished" && snapshot.phase !== "leaderboard"}
            headingLevel={resultsStage ? 1 : 2}
            headingRef={
              dedicatedPresenter && snapshot.phase === "finished" && mode === "revealed"
                ? focusRevealedStandings
                : undefined
            }
          />
        ) : null}
        {finalStandingsHeld ? (
          <section className="live-card" style={{ textAlign: "center" }}>
            <h1>{t("live.presenter.roundComplete")}</h1>
            <p className="lead">
              {t(
                canRevealFinalStandings
                  ? "live.experience.finalStandingsHeld"
                  : "live.presenter.syncing",
              )}
            </p>
            <button
              className="button"
              disabled={!canRevealFinalStandings}
              onClick={() => updateFinalStandingsDisplay("revealed")}
              type="button"
            >
              {t("live.experience.revealFinalStandings")}
            </button>
          </section>
        ) : null}
        {snapshot?.phase === "finished" &&
        snapshot.question?.type === "word_cloud" &&
        snapshot.settings.wordCloudMode === "live" &&
        snapshot.roundId ? (
          <TextLiveResults
            sessionId={sessionId}
            roundId={snapshot.roundId}
            version={snapshot.version}
            phase={snapshot.phase}
            credential={presenterSynchronized ? mediaCredential : ""}
            freshness={textReadEpoch}
            role="presenter"
            liveWordCloud
          />
        ) : null}
        {snapshot?.phase === "finished" && !snapshot.competitionStandings ? (
          <section className="live-card" style={{ textAlign: "center" }}>
            <p className="eyebrow">{t("live.presenter.roundComplete")}</p>
            <h1 style={{ fontSize: "clamp(3rem, 9vw, 6rem)" }}>{t("live.presenter.thankYou")}</h1>
            <p className="lead" lang="en-CA" style={{ margin: "auto" }}>
              The facilitator now has the results for follow-up.
            </p>
          </section>
        ) : null}
        {!spotlight && snapshot && snapshot.phase !== "finished" && mediaCredential ? (
          resultsStage ? (
            <details className="presenter-audience-disclosure">
              <summary lang="en-CA">Audience</summary>
              <AudiencePanel
                key={audiencePanelKey}
                realtimeBatch={audienceRealtimeBatch}
                role="presenter"
                sessionId={sessionId}
                syncRevision={audienceSyncRevision}
                token={mediaCredential}
              />
            </details>
          ) : (
            <AudiencePanel
              key={audiencePanelKey}
              realtimeBatch={audienceRealtimeBatch}
              role="presenter"
              sessionId={sessionId}
              syncRevision={audienceSyncRevision}
              token={mediaCredential}
            />
          )
        ) : null}
      </main>
    </div>
  );
}
