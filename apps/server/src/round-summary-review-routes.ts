import type { QuizDraft, Report, SummarySource } from "@openround/contracts";
import {
  createRoundSummaryApprovalRepository,
  type CreatorContext,
  type Repository,
  type RoundSummaryApprovalRecord,
} from "@openround/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import {
  bindRoundSummaryEvidence,
  ROUND_SUMMARY_DISCLOSURE_REVISION,
  RoundReportEvidenceBindingSchema,
  roundReportBindingMatches,
  roundSummaryCitationPointer,
  type RoundSummaryBoundEvidence,
} from "./round-summary-assistance-binding.js";
import {
  materializeRoundSummaryDraft,
  RoundSummarySelectionSchema,
  RoundSummaryUnsupportedEvidenceError,
} from "./round-summary-assistance-draft.js";
import {
  assessedRoundRecoveryPositions,
  MAX_ROUND_SUMMARY_EVIDENCE_ROWS,
  reviewRoundSummaryEvidence,
} from "./round-summary-assistance-evidence.js";
import { projectRoundSummary } from "./session-summary-projection.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

const roundPath = "/v1/session-summaries/round/:id";
const approvalPath = `${roundPath}/evidence-approvals`;
const RoundParams = z.object({ id: z.uuid() });
const SavedApprovalParams = RoundParams.extend({ approvalId: z.uuid() }).strict();
const EvidenceId = z.string().regex(/^(initial-accuracy|(?:question|recovery)-[1-9]\d{0,2})$/);
const EvidenceIds = z
  .array(EvidenceId)
  .max(MAX_ROUND_SUMMARY_EVIDENCE_ROWS)
  .refine((ids) => new Set(ids).size === ids.length);
const EvidenceReviewInput = z
  .strictObject({
    evidenceIds: EvidenceIds,
    expectedBinding: RoundReportEvidenceBindingSchema.optional(),
    citationId: EvidenceId.optional(),
  })
  .refine(({ citationId, expectedBinding }) => !citationId || expectedBinding !== undefined);
const EvidenceApprovalInput = z.strictObject({
  evidenceIds: EvidenceIds.refine((ids) => ids.length > 0),
  expectedBinding: RoundReportEvidenceBindingSchema,
});

type ReviewContext = { actor: CreatorContext; sessionId: string };
type RoundSource = {
  report: Report;
  revision: string | null;
  quiz: QuizDraft;
  quizVersionId: string;
  finishedAt: string;
  expiresAt: Date;
};

function failure(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

const unavailable = (reply: FastifyReply) =>
  failure(reply, 404, "SUMMARY_UNAVAILABLE", "This summary is unavailable or has expired");

const evidenceChanged = (reply: FastifyReply) =>
  failure(
    reply,
    409,
    "EVIDENCE_REVIEW_CHANGED",
    "The report, disclosure policy, or evidence selection changed. Review it again.",
  );

function evaluateSelection(
  { actor, sessionId }: ReviewContext,
  source: RoundSource,
  evidenceIds: readonly string[],
) {
  const { report, quiz, quizVersionId, finishedAt, revision, expiresAt } = source;
  const review = reviewRoundSummaryEvidence(
    projectRoundSummary(report, quiz, finishedAt),
    evidenceIds,
    assessedRoundRecoveryPositions(report, quiz),
  );
  const bound =
    review.selectedEvidence.length && report.generatedAt && revision
      ? bindRoundSummaryEvidence(
          {
            kind: "round_report",
            workspaceId: actor.workspaceId,
            actorId: actor.userId,
            sessionId,
            quizVersionId,
            reportId: report.id,
            reportRevision: revision,
            expiresAt: expiresAt.toISOString(),
          },
          review.selectedEvidence,
        )
      : null;
  return { review, bound };
}

function approvalResponse(record: RoundSummaryApprovalRecord, bound: RoundSummaryBoundEvidence) {
  return {
    approval: {
      id: record.id,
      evidenceIds: record.evidenceIds,
      binding: bound.binding,
      createdAt: record.createdAt.toISOString(),
      expiresAt: record.expiresAt.toISOString(),
    },
    draft: record.draft
      ? {
          ...materializeRoundSummaryDraft(record.draft.selection, bound),
          savedAt: record.draft.savedAt.toISOString(),
        }
      : null,
  };
}

function storedBinding(record: RoundSummaryApprovalRecord) {
  return {
    sourceKind: "round_report" as const,
    sourceId: record.reportId,
    sourceRevision: record.reportRevision,
    disclosureRevision: record.disclosureRevision,
    evidenceRevision: record.evidenceRevision,
  };
}

function approvalScope({ actor, sessionId }: ReviewContext, approvalId: string) {
  return {
    workspaceId: actor.workspaceId,
    actorId: actor.userId,
    sessionId,
    approvalId,
    now: new Date(),
  };
}

/** Register inside the private, no-store session summary scope. */
export function registerRoundSummaryReviewRoutes(
  app: FastifyInstance,
  deps: {
    auth: AuthService;
    repository: Repository;
    communityMode: boolean;
    creationEnabled: (workspaceId: string, source: SummarySource) => Promise<boolean>;
    loadRoundSource: (
      workspaceId: string,
      sessionId: string,
      now: Date,
      options: { includeRevision: boolean },
    ) => Promise<RoundSource | null>;
    budget: (
      request: FastifyRequest,
      reply: FastifyReply,
      key: string,
      max: number,
    ) => Promise<boolean>;
  },
) {
  const approvals = createRoundSummaryApprovalRepository(deps.repository, {
    communityMode: deps.communityMode,
  });

  const requireReviewer = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = await deps.auth.requireCreator(request, reply);
    if (!actor) return null;
    if (actor.role === "viewer") {
      failure(reply, 403, "UNAUTHORIZED", "An owner or editor must review evidence");
      return null;
    }
    return { actor, sessionId: RoundParams.parse(request.params).id };
  };

  const reviewAvailable = async (
    request: FastifyRequest,
    reply: FastifyReply,
    { actor, sessionId }: ReviewContext,
  ) => {
    if (!(await deps.budget(request, reply, `evidence-review:${actor.workspaceId}`, 30)))
      return false;
    if (
      (await workspaceOrganizationRestricted(deps.repository, actor.workspaceId)) ||
      !(await deps.creationEnabled(actor.workspaceId, { kind: "round", id: sessionId }))
    ) {
      unavailable(reply);
      return false;
    }
    return true;
  };

  const isCurrentReviewer = async (request: FastifyRequest, actor: CreatorContext) => {
    const current = await deps.auth.creatorFromRequest(request);
    return (
      current?.workspaceId === actor.workspaceId &&
      current.userId === actor.userId &&
      current.role !== "viewer"
    );
  };

  const retainedSource = async (
    request: FastifyRequest,
    { actor, sessionId }: ReviewContext,
    { includeRevision, recheck }: { includeRevision: boolean; recheck: boolean },
  ) => {
    const load = () =>
      deps.loadRoundSource(actor.workspaceId, sessionId, new Date(), { includeRevision });
    const loaded = await load();
    if (!loaded) return null;
    if (recheck && !(await isCurrentReviewer(request, actor))) return null;
    if (await deps.repository.workspaceDeletionStarted(actor.workspaceId)) return null;
    // Bindings and citations use the source after asynchronous access checks.
    const source = recheck ? await load() : loaded;
    return source && source.expiresAt > new Date() ? source : null;
  };

  const sendCurrentApproval = async (
    request: FastifyRequest,
    reply: FastifyReply,
    context: ReviewContext,
    approvalId: string,
    bound: RoundSummaryBoundEvidence,
  ) => {
    const { actor, sessionId } = context;
    if (
      !(await isCurrentReviewer(request, actor)) ||
      !(await deps.creationEnabled(actor.workspaceId, { kind: "round", id: sessionId }))
    )
      return unavailable(reply);

    // Recheck the stored approval and its source together after the asynchronous projection
    // and session checks. No cached draft or report crosses this last access check.
    const record = await approvals.getApproval(approvalScope(context, approvalId));
    if (
      !record ||
      record.expiresAt <= new Date() ||
      !roundReportBindingMatches(storedBinding(record), bound.binding)
    )
      return unavailable(reply);
    return approvalResponse(record, bound);
  };

  app.post(`${roundPath}/evidence-review`, { bodyLimit: 1024 }, async (request, reply) => {
    const context = await requireReviewer(request, reply);
    if (!context) return;
    const { evidenceIds, expectedBinding, citationId } = EvidenceReviewInput.parse(request.body);
    if (!(await reviewAvailable(request, reply, context))) return;

    const recheck = expectedBinding !== undefined;
    const source = await retainedSource(request, context, {
      includeRevision: evidenceIds.length > 0 || recheck,
      recheck,
    });
    if (!source) return unavailable(reply);
    const { review, bound } = evaluateSelection(context, source, evidenceIds);
    if (expectedBinding && (!bound || !roundReportBindingMatches(expectedBinding, bound.binding)))
      return evidenceChanged(reply);

    if (citationId) {
      const evidence = bound?.evidence.find(({ id }) => id === citationId);
      if (!bound || !evidence) return unavailable(reply);
      const reportPointer = roundSummaryCitationPointer(source.report, evidence);
      if (!reportPointer) return unavailable(reply);
      return { binding: bound.binding, citation: { evidence, reportPointer } };
    }
    return {
      policyVersion: ROUND_SUMMARY_DISCLOSURE_REVISION,
      reportId: source.report.id,
      reportGeneratedAt: source.report.generatedAt,
      expiresAt: source.expiresAt.toISOString(),
      ...review,
      binding: bound?.binding ?? null,
    };
  });

  app.post(approvalPath, { bodyLimit: 1024 }, async (request, reply) => {
    const context = await requireReviewer(request, reply);
    if (!context) return;
    const { evidenceIds, expectedBinding } = EvidenceApprovalInput.parse(request.body);
    if (!(await reviewAvailable(request, reply, context))) return;

    const source = await retainedSource(request, context, { includeRevision: true, recheck: true });
    if (!source) return unavailable(reply);
    const { bound } = evaluateSelection(context, source, evidenceIds);
    if (!bound || !roundReportBindingMatches(expectedBinding, bound.binding))
      return evidenceChanged(reply);

    const { actor, sessionId } = context;
    const record = await approvals.saveApproval({
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      sessionId,
      quizVersionId: source.quizVersionId,
      reportId: bound.binding.sourceId,
      reportRevision: bound.binding.sourceRevision,
      disclosureRevision: bound.binding.disclosureRevision,
      evidenceRevision: bound.binding.evidenceRevision,
      evidenceIds: bound.evidence.map(({ id }) => id),
      expiresAt: source.expiresAt,
      now: new Date(),
    });
    if (!record) return unavailable(reply);
    return sendCurrentApproval(request, reply, context, record.id, bound);
  });

  const savedApproval = async (request: FastifyRequest, reply: FastifyReply) => {
    const context = await requireReviewer(request, reply);
    if (!context) return null;
    const { approvalId } = SavedApprovalParams.parse(request.params);
    if (!(await reviewAvailable(request, reply, context))) return null;

    const scope = approvalScope(context, approvalId);
    const record = await approvals.getApproval(scope);
    const source =
      record && (await retainedSource(request, context, { includeRevision: true, recheck: true }));
    if (!record || !source) {
      unavailable(reply);
      return null;
    }
    const { bound } = evaluateSelection(context, source, record.evidenceIds);
    if (!bound || !roundReportBindingMatches(storedBinding(record), bound.binding)) {
      evidenceChanged(reply);
      return null;
    }
    return { context, scope, bound };
  };

  app.get(`${approvalPath}/:approvalId`, async (request, reply) => {
    const saved = await savedApproval(request, reply);
    if (!saved) return;
    return sendCurrentApproval(request, reply, saved.context, saved.scope.approvalId, saved.bound);
  });

  app.put(`${approvalPath}/:approvalId/draft`, { bodyLimit: 1024 }, async (request, reply) => {
    const saved = await savedApproval(request, reply);
    if (!saved) return;
    const input = RoundSummarySelectionSchema.parse(request.body);
    let draft: ReturnType<typeof materializeRoundSummaryDraft>;
    try {
      draft = materializeRoundSummaryDraft(input, saved.bound);
    } catch (error) {
      if (error instanceof RoundSummaryUnsupportedEvidenceError)
        return failure(reply, 422, "VALIDATION_ERROR", "The draft uses unavailable evidence");
      throw error;
    }

    const result = await approvals.saveDraft(
      { ...saved.scope, now: new Date() },
      {
        observations: draft.observations.map(({ evidenceId }) => evidenceId),
        nextSteps: draft.nextSteps.map(({ evidenceId, action }) => ({ evidenceId, action })),
      },
    );
    if (!result) return unavailable(reply);
    if (result.status === "conflict")
      return failure(
        reply,
        409,
        "SUMMARY_DRAFT_ALREADY_SAVED",
        "This evidence approval already has a saved draft",
      );
    return sendCurrentApproval(request, reply, saved.context, result.approval.id, saved.bound);
  });
}
