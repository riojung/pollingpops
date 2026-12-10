"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  currentRoundClientCapabilities,
  SessionSettingsSchema,
  hasTextOpinionQuestions,
  TEXT_RESPONSE_MAX_PER_ROUND,
  type BrandTheme,
  type Entitlements,
  type ExperiencePresetId,
  type QuizDraft,
  type SessionSettings,
  type SessionSnapshot,
  type WorkspaceProductFeatures,
} from "@openround/contracts";
import styles from "./setup.module.css";
import { CreatorBrand } from "../../../../components/brand";
import { contextualHelpHref } from "../../../../lib/contextual-help-links";
import { EventCreditChoice } from "../../../../components/event-credit-choice";
import { ExperiencePicker } from "../../../../components/experience-picker";
import { RoomPasswordOption } from "../../../../components/room-password";
import {
  canProtectRoom,
  roomPasswordFields,
  validRoomPassword,
} from "../../../../lib/room-password";
import { useLocale } from "../../../../components/locale-provider";
import { apiFetch, humanError } from "../../../../lib/api";
import { saveCreatorHostCredential } from "../../../../lib/host-credential-recovery";
import { clientUuid } from "../../../../lib/uuid";
import {
  publishedRoundPreset,
  roundLaunchExperience,
} from "../../../../lib/round-launch-experience";
import { useRoundRehearsalBrand } from "../../../../lib/round-rehearsal-brand";
import { confidenceControlCopy } from "../../../../lib/i18n/confidence-control-copy";
import { liveWordCloudCopy } from "../../../../lib/i18n/live-word-cloud-copy";
import {
  defaultSetupSettings,
  resolveSetupRecipe,
  setupRecipeStorageKey,
  type SetupRecipe,
} from "../../../../lib/setup-recipes";

interface Creator {
  workspaceId: string;
  segment: "education" | "workplace";
}

interface QuizRecord {
  id: string;
  title: string;
  draft: QuizDraft;
  currentVersionId: string | null;
}

interface QuizVersionRecord {
  content: QuizDraft;
}

interface ProductFeatures {
  roundExperiences: boolean;
  audiencePulse: boolean;
  roomChat: boolean;
  liveFlexMode: boolean;
  uxBeta: boolean;
  workspaceShell: boolean;
}

function SetupReview({ uxBeta, children }: { uxBeta: boolean; children: ReactNode }) {
  const { t } = useLocale();
  if (!uxBeta) return <>{children}</>;
  return (
    <details className="panel setup-review">
      <summary>{t("live.roundSetup.reviewSettings")}</summary>
      <p className="muted">{t("live.roundSetup.reviewHelp")}</p>
      {children}
    </details>
  );
}

export default function HostSetupPage() {
  const { quizId } = useParams<{ quizId: string }>();
  const router = useRouter();
  const { locale, t } = useLocale();
  const confidenceCopy = confidenceControlCopy[locale];
  const tRef = useRef(t);
  tRef.current = t;
  const preserveFlexPreferenceRef = useRef(false);
  const [quiz, setQuiz] = useState<QuizRecord | null>(null);
  const [publishedContent, setPublishedContent] = useState<QuizDraft | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [workspaceBrandTheme, setWorkspaceBrandTheme] = useState<BrandTheme | null>(null);
  const [businessManagementEnabled, setBusinessManagementEnabled] = useState(false);
  const [useEventCredit, setUseEventCredit] = useState(false);
  const [protectRoom, setProtectRoom] = useState(false);
  const [joinPassword, setJoinPassword] = useState("");
  const [eventEntitlements, setEventEntitlements] = useState<Entitlements | null>(null);
  const [eventProductFeatures, setEventProductFeatures] = useState<WorkspaceProductFeatures | null>(
    null,
  );
  const creationIntent = useRef<{ body: string; key: string } | null>(null);
  const [settings, setSettings] = useState<SessionSettings | null>(null);
  const [standingsTiming, setStandingsTiming] = useState<"automatic" | "on_demand">("automatic");
  const [wordCloudMode, setWordCloudMode] = useState<"live" | "moderated">("live");
  const [experienceOverride, setExperienceOverride] = useState<ExperiencePresetId | null>(null);
  const [presenterSoundEnabled, setPresenterSoundEnabled] = useState(false);
  const [uxBeta, setUxBeta] = useState(false);
  const [productFeatures, setProductFeatures] = useState<ProductFeatures | null>(null);
  const [creator, setCreator] = useState<Creator | null>(null);
  const [recipe, setRecipe] = useState<SetupRecipe | "custom">("recovery");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errorIsRaw, setErrorIsRaw] = useState(false);
  const launchFeatures = useEventCredit
    ? (eventProductFeatures ?? productFeatures)
    : productFeatures;
  const roundExperiencesAvailable = launchFeatures?.roundExperiences === true;
  const rehearsalBrand = useRoundRehearsalBrand({
    workspaceBrandTheme,
    fundedWorkspaceId:
      roundExperiencesAvailable && (businessManagementEnabled || useEventCredit)
        ? creator?.workspaceId
        : undefined,
    roomFunding: useEventCredit ? "credit" : "plan",
  });
  const publishedPreset = publishedContent ? publishedRoundPreset(publishedContent) : "focus";
  const experiencePreset = experienceOverride ?? publishedPreset;
  const audienceTools = {
    audiencePulseAvailable: launchFeatures?.audiencePulse === true,
    roomChatAvailable: launchFeatures?.roomChat === true,
  };
  const fundingParticipantLimit =
    useEventCredit && eventEntitlements
      ? eventEntitlements.maxParticipants
      : entitlements?.maxParticipants;
  const passwordAvailable = canProtectRoom(useEventCredit ? eventEntitlements : entitlements);
  const maximumParticipants =
    fundingParticipantLimit === undefined
      ? undefined
      : publishedContent && hasTextOpinionQuestions(publishedContent)
        ? Math.min(fundingParticipantLimit, TEXT_RESPONSE_MAX_PER_ROUND)
        : fundingParticipantLimit;

  useEffect(() => {
    Promise.all([
      apiFetch<{ quiz: QuizRecord; currentVersion: QuizVersionRecord | null }>(
        `/v1/quizzes/${quizId}`,
      ),
      apiFetch<{
        brandTheme: BrandTheme | null;
        businessManagementEnabled: boolean;
        creator: Creator;
        entitlements: Entitlements;
        productFeatures: ProductFeatures;
      }>("/v1/auth/me"),
    ])
      .then(([quizResponse, account]) => {
        setProductFeatures(account.productFeatures);
        if (!quizResponse.quiz.currentVersionId || !quizResponse.currentVersion) {
          setErrorIsRaw(false);
          setError(
            account.productFeatures.uxBeta
              ? tRef.current("live.roundSetup.publishRound")
              : tRef.current("live.roundSetup.publishCheckpoint"),
          );
          return;
        }
        setQuiz(quizResponse.quiz);
        setPublishedContent(quizResponse.currentVersion.content);
        setExperienceOverride(null);
        setPresenterSoundEnabled(false);
        setStandingsTiming("automatic");
        setEntitlements(account.entitlements);
        setWorkspaceBrandTheme(account.entitlements.brandTheme ? account.brandTheme : null);
        setBusinessManagementEnabled(account.businessManagementEnabled);
        setCreator(account.creator);
        setUxBeta(account.productFeatures.uxBeta);
        const maximumParticipants = Math.min(
          account.entitlements.maxParticipants,
          hasTextOpinionQuestions(quizResponse.currentVersion.content)
            ? TEXT_RESPONSE_MAX_PER_ROUND
            : account.entitlements.maxParticipants,
        );
        const defaults = defaultSetupSettings(
          account.creator.segment,
          account.entitlements.maxParticipants,
        );
        defaults.audienceLimit = Math.min(defaults.audienceLimit, maximumParticipants);
        if (!account.productFeatures.uxBeta) {
          preserveFlexPreferenceRef.current = false;
          setSettings(defaults);
          return;
        }
        // Restore facilitation settings only; each launch starts from its published look.
        let restored = false;
        try {
          const saved = JSON.parse(
            localStorage.getItem(setupRecipeStorageKey(account.creator.workspaceId)) ?? "null",
          ) as {
            recipe?: SetupRecipe | "custom";
            settings?: SessionSettings;
          } | null;
          const parsedSettings = SessionSettingsSchema.safeParse(saved?.settings);
          const parsedRecipe = ["recovery", "competition", "discussion", "custom"].includes(
            saved?.recipe ?? "",
          )
            ? saved!.recipe!
            : "custom";
          if (parsedSettings.success) {
            const restoredSettings = parsedSettings.data;
            preserveFlexPreferenceRef.current =
              restoredSettings.timeMode === "flex" && !account.productFeatures.liveFlexMode;
            setSettings({
              ...restoredSettings,
              standingsTiming: undefined,
              confidenceEnabled: false,
              timeMode: account.productFeatures.liveFlexMode ? restoredSettings.timeMode : "timed",
              audienceLimit: Math.min(
                Math.max(1, restoredSettings.audienceLimit),
                maximumParticipants,
              ),
            });
            setRecipe(parsedRecipe);
            restored = true;
          }
        } catch {
          localStorage.removeItem(setupRecipeStorageKey(account.creator.workspaceId));
        }
        if (!restored) {
          preserveFlexPreferenceRef.current = false;
          const resolved = resolveSetupRecipe("recovery", defaults, {
            segment: account.creator.segment,
            maxParticipants: maximumParticipants,
          });
          setSettings(resolved.settings);
        }
      })
      .catch((caught) => {
        if ((caught as { status?: number }).status === 401) router.replace("/signin");
        else {
          setErrorIsRaw(true);
          setError(humanError(caught));
        }
      });
  }, [quizId, router]);

  useEffect(() => {
    if (!creator || !settings || !uxBeta) return;
    // Confidence is a per-round opt-in, so the next setup must start with it off.
    const storedSettings = {
      ...settings,
      ...(preserveFlexPreferenceRef.current
        ? { timeMode: "flex" as const, scoringMode: "accuracy" as const }
        : {}),
      confidenceEnabled: false,
    };
    localStorage.setItem(
      setupRecipeStorageKey(creator.workspaceId),
      JSON.stringify({ recipe, settings: storedSettings }),
    );
  }, [creator, recipe, settings, uxBeta]);

  function applyRecipe(nextRecipe: SetupRecipe) {
    if (!settings || !creator || maximumParticipants === undefined) return;
    if (nextRecipe === "competition") preserveFlexPreferenceRef.current = false;
    const resolved = resolveSetupRecipe(nextRecipe, settings, {
      segment: creator.segment,
      maxParticipants: maximumParticipants,
    });
    setRecipe(nextRecipe);
    setSettings(resolved.settings);
    setStandingsTiming("automatic");
    void apiFetch<{ accepted: number }>("/v1/product-events", {
      method: "POST",
      body: JSON.stringify({
        events: [
          {
            name: "setup_recipe_selected",
            occurredAt: new Date().toISOString(),
            dimensions: {
              recipe:
                nextRecipe === "competition"
                  ? "friendly_competition"
                  : nextRecipe === "discussion"
                    ? "open_discussion"
                    : "recovery",
            },
          },
        ],
      }),
    }).catch(() => undefined);
  }

  async function createSession(event: FormEvent) {
    event.preventDefault();
    if (!quiz || !publishedContent || !settings || !entitlements || busy) return;
    if (protectRoom && !passwordAvailable) {
      setErrorIsRaw(false);
      setError(t("live.protection.upgrade"));
      return;
    }
    if (passwordAvailable && protectRoom && !validRoomPassword(joinPassword)) {
      setErrorIsRaw(false);
      setError(t("live.protection.validation"));
      return;
    }
    setBusy(true);
    setError("");
    setErrorIsRaw(false);
    try {
      const body = JSON.stringify({
        quizId: quiz.id,
        settings: {
          ...settings,
          // Older servers reject this launch-only value before creating the round.
          ...(settings.resultVisibility === "leaderboard" && standingsTiming === "on_demand"
            ? { resultVisibility: "leaderboard_on_demand" }
            : {}),
          ...(publishedContent.questions.some((question) => question.type === "word_cloud")
            ? { wordCloudMode }
            : {}),
          ...(!launchFeatures?.liveFlexMode ? { timeMode: "timed" } : {}),
        },
        clientCapabilities: currentRoundClientCapabilities(),
        ...roundLaunchExperience({
          content: publishedContent,
          override: experienceOverride,
          available: roundExperiencesAvailable,
          soundEnabled: presenterSoundEnabled,
        }),
        useEventCredit,
        ...roomPasswordFields(passwordAvailable, protectRoom, joinPassword),
      });
      if (creationIntent.current?.body !== body)
        creationIntent.current = { body, key: clientUuid() };
      const session = await apiFetch<{
        sessionId: string;
        code: string;
        hostToken: string;
        snapshot: SessionSnapshot;
      }>("/v1/sessions", {
        method: "POST",
        headers: { "x-idempotency-key": creationIntent.current.key },
        body,
      });
      saveCreatorHostCredential(sessionStorage, session.sessionId, session.hostToken);
      sessionStorage.setItem(`openround:code:${session.sessionId}`, session.code);
      router.push(`/host/${session.sessionId}`);
    } catch (caught) {
      setErrorIsRaw(true);
      setError(humanError(caught));
      setBusy(false);
    }
  }

  return (
    <>
      <header className="shell topbar" data-ux-beta={uxBeta || undefined}>
        <CreatorBrand productFeatures={productFeatures} />
        <div className="button-row">
          {quiz ? (
            <Link className="button-quiet small-button" href={`/quiz/${quiz.id}/preview`}>
              {uxBeta ? t("live.roundSetup.previewRound") : t("live.roundSetup.previewCheckpoint")}
            </Link>
          ) : null}
          <Link className="button-quiet small-button" href="/library">
            {t("workspace.nav.library")}
          </Link>
          <Link
            className="button-quiet small-button"
            href={contextualHelpHref("live")}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t("workspace.help")} <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>
      <main className={`shell page-main ${styles.setup}`} id="main">
        <div className="page-heading">
          <div>
            <p className="eyebrow">{t("live.roundSetup.sessionSetup")}</p>
            <h1 lang={quiz ? "" : undefined}>{quiz?.title ?? t("live.roundSetup.prepare")}</h1>
            <p className="muted">{t("live.roundSetup.description")}</p>
          </div>
        </div>
        {error ? (
          <p className="error" lang={errorIsRaw ? "en-CA" : undefined} role="alert">
            {error}
          </p>
        ) : null}
        {!settings || !entitlements ? (
          !error ? (
            <p>{t("live.roundSetup.loading")}</p>
          ) : null
        ) : (
          <form onSubmit={createSession}>
            <section className={styles.launchBar}>
              <h2>{t("live.roundSetup.readyTitle")}</h2>
              <p className="muted">{t("live.roundSetup.readyDescription")}</p>
              <div className="button-row">
                <button className="button" disabled={busy} type="submit">
                  {busy ? t("live.roundSetup.creating") : t("live.roundSetup.create")}
                </button>
                <Link className="button-quiet" href="/library">
                  {t("live.common.cancel")}
                </Link>
              </div>
            </section>
            {publishedContent && hasTextOpinionQuestions(publishedContent) ? (
              <p className="muted" lang={locale}>
                {t("live.text.roomCapacity", { limit: TEXT_RESPONSE_MAX_PER_ROUND })}
              </p>
            ) : null}
            {publishedContent?.questions.some((question) => question.type === "word_cloud") ? (
              <fieldset className="panel" data-testid="word-cloud-mode">
                <legend>{liveWordCloudCopy(locale, "modeLabel")}</legend>
                <label className="checkbox-field">
                  <input
                    type="radio"
                    name="wordCloudMode"
                    value="live"
                    checked={wordCloudMode === "live"}
                    onChange={() => setWordCloudMode("live")}
                  />
                  <span>
                    <strong>{liveWordCloudCopy(locale, "liveMode")}</strong>
                    <br />
                    {liveWordCloudCopy(locale, "modeHelp")}
                  </span>
                </label>
                <label className="checkbox-field">
                  <input
                    type="radio"
                    name="wordCloudMode"
                    value="moderated"
                    checked={wordCloudMode === "moderated"}
                    onChange={() => setWordCloudMode("moderated")}
                  />
                  <span>
                    <strong>{liveWordCloudCopy(locale, "moderatedMode")}</strong>
                    <br />
                    {liveWordCloudCopy(locale, "moderatedHelp")}
                  </span>
                </label>
              </fieldset>
            ) : null}
            {uxBeta ? (
              <section className="panel setup-recipes" data-testid="session-setup">
                <p className="eyebrow">{t("live.roundSetup.recipe")}</p>
                <h2 style={{ fontSize: "1.8rem" }}>{t("live.roundSetup.recipeTitle")}</h2>
                <div className="recipe-grid">
                  <button
                    aria-pressed={recipe === "recovery"}
                    className="recipe-card"
                    data-recipe="recovery"
                    onClick={() => applyRecipe("recovery")}
                    type="button"
                  >
                    <strong>{t("live.roundSetup.recoveryTitle")}</strong>
                    <span>{t("live.roundSetup.recoveryDescription")}</span>
                  </button>
                  <button
                    aria-pressed={recipe === "competition"}
                    className="recipe-card"
                    data-recipe="competition"
                    onClick={() => applyRecipe("competition")}
                    type="button"
                  >
                    <strong>{t("live.roundSetup.competitionTitle")}</strong>
                    <span>{t("live.roundSetup.competitionDescription")}</span>
                  </button>
                  <button
                    aria-pressed={recipe === "discussion"}
                    className="recipe-card"
                    data-recipe="discussion"
                    onClick={() => applyRecipe("discussion")}
                    type="button"
                  >
                    <strong>{t("live.roundSetup.discussionTitle")}</strong>
                    <span>
                      {t("live.roundSetup.discussionDescription", {
                        tools: t(
                          audienceTools.audiencePulseAvailable
                            ? "live.roundSetup.tools.pulseQna"
                            : "live.roundSetup.tools.qna",
                        ),
                        chat: audienceTools.roomChatAvailable
                          ? t("live.roundSetup.tools.chat")
                          : "",
                      })}
                    </span>
                  </button>
                </div>
              </section>
            ) : null}
            <div className={styles.quickSettings}>
              <section className="panel">
                <label className="field" htmlFor="nickname-policy">
                  <span>{t("live.roundSetup.names")}</span>
                  <select
                    aria-describedby="nickname-policy-help"
                    className="select"
                    disabled={busy}
                    id="nickname-policy"
                    onChange={(event) => {
                      setRecipe("custom");
                      setSettings({
                        ...settings,
                        nicknamePolicy: event.target.value as SessionSettings["nicknamePolicy"],
                      });
                    }}
                    value={settings.nicknamePolicy}
                  >
                    <option value="custom">{t("live.roundSetup.customNames")}</option>
                    <option value="friendly_only">{t("live.roundSetup.friendlyNames")}</option>
                  </select>
                  <small className="muted" id="nickname-policy-help">
                    {t(
                      settings.nicknamePolicy === "custom"
                        ? "live.roundSetup.customNamesHelp"
                        : "live.roundSetup.friendlyNamesHelp",
                    )}
                  </small>
                </label>
              </section>
              <section className="panel">
                <label className="checkbox-field">
                  <input
                    aria-describedby="setup-confidence-help"
                    checked={settings.confidenceEnabled === true}
                    disabled={busy}
                    onChange={(event) => {
                      setRecipe("custom");
                      setSettings({ ...settings, confidenceEnabled: event.target.checked });
                    }}
                    type="checkbox"
                  />
                  {confidenceCopy.label}
                </label>
                <p className="muted" id="setup-confidence-help">
                  {confidenceCopy.help}
                </p>
              </section>
            </div>
            <SetupReview uxBeta={uxBeta}>
              <EventCreditChoice
                checked={useEventCredit}
                disabled={busy}
                onChange={(checked, benefits, features) => {
                  setUseEventCredit(checked);
                  setEventEntitlements(benefits);
                  setEventProductFeatures(features ?? null);
                  const nextFeatures = checked ? (features ?? productFeatures) : productFeatures;
                  setSettings({
                    ...settings,
                    ...(!nextFeatures?.liveFlexMode ? { timeMode: "timed" } : {}),
                    audienceLimit: Math.min(
                      settings.audienceLimit,
                      checked ? benefits.maxParticipants : entitlements.maxParticipants,
                    ),
                  });
                }}
              />
              <RoomPasswordOption
                available={passwordAvailable}
                enabled={protectRoom}
                password={joinPassword}
                disabled={busy}
                onEnabledChange={setProtectRoom}
                onPasswordChange={setJoinPassword}
              />
              <div className="settings-grid">
                <section className="panel">
                  <p className="eyebrow">{t("live.roundSetup.room")}</p>
                  <h2 style={{ fontSize: "1.8rem" }}>{t("live.roundSetup.audienceJoining")}</h2>
                  <label className="field" htmlFor="audience-limit">
                    <span>{t("live.roundSetup.maximumParticipants")}</span>
                    <input
                      className="input"
                      id="audience-limit"
                      max={maximumParticipants}
                      min={1}
                      onChange={(event) => {
                        setRecipe("custom");
                        setSettings({ ...settings, audienceLimit: Number(event.target.value) });
                      }}
                      required
                      type="number"
                      value={settings.audienceLimit}
                    />
                    <small className="muted">
                      {t("live.roundSetup.planLimit", {
                        count:
                          useEventCredit && eventEntitlements
                            ? eventEntitlements.maxParticipants
                            : entitlements.maxParticipants,
                      })}
                    </small>
                  </label>
                  <label className="checkbox-field">
                    <input
                      checked={settings.allowLateJoin}
                      onChange={(event) => {
                        setRecipe("custom");
                        setSettings({ ...settings, allowLateJoin: event.target.checked });
                      }}
                      type="checkbox"
                    />
                    {t("live.roundSetup.allowLateJoin", {
                      item: t(
                        uxBeta
                          ? "live.roundSetup.item.question"
                          : "live.roundSetup.item.checkpoint",
                      ),
                    })}
                  </label>
                  {launchFeatures?.liveFlexMode ? (
                    <label className="field" htmlFor="time-mode">
                      <span>{t("live.common.timeMode")}</span>
                      <select
                        className="select"
                        id="time-mode"
                        onChange={(event) => {
                          const timeMode = event.target.value as "timed" | "flex";
                          setRecipe("custom");
                          setSettings({
                            ...settings,
                            timeMode,
                            scoringMode: timeMode === "flex" ? "accuracy" : settings.scoringMode,
                          });
                        }}
                        value={settings.timeMode ?? "timed"}
                      >
                        <option value="timed">{t("live.common.timedMode")}</option>
                        <option value="flex">{t("live.common.flexMode")}</option>
                      </select>
                      <small className="muted">{t("live.common.flexSetupHelp")}</small>
                    </label>
                  ) : null}
                </section>

                <section className="panel">
                  <p className="eyebrow">{t("live.roundSetup.experience")}</p>
                  <h2 style={{ fontSize: "1.8rem" }}>{t("live.roundSetup.lookMotionSound")}</h2>
                  {roundExperiencesAvailable ? (
                    <>
                      <p className="muted" role="status">
                        {t(
                          experienceOverride === null
                            ? "live.experience.usingPublished"
                            : "live.experience.launchOverride",
                          {
                            name: t(`live.experience.preset.${publishedPreset}.name`),
                          },
                        )}
                      </p>
                      {experienceOverride !== null ? (
                        <button
                          className="button-quiet small-button"
                          onClick={() => setExperienceOverride(null)}
                          type="button"
                        >
                          {t("live.experience.resetPublished")}
                        </button>
                      ) : null}
                      <ExperiencePicker
                        category={publishedContent?.category ?? "general"}
                        onPresetChange={(preset) => {
                          setRecipe("custom");
                          setExperienceOverride(preset === publishedPreset ? null : preset);
                        }}
                        presetId={experiencePreset}
                        rehearsalBrand={rehearsalBrand}
                        showCategory={false}
                      />
                      <label className="checkbox-field">
                        <input
                          checked={presenterSoundEnabled}
                          onChange={(event) => {
                            setRecipe("custom");
                            setPresenterSoundEnabled(event.target.checked);
                          }}
                          type="checkbox"
                        />
                        {t("live.roundSetup.soundEnabled")}
                      </label>
                      <small className="muted">{t("live.roundSetup.soundDescription")}</small>
                    </>
                  ) : (
                    <p className="notice">{t("live.roundSetup.experienceUnavailable")}</p>
                  )}
                  <hr className="staff-divider" />
                  <h3>{t("live.roundSetup.scoring")}</h3>
                  <label className="field" htmlFor="scoring-mode">
                    <span>{t("live.roundSetup.scoringMode")}</span>
                    <select
                      className="select"
                      id="scoring-mode"
                      onChange={(event) => {
                        setRecipe("custom");
                        if (event.target.value === "speed") {
                          preserveFlexPreferenceRef.current = false;
                        }
                        setSettings({
                          ...settings,
                          scoringMode: event.target.value as SessionSettings["scoringMode"],
                        });
                      }}
                      value={settings.scoringMode}
                    >
                      <option value="accuracy">{t("live.roundSetup.accuracyScoring")}</option>
                      <option disabled={settings.timeMode === "flex"} value="speed">
                        {t("live.roundSetup.competitiveScoring")}
                      </option>
                    </select>
                  </label>
                  <label className="field" htmlFor="result-visibility">
                    <span>{t("live.roundSetup.resultVisibility")}</span>
                    <select
                      className="select"
                      id="result-visibility"
                      onChange={(event) => {
                        const resultVisibility = event.target
                          .value as SessionSettings["resultVisibility"];
                        setRecipe("custom");
                        setSettings({ ...settings, resultVisibility });
                        if (resultVisibility !== "leaderboard") setStandingsTiming("automatic");
                      }}
                      value={settings.resultVisibility}
                    >
                      <option value="private">{t("live.roundSetup.privateResults")}</option>
                      <option value="leaderboard">{t("live.roundSetup.leaderboardResults")}</option>
                    </select>
                  </label>
                  {settings.resultVisibility === "leaderboard" ? (
                    <div className="field">
                      <label htmlFor="standings-timing">
                        {t("live.roundSetup.standingsTiming")}
                      </label>
                      <select
                        aria-describedby="standings-timing-help"
                        className="select"
                        disabled={busy}
                        id="standings-timing"
                        onChange={(event) =>
                          setStandingsTiming(
                            event.target.value === "on_demand" ? "on_demand" : "automatic",
                          )
                        }
                        value={standingsTiming}
                      >
                        <option value="automatic">{t("live.roundSetup.standingsAutomatic")}</option>
                        <option value="on_demand">{t("live.roundSetup.standingsOnDemand")}</option>
                      </select>
                      <small className="muted" id="standings-timing-help">
                        {t("live.roundSetup.standingsOnDemandHelp", {
                          command: t("live.host.command.showStandings"),
                        })}
                      </small>
                    </div>
                  ) : null}
                </section>
              </div>
            </SetupReview>
          </form>
        )}
      </main>
    </>
  );
}
