import {
  AvatarIdSchema,
  canonicalizeResponse,
  deriveRoundProtocol,
  requiresExtendedRoundResponses,
  hasRankingQuestions,
  hasTextOpinionQuestions,
  isTextOpinionQuestion,
  normalizeTextResponse,
  wordCloudGroupKey,
  textResponseModerationIntentHash,
  TextResponseModerationMapSchema,
  TextResponseModerationReceiptsSchema,
  TextResponseModeratorActorSchema,
  TEXT_RESPONSE_MAX_PER_ROUND,
  TEXT_RESPONSE_MAX_QUESTIONS,
  TEXT_RESPONSE_MAX_ENTRIES,
  TEXT_RESPONSE_MAX_RECEIPTS,
  type TextResponseModerationMap,
  type TextResponseModerationReceipt,
  type TextResponseModeratorActor,
  type TextResponseDistribution,
  type PreTextResponseDistribution,
  normalizeDecimalString,
  questionConfidence,
  liveQuestionConfidence,
  questionDelivery,
  questionPurpose,
  RoundProtocolSchema,
  type RoundProtocol,
  RecoveryPackCardSelectionSchema,
  RecoveryPackLiveCardSchema,
  type BrandTheme,
  type AvatarId,
  type ConfidenceValue,
  type CompetitionStandings,
  type ExperienceThemeSnapshot,
  type HostAction,
  type InterventionType,
  type ParticipantView,
  type ParticipantQuestion,
  type PublicQuestion,
  type QuestionDraft,
  type QuizDraft,
  type RecoveryPackCardReference,
  type RecoveryPackCardSelection,
  type RecoveryPackLiveCard,
  type ResponsePayload,
  type ResolvedSessionSettings,
  type RoundKind,
  type SessionPhase,
  type SessionSettings,
  type SessionSnapshot,
  type ScoredResponseSummary,
} from "@openround/contracts";
import { resolveExperienceTheme } from "@openround/experience";
import { deriveCheckpointInsight } from "@openround/insights";

// Flag-off rooms retain v5/v6 readability. Protocol-aware rooms use v7 to fence old writers.
export const BASE_GAME_STATE_SCHEMA_VERSION = 5;
export const RECOVERY_PACK_GAME_STATE_SCHEMA_VERSION = 6;
export const POLL_PROTOCOL_GAME_STATE_SCHEMA_VERSION = 7;
export const RANKING_GAME_STATE_SCHEMA_VERSION = 8;
export const TEXT_OPINION_GAME_STATE_SCHEMA_VERSION = 9;
export const CURRENT_GAME_STATE_SCHEMA_VERSION = 10;

// Keep the original pool and order so catalog additions do not change legacy avatars.
const FALLBACK_AVATAR_IDS = [
  "comet",
  "fox",
  "owl",
  "otter",
  "panda",
  "robot",
  "rocket",
  "star",
] as const satisfies readonly AvatarId[];

/** Browser-safe stable fallback used for legacy and avatar-less participants. */
export function avatarIdForSeed(seed: string): AvatarId {
  let hash = 2_166_136_261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return FALLBACK_AVATAR_IDS[(hash >>> 0) % FALLBACK_AVATAR_IDS.length]!;
}

export interface EngineParticipant {
  id: string;
  nickname: string;
  /** Optional for pre-avatar persisted state. New joins are normalized before persistence. */
  avatarId?: AvatarId;
  score: number;
  correctCount: number;
  acceptedResponseMs: number;
  connected: boolean;
  kicked: boolean;
}

function participantsWithAvatars(
  participants: Record<string, EngineParticipant> | undefined,
): Record<string, EngineParticipant> {
  const source = participants ?? {};
  let normalized = source;
  for (const [id, participant] of Object.entries(source)) {
    const parsedAvatar = AvatarIdSchema.safeParse(participant.avatarId);
    if (parsedAvatar.success) continue;
    if (normalized === source) normalized = { ...source };
    normalized[id] = { ...participant, avatarId: avatarIdForSeed(participant.id || id) };
  }
  return normalized;
}

function resolvedSettings(settings: SessionSettings): ResolvedSessionSettings {
  const timeMode = settings.timeMode ?? "timed";
  return {
    ...settings,
    timeMode,
    // An untimed room cannot award a speed advantage, including when an older client still
    // submits its default speed-scoring selection at session creation.
    scoringMode: timeMode === "flex" ? "accuracy" : settings.scoringMode,
    trustMode: settings.trustMode ?? "learning",
  };
}

export interface EngineAnswer {
  answerId: string;
  participantId: string;
  roundId: string;
  response: ResponsePayload;
  confidence: ConfidenceValue | null;
  /** Retained through v1 for single-choice compatibility. */
  choiceId: string | null;
  acceptedAtMs: number;
  responseMs: number;
  score: number;
  correct: boolean;
  idempotencyKey: string;
}

export interface EngineRound {
  questionId: string;
  position: number;
  kind: RoundKind;
  sourceRoundId: string | null;
  interventionId: string | null;
  openedAtMs: number;
  deadlineMs: number | null;
  lockedAtMs: number | null;
  revealedAtMs?: number | null;
}

export interface EngineIntervention {
  id: string;
  type: InterventionType;
  sourceRoundId: string;
  startedAtMs: number;
  finishedAtMs: number | null;
  recoveryPackCard?: RecoveryPackCardReference;
}

interface ReleasedCompetitionScore {
  score: number;
  correctCount: number;
  /** Missing on legacy entries whose historical accepted-response count is unknown. */
  answeredCount?: number;
  lastResponseStatus?: ScoredResponseSummary["lastResponseStatus"];
  acceptedResponseMs: number;
  lastScoreDelta?: number;
  correctStreak?: number;
}

/** Additive durable release ledger; legacy rooms without it keep their existing projections. */
export interface EngineCompetitionState {
  scores: Record<string, ReleasedCompetitionScore>;
  releasedRoundIds: string[];
  ranks: Record<string, number>;
  previousRanks: Record<string, number> | null;
}

/** Private aggregate frozen with the current linked recheck reveal. */
export type FrozenLiveRecovery = { roundId: string } & (
  | { status: "measured"; recovered: number; pairedParticipantIds: string[] }
  | { status: "withheld" | "unavailable" | "invalidated" }
);

export interface GameState {
  stateSchemaVersion: number;
  roundProtocol?: RoundProtocol;
  uxBeta?: boolean;
  recoveryPackCardsEnabled?: boolean;
  sessionId: string;
  code: string;
  quiz: QuizDraft;
  version: number;
  seq: number;
  phase: SessionPhase;
  questionIndex: number | null;
  roundId: string | null;
  roundKind: RoundKind;
  sourceRoundId: string | null;
  openedAtMs: number | null;
  deadlineMs: number | null;
  pausedRemainingMs: number | null;
  pausedFrom: Exclude<SessionPhase, "paused"> | null;
  interventionReturnPhase: "question_locked" | "question_reveal" | null;
  intervention: EngineIntervention | null;
  interventions: Record<string, EngineIntervention>;
  lobbyLocked: boolean;
  settings: ResolvedSessionSettings;
  brandTheme: BrandTheme | null;
  experienceTheme: ExperienceThemeSnapshot;
  participants: Record<string, EngineParticipant>;
  answers: Record<string, EngineAnswer>;
  rounds: Record<string, EngineRound>;
  processedCommands: Record<string, number>;
  responseModeration?: TextResponseModerationMap;
  responseModerationReceipts?: Record<string, TextResponseModerationReceipt>;
  competitionState?: EngineCompetitionState;
  frozenLiveRecovery?: FrozenLiveRecovery;
}

export type EngineEventType =
  | "lobby.updated"
  | "question.open"
  | "question.locked"
  | "question.reveal"
  | "checkpoint.insight"
  | "intervention.updated"
  | "recheck.open"
  | "leaderboard.updated"
  | "game.finished"
  | "session.snapshot"
  | "response.moderated";
// Moderation fan-out uses role-filtered body-free snapshots only.

export interface EngineEvent {
  type: EngineEventType;
  seq: number;
}

export interface TransitionResult {
  state: GameState;
  events: EngineEvent[];
  duplicate?: boolean;
}

export class EngineError extends Error {
  constructor(
    public readonly code:
      | "STALE_VERSION"
      | "CONFLICT"
      | "NOT_FOUND"
      | "SESSION_LOCKED"
      | "ANSWER_LATE"
      | "ANSWER_INVALID",
    message: string,
  ) {
    super(message);
  }
}

export function isApprovedTextAnswer(
  answer: Pick<EngineAnswer, "answerId" | "roundId" | "acceptedAtMs">,
  moderation: GameState["responseModeration"],
  expectedQuestionId?: string,
): boolean {
  const entry = moderation?.[answer.answerId];
  return Boolean(
    entry &&
    entry.status === "approved" &&
    entry.roundId === answer.roundId &&
    entry.acceptedAtMs === answer.acceptedAtMs &&
    (expectedQuestionId === undefined || entry.questionId === expectedQuestionId),
  );
}

export function approvedTextResponseDistribution(
  question: QuestionDraft | undefined,
  answers: readonly EngineAnswer[],
  moderation: GameState["responseModeration"],
): TextResponseDistribution | undefined {
  if (!question || !isTextOpinionQuestion(question)) return undefined;
  const seen = new Set<string>();
  const values: string[] = [];
  for (const answer of [...answers].sort(
    (a, b) => a.acceptedAtMs - b.acceptedAtMs || a.answerId.localeCompare(b.answerId),
  )) {
    if (
      answer.response.kind !== "text" ||
      seen.has(answer.participantId) ||
      !isApprovedTextAnswer(answer, moderation, question.id)
    )
      continue;
    try {
      const value = normalizeTextResponse(answer.response.value, question.type);
      seen.add(answer.participantId);
      values.push(value);
    } catch {
      /* Corrupt/missing bodies never count as approved evidence. */
    }
  }
  if (values.length < 5 || values.length > TEXT_RESPONSE_MAX_PER_ROUND) return undefined;
  if (question.type === "open_text")
    return {
      kind: "open_text",
      respondents: values.length,
      entries: values.map((value) => ({ value })),
    };
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = wordCloudGroupKey(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    kind: "word_cloud",
    respondents: values.length,
    buckets: [...counts]
      .sort(([left, a], [right, b]) => b - a || (left < right ? -1 : left > right ? 1 : 0))
      .map(([value, count]) => ({
        value,
        label: value,
        count,
        percent: Math.round((count / values.length) * 10_000) / 100,
      })),
  };
}

export function moderateTextResponse(
  state: GameState,
  input: {
    commandId: string;
    expectedVersion: number;
    answerId: string;
    status: "approved" | "removed";
    actor: TextResponseModeratorActor;
    nowMs: number;
  },
): TransitionResult & { receipt: TextResponseModerationReceipt } {
  state = upgradeGameState(state);
  const actor = TextResponseModeratorActorSchema.safeParse(input.actor);
  if (
    !actor.success ||
    input.commandId.length < 8 ||
    input.commandId.length > 160 ||
    (input.status !== "approved" && input.status !== "removed")
  )
    throw new EngineError("CONFLICT", "Provide a valid moderation command and moderator identity");
  const intentHash = textResponseModerationIntentHash({ ...input, actor: actor.data });
  const receipt = state.responseModerationReceipts?.[input.commandId];
  if (receipt) {
    if (receipt.intentHash !== intentHash)
      throw new EngineError("CONFLICT", "The moderation command identifier has a different intent");
    return { state, events: [], duplicate: true, receipt };
  }
  if (state.processedCommands[input.commandId] !== undefined)
    throw new EngineError("CONFLICT", "The command identifier belongs to another session action");
  if (state.phase === "finished")
    throw new EngineError("CONFLICT", "Text moderation is read-only after the session finishes");
  if (input.expectedVersion !== state.version)
    throw new EngineError("STALE_VERSION", "Session state changed; synchronize and retry");
  const entry = state.responseModeration?.[input.answerId];
  if (!entry || entry.status === "removed")
    throw new EngineError("NOT_FOUND", "An active text response was not found");
  if (entry.status === "approved" && input.status !== "removed")
    throw new EngineError("CONFLICT", "This response is already approved");
  if (Object.keys(state.responseModerationReceipts ?? {}).length >= TEXT_RESPONSE_MAX_RECEIPTS)
    throw new EngineError("CONFLICT", "The text moderation receipt limit has been reached");
  const accepted: TextResponseModerationReceipt = {
    intentHash,
    answerId: input.answerId,
    actor: actor.data,
    previousStatus: entry.status,
    status: input.status,
    expectedVersion: input.expectedVersion,
    resultingVersion: state.version + 1,
    occurredAtMs: input.nowMs,
  };
  const result = nextState(
    state,
    {
      responseModeration: {
        ...state.responseModeration,
        [input.answerId]: { ...entry, status: input.status },
      },
      responseModerationReceipts: {
        ...state.responseModerationReceipts,
        [input.commandId]: accepted,
      },
    },
    ["response.moderated"],
  );
  return { ...result, receipt: accepted };
}

function legacyAnswer(answer: Partial<EngineAnswer> & { choiceId?: string | null }): EngineAnswer {
  const choiceId = answer.choiceId ?? null;
  return {
    answerId: answer.answerId!,
    participantId: answer.participantId!,
    roundId: answer.roundId!,
    response: canonicalizeResponse(
      answer.response ?? { kind: "choice", choiceIds: choiceId ? [choiceId] : [] },
    ),
    confidence: answer.confidence ?? null,
    choiceId,
    acceptedAtMs: answer.acceptedAtMs!,
    responseMs: answer.responseMs!,
    score: answer.score!,
    correct: answer.correct!,
    idempotencyKey: answer.idempotencyKey!,
  };
}

function inferLegacyRoundOpenedAt(state: GameState, roundId: string) {
  const candidates = Object.values(state.answers ?? {})
    .filter((answer) => answer.roundId === roundId)
    .map((answer) => answer.acceptedAtMs - answer.responseMs);
  if (state.roundId === roundId && state.openedAtMs !== null) candidates.push(state.openedAtMs);
  return candidates.length > 0 ? Math.min(...candidates) : 0;
}

/** Upgrades persisted P0/P1 snapshots without rewriting completed session history. */
export function upgradeGameState(input: GameState): GameState {
  const legacy = input as GameState & {
    stateSchemaVersion?: number;
    roundKind?: RoundKind;
    sourceRoundId?: string | null;
    intervention?: EngineIntervention | null;
    interventionReturnPhase?: "question_locked" | "question_reveal" | null;
    interventions?: Record<string, EngineIntervention>;
    experienceTheme?: ExperienceThemeSnapshot;
    rounds: Record<
      string,
      EngineRound | { questionId: string; position: number; kind?: RoundKind }
    >;
  };
  const schemaVersion = legacy.stateSchemaVersion ?? 1;
  if (schemaVersion > CURRENT_GAME_STATE_SCHEMA_VERSION) {
    throw new Error(
      `Game state schema ${legacy.stateSchemaVersion} is newer than supported schema ${CURRENT_GAME_STATE_SCHEMA_VERSION}`,
    );
  }
  const onDemandStandings = legacy.settings.standingsTiming === "on_demand";
  if (onDemandStandings && schemaVersion !== CURRENT_GAME_STATE_SCHEMA_VERSION) {
    throw new Error("On-demand standings require game state schema 10");
  }
  if (schemaVersion === CURRENT_GAME_STATE_SCHEMA_VERSION) {
    if (!onDemandStandings || legacy.settings.resultVisibility !== "leaderboard")
      throw new Error("Game state schema 10 requires on-demand leaderboard standings");
    if (!legacy.competitionState)
      throw new Error("On-demand standings require the competition release ledger");
  }
  const hasTextState =
    hasTextOpinionQuestions(legacy.quiz) ||
    legacy.responseModeration !== undefined ||
    legacy.responseModerationReceipts !== undefined ||
    legacy.roundProtocol?.requiredCapabilities.some(
      (capability) => capability === "response.open_text" || capability === "response.word_cloud",
    ) ||
    Object.values(legacy.answers ?? {}).some((answer) => answer.response?.kind === "text");
  if (schemaVersion < TEXT_OPINION_GAME_STATE_SCHEMA_VERSION && hasTextState) {
    throw new Error("Text opinions and moderation metadata require game state schema 9");
  }
  if (schemaVersion === TEXT_OPINION_GAME_STATE_SCHEMA_VERSION || hasTextState) {
    if (legacy.responseModeration === undefined || legacy.responseModerationReceipts === undefined)
      throw new Error("Text moderation metadata is required for game state schema 9");
    TextResponseModerationMapSchema.parse(legacy.responseModeration);
    TextResponseModerationReceiptsSchema.parse(legacy.responseModerationReceipts);
    const perRound = new Map<string, number>();
    for (const entry of Object.values(legacy.responseModeration)) {
      const round = legacy.rounds[entry.roundId];
      const question = legacy.quiz.questions.find((candidate) => candidate.id === entry.questionId);
      if (!round || round.questionId !== entry.questionId || !isTextOpinionQuestion(question))
        throw new Error("Text moderation metadata must reference its original text checkpoint");
      const count = (perRound.get(entry.roundId) ?? 0) + 1;
      if (count > TEXT_RESPONSE_MAX_PER_ROUND)
        throw new Error("Text response per-round limit exceeded");
      perRound.set(entry.roundId, count);
    }
  }
  if (
    requiresExtendedRoundResponses(legacy.quiz) &&
    (!legacy.roundProtocol ||
      legacy.roundProtocol.minimumClientVersion !== 3 ||
      !deriveRoundProtocol(legacy.quiz, legacy.settings).requiredCapabilities.every((capability) =>
        legacy.roundProtocol!.requiredCapabilities.includes(capability),
      ))
  ) {
    throw new Error("Extended opinion formats require their frozen Round protocol");
  }
  if (
    (legacy.stateSchemaVersion ?? 1) < 8 &&
    (hasRankingQuestions(legacy.quiz) ||
      legacy.roundProtocol?.requiredCapabilities.includes("response.ranking"))
  ) {
    throw new Error("Rankings require game state schema 8");
  }
  if (
    (legacy.stateSchemaVersion ?? 1) < POLL_PROTOCOL_GAME_STATE_SCHEMA_VERSION &&
    legacy.roundProtocol !== undefined
  ) {
    throw new Error("Round protocol metadata requires game state schema 7");
  }
  const participants = participantsWithAvatars(legacy.participants);
  const settings = resolvedSettings(legacy.settings);
  if (
    legacy.stateSchemaVersion === CURRENT_GAME_STATE_SCHEMA_VERSION ||
    legacy.stateSchemaVersion === TEXT_OPINION_GAME_STATE_SCHEMA_VERSION ||
    legacy.stateSchemaVersion === RANKING_GAME_STATE_SCHEMA_VERSION ||
    legacy.stateSchemaVersion === POLL_PROTOCOL_GAME_STATE_SCHEMA_VERSION
  ) {
    return {
      ...legacy,
      participants,
      settings,
      recoveryPackCardsEnabled: legacy.recoveryPackCardsEnabled ?? false,
      roundProtocol: RoundProtocolSchema.parse(legacy.roundProtocol),
    };
  }
  if (
    legacy.stateSchemaVersion === BASE_GAME_STATE_SCHEMA_VERSION ||
    legacy.stateSchemaVersion === RECOVERY_PACK_GAME_STATE_SCHEMA_VERSION
  ) {
    return {
      ...legacy,
      participants,
      settings,
      stateSchemaVersion: legacy.stateSchemaVersion,
      recoveryPackCardsEnabled:
        legacy.stateSchemaVersion === RECOVERY_PACK_GAME_STATE_SCHEMA_VERSION &&
        (legacy.recoveryPackCardsEnabled ?? false),
    };
  }
  const category = legacy.quiz.category ?? "general";
  const presetId = legacy.quiz.experiencePreset?.id ?? "focus";
  return {
    ...legacy,
    stateSchemaVersion: BASE_GAME_STATE_SCHEMA_VERSION,
    recoveryPackCardsEnabled: false,
    roundKind: legacy.roundKind ?? "main",
    sourceRoundId: legacy.sourceRoundId ?? null,
    intervention: legacy.intervention ?? null,
    interventionReturnPhase: legacy.interventionReturnPhase ?? null,
    interventions:
      legacy.interventions ??
      (legacy.intervention ? { [legacy.intervention.id]: legacy.intervention } : {}),
    experienceTheme:
      legacy.experienceTheme ??
      resolveExperienceTheme({ category, presetId, brandTheme: legacy.brandTheme }),
    settings,
    participants,
    answers: Object.fromEntries(
      Object.entries(legacy.answers ?? {}).map(([id, answer]) => [id, legacyAnswer(answer)]),
    ),
    rounds: Object.fromEntries(
      Object.entries(legacy.rounds ?? {}).map(([id, round]) => [
        id,
        {
          ...round,
          kind: round.kind ?? "main",
          sourceRoundId: "sourceRoundId" in round ? (round.sourceRoundId ?? null) : null,
          interventionId: "interventionId" in round ? (round.interventionId ?? null) : null,
          openedAtMs:
            "openedAtMs" in round ? (round.openedAtMs ?? 0) : inferLegacyRoundOpenedAt(legacy, id),
          deadlineMs:
            "deadlineMs" in round
              ? (round.deadlineMs ?? 0)
              : legacy.roundId === id
                ? (legacy.deadlineMs ?? 0)
                : 0,
          lockedAtMs: "lockedAtMs" in round ? (round.lockedAtMs ?? null) : null,
        },
      ]),
    ),
  };
}

export function createGameState(input: {
  sessionId: string;
  code: string;
  quiz: QuizDraft;
  settings: SessionSettings;
  brandTheme?: BrandTheme | null;
  experienceTheme?: ExperienceThemeSnapshot;
  uxBeta?: boolean;
  recoveryPackCardsEnabled?: boolean;
  roundProtocol?: RoundProtocol;
}): GameState {
  const brandTheme = input.brandTheme ?? null;
  const textEnabled = hasTextOpinionQuestions(input.quiz);
  const onDemandStandings = input.settings.standingsTiming === "on_demand";
  if (onDemandStandings && input.settings.resultVisibility !== "leaderboard") {
    throw new Error("On-demand standings require leaderboard visibility");
  }
  if (
    textEnabled &&
    (input.settings.audienceLimit > TEXT_RESPONSE_MAX_PER_ROUND ||
      input.quiz.questions.filter(isTextOpinionQuestion).length > TEXT_RESPONSE_MAX_QUESTIONS)
  )
    throw new Error("Text opinion rooms support at most 250 participants and ten text checkpoints");
  if (
    requiresExtendedRoundResponses(input.quiz) &&
    (!input.roundProtocol ||
      input.roundProtocol.minimumClientVersion <
        deriveRoundProtocol(input.quiz, input.settings).minimumClientVersion ||
      !deriveRoundProtocol(input.quiz, input.settings).requiredCapabilities.every((capability) =>
        input.roundProtocol!.requiredCapabilities.includes(capability),
      ))
  ) {
    throw new Error("Extended opinion formats require their frozen Round protocol");
  }
  const roundProtocol =
    input.roundProtocol ??
    (onDemandStandings ? deriveRoundProtocol(input.quiz, input.settings) : undefined);
  const textState =
    textEnabled ||
    roundProtocol?.requiredCapabilities.some(
      (capability) => capability === "response.open_text" || capability === "response.word_cloud",
    );
  return {
    stateSchemaVersion: onDemandStandings
      ? CURRENT_GAME_STATE_SCHEMA_VERSION
      : textState
        ? TEXT_OPINION_GAME_STATE_SCHEMA_VERSION
        : roundProtocol
          ? hasRankingQuestions(input.quiz) ||
            roundProtocol.requiredCapabilities.includes("response.ranking")
            ? RANKING_GAME_STATE_SCHEMA_VERSION
            : POLL_PROTOCOL_GAME_STATE_SCHEMA_VERSION
          : input.recoveryPackCardsEnabled
            ? RECOVERY_PACK_GAME_STATE_SCHEMA_VERSION
            : BASE_GAME_STATE_SCHEMA_VERSION,
    ...(roundProtocol ? { roundProtocol: RoundProtocolSchema.parse(roundProtocol) } : {}),
    uxBeta: input.uxBeta,
    recoveryPackCardsEnabled: input.recoveryPackCardsEnabled ?? false,
    sessionId: input.sessionId,
    code: input.code,
    quiz: input.quiz,
    version: 0,
    seq: 0,
    phase: "lobby",
    questionIndex: null,
    roundId: null,
    roundKind: "main",
    sourceRoundId: null,
    openedAtMs: null,
    deadlineMs: null,
    pausedRemainingMs: null,
    pausedFrom: null,
    interventionReturnPhase: null,
    intervention: null,
    interventions: {},
    lobbyLocked: false,
    settings: resolvedSettings({
      ...input.settings,
      confidenceEnabled: input.settings.confidenceEnabled ?? false,
    }),
    brandTheme,
    experienceTheme:
      input.experienceTheme ??
      resolveExperienceTheme({
        category: input.quiz.category ?? "general",
        presetId: input.quiz.experiencePreset?.id,
        brandTheme,
      }),
    participants: {},
    answers: {},
    rounds: {},
    processedCommands: {},
    competitionState: {
      scores: {},
      releasedRoundIds: [],
      ranks: {},
      previousRanks: null,
    },
    ...(textState ? { responseModeration: {}, responseModerationReceipts: {} } : {}),
  };
}

export function calculateScore(input: {
  correct: boolean;
  basePoints: number;
  elapsedMs: number;
  limitMs: number;
  mode: SessionSettings["scoringMode"];
}): number {
  if (!input.correct) return 0;
  if (input.mode === "accuracy") return input.basePoints;
  const remainingFraction = Math.max(0, 1 - input.elapsedMs / input.limitMs);
  return Math.round(input.basePoints * (0.6 + 0.4 * remainingFraction));
}

function nextState(
  state: GameState,
  patch: Partial<GameState>,
  eventTypes: EngineEventType[],
): TransitionResult {
  const version = state.version + 1;
  let seq = state.seq;
  const events = eventTypes.map((type) => ({ type, seq: ++seq }));
  const next = { ...state, ...patch, version, seq };
  if (next.roundId !== state.roundId || next.phase === "finished") delete next.frozenLiveRecovery;
  return { state: next, events };
}

function isChoiceQuestion(
  question: QuestionDraft,
): question is Extract<
  QuestionDraft,
  { type: "single_select" | "true_false" | "multi_select" | "poll" }
> {
  return ["single_select", "true_false", "multi_select", "poll"].includes(question.type);
}

export function responseDistributionFor(
  question: QuestionDraft | undefined,
  answers: ReadonlyArray<Pick<EngineAnswer, "response" | "correct">>,
): PreTextResponseDistribution | undefined {
  if (!question || isTextOpinionQuestion(question) || answers.length < 5) return undefined;
  const percent = (count: number) => Math.round((count / answers.length) * 10_000) / 100;
  if (question.type === "ranking") {
    const ranked = answers.filter((answer) => answer.response.kind === "ranking");
    if (ranked.length < 5) return undefined;
    const rankCount = question.rankCount ?? question.choices.length;
    const buckets = question.choices.map((choice, authoredIndex) => {
      let weightedScore = 0;
      let rankedRespondents = 0;
      let sumRank = 0;
      for (const answer of ranked) {
        if (answer.response.kind !== "ranking") continue;
        const rankIndex = answer.response.choiceIds.indexOf(choice.id);
        if (rankIndex < 0) continue;
        weightedScore += question.choices.length - rankIndex;
        rankedRespondents += 1;
        sumRank += rankIndex + 1;
      }
      return {
        value: choice.id,
        label: choice.label,
        weightedScore,
        rankedRespondents,
        averageRank: rankedRespondents
          ? Math.round((sumRank / rankedRespondents) * 100) / 100
          : null,
        authoredIndex,
      };
    });
    buckets.sort((a, b) => b.weightedScore - a.weightedScore || a.authoredIndex - b.authoredIndex);
    return {
      kind: "ranking",
      respondents: ranked.length,
      rankCount,
      totalRankings: ranked.length * rankCount,
      buckets: buckets.map((bucket) => ({
        value: bucket.value,
        label: bucket.label,
        weightedScore: bucket.weightedScore,
        rankedRespondents: bucket.rankedRespondents,
        averageRank: bucket.averageRank,
      })),
    };
  }
  if (isChoiceQuestion(question)) {
    const counts = new Map<string, number>();
    for (const answer of answers) {
      if (answer.response.kind !== "choice" && answer.response.kind !== "poll") continue;
      for (const choiceId of answer.response.choiceIds) {
        counts.set(choiceId, (counts.get(choiceId) ?? 0) + 1);
      }
    }
    const totalSelections = [...counts.values()].reduce((sum, count) => sum + count, 0);
    return {
      kind: "choice",
      respondents: answers.length,
      totalSelections,
      percentBasis:
        question.type === "multi_select" ||
        (question.type === "poll" && (question.maxSelections ?? 1) > 1)
          ? "respondents"
          : "responses",
      buckets: question.choices.map((choice) => ({
        value: choice.id,
        label: choice.label,
        count: counts.get(choice.id) ?? 0,
        percent: percent(counts.get(choice.id) ?? 0),
      })),
    };
  }
  if (question.type === "rating") {
    const counts = new Map<number, number>();
    for (const answer of answers) {
      if (answer.response.kind === "rating") {
        counts.set(answer.response.value, (counts.get(answer.response.value) ?? 0) + 1);
      }
    }
    return {
      kind: "rating",
      respondents: answers.length,
      buckets: Array.from({ length: question.max - question.min + 1 }, (_, index) => {
        const value = question.min + index;
        const count = counts.get(value) ?? 0;
        return { value: String(value), label: String(value), count, percent: percent(count) };
      }),
    };
  }
  const correct = answers.filter((answer) => answer.correct).length;
  return {
    kind: "numeric",
    respondents: answers.length,
    correct,
    incorrect: answers.length - correct,
  };
}

function distributionFor(
  state: GameState,
  question: QuestionDraft | undefined,
): PreTextResponseDistribution | undefined {
  if (!state.roundId) return undefined;
  return responseDistributionFor(
    question,
    Object.values(state.answers).filter((answer) => answer.roundId === state.roundId),
  );
}

function nextMainQuestionIndex(quiz: QuizDraft, afterIndex: number) {
  for (let index = afterIndex + 1; index < quiz.questions.length; index += 1) {
    if (questionDelivery(quiz.questions[index]!) === "main") return index;
  }
  return null;
}

function mainQuestionPosition(quiz: QuizDraft, questionIndex: number | null) {
  if (questionIndex === null) return null;
  let position = 0;
  for (let index = 0; index < quiz.questions.length; index += 1) {
    if (questionDelivery(quiz.questions[index]!) !== "main") continue;
    if (index === questionIndex) return position;
    position += 1;
  }
  return null;
}

function openQuestion(
  state: GameState,
  index: number,
  nowMs: number,
  roundId: string,
  kind: RoundKind = "main",
  sourceRoundId: string | null = null,
  interventionId: string | null = null,
) {
  const question = state.quiz.questions[index];
  if (!question) throw new EngineError("NOT_FOUND", "Checkpoint does not exist");
  const deadlineMs =
    state.settings.timeMode === "flex" ? null : nowMs + question.timeLimitSeconds * 1_000;
  return nextState(
    state,
    {
      phase: "question_open",
      questionIndex: index,
      roundId,
      roundKind: kind,
      sourceRoundId,
      openedAtMs: nowMs,
      deadlineMs,
      pausedRemainingMs: null,
      pausedFrom: null,
      interventionReturnPhase: null,
      intervention: kind === "main" ? null : state.intervention,
      answers: {},
      rounds: {
        ...state.rounds,
        [roundId]: {
          questionId: question.id,
          position: index,
          kind,
          sourceRoundId,
          interventionId,
          openedAtMs: nowMs,
          deadlineMs,
          lockedAtMs: null,
          ...(state.responseModeration !== undefined ? { revealedAtMs: null } : {}),
        },
      },
    },
    kind === "main" ? ["question.open"] : ["recheck.open", "question.open"],
  );
}

/** Resolve only the accepted immutable snapshot, never the current source Pack publication. */
function frozenRecoveryPackCards(state: GameState): RecoveryPackLiveCard[] {
  const question =
    state.questionIndex === null ? undefined : state.quiz.questions[state.questionIndex];
  if (
    !state.recoveryPackCardsEnabled ||
    state.roundKind !== "main" ||
    !question ||
    questionDelivery(question) !== "main" ||
    questionPurpose(question) !== "diagnostic" ||
    state.quiz.questions.filter((item) => item.id === question.id).length !== 1
  )
    return [];
  const insertions = state.quiz.recoveryPackInsertions ?? [];
  const owners = insertions.filter((insertion) => insertion.diagnosticQuestionId === question.id);
  if (owners.length !== 1) return [];
  if (
    insertions
      .flatMap((insertion) => [insertion.diagnosticQuestionId, insertion.recheckQuestionId])
      .filter((id) => id === question.id).length !== 1
  )
    return [];
  const insertion = owners[0]!;
  if (insertions.filter((item) => item.id === insertion.id).length !== 1) return [];
  const baseline = insertion.updateBaseline ?? {
    packVersionId: insertion.packVersionId,
    packVersion: insertion.packVersion,
    contentHash: insertion.contentHash,
    content: insertion.originalContent,
  };
  const cards = baseline.content.interventions;
  if (cards.length > 5 || new Set(cards.map((card) => card.id)).size !== cards.length) return [];
  const result = cards.map((card) =>
    RecoveryPackLiveCardSchema.safeParse({
      reference: {
        insertionId: insertion.id,
        packId: insertion.packId,
        packVersionId: baseline.packVersionId,
        packVersion: baseline.packVersion,
        contentHash: baseline.contentHash,
        cardId: card.id,
      },
      title: card.title,
      body: card.body,
      citations: card.citations,
    }),
  );
  return result.every((item) => item.success) ? result.map((item) => item.data!) : [];
}

function sameRecoveryPackCardReference(
  left: RecoveryPackCardReference,
  right: RecoveryPackCardReference,
) {
  return (
    left.insertionId === right.insertionId &&
    left.packId === right.packId &&
    left.packVersionId === right.packVersionId &&
    left.packVersion === right.packVersion &&
    left.contentHash === right.contentHash &&
    left.cardId === right.cardId
  );
}

export function applyHostCommand(
  state: GameState,
  input: {
    commandId: string;
    expectedVersion: number;
    action: HostAction;
    confidenceEnabled?: boolean;
    participantId?: string;
    interventionType?: InterventionType;
    recheckMode?: "linked" | "revote";
    recheckQuestionId?: string;
    recoveryPackCard?: RecoveryPackCardSelection;
    answerId?: string;
    responseStatus?: "approved" | "removed";
    moderationActor?: TextResponseModeratorActor;
    nowMs: number;
    newRoundId: () => string;
    newInterventionId?: () => string;
  },
): TransitionResult {
  state = upgradeGameState(state);
  if (input.action === "response.moderate") {
    if (!input.answerId || !input.responseStatus || !input.moderationActor)
      throw new EngineError(
        "CONFLICT",
        "Provide the text response, moderation action and moderator identity",
      );
    return moderateTextResponse(state, {
      ...input,
      answerId: input.answerId,
      status: input.responseStatus,
      actor: input.moderationActor,
    });
  }
  if (state.responseModerationReceipts?.[input.commandId])
    throw new EngineError("CONFLICT", "The command identifier belongs to a text moderation action");
  if (state.processedCommands[input.commandId] !== undefined) {
    return { state, events: [], duplicate: true };
  }
  if (input.expectedVersion !== state.version) {
    throw new EngineError("STALE_VERSION", "Session state changed; synchronize and retry");
  }
  if (
    (input.action === "confidence.set" && typeof input.confidenceEnabled !== "boolean") ||
    (input.action !== "confidence.set" && input.confidenceEnabled !== undefined)
  ) {
    throw new EngineError("CONFLICT", "Provide confidenceEnabled only for confidence.set");
  }
  if (
    input.recoveryPackCard &&
    (!RecoveryPackCardSelectionSchema.safeParse(input.recoveryPackCard).success ||
      input.action !== "intervention.start" ||
      (input.interventionType !== "explain" && input.interventionType !== "example"))
  ) {
    throw new EngineError(
      "CONFLICT",
      "Recovery Pack cards require an explanation or example intervention",
    );
  }

  let result: TransitionResult;
  switch (input.action) {
    case "confidence.set":
      if (state.phase === "finished" || typeof input.confidenceEnabled !== "boolean") {
        throw new EngineError(
          "CONFLICT",
          "Confidence collection can only change in an active room",
        );
      }
      result = nextState(
        state,
        { settings: { ...state.settings, confidenceEnabled: input.confidenceEnabled } },
        ["session.snapshot"],
      );
      break;
    case "start": {
      const firstIndex = nextMainQuestionIndex(state.quiz, -1);
      if (state.phase !== "lobby" || firstIndex === null) {
        throw new EngineError("CONFLICT", "The session cannot start from its current state");
      }
      result = openQuestion(state, firstIndex, input.nowMs, input.newRoundId());
      break;
    }
    case "pause": {
      if (state.phase !== "question_open") {
        throw new EngineError("CONFLICT", "Only an open checkpoint can be paused");
      }
      if (state.settings.timeMode === "timed" && state.deadlineMs === null) {
        throw new EngineError("CONFLICT", "The timed checkpoint has no deadline");
      }
      result = nextState(
        state,
        {
          phase: "paused",
          pausedFrom: "question_open",
          pausedRemainingMs:
            state.deadlineMs === null ? null : Math.max(0, state.deadlineMs - input.nowMs),
          deadlineMs: null,
        },
        ["session.snapshot"],
      );
      break;
    }
    case "resume": {
      if (
        state.phase !== "paused" ||
        (state.settings.timeMode === "timed" && state.pausedRemainingMs === null)
      ) {
        throw new EngineError("CONFLICT", "The session is not paused");
      }
      const deadlineMs =
        state.settings.timeMode === "flex" ? null : input.nowMs + state.pausedRemainingMs!;
      result = nextState(
        state,
        {
          phase: state.pausedFrom ?? "question_open",
          deadlineMs,
          pausedRemainingMs: null,
          pausedFrom: null,
          rounds: state.roundId
            ? {
                ...state.rounds,
                [state.roundId]: { ...state.rounds[state.roundId]!, deadlineMs },
              }
            : state.rounds,
        },
        ["session.snapshot"],
      );
      break;
    }
    case "lock":
      if (state.phase !== "question_open" && state.phase !== "paused") {
        throw new EngineError("CONFLICT", "Only an active checkpoint can be locked");
      }
      result = nextState(
        state,
        {
          phase: "question_locked",
          deadlineMs: null,
          pausedRemainingMs: null,
          pausedFrom: null,
          rounds: state.roundId
            ? {
                ...state.rounds,
                [state.roundId]: {
                  ...state.rounds[state.roundId]!,
                  lockedAtMs: input.nowMs,
                },
              }
            : state.rounds,
        },
        ["question.locked", "checkpoint.insight"],
      );
      break;
    case "reveal":
      if (state.phase !== "question_locked") {
        throw new EngineError("CONFLICT", "Lock the checkpoint before revealing the answer");
      }
      result = nextState(
        state,
        {
          phase: "question_reveal",
          ...(state.competitionState
            ? { competitionState: releaseCompetitionCheckpoint(state) }
            : {}),
          ...(state.roundId
            ? {
                rounds: {
                  ...state.rounds,
                  [state.roundId]: { ...state.rounds[state.roundId]!, revealedAtMs: input.nowMs },
                },
              }
            : {}),
        },
        ["question.reveal"],
      );
      break;
    case "intervention.start": {
      const interventionType = input.interventionType;
      if (!interventionType || state.roundId === null) {
        throw new EngineError("CONFLICT", "Choose an intervention for an active checkpoint");
      }
      if (state.intervention && state.intervention.finishedAtMs === null) {
        throw new EngineError("CONFLICT", "Finish the active intervention first");
      }
      const beforeReveal = interventionType === "peer_discussion";
      if (
        (beforeReveal && state.phase !== "question_locked") ||
        (!beforeReveal && interventionType !== "break" && state.phase !== "question_reveal") ||
        (interventionType === "break" &&
          state.phase !== "question_locked" &&
          state.phase !== "question_reveal")
      ) {
        throw new EngineError(
          "CONFLICT",
          beforeReveal
            ? "Peer discussion starts after locking and before reveal"
            : "This intervention starts after revealing the answer",
        );
      }
      const returnPhase = state.phase as "question_locked" | "question_reveal";
      const selectedCard = input.recoveryPackCard
        ? frozenRecoveryPackCards(state).find(
            (card) =>
              card.reference.insertionId === input.recoveryPackCard!.insertionId &&
              card.reference.cardId === input.recoveryPackCard!.cardId,
          )
        : undefined;
      if (input.recoveryPackCard && !selectedCard) {
        throw new EngineError(
          "CONFLICT",
          "This Recovery Pack card is not available for the current diagnostic",
        );
      }
      const activeIntervention: EngineIntervention = {
        id: (input.newInterventionId ?? input.newRoundId)(),
        type: interventionType,
        sourceRoundId: state.roundId,
        startedAtMs: input.nowMs,
        finishedAtMs: null,
        ...(selectedCard ? { recoveryPackCard: selectedCard.reference } : {}),
      };
      result = nextState(
        state,
        {
          phase: "intervention",
          interventionReturnPhase: returnPhase,
          intervention: activeIntervention,
          interventions: {
            ...state.interventions,
            [activeIntervention.id]: activeIntervention,
          },
        },
        ["intervention.updated"],
      );
      break;
    }
    case "intervention.finish": {
      if (
        state.phase !== "intervention" ||
        !state.intervention ||
        state.intervention.finishedAtMs !== null ||
        !state.interventionReturnPhase
      ) {
        throw new EngineError("CONFLICT", "There is no active intervention to finish");
      }
      const finishedIntervention = { ...state.intervention, finishedAtMs: input.nowMs };
      result = nextState(
        state,
        {
          phase: state.interventionReturnPhase,
          interventionReturnPhase: null,
          intervention: finishedIntervention,
          interventions: {
            ...state.interventions,
            [finishedIntervention.id]: finishedIntervention,
          },
        },
        ["intervention.updated", "checkpoint.insight"],
      );
      break;
    }
    case "recheck.open": {
      if (
        (state.phase !== "question_locked" && state.phase !== "question_reveal") ||
        state.questionIndex === null ||
        state.roundId === null ||
        state.roundKind !== "main"
      ) {
        throw new EngineError("CONFLICT", "A recheck can only follow a locked main checkpoint");
      }
      const sourceQuestion = state.quiz.questions[state.questionIndex]!;
      if (isTextOpinionQuestion(sourceQuestion))
        throw new EngineError("CONFLICT", "Text opinions cannot be rechecked or revoted");
      const mode = input.recheckMode;
      if (!mode) throw new EngineError("CONFLICT", "Choose a linked recheck or revote");
      let targetIndex = state.questionIndex;
      let kind: RoundKind = "revote";
      if (mode === "linked") {
        const targetId = input.recheckQuestionId ?? sourceQuestion.linkedRecheckQuestionId;
        targetIndex = state.quiz.questions.findIndex((question) => question.id === targetId);
        const target = state.quiz.questions[targetIndex];
        if (!target || questionDelivery(target) !== "recheck") {
          throw new EngineError("NOT_FOUND", "The linked recheck checkpoint was not found");
        }
        kind = "linked_recheck";
      }
      result = openQuestion(
        state,
        targetIndex,
        input.nowMs,
        input.newRoundId(),
        kind,
        state.roundId,
        state.intervention?.id ?? null,
      );
      break;
    }
    case "show_leaderboard":
      if (state.phase !== "question_reveal") {
        throw new EngineError("CONFLICT", "Reveal the answer before showing the leaderboard");
      }
      if (state.settings.standingsTiming === "on_demand" && state.roundKind !== "main") {
        throw new EngineError("CONFLICT", "Standings can only be shown after a main checkpoint");
      }
      result = nextState(state, { phase: "leaderboard" }, ["leaderboard.updated"]);
      break;
    case "next": {
      if (state.phase !== "question_reveal" && state.phase !== "leaderboard") {
        throw new EngineError("CONFLICT", "Finish the current checkpoint before advancing");
      }
      const sourcePosition =
        state.roundKind === "main"
          ? (state.questionIndex ?? -1)
          : ((state.sourceRoundId ? state.rounds[state.sourceRoundId]?.position : undefined) ??
            state.questionIndex ??
            -1);
      const nextIndex = nextMainQuestionIndex(state.quiz, sourcePosition);
      result =
        nextIndex === null
          ? nextState(state, { phase: "finished", deadlineMs: null, answers: {} }, [
              "game.finished",
            ])
          : openQuestion(state, nextIndex, input.nowMs, input.newRoundId());
      break;
    }
    case "end":
      if (state.phase === "finished") {
        throw new EngineError("CONFLICT", "The session has already finished");
      }
      result = nextState(state, { phase: "finished", deadlineMs: null, answers: {} }, [
        "game.finished",
      ]);
      break;
    case "lock_lobby":
      result = nextState(state, { lobbyLocked: true }, ["lobby.updated"]);
      break;
    case "unlock_lobby":
      result = nextState(state, { lobbyLocked: false }, ["lobby.updated"]);
      break;
    case "kick": {
      if (state.phase === "finished") {
        throw new EngineError("CONFLICT", "A finished session cannot be changed");
      }
      const participant = input.participantId ? state.participants[input.participantId] : undefined;
      if (!participant || participant.kicked) {
        throw new EngineError("NOT_FOUND", "Participant not found");
      }
      const recovery = frozenLiveRecoveryForCurrentRound(state);
      result = nextState(
        state,
        {
          ...(recovery?.status === "measured" &&
          recovery.pairedParticipantIds.includes(participant.id)
            ? { frozenLiveRecovery: { roundId: recovery.roundId, status: "invalidated" } }
            : {}),
          participants: {
            ...state.participants,
            [participant.id]: { ...participant, connected: false, kicked: true },
          },
        },
        ["lobby.updated"],
      );
      break;
    }
    default: {
      const exhaustive: never = input.action;
      throw new EngineError("CONFLICT", `Unsupported command: ${String(exhaustive)}`);
    }
  }

  result.state.processedCommands = {
    ...result.state.processedCommands,
    [input.commandId]: result.state.version,
  };
  return result;
}

export function addParticipant(state: GameState, participant: EngineParticipant): TransitionResult {
  state = upgradeGameState(state);
  if (state.lobbyLocked) throw new EngineError("SESSION_LOCKED", "The lobby is locked");
  const existing = state.participants[participant.id];
  const normalizedParticipant = {
    ...participant,
    avatarId: participant.avatarId ?? avatarIdForSeed(participant.id),
  };
  return nextState(
    state,
    {
      participants: {
        ...state.participants,
        [participant.id]: existing ? { ...existing, connected: true } : normalizedParticipant,
      },
      ...(!existing && state.competitionState && !state.competitionState.scores[participant.id]
        ? {
            competitionState: {
              ...state.competitionState,
              scores: {
                ...state.competitionState.scores,
                [participant.id]: {
                  score: 0,
                  correctCount: 0,
                  answeredCount: 0,
                  acceptedResponseMs: 0,
                },
              },
            },
          }
        : {}),
    },
    ["lobby.updated"],
  );
}

export function setParticipantConnection(
  state: GameState,
  participantId: string,
  connected: boolean,
): TransitionResult {
  state = upgradeGameState(state);
  const participant = state.participants[participantId];
  if (!participant) throw new EngineError("NOT_FOUND", "Participant not found");
  return nextState(
    state,
    {
      participants: {
        ...state.participants,
        [participantId]: { ...participant, connected },
      },
    },
    ["lobby.updated"],
  );
}

function decimalParts(value: string) {
  const normalized = normalizeDecimalString(value);
  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [whole, fraction = ""] = unsigned.split(".");
  const amount = BigInt(`${whole}${fraction}` || "0") * (negative ? -1n : 1n);
  return { amount, scale: fraction.length };
}

function decimalWithinTolerance(actual: string, expected: string, tolerance: string) {
  const values = [decimalParts(actual), decimalParts(expected), decimalParts(tolerance)];
  const scale = Math.max(...values.map((value) => value.scale));
  const scaled = values.map((value) => value.amount * 10n ** BigInt(scale - value.scale));
  const difference = scaled[0]! >= scaled[1]! ? scaled[0]! - scaled[1]! : scaled[1]! - scaled[0]!;
  return difference <= scaled[2]!;
}

export function evaluateResponse(question: QuestionDraft, response: ResponsePayload) {
  const canonical = canonicalizeResponse(response);
  if (isTextOpinionQuestion(question)) {
    if (canonical.kind !== "text")
      throw new EngineError("ANSWER_INVALID", "Enter a plain-text response");
    try {
      return {
        response: {
          kind: "text" as const,
          value: normalizeTextResponse(canonical.value, question.type),
        },
        correct: false,
        choiceId: null,
      };
    } catch (error) {
      throw new EngineError("ANSWER_INVALID", (error as Error).message);
    }
  }
  if (question.type === "ranking") {
    const permitted = new Set(question.choices.map((choice) => choice.id));
    if (
      canonical.kind !== "ranking" ||
      canonical.choiceIds.length !== (question.rankCount ?? question.choices.length) ||
      new Set(canonical.choiceIds).size !== canonical.choiceIds.length ||
      canonical.choiceIds.some((id) => !permitted.has(id))
    ) {
      throw new EngineError(
        "ANSWER_INVALID",
        "Rank the requested number of distinct available choices",
      );
    }
    return { response: canonical, correct: false, choiceId: null };
  }
  if (isChoiceQuestion(question)) {
    const expectedKind = question.type === "poll" ? "poll" : "choice";
    if (canonical.kind !== expectedKind) {
      throw new EngineError("ANSWER_INVALID", "Response type does not match the checkpoint");
    }
    const selected = canonical.choiceIds;
    if (!selected.length || new Set(selected).size !== selected.length || selected.length > 6) {
      throw new EngineError("ANSWER_INVALID", "Select distinct valid choices");
    }
    const choicesById = new Map(question.choices.map((choice) => [choice.id, choice]));
    if (selected.some((id) => !choicesById.has(id))) {
      throw new EngineError("ANSWER_INVALID", "Choice not found");
    }
    if (question.type === "poll" && selected.length > (question.maxSelections ?? 1)) {
      throw new EngineError("ANSWER_INVALID", "Too many poll choices selected");
    }
    if (question.type !== "multi_select" && question.type !== "poll" && selected.length !== 1) {
      throw new EngineError("ANSWER_INVALID", "Select exactly one choice");
    }
    if (question.type === "poll") {
      return {
        response: canonical,
        correct: false,
        choiceId: selected.length === 1 ? selected[0]! : null,
      };
    }
    const correctIds = question.choices
      .filter((choice) => choice.isCorrect)
      .map((choice) => choice.id)
      .sort();
    const correct =
      selected.length === correctIds.length &&
      selected.every((id, index) => id === correctIds[index]);
    return {
      response: canonical,
      correct,
      choiceId: selected.length === 1 ? selected[0]! : null,
    };
  }
  if (question.type === "numeric") {
    if (canonical.kind !== "numeric") {
      throw new EngineError("ANSWER_INVALID", "Enter a numeric response");
    }
    const expectedUnit = question.unit?.trim().toLocaleLowerCase("en-CA") ?? "";
    const actualUnit = canonical.unit?.trim().toLocaleLowerCase("en-CA") ?? "";
    if (expectedUnit && expectedUnit !== actualUnit) {
      throw new EngineError("ANSWER_INVALID", `Use the expected unit: ${question.unit}`);
    }
    return {
      response: canonical,
      correct: decimalWithinTolerance(canonical.value, question.correctValue, question.tolerance),
      choiceId: null,
    };
  }
  if (
    canonical.kind !== "rating" ||
    canonical.value < question.min ||
    canonical.value > question.max
  ) {
    throw new EngineError("ANSWER_INVALID", "Rating is outside the configured range");
  }
  return { response: canonical, correct: false, choiceId: null };
}

export function acceptAnswer(
  state: GameState,
  input: {
    answerId: string;
    participantId: string;
    roundId: string;
    response?: ResponsePayload;
    choiceId?: string;
    confidence?: ConfidenceValue;
    idempotencyKey: string;
    nowMs: number;
  },
): { state: GameState; answer: EngineAnswer } {
  state = upgradeGameState(state);
  const duplicate = Object.values(state.answers).find(
    (answer) => answer.idempotencyKey === input.idempotencyKey,
  );
  if (duplicate) return { state, answer: duplicate };
  if (
    state.phase !== "question_open" ||
    !state.roundId ||
    state.roundId !== input.roundId ||
    (state.settings.timeMode === "timed" && state.deadlineMs === null) ||
    state.openedAtMs === null
  ) {
    throw new EngineError("CONFLICT", "The checkpoint is not accepting responses");
  }
  if (state.deadlineMs !== null && input.nowMs > state.deadlineMs) {
    throw new EngineError("ANSWER_LATE", "The response arrived after the server deadline");
  }
  const participant = state.participants[input.participantId];
  if (!participant || participant.kicked) {
    throw new EngineError("NOT_FOUND", "Participant not found");
  }
  const prior = Object.values(state.answers).find(
    (answer) => answer.participantId === input.participantId && answer.roundId === input.roundId,
  );
  if (prior) return { state, answer: prior };
  const question = state.quiz.questions[state.questionIndex ?? -1];
  if (!question) throw new EngineError("NOT_FOUND", "Checkpoint not found");
  if (isTextOpinionQuestion(question)) {
    if (state.roundKind !== "main" || state.responseModeration === undefined)
      throw new EngineError(
        "ANSWER_INVALID",
        "Text opinions require their original main checkpoint",
      );
    const entries = Object.values(state.responseModeration);
    if (
      entries.length >= TEXT_RESPONSE_MAX_ENTRIES ||
      entries.filter((entry) => entry.roundId === input.roundId).length >=
        TEXT_RESPONSE_MAX_PER_ROUND
    )
      throw new EngineError(
        "CONFLICT",
        "The text response limit for this checkpoint has been reached",
      );
  }
  const confidenceMode = liveQuestionConfidence(question, state.settings);
  const evaluated = evaluateResponse(
    question,
    input.response ?? { kind: "choice", choiceIds: input.choiceId ? [input.choiceId] : [] },
  );
  // Resuming moves the deadline by the paused duration. Use its remaining time so
  // a host pause does not reduce speed points or inflate the response-time tie-break.
  const responseMs = Math.max(
    0,
    state.settings.timeMode === "timed" && state.deadlineMs !== null
      ? question.timeLimitSeconds * 1_000 - (state.deadlineMs - input.nowMs)
      : input.nowMs - state.openedAtMs,
  );
  const scored =
    state.roundKind === "main" &&
    questionPurpose(question) !== "opinion" &&
    question.type !== "poll" &&
    question.type !== "rating";
  const score = scored
    ? calculateScore({
        correct: evaluated.correct,
        basePoints: question.basePoints,
        elapsedMs: responseMs,
        limitMs: question.timeLimitSeconds * 1_000,
        mode: state.settings.scoringMode,
      })
    : 0;
  const answer: EngineAnswer = {
    answerId: input.answerId,
    participantId: input.participantId,
    roundId: input.roundId,
    response: evaluated.response,
    confidence: confidenceMode === "off" ? null : (input.confidence ?? null),
    choiceId: evaluated.choiceId,
    acceptedAtMs: input.nowMs,
    responseMs,
    score,
    correct: evaluated.correct,
    idempotencyKey: input.idempotencyKey,
  };
  return {
    answer,
    state: {
      ...state,
      version: state.version + 1,
      seq: state.seq + 1,
      answers: { ...state.answers, [answer.answerId]: answer },
      ...(isTextOpinionQuestion(question)
        ? {
            responseModeration: {
              ...state.responseModeration,
              [answer.answerId]: {
                roundId: answer.roundId,
                questionId: question.id,
                status:
                  question.type === "word_cloud" && state.settings.wordCloudMode === "live"
                    ? ("approved" as const)
                    : ("pending" as const),
                acceptedAtMs: answer.acceptedAtMs,
              },
            },
          }
        : {}),
      participants: {
        ...state.participants,
        [participant.id]: {
          ...participant,
          score: participant.score + score,
          correctCount: participant.correctCount + (scored && evaluated.correct ? 1 : 0),
          acceptedResponseMs: participant.acceptedResponseMs + (scored ? responseMs : 0),
        },
      },
    },
  };
}

export function leaderboard(state: GameState): ParticipantView[] {
  const sorted = Object.values(state.participants)
    .filter((participant) => !participant.kicked)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.correctCount - a.correctCount ||
        (state.settings.timeMode === "flex" ? 0 : a.acceptedResponseMs - b.acceptedResponseMs) ||
        a.id.localeCompare(b.id),
    );
  return sorted.map((participant, index) => ({
    id: participant.id,
    nickname: participant.nickname,
    avatarId: participant.avatarId ?? avatarIdForSeed(participant.id),
    score: participant.score,
    connected: participant.connected,
    rank: index + 1,
  }));
}

function competitionScoredQuestion(question: QuestionDraft) {
  return (
    questionDelivery(question) === "main" &&
    questionPurpose(question) !== "opinion" &&
    question.basePoints > 0 &&
    ["single_select", "true_false", "multi_select", "numeric"].includes(question.type)
  );
}

function intermediateStandingsHeld(state: GameState): boolean {
  return (
    state.settings.standingsTiming === "on_demand" &&
    state.phase !== "finished" &&
    (state.phase !== "leaderboard" || state.roundKind !== "main") &&
    state.quiz.questions.some(competitionScoredQuestion)
  );
}

function releasedCompetitionParticipants(state: GameState) {
  const metrics = (participant: EngineParticipant): ReleasedCompetitionScore =>
    state.competitionState?.scores[participant.id] ?? {
      score: 0,
      correctCount: 0,
      acceptedResponseMs: 0,
    };
  return Object.values(state.participants)
    .filter((participant) => !participant.kicked)
    .map((participant) => ({ ...participant, ...metrics(participant) }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        right.correctCount - left.correctCount ||
        (state.settings.timeMode === "flex"
          ? 0
          : left.acceptedResponseMs - right.acceptedResponseMs) ||
        left.id.localeCompare(right.id),
    );
}

function releaseCompetitionCheckpoint(state: GameState): EngineCompetitionState {
  const history = state.competitionState!;
  const question =
    state.questionIndex === null ? undefined : state.quiz.questions[state.questionIndex];
  if (
    state.roundKind !== "main" ||
    !state.roundId ||
    !question ||
    !competitionScoredQuestion(question) ||
    history.releasedRoundIds.includes(state.roundId)
  )
    return history;
  const scores = { ...history.scores };
  // An unanswered scored checkpoint breaks a streak too. Retain the prior ledger while
  // calculating answered entries so this reset cannot erase their preceding correct run.
  for (const participant of Object.values(state.participants)) {
    const previous = history.scores[participant.id] ?? {
      score: 0,
      correctCount: 0,
      acceptedResponseMs: 0,
      ...(history.releasedRoundIds.length === 0 ? { answeredCount: 0 } : {}),
    };
    scores[participant.id] = {
      ...previous,
      ...(previous.answeredCount === undefined && history.releasedRoundIds.length === 0
        ? { answeredCount: 0 }
        : {}),
      lastScoreDelta: 0,
      correctStreak: 0,
      lastResponseStatus: "unanswered",
    };
  }
  for (const answer of Object.values(state.answers)) {
    if (answer.roundId !== state.roundId) continue;
    const previous = history.scores[answer.participantId] ?? {
      score: 0,
      correctCount: 0,
      acceptedResponseMs: 0,
      ...(history.releasedRoundIds.length === 0 ? { answeredCount: 0 } : {}),
    };
    scores[answer.participantId] = {
      score: previous.score + answer.score,
      correctCount: previous.correctCount + (answer.correct ? 1 : 0),
      ...(previous.answeredCount === undefined && history.releasedRoundIds.length > 0
        ? {}
        : { answeredCount: (previous.answeredCount ?? 0) + 1 }),
      lastResponseStatus: answer.correct ? "correct" : "incorrect",
      acceptedResponseMs: previous.acceptedResponseMs + answer.responseMs,
      lastScoreDelta: answer.score,
      correctStreak: answer.correct ? (previous.correctStreak ?? 0) + 1 : 0,
    };
  }
  const competitionState = {
    scores,
    releasedRoundIds: [...history.releasedRoundIds, state.roundId],
    ranks: history.ranks,
    previousRanks: history.releasedRoundIds.length ? history.ranks : null,
  };
  competitionState.ranks = Object.fromEntries(
    releasedCompetitionParticipants({ ...state, competitionState }).map((participant, index) => [
      participant.id,
      index + 1,
    ]),
  );
  return competitionState;
}

export function scoredResponseSummaryForParticipant(
  state: GameState,
  participantId: string | undefined,
): ScoredResponseSummary | undefined {
  const history = state.competitionState;
  if (
    !history ||
    !participantId ||
    !state.participants[participantId] ||
    intermediateStandingsHeld(state)
  )
    return undefined;
  const score = history.scores[participantId];
  const revealedScoredQuestions = history.releasedRoundIds.length;
  // Never reconstruct unknown historical response counts from points or the current answer.
  if (revealedScoredQuestions > 0 && score?.answeredCount === undefined) return undefined;
  return {
    answeredScoredQuestions: score?.answeredCount ?? 0,
    correctScoredQuestions: score?.correctCount ?? 0,
    revealedScoredQuestions,
    ...(score?.lastResponseStatus ? { lastResponseStatus: score.lastResponseStatus } : {}),
  };
}

/** Safe live competition view backed by atomically released durable scores, not browser memory. */
export function competitionStandings(state: GameState): CompetitionStandings | undefined {
  if (state.settings.resultVisibility !== "leaderboard" || !state.competitionState)
    return undefined;
  const participants = releasedCompetitionParticipants(state);
  const totalScoredQuestions = state.quiz.questions.filter(competitionScoredQuestion).length;
  const completedScoredQuestions = state.competitionState.releasedRoundIds.length;
  const status =
    totalScoredQuestions === 0
      ? "unscored"
      : completedScoredQuestions === 0 || participants.length === 0
        ? "waiting"
        : state.phase === "finished"
          ? "final"
          : "live";
  const meritTie = (
    left: (typeof participants)[number],
    right: (typeof participants)[number] | undefined,
  ) =>
    Boolean(
      right &&
      left.score === right.score &&
      left.correctCount === right.correctCount &&
      (state.settings.timeMode === "flex" || left.acceptedResponseMs === right.acceptedResponseMs),
    );
  return {
    status,
    entries:
      status === "waiting" || status === "unscored"
        ? []
        : participants.map((participant, index) => ({
            id: participant.id,
            nickname: participant.nickname,
            avatarId: participant.avatarId ?? avatarIdForSeed(participant.id),
            connected: participant.connected,
            rank: index + 1,
            score: participant.score,
            previousRank: state.competitionState!.previousRanks?.[participant.id] ?? null,
            tied:
              meritTie(participant, participants[index - 1]) ||
              meritTie(participant, participants[index + 1]),
            pointsToLeader: (participants[0]?.score ?? 0) - participant.score,
            pointsToNextRank:
              index === 0 ? null : participants[index - 1]!.score - participant.score,
            ...(participant.lastScoreDelta === undefined
              ? {}
              : { lastScoreDelta: participant.lastScoreDelta }),
            ...(participant.correctStreak === undefined
              ? {}
              : { correctStreak: participant.correctStreak }),
          })),
    totalParticipants: participants.length,
    scoringMode: state.settings.scoringMode,
    timeMode: state.settings.timeMode,
    completedScoredQuestions,
    totalScoredQuestions,
    tieBreak: state.settings.timeMode === "flex" ? "score_correct" : "score_correct_time",
  };
}

function sharedQuestion(
  question: QuestionDraft,
  settings?: Pick<SessionSettings, "confidenceEnabled">,
): ParticipantQuestion {
  const common = {
    id: question.id,
    type: question.type,
    prompt: question.prompt,
    confidence: settings
      ? liveQuestionConfidence(question, settings)
      : questionConfidence(question),
    timeLimitSeconds: question.timeLimitSeconds,
    basePoints: question.basePoints,
    mediaId: question.mediaId,
    mediaAlt: question.mediaAlt,
  };
  if (isTextOpinionQuestion(question)) return { ...common, choices: [] };
  if (isChoiceQuestion(question) || question.type === "ranking") {
    return {
      ...common,
      choices: question.choices.map(({ id, label }) => ({ id, label })),
      ...(question.type === "ranking"
        ? { rankCount: question.rankCount ?? question.choices.length }
        : {}),
      ...(question.type === "poll" && question.maxSelections !== undefined
        ? { maxSelections: question.maxSelections }
        : {}),
    };
  }
  if (question.type === "numeric") {
    return { ...common, choices: [], unit: question.unit };
  }
  return {
    ...common,
    choices: [],
    rating: {
      min: question.min,
      max: question.max,
      minLabel: question.minLabel,
      maxLabel: question.maxLabel,
    },
  };
}

/** Learner-safe question projection for live Round snapshots. */
export function participantQuestion(
  question: QuestionDraft | undefined,
  settings?: Pick<SessionSettings, "confidenceEnabled">,
): ParticipantQuestion | null {
  return question ? sharedQuestion(question, settings) : null;
}

/** Facilitator question projection. Kept as the legacy publicQuestion API for follow-ups. */
export function publicQuestion(
  question: QuestionDraft | undefined,
  settings?: Pick<SessionSettings, "confidenceEnabled">,
): PublicQuestion | null {
  if (!question) return null;
  return {
    ...sharedQuestion(question, settings),
    purpose: questionPurpose(question),
    linkedRecheckAvailable: Boolean(question.linkedRecheckQuestionId),
  };
}

export function correctResponse(
  question: QuestionDraft | undefined,
): Exclude<ResponsePayload, { kind: "text" }> | null {
  if (
    !question ||
    question.type === "poll" ||
    question.type === "rating" ||
    question.type === "ranking" ||
    isTextOpinionQuestion(question)
  )
    return null;
  if (isChoiceQuestion(question)) {
    return {
      kind: "choice",
      choiceIds: question.choices
        .filter((choice) => choice.isCorrect)
        .map((choice) => choice.id)
        .sort(),
    };
  }
  return {
    kind: "numeric",
    value: normalizeDecimalString(question.correctValue),
    unit: question.unit ?? undefined,
  };
}

export function snapshotForRole(
  inputState: GameState,
  options: { role: "host" | "participant" | "presenter"; participantId?: string },
): SessionSnapshot {
  const state = upgradeGameState(inputState);
  const hostRound = options.role === "host" && state.roundId ? state.rounds[state.roundId] : null;
  const question =
    state.questionIndex === null ? undefined : state.quiz.questions[state.questionIndex];
  const standingsHeld = options.role !== "host" && intermediateStandingsHeld(state);
  const standings = standingsHeld ? undefined : competitionStandings(state);
  const myScoredResponseSummary =
    options.role === "participant"
      ? scoredResponseSummaryForParticipant(state, options.participantId)
      : undefined;
  // Sorting by unreleased totals is itself a correctness signal, even if score text is hidden.
  const projectedParticipants = standingsHeld
    ? Object.values(state.participants)
        .filter((participant) => !participant.kicked)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((participant) => ({
          id: participant.id,
          nickname: participant.nickname,
          avatarId: participant.avatarId ?? avatarIdForSeed(participant.id),
          connected: participant.connected,
          score: 0,
          rank: null,
        }))
    : standings && options.role !== "host"
      ? releasedCompetitionParticipants(state).map((participant, index) => ({
          id: participant.id,
          nickname: participant.nickname,
          avatarId: participant.avatarId ?? avatarIdForSeed(participant.id),
          connected: participant.connected,
          score: participant.score,
          rank: standings.entries.length ? index + 1 : null,
        }))
      : leaderboard(state);
  const visibleParticipants = projectedParticipants.map((participant) => ({
    ...participant,
    avatarId:
      state.settings.resultVisibility === "private" &&
      options.role === "participant" &&
      participant.id !== options.participantId
        ? undefined
        : participant.avatarId,
    nickname:
      state.settings.resultVisibility === "private" && options.role === "participant"
        ? participant.id === options.participantId
          ? participant.nickname
          : "Participant"
        : participant.nickname,
    score:
      state.settings.resultVisibility === "private" &&
      options.role === "participant" &&
      participant.id !== options.participantId
        ? 0
        : participant.score,
    rank:
      state.settings.resultVisibility === "private" &&
      options.role === "participant" &&
      participant.id !== options.participantId
        ? null
        : participant.rank,
  }));
  const participantAnswer = Object.values(state.answers).find(
    (answer) => answer.participantId === options.participantId && answer.roundId === state.roundId,
  );
  const revealed =
    state.phase === "question_reveal" ||
    state.phase === "leaderboard" ||
    state.phase === "finished" ||
    (state.phase === "intervention" && state.interventionReturnPhase === "question_reveal");
  const sourceQuestionIndex =
    state.roundKind === "main"
      ? state.questionIndex
      : ((state.sourceRoundId ? state.rounds[state.sourceRoundId]?.position : undefined) ?? null);
  const expected = options.role === "host" && revealed ? correctResponse(question) : undefined;
  const selectedFeedback =
    revealed && participantAnswer && question && isChoiceQuestion(question)
      ? (question.choices.find((choice) => choice.id === participantAnswer.choiceId)?.feedback ??
        null)
      : undefined;
  const insightVisible =
    options.role !== "participant" &&
    question &&
    state.phase !== "lobby" &&
    state.phase !== "question_open" &&
    state.phase !== "paused";
  const recoveryPackCards = frozenRecoveryPackCards(state);
  const activeRecoveryPackCard =
    state.phase === "intervention" &&
    state.interventionReturnPhase === "question_reveal" &&
    state.intervention?.finishedAtMs === null &&
    state.intervention.sourceRoundId === state.roundId &&
    (state.intervention.type === "explain" || state.intervention.type === "example") &&
    state.intervention.recoveryPackCard
      ? recoveryPackCards.find((card) =>
          sameRecoveryPackCardReference(card.reference, state.intervention!.recoveryPackCard!),
        )
      : undefined;
  return {
    mode: "live",
    uxBeta: state.uxBeta ?? false,
    stateSchemaVersion: state.stateSchemaVersion,
    ...(state.roundProtocol ? { roundProtocol: state.roundProtocol } : {}),
    sessionId: state.sessionId,
    code: state.code,
    version: state.version,
    seq: state.seq,
    phase: state.phase,
    answerRevealed: revealed,
    roundId: state.roundId,
    roundKind: state.roundKind,
    sourceRoundId: state.sourceRoundId,
    questionIndex: state.questionIndex,
    questionPosition: mainQuestionPosition(state.quiz, sourceQuestionIndex),
    questionCount: state.quiz.questions.filter((item) => questionDelivery(item) === "main").length,
    question:
      options.role === "participant"
        ? participantQuestion(question, state.settings)
        : publicQuestion(question, state.settings),
    deadline: state.deadlineMs ? new Date(state.deadlineMs).toISOString() : null,
    ...(hostRound && hostRound.openedAtMs > 0
      ? {
          checkpointTiming: {
            openedAt: new Date(hostRound.openedAtMs).toISOString(),
            lockedAt:
              hostRound.lockedAtMs === null ? null : new Date(hostRound.lockedAtMs).toISOString(),
          },
        }
      : {}),
    participants: visibleParticipants,
    ...(standingsHeld ? { intermediateStandingsHeld: true } : {}),
    ...(standings ? { competitionStandings: standings } : {}),
    ...(myScoredResponseSummary ? { myScoredResponseSummary } : {}),
    answerCount: Object.values(state.answers).filter((answer) => answer.roundId === state.roundId)
      .length,
    lobbyLocked: state.lobbyLocked,
    settings: state.settings,
    brandTheme: state.brandTheme ?? null,
    experienceTheme: state.experienceTheme,
    pausedRemainingMs: state.pausedRemainingMs,
    myParticipantId: options.participantId ?? null,
    myAnswerChoiceId: participantAnswer?.choiceId ?? null,
    myResponse:
      participantAnswer?.response.kind === "text" ? null : (participantAnswer?.response ?? null),
    ...(question && isTextOpinionQuestion(question)
      ? {
          myResponseAccepted: Boolean(participantAnswer),
          myResponseModerationStatus: participantAnswer
            ? (state.responseModeration?.[participantAnswer.answerId]?.status ?? null)
            : null,
          ...(options.role === "host"
            ? {
                responseModerationCounts: Object.values(state.responseModeration ?? {})
                  .filter((entry) => entry.roundId === state.roundId)
                  .reduce(
                    (counts, entry) => ({ ...counts, [entry.status]: counts[entry.status] + 1 }),
                    { pending: 0, approved: 0, removed: 0 },
                  ),
              }
            : {}),
        }
      : {}),
    myConfidence: participantAnswer?.confidence ?? null,
    myCorrect: revealed
      ? question && questionPurpose(question) !== "opinion"
        ? (participantAnswer?.correct ?? null)
        : null
      : undefined,
    ...(options.role === "host" && revealed
      ? {
          correctChoiceId:
            expected?.kind === "choice" && expected.choiceIds.length === 1
              ? expected.choiceIds[0]!
              : null,
          correctResponse: expected ?? null,
        }
      : {}),
    explanation: revealed ? (question?.explanation ?? "") : undefined,
    feedback: selectedFeedback,
    intervention: state.intervention
      ? {
          id: state.intervention.id,
          type: state.intervention.type,
          sourceRoundId: state.intervention.sourceRoundId,
          startedAt: new Date(state.intervention.startedAtMs).toISOString(),
          finishedAt:
            state.intervention.finishedAtMs === null
              ? null
              : new Date(state.intervention.finishedAtMs).toISOString(),
          ...(state.intervention.recoveryPackCard
            ? { recoveryPackCard: state.intervention.recoveryPackCard }
            : {}),
        }
      : null,
    insight: insightVisible
      ? deriveCheckpointInsight({
          question,
          responses: Object.values(state.answers)
            .filter((answer) => answer.roundId === state.roundId)
            .map((answer) => ({
              response: answer.response,
              correct: answer.correct,
              confidence: answer.confidence,
            })),
          activeParticipantCount: Object.values(state.participants).filter(
            (participant) => !participant.kicked,
          ).length,
        })
      : undefined,
    responseDistribution:
      options.role !== "participant" && insightVisible
        ? distributionFor(state, question)
        : undefined,
    ...(options.role === "host" &&
    state.roundKind === "linked_recheck" &&
    (state.phase === "question_reveal" || state.phase === "leaderboard") &&
    isLiveRecoveryInvalidated(state)
      ? { liveRecoveryInvalidated: true }
      : {}),
    ...(options.role === "host" && state.phase === "question_reveal" && recoveryPackCards.length > 0
      ? { recoveryPackCards }
      : {}),
    ...(activeRecoveryPackCard ? { recoveryPackCard: activeRecoveryPackCard } : {}),
  };
}

export function frozenLiveRecoveryForCurrentRound(state: GameState) {
  const recovery = state.frozenLiveRecovery;
  return recovery?.roundId === state.roundId ? recovery : undefined;
}

export function isLiveRecoveryInvalidated(state: GameState) {
  const recovery = frozenLiveRecoveryForCurrentRound(state);
  return (
    recovery?.status === "invalidated" ||
    (recovery?.status === "measured" &&
      recovery.pairedParticipantIds.some(
        (id) => !state.participants[id] || state.participants[id].kicked,
      ))
  );
}
