import {
  PRESENTATION_QNA_TRANSCRIPT_PAGE_SIZE,
  PresentationQnaTranscriptPageSchema,
  PresentationQnaTranscriptQuestionSchema,
  PresentationReportV1Schema,
  type WorkspaceCapabilityUnavailableReason,
} from "@openround/contracts";
import type {
  AudienceScopeRepository,
  CreatorContext,
  PresentationSessionRepository,
  Repository,
  ScopedQnaRepository,
} from "@openround/db";
import { z } from "zod";
import { workspaceEntitlementsWithAvailability } from "./entitlements.js";
import { csvFormulaEscapingRequired } from "./portability.js";

const exportLimit = 2_000;

const reportSourceSchema = z.object({
  schemaVersion: z.number().int().positive(),
  artifactType: PresentationReportV1Schema.shape.artifactType,
  sessionId: PresentationReportV1Schema.shape.sessionId,
  presentationId: PresentationReportV1Schema.shape.presentationId,
  presentationVersionId: PresentationReportV1Schema.shape.presentationVersionId,
  status: PresentationReportV1Schema.shape.status,
  finishedAt: PresentationReportV1Schema.shape.finishedAt,
});

type TranscriptRequest = {
  actor: CreatorContext;
  sessionId: string;
  reauthorize: () => Promise<CreatorContext | null>;
};

export class PresentationQnaTranscriptError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code:
      | "QNA_TRANSCRIPT_UNAVAILABLE"
      | "QNA_TRANSCRIPT_NOT_READY"
      | "QNA_TRANSCRIPT_CHANGED"
      | "QNA_TRANSCRIPT_LIMIT"
      | "QNA_TRANSCRIPT_NOT_ENABLED"
      | "QNA_TRANSCRIPT_SUPPRESSED"
      | "ENTITLEMENT_LIMIT",
    message: string,
    public readonly unavailableReason?: WorkspaceCapabilityUnavailableReason | null,
  ) {
    super(message);
  }
}

function unavailable() {
  return new PresentationQnaTranscriptError(
    404,
    "QNA_TRANSCRIPT_UNAVAILABLE",
    "This presentation Q&A transcript is unavailable",
  );
}

function canRead(actor: CreatorContext | null): actor is CreatorContext {
  return actor?.role === "owner" || actor?.role === "editor";
}

function csvCell(value: string | number) {
  const raw = String(value);
  const safe = csvFormulaEscapingRequired(raw.normalize("NFKC")) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export class PresentationQnaTranscriptService {
  constructor(
    private readonly deps: {
      repository: Repository;
      sessions: Pick<PresentationSessionRepository, "getSessionForWorkspace" | "getReport">;
      scopes: Pick<AudienceScopeRepository, "get">;
      qna: Pick<ScopedQnaRepository, "getTranscript" | "getInsightsSequence">;
      config: Parameters<typeof workspaceEntitlementsWithAvailability>[1];
    },
  ) {}

  private async source({ actor, sessionId, reauthorize }: TranscriptRequest) {
    if (!canRead(actor)) throw unavailable();
    const { userId, workspaceId } = actor;
    const [session, report, scope] = await Promise.all([
      this.deps.sessions.getSessionForWorkspace(workspaceId, sessionId),
      this.deps.sessions.getReport(workspaceId, sessionId),
      this.deps.scopes.get(workspaceId, sessionId),
    ]);
    const [currentActor, membership, deleting] = await Promise.all([
      reauthorize(),
      this.deps.repository.getCreatorByUserId(userId, workspaceId),
      this.deps.repository.workspaceDeletionStarted(workspaceId),
    ]);
    if (
      !canRead(currentActor) ||
      currentActor.userId !== userId ||
      currentActor.workspaceId !== workspaceId ||
      !canRead(membership) ||
      membership.userId !== userId ||
      membership.workspaceId !== workspaceId ||
      deleting ||
      !session ||
      session.id !== sessionId ||
      session.workspaceId !== workspaceId ||
      (report && (report.workspaceId !== workspaceId || report.sessionId !== sessionId)) ||
      (scope &&
        (scope.kind !== "presentation" ||
          scope.id !== sessionId ||
          scope.workspaceId !== workspaceId))
    )
      throw unavailable();

    const expiresAt = Math.min(
      session.retentionExpiresAt.getTime(),
      report?.expiresAt.getTime() ?? Infinity,
      scope?.expiresAt.getTime() ?? Infinity,
    );
    if (!(expiresAt > Date.now())) throw unavailable();
    if (session.status !== "finished" || (report && report.status !== "ready"))
      throw new PresentationQnaTranscriptError(
        409,
        "QNA_TRANSCRIPT_NOT_READY",
        "The Q&A transcript requires a finished session with a ready report",
      );
    if (!report) throw unavailable();
    const binding = reportSourceSchema.safeParse(report.payload);
    if (
      !report.generatedAt ||
      !binding.success ||
      binding.data.schemaVersion !== report.schemaVersion ||
      binding.data.sessionId.toLowerCase() !== session.id ||
      binding.data.presentationId.toLowerCase() !== session.presentationId ||
      binding.data.presentationVersionId.toLowerCase() !== session.presentationVersionId ||
      Date.parse(binding.data.finishedAt) !== (session.finishedAt ?? session.updatedAt).getTime()
    )
      throw unavailable();
    return { report, session, scope, expiresAt, plan: membership.plan };
  }

  private async csvAvailability(workspaceId: string, plan: CreatorContext["plan"]) {
    const { entitlements, unavailableReason } = await workspaceEntitlementsWithAvailability(
      this.deps.repository,
      this.deps.config,
      workspaceId,
      plan,
      "csvExport",
    );
    return { canExport: entitlements.csvExport, unavailableReason };
  }

  private requireCsv(availability: Awaited<ReturnType<typeof this.csvAvailability>>) {
    if (!availability.canExport)
      throw new PresentationQnaTranscriptError(
        402,
        "ENTITLEMENT_LIMIT",
        "CSV export is unavailable for this workspace",
        availability.unavailableReason,
      );
  }

  private async read(input: TranscriptRequest, format: "json" | "csv", cursor?: string) {
    const initial = await this.source(input),
      { workspaceId } = input.actor,
      context = { workspaceId, scopeId: input.sessionId };
    if (format === "csv") this.requireCsv(await this.csvAvailability(workspaceId, initial.plan));

    for (let attempt = 0; attempt < 2; attempt++) {
      const transcript = await this.deps.qna.getTranscript({
        ...context,
        limit: format === "csv" ? exportLimit : PRESENTATION_QNA_TRANSCRIPT_PAGE_SIZE,
        ...(cursor !== undefined && { cursor }),
      });
      if (!transcript) throw unavailable();

      const current = await this.source(input);
      if (
        current.session.revision !== initial.session.revision ||
        current.session.eventSeq !== initial.session.eventSeq ||
        current.session.presentationId !== initial.session.presentationId ||
        current.session.presentationVersionId !== initial.session.presentationVersionId ||
        current.report.id !== initial.report.id ||
        current.report.schemaVersion !== initial.report.schemaVersion ||
        current.report.generatedAt?.getTime() !== initial.report.generatedAt?.getTime() ||
        current.report.updatedAt.getTime() !== initial.report.updatedAt.getTime() ||
        current.report.expiresAt.getTime() !== initial.report.expiresAt.getTime() ||
        Boolean(current.scope) !== Boolean(initial.scope)
      )
        throw unavailable();

      const availability = await this.csvAvailability(workspaceId, current.plan);
      if (format === "csv") this.requireCsv(availability);
      // Re-read the public-state sequence after reading question text and current permissions.
      const sequence = await this.deps.qna.getInsightsSequence(context);
      if (Math.min(initial.expiresAt, current.expiresAt) <= Date.now()) throw unavailable();
      if (
        sequence === transcript.audienceSeq &&
        sequence === (current.scope?.audienceSeq ?? null)
      ) {
        if (sequence === null && transcript.status !== "not_enabled") throw unavailable();
        return { transcript, canExport: availability.canExport };
      }
    }

    throw new PresentationQnaTranscriptError(
      409,
      "QNA_TRANSCRIPT_CHANGED",
      "The Q&A transcript changed. Reload it and try again.",
    );
  }

  async getPage(input: TranscriptRequest, cursor?: string) {
    const { transcript, canExport } = await this.read(input, "json", cursor);
    return PresentationQnaTranscriptPageSchema.parse({
      schemaVersion: 1,
      sessionId: input.sessionId,
      status: transcript.status,
      audienceSeq: transcript.audienceSeq,
      questions: transcript.questions,
      nextCursor: transcript.nextCursor,
      canExport: transcript.status === "available" && canExport,
    });
  }

  async getCsv(input: TranscriptRequest) {
    const { transcript } = await this.read(input, "csv");
    if (transcript.status === "not_enabled")
      throw new PresentationQnaTranscriptError(
        404,
        "QNA_TRANSCRIPT_NOT_ENABLED",
        "Q&A was not enabled for this presentation session",
      );
    if (transcript.status === "suppressed")
      throw new PresentationQnaTranscriptError(
        409,
        "QNA_TRANSCRIPT_SUPPRESSED",
        "There are too few public questions to export this Q&A transcript",
      );
    if (transcript.nextCursor !== null || transcript.questions.length > exportLimit)
      throw new PresentationQnaTranscriptError(
        413,
        "QNA_TRANSCRIPT_LIMIT",
        "This Q&A transcript exceeds the 2,000-question CSV export limit",
      );

    const rows = transcript.questions.map((question) => {
      const { createdAt, status, voteCount, body } =
        PresentationQnaTranscriptQuestionSchema.parse(question);
      return [createdAt, status, voteCount, body].map(csvCell).join(",");
    });
    return `\uFEFF${["created_at,status,vote_count,question", ...rows].join("\r\n")}\r\n`;
  }
}
