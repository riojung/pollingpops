import { randomUUID } from "node:crypto";
import {
  qnaDefaults,
  qnaDisplayName,
  qnaInitialStatus,
  qnaIsPublic as publicQuestionStatus,
  qnaQuestionVisible,
  type QnaPage,
  type QnaQuestion,
  type QnaReply,
  type QnaSettings,
  type QnaSpotlightCommand,
  type QnaSpotlightResponse,
  type SessionStaffRole,
} from "@openround/contracts";
import type {
  QnaQuestionRecord,
  QnaReplyRecord,
  QnaSettingsRecord,
  Repository,
  StoredSession,
} from "@openround/db";
import { cleanPlainText, hashToken } from "./security.js";
import {
  AudienceAccessError,
  RoundAudienceAccess,
  roundAudienceCanModerate,
  type RoundAudienceActor as QnaActor,
  type RoundStaffActor as StaffActor,
} from "./audience-access.js";
import type { SessionService } from "./session-service.js";
import type { InteractionService } from "./interaction-service.js";

type QnaQuestionStatus = QnaQuestionRecord["status"];
type QnaReplyStatus = QnaReplyRecord["status"];

export class QnaError extends Error {
  constructor(
    public readonly code:
      | "QNA_DISABLED"
      | "MODERATION_REQUIRED"
      | "QNA_RATE_LIMITED"
      | "UNAUTHORIZED"
      | "NOT_FOUND"
      | "CONFLICT",
    message: string,
  ) {
    super(message);
  }
}

function cursorFor(question: QnaQuestionRecord) {
  return Buffer.from(JSON.stringify([question.createdAt.toISOString(), question.id])).toString(
    "base64url",
  );
}

function decodeCursor(cursor: string) {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      typeof parsed[0] !== "string" ||
      typeof parsed[1] !== "string"
    ) {
      throw new Error("invalid cursor");
    }
    const createdAt = new Date(parsed[0]);
    if (Number.isNaN(createdAt.getTime())) throw new Error("invalid cursor date");
    return { createdAt, id: parsed[1] };
  } catch {
    throw new QnaError("CONFLICT", "The Q&A pagination cursor is invalid");
  }
}

export class QnaService {
  private readonly rateLimits = new Map<string, { startedAt: number; count: number }>();

  constructor(
    private readonly repository: Repository,
    private readonly sessions: SessionService,
    private readonly interactions: InteractionService,
  ) {}

  private async publishRealtime(
    session: StoredSession,
    type: `qna.${string}`,
    payload: Record<string, unknown>,
  ) {
    await this.interactions.publishCompatibilityEvent(
      session,
      type,
      payload,
      `qna-compatibility:${randomUUID()}`,
    );
    await this.sessions.publishAuxiliary({ sessionId: session.id, type, payload });
  }

  private consumeRateLimit(key: string, maximum: number) {
    const now = Date.now();
    const bucket = this.rateLimits.get(key);
    if (!bucket || now - bucket.startedAt >= 60_000) {
      this.rateLimits.set(key, { startedAt: now, count: 1 });
      return;
    }
    bucket.count += 1;
    if (bucket.count > maximum) {
      throw new QnaError("QNA_RATE_LIMITED", "Too many Q&A actions; wait before trying again");
    }
  }

  private async authenticate(sessionId: string, token: string): Promise<QnaActor> {
    try {
      return await new RoundAudienceAccess(this.repository).authenticate(sessionId, token);
    } catch (error) {
      if (error instanceof AudienceAccessError) throw new QnaError(error.code, error.message);
      throw error;
    }
  }

  private canModerate(actor: QnaActor): actor is StaffActor {
    return roundAudienceCanModerate(actor);
  }

  private async ensureOpen(session: StoredSession) {
    const [current, interactionSettings] = await Promise.all([
      this.repository.getSessionById(session.id),
      this.repository.getInteractionSettings(session.workspaceId, session.id),
    ]);
    if (!current || current.workspaceId !== session.workspaceId) {
      throw new QnaError("NOT_FOUND", "Live round not found");
    }
    if (current.state.phase === "finished" || interactionSettings?.closedAt) {
      throw new QnaError("QNA_DISABLED", "Q&A is closed because this live round has finished");
    }
  }

  private async settingsFor(session: StoredSession): Promise<QnaSettingsRecord> {
    const existing = await this.repository.getQnaSettings(session.workspaceId, session.id);
    if (existing) return existing;
    const segment = await this.repository.getWorkspaceSegment(session.workspaceId);
    const defaults: QnaSettingsRecord = {
      workspaceId: session.workspaceId,
      sessionId: session.id,
      ...qnaDefaults(segment),
      updatedAt: new Date(),
    };
    // Reading retained Q&A in an uninitialized closed room must not create durable settings.
    if (session.state.phase === "finished") return defaults;
    return this.repository.saveQnaSettings(defaults);
  }

  private async repliesFor(
    question: QnaQuestionRecord,
    actor: QnaActor,
    settings: QnaSettingsRecord,
  ): Promise<QnaReply[]> {
    const replies = await this.repository.listQnaReplies(question.workspaceId, question.id);
    return replies
      .filter((reply) => {
        if (this.canModerate(actor)) return true;
        if (reply.status === "published") return true;
        return actor.kind === "participant" && reply.participantId === actor.participant.id;
      })
      .map((reply) => this.replyView(reply, actor, settings));
  }

  private replyView(reply: QnaReplyRecord, actor: QnaActor, settings: QnaSettingsRecord): QnaReply {
    const mine =
      actor.kind === "participant"
        ? reply.participantId === actor.participant.id
        : (actor.rootHost && reply.actorId === actor.session.hostId) ||
          Boolean(actor.credential && reply.staffCredentialId === actor.credential.id);
    const staffReply = Boolean(reply.actorId || reply.staffCredentialId);
    const displayName = staffReply
      ? reply.publicAlias
      : mine
        ? "You"
        : settings.displayMode === "anonymous_public"
          ? "Anonymous"
          : reply.publicAlias;
    return {
      id: reply.id,
      questionId: reply.questionId,
      body: reply.body,
      status: reply.status,
      author: { displayName, kind: staffReply ? "staff" : "participant", mine },
      createdAt: reply.createdAt.toISOString(),
    };
  }

  private async questionView(
    question: QnaQuestionRecord,
    actor: QnaActor,
    settings: QnaSettingsRecord,
  ): Promise<QnaQuestion> {
    const mine = actor.kind === "participant" && question.participantId === actor.participant.id;
    return {
      id: question.id,
      body: question.body,
      status: question.status,
      label: question.label,
      author: {
        displayName: qnaDisplayName({
          alias: question.publicAlias,
          moderator: this.canModerate(actor),
          mine,
          displayMode: settings.displayMode,
        }),
        mine,
      },
      voteCount: question.voteCount,
      votedByMe: question.votedByViewer,
      replies: await this.repliesFor(question, actor, settings),
      createdAt: question.createdAt.toISOString(),
      ...(this.canModerate(actor) ? { moderationParticipantId: question.participantId } : {}),
    };
  }

  async list(
    sessionId: string,
    token: string,
    options: { cursor?: string; limit: number },
  ): Promise<QnaPage> {
    const actor = await this.authenticate(sessionId, token);
    const settings = await this.settingsFor(actor.session);
    if (!settings.enabled) throw new QnaError("QNA_DISABLED", "Q&A is disabled for this round");
    const questions = await this.repository.listQnaQuestions(
      actor.session.workspaceId,
      sessionId,
      actor.kind === "participant" ? actor.participant.id : undefined,
    );
    const visible = questions.filter((question) => {
      return qnaQuestionVisible(
        question.status,
        this.canModerate(actor),
        actor.kind === "participant" && question.participantId === actor.participant.id,
      );
    });
    const cursor = options.cursor ? decodeCursor(options.cursor) : null;
    const afterCursor = cursor
      ? visible.filter(
          (question) =>
            question.createdAt < cursor.createdAt ||
            (question.createdAt.getTime() === cursor.createdAt.getTime() &&
              question.id.localeCompare(cursor.id) < 0),
        )
      : visible;
    const page = afterCursor.slice(0, options.limit);
    const canSpotlight = this.canModerate(actor) && actor.session.state.phase !== "finished";
    const spotlight = canSpotlight
      ? await this.repository.getRoundQnaSpotlight(actor.session.workspaceId, sessionId)
      : null;
    return {
      questions: await Promise.all(
        page.map((question) => this.questionView(question, actor, settings)),
      ),
      nextCursor:
        afterCursor.length > options.limit && page.length > 0 ? cursorFor(page.at(-1)!) : null,
      settings: {
        enabled: settings.enabled,
        displayMode: settings.displayMode,
        moderationMode: settings.moderationMode,
        participantReplies: settings.participantReplies,
      },
      ...(canSpotlight ? { spotlightQuestionId: spotlight?.questionId ?? null } : {}),
    };
  }

  private async spotlightResponse(
    session: StoredSession,
    token: string,
    allowedRoles: SessionStaffRole[],
  ): Promise<QnaSpotlightResponse> {
    if (session.state.phase === "finished") return { spotlight: null };
    const spotlight = await this.repository.getRoundQnaSpotlight(session.workspaceId, session.id);
    // Credential revocation can occur while the spotlight text is being loaded.
    const current = await this.sessions.authorizeRoundStaff(session.id, token, allowedRoles);
    return { spotlight: current.session.state.phase === "finished" ? null : spotlight };
  }

  async readSpotlight(sessionId: string, token: string): Promise<QnaSpotlightResponse> {
    const allowedRoles: SessionStaffRole[] = ["cohost", "presenter"];
    const { session } = await this.sessions.authorizeRoundStaff(sessionId, token, allowedRoles);
    return this.spotlightResponse(session, token, allowedRoles);
  }

  async updateSpotlight(
    sessionId: string,
    token: string,
    command: QnaSpotlightCommand,
    requestId: string,
  ): Promise<QnaSpotlightResponse> {
    const allowedRoles: SessionStaffRole[] = ["cohost"];
    const actor = await this.sessions.authorizeRoundStaff(sessionId, token, allowedRoles);
    await this.ensureOpen(actor.session);
    this.consumeRateLimit(
      `spotlight:${sessionId}:${actor.credential?.id ?? actor.session.hostId}`,
      30,
    );
    const { workspaceId } = actor.session;
    const { action, questionId } = command;
    const changed = await this.repository.setRoundQnaSpotlight(
      workspaceId,
      sessionId,
      action,
      questionId,
    );
    if (!changed && action === "show") {
      throw new QnaError(
        "CONFLICT",
        "Only published questions in active Q&A can be shown on the projector",
      );
    }
    if (changed) {
      await this.repository.recordAudit({
        workspaceId,
        actorId: actor.rootHost ? actor.session.hostId : null,
        action: `qna.spotlight.${action}`,
        targetType: "qna_question",
        targetId: questionId,
        requestId,
        metadata: actor.credential ? { staffCredentialId: actor.credential.id } : {},
      });
      // The event invalidates cached reads. Text is returned only by the authorized endpoint.
      await this.publishRealtime(actor.session, "qna.spotlight.updated", {});
    }
    return this.spotlightResponse(actor.session, token, allowedRoles);
  }

  async createQuestion(sessionId: string, token: string, body: string) {
    const actor = await this.authenticate(sessionId, token);
    if (actor.kind !== "participant") {
      throw new QnaError("UNAUTHORIZED", "Only participants can submit audience questions");
    }
    await this.ensureOpen(actor.session);
    const settings = await this.settingsFor(actor.session);
    if (!settings.enabled) throw new QnaError("QNA_DISABLED", "Q&A is disabled for this round");
    if (
      await this.repository.isQnaBanned(actor.session.workspaceId, sessionId, actor.participant.id)
    ) {
      throw new QnaError("UNAUTHORIZED", "Q&A access has been revoked");
    }
    this.consumeRateLimit(`question:${hashToken(token)}`, 5);
    const clean = cleanPlainText(body.normalize("NFKC"), 1_000);
    if (!clean) throw new QnaError("CONFLICT", "Enter a question before submitting");
    const now = new Date();
    const created = await this.repository.createQnaQuestion({
      id: randomUUID(),
      workspaceId: actor.session.workspaceId,
      sessionId,
      participantId: actor.participant.id,
      body: clean,
      publicAlias: actor.participant.nickname,
      status: qnaInitialStatus(settings.moderationMode),
      label: null,
      voteCount: 0,
      votedByViewer: false,
      createdAt: now,
      updatedAt: now,
    });
    await this.publishRealtime(actor.session, "qna.question.created", {
      questionId: created.id,
    });
    return this.questionView(created, actor, settings);
  }

  async createReply(sessionId: string, questionId: string, token: string, body: string) {
    const actor = await this.authenticate(sessionId, token);
    await this.ensureOpen(actor.session);
    const settings = await this.settingsFor(actor.session);
    if (!settings.enabled) throw new QnaError("QNA_DISABLED", "Q&A is disabled for this round");
    const question = await this.repository.getQnaQuestion(actor.session.workspaceId, questionId);
    if (!question || question.sessionId !== sessionId) {
      throw new QnaError("NOT_FOUND", "Q&A question not found");
    }
    const moderator = this.canModerate(actor);
    if (actor.kind === "staff" && !moderator) {
      throw new QnaError("UNAUTHORIZED", "Presenter credentials are read-only");
    }
    if (actor.kind === "participant") {
      if (!settings.participantReplies) {
        throw new QnaError("QNA_DISABLED", "Participant replies are disabled");
      }
      if (!publicQuestionStatus(question.status)) {
        throw new QnaError("MODERATION_REQUIRED", "This question is awaiting moderation");
      }
      if (
        await this.repository.isQnaBanned(
          actor.session.workspaceId,
          sessionId,
          actor.participant.id,
        )
      ) {
        throw new QnaError("UNAUTHORIZED", "Q&A access has been revoked");
      }
    }
    this.consumeRateLimit(
      `reply:${actor.kind === "participant" ? actor.participant.id : hashToken(token)}`,
      10,
    );
    const clean = cleanPlainText(body.normalize("NFKC"), 1_000);
    if (!clean) throw new QnaError("CONFLICT", "Enter a reply before submitting");
    const now = new Date();
    const reply = await this.repository.createQnaReply({
      id: randomUUID(),
      workspaceId: actor.session.workspaceId,
      sessionId,
      questionId,
      participantId: actor.kind === "participant" ? actor.participant.id : null,
      actorId: actor.kind === "staff" && actor.rootHost ? actor.session.hostId : null,
      staffCredentialId:
        actor.kind === "staff" && !actor.rootHost ? (actor.credential?.id ?? null) : null,
      body: clean,
      publicAlias:
        actor.kind === "participant"
          ? actor.participant.nickname
          : actor.credential?.label || "Facilitator",
      status:
        actor.kind === "participant" && settings.moderationMode === "pre" ? "pending" : "published",
      createdAt: now,
      updatedAt: now,
    });
    if (actor.kind === "staff") {
      await this.repository.updateQnaQuestion(actor.session.workspaceId, questionId, {
        status: "answered",
        label: question.label,
      });
      await this.repository.recordAudit({
        workspaceId: actor.session.workspaceId,
        actorId: actor.rootHost ? actor.session.hostId : null,
        action: "qna.reply.create",
        targetType: "qna_reply",
        targetId: reply.id,
        requestId: randomUUID(),
        metadata: actor.credential ? { staffCredentialId: actor.credential.id } : {},
      });
    }
    await this.publishRealtime(actor.session, "qna.reply.created", {
      questionId,
      replyId: reply.id,
    });
    return this.replyView(reply, actor, settings);
  }

  async setVote(sessionId: string, questionId: string, token: string, voted: boolean) {
    const actor = await this.authenticate(sessionId, token);
    if (actor.kind !== "participant") {
      throw new QnaError("UNAUTHORIZED", "Only participants can vote on questions");
    }
    await this.ensureOpen(actor.session);
    const settings = await this.settingsFor(actor.session);
    if (!settings.enabled) throw new QnaError("QNA_DISABLED", "Q&A is disabled for this round");
    const question = await this.repository.getQnaQuestion(actor.session.workspaceId, questionId);
    if (!question || question.sessionId !== sessionId) {
      throw new QnaError("NOT_FOUND", "Q&A question not found");
    }
    if (!publicQuestionStatus(question.status)) {
      throw new QnaError("MODERATION_REQUIRED", "This question is awaiting moderation");
    }
    if (
      await this.repository.isQnaBanned(actor.session.workspaceId, sessionId, actor.participant.id)
    ) {
      throw new QnaError("UNAUTHORIZED", "Q&A access has been revoked");
    }
    this.consumeRateLimit(`vote:${actor.participant.id}`, 30);
    const voteCount = await this.repository.setQnaVote(
      actor.session.workspaceId,
      sessionId,
      questionId,
      actor.participant.id,
      voted,
    );
    await this.publishRealtime(actor.session, "qna.vote.updated", { questionId, voteCount });
    return { questionId, voteCount, voted };
  }

  async updateSettings(
    sessionId: string,
    token: string,
    update: Partial<QnaSettings>,
    requestId: string,
  ) {
    const actor = await this.authenticate(sessionId, token);
    if (!this.canModerate(actor)) {
      throw new QnaError("UNAUTHORIZED", "Only a host or cohost can change Q&A settings");
    }
    await this.ensureOpen(actor.session);
    const current = await this.settingsFor(actor.session);
    const saved = await this.repository.saveQnaSettings({
      ...current,
      ...update,
      updatedAt: new Date(),
    });
    await this.repository.recordAudit({
      workspaceId: actor.session.workspaceId,
      actorId: actor.rootHost ? actor.session.hostId : null,
      action: "qna.settings.update",
      targetType: "game_session",
      targetId: sessionId,
      requestId,
      metadata: actor.credential ? { staffCredentialId: actor.credential.id, update } : { update },
    });
    await this.publishRealtime(actor.session, "qna.settings.updated", {});
    return saved;
  }

  async moderateQuestion(
    sessionId: string,
    questionId: string,
    token: string,
    update: { status: QnaQuestionStatus; label?: string | null; banParticipant: boolean },
    requestId: string,
  ) {
    const actor = await this.authenticate(sessionId, token);
    if (!this.canModerate(actor)) {
      throw new QnaError("UNAUTHORIZED", "Only a host or cohost can moderate Q&A");
    }
    await this.ensureOpen(actor.session);
    const current = await this.repository.getQnaQuestion(actor.session.workspaceId, questionId);
    if (!current || current.sessionId !== sessionId) {
      throw new QnaError("NOT_FOUND", "Q&A question not found");
    }
    const updated = await this.repository.updateQnaQuestion(actor.session.workspaceId, questionId, {
      status: update.status,
      label: update.label === undefined ? current.label : update.label,
    });
    if (update.banParticipant) {
      await this.repository.banQnaParticipant(
        actor.session.workspaceId,
        sessionId,
        current.participantId,
        actor.rootHost ? actor.session.hostId : null,
      );
    }
    await this.repository.recordAudit({
      workspaceId: actor.session.workspaceId,
      actorId: actor.rootHost ? actor.session.hostId : null,
      action: "qna.question.moderate",
      targetType: "qna_question",
      targetId: questionId,
      requestId,
      metadata: {
        status: update.status,
        banParticipant: update.banParticipant,
        ...(actor.credential ? { staffCredentialId: actor.credential.id } : {}),
      },
    });
    await this.publishRealtime(actor.session, "qna.question.updated", { questionId });
    if (!updated) throw new QnaError("NOT_FOUND", "Q&A question not found");
    return this.questionView(updated, actor, await this.settingsFor(actor.session));
  }

  async moderateReply(
    sessionId: string,
    replyId: string,
    token: string,
    status: QnaReplyStatus,
    requestId: string,
  ) {
    const actor = await this.authenticate(sessionId, token);
    if (!this.canModerate(actor)) {
      throw new QnaError("UNAUTHORIZED", "Only a host or cohost can moderate Q&A");
    }
    await this.ensureOpen(actor.session);
    const current = await this.repository.getQnaReply(actor.session.workspaceId, replyId);
    if (!current || current.sessionId !== sessionId) {
      throw new QnaError("NOT_FOUND", "Q&A reply not found");
    }
    const updated = await this.repository.updateQnaReply(
      actor.session.workspaceId,
      replyId,
      status,
    );
    if (!updated) throw new QnaError("NOT_FOUND", "Q&A reply not found");
    await this.repository.recordAudit({
      workspaceId: actor.session.workspaceId,
      actorId: actor.rootHost ? actor.session.hostId : null,
      action: "qna.reply.moderate",
      targetType: "qna_reply",
      targetId: replyId,
      requestId,
      metadata: {
        status,
        ...(actor.credential ? { staffCredentialId: actor.credential.id } : {}),
      },
    });
    await this.publishRealtime(actor.session, "qna.reply.updated", {
      questionId: updated.questionId,
      replyId,
    });
    return this.replyView(updated, actor, await this.settingsFor(actor.session));
  }
}
