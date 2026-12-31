import { randomUUID } from "node:crypto";
import {
  RoundDebriefNotesSchema,
  type QuizDraft,
  type Report,
  type SummarySource,
} from "@openround/contracts";
import {
  createAuthoringAiRegistryRepository,
  createRoundSummaryApprovalRepository,
  type CreatorContext,
  type Repository,
  type RoundSummaryApprovalRecord,
  type RoundSummaryDebriefRecord,
  type RoundSummaryDraftReview,
  type RoundSummaryDraftSelection,
} from "@openround/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import {
  createAuthoringAiExecutionBudget,
  executeAuthoringAiAttempt,
} from "./authoring-ai-execution.js";
import { AuthoringAiProviderError } from "./authoring-ai-transport.js";
import type { AppConfig } from "./config.js";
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
  type RoundSummaryEvidence,
} from "./round-summary-assistance-evidence.js";
import {
  configuredRoundSummaryProvider,
  generateRoundSummarySelection,
  roundSummaryProviderInputFits,
  type RoundSummaryProvider,
} from "./round-summary-generation.js";
import {
  materializeRoundSummaryDraftReview,
  RoundSummaryDraftReviewInputSchema,
} from "./round-summary-private-review.js";
import { projectRoundSummary, summaryPlainText } from "./session-summary-projection.js";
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
const DebriefInput = RoundDebriefNotesSchema.extend({
  expectedRevision: z.number().int().min(0).max(2_147_483_646),
  evidenceId: EvidenceId.refine((id) => id !== "initial-accuracy"),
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

const privateReviewUnavailable = (reply: FastifyReply) =>
  failure(
    reply,
    503,
    "PRIVATE_REVIEW_UNAVAILABLE",
    "Private summary review is temporarily unavailable",
  );

const evidenceChanged = (reply: FastifyReply) =>
  failure(
    reply,
    409,
    "EVIDENCE_REVIEW_CHANGED",
    "The report, disclosure policy, or evidence selection changed. Review it again.",
  );

const debriefChanged = (reply: FastifyReply) =>
  failure(reply, 409, "DEBRIEF_CHANGED", "The private debrief changed. Reload it before saving.");

const generationUnavailable = (reply: FastifyReply) =>
  failure(
    reply,
    503,
    "SUMMARY_GENERATION_UNAVAILABLE",
    "Summary generation is currently unavailable for this evidence",
  );

const draftAlreadySaved = (reply: FastifyReply) =>
  failure(
    reply,
    409,
    "SUMMARY_DRAFT_ALREADY_SAVED",
    "This evidence approval already has a saved draft",
  );

function roundSelectionEvaluator(
  { actor, sessionId }: ReviewContext,
  { report, quiz, quizVersionId, finishedAt, revision, expiresAt }: RoundSource,
) {
  const projection = projectRoundSummary(report, quiz, finishedAt);
  const assessedRecovery = assessedRoundRecoveryPositions(report, quiz);
  return (evidenceIds: readonly string[]) => {
    const review = reviewRoundSummaryEvidence(projection, evidenceIds, assessedRecovery);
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
  };
}

function evaluateSelection(
  context: ReviewContext,
  source: RoundSource,
  evidenceIds: readonly string[],
) {
  return roundSelectionEvaluator(context, source)(evidenceIds);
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

function roundScope({ actor, sessionId }: ReviewContext) {
  return {
    workspaceId: actor.workspaceId,
    actorId: actor.userId,
    sessionId,
    now: new Date(),
  };
}

function approvalScope(context: ReviewContext, approvalId: string) {
  return { ...roundScope(context), approvalId };
}

function draftReviewResponse(current: RoundSummaryDraftReview, bound: RoundSummaryBoundEvidence) {
  const { approval, review } = current;
  const original = approval.draft?.selection;
  if (!original) return { current: null };
  const choices = review ?? {
    state: "editing" as const,
    observations: original.observations.map((evidenceId) => ({ evidenceId, hidden: false })),
    nextSteps: original.nextSteps.map(({ evidenceId }) => ({ evidenceId, hidden: false })),
  };
  return {
    current: {
      ...approvalResponse(approval, bound),
      review: {
        revision: review?.revision ?? 0,
        state: choices.state,
        updatedAt: review?.updatedAt.toISOString() ?? null,
        ...materializeRoundSummaryDraftReview(choices, original, bound),
      },
    },
  };
}

function debriefFinding({ report, quiz }: RoundSource, evidence: RoundSummaryEvidence) {
  if (evidence.kind === "initial_accuracy") return null;
  const reportPointer = roundSummaryCitationPointer(report, evidence);
  if (!reportPointer) return null;
  // Recovery IDs are assigned after suppression. Resolve the full report row first.
  const index = Number(reportPointer.slice(reportPointer.lastIndexOf("/") + 1));
  const recovery = "recovery" in report ? report.recovery[index] : undefined;
  const prompt =
    evidence.kind === "question_accuracy"
      ? report.questions[index]?.prompt
      : quiz.questions.find(({ id }) => id === recovery?.sourceQuestionId)?.prompt;
  const sourceLabel = prompt && summaryPlainText(prompt);
  return sourceLabel ? { evidence, reportPointer, sourceLabel } : null;
}

function debriefResponse(
  finding: NonNullable<ReturnType<typeof debriefFinding>>,
  { binding }: RoundSummaryBoundEvidence,
  { revision, observation, nextAction, updatedAt }: RoundSummaryDebriefRecord,
) {
  return {
    current: {
      ...finding,
      revision,
      observation,
      nextAction,
      updatedAt: updatedAt.toISOString(),
      binding,
    },
    findings: [],
  };
}

/** Register inside the private, no-store session summary scope. */
export function registerRoundSummaryReviewRoutes(
  app: FastifyInstance,
  deps: {
    auth: AuthService;
    repository: Repository;
    config: AppConfig;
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
    communityMode: deps.config.COMMUNITY_MODE,
  });
  const aiRegistry = createAuthoringAiRegistryRepository(deps.repository);

  const pilotProvider = (bound: RoundSummaryBoundEvidence) =>
    bound.binding.evidenceRevision === deps.config.ROUND_SUMMARY_PILOT_EVIDENCE_REVISION &&
    configuredRoundSummaryProvider(deps.config);

  const providerAvailable = async (
    request: FastifyRequest,
    workspaceId: string,
    provider: RoundSummaryProvider,
  ) => {
    try {
      const disabled = await deps.repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId);
      if (disabled.includes("round_summary")) return false;
      const state = await aiRegistry.getDispatchState({ primary: provider.deployment });
      return state.primaryApproved && !state.paused;
    } catch {
      request.log.warn("Round summary AI approval state unavailable");
      return false;
    }
  };

  const missingDraftReview = async (reply: FastifyReply) =>
    (await approvals.draftReviewStorageAvailable())
      ? unavailable(reply)
      : privateReviewUnavailable(reply);

  const requireReviewer = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = await deps.auth.requireCreator(request, reply);
    if (!actor) return null;
    if (actor.role === "viewer") {
      failure(reply, 403, "UNAUTHORIZED", "An owner or editor must review evidence");
      return null;
    }
    return { actor, sessionId: RoundParams.parse(request.params).id };
  };

  const reviewEnabled = async ({ actor, sessionId }: ReviewContext) =>
    !(await workspaceOrganizationRestricted(deps.repository, actor.workspaceId)) &&
    (await deps.creationEnabled(actor.workspaceId, { kind: "round", id: sessionId }));

  const reviewAvailable = async (
    request: FastifyRequest,
    reply: FastifyReply,
    context: ReviewContext,
  ) => {
    if (!(await deps.budget(request, reply, `evidence-review:${context.actor.workspaceId}`, 30)))
      return false;
    if (!(await reviewEnabled(context))) {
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

  const canReturnPrivateData = async (
    request: FastifyRequest,
    { actor, sessionId }: ReviewContext,
  ) =>
    (await isCurrentReviewer(request, actor)) &&
    (await deps.creationEnabled(actor.workspaceId, { kind: "round", id: sessionId }));

  const isCurrentApproval = (
    record: RoundSummaryApprovalRecord,
    bound: RoundSummaryBoundEvidence,
  ) =>
    record.expiresAt > new Date() &&
    roundReportBindingMatches(storedBinding(record), bound.binding);

  const storeApproval = (
    context: ReviewContext,
    source: RoundSource,
    bound: RoundSummaryBoundEvidence,
  ) =>
    approvals.saveApproval({
      ...roundScope(context),
      quizVersionId: source.quizVersionId,
      reportId: bound.binding.sourceId,
      reportRevision: bound.binding.sourceRevision,
      disclosureRevision: bound.binding.disclosureRevision,
      evidenceRevision: bound.binding.evidenceRevision,
      evidenceIds: bound.evidence.map(({ id }) => id),
      expiresAt: source.expiresAt,
    });

  const sendCurrentApproval = async (
    request: FastifyRequest,
    reply: FastifyReply,
    context: ReviewContext,
    approvalId: string,
    bound: RoundSummaryBoundEvidence,
  ) => {
    if (!(await canReturnPrivateData(request, context))) return unavailable(reply);

    // Recheck the stored approval and its source together after the asynchronous projection
    // and session checks. No cached draft or report crosses this last access check.
    const record = await approvals.getApproval(approvalScope(context, approvalId));
    if (!record || !isCurrentApproval(record, bound)) return unavailable(reply);
    return approvalResponse(record, bound);
  };

  app.post(`${roundPath}/evidence-review`, { bodyLimit: 1024 }, async (request, reply) => {
    const context = await requireReviewer(request, reply);
    if (!context) return;
    const { evidenceIds, expectedBinding, citationId } = EvidenceReviewInput.parse(request.body);
    if (!(await reviewAvailable(request, reply, context))) return;

    const recheck = expectedBinding !== undefined;
    let source = await retainedSource(request, context, {
      includeRevision: evidenceIds.length > 0 || recheck,
      recheck,
    });
    if (!source) return unavailable(reply);
    let selection = evaluateSelection(context, source, evidenceIds);
    let pilotAvailable = false;
    const provider = !citationId && selection.bound && pilotProvider(selection.bound);
    if (provider) {
      pilotAvailable = await providerAvailable(request, context.actor.workspaceId, provider);
      // The optional registry lookup can wait. Revalidate the evidence before returning it.
      source = await retainedSource(request, context, { includeRevision: true, recheck: true });
      if (!source) return unavailable(reply);
      selection = evaluateSelection(context, source, evidenceIds);
    }
    const { review, bound } = selection;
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
      ...(bound &&
      provider &&
      pilotAvailable &&
      pilotProvider(bound) &&
      roundSummaryProviderInputFits(bound, provider)
        ? { canGenerateDraft: true }
        : {}),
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

    const record = await storeApproval(context, source, bound);
    if (!record) return unavailable(reply);
    return sendCurrentApproval(request, reply, context, record.id, bound);
  });

  app.get(`${roundPath}/debrief-availability`, async (request, reply) => {
    const actor = await deps.auth.requireCreator(request, reply);
    if (!actor) return;
    const disabled = { enabled: false, reportId: null };
    const context = { actor, sessionId: RoundParams.parse(request.params).id };
    if (
      actor.role === "viewer" ||
      !(await reviewEnabled(context)) ||
      !(await approvals.debriefStorageAvailable())
    )
      return disabled;
    const source = await retainedSource(request, context, { includeRevision: true, recheck: true });
    return source?.revision ? { enabled: true, reportId: source.report.id } : disabled;
  });

  const loadDebriefSource = async (request: FastifyRequest, context: ReviewContext) => {
    const session = await deps.auth.sessionFromRequest(request);
    if (session?.workspaceId !== context.actor.workspaceId) return null;
    const source = await retainedSource(request, context, { includeRevision: true, recheck: true });
    if (!source?.revision || !(await canReturnPrivateData(request, context))) return null;
    return { source, sourceRevision: source.revision, creatorSessionId: session.sessionId };
  };

  app.get(`${roundPath}/debrief`, async (request, reply) => {
    const context = await requireReviewer(request, reply);
    if (!context || !(await reviewAvailable(request, reply, context))) return;
    const sourceContext = await loadDebriefSource(request, context);
    if (!sourceContext) return unavailable(reply);
    const { source, sourceRevision, creatorSessionId } = sourceContext;

    const stored = await approvals.findDebrief(
      { ...roundScope(context), creatorSessionId },
      ROUND_SUMMARY_DISCLOSURE_REVISION,
    );
    if (!stored || source.expiresAt <= new Date()) return unavailable(reply);
    if (stored.reportRevision !== sourceRevision) return evidenceChanged(reply);

    const saved = stored.current;
    const { review, bound } = evaluateSelection(context, source, saved?.approval.evidenceIds ?? []);
    if (!saved) {
      const findings = review.eligibleEvidence.flatMap((evidence) => {
        const finding = debriefFinding(source, evidence);
        return finding ? [finding] : [];
      });
      return { current: null, findings, reportId: source.report.id, sourceRevision };
    }
    const evidence = bound?.evidence[0];
    if (
      !bound ||
      !evidence ||
      bound.evidence.length !== 1 ||
      !isCurrentApproval(saved.approval, bound)
    )
      return evidenceChanged(reply);
    const finding = debriefFinding(source, evidence);
    return finding ? debriefResponse(finding, bound, saved.debrief) : evidenceChanged(reply);
  });

  app.put(`${roundPath}/debrief`, { bodyLimit: 12 * 1024 }, async (request, reply) => {
    const context = await requireReviewer(request, reply);
    if (!context || !(await reviewAvailable(request, reply, context))) return;
    const { evidenceId, expectedBinding, ...notes } = DebriefInput.parse(request.body);
    const sourceContext = await loadDebriefSource(request, context);
    if (!sourceContext) return unavailable(reply);
    const { source, creatorSessionId } = sourceContext;

    // Approval and reopening both recompute the disclosure-safe row and its report binding.
    const { bound } = evaluateSelection(context, source, [evidenceId]);
    const evidence = bound?.evidence[0];
    const finding = evidence && debriefFinding(source, evidence);
    if (!bound || !finding || !roundReportBindingMatches(expectedBinding, bound.binding))
      return evidenceChanged(reply);

    const approval = await storeApproval(context, source, bound);
    if (!approval) return unavailable(reply);
    const saved = await approvals.saveDebrief(
      { ...approvalScope(context, approval.id), creatorSessionId },
      notes,
    );
    if (!saved) return unavailable(reply);
    if (saved.status === "conflict") return debriefChanged(reply);
    if (!(await canReturnPrivateData(request, context))) return unavailable(reply);

    // Reopen the saved revision within the initiating login's authority before returning it.
    const stored = await approvals.findDebrief(
      { ...roundScope(context), creatorSessionId },
      ROUND_SUMMARY_DISCLOSURE_REVISION,
    );
    if (!stored) return unavailable(reply);
    const current = stored.current;
    if (!current || !isCurrentApproval(current.approval, bound)) return evidenceChanged(reply);
    if (current.debrief.revision !== saved.debrief.revision) return debriefChanged(reply);
    return debriefResponse(finding, bound, current.debrief);
  });

  const boundForSavedApproval = async (
    request: FastifyRequest,
    reply: FastifyReply,
    context: ReviewContext,
    record: RoundSummaryApprovalRecord,
  ) => {
    const source = await retainedSource(request, context, { includeRevision: true, recheck: true });
    if (!source) {
      unavailable(reply);
      return null;
    }
    const { bound } = evaluateSelection(context, source, record.evidenceIds);
    if (!bound || !roundReportBindingMatches(storedBinding(record), bound.binding)) {
      evidenceChanged(reply);
      return null;
    }
    return bound;
  };

  const savedApproval = async (request: FastifyRequest, reply: FastifyReply) => {
    const context = await requireReviewer(request, reply);
    if (!context) return null;
    const { approvalId } = SavedApprovalParams.parse(request.params);
    if (!(await reviewAvailable(request, reply, context))) return null;

    const scope = approvalScope(context, approvalId);
    const record = await approvals.getApproval(scope);
    if (!record) {
      unavailable(reply);
      return null;
    }
    const bound = await boundForSavedApproval(request, reply, context, record);
    return bound ? { context, scope, record, bound } : null;
  };

  app.get(`${roundPath}/private-review`, async (request, reply) => {
    const context = await requireReviewer(request, reply);
    if (!context || !(await reviewAvailable(request, reply, context))) return;
    const source = await retainedSource(request, context, { includeRevision: true, recheck: true });
    if (!source || !(await canReturnPrivateData(request, context))) return unavailable(reply);

    const evaluateEvidence = roundSelectionEvaluator(context, source);
    const current = await approvals.findLatestDraftReview(roundScope(context), {
      disclosureRevision: ROUND_SUMMARY_DISCLOSURE_REVISION,
      matchesEvidence: (approval) => {
        const { bound } = evaluateEvidence(approval.evidenceIds);
        return !!bound && isCurrentApproval(approval, bound);
      },
    });
    if (!current) {
      if (!(await approvals.draftReviewStorageAvailable())) return privateReviewUnavailable(reply);
      return { current: null };
    }
    const { bound } = evaluateEvidence(current.approval.evidenceIds);
    return bound && isCurrentApproval(current.approval, bound)
      ? draftReviewResponse(current, bound)
      : { current: null };
  });

  app.get(`${approvalPath}/:approvalId`, async (request, reply) => {
    const saved = await savedApproval(request, reply);
    if (!saved) return;
    return sendCurrentApproval(request, reply, saved.context, saved.scope.approvalId, saved.bound);
  });

  app.get(`${approvalPath}/:approvalId/review`, async (request, reply) => {
    const saved = await savedApproval(request, reply);
    if (!saved) return;
    if (!(await canReturnPrivateData(request, saved.context))) return unavailable(reply);
    const current = await approvals.getDraftReview({ ...saved.scope, now: new Date() });
    if (!current) return missingDraftReview(reply);
    if (!isCurrentApproval(current.approval, saved.bound)) return unavailable(reply);
    return draftReviewResponse(current, saved.bound);
  });

  app.post(
    `${approvalPath}/:approvalId/generate-draft`,
    { bodyLimit: 128 },
    async (request, reply) => {
      z.undefined().parse(request.body);
      const saved = await savedApproval(request, reply);
      if (!saved) return;
      const { context, scope, record, bound } = saved;
      if (record.draft) return sendCurrentApproval(request, reply, context, record.id, bound);
      const provider = pilotProvider(bound);
      if (!provider || !roundSummaryProviderInputFits(bound, provider))
        return generationUnavailable(reply);
      if (!(await approvals.draftReviewStorageAvailable())) return privateReviewUnavailable(reply);
      if (
        !(await deps.budget(request, reply, `summary-generation:${context.actor.workspaceId}`, 3))
      )
        return;
      const session = await deps.auth.sessionFromRequest(request);
      if (session?.workspaceId !== context.actor.workspaceId) return unavailable(reply);

      const dispatchScope = {
        ...scope,
        creatorSessionId: session.sessionId,
        provider: provider.deployment,
      };
      const readDispatch = async () => {
        try {
          return await approvals.getGenerationDispatch({ ...dispatchScope, now: new Date() });
        } catch {
          request.log.warn("Round summary generation dispatch state unavailable");
          return { status: "provider_unavailable" as const };
        }
      };
      const sameProvider = () => {
        const current = pilotProvider(bound);
        return current && current.deployment.fingerprint === provider.deployment.fingerprint;
      };
      const budget = createAuthoringAiExecutionBudget(deps.repository, deps.config);
      type Blocked = "budget" | "concurrency" | "provider_unavailable" | "unavailable" | "saved";
      let response: ReturnType<typeof approvalResponse> | FastifyReply | undefined;
      const execution = await executeAuthoringAiAttempt<
        RoundSummaryDraftSelection,
        Blocked,
        RoundSummaryDraftSelection
      >({
        budget: {
          ...budget,
          concurrentLimit: 1,
          usage: {
            monthlyTokenLimit: deps.config.AUTHORING_AI_MONTHLY_TOKEN_LIMIT ?? null,
            monthlyUsdMicrosLimit: deps.config.AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT ?? null,
            primary: provider.usageProfile,
            fallback: undefined,
          },
        },
        claim: {
          workspaceId: scope.workspaceId,
          jobId: randomUUID(),
          summaryApprovalId: scope.approvalId,
          operation: "round_summary",
          expiresAt: new Date(Math.min(record.expiresAt.getTime(), Date.now() + 120_000)),
        },
        currentTime: () => new Date(),
        route: () => "primary",
        defer: async (_, reason) =>
          reason === "budget" || reason === "concurrency" ? reason : "provider_unavailable",
        beforeSend: async () => {
          if (!sameProvider()) return "provider_unavailable";
          if (!(await canReturnPrivateData(request, context))) return "unavailable";
          // Recheck the live session, provider approval, workspace setting and frozen source
          // in one final storage read after shared admission.
          const dispatch = await readDispatch();
          if (dispatch.status === "paused" || dispatch.status === "provider_unavailable")
            return "provider_unavailable";
          if (dispatch.status !== "ready" || !isCurrentApproval(dispatch.approval, bound))
            return "unavailable";
          if (dispatch.approval.draft) {
            response = approvalResponse(dispatch.approval, bound);
            return "saved";
          }
          return null;
        },
        send: (usage) =>
          generateRoundSummarySelection(
            bound,
            provider,
            () => {
              if (!sameProvider() || !isCurrentApproval(record, bound))
                throw new AuthoringAiProviderError("provider_unavailable", false);
            },
            usage,
          ),
        validate: (selection) => selection,
        complete: async (selection) => {
          if (!(await canReturnPrivateData(request, context))) {
            response = unavailable(reply);
            return;
          }
          const rebound = await boundForSavedApproval(request, reply, context, record);
          if (!rebound) return;
          const dispatch = await readDispatch();
          if (
            !sameProvider() ||
            dispatch.status === "paused" ||
            dispatch.status === "provider_unavailable"
          ) {
            response = generationUnavailable(reply);
            return;
          }
          if (dispatch.status !== "ready" || !isCurrentApproval(dispatch.approval, rebound)) {
            response = unavailable(reply);
            return;
          }
          const result = await approvals.saveDraft({ ...scope, now: new Date() }, selection);
          if (!result) response = unavailable(reply);
          else if (result.status === "conflict") response = draftAlreadySaved(reply);
          else
            response = await sendCurrentApproval(
              request,
              reply,
              context,
              result.approval.id,
              rebound,
            );
        },
      });

      if (execution.kind === "proposal") return response;
      if (execution.kind === "blocked") {
        switch (execution.result) {
          case "saved":
            return response;
          case "unavailable":
            return unavailable(reply);
          case "provider_unavailable":
            return generationUnavailable(reply);
          case "budget":
            return failure(
              reply,
              429,
              "SUMMARY_USAGE_BUDGET_EXHAUSTED",
              "The workspace AI usage budget is exhausted",
            );
          case "concurrency":
            return failure(
              reply,
              409,
              "SUMMARY_GENERATION_IN_PROGRESS",
              "A private summary is already being generated",
            );
        }
      }
      if (execution.error instanceof AuthoringAiProviderError && !execution.error.sent)
        return generationUnavailable(reply);
      return failure(
        reply,
        502,
        "SUMMARY_GENERATION_FAILED",
        "Summary generation did not produce a valid draft",
      );
    },
  );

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
    if (result.status === "conflict") return draftAlreadySaved(reply);
    return sendCurrentApproval(request, reply, saved.context, result.approval.id, saved.bound);
  });

  app.put(`${approvalPath}/:approvalId/review`, { bodyLimit: 2048 }, async (request, reply) => {
    const saved = await savedApproval(request, reply);
    if (!saved) return;
    const original = saved.record.draft?.selection;
    if (!original) return unavailable(reply);
    const input = RoundSummaryDraftReviewInputSchema.parse(request.body);
    try {
      materializeRoundSummaryDraftReview(input, original, saved.bound);
    } catch (error) {
      if (error instanceof RoundSummaryUnsupportedEvidenceError)
        return failure(
          reply,
          422,
          "VALIDATION_ERROR",
          "Check the selected evidence and visible rows",
        );
      throw error;
    }

    const result = await approvals.saveDraftReview({ ...saved.scope, now: new Date() }, input);
    if (!result) return missingDraftReview(reply);
    if (result.status === "conflict")
      return failure(
        reply,
        409,
        "REVIEW_REVISION_CHANGED",
        "The private review changed. Open the latest review before saving.",
      );
    if (!(await canReturnPrivateData(request, saved.context))) return unavailable(reply);
    // Recheck the approval against the retained source, then acknowledge this write's revision.
    const approval = await approvals.getApproval({ ...saved.scope, now: new Date() });
    if (!approval || !isCurrentApproval(approval, saved.bound)) return unavailable(reply);
    return draftReviewResponse({ approval, review: result.review }, saved.bound);
  });
}
