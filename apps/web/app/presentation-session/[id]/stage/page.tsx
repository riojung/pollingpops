"use client";

import { useParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  NATIVE_DESIGN_THEMES,
  NATIVE_DESIGN_FONTS,
} from "../../../../lib/presentation-native-design";
import {
  PresentationStageSnapshotSchema,
  type PresentationStageSnapshot,
} from "@openround/contracts";
import { apiFetch, ApiClientError } from "../../../../lib/api";
import type { ResultChartView } from "../../../../components/choice-response-chart";
import { useLocale } from "../../../../components/locale-provider";
import { ProjectorSpotlight } from "../../../../components/projector-spotlight";
import { presentationDeliveryCopy } from "../../../../lib/i18n/presentation-delivery-copy";
import { qnaModerationCopy } from "../../../../lib/i18n/qna-moderation-copy";
import { formatNumber } from "../../../../lib/i18n/format";
import {
  capturePresentationStagePass,
  rejectPresentationStagePass,
} from "../../../../lib/presentation-stage-pass";
import {
  presentationRemainingSeconds,
  shouldApplyPresentationSnapshot,
} from "../../../../lib/presentation-realtime";
import { PresentationDeliveryBlock } from "../../../../components/presentation-live/delivery-block";
import { PresentationSpatialDelivery } from "../../../../components/presentation-live/presentation-spatial-delivery";
import { presentationInteractionRuntime } from "../../../../lib/presentation-interaction-runtime";
import { PresentationOpinionResults } from "../../../../components/presentation-live/opinion-results";
import { PresentationSingleChoicePollResults } from "../../../../components/presentation-live/single-choice-poll-results";
import { PresentationTextResults } from "../../../../components/presentation-live/text-results";
import { isTextQuestion } from "../../../../lib/text-response";
import { presentationOpinionSummaryFor } from "../../../../lib/presentation-opinion-response";
import { PresentationDeliveryJoinAccess } from "../../../../components/presentation-live/delivery-join-access";
import { RecoveryPackLiveCardView } from "../../../../components/recovery-pack-live-card";
import { Brand } from "../../../../components/brand";
import { stageDisplayCopy } from "../../../../components/presentation-live/stage-display-copy";
import { useStageSetupPopup } from "../../../../components/presentation-live/stage-setup-popup";
import { useExperienceMotionReduced } from "../../../../lib/experience-motion";
import { ExperiencePreferences } from "../../../../components/experience-preferences";
import { TeamRecognition } from "../../../../components/team-recognition";
import { PresentationFinalStandings } from "../../../../components/presentation-live/presentation-final-standings";
import { presentationLiveCueFor } from "../../../../lib/presentation-live-cues";
import {
  animatePresentationOpinionReveal,
  animatePresentationSlideEntrance,
} from "../../../../lib/presentation-stage-effects";
import { playPresentationCue } from "../../../../lib/sound";
import { useRoomAudio } from "../../../../lib/use-room-audio";
import display from "../../../../components/presentation-live/stage-display.module.css";
import styles from "../../../../components/presentation-live/audience-workspace.module.css";

const storage = {
  getItem: (key: string) => window.sessionStorage.getItem(key),
  setItem: (key: string, value: string) => window.sessionStorage.setItem(key, value),
  removeItem: (key: string) => window.sessionStorage.removeItem(key),
};
const stagePollIntervalMs = 2_000;
const stageSnapshotMaxAgeMs = 10_000;

function StageMedia({
  sessionId,
  token,
  mediaId,
  altText,
}: {
  sessionId: string;
  token: string;
  mediaId: string | null;
  altText: string | null;
}) {
  const { locale } = useLocale();
  const copy = presentationDeliveryCopy(locale);
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSource("");
    setFailed(false);
    if (!mediaId) return;
    const abort = new AbortController();
    void apiFetch<{ downloadUrl: string }>(
      `/v1/presentation-sessions/${sessionId}/stage-media/${mediaId}`,
      {
        credentials: "omit",
        cache: "no-store",
        headers: { authorization: `Bearer ${token}` },
        signal: abort.signal,
      },
    )
      .then(({ downloadUrl }) => {
        if (!abort.signal.aborted) setSource(downloadUrl);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [mediaId, sessionId, token]);
  if (!mediaId) return null;
  return source ? (
    <img
      src={source}
      alt={altText ?? ""}
      className="question-media"
      width={640}
      height={360}
      onError={() => {
        setSource("");
        setFailed(true);
      }}
    />
  ) : failed ? (
    <p className={styles.mediaFallback} role="status">
      {copy("imageUnavailable")}
      {altText ? (
        <>
          {" "}
          <span lang="">{altText}</span>
        </>
      ) : null}
    </p>
  ) : (
    <p role="status">{copy("loadingImage")}</p>
  );
}

function PresentationAudienceStage({ sessionId: id }: { sessionId: string }) {
  const { locale } = useLocale();
  const copy = presentationDeliveryCopy(locale);
  const [snapshot, setSnapshot] = useState<PresentationStageSnapshot | null>(null);
  const latest = useRef<PresentationStageSnapshot | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const capturedPass = useRef<{ captured: boolean; pass: string | null }>({
    captured: false,
    pass: null,
  });
  const [unavailable, setUnavailable] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [snapshotRevalidated, setSnapshotRevalidated] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const receivedAt = useRef(Date.now());
  const [fullScreenSupported, setFullScreenSupported] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [fullScreenError, setFullScreenError] = useState(false);
  const [exitError, setExitError] = useState(false);
  const [focusView, setFocusView] = useState(false);
  const [pollChart, setPollChart] = useState<ResultChartView>("bars");
  const [controlsVisible, setControlsVisible] = useState(true);
  const [requestingFullScreen, setRequestingFullScreen] = useState(false);
  const screen = stageDisplayCopy(locale);
  const setup = useStageSetupPopup();
  const displayRef = useRef<HTMLElement>(null);
  const slideRef = useRef<HTMLElement>(null);
  const previousSlide = useRef<string | undefined>(undefined);
  const previousOpinion = useRef<string | undefined>(undefined);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const controlsTimer = useRef<number | undefined>(undefined);
  const activeFullScreen = useRef(false);
  const fullScreenRequest = useRef(0);
  const fullScreenBusy = useRef(false);
  const reducedMotion = useExperienceMotionReduced();
  const stageSnapshotIsCurrent =
    !!token &&
    !unavailable &&
    !reconnecting &&
    snapshotRevalidated &&
    now - receivedAt.current < stageSnapshotMaxAgeMs;
  const roomAudio = useRoomAudio(
    stageSnapshotIsCurrent && snapshot?.status === "active" && snapshot.phase === "lobby",
  );

  useEffect(() => {
    setSnapshot(null);
    latest.current = null;
    setUnavailable(false);
    setReconnecting(false);
    setSnapshotRevalidated(false);
    if (!capturedPass.current.captured) {
      capturedPass.current = {
        captured: true,
        pass: capturePresentationStagePass({
          sessionId: id,
          location: window.location,
          history: window.history,
          storage,
        }),
      };
    }
    const pass = capturedPass.current.pass;
    setToken(pass);
    if (!pass) {
      setUnavailable(true);
      return;
    }
    let disposed = false;
    let recovering = false;
    let connectionGeneration = 0;
    let timer: number | undefined;
    const abort = new AbortController();
    function markSnapshotStale() {
      connectionGeneration++;
      setSnapshotRevalidated(false);
    }
    const invalidate = () => {
      rejectPresentationStagePass(storage, id, pass);
      capturedPass.current.pass = null;
      latest.current = null;
      setSnapshot(null);
      setToken(null);
      setUnavailable(true);
    };
    const poll = async () => {
      let delay = stagePollIntervalMs;
      const generation = connectionGeneration;
      try {
        const response = await apiFetch<{ snapshot: unknown }>(
          `/v1/presentation-sessions/${id}/stage?slideTransition=1&slideTransitionVersion=2&singleChoicePollResults=1&finalStandings=1&qnaSpotlight=1`,
          {
            credentials: "omit",
            cache: "no-store",
            headers: { authorization: `Bearer ${pass}` },
            signal: abort.signal,
          },
        );
        if (disposed) return;
        const parsed = PresentationStageSnapshotSchema.safeParse(response.snapshot);
        if (!parsed.success || parsed.data.sessionId !== id) {
          invalidate();
          return;
        }
        const previous = latest.current;
        const incoming = parsed.data;
        if (shouldApplyPresentationSnapshot(previous, incoming)) {
          // A poll served by an older API may omit a transition already read for this version.
          if (
            previous?.slideTransition &&
            previous.presentationVersionId === incoming.presentationVersionId
          ) {
            incoming.slideTransition ??= previous.slideTransition;
          }
          const cue = recovering ? undefined : presentationLiveCueFor(previous, incoming);
          latest.current = incoming;
          receivedAt.current = Date.now();
          setSnapshot(incoming);
          if (generation === connectionGeneration && window.navigator.onLine !== false) {
            setSnapshotRevalidated(true);
          }
          if (cue) playPresentationCue(cue);
        }
        recovering = false;
        setReconnecting(false);
      } catch (caught) {
        if (disposed) return;
        setSnapshotRevalidated(false);
        if (caught instanceof ApiClientError && [401, 403, 404, 410].includes(caught.status)) {
          invalidate();
          return;
        }
        recovering = true;
        setReconnecting(true);
        if (caught instanceof ApiClientError && caught.retryAfterSeconds !== undefined)
          delay = Math.max(delay, Math.min(60_000, caught.retryAfterSeconds * 1_000));
      }
      if (!disposed) timer = window.setTimeout(() => void poll(), delay);
    };
    window.addEventListener("offline", markSnapshotStale);
    window.addEventListener("online", markSnapshotStale);
    void poll();
    return () => {
      disposed = true;
      abort.abort();
      window.removeEventListener("offline", markSnapshotStale);
      window.removeEventListener("online", markSnapshotStale);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    setFullScreenSupported(
      typeof displayRef.current?.requestFullscreen === "function" &&
        document.fullscreenEnabled !== false,
    );
    const update = () => {
      const active = document.fullscreenElement === displayRef.current;
      const exited = activeFullScreen.current && !active;
      activeFullScreen.current = active;
      setFullScreen(active);
      if (active) {
        setFocusView(true);
        setFullScreenError(false);
      } else if (exited) {
        setFocusView(false);
        setExitError(false);
        window.requestAnimationFrame(() => returnFocus.current?.focus({ preventScroll: true }));
      }
    };
    update();
    document.addEventListener("fullscreenchange", update);
    return () => {
      fullScreenRequest.current++;
      window.clearInterval(timer);
      if (controlsTimer.current !== undefined) window.clearTimeout(controlsTimer.current);
      document.removeEventListener("fullscreenchange", update);
    };
  }, []);

  function revealControls() {
    setControlsVisible(true);
    if (controlsTimer.current !== undefined) window.clearTimeout(controlsTimer.current);
    controlsTimer.current = window.setTimeout(() => setControlsVisible(false), 2_400);
  }
  useEffect(() => {
    if (!focusView) return;
    displayRef.current?.focus({ preventScroll: true });
    revealControls();
    return () => {
      if (controlsTimer.current !== undefined) window.clearTimeout(controlsTimer.current);
    };
  }, [focusView]);

  async function leaveFocusView() {
    fullScreenRequest.current++;
    setExitError(false);
    try {
      if (document.fullscreenElement === displayRef.current) await document.exitFullscreen();
      setFocusView(false);
      setFullScreenError(false);
      window.requestAnimationFrame(() => returnFocus.current?.focus({ preventScroll: true }));
    } catch {
      setExitError(true);
      revealControls();
    }
  }
  async function toggleFullScreen() {
    if (document.fullscreenElement === displayRef.current) {
      await leaveFocusView();
      return;
    }
    if (fullScreenBusy.current) return;
    const element = displayRef.current;
    if (!element) return;
    setFocusView(true);
    setFullScreenError(false);
    setExitError(false);
    if (typeof element.requestFullscreen !== "function" || document.fullscreenEnabled === false)
      return;
    const request = ++fullScreenRequest.current;
    fullScreenBusy.current = true;
    setRequestingFullScreen(true);
    try {
      // Request synchronously in this click's user activation; opening a second
      // window never grants this stage an automatic fullscreen request.
      await element.requestFullscreen({ navigationUI: "hide" });
      if (request !== fullScreenRequest.current && document.fullscreenElement === element)
        await document.exitFullscreen();
    } catch {
      if (request === fullScreenRequest.current) setFullScreenError(true);
    } finally {
      fullScreenBusy.current = false;
      if (displayRef.current === element) setRequestingFullScreen(false);
    }
  }

  const remaining = presentationRemainingSeconds(snapshot, receivedAt.current, now);
  const spotlight =
    stageSnapshotIsCurrent && snapshot?.status === "active" ? snapshot.qnaSpotlight : undefined;
  const slideCovered = Boolean(spotlight);
  const spotlightQuestionId = spotlight?.questionId;
  const opinionSummary = presentationOpinionSummaryFor(snapshot);
  const singleChoicePoll = snapshot?.singleChoicePollSummary;
  const slideBlockId =
    spotlight || snapshot?.phase === "lobby" || snapshot?.phase === "finished"
      ? undefined
      : snapshot?.currentBlock?.id;
  const opinionBlockId = slideBlockId ? (singleChoicePoll ?? opinionSummary)?.blockId : undefined;
  const slideTransition = snapshot?.slideTransition;

  useLayoutEffect(() => {
    const changedSlide = previousSlide.current !== slideBlockId;
    previousSlide.current = slideBlockId;
    const slide = slideRef.current;
    if (!slideBlockId || !changedSlide || !slide) return;

    // Reset reused scroll containers while keeping the stage and its focus in place.
    const origin = { top: 0, left: 0, behavior: "instant" } as const;
    slide.scrollTo(origin);
    for (const results of slide.querySelectorAll<HTMLElement>("[data-opinion-results-scroll]")) {
      results.scrollTo(origin);
    }
    if (reducedMotion) return;

    const entrance = animatePresentationSlideEntrance(slide, slideTransition);
    return () => entrance?.cancel();
  }, [slideBlockId, slideTransition, reducedMotion]);

  useLayoutEffect(() => {
    const revealedOpinion = previousOpinion.current !== opinionBlockId;
    previousOpinion.current = opinionBlockId;
    const slide = slideRef.current;
    if (!opinionBlockId || !revealedOpinion || reducedMotion || !slide) return;

    return animatePresentationOpinionReveal(slide);
  }, [opinionBlockId, reducedMotion]);

  useLayoutEffect(() => {
    if (spotlightQuestionId) slideRef.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [spotlightQuestionId]);

  const questionDesign =
    snapshot?.currentBlock?.kind === "question" ? snapshot.currentBlock.design : undefined;
  const questionPalette = questionDesign ? NATIVE_DESIGN_THEMES[questionDesign.theme] : undefined;
  const questionStyle: CSSProperties | undefined =
    questionPalette && questionDesign
      ? {
          background: questionPalette.background,
          color: questionPalette.text,
          fontFamily: NATIVE_DESIGN_FONTS[questionDesign.font],
        }
      : undefined;
  const textResults =
    snapshot?.currentBlock?.kind === "question" &&
    isTextQuestion(snapshot.currentBlock.question.type) &&
    ["question_reveal", "intervention"].includes(snapshot.phase);
  const finishedStageIsCurrent = stageSnapshotIsCurrent && snapshot?.status === "finished";
  const finalStandings = finishedStageIsCurrent ? snapshot.finalStandings : undefined;
  const completion = (
    <>
      <h1>{copy("complete")}</h1>
      <p>{copy("thanks")}</p>
    </>
  );
  return (
    <main
      ref={displayRef}
      className={`${styles.theaterPage} ${display.screen}`}
      data-audience-stage
      data-stage-focus={focusView ? "true" : "false"}
      data-stage-motion={reducedMotion ? "reduced" : "full"}
      data-stage-controls-visible={controlsVisible ? "true" : "false"}
      tabIndex={-1}
      lang={locale}
      onPointerMove={() => {
        if (focusView) revealControls();
      }}
      onPointerDown={() => {
        if (focusView) revealControls();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && focusView && !document.fullscreenElement) {
          event.preventDefault();
          void leaveFocusView();
        }
      }}
    >
      <div
        className={display.focusTools}
        data-stage-focus-controls
        data-error={fullScreenError || exitError ? "true" : undefined}
        hidden={!focusView}
        role="group"
        aria-label={screen.focus}
      >
        <div>
          <button type="button" onClick={() => void leaveFocusView()}>
            {screen.exitFocus}
          </button>
          {!fullScreen && fullScreenSupported ? (
            <button
              type="button"
              disabled={requestingFullScreen}
              onClick={() => void toggleFullScreen()}
            >
              {copy("enterFullScreen")}
            </button>
          ) : null}
        </div>
        {focusView && snapshot ? (
          <div className={display.focusPreferences}>
            <ExperiencePreferences soundCues appearance="surface" roomAudio={roomAudio} />
          </div>
        ) : null}
        <p>{screen.focusHelp}</p>
        {!fullScreenSupported ? <p role="status">{screen.fallback}</p> : null}
        {fullScreenError ? (
          <p role="alert">
            {copy("fullScreenError")} {screen.rejected}
          </p>
        ) : null}
        {exitError ? <p role="alert">{screen.exitRejected}</p> : null}
      </div>
      <div className={`${styles.theaterLayout} ${display.layout}`}>
        <header
          className={`${styles.theaterHeader} ${display.chrome}`}
          data-stage-header
          hidden={focusView}
        >
          <Brand />
          <p className={styles.theaterTitle} lang={snapshot ? "" : locale}>
            {snapshot?.title ?? copy("audienceSlide")}
          </p>
          <div className={styles.theaterMeta}>
            {!focusView && snapshot ? (
              <ExperiencePreferences soundCues appearance="surface" roomAudio={roomAudio} />
            ) : null}
            {snapshot ? (
              <>
                <p>{copy("joinCodeHeader", { code: snapshot.code })}</p>
                <p>
                  {snapshot.phase === "lobby"
                    ? copy("ready")
                    : snapshot.phase === "finished"
                      ? copy("complete")
                      : copy("progress", {
                          current: formatNumber(locale, snapshot.currentBlockIndex + 1),
                          total: formatNumber(locale, snapshot.blockCount),
                        })}
                </p>
                {remaining !== null ? (
                  <p aria-live="off">
                    {copy("secondsRemaining", { count: formatNumber(locale, remaining) })}
                  </p>
                ) : null}
              </>
            ) : null}
            <button
              type="button"
              disabled={!fullScreenSupported || requestingFullScreen}
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                void toggleFullScreen();
              }}
            >
              {copy(fullScreen ? "exitFullScreen" : "enterFullScreen")}
            </button>
            <button
              type="button"
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                setFullScreenError(false);
                setFocusView(true);
              }}
            >
              {screen.focus}
            </button>
            <details ref={setup.detailsRef} className={display.setup} onToggle={setup.position}>
              <summary>{screen.setup}</summary>
              <div ref={setup.popupRef} data-stage-setup-popup="display">
                <p>{screen.stageHelp}</p>
                <p>{screen.privacy}</p>
              </div>
            </details>
          </div>
        </header>
        {!fullScreenSupported && !focusView ? (
          <p className={styles.theaterNotice}>{copy("fullScreenUnavailable")}</p>
        ) : null}
        {fullScreenError && !focusView ? (
          <p className={styles.theaterNotice} role="alert">
            {copy("fullScreenError")}
          </p>
        ) : null}
        {unavailable ? (
          <section className={`${styles.theaterCanvas} ${display.canvas}`}>
            <div>
              <h1>{copy("unavailable")}</h1>
              <p role="alert">{copy("accessExpired")}</p>
            </div>
          </section>
        ) : !snapshot || !token ? (
          <section className={`${styles.theaterCanvas} ${display.canvas}`}>
            <h1>{copy("connecting")}</h1>
          </section>
        ) : (
          <>
            {reconnecting ? (
              <p className={styles.theaterNotice} role="status">
                {copy("reconnecting")}
              </p>
            ) : null}
            <div className={display.chrome} data-stage-spatial hidden={focusView}>
              <PresentationSpatialDelivery
                compact
                spatial={snapshot.spatial}
                currentBlockIndex={snapshot.currentBlockIndex}
                phase={snapshot.phase}
                sourceKey={`${id}:${snapshot.presentationVersionId}`}
              />
            </div>
            <section
              ref={slideRef}
              aria-label={copy("audienceSlide")}
              style={spotlight ? undefined : questionStyle}
              className={`${styles.theaterCanvas} ${display.canvas}${spotlight ? ` ${display.spotlightCanvas}` : ""}`}
              data-stage-slide
              data-kind={
                spotlight
                  ? "qna-spotlight"
                  : snapshot.phase === "lobby" || snapshot.phase === "finished"
                    ? snapshot.phase
                    : snapshot.currentBlock?.kind
              }
              data-results={
                !spotlight && (singleChoicePoll || opinionSummary || textResults)
                  ? "true"
                  : undefined
              }
              tabIndex={0}
            >
              {/* Keep the active slide mounted so its viewer-local reveals survive the spotlight. */}
              {snapshot.phase === "lobby" ? (
                <div
                  className={`${styles.theaterBody} ${display.body}`}
                  hidden={slideCovered}
                  inert={slideCovered}
                >
                  <h1 lang="">{snapshot.title}</h1>
                  <p>{copy("joinWaiting")}</p>
                </div>
              ) : snapshot.phase === "finished" ? (
                <div className={`${styles.theaterBody} ${display.body}`}>
                  {finalStandings ? (
                    <PresentationFinalStandings
                      focusFallbackRef={displayRef}
                      reducedMotion={reducedMotion}
                      standings={finalStandings}
                    >
                      {completion}
                    </PresentationFinalStandings>
                  ) : (
                    completion
                  )}
                  {finishedStageIsCurrent ? (
                    <TeamRecognition focusFallbackRef={displayRef} />
                  ) : null}
                </div>
              ) : snapshot.currentBlock ? (
                <div
                  className={`${styles.theaterBody} ${display.body}${snapshot.currentBlock.kind === "content" ? ` ${styles.theaterFrame}` : ""}${singleChoicePoll || opinionSummary || textResults ? ` ${styles.theaterResults}` : ""}`}
                  hidden={slideCovered}
                  inert={slideCovered}
                >
                  {textResults &&
                  snapshot.currentBlock.kind === "question" &&
                  isTextQuestion(snapshot.currentBlock.question.type) ? (
                    <>
                      <h1 lang="">{snapshot.currentBlock.question.prompt}</h1>
                      <PresentationTextResults
                        sessionId={id}
                        blockId={snapshot.currentBlock.id}
                        type={snapshot.currentBlock.question.type}
                        revision={snapshot.revision}
                        seq={snapshot.seq}
                        phase={snapshot.phase}
                        projection="stage"
                        credential={token}
                        compact
                      />
                      <StageMedia
                        key={`${snapshot.currentBlock.id}:${snapshot.currentBlock.question.mediaId}`}
                        sessionId={id}
                        token={token}
                        mediaId={snapshot.currentBlock.question.mediaId}
                        altText={snapshot.currentBlock.question.mediaAlt}
                      />
                      {snapshot.revealedAnswer?.explanation ? (
                        <p lang="">{snapshot.revealedAnswer.explanation}</p>
                      ) : null}
                    </>
                  ) : (singleChoicePoll || opinionSummary) &&
                    snapshot.currentBlock.kind === "question" ? (
                    <>
                      <h1 lang="">{snapshot.currentBlock.question.prompt}</h1>
                      {singleChoicePoll ? (
                        <PresentationSingleChoicePollResults
                          summary={singleChoicePoll}
                          choices={snapshot.currentBlock.question.choices}
                          view={pollChart}
                          onChange={setPollChart}
                          focusFallbackRef={displayRef}
                        />
                      ) : opinionSummary ? (
                        <PresentationOpinionResults summary={opinionSummary} compact showChart />
                      ) : null}
                      <StageMedia
                        key={`${snapshot.currentBlock.id}:${snapshot.currentBlock.question.mediaId}`}
                        sessionId={id}
                        token={token}
                        mediaId={snapshot.currentBlock.question.mediaId}
                        altText={snapshot.currentBlock.question.mediaAlt}
                      />
                      {snapshot.revealedAnswer?.explanation ? (
                        <p lang="">{snapshot.revealedAnswer.explanation}</p>
                      ) : null}
                    </>
                  ) : (
                    <PresentationDeliveryBlock
                      block={snapshot.currentBlock}
                      fixedLayout={focusView}
                      interactionRuntime={{
                        ...presentationInteractionRuntime(snapshot, { mode: "live_audience" }),
                        covered: slideCovered,
                      }}
                      interactionSourceKey={JSON.stringify([id, token, reconnecting])}
                      revealedAnswer={snapshot.revealedAnswer}
                      renderMedia={(mediaId, altText) => (
                        <StageMedia
                          key={`${snapshot.currentBlock?.id}:${mediaId}`}
                          sessionId={id}
                          token={token}
                          mediaId={mediaId}
                          altText={altText}
                        />
                      )}
                    />
                  )}
                  {snapshot.phase === "intervention" && snapshot.recoveryPackIntervention ? (
                    <RecoveryPackLiveCardView card={snapshot.recoveryPackIntervention.card} />
                  ) : null}
                </div>
              ) : (
                <p hidden={slideCovered}>{copy("waiting")}</p>
              )}
              {spotlight ? (
                <ProjectorSpotlight
                  body={spotlight.body}
                  layout="canvas"
                  title={qnaModerationCopy(locale)("Audience Q&A")}
                />
              ) : null}
            </section>
            <footer
              className={`${styles.theaterFooter} ${display.chrome}`}
              data-stage-footer
              hidden={focusView}
            >
              <PresentationDeliveryJoinAccess code={snapshot.code} />
            </footer>
          </>
        )}
      </div>
    </main>
  );
}

export default function PresentationAudienceStagePage() {
  const { id } = useParams<{ id: string }>();
  return <PresentationAudienceStage key={id} sessionId={id} />;
}
