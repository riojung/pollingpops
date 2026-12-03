import type {
  ScopedQnaInsightsCounts,
  ScopedQnaInsightsContext,
} from "./presentation-insights-types.js";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import {
  ScopedAudienceEventSchema,
  ScopedQnaCommandSchema,
  ScopedQnaReceiptSchema,
  qnaDefaults,
  qnaDisplayName,
  qnaInitialStatus,
  qnaIsPublic,
  qnaQuestionVisible,
  type PresentationQnaSpotlightCommand,
  type PresentationQnaTranscriptQuestion,
  type ScopedQnaPage,
  type QnaSettings,
  type ScopedQnaCommand,
  type ScopedQnaReceipt,
} from "@openround/contracts";
import {
  MemoryRepository,
  type MemoryRepositoryLifecycleExtension,
  type MemoryRepositoryLifecycleContext,
} from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import { createPresentationSessionRepository } from "./presentation-sessions.js";
import {
  createAudienceScopeRepository,
  type MemoryAudienceScopeRepository,
} from "./audience-scopes.js";
import type { Repository } from "./types.js";

export class ScopedQnaError extends Error {
  constructor(
    public readonly code:
      | "UNAUTHORIZED"
      | "NOT_FOUND"
      | "ROOM_CLOSED"
      | "CONFLICT"
      | "QNA_DISABLED"
      | "MODERATION_REQUIRED"
      | "QNA_RATE_LIMITED",
    message: string,
  ) {
    super(message);
  }
}
type Actor = { id: string; role: "participant" | "host" | "companion"; alias: string };
type Question = {
  id: string;
  participantId: string;
  alias: string;
  body: string;
  status: "pending" | "published" | "answered" | "dismissed" | "removed";
  label: string | null;
  createdAt: Date;
  updatedAt: Date;
};
type Receipt = { requestHash: string; receipt: ScopedQnaReceipt };
type Rate = { startedAt: Date; count: number };
type ScopeContext = { workspaceId: string; scopeId: string; now: Date };
type Context = ScopeContext & { tokenHash: string };
type Pagination = { limit: number; cursor?: string };
type PageOptions = Pagination & { includeSpotlight?: boolean };
type SpotlightInput = Context & PresentationQnaSpotlightCommand;
type SpotlightSelection = { spotlightQuestionId: string | null };
type StageSpotlight = { questionId: string; body: string };
type Mutation = { receipt: ScopedQnaReceipt; duplicate: boolean };
type TranscriptQuestion = Omit<PresentationQnaTranscriptQuestion, "createdAt"> & {
  createdAt: Date;
};
type ScopedQnaTranscript = {
  status: "available" | "not_enabled" | "suppressed";
  audienceSeq: number | null;
  questions: PresentationQnaTranscriptQuestion[];
  nextCursor: string | null;
};
const QNA_SCOPE_QUESTION_LIMIT = 2_000;
const MIN_QNA_TRANSCRIPT_QUESTIONS = 5;

export interface ScopedQnaRepository {
  /** Creator reporting read; returns public-state counts, never question content or principals. */
  getInsightsCounts(input: ScopedQnaInsightsContext): Promise<ScopedQnaInsightsCounts | null>;
  getInsightsSequence(input: ScopedQnaInsightsContext): Promise<number | null>;
  /** Creator reporting read for retained, finished sessions. */
  getTranscript(input: ScopedQnaInsightsContext & Pagination): Promise<ScopedQnaTranscript | null>;
  page(input: Context & PageOptions): Promise<ScopedQnaPage>;
  mutate(input: Context & { command: ScopedQnaCommand }): Promise<Mutation>;
  setSpotlight(input: SpotlightInput): Promise<SpotlightSelection>;
  /** Caller authorizes the Stage credential before exposing this projection. */
  getStageSpotlight(input: ScopeContext): Promise<StageSpotlight | null>;
}

function parseContext(input: Context) {
  if (!/^[a-f0-9]{64}$/.test(input.tokenHash))
    throw new ScopedQnaError("UNAUTHORIZED", "A valid room credential is required");
}
function defaultSettings(segment: "education" | "workplace"): QnaSettings {
  return { ...qnaDefaults(segment), participantReplies: false };
}
function commandHash(command: ScopedQnaCommand) {
  return createHash("sha256").update(JSON.stringify(command)).digest("hex");
}
function retry(receipt: Receipt | undefined, requestHash: string): Mutation | null {
  if (!receipt) return null;
  if (receipt.requestHash !== requestHash)
    throw new ScopedQnaError(
      "CONFLICT",
      "This idempotency key was already used for a different Q&A action",
    );
  return { receipt: structuredClone(receipt.receipt), duplicate: true };
}
function checkCommand(
  actor: Actor,
  settings: QnaSettings,
  seq: number,
  command: ScopedQnaCommand,
  question: Question | undefined,
  banned: boolean,
) {
  const moderator = actor.role === "host";
  if (command.type === "settings.update" || command.type === "question.moderate") {
    if (!moderator)
      throw new ScopedQnaError(
        "UNAUTHORIZED",
        "Only the Presentation host can manage Q&A; Companion access is read-only",
      );
    if (command.expectedAudienceSeq !== seq)
      throw new ScopedQnaError("CONFLICT", "Q&A changed. Refresh the audience view and try again");
  } else {
    if (actor.role !== "participant")
      throw new ScopedQnaError("UNAUTHORIZED", "Only participants can submit or vote on questions");
    if (!settings.enabled)
      throw new ScopedQnaError("QNA_DISABLED", "Q&A is disabled for this Presentation");
    if (banned) throw new ScopedQnaError("UNAUTHORIZED", "Your Q&A access has been revoked");
  }
  if (command.type === "vote.set" || command.type === "question.moderate") {
    if (!question) throw new ScopedQnaError("NOT_FOUND", "Q&A question not found in this room");
    if (command.type === "vote.set" && !qnaIsPublic(question.status))
      throw new ScopedQnaError("MODERATION_REQUIRED", "This question is not available for voting");
    if (
      command.type === "question.moderate" &&
      question.status === "removed" &&
      command.status !== "removed"
    )
      throw new ScopedQnaError("CONFLICT", "Removed questions cannot be republished");
  }
}
function checkSpotlightAccess(actor: Actor, settings: QnaSettings, status: string) {
  if (actor.role !== "host")
    throw new ScopedQnaError("UNAUTHORIZED", "Only the Presentation host can spotlight questions");
  if (status !== "active")
    throw new ScopedQnaError("ROOM_CLOSED", "This Presentation is closed; Q&A is read-only");
  if (!settings.enabled)
    throw new ScopedQnaError("QNA_DISABLED", "Q&A is disabled for this Presentation");
}
function spotlightChangeResource(
  current: string | null,
  questionId: string | null,
  expectedQuestionId: string | null,
) {
  if (current === questionId) return null;
  if (current !== (expectedQuestionId?.toLowerCase() ?? null))
    throw new ScopedQnaError("CONFLICT", "The spotlight changed. Refresh Q&A and try again");
  return questionId ?? current;
}
function checkSpotlightTarget(question: { status: Question["status"] } | undefined) {
  if (!question) throw new ScopedQnaError("NOT_FOUND", "Q&A question not found in this room");
  if (question.status !== "published")
    throw new ScopedQnaError("MODERATION_REQUIRED", "Only published questions can be spotlighted");
}
function nextRate(current: Rate | undefined, action: ScopedQnaCommand["type"], now: Date): Rate {
  const maximum = action === "question.create" ? 5 : action === "vote.set" ? 30 : 120;
  const next =
    !current || now.getTime() - current.startedAt.getTime() >= 60_000
      ? { startedAt: now, count: 1 }
      : { ...current, count: current.count + 1 };
  if (next.count > maximum)
    throw new ScopedQnaError(
      "QNA_RATE_LIMITED",
      "Too many Q&A actions. Wait a minute before trying again",
    );
  return next;
}
function cursor(question: Pick<Question, "createdAt" | "id">) {
  return Buffer.from(JSON.stringify([question.createdAt.toISOString(), question.id])).toString(
    "base64url",
  );
}
// PostgreSQL's inclusive timestamp lower bound (Julian day zero). JavaScript's
// finite Date upper bound is already below PostgreSQL's timestamp upper bound.
// https://github.com/postgres/postgres/blob/REL_18_STABLE/src/include/datatype/timestamp.h
const MIN_CURSOR_TIMESTAMP = Date.parse("-004713-11-24T00:00:00.000Z");
function cursorTimestamp(date: Date): string {
  // Use UTC explicitly: the driver's local-time Date formatter drops historic
  // offset seconds. PostgreSQL also requires BC notation rather than ISO years <= 0.
  const year = date.getUTCFullYear();
  return `${String(year > 0 ? year : 1 - year).padStart(4, "0")}${date.toISOString().slice(-20)}${year > 0 ? "" : " BC"}`;
}
function decodeCursor(value?: string): { date: Date; id: string } | null {
  if (!value) return null;
  try {
    if (value.length > 256) throw new Error();
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString());
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      typeof parsed[0] !== "string" ||
      typeof parsed[1] !== "string" ||
      !ScopedQnaReceiptSchema.shape.resourceId.safeParse(parsed[1]).success
    )
      throw new Error();
    const date = new Date(parsed[0]);
    if (!Number.isFinite(date.getTime()) || date.getTime() < MIN_CURSOR_TIMESTAMP)
      throw new Error();
    return { date, id: parsed[1].toLowerCase() };
  } catch {
    throw new ScopedQnaError("CONFLICT", "The Q&A pagination cursor is invalid; refresh the list");
  }
}
function pageView(
  actor: Actor,
  settings: QnaSettings,
  questions: Array<Question & { voteCount: number; votedByMe: boolean }>,
  seq: number,
  limit: number,
  lifecycle: "open" | "closed",
  spotlightQuestionId?: string | null,
): ScopedQnaPage {
  return {
    schemaVersion: 1,
    lifecycle,
    audienceSeq: seq,
    settings,
    ...(spotlightQuestionId !== undefined &&
      lifecycle === "open" &&
      actor.role === "host" &&
      settings.enabled && { spotlightQuestionId }),
    nextCursor: questions.length > limit ? cursor(questions[limit - 1]!) : null,
    questions: questions.slice(0, limit).map((q) => ({
      id: q.id,
      body: q.status === "removed" ? "" : q.body,
      status: q.status,
      label: q.label,
      author: {
        displayName: qnaDisplayName({
          alias: q.alias,
          moderator: actor.role === "host",
          mine: actor.role === "participant" && actor.id === q.participantId,
          displayMode: settings.displayMode,
        }),
        mine: actor.role === "participant" && actor.id === q.participantId,
      },
      voteCount: q.voteCount,
      votedByMe: q.votedByMe,
      createdAt: q.createdAt.toISOString(),
      replies: [],
      // Banning uses the question resource, not an exposed author identifier.
    })),
  };
}
function validatePage(options: Pagination, maximum = 50) {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > maximum)
    throw new ScopedQnaError("CONFLICT", `Choose a page size between 1 and ${maximum}`);
  return decodeCursor(options.cursor);
}

function questionPage<T extends Pick<Question, "createdAt" | "id">>(
  questions: T[],
  after: ReturnType<typeof decodeCursor>,
  limit: number,
) {
  return questions
    .filter(
      (q) =>
        !after ||
        q.createdAt < after.date ||
        (q.createdAt.getTime() === after.date.getTime() && q.id < after.id),
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
    .slice(0, limit + 1);
}

function transcriptView(
  audienceSeq: number | null,
  publicQuestionCount: number | null,
  limit: number,
  questions: TranscriptQuestion[],
): ScopedQnaTranscript {
  const status =
    publicQuestionCount === null
      ? "not_enabled"
      : publicQuestionCount > 0 && publicQuestionCount < MIN_QNA_TRANSCRIPT_QUESTIONS
        ? "suppressed"
        : "available";
  return {
    status,
    audienceSeq,
    questions: questions.slice(0, limit).map((q) => ({
      id: q.id,
      body: q.body,
      status: q.status,
      voteCount: q.voteCount,
      createdAt: q.createdAt.toISOString(),
    })),
    nextCursor: questions.length > limit ? cursor(questions[limit - 1]!) : null,
  };
}

type MemoryState = {
  workspaceId: string;
  expiresAt: Date;
  settings: QnaSettings;
  spotlightQuestionId: string | null;
  questions: Map<string, Question>;
  votes: Map<string, Set<string>>;
  bans: Set<string>;
  receipts: Map<string, Receipt>;
  rates: Map<string, Rate>;
  audit: Array<{ credentialId: string; action: string; resourceId: string; occurredAt: Date }>;
};
class MemoryScopedQnaRepository implements ScopedQnaRepository, MemoryRepositoryLifecycleExtension {
  private readonly states = new Map<string, MemoryState>();
  private readonly sessions;
  private readonly scopes: MemoryAudienceScopeRepository;
  constructor(private readonly repository: MemoryRepository) {
    this.sessions = createPresentationSessionRepository(repository);
    this.scopes = createAudienceScopeRepository(repository) as MemoryAudienceScopeRepository;
  }
  private context(input: Context) {
    parseContext(input);
    const session = this.sessions.getSessionForWorkspaceSync(input.workspaceId, input.scopeId);
    const scope = this.scopes.getSync(input.workspaceId, input.scopeId);
    if (!session || !scope || scope.expiresAt <= input.now)
      throw new ScopedQnaError("NOT_FOUND", "Audience scope not found");
    if (session.liveExpiresAt <= input.now)
      throw new ScopedQnaError("UNAUTHORIZED", "Presentation access has expired");
    const actor = this.sessions.findAudienceActorSync(input.scopeId, input.tokenHash, input.now);
    if (!actor) throw new ScopedQnaError("UNAUTHORIZED", "Room credential is invalid or revoked");
    const segment =
      [...this.repository.users.values()].find((user) => user.workspaceId === input.workspaceId)
        ?.segment ?? "workplace";
    return {
      session,
      scope,
      actor,
      settings: this.states.get(input.scopeId)?.settings ?? defaultSettings(segment),
    };
  }
  async getInsightsCounts(
    input: ScopedQnaInsightsContext,
  ): Promise<ScopedQnaInsightsCounts | null> {
    const now = input.now ?? new Date();
    if (await this.repository.workspaceDeletionStarted(input.workspaceId)) return null;
    const session = this.sessions.getSessionForWorkspaceSync(input.workspaceId, input.scopeId);
    if (!session || session.retentionExpiresAt <= now) return null;
    const scope = this.scopes.getSync(input.workspaceId, input.scopeId);
    const state = this.states.get(input.scopeId);
    const status = !scope
      ? "not_enabled"
      : scope.expiresAt <= now
        ? "unavailable"
        : state?.settings.enabled === false
          ? "not_enabled"
          : "available";
    const questions =
      status === "available"
        ? [...(state?.questions.values() ?? [])].filter((q) => qnaIsPublic(q.status))
        : [];
    return {
      status,
      audienceSeq: scope?.audienceSeq ?? null,
      asOf: now,
      publicQuestionCount: questions.length,
      answeredQuestionCount: questions.filter((q) => q.status === "answered").length,
      unansweredQuestionCount: questions.filter((q) => q.status === "published").length,
      upvoteCount: questions.reduce((total, q) => total + (state?.votes.get(q.id)?.size ?? 0), 0),
    };
  }
  async getInsightsSequence(input: ScopedQnaInsightsContext) {
    if (await this.repository.workspaceDeletionStarted(input.workspaceId)) return null;
    const now = input.now ?? new Date(),
      session = this.sessions.getSessionForWorkspaceSync(input.workspaceId, input.scopeId),
      scope = this.scopes.getSync(input.workspaceId, input.scopeId);
    return session && session.retentionExpiresAt > now && scope && scope.expiresAt > now
      ? scope.audienceSeq
      : null;
  }
  async getTranscript(input: ScopedQnaInsightsContext & Pagination) {
    const after = validatePage(input, QNA_SCOPE_QUESTION_LIMIT);
    const now = input.now ?? new Date();
    if (this.repository.workspaceMediaDeletionClaims.has(input.workspaceId)) return null;
    const session = this.sessions.getSessionForWorkspaceSync(input.workspaceId, input.scopeId);
    if (session?.status !== "finished" || session.retentionExpiresAt <= now) return null;
    const scope = this.scopes.getSync(input.workspaceId, input.scopeId);
    if (scope && scope.expiresAt <= now) return null;
    const state = this.states.get(input.scopeId);
    const audienceSeq = scope?.audienceSeq ?? null;
    if (!scope || state?.settings.enabled === false)
      return transcriptView(audienceSeq, null, input.limit, []);
    const questions = [...(state?.questions.values() ?? [])].filter(
      (q): q is Question & Pick<TranscriptQuestion, "status"> => qnaIsPublic(q.status),
    );
    const page =
      questions.length >= MIN_QNA_TRANSCRIPT_QUESTIONS
        ? questionPage(questions, after, input.limit).map((q) => ({
            id: q.id,
            body: q.body,
            status: q.status,
            createdAt: q.createdAt,
            voteCount: state?.votes.get(q.id)?.size ?? 0,
          }))
        : [];
    return transcriptView(audienceSeq, questions.length, input.limit, page);
  }
  async page(input: Context & PageOptions) {
    const after = validatePage(input);
    const { actor, scope, settings, session } = this.context(input);
    const state = this.states.get(input.scopeId);
    const visible = [...(state?.questions.values() ?? [])].filter((q) =>
      qnaQuestionVisible(
        q.status,
        actor.role === "host",
        actor.role === "participant" && actor.id === q.participantId,
      ),
    );
    const questions = questionPage(visible, after, input.limit).map((q) => ({
      ...q,
      voteCount: state?.votes.get(q.id)?.size ?? 0,
      votedByMe: actor.role === "participant" && Boolean(state?.votes.get(q.id)?.has(actor.id)),
    }));
    return structuredClone(
      pageView(
        actor,
        settings,
        questions,
        scope.audienceSeq,
        input.limit,
        session.status === "active" ? "open" : "closed",
        input.includeSpotlight &&
          !this.repository.workspaceMediaDeletionClaims.has(input.workspaceId)
          ? (state?.spotlightQuestionId ?? null)
          : undefined,
      ),
    );
  }
  async setSpotlight(input: SpotlightInput) {
    const { session, actor, settings } = this.context(input);
    const status = this.repository.workspaceMediaDeletionClaims.has(input.workspaceId)
      ? "deleting"
      : session.status;
    checkSpotlightAccess(actor, settings, status);
    const state = this.states.get(input.scopeId);
    const current = state?.spotlightQuestionId ?? null;
    const questionId = input.questionId?.toLowerCase() ?? null;
    const resourceId = spotlightChangeResource(current, questionId, input.expectedQuestionId);
    if (resourceId === null) return { spotlightQuestionId: current };
    if (!state) throw new ScopedQnaError("NOT_FOUND", "Q&A question not found in this room");
    if (questionId !== null) checkSpotlightTarget(state.questions.get(questionId));
    state.spotlightQuestionId = questionId;
    state.audit.push({
      credentialId: actor.id,
      action: "spotlight.set",
      resourceId,
      occurredAt: input.now,
    });
    return { spotlightQuestionId: questionId };
  }
  async getStageSpotlight(input: ScopeContext) {
    if (this.repository.workspaceMediaDeletionClaims.has(input.workspaceId)) return null;
    const session = this.sessions.getSessionForWorkspaceSync(input.workspaceId, input.scopeId);
    const scope = this.scopes.getSync(input.workspaceId, input.scopeId);
    const state = this.states.get(input.scopeId);
    if (
      !session ||
      session.status !== "active" ||
      session.liveExpiresAt <= input.now ||
      session.retentionExpiresAt <= input.now ||
      !scope ||
      scope.expiresAt <= input.now ||
      !state?.settings.enabled ||
      !state.spotlightQuestionId
    )
      return null;
    const question = state.questions.get(state.spotlightQuestionId);
    return question?.status === "published"
      ? { questionId: question.id, body: question.body }
      : null;
  }
  async mutate(input: Context & { command: ScopedQnaCommand }) {
    // No awaits: lifecycle, revocation, receipt, state and outbox commit in one memory turn.
    const command = ScopedQnaCommandSchema.parse(input.command);
    const { session, actor, scope, settings } = this.context(input);
    const existing = this.states.get(input.scopeId);
    const receiptKey = `${actor.id}:${command.idempotencyKey}`;
    const requestHash = commandHash(command);
    const accepted = retry(existing?.receipts.get(receiptKey), requestHash);
    if (accepted) return accepted;
    this.repository.assertWorkspaceLiveSessionCreationAllowed(input.workspaceId);
    if (session.status !== "active")
      throw new ScopedQnaError("ROOM_CLOSED", "This Presentation is finished; Q&A is read-only");
    const question =
      "questionId" in command ? existing?.questions.get(command.questionId) : undefined;
    checkCommand(
      actor,
      settings,
      scope.audienceSeq,
      command,
      question,
      Boolean(existing?.bans.has(actor.id)),
    );
    const rateKey = `${actor.id}:${command.type}`;
    const rate = nextRate(existing?.rates.get(rateKey), command.type, input.now);
    if (
      command.type === "question.create" &&
      ((existing?.questions.size ?? 0) >= QNA_SCOPE_QUESTION_LIMIT ||
        [...(existing?.questions.values() ?? [])].filter((q) => q.participantId === actor.id)
          .length >= 200)
    )
      throw new ScopedQnaError(
        "QNA_RATE_LIMITED",
        "The Q&A capacity for this room has been reached",
      );
    const resourceId =
      command.type === "settings.update"
        ? input.scopeId
        : command.type === "question.create"
          ? randomUUID()
          : command.questionId;
    const seq = this.scopes.appendQnaEventSync(input.workspaceId, input.scopeId, input.now);
    const state: MemoryState = existing ?? {
      workspaceId: input.workspaceId,
      expiresAt: scope.expiresAt,
      settings,
      spotlightQuestionId: null,
      questions: new Map(),
      votes: new Map(),
      bans: new Set(),
      receipts: new Map(),
      rates: new Map(),
      audit: [],
    };
    if (command.type === "settings.update") {
      state.settings = structuredClone(command.settings);
      if (!state.settings.enabled) state.spotlightQuestionId = null;
    }
    if (command.type === "question.create")
      state.questions.set(resourceId, {
        id: resourceId,
        participantId: actor.id,
        alias: actor.alias,
        body: command.body,
        status: qnaInitialStatus(settings.moderationMode),
        label: null,
        createdAt: input.now,
        updatedAt: input.now,
      });
    if (command.type === "question.moderate") {
      state.questions.set(resourceId, {
        ...question!,
        status: command.status,
        label: command.label,
        updatedAt: input.now,
      });
      if (command.status !== "published" && state.spotlightQuestionId === resourceId)
        state.spotlightQuestionId = null;
      if (command.banAuthor) state.bans.add(question!.participantId);
    }
    if (command.type === "vote.set") {
      const votes = state.votes.get(resourceId) ?? new Set();
      if (command.voted) votes.add(actor.id);
      else votes.delete(actor.id);
      state.votes.set(resourceId, votes);
    }
    if (command.type === "settings.update" || command.type === "question.moderate")
      state.audit.push({
        credentialId: actor.id,
        action: command.type,
        resourceId,
        occurredAt: input.now,
      });
    const receipt: ScopedQnaReceipt = {
      schemaVersion: 1,
      idempotencyKey: command.idempotencyKey,
      resourceId,
      audienceSeq: seq,
    };
    state.rates.set(rateKey, rate);
    state.receipts.set(receiptKey, { requestHash, receipt });
    this.states.set(input.scopeId, state);
    return { receipt: structuredClone(receipt), duplicate: false };
  }
  closePresentationSessionMetadata(workspaceId: string, sessionId: string) {
    const state = this.states.get(sessionId);
    if (state?.workspaceId === workspaceId) state.spotlightQuestionId = null;
  }
  deletePresentationSessionMetadata(workspaceId: string, sessionId: string) {
    if (this.states.get(sessionId)?.workspaceId === workspaceId) this.states.delete(sessionId);
  }
  exportAccount({ ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    return structuredClone({
      scopedQna: [...this.states.entries()]
        .filter(([, state]) => ownedWorkspaceIds.has(state.workspaceId))
        .map(([scopeId, state]) => ({
          scopeId,
          settings: state.settings,
          spotlightQuestionId: state.spotlightQuestionId,
          questions: [...state.questions.values()].map((q) => ({
            ...q,
            body: q.status === "removed" ? "" : q.body,
          })),
          audit: state.audit,
          votes: [...state.votes.entries()].map(([questionId, participantIds]) => ({
            questionId,
            participantIds: [...participantIds],
          })),
          bans: [...state.bans],
        })),
    });
  }
  deleteAccount({ ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    for (const [id, state] of this.states)
      if (ownedWorkspaceIds.has(state.workspaceId)) this.states.delete(id);
  }
  purgeExpired(now: Date) {
    for (const [id, state] of this.states) if (state.expiresAt <= now) this.states.delete(id);
    return [];
  }
}

function mapQuestion(row: QueryResultRow): Question {
  return {
    id: row.id,
    participantId: row.participant_id,
    alias: row.public_alias,
    body: row.body,
    status: row.status,
    label: row.label,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
type PostgresTranscriptRow = {
  audience_seq: string | null;
  public_question_count: number | null;
} & (
  | { id: null }
  | {
      id: string;
      body: string;
      status: TranscriptQuestion["status"];
      vote_count: number;
      created_at: Date;
    }
);

class PostgresScopedQnaRepository implements ScopedQnaRepository {
  constructor(private readonly repository: PostgresRepository) {}
  private async transaction<T>(
    input: Context,
    mutation: boolean,
    work: (
      client: PoolClient,
      actor: Actor,
      seq: number,
      settings: QnaSettings,
      status: string,
      spotlightQuestionId: string | null,
    ) => Promise<T>,
  ) {
    parseContext(input);
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [input.workspaceId]);
      // Match the parent workspace -> session lock order. Lock scope second, never game state.
      const workspace = await client.query(
        "SELECT segment, deletion_started_at FROM workspaces WHERE id = $1 FOR SHARE",
        [input.workspaceId],
      );
      const parent = await client.query(
        "SELECT status, live_expires_at FROM presentation_live_sessions WHERE workspace_id = $1 AND id = $2 FOR SHARE",
        [input.workspaceId, input.scopeId],
      );
      const scope = await client.query(
        `SELECT audience_seq FROM audience_scopes WHERE workspace_id = $1 AND id = $2 AND expires_at > $3 FOR ${mutation ? "UPDATE" : "SHARE"}`,
        [input.workspaceId, input.scopeId, input.now],
      );
      if (!workspace.rows[0] || !parent.rows[0] || !scope.rows[0])
        throw new ScopedQnaError("NOT_FOUND", "Audience scope not found");
      if (new Date(parent.rows[0].live_expires_at) <= input.now)
        throw new ScopedQnaError("UNAUTHORIZED", "Presentation access has expired");
      const participant = await client.query(
        "SELECT id, nickname FROM presentation_live_participants WHERE workspace_id = $1 AND session_id = $2 AND token_hash = $3 FOR SHARE",
        [input.workspaceId, input.scopeId, input.tokenHash],
      );
      let actor: Actor;
      if (participant.rows[0])
        actor = {
          id: participant.rows[0].id,
          role: "participant",
          alias: participant.rows[0].nickname,
        };
      else {
        const credential = await client.query(
          "SELECT id, role FROM presentation_session_credentials WHERE workspace_id = $1 AND session_id = $2 AND token_hash = $3 AND role IN ('host', 'companion') AND revoked_at IS NULL AND expires_at > $4 FOR SHARE",
          [input.workspaceId, input.scopeId, input.tokenHash, input.now],
        );
        if (!credential.rows[0])
          throw new ScopedQnaError("UNAUTHORIZED", "Room credential is invalid or revoked");
        actor = { id: credential.rows[0].id, role: credential.rows[0].role, alias: "Facilitator" };
      }
      const stored = await client.query(
        "SELECT * FROM scoped_qna_settings WHERE workspace_id = $1 AND scope_id = $2",
        [input.workspaceId, input.scopeId],
      );
      const row = stored.rows[0];
      const settings: QnaSettings = row
        ? {
            enabled: row.enabled,
            displayMode: row.display_mode,
            moderationMode: row.moderation_mode,
            participantReplies: false,
          }
        : defaultSettings(workspace.rows[0].segment);
      // Receipts are checked by work before the deletion/lifecycle writer fence.
      const result = await work(
        client,
        actor,
        Number(scope.rows[0].audience_seq),
        settings,
        workspace.rows[0].deletion_started_at ? "deleting" : parent.rows[0].status,
        row?.spotlight_question_id ?? null,
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async withInsightsReader<T>(
    workspaceId: string,
    read: (client: PoolClient) => Promise<T>,
  ) {
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [workspaceId]);
      const result = await read(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async insightsRead(
    input: ScopedQnaInsightsContext,
    counts: boolean,
  ): Promise<ScopedQnaInsightsCounts | null> {
    return this.withInsightsReader(input.workspaceId, async (client) => {
      const result = await client.query(
        `SELECT GREATEST($3::timestamptz,clock_timestamp()) AS as_of, scope.audience_seq, scope.expires_at AS scope_expires_at, COALESCE(settings.enabled,true) AS enabled,
      ${
        counts
          ? `(SELECT count(*)::integer FROM scoped_qna_questions q WHERE q.workspace_id=session.workspace_id AND q.scope_id=session.id AND q.status IN ('published','answered')) AS questions,
      (SELECT count(*)::integer FROM scoped_qna_questions q WHERE q.workspace_id=session.workspace_id AND q.scope_id=session.id AND q.status='answered') AS answered,
      (SELECT count(*)::integer FROM scoped_qna_votes vote JOIN scoped_qna_questions q ON q.workspace_id=vote.workspace_id AND q.scope_id=vote.scope_id AND q.id=vote.question_id WHERE vote.workspace_id=session.workspace_id AND vote.scope_id=session.id AND q.status IN ('published','answered')) AS votes`
          : "0 AS questions,0 AS answered,0 AS votes"
      }
      FROM presentation_live_sessions session JOIN workspaces workspace ON workspace.id=session.workspace_id LEFT JOIN audience_scopes scope ON scope.workspace_id=session.workspace_id AND scope.id=session.id LEFT JOIN scoped_qna_settings settings ON settings.workspace_id=session.workspace_id AND settings.scope_id=session.id
      WHERE session.workspace_id=$1 AND session.id=$2 AND session.retention_expires_at>GREATEST($3::timestamptz,clock_timestamp()) AND workspace.deletion_started_at IS NULL`,
        [input.workspaceId, input.scopeId, input.now ?? new Date()],
      );
      const row = result.rows[0];
      if (!row) return null;
      const asOf = new Date(row.as_of),
        available =
          row.audience_seq != null && new Date(row.scope_expires_at) > asOf && row.enabled;
      return {
        status:
          row.audience_seq == null || !row.enabled
            ? "not_enabled"
            : available
              ? "available"
              : "unavailable",
        audienceSeq: row.audience_seq == null ? null : Number(row.audience_seq),
        asOf,
        publicQuestionCount: available ? Number(row.questions) : 0,
        answeredQuestionCount: available ? Number(row.answered) : 0,
        unansweredQuestionCount: available ? Number(row.questions) - Number(row.answered) : 0,
        upvoteCount: available ? Number(row.votes) : 0,
      };
    });
  }
  async getInsightsCounts(input: ScopedQnaInsightsContext) {
    return this.insightsRead(input, true);
  }
  async getInsightsSequence(input: ScopedQnaInsightsContext) {
    const value = await this.insightsRead(input, false);
    return value && value.status !== "unavailable" ? value.audienceSeq : null;
  }
  async getTranscript(input: ScopedQnaInsightsContext & Pagination) {
    const after = validatePage(input, QNA_SCOPE_QUESTION_LIMIT);
    return this.withInsightsReader(input.workspaceId, async (client) => {
      // The threshold, audience sequence and page use the same statement snapshot.
      const { rows } = await client.query<PostgresTranscriptRow>(
        `WITH transcript AS MATERIALIZED (
          SELECT scope.audience_seq,
            CASE WHEN scope.id IS NOT NULL AND COALESCE(settings.enabled, true) THEN (
              SELECT count(*)::integer FROM scoped_qna_questions q
              WHERE q.workspace_id = $1 AND q.scope_id = $2 AND q.status IN ('published', 'answered')
            ) END AS public_question_count
          FROM presentation_live_sessions session
          JOIN workspaces workspace ON workspace.id = session.workspace_id
          LEFT JOIN audience_scopes scope ON scope.workspace_id = session.workspace_id AND scope.id = session.id
          LEFT JOIN scoped_qna_settings settings ON settings.workspace_id = scope.workspace_id AND settings.scope_id = scope.id
          WHERE session.workspace_id = $1 AND session.id = $2 AND session.status = 'finished'
            AND session.retention_expires_at > GREATEST($3::timestamptz, statement_timestamp())
            AND (scope.id IS NULL OR scope.expires_at > GREATEST($3::timestamptz, statement_timestamp()))
            AND workspace.deletion_started_at IS NULL
        )
        SELECT transcript.audience_seq, transcript.public_question_count,
          question.id, question.body, question.status, question.created_at, question.vote_count
        FROM transcript LEFT JOIN LATERAL (
          SELECT q.id, q.body, q.status, q.created_at,
            (SELECT count(*)::integer FROM scoped_qna_votes vote
             WHERE vote.workspace_id = q.workspace_id AND vote.scope_id = q.scope_id AND vote.question_id = q.id) AS vote_count
          FROM scoped_qna_questions q
          WHERE q.workspace_id = $1 AND q.scope_id = $2 AND q.status IN ('published', 'answered')
            AND transcript.public_question_count >= $7::integer
            AND ($4::timestamptz IS NULL OR (q.created_at, q.id) < ($4::timestamptz, $5::uuid))
          ORDER BY q.created_at DESC, q.id DESC LIMIT $6
        ) question ON true
        ORDER BY question.created_at DESC, question.id DESC`,
        [
          input.workspaceId,
          input.scopeId,
          input.now ?? new Date(),
          after ? cursorTimestamp(after.date) : null,
          after?.id ?? null,
          input.limit + 1,
          MIN_QNA_TRANSCRIPT_QUESTIONS,
        ],
      );
      const head = rows[0];
      if (!head) return null;
      return transcriptView(
        head.audience_seq === null ? null : Number(head.audience_seq),
        head.public_question_count,
        input.limit,
        rows.flatMap((row) =>
          row.id === null
            ? []
            : [
                {
                  id: row.id,
                  body: row.body,
                  status: row.status,
                  createdAt: row.created_at,
                  voteCount: row.vote_count,
                },
              ],
        ),
      );
    });
  }
  async page(input: Context & PageOptions) {
    const after = validatePage(input);
    return this.transaction(input, false, async (client, actor, seq, settings, status, shown) => {
      const rows = await client.query(
        `SELECT question.*,
        (SELECT count(*)::integer FROM scoped_qna_votes vote WHERE vote.workspace_id = question.workspace_id AND vote.scope_id = question.scope_id AND vote.question_id = question.id) AS vote_count,
        EXISTS(SELECT 1 FROM scoped_qna_votes vote WHERE vote.workspace_id = question.workspace_id AND vote.scope_id = question.scope_id AND vote.question_id = question.id AND vote.participant_id = $3) AS voted_by_me
        FROM scoped_qna_questions question WHERE workspace_id = $1 AND scope_id = $2
        AND ($4::boolean OR status IN ('published', 'answered') OR participant_id = $3)
        AND ($5::timestamptz IS NULL OR (created_at, id) < ($5::timestamptz, $6::uuid))
        ORDER BY created_at DESC, id DESC LIMIT $7`,
        [
          input.workspaceId,
          input.scopeId,
          actor.role === "participant" ? actor.id : null,
          actor.role === "host",
          after ? cursorTimestamp(after.date) : null,
          after?.id ?? null,
          input.limit + 1,
        ],
      );
      return pageView(
        actor,
        settings,
        rows.rows.map((q) => ({
          ...mapQuestion(q),
          voteCount: q.vote_count,
          votedByMe: q.voted_by_me,
        })),
        seq,
        input.limit,
        status === "active" ? "open" : "closed",
        input.includeSpotlight ? shown : undefined,
      );
    });
  }
  async setSpotlight(input: SpotlightInput) {
    return this.transaction(input, true, async (client, actor, _seq, settings, status, current) => {
      checkSpotlightAccess(actor, settings, status);
      const questionId = input.questionId?.toLowerCase() ?? null;
      const resourceId = spotlightChangeResource(current, questionId, input.expectedQuestionId);
      if (resourceId === null) return { spotlightQuestionId: current };
      if (questionId !== null) {
        const target = await client.query<{ status: Question["status"] }>(
          `SELECT status FROM scoped_qna_questions
           WHERE workspace_id = $1 AND scope_id = $2 AND id = $3 FOR NO KEY UPDATE`,
          [input.workspaceId, input.scopeId, questionId],
        );
        checkSpotlightTarget(target.rows[0]);
      }
      await client.query(
        `INSERT INTO scoped_qna_settings (workspace_id, scope_id, enabled, display_mode, moderation_mode, spotlight_question_id)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (scope_id) DO UPDATE SET spotlight_question_id = EXCLUDED.spotlight_question_id`,
        [
          input.workspaceId,
          input.scopeId,
          settings.enabled,
          settings.displayMode,
          settings.moderationMode,
          questionId,
        ],
      );
      await this.appendAudit(client, input, actor, "spotlight.set", resourceId);
      return { spotlightQuestionId: questionId };
    });
  }
  async getStageSpotlight(input: ScopeContext) {
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [input.workspaceId]);
      const { rows } = await client.query<{ id: string; body: string }>(
        `SELECT question.id, question.body
           FROM scoped_qna_settings settings
           JOIN scoped_qna_questions question
             ON question.workspace_id = settings.workspace_id AND question.scope_id = settings.scope_id
             AND question.id = settings.spotlight_question_id
           JOIN audience_scopes scope
             ON scope.workspace_id = settings.workspace_id AND scope.id = settings.scope_id
           JOIN presentation_live_sessions session
             ON session.workspace_id = scope.workspace_id AND session.id = scope.id
           JOIN workspaces workspace ON workspace.id = session.workspace_id
          WHERE settings.workspace_id = $1 AND settings.scope_id = $2
            AND settings.enabled AND question.status = 'published' AND session.status = 'active'
            AND workspace.deletion_started_at IS NULL
            AND LEAST(session.live_expires_at, session.retention_expires_at, scope.expires_at) > $3`,
        [input.workspaceId, input.scopeId, input.now],
      );
      await client.query("COMMIT");
      return rows[0] ? { questionId: rows[0].id, body: rows[0].body } : null;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async appendAudit(
    client: PoolClient,
    input: Context,
    actor: Actor,
    action: "settings.update" | "question.moderate" | "spotlight.set",
    resourceId: string,
  ) {
    await client.query(
      "INSERT INTO scoped_qna_audit (id, workspace_id, scope_id, credential_id, action, resource_id, occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [randomUUID(), input.workspaceId, input.scopeId, actor.id, action, resourceId, input.now],
    );
  }
  async mutate(input: Context & { command: ScopedQnaCommand }) {
    const command = ScopedQnaCommandSchema.parse(input.command);
    return this.transaction(input, true, async (client, actor, seq, settings, status) => {
      const requestHash = commandHash(command);
      const stored = await client.query(
        "SELECT request_hash, receipt FROM scoped_qna_receipts WHERE workspace_id = $1 AND scope_id = $2 AND actor_id = $3 AND idempotency_key = $4",
        [input.workspaceId, input.scopeId, actor.id, command.idempotencyKey],
      );
      const accepted = retry(
        stored.rows[0]
          ? {
              requestHash: stored.rows[0].request_hash,
              receipt: ScopedQnaReceiptSchema.parse(stored.rows[0].receipt),
            }
          : undefined,
        requestHash,
      );
      if (accepted) return accepted;
      if (status !== "active")
        throw new ScopedQnaError("ROOM_CLOSED", "This Presentation is closed; Q&A is read-only");
      const target =
        "questionId" in command
          ? (
              await client.query(
                "SELECT * FROM scoped_qna_questions WHERE workspace_id = $1 AND scope_id = $2 AND id = $3",
                [input.workspaceId, input.scopeId, command.questionId],
              )
            ).rows[0]
          : undefined;
      const banned = await client.query(
        "SELECT 1 FROM scoped_qna_bans WHERE workspace_id = $1 AND scope_id = $2 AND participant_id = $3",
        [input.workspaceId, input.scopeId, actor.id],
      );
      checkCommand(
        actor,
        settings,
        seq,
        command,
        target ? mapQuestion(target) : undefined,
        Boolean(banned.rows[0]),
      );
      const rateRow = (
        await client.query(
          "SELECT * FROM scoped_qna_rate_limits WHERE workspace_id = $1 AND scope_id = $2 AND actor_id = $3 AND action = $4",
          [input.workspaceId, input.scopeId, actor.id, command.type],
        )
      ).rows[0];
      const rate = nextRate(
        rateRow
          ? { startedAt: new Date(rateRow.window_started_at), count: rateRow.action_count }
          : undefined,
        command.type,
        input.now,
      );
      const resourceId =
        command.type === "settings.update"
          ? input.scopeId
          : command.type === "question.create"
            ? randomUUID()
            : command.questionId;
      if (command.type === "settings.update")
        await client.query(
          `INSERT INTO scoped_qna_settings (workspace_id, scope_id, enabled, display_mode, moderation_mode) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (scope_id) DO UPDATE SET enabled = EXCLUDED.enabled, display_mode = EXCLUDED.display_mode, moderation_mode = EXCLUDED.moderation_mode`,
          [
            input.workspaceId,
            input.scopeId,
            command.settings.enabled,
            command.settings.displayMode,
            command.settings.moderationMode,
          ],
        );
      if (command.type === "question.create") {
        const counts = (
          await client.query(
            "SELECT count(*)::integer AS total, count(*) FILTER (WHERE participant_id = $3)::integer AS own FROM scoped_qna_questions WHERE workspace_id = $1 AND scope_id = $2",
            [input.workspaceId, input.scopeId, actor.id],
          )
        ).rows[0]!;
        if (counts.total >= QNA_SCOPE_QUESTION_LIMIT || counts.own >= 200)
          throw new ScopedQnaError(
            "QNA_RATE_LIMITED",
            "The Q&A capacity for this room has been reached",
          );
        await client.query(
          "INSERT INTO scoped_qna_questions (id, workspace_id, scope_id, participant_id, body, public_alias, status, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)",
          [
            resourceId,
            input.workspaceId,
            input.scopeId,
            actor.id,
            command.body,
            actor.alias,
            qnaInitialStatus(settings.moderationMode),
            input.now,
          ],
        );
      }
      if (command.type === "question.moderate") {
        await client.query(
          "UPDATE scoped_qna_questions SET status = $4, label = $5, updated_at = $6 WHERE workspace_id = $1 AND scope_id = $2 AND id = $3",
          [input.workspaceId, input.scopeId, resourceId, command.status, command.label, input.now],
        );
        if (command.banAuthor)
          await client.query(
            "INSERT INTO scoped_qna_bans (workspace_id, scope_id, participant_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            [input.workspaceId, input.scopeId, target!.participant_id],
          );
      }
      if (command.type === "vote.set") {
        if (command.voted)
          await client.query(
            "INSERT INTO scoped_qna_votes (workspace_id, scope_id, question_id, participant_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            [input.workspaceId, input.scopeId, resourceId, actor.id],
          );
        else
          await client.query(
            "DELETE FROM scoped_qna_votes WHERE workspace_id = $1 AND scope_id = $2 AND question_id = $3 AND participant_id = $4",
            [input.workspaceId, input.scopeId, resourceId, actor.id],
          );
      }
      if (command.type === "settings.update" || command.type === "question.moderate")
        await this.appendAudit(client, input, actor, command.type, resourceId);
      await client.query(
        "INSERT INTO scoped_qna_rate_limits (workspace_id, scope_id, actor_id, action, window_started_at, action_count) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (scope_id, actor_id, action) DO UPDATE SET window_started_at = EXCLUDED.window_started_at, action_count = EXCLUDED.action_count",
        [input.workspaceId, input.scopeId, actor.id, command.type, rate.startedAt, rate.count],
      );
      const event = ScopedAudienceEventSchema.parse({
        schemaVersion: 1,
        eventId: randomUUID(),
        scopeId: input.scopeId,
        audienceSeq: seq + 1,
        serverTime: input.now.toISOString(),
        type: "audience.qna.updated",
        payload: { kind: "presentation" },
      });
      await client.query(
        "UPDATE audience_scopes SET audience_seq = $3 WHERE workspace_id = $1 AND id = $2",
        [input.workspaceId, input.scopeId, event.audienceSeq],
      );
      await client.query(
        "INSERT INTO scoped_audience_outbox (event_id, workspace_id, scope_id, audience_seq, schema_version, event_type, payload, created_at) VALUES ($1,$2,$3,$4,1,$5,$6,$7)",
        [
          event.eventId,
          input.workspaceId,
          input.scopeId,
          event.audienceSeq,
          event.type,
          event.payload,
          input.now,
        ],
      );
      const receipt: ScopedQnaReceipt = {
        schemaVersion: 1,
        idempotencyKey: command.idempotencyKey,
        resourceId,
        audienceSeq: event.audienceSeq,
      };
      await client.query(
        "INSERT INTO scoped_qna_receipts (workspace_id, scope_id, actor_id, idempotency_key, request_hash, receipt) VALUES ($1,$2,$3,$4,$5,$6)",
        [input.workspaceId, input.scopeId, actor.id, command.idempotencyKey, requestHash, receipt],
      );
      return { receipt, duplicate: false };
    });
  }
}
export function createScopedQnaRepository(repository: Repository): ScopedQnaRepository {
  if (repository instanceof PostgresRepository) return new PostgresScopedQnaRepository(repository);
  if (repository instanceof MemoryRepository)
    return repository.getOrCreateLifecycleExtension(
      "scoped-qna",
      () => new MemoryScopedQnaRepository(repository),
    );
  throw new Error("Scoped Q&A requires a lifecycle-aware repository");
}
