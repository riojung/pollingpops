import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  AuthoringContentHashSchema,
  RoundBriefCatalogRefsSchema,
  RoundBriefGenerationRequestFieldsSchema,
  RoundBriefGenerationSchema,
  RoundBriefHistorySchema,
  RoundBriefInputsSchema,
  RoundBriefJobErrorCodeSchema,
  ideaBoardBriefProposalRevision,
  isSourceIdeaBoardBriefTurn,
  isSourcePresentationBriefTurn,
  isSourceSurveyBriefTurn,
  presentationBriefProposalRevision,
  roundBriefGenerationMatchesInput,
  roundBriefPrivateTemplateTurnAllowed,
  surveyBriefProposalRevision,
  type Plan,
  type ProductFeaturePolicy,
  type ProductFeatureRules,
  type RoundBriefCatalogRefs,
  type RoundBriefGeneration,
  type RoundBriefGenerationRequest,
  type RoundBriefHistory,
  type RoundBriefInputs,
  type RoundBriefJobErrorCode,
  type SourceIdeaBoardBriefProposal,
  type SourceSurveyBriefProposal,
} from "@openround/contracts";
import type { PoolClient } from "pg";
import { memoryActiveAuthoringAiCloudRevision } from "./authoring-ai-cloud-settings.js";
import { upcastRoundDraft } from "./artifact-schemas.js";
import {
  memoryAuthoringProviderApproved,
  readMemoryRoundBriefDispatchState,
  readPostgresRoundBriefDispatchState,
  roundBriefDispatchAvailableSql,
  roundBriefDispatchSessionSql,
  roundBriefPresentationAvailableSql,
  type AuthoringAiDeployment,
} from "./authoring-ai-registry.js";
import { summarizeAuthoringAiQueue } from "./authoring-ai-queue.js";
import {
  MemoryRepository,
  type MemoryRepositoryLifecycleContext,
  type MemoryRepositoryLifecycleExtension,
} from "./memory.js";
import { getMemoryPlatformRepository, type MemoryPlatformStore } from "./platform-memory.js";
import { PostgresPlatformStore } from "./platform-postgres.js";
import { PlatformService } from "./platform-service.js";
import type { OrganizationRecord, OrganizationWorkspaceRecord } from "./platform-types.js";
import { PostgresRepository } from "./postgres.js";
import {
  PresentationCreationError,
  type PresentationBriefProposalAccess,
} from "./presentation-types.js";
import {
  assertReviewedRoundBriefProposal,
  assertRoundBriefProposalDispatchAllowed,
  roundBriefExperiencesEnabledSql,
  roundBriefFeaturePolicyRevisionSql,
  roundBriefCatalogRoundDigest,
  roundBriefJobExtension,
  roundQuestionProposalRevision,
  type RoundBriefProposalReview,
} from "./round-brief-proposal.js";
import {
  RoundImportError,
  type RoundBriefProposalImport,
  type RoundImportIdentity,
} from "./round-imports.js";
import {
  AuthoringJobAdmissionDisabledError,
  AuthoringJobRequestConflictError,
  AuthoringJobUnavailableError,
  type Repository,
} from "./types.js";

export type { RoundBriefJobErrorCode } from "@openround/contracts";

export class RoundBriefRewriteParentUnavailableError extends Error {
  constructor() {
    super("The reviewed Round question proposal is unavailable");
    this.name = "RoundBriefRewriteParentUnavailableError";
  }
}

type CitedBriefProposalErrorCode =
  | "SOURCE_NOT_FOUND"
  | "SOURCE_CONFLICT"
  | "SOURCE_PAUSED"
  | "BRIEF_PROPOSAL_UNAVAILABLE"
  | "UNAVAILABLE";

export class SurveyBriefProposalError extends Error {
  constructor(readonly code: CitedBriefProposalErrorCode | "TEMPLATE_STRUCTURE_UNAVAILABLE") {
    super("The reviewed Survey proposal is unavailable");
    this.name = "SurveyBriefProposalError";
  }
}

export class IdeaBoardBriefProposalError extends Error {
  constructor(readonly code: CitedBriefProposalErrorCode | "TEMPLATE_SETTINGS_UNAVAILABLE") {
    super("The reviewed Idea Board proposal is unavailable");
    this.name = "IdeaBoardBriefProposalError";
  }
}

interface CitedBriefProposalAccess {
  workspaceId: string;
  actorId: string;
  sessionId: string;
  jobId: string;
  proposalRevision: string;
  now: Date;
  featurePolicyRevision: number;
}

export type IdeaBoardBriefProposalAccess = CitedBriefProposalAccess;

export interface SurveyBriefProposalAccess extends CitedBriefProposalAccess {
  questionIndices: number[];
}

export type RoundBriefJobPayload = Omit<RoundBriefGenerationRequest, "history"> & {
  history?: RoundBriefHistory;
  providerFingerprint?: string;
};

export interface RoundBriefJobIdentity {
  id: string;
  workspaceId: string;
  actorId: string;
}

type RequestIdentity = RoundBriefJobIdentity & { requestHash: string };

export interface AdmitRoundBriefJob extends RequestIdentity {
  sessionId: string;
  turnDigest: string;
  payload: RoundBriefJobPayload;
  historyExpiresAt: Date | null;
  createdAt: Date;
}

export interface RoundBriefJob extends Omit<AdmitRoundBriefJob, "payload"> {
  status: "pending" | "processing" | "ready" | "failed" | "expired" | "canceled";
  payload: RoundBriefJobPayload | null;
  output: RoundBriefGeneration | null;
  proposalReview?: RoundBriefProposalReview;
  errorCode: RoundBriefJobErrorCode | null;
  updatedAt: Date;
  expiresAt: Date;
  availableAt: Date;
  leaseToken: string | null;
  leaseUntil: Date | null;
}

export interface RoundBriefJobClaim extends RoundBriefJob {
  status: "processing";
  payload: RoundBriefJobPayload;
  leaseToken: string;
  leaseUntil: Date;
}

type CanceledRoundBriefRequest = Pick<RoundBriefJob, "id" | "expiresAt"> & {
  status: "canceled";
};

export type RoundBriefJobState = RoundBriefJob | CanceledRoundBriefRequest;

type CitedBriefPurpose = "survey" | "board";
type ReadyCitedBriefIdentity = RoundBriefJobIdentity & {
  sessionId: string;
  communityMode: boolean;
};
type CitedBriefFeatureCheck = (plan: Plan, rules: ProductFeatureRules) => boolean;
type ReadyCitedBriefAccess =
  { state: "readable"; job: RoundBriefJob } | { state: "missing" | "denied" | "paused" };

function citedBriefJobAtReadTime(job: RoundBriefJob, now: Date): RoundBriefJob {
  if (job.expiresAt > now || job.status === "expired") return job;
  // A read-only snapshot can cross expiry before routine cleanup clears the result.
  return { ...job, status: "expired", output: null, errorCode: null, proposalReview: undefined };
}

type RoundBriefDispatchGrant = {
  expiresAt: Date;
  checkedAt: Date;
  checkStartedAt: number;
};
type RoundBriefDispatchApproval = {
  featurePolicyRevision: number;
  catalog?: RoundBriefInputs;
  provider?: AuthoringAiDeployment;
  managedRevision?: number;
};

export interface RoundBriefJobRepository {
  admit(
    input: AdmitRoundBriefJob,
    since: Date,
    monthlyLimit: number | null,
  ): Promise<{ job: RoundBriefJobState; created: boolean } | null>;
  recover(input: RequestIdentity, now: Date): Promise<RoundBriefJobState | null>;
  get(identity: RoundBriefJobIdentity, now: Date): Promise<RoundBriefJobState | null>;
  readReadySurvey(
    identity: ReadyCitedBriefIdentity,
    hasFeatures: CitedBriefFeatureCheck,
  ): Promise<ReadyCitedBriefAccess>;
  readReadyCitedProposal(
    identity: ReadyCitedBriefIdentity & { purpose: CitedBriefPurpose },
    hasFeatures: CitedBriefFeatureCheck,
  ): Promise<ReadyCitedBriefAccess>;
  cancel(identity: RoundBriefJobIdentity, now: Date): Promise<RoundBriefJobState | null>;
  claim(now: Date, leaseUntil: Date): Promise<RoundBriefJobClaim | null>;
  isClaimCurrent(claim: RoundBriefJobClaim, now: Date): Promise<boolean>;
  beginDispatch(
    claim: RoundBriefJobClaim,
    currentTime: () => Date,
    approval: RoundBriefDispatchApproval,
  ): Promise<RoundBriefDispatchGrant | null>;
  complete(
    claim: RoundBriefJobClaim,
    output: RoundBriefGeneration,
    now: Date,
    catalog?: RoundBriefInputs,
    featurePolicyRevision?: number,
  ): Promise<boolean>;
  fail(claim: RoundBriefJobClaim, errorCode: RoundBriefJobErrorCode, now: Date): Promise<boolean>;
  requeueUnsent(claim: RoundBriefJobClaim, availableAt: Date, now: Date): Promise<boolean>;
  expire(now: Date): Promise<number>;
}

const ttlMs = 10 * 60_000;
const payloadSchema = RoundBriefGenerationRequestFieldsSchema.omit({ history: true }).extend({
  history: RoundBriefHistorySchema.optional(),
  providerFingerprint: AuthoringContentHashSchema.optional(),
});

function validateAdmission(input: AdmitRoundBriefJob): RoundBriefJobPayload {
  const payload = payloadSchema.parse(input.payload);
  const { requestHash, turnDigest, historyExpiresAt, createdAt } = input;
  const { history, questionBrief, questionRewrite, presentationBrief, surveyBrief, boardBrief } =
    payload;
  if (
    !/^[a-f0-9]{64}$/u.test(requestHash) ||
    !/^[a-f0-9]{64}$/u.test(turnDigest) ||
    !Number.isFinite(createdAt.getTime()) ||
    Boolean(historyExpiresAt) !== Boolean(history || questionRewrite) ||
    !roundBriefPrivateTemplateTurnAllowed(payload) ||
    (payload.briefOnly && !presentationBrief && !surveyBrief && !boardBrief) ||
    ((payload.presentationInteractions ||
      payload.presentationLength ||
      payload.presentationChartSourceIds ||
      payload.presentationDiagramSourceIds) &&
      !presentationBrief) ||
    (presentationBrief && !isSourcePresentationBriefTurn(payload)) ||
    (surveyBrief && !isSourceSurveyBriefTurn(payload)) ||
    (boardBrief && !isSourceIdeaBoardBriefTurn(payload)) ||
    (questionRewrite &&
      (history ||
        questionBrief?.language !== payload.language ||
        questionRewrite.parentJobId === input.id ||
        (questionRewrite.currentRevision &&
          questionRewrite.currentRevision.questionId !== questionRewrite.questionId))) ||
    (historyExpiresAt &&
      (!Number.isFinite(historyExpiresAt.getTime()) || historyExpiresAt <= createdAt))
  )
    throw new AuthoringJobRequestConflictError();
  return payload;
}

function matchRequest(input: RequestIdentity, prior: RoundBriefJob | null, now: Date) {
  if (!prior || prior.expiresAt <= now) throw new AuthoringJobUnavailableError();
  if (prior.actorId !== input.actorId || prior.requestHash !== input.requestHash)
    throw new AuthoringJobRequestConflictError();
  return prior;
}

function validateResult(
  payload: RoundBriefJobPayload,
  output: RoundBriefGeneration,
  catalog?: RoundBriefInputs,
) {
  const parsed = RoundBriefGenerationSchema.parse(output);
  const needsCatalog =
    payload.presentationBrief ||
    payload.surveyBrief ||
    payload.boardBrief ||
    payload.catalog?.privateTemplate;
  const proposalCatalog = needsCatalog ? catalog : undefined;
  if (
    (needsCatalog && !matchesCatalogRefs(payload.catalog, proposalCatalog)) ||
    !roundBriefGenerationMatchesInput(parsed, payload, proposalCatalog)
  )
    throw new AuthoringJobRequestConflictError();
  return parsed;
}

function proposalReview(output: RoundBriefGeneration, payload: RoundBriefJobPayload) {
  if (
    !output.proposal &&
    !output.surveyProposal &&
    !output.boardProposal &&
    !(output.questionRewrite && payload.catalog?.privateTemplate)
  )
    return undefined;
  return payload.catalog ? { catalog: payload.catalog } : {};
}

function reviewedSurveyBrief(
  job: Pick<RoundBriefJob, "status" | "output" | "proposalReview">,
  input: SurveyBriefProposalAccess,
) {
  if (job.status === "expired" || job.status === "canceled")
    throw new SurveyBriefProposalError("BRIEF_PROPOSAL_UNAVAILABLE");
  const parsed = RoundBriefGenerationSchema.safeParse(job.output);
  const proposal = parsed.success ? parsed.data.surveyProposal : undefined;
  const catalog = RoundBriefCatalogRefsSchema.optional().safeParse(job.proposalReview?.catalog);
  if (
    job.status !== "ready" ||
    !parsed.success ||
    !proposal ||
    !job.proposalReview ||
    !catalog.success ||
    parsed.data.proposal ||
    parsed.data.questionRewrite ||
    parsed.data.presentationProposal ||
    parsed.data.boardProposal ||
    parsed.data.summary.length ||
    surveyBriefProposalRevision(proposal) !== input.proposalRevision ||
    !input.questionIndices.length ||
    new Set(input.questionIndices).size !== input.questionIndices.length ||
    input.questionIndices.some((index) => !Number.isInteger(index) || !proposal.questions[index])
  )
    throw new SurveyBriefProposalError("SOURCE_CONFLICT");
  return { brief: parsed.data.brief, proposal, catalog: catalog.data };
}

function reviewedIdeaBoardBrief(
  job: Pick<RoundBriefJob, "status" | "output" | "proposalReview">,
  input: IdeaBoardBriefProposalAccess,
) {
  if (job.status === "expired" || job.status === "canceled")
    throw new IdeaBoardBriefProposalError("BRIEF_PROPOSAL_UNAVAILABLE");
  const parsed = RoundBriefGenerationSchema.safeParse(job.output);
  const proposal = parsed.success ? parsed.data.boardProposal : undefined;
  const catalog = RoundBriefCatalogRefsSchema.optional().safeParse(job.proposalReview?.catalog);
  if (
    job.status !== "ready" ||
    !parsed.success ||
    !proposal ||
    !job.proposalReview ||
    !catalog.success ||
    parsed.data.proposal ||
    parsed.data.questionRewrite ||
    parsed.data.presentationProposal ||
    parsed.data.surveyProposal ||
    parsed.data.summary.length ||
    ideaBoardBriefProposalRevision(proposal) !== input.proposalRevision
  )
    throw new IdeaBoardBriefProposalError("SOURCE_CONFLICT");
  return { brief: parsed.data.brief, proposal, catalog: catalog.data };
}

export function assertSurveyBriefCreationUnexpired(
  { expiresAt, sessionExpiresAt }: { expiresAt: Date; sessionExpiresAt: Date },
  now: Date,
) {
  if (sessionExpiresAt <= now) throw new SurveyBriefProposalError("SOURCE_NOT_FOUND");
  if (expiresAt <= now) throw new SurveyBriefProposalError("BRIEF_PROPOSAL_UNAVAILABLE");
}

export function assertIdeaBoardBriefCreationUnexpired(
  { expiresAt, sessionExpiresAt }: { expiresAt: Date; sessionExpiresAt: Date },
  now: Date,
) {
  if (sessionExpiresAt <= now) throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
  if (expiresAt <= now) throw new IdeaBoardBriefProposalError("BRIEF_PROPOSAL_UNAVAILABLE");
}

function assertCitedBriefDispatchAllowed(
  state: ReturnType<typeof readMemoryRoundBriefDispatchState>,
  currentFeatureRevision: number,
  expectedFeatureRevision: number,
  ProposalError: typeof SurveyBriefProposalError | typeof IdeaBoardBriefProposalError,
) {
  if (state === "identity_changed") throw new ProposalError("SOURCE_NOT_FOUND");
  if (state === "paused") throw new ProposalError("SOURCE_PAUSED");
  if (state === "unavailable" || currentFeatureRevision !== expectedFeatureRevision)
    throw new ProposalError("UNAVAILABLE");
}

function reviewedPresentationBrief(
  job: Pick<RoundBriefJob, "status"> & { output: unknown },
  input: PresentationBriefProposalAccess,
) {
  if (job.status === "expired" || job.status === "canceled")
    throw new PresentationCreationError("BRIEF_PROPOSAL_UNAVAILABLE");
  const { chartSlideIndex, diagramSlideIndex } = input;
  const parsed = RoundBriefGenerationSchema.safeParse(job.output);
  const proposal = parsed.success ? parsed.data.presentationProposal : undefined;
  if (
    job.status !== "ready" ||
    !parsed.success ||
    !proposal ||
    parsed.data.proposal ||
    parsed.data.questionRewrite ||
    parsed.data.summary.length ||
    presentationBriefProposalRevision(proposal) !== input.proposalRevision ||
    input.slideIndices.some((index) => !proposal.slides[index]) ||
    input.interactionIndices?.some((index) => !proposal.slides[index]?.interaction) ||
    (chartSlideIndex !== undefined &&
      (!input.slideIndices.includes(chartSlideIndex) ||
        !proposal.slides[chartSlideIndex]?.chart)) ||
    (diagramSlideIndex !== undefined &&
      (!input.slideIndices.includes(diagramSlideIndex) ||
        !proposal.slides[diagramSlideIndex]?.diagram))
  )
    throw new PresentationCreationError("SOURCE_CONFLICT");
  return { brief: parsed.data.brief, proposal };
}

export function assertPresentationBriefCreationUnexpired(
  { expiresAt, sessionExpiresAt }: { expiresAt: Date; sessionExpiresAt: Date },
  now: Date,
) {
  if (sessionExpiresAt <= now) throw new PresentationCreationError("SOURCE_NOT_FOUND");
  if (expiresAt <= now) throw new PresentationCreationError("BRIEF_PROPOSAL_UNAVAILABLE");
}

function assertPresentationBriefDispatchAllowed(
  state: ReturnType<typeof readMemoryRoundBriefDispatchState>,
  currentFeatureRevision: number,
  expectedFeatureRevision: number | undefined,
) {
  if (state === "identity_changed") throw new PresentationCreationError("SOURCE_NOT_FOUND");
  if (state === "paused") throw new PresentationCreationError("SOURCE_PAUSED");
  if (
    state === "unavailable" ||
    (expectedFeatureRevision !== undefined && currentFeatureRevision !== expectedFeatureRevision)
  )
    throw new PresentationCreationError("UNAVAILABLE");
}

type RoundBriefRewriteParent = Pick<RoundBriefJob, "expiresAt" | "output"> & {
  proposalReview?: RoundBriefProposalReview | null;
};

function matchesRewriteParent(
  { questionBrief, questionRewrite, catalog }: RoundBriefJobPayload,
  historyExpiresAt: Date | null,
  parent: RoundBriefRewriteParent | undefined,
) {
  if (!questionRewrite || !parent?.proposalReview || !parent.output?.proposal) return false;
  const { brief, proposal } = parent.output;
  return (
    historyExpiresAt?.getTime() === parent.expiresAt.getTime() &&
    isDeepStrictEqual(questionBrief, brief) &&
    isDeepStrictEqual(catalog?.privateTemplate, parent.proposalReview.catalog?.privateTemplate) &&
    roundQuestionProposalRevision(proposal) === questionRewrite.proposalRevision &&
    proposal.draft.questions.some(({ id }) => id === questionRewrite.questionId)
  );
}

function matchesCatalogRefs(pins: RoundBriefJobPayload["catalog"], catalog?: RoundBriefInputs) {
  if (!pins || !catalog) return pins === catalog;
  return (
    isDeepStrictEqual(pins.round, catalog.round?.ref) &&
    isDeepStrictEqual(pins.starter, catalog.starter?.ref) &&
    isDeepStrictEqual(pins.privateTemplate, catalog.privateTemplate?.ref) &&
    RoundBriefInputsSchema.safeParse(catalog).success
  );
}

function matchesCatalogRoundText(
  round: NonNullable<RoundBriefInputs["round"]>,
  draft: unknown,
  schemaVersion: unknown,
) {
  const { title, description } = upcastRoundDraft(draft, schemaVersion);
  return title === round.title && description === round.description;
}

type JobRow = RoundBriefJob & {
  dispatchStarted: boolean;
  presentation: boolean;
  survey: boolean;
  board: boolean;
};
type TerminalStatus = "ready" | "failed" | "expired" | "canceled";
type TerminalResult =
  | { status: "ready"; output: RoundBriefGeneration; proposalReview?: RoundBriefProposalReview }
  | { status: "failed"; errorCode: RoundBriefJobErrorCode }
  | { status: "expired" | "canceled" };

function settle(job: JobRow, result: TerminalResult, now: Date) {
  job.status = result.status;
  job.errorCode = result.status === "failed" ? result.errorCode : null;
  job.output = result.status === "ready" ? result.output : null;
  if (result.status === "ready" && result.proposalReview)
    job.proposalReview = result.proposalReview;
  else delete job.proposalReview;
  job.payload = null;
  job.historyExpiresAt = null;
  job.leaseToken = null;
  job.leaseUntil = null;
  job.dispatchStarted = false;
  job.updatedAt = new Date(Math.max(job.updatedAt.getTime(), now.getTime()));
}

function asClaim(job: RoundBriefJob | undefined): RoundBriefJobClaim | null {
  if (job?.status !== "processing" || !job.payload || !job.leaseToken || !job.leaseUntil)
    return null;
  return {
    ...job,
    status: "processing",
    payload: job.payload,
    leaseToken: job.leaseToken,
    leaseUntil: job.leaseUntil,
  };
}

const rowKey = ({ workspaceId, id }: Pick<RoundBriefJobIdentity, "workspaceId" | "id">) =>
  `${workspaceId}:${id}`;
const cancellationKey = (identity: RoundBriefJobIdentity) =>
  `${rowKey(identity)}:${identity.actorId}`;
const interrupted = { status: "failed", errorCode: "ROUND_BRIEF_GENERATION_FAILED" } as const;

class MemoryRoundBriefJobs implements RoundBriefJobRepository, MemoryRepositoryLifecycleExtension {
  readonly authoringAiOperation = "round_brief" as const;
  private readonly rows = new Map<string, JobRow>();
  private readonly cancellations = new Map<
    string,
    RoundBriefJobIdentity & CanceledRoundBriefRequest
  >();
  private readonly memoryStore: MemoryPlatformStore;
  constructor(private readonly repository: MemoryRepository) {
    this.memoryStore = getMemoryPlatformRepository(repository).memoryStore;
  }

  readPresentationBriefForCreation(input: PresentationBriefProposalAccess) {
    const { workspaceId, jobId, actorId, sessionId } = input;
    const now = new Date(Math.max(input.now.getTime(), Date.now()));
    const session = this.repository.getCreatorSessionContextById(sessionId, now);
    if (!session) throw new PresentationCreationError("SOURCE_NOT_FOUND");
    const state = readMemoryRoundBriefDispatchState(this.memoryStore, session.creator, {
      ...input,
      now,
      presentation: true,
    });
    const revision = this.memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
    assertPresentationBriefDispatchAllowed(
      state,
      revision?.revision ?? 0,
      input.featurePolicyRevision,
    );
    const job = this.rows.get(rowKey({ workspaceId, id: jobId }));
    if (!job?.presentation || job.actorId !== actorId)
      throw new PresentationCreationError("BRIEF_PROPOSAL_UNAVAILABLE");
    if (job.sessionId !== sessionId) throw new PresentationCreationError("SOURCE_NOT_FOUND");
    const expiry = {
      expiresAt: job.expiresAt,
      sessionExpiresAt: new Date(
        Math.min(session.expiresAt.getTime(), session.idleExpiresAt.getTime()),
      ),
    };
    assertPresentationBriefCreationUnexpired(expiry, now);
    return { ...reviewedPresentationBrief(job, input), ...expiry, now };
  }

  private citedBriefCreationJob(input: CitedBriefProposalAccess, purpose: CitedBriefPurpose) {
    const { workspaceId, jobId, actorId, sessionId } = input;
    const ProposalError =
      purpose === "survey" ? SurveyBriefProposalError : IdeaBoardBriefProposalError;
    const now = new Date(Math.max(input.now.getTime(), Date.now()));
    const session = this.repository.getCreatorSessionContextById(sessionId, now);
    if (!session) throw new ProposalError("SOURCE_NOT_FOUND");
    const state = readMemoryRoundBriefDispatchState(this.memoryStore, session.creator, {
      ...input,
      now,
    });
    const revision = this.memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
    assertCitedBriefDispatchAllowed(
      state,
      revision?.revision ?? 0,
      input.featurePolicyRevision,
      ProposalError,
    );
    const job = this.rows.get(rowKey({ workspaceId, id: jobId }));
    if (!job?.[purpose] || job.actorId !== actorId)
      throw new ProposalError("BRIEF_PROPOSAL_UNAVAILABLE");
    if (job.sessionId !== sessionId) throw new ProposalError("SOURCE_NOT_FOUND");
    const expiry = {
      expiresAt: job.expiresAt,
      sessionExpiresAt: new Date(
        Math.min(session.expiresAt.getTime(), session.idleExpiresAt.getTime()),
      ),
    };
    const assertUnexpired =
      purpose === "survey"
        ? assertSurveyBriefCreationUnexpired
        : assertIdeaBoardBriefCreationUnexpired;
    assertUnexpired(expiry, now);
    return { job, expiry, now };
  }

  readSurveyBriefForCreation(input: SurveyBriefProposalAccess) {
    const { job, expiry, now } = this.citedBriefCreationJob(input, "survey");
    const reviewed = reviewedSurveyBrief(job, input);
    if (!this.matchesLiveCitedRound(input.workspaceId, reviewed.catalog?.round))
      throw new SurveyBriefProposalError("SOURCE_CONFLICT");
    return { ...reviewed, ...expiry, now };
  }

  readIdeaBoardBriefForCreation(input: IdeaBoardBriefProposalAccess) {
    const { job, expiry, now } = this.citedBriefCreationJob(input, "board");
    const reviewed = reviewedIdeaBoardBrief(job, input);
    if (!this.matchesLiveCitedRound(input.workspaceId, reviewed.catalog?.round))
      throw new IdeaBoardBriefProposalError("SOURCE_CONFLICT");
    return { ...reviewed, ...expiry, now };
  }

  private matchesLiveCitedRound(workspaceId: string, round?: RoundBriefCatalogRefs["round"]) {
    if (!round) return true;
    const quiz = this.repository.quizzes.get(round.id);
    return Boolean(
      quiz &&
      quiz.workspaceId === workspaceId &&
      quiz.status !== "archived" &&
      (quiz.draftRevision ?? 0) === round.revision &&
      roundBriefCatalogRoundDigest(workspaceId, round, quiz.draft) === round.digest,
    );
  }

  assertRoundBriefProposal(identity: RoundImportIdentity, review: RoundBriefProposalImport) {
    const now = new Date();
    const job = this.rows.get(rowKey({ workspaceId: identity.workspaceId, id: review.jobId }));
    if (
      job?.status !== "ready" ||
      job.expiresAt <= now ||
      job.actorId !== identity.actorId ||
      job.sessionId !== review.sessionId
    )
      throw new RoundImportError("ROUND_PROPOSAL_UNAVAILABLE");
    const { catalog } = assertReviewedRoundBriefProposal(job, review.proposalRevision);
    const pin = catalog?.privateTemplate;
    if (pin && !this.repository.readPrivateRoundTemplateSeed(identity, pin))
      throw new RoundImportError("ROUND_PROPOSAL_UNAVAILABLE");
    const round = catalog?.round;
    if (round) {
      const quiz = this.repository.quizzes.get(round.id);
      if (
        !quiz ||
        quiz.workspaceId !== identity.workspaceId ||
        quiz.status === "archived" ||
        (quiz.draftRevision ?? 0) !== round.revision
      )
        throw new RoundImportError("ROUND_PROPOSAL_UNAVAILABLE");
    }
    assertRoundBriefProposalDispatchAllowed(this.dispatchState(job, now));
    if (pin) {
      const policy = this.memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
      if (
        (policy?.revision ?? 0) !== review.featurePolicyRevision ||
        (pin.mode !== "structure" && !this.repository.operationalFeatures.roundExperiences)
      )
        throw new RoundImportError("ROUND_PROPOSAL_ACCESS_DENIED");
    }
  }

  private dispatchState(
    { sessionId, actorId, workspaceId, payload }: AdmitRoundBriefJob | JobRow,
    now: Date,
  ) {
    const creator = this.repository.getCreatorBySessionId(sessionId, now);
    return readMemoryRoundBriefDispatchState(this.memoryStore, creator, {
      actorId,
      workspaceId,
      now,
      presentation: Boolean(payload?.presentationBrief),
    });
  }

  private available(workspaceId: string) {
    return (
      this.repository.workspaces.has(workspaceId) &&
      !this.repository.workspaceMediaDeletionClaims.has(workspaceId)
    );
  }

  private canAccess({ workspaceId, actorId }: RoundBriefJobIdentity) {
    const actor = this.repository.users.get(actorId);
    const member = this.repository.workspaceMembers.get(`${workspaceId}:${actorId}`);
    return (
      this.available(workspaceId) &&
      actor &&
      !actor.deletedAt &&
      (member?.role === "owner" || member?.role === "editor")
    );
  }

  private hasReceipt({ workspaceId, id }: RoundBriefJobIdentity) {
    return this.repository.authoringAdmissions.has(`${workspaceId}:round_brief:${id}`);
  }

  private cancellation(
    identity: RoundBriefJobIdentity,
    now: Date,
  ): CanceledRoundBriefRequest | null {
    const entry = this.cancellations.get(cancellationKey(identity));
    return entry && entry.expiresAt > now
      ? { id: entry.id, status: entry.status, expiresAt: new Date(entry.expiresAt) }
      : null;
  }

  private recoverRow(input: RequestIdentity, now: Date) {
    const prior = this.rows.get(rowKey(input));
    return prior || this.hasReceipt(input)
      ? structuredClone(matchRequest(input, prior ?? null, now))
      : this.cancellation(input, now);
  }

  async recover(input: RequestIdentity, now: Date) {
    if (!this.canAccess(input)) throw new AuthoringJobUnavailableError();
    return this.recoverRow(input, now);
  }

  async admit(input: AdmitRoundBriefJob, since: Date, monthlyLimit: number | null) {
    return this.memoryStore.transaction(`workspace:${input.workspaceId}`, async () => {
      // The store can wait past the original proposal's expiry.
      const createdAt = input.payload.questionRewrite
        ? new Date(Math.max(input.createdAt.getTime(), Date.now()))
        : input.createdAt;
      if (!this.canAccess(input)) throw new AuthoringJobUnavailableError();
      const prior = this.recoverRow(input, createdAt);
      if (prior) return { job: prior, created: false };
      const payload = validateAdmission(input);
      const dispatch = this.dispatchState(input, createdAt);
      if (dispatch === "identity_changed") throw new AuthoringJobUnavailableError();
      if (dispatch !== "allowed") throw new AuthoringJobAdmissionDisabledError();
      if (!this.hasLiveRewriteParent({ ...input, payload }, createdAt))
        throw new RoundBriefRewriteParentUnavailableError();
      if (
        monthlyLimit !== null &&
        this.repository.authoringUsageSince(input.workspaceId, since) >= monthlyLimit
      )
        return null;
      const job: JobRow = {
        id: input.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        sessionId: input.sessionId,
        requestHash: input.requestHash,
        turnDigest: input.turnDigest,
        historyExpiresAt: input.historyExpiresAt,
        createdAt,
        payload,
        status: "pending",
        output: null,
        errorCode: null,
        updatedAt: createdAt,
        availableAt: createdAt,
        expiresAt: new Date(createdAt.getTime() + ttlMs),
        leaseToken: null,
        leaseUntil: null,
        dispatchStarted: false,
        presentation: Boolean(payload.presentationBrief),
        survey: Boolean(payload.surveyBrief),
        board: Boolean(payload.boardBrief),
      };
      this.rows.set(rowKey(input), structuredClone(job));
      this.repository.recordAuthoringAdmission(
        "round_brief",
        input.workspaceId,
        input.id,
        createdAt,
      );
      return { job: structuredClone(job), created: true };
    });
  }

  private resolve(identity: RoundBriefJobIdentity, now: Date, cancel: boolean) {
    const job = this.rows.get(rowKey(identity));
    if (job?.actorId !== identity.actorId) return null;
    if (job.expiresAt <= now && job.status !== "expired") settle(job, { status: "expired" }, now);
    else if (cancel && job.status !== "expired" && job.status !== "canceled")
      settle(job, { status: "canceled" }, now);
    return structuredClone(job);
  }

  async get(identity: RoundBriefJobIdentity, now: Date) {
    if (!this.canAccess(identity)) return null;
    return this.resolve(identity, now, false) ?? this.cancellation(identity, now);
  }

  readReadySurvey(input: ReadyCitedBriefIdentity, hasFeatures: CitedBriefFeatureCheck) {
    return this.readReadyCitedProposal({ ...input, purpose: "survey" }, hasFeatures);
  }

  readReadyCitedProposal(
    input: ReadyCitedBriefIdentity & { purpose: CitedBriefPurpose },
    hasFeatures: CitedBriefFeatureCheck,
  ) {
    return this.memoryStore.read((): ReadyCitedBriefAccess => {
      // All reads and the final projection happen synchronously after any platform write.
      const now = new Date();
      const job = this.rows.get(rowKey(input));
      const creator = this.repository.getCreatorBySessionId(input.sessionId, now);
      const dispatch = readMemoryRoundBriefDispatchState(this.memoryStore, creator, {
        ...input,
        now,
      });
      if (
        !creator ||
        dispatch === "identity_changed" ||
        !job?.[input.purpose] ||
        job.actorId !== input.actorId ||
        job.sessionId !== input.sessionId
      )
        return { state: "missing" };
      if (dispatch === "unavailable" || !this.canAccess(input)) return { state: "denied" };
      const workspace = this.memoryStore.getSync<OrganizationWorkspaceRecord>(
        "workspace",
        input.workspaceId,
      );
      const organization =
        workspace &&
        this.memoryStore.getSync<OrganizationRecord>("organization", workspace.organizationId);
      if (
        !input.communityMode &&
        organization?.licenseUnit === "user" &&
        !getMemoryPlatformRepository(this.repository).workspaceHasLicenseSync(
          organization,
          input.workspaceId,
          now,
        )
      )
        return { state: "denied" };
      const policy = this.memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
      if (!hasFeatures(input.communityMode ? "team" : creator.plan, policy?.features ?? {}))
        return { state: "denied" };
      const current = citedBriefJobAtReadTime(job, now);
      if (current.status !== "ready") return { state: "readable", job: structuredClone(current) };
      const proposal =
        input.purpose === "survey" ? current.output?.surveyProposal : current.output?.boardProposal;
      if (!proposal || !current.proposalReview) return { state: "missing" };
      const catalog = RoundBriefCatalogRefsSchema.optional().safeParse(
        current.proposalReview.catalog,
      );
      if (!catalog.success || !this.matchesLiveCitedRound(input.workspaceId, catalog.data?.round))
        return { state: "missing" };
      return dispatch === "paused"
        ? { state: "paused" }
        : { state: "readable", job: structuredClone(current) };
    });
  }

  async cancel(identity: RoundBriefJobIdentity, now: Date) {
    return this.memoryStore.transaction(`workspace:${identity.workspaceId}`, async () => {
      if (!this.canAccess(identity)) return null;
      const existing = this.resolve(identity, now, true) ?? this.cancellation(identity, now);
      if (existing || this.hasReceipt(identity)) return existing;
      this.cancellations.set(cancellationKey(identity), {
        ...identity,
        status: "canceled",
        expiresAt: new Date(now.getTime() + ttlMs),
      });
      return this.cancellation(identity, now);
    });
  }

  async claim(now: Date, leaseUntil: Date) {
    if (!(leaseUntil > now)) return null;
    let next: JobRow | undefined;
    for (const job of this.rows.values()) {
      if (!this.available(job.workspaceId) || job.expiresAt <= now || job.availableAt > now)
        continue;
      if (job.status === "processing" && job.leaseUntil! <= now && job.dispatchStarted) {
        settle(job, interrupted, now);
        continue;
      }
      if (job.status !== "pending" && !(job.status === "processing" && job.leaseUntil! <= now))
        continue;
      if (!next || job.availableAt < next.availableAt) next = job;
    }
    if (!next) return null;
    next.status = "processing";
    next.leaseToken = randomUUID();
    next.leaseUntil = new Date(Math.min(leaseUntil.getTime(), next.expiresAt.getTime()));
    next.updatedAt = new Date(now);
    return asClaim(structuredClone(next));
  }

  private current(claim: RoundBriefJobClaim, now: Date) {
    const job = this.rows.get(rowKey(claim));
    return job?.status === "processing" &&
      job.actorId === claim.actorId &&
      job.leaseToken === claim.leaseToken &&
      job.leaseUntil! > now &&
      job.expiresAt > now &&
      job.updatedAt <= now &&
      this.available(job.workspaceId)
      ? job
      : null;
  }

  async isClaimCurrent(claim: RoundBriefJobClaim, now: Date) {
    return Boolean(this.current(claim, now));
  }

  private hasLiveRewriteParent(
    {
      payload,
      historyExpiresAt,
      workspaceId,
      actorId,
      sessionId,
    }: Pick<
      RoundBriefJob,
      "payload" | "historyExpiresAt" | "workspaceId" | "actorId" | "sessionId"
    >,
    now: Date,
  ) {
    if (!payload?.questionRewrite) return true;
    const { parentJobId } = payload.questionRewrite;
    const parent = this.rows.get(rowKey({ workspaceId, id: parentJobId }));
    return (
      parent?.status === "ready" &&
      parent.expiresAt > now &&
      parent.actorId === actorId &&
      parent.sessionId === sessionId &&
      matchesRewriteParent(payload, historyExpiresAt, parent)
    );
  }

  async beginDispatch(
    claim: RoundBriefJobClaim,
    currentTime: () => Date,
    { featurePolicyRevision, catalog, provider, managedRevision }: RoundBriefDispatchApproval,
  ) {
    return this.memoryStore.read(() => {
      const checkStartedAt = performance.now();
      const now = currentTime();
      const job = this.current(claim, now);
      if (!job || job.dispatchStarted || (job.historyExpiresAt && job.historyExpiresAt <= now))
        return null;
      const session = this.repository.getCreatorSessionContextById(job.sessionId, now);
      if (
        !session ||
        readMemoryRoundBriefDispatchState(this.memoryStore, session.creator, {
          ...job,
          now,
          presentation: Boolean(job.payload?.presentationBrief),
        }) !== "allowed"
      )
        return null;
      const policy = this.memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
      if ((policy?.revision ?? 0) !== featurePolicyRevision) return null;
      if (!job.payload || !matchesCatalogRefs(job.payload.catalog, catalog)) return null;
      if (
        job.payload.providerFingerprint !== provider?.fingerprint ||
        (provider && !memoryAuthoringProviderApproved(this.memoryStore, provider, "round_brief")) ||
        (managedRevision !== undefined && !provider) ||
        memoryActiveAuthoringAiCloudRevision(this.memoryStore) !== (managedRevision ?? null)
      )
        return null;
      if (!this.hasLiveRewriteParent(job, now)) return null;
      const pin = job.payload.catalog?.privateTemplate;
      if (
        pin &&
        ((pin.mode !== "structure" && !this.repository.operationalFeatures.roundExperiences) ||
          !isDeepStrictEqual(
            this.repository.readPrivateRoundTemplateSeed(job, pin),
            catalog?.privateTemplate,
          ))
      )
        return null;
      const round = catalog?.round;
      if (round) {
        const quiz = this.repository.quizzes.get(round.ref.id);
        if (
          !quiz ||
          quiz.workspaceId !== job.workspaceId ||
          quiz.status === "archived" ||
          (quiz.draftRevision ?? 0) !== round.ref.revision ||
          !matchesCatalogRoundText(round, quiz.draft, quiz.draftSchemaVersion)
        )
          return null;
      }
      const expiresAt = new Date(
        Math.min(
          job.expiresAt.getTime(),
          job.leaseUntil!.getTime(),
          job.historyExpiresAt?.getTime() ?? Infinity,
          session.expiresAt.getTime(),
          session.idleExpiresAt.getTime(),
        ),
      );
      job.dispatchStarted = true;
      return { expiresAt, checkedAt: now, checkStartedAt };
    });
  }

  async complete(
    claim: RoundBriefJobClaim,
    output: RoundBriefGeneration,
    now: Date,
    catalog?: RoundBriefInputs,
    featurePolicyRevision?: number,
  ) {
    return this.memoryStore.read(() => {
      const completedAt = new Date(Math.max(now.getTime(), Date.now()));
      const job = this.current(claim, completedAt);
      if (
        !job?.dispatchStarted ||
        !job.payload ||
        (job.historyExpiresAt && job.historyExpiresAt <= completedAt) ||
        this.dispatchState(job, completedAt) !== "allowed" ||
        !this.hasLiveRewriteParent(job, completedAt)
      )
        return false;
      const pin = job.payload.catalog?.privateTemplate;
      const cited = job.survey || job.board;
      if (cited || pin) {
        const policy = this.memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
        if ((policy?.revision ?? 0) !== featurePolicyRevision) return false;
      }
      if (cited && !this.matchesLiveCitedRound(job.workspaceId, job.payload.catalog?.round))
        return false;
      if (
        pin &&
        ((pin.mode !== "structure" && !this.repository.operationalFeatures.roundExperiences) ||
          !isDeepStrictEqual(
            this.repository.readPrivateRoundTemplateSeed(job, pin),
            catalog?.privateTemplate,
          ))
      )
        return false;
      const parsed = validateResult(job.payload, output, catalog);
      settle(
        job,
        { status: "ready", output: parsed, proposalReview: proposalReview(parsed, job.payload) },
        completedAt,
      );
      return true;
    });
  }

  async fail(claim: RoundBriefJobClaim, errorCode: RoundBriefJobErrorCode, now: Date) {
    const job = this.current(claim, now);
    if (!job) return false;
    settle(
      job,
      { status: "failed", errorCode: RoundBriefJobErrorCodeSchema.parse(errorCode) },
      now,
    );
    return true;
  }

  async requeueUnsent(claim: RoundBriefJobClaim, availableAt: Date, now: Date) {
    const job = this.current(claim, now);
    if (!job || job.dispatchStarted || !(availableAt >= now)) return false;
    job.status = "pending";
    job.availableAt = new Date(availableAt);
    job.updatedAt = new Date(now);
    job.leaseToken = null;
    job.leaseUntil = null;
    return true;
  }

  async expire(now: Date) {
    for (const [key, cancellation] of this.cancellations)
      if (cancellation.expiresAt <= now) this.cancellations.delete(key);
    let count = 0;
    for (const [key, job] of this.rows) {
      if (job.expiresAt > now) continue;
      this.rows.delete(key);
      count += 1;
    }
    return count;
  }

  async purgeExpired(now: Date) {
    await this.expire(now);
    return [];
  }

  hasAuthoringAiExecutionJob(workspaceId: string, id: string, now: Date) {
    const job = this.rows.get(rowKey({ workspaceId, id }));
    return Boolean(
      job && job.expiresAt > now && (job.status === "pending" || job.status === "processing"),
    );
  }

  authoringAiQueueSummary(now: Date) {
    return summarizeAuthoringAiQueue(this.rows.values(), now, (job) => job);
  }

  beginWorkspaceErasure(workspaceId: string) {
    for (const [key, job] of this.rows) if (job.workspaceId === workspaceId) this.rows.delete(key);
    for (const [key, cancellation] of this.cancellations)
      if (cancellation.workspaceId === workspaceId) this.cancellations.delete(key);
  }

  deleteAccount({ userId, ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    for (const [key, job] of this.rows)
      if (job.actorId === userId || ownedWorkspaceIds.has(job.workspaceId)) this.rows.delete(key);
    for (const [key, cancellation] of this.cancellations)
      if (cancellation.actorId === userId || ownedWorkspaceIds.has(cancellation.workspaceId))
        this.cancellations.delete(key);
  }

  exportAccount() {
    return {};
  }
}

const jobColumns = `id, workspace_id AS "workspaceId", actor_id AS "actorId",
  session_id AS "sessionId", request_hash AS "requestHash", turn_digest AS "turnDigest",
  status, payload, output, proposal_review AS "proposalReview", error_code AS "errorCode",
  history_expires_at AS "historyExpiresAt", created_at AS "createdAt", updated_at AS "updatedAt",
  expires_at AS "expiresAt",
  coalesce(board_available_at, survey_available_at, presentation_available_at,
    rewrite_available_at, available_at) AS "availableAt",
  (survey_available_at IS NOT NULL) AS survey,
  (board_available_at IS NOT NULL) AS board,
  lease_token AS "leaseToken",
  lease_until AS "leaseUntil"`;
const availableWorkspace = `workspace.deletion_started_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id = workspace.id
  )`;
const actorAccess = `EXISTS (
  SELECT 1 FROM workspace_members member JOIN users actor ON actor.id = member.user_id
  JOIN workspaces workspace ON workspace.id = member.workspace_id
  WHERE member.workspace_id = $1 AND member.user_id = $3 AND member.role IN ('owner', 'editor')
    AND actor.deleted_at IS NULL AND ${availableWorkspace}
)`;
const leaseClaim = `job.workspace_id = $1 AND job.id = $2 AND job.actor_id = $3
  AND job.lease_token = $4 AND job.status = 'processing'`;
const leaseFenceAt = (now: string) => `${leaseClaim}
  AND job.expires_at > ${now} AND job.lease_until > ${now} AND job.updated_at <= ${now}
  AND EXISTS (SELECT 1 FROM workspaces workspace WHERE workspace.id = $1 AND ${availableWorkspace})`;
const leaseFence = leaseFenceAt("$5");
const dispatchAllowed = (presentation: boolean, now: string) => `EXISTS (
  SELECT 1 ${roundBriefDispatchSessionSql}
  WHERE session.id = job.session_id AND actor.id = job.actor_id AND workspace.id = job.workspace_id
    AND session.revoked_at IS NULL AND session.expires_at > ${now} AND session.idle_expires_at > ${now}
    AND membership.role IN ('owner', 'editor') AND ${roundBriefDispatchAvailableSql}
    ${presentation ? `AND ${roundBriefPresentationAvailableSql}` : ""}
)`;

const clearPrivateFields = `payload = NULL, history_expires_at = NULL,
  lease_token = NULL, lease_until = NULL, dispatch_started = false`;

const identityValues = ({ workspaceId, id, actorId }: RoundBriefJobIdentity) =>
  [workspaceId, id, actorId] as const;
const cancellationColumns = `id, 'canceled' AS status, expires_at AS "expiresAt"`;

type StoredRoundBriefProposalReview = RoundBriefProposalReview & {
  surveyProposal?: SourceSurveyBriefProposal;
  boardProposal?: SourceIdeaBoardBriefProposal;
};

type PostgresJobRow = Omit<RoundBriefJob, "proposalReview"> & {
  proposalReview: StoredRoundBriefProposalReview | null;
  survey: boolean;
  board: boolean;
};

function readStoredCitedOutput(
  output: RoundBriefGeneration | null,
  proposalReview: StoredRoundBriefProposalReview | null,
  purpose: CitedBriefPurpose,
) {
  const field = purpose === "survey" ? "surveyProposal" : "boardProposal";
  const proposal = proposalReview?.[field];
  if (!output || !proposal) return null;
  const parsed = RoundBriefGenerationSchema.safeParse({ ...output, [field]: proposal });
  return parsed.success ? parsed.data : null;
}

function unpackJob({ proposalReview, survey, board, ...job }: PostgresJobRow): RoundBriefJob {
  if (survey || board) {
    return {
      ...job,
      output: readStoredCitedOutput(job.output, proposalReview, board ? "board" : "survey"),
      ...(proposalReview && { proposalReview: { catalog: proposalReview.catalog } }),
    };
  }
  return proposalReview ? { ...job, proposalReview } : job;
}

async function citedCatalogRoundCurrent(
  client: PoolClient,
  workspaceId: string,
  round?: RoundBriefCatalogRefs["round"],
  mode: "lock" | "snapshot" = "lock",
) {
  if (!round) return true;
  const {
    rows: [quiz],
  } = await client.query<{ draft: unknown; draftSchemaVersion: number }>(
    `SELECT draft, draft_schema_version AS "draftSchemaVersion" FROM quizzes
     WHERE workspace_id = $1 AND id = $2 AND draft_revision = $3
       AND status IN ('draft', 'published') AND archived_at IS NULL
       ${mode === "lock" ? "FOR SHARE" : ""}`,
    [workspaceId, round.id, round.revision],
  );
  if (!quiz) return false;
  return (
    roundBriefCatalogRoundDigest(
      workspaceId,
      round,
      upcastRoundDraft(quiz.draft, quiz.draftSchemaVersion),
    ) === round.digest
  );
}

class PostgresRoundBriefJobs implements RoundBriefJobRepository {
  constructor(private readonly repository: PostgresRepository) {}

  private async cancellation(client: PoolClient, identity: RoundBriefJobIdentity, now: Date) {
    const {
      rows: [canceled],
    } = await client.query<CanceledRoundBriefRequest>(
      `SELECT ${cancellationColumns} FROM round_brief_cancellations
       WHERE workspace_id = $1 AND id = $2 AND actor_id = $3 AND expires_at > $4
         AND ${actorAccess}`,
      [...identityValues(identity), now],
    );
    return canceled ?? null;
  }

  private async lockJobScope(
    client: PoolClient,
    identity: RoundBriefJobIdentity,
    workspaceLock: "FOR NO KEY UPDATE" | "FOR SHARE" = "FOR NO KEY UPDATE",
  ) {
    // Account erasure locks the actor. Workspace erasure locks the workspace before job rows.
    const actor = await client.query(
      "SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL FOR SHARE",
      [identity.actorId],
    );
    if (!actor.rowCount) return false;
    const workspace = await client.query(
      `SELECT id FROM workspaces workspace WHERE id = $1 AND ${availableWorkspace} ${workspaceLock}`,
      [identity.workspaceId],
    );
    if (!workspace.rowCount) return false;
    const member = await client.query(
      `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2
       AND role IN ('owner', 'editor') FOR SHARE`,
      [identity.workspaceId, identity.actorId],
    );
    return member.rowCount === 1;
  }

  private async recoverRow(client: PoolClient, input: RequestIdentity, now: Date) {
    const {
      rows: [receipt],
    } = await client.query<{ present: boolean }>(
      `SELECT true AS present FROM authoring_admission_receipts
       WHERE workspace_id = $1 AND job_id = $2 AND kind = 'round_brief'`,
      [input.workspaceId, input.id],
    );
    if (!receipt) return this.cancellation(client, input, now);
    const {
      rows: [job],
    } = await client.query<PostgresJobRow>(
      `SELECT ${jobColumns} FROM round_brief_jobs WHERE workspace_id = $1 AND id = $2`,
      [input.workspaceId, input.id],
    );
    return matchRequest(input, job ? unpackJob(job) : null, now);
  }

  async recover(input: RequestIdentity, now: Date) {
    return this.repository.systemTransaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 WHERE $2::uuid IS NOT NULL AND ${actorAccess}`,
        [...identityValues(input)],
      );
      if (!rowCount) throw new AuthoringJobUnavailableError();
      return this.recoverRow(client, input, now);
    });
  }

  async admit(input: AdmitRoundBriefJob, since: Date, monthlyLimit: number | null) {
    return this.repository.systemTransaction(
      async (client) => {
        if (!(await this.lockJobScope(client, input))) throw new AuthoringJobUnavailableError();
        const prior = await this.recoverRow(client, input, input.createdAt);
        if (prior) return { job: prior, created: false };
        const payload = validateAdmission(input);
        const dispatch = await readPostgresRoundBriefDispatchState(client, {
          ...input,
          now: input.createdAt,
          presentation: Boolean(payload.presentationBrief),
        });
        if (dispatch === "identity_changed") throw new AuthoringJobUnavailableError();
        if (dispatch !== "allowed") throw new AuthoringJobAdmissionDisabledError();
        if (!(await this.lockRewriteParent(client, input, { ...input, payload })))
          throw new RoundBriefRewriteParentUnavailableError();
        if (monthlyLimit !== null) {
          const {
            rows: [usage],
          } = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count FROM authoring_admission_receipts
           WHERE workspace_id = $1 AND created_at >= $2 AND kind <> 'round_summary'`,
            [input.workspaceId, since],
          );
          if ((usage?.count ?? 0) >= monthlyLimit) return null;
        }
        const {
          rows: [job],
        } = await client.query<PostgresJobRow>(
          `INSERT INTO round_brief_jobs
           (workspace_id, id, actor_id, session_id, request_hash, turn_digest, payload,
            history_expires_at, created_at, updated_at, expires_at, available_at,
            rewrite_available_at, presentation_available_at, survey_available_at, board_available_at)
         SELECT $1, $2, $3, $4, $5, $6, $7::json, $8::timestamptz, queued_at, queued_at, expires_at,
           CASE WHEN $10 OR $11 OR $12 OR $13 THEN expires_at ELSE queued_at END,
           CASE WHEN $10 THEN queued_at END,
           CASE WHEN $11 THEN queued_at END,
           CASE WHEN $12 THEN queued_at END,
           CASE WHEN $13 THEN queued_at END
         FROM (
           SELECT $9::timestamptz AS queued_at, $9::timestamptz + interval '10 minutes' AS expires_at
         ) schedule
         WHERE NOT $10 OR $8::timestamptz > greatest(queued_at, clock_timestamp())
         RETURNING ${jobColumns}`,
          [
            ...identityValues(input),
            input.sessionId,
            input.requestHash,
            input.turnDigest,
            payload,
            input.historyExpiresAt,
            input.createdAt,
            Boolean(payload.questionRewrite),
            Boolean(payload.presentationBrief),
            Boolean(payload.surveyBrief),
            Boolean(payload.boardBrief),
          ],
        );
        if (!job) throw new RoundBriefRewriteParentUnavailableError();
        return { job: unpackJob(job), created: true };
      },
      { readCommitted: true },
    );
  }

  private async resolve(identity: RoundBriefJobIdentity, now: Date, cancel: boolean) {
    return this.repository.systemTransaction(
      async (client) => {
        if (cancel && !(await this.lockJobScope(client, identity))) return null;
        const values = [...identityValues(identity)];
        const {
          rows: [job],
        } = await client.query<PostgresJobRow>(
          `SELECT ${jobColumns} FROM round_brief_jobs
         WHERE workspace_id = $1 AND id = $2 AND actor_id = $3 AND ${actorAccess} FOR UPDATE`,
          values,
        );
        if (!job) {
          const canceled = await this.cancellation(client, identity, now);
          if (canceled || !cancel) return canceled;
          // Scope the pre-admission cancellation to this actor.
          const {
            rows: [entry],
          } = await client.query<CanceledRoundBriefRequest>(
            `INSERT INTO round_brief_cancellations (workspace_id, id, actor_id, expires_at)
             SELECT $1, $2, $3, $4::timestamptz + interval '10 minutes'
             WHERE NOT EXISTS (
               SELECT 1 FROM authoring_admission_receipts
               WHERE workspace_id = $1 AND job_id = $2 AND kind = 'round_brief'
             )
             ON CONFLICT (workspace_id, id, actor_id) DO UPDATE SET expires_at = EXCLUDED.expires_at
             WHERE round_brief_cancellations.expires_at <= $4
             RETURNING ${cancellationColumns}`,
            [...values, now],
          );
          return entry ?? null;
        }
        const status: TerminalStatus | null =
          job.expiresAt <= now ? "expired" : cancel ? "canceled" : null;
        if (!status || job.status === status) return unpackJob(job);
        const {
          rows: [updated],
        } = await client.query<PostgresJobRow>(
          `UPDATE round_brief_jobs SET status = $4, ${clearPrivateFields},
           output = NULL, error_code = NULL, updated_at = greatest(updated_at, $5)
         WHERE workspace_id = $1 AND id = $2 AND actor_id = $3 RETURNING ${jobColumns}`,
          [...values, status, now],
        );
        return updated ? unpackJob(updated) : null;
      },
      { readCommitted: true },
    );
  }

  get(identity: RoundBriefJobIdentity, now: Date) {
    return this.resolve(identity, now, false);
  }

  readReadySurvey(input: ReadyCitedBriefIdentity, hasFeatures: CitedBriefFeatureCheck) {
    return this.readReadyCitedProposal({ ...input, purpose: "survey" }, hasFeatures);
  }

  readReadyCitedProposal(
    input: ReadyCitedBriefIdentity & { purpose: CitedBriefPurpose },
    hasFeatures: CitedBriefFeatureCheck,
  ) {
    // The proposal, access checks, and pinned Round must all see the same database state.
    const queueColumn = input.purpose === "survey" ? "survey_available_at" : "board_available_at";
    return this.repository.systemReadSnapshot(async (client): Promise<ReadyCitedBriefAccess> => {
      const {
        rows: [stored],
      } = await client.query<PostgresJobRow & { now: Date }>(
        `SELECT ${jobColumns}, statement_timestamp() AS now FROM round_brief_jobs
         WHERE workspace_id = $1 AND id = $2 AND actor_id = $3 AND session_id = $4
           AND ${queueColumn} IS NOT NULL AND ${actorAccess}`,
        [...identityValues(input), input.sessionId],
      );
      if (!stored) return { state: "missing" };
      const { now, ...row } = stored;
      const dispatch = await readPostgresRoundBriefDispatchState(client, { ...input, now });
      if (dispatch === "identity_changed") return { state: "missing" };
      if (dispatch === "unavailable") return { state: "denied" };

      const platform = new PlatformService(new PostgresPlatformStore(null, client));
      if (!input.communityMode) {
        const organization = await platform.getOrganizationForWorkspace(input.workspaceId);
        if (
          organization?.licenseUnit === "user" &&
          !(await platform.workspaceHasLicense(input.workspaceId, now))
        )
          return { state: "denied" };
      }
      const policy = await platform.getFeaturePolicy();
      const plan = input.communityMode
        ? "team"
        : await this.repository.getPlan(input.workspaceId, { client, now });
      if (!hasFeatures(plan, policy?.features ?? {})) return { state: "denied" };

      const job = citedBriefJobAtReadTime(unpackJob(row), now);
      if (job.status !== "ready") return { state: "readable", job };
      const proposal =
        input.purpose === "survey" ? job.output?.surveyProposal : job.output?.boardProposal;
      if (!proposal || !job.proposalReview) return { state: "missing" };
      const catalog = RoundBriefCatalogRefsSchema.optional().safeParse(job.proposalReview.catalog);
      if (
        !catalog.success ||
        !(await citedCatalogRoundCurrent(
          client,
          input.workspaceId,
          catalog.data?.round,
          "snapshot",
        ))
      )
        return { state: "missing" };
      return dispatch === "paused" ? { state: "paused" } : { state: "readable", job };
    });
  }

  cancel(identity: RoundBriefJobIdentity, now: Date) {
    return this.resolve(identity, now, true);
  }

  async claim(now: Date, leaseUntil: Date) {
    if (!(leaseUntil > now)) return null;
    return this.repository.systemTransaction(
      async (client) => {
        await client.query(
          `WITH interrupted AS (
           SELECT workspace_id, id FROM round_brief_jobs
           WHERE status = 'processing' AND lease_until <= $1 AND expires_at > $1 AND dispatch_started
           ORDER BY lease_until LIMIT 100 FOR UPDATE SKIP LOCKED
         )
         UPDATE round_brief_jobs job
         SET status = 'failed', error_code = 'ROUND_BRIEF_GENERATION_FAILED',
           ${clearPrivateFields}, updated_at = greatest(job.updated_at, $1)
         WHERE (job.workspace_id, job.id) IN (SELECT workspace_id, id FROM interrupted)`,
          [now],
        );
        const {
          rows: [job],
        } = await client.query<PostgresJobRow>(
          `WITH next AS (
           SELECT job.workspace_id, job.id FROM round_brief_jobs job
           JOIN workspaces workspace ON workspace.id = job.workspace_id
           WHERE ${availableWorkspace}
             AND coalesce(job.board_available_at, job.survey_available_at, job.presentation_available_at,
               job.rewrite_available_at, job.available_at) <= $1
             AND job.expires_at > $1 AND (job.status = 'pending'
               OR (job.status = 'processing' AND job.lease_until <= $1 AND NOT job.dispatch_started))
           ORDER BY coalesce(job.board_available_at, job.survey_available_at, job.presentation_available_at,
             job.rewrite_available_at, job.available_at), job.created_at,
             job.workspace_id, job.id
           LIMIT 1 FOR UPDATE OF job SKIP LOCKED
         )
         UPDATE round_brief_jobs job
         SET status = 'processing', lease_token = $2, lease_until = least($3, job.expires_at),
           updated_at = greatest(job.updated_at, $1)
         WHERE (job.workspace_id, job.id) IN (SELECT workspace_id, id FROM next)
         RETURNING ${jobColumns}`,
          [now, randomUUID(), leaseUntil],
        );
        return asClaim(job && unpackJob(job));
      },
      { readCommitted: true },
    );
  }

  private fenceValues(claim: RoundBriefJobClaim, now: Date) {
    return [...identityValues(claim), claim.leaseToken, now];
  }

  async isClaimCurrent(claim: RoundBriefJobClaim, now: Date) {
    const { rowCount } = await this.repository.systemTransaction((client) =>
      client.query(
        `SELECT 1 FROM round_brief_jobs job WHERE ${leaseFence}`,
        this.fenceValues(claim, now),
      ),
    );
    return rowCount === 1;
  }

  private async lockRewriteParent(
    client: PoolClient,
    {
      workspaceId,
      actorId,
      sessionId,
    }: Pick<AdmitRoundBriefJob, "workspaceId" | "actorId" | "sessionId">,
    { payload, historyExpiresAt }: Pick<RoundBriefJobClaim, "payload" | "historyExpiresAt">,
  ) {
    if (!payload.questionRewrite) return true;
    // Hold the reviewed proposal until the rewrite dispatch or completion commits.
    const {
      rows: [parent],
    } = await client.query<RoundBriefRewriteParent>(
      `SELECT expires_at AS "expiresAt", output, proposal_review AS "proposalReview"
       FROM round_brief_jobs
       WHERE workspace_id = $1 AND id = $2 AND actor_id = $3 AND session_id = $4
         AND status = 'ready' AND expires_at > clock_timestamp()
       FOR SHARE`,
      [workspaceId, payload.questionRewrite.parentJobId, actorId, sessionId],
    );
    return matchesRewriteParent(payload, historyExpiresAt, parent);
  }

  async beginDispatch(
    claim: RoundBriefJobClaim,
    currentTime: () => Date,
    { featurePolicyRevision, catalog, provider, managedRevision }: RoundBriefDispatchApproval,
  ) {
    if (managedRevision !== undefined && !provider) return null;
    return this.repository.systemTransaction(
      async (client) => {
        if (
          (claim.payload.questionRewrite ||
            claim.payload.surveyBrief ||
            claim.payload.boardBrief ||
            catalog?.privateTemplate) &&
          !(await this.lockJobScope(client, claim, "FOR SHARE"))
        )
          return null;
        // Field extraction in PostgreSQL would decode unrelated prompt escapes.
        const {
          rows: [job],
        } = await client.query<Pick<RoundBriefJobClaim, "payload" | "historyExpiresAt">>(
          `SELECT job.payload, job.history_expires_at AS "historyExpiresAt"
           FROM round_brief_jobs job WHERE ${leaseClaim} AND NOT job.dispatch_started
           FOR NO KEY UPDATE`,
          [...identityValues(claim), claim.leaseToken],
        );
        if (
          !job ||
          !matchesCatalogRefs(job.payload.catalog, catalog) ||
          job.payload.providerFingerprint !== provider?.fingerprint
        )
          return null;
        if (!(await this.lockRewriteParent(client, claim, job))) return null;
        const pin = job.payload.catalog?.privateTemplate;
        if (
          pin &&
          !isDeepStrictEqual(
            await this.repository.lockPrivateRoundTemplateSeed(client, claim, pin),
            catalog?.privateTemplate,
          )
        )
          return null;
        const round = catalog?.round;
        if (round) {
          // Hold the approved Round through the final authorization snapshot and dispatch marker.
          const {
            rows: [quiz],
          } = await client.query<{ draft: unknown; draftSchemaVersion: number }>(
            `SELECT draft, draft_schema_version AS "draftSchemaVersion" FROM quizzes
             WHERE workspace_id = $1 AND id = $2 AND draft_revision = $3
               AND status IN ('draft', 'published') AND archived_at IS NULL
             FOR SHARE`,
            [claim.workspaceId, round.ref.id, round.ref.revision],
          );
          if (!quiz || !matchesCatalogRoundText(round, quiz.draft, quiz.draftSchemaVersion))
            return null;
        }
        // Take the authorization snapshot and clock sample after all row lock waits.
        const checkStartedAt = performance.now();
        const {
          rows: [grant],
        } = await client.query<Omit<RoundBriefDispatchGrant, "checkStartedAt">>(
          `WITH dispatch_clock AS MATERIALIZED (
             SELECT greatest($5::timestamptz, clock_timestamp()) AS sampled_at
           ), dispatch_session AS (
             SELECT session.id, least(session.expires_at, session.idle_expires_at) AS expires_at
             ${roundBriefDispatchSessionSql}
             WHERE session.id = $6 AND actor.id = $3 AND workspace.id = $1
               AND session.revoked_at IS NULL AND membership.role IN ('owner', 'editor')
               AND ${roundBriefDispatchAvailableSql}
               ${job.payload.presentationBrief ? `AND ${roundBriefPresentationAvailableSql}` : ""}
           )
           UPDATE round_brief_jobs job SET dispatch_started = true
           FROM dispatch_clock CROSS JOIN dispatch_session
           WHERE ${leaseFenceAt("dispatch_clock.sampled_at")} AND NOT job.dispatch_started
             AND (job.history_expires_at IS NULL OR job.history_expires_at > dispatch_clock.sampled_at)
             AND job.session_id = dispatch_session.id
             AND dispatch_session.expires_at > dispatch_clock.sampled_at
             AND ${roundBriefFeaturePolicyRevisionSql} = $7::bigint
             ${
               provider
                 ? `AND EXISTS (
               SELECT 1 FROM authoring_ai_provider_registry
               WHERE id = $8 AND revision = $9 AND fingerprint = $10
                 AND status = 'approved' AND 'round_brief' = ANY(operations)
             )`
                 : ""
             }
             ${
               managedRevision !== undefined
                 ? `AND EXISTS (SELECT 1 FROM authoring_ai_cloud_settings
                     WHERE singleton AND active_revision = $11::integer)`
                 : `AND NOT EXISTS (SELECT 1 FROM authoring_ai_cloud_settings
                     WHERE singleton AND active_revision IS NOT NULL)`
             }
             ${pin && pin.mode !== "structure" ? `AND ${roundBriefExperiencesEnabledSql}` : ""}
           RETURNING least(job.expires_at, job.lease_until, job.history_expires_at,
             dispatch_session.expires_at) AS "expiresAt", dispatch_clock.sampled_at AS "checkedAt"`,
          [
            ...this.fenceValues(claim, currentTime()),
            claim.sessionId,
            featurePolicyRevision,
            ...(provider ? [provider.id, provider.revision, provider.fingerprint] : []),
            ...(managedRevision !== undefined ? [managedRevision] : []),
          ],
        );
        return grant ? { ...grant, checkStartedAt } : null;
      },
      { readCommitted: true },
    );
  }

  async complete(
    claim: RoundBriefJobClaim,
    output: RoundBriefGeneration,
    now: Date,
    catalog?: RoundBriefInputs,
    featurePolicyRevision?: number,
  ) {
    const presentation = Boolean(claim.payload.presentationBrief);
    const survey = Boolean(claim.payload.surveyBrief);
    const board = Boolean(claim.payload.boardBrief);
    const cited = survey || board;
    const rewrite = Boolean(claim.payload.questionRewrite);
    return this.repository.systemTransaction(
      async (client) => {
        if (!(await this.lockJobScope(client, claim, "FOR SHARE"))) return false;
        const {
          rows: [job],
        } = await client.query<Pick<RoundBriefJobClaim, "payload" | "historyExpiresAt">>(
          `SELECT job.payload, job.history_expires_at AS "historyExpiresAt"
           FROM round_brief_jobs job WHERE ${leaseFence} AND job.dispatch_started
           FOR NO KEY UPDATE`,
          this.fenceValues(claim, now),
        );
        if (
          !job ||
          presentation !== Boolean(job.payload.presentationBrief) ||
          survey !== Boolean(job.payload.surveyBrief) ||
          board !== Boolean(job.payload.boardBrief) ||
          rewrite !== Boolean(job.payload.questionRewrite)
        )
          return false;
        if (
          rewrite &&
          (!job.historyExpiresAt || !(await this.lockRewriteParent(client, claim, job)))
        )
          return false;
        const pin = job.payload.catalog?.privateTemplate;
        if (
          pin &&
          !isDeepStrictEqual(
            await this.repository.lockPrivateRoundTemplateSeed(client, claim, pin),
            catalog?.privateTemplate,
          )
        )
          return false;
        if (
          cited &&
          !(await citedCatalogRoundCurrent(client, claim.workspaceId, job.payload.catalog?.round))
        )
          return false;

        const parsed = validateResult(job.payload, output, catalog);
        const review = proposalReview(parsed, job.payload);
        // Keep Survey and Board proposal content private during mixed-version polling.
        const { surveyProposal, boardProposal, ...legacyOutput } = parsed;
        // Sample time and session access after the lock waits.
        const { rowCount } = await client.query(
          `WITH completion_clock AS MATERIALIZED (
             SELECT greatest($5::timestamptz, clock_timestamp()) AS sampled_at
           )
           UPDATE round_brief_jobs job SET status = 'ready', output = $6, proposal_review = $7,
           ${clearPrivateFields}, updated_at = completion_clock.sampled_at
           FROM completion_clock
           WHERE ${leaseFenceAt("completion_clock.sampled_at")} AND job.dispatch_started
             AND (job.history_expires_at IS NULL OR job.history_expires_at > completion_clock.sampled_at)
             AND (job.presentation_available_at IS NOT NULL) = $8
             AND (job.survey_available_at IS NOT NULL) = $9
             AND (job.board_available_at IS NOT NULL) = $10
             ${cited || pin ? `AND ${roundBriefFeaturePolicyRevisionSql} = $11::bigint` : ""}
             ${pin && pin.mode !== "structure" ? `AND ${roundBriefExperiencesEnabledSql}` : ""}
             AND ${dispatchAllowed(presentation, "completion_clock.sampled_at")}`,
          [
            ...this.fenceValues(claim, now),
            legacyOutput,
            cited ? { ...review, surveyProposal, boardProposal } : (review ?? null),
            presentation,
            survey,
            board,
            ...(cited || pin ? [featurePolicyRevision ?? null] : []),
          ],
        );
        return rowCount === 1;
      },
      { readCommitted: true },
    );
  }

  async fail(claim: RoundBriefJobClaim, errorCode: RoundBriefJobErrorCode, now: Date) {
    const { rowCount } = await this.repository.systemTransaction(
      (client) =>
        client.query(
          `UPDATE round_brief_jobs job SET status = 'failed', error_code = $6, ${clearPrivateFields},
           updated_at = $5 WHERE ${leaseFence}`,
          [...this.fenceValues(claim, now), RoundBriefJobErrorCodeSchema.parse(errorCode)],
        ),
      { readCommitted: true },
    );
    return rowCount === 1;
  }

  async requeueUnsent(claim: RoundBriefJobClaim, availableAt: Date, now: Date) {
    if (!(availableAt >= now)) return false;
    const { rowCount } = await this.repository.systemTransaction(
      (client) =>
        client.query(
          `UPDATE round_brief_jobs job SET status = 'pending',
           available_at = CASE WHEN job.rewrite_available_at IS NULL
             AND job.presentation_available_at IS NULL AND job.survey_available_at IS NULL
             AND job.board_available_at IS NULL
             THEN $6 ELSE job.available_at END,
           rewrite_available_at = CASE WHEN job.rewrite_available_at IS NOT NULL THEN $6 END,
           presentation_available_at = CASE WHEN job.presentation_available_at IS NOT NULL THEN $6 END,
           survey_available_at = CASE WHEN job.survey_available_at IS NOT NULL THEN $6 END,
           board_available_at = CASE WHEN job.board_available_at IS NOT NULL THEN $6 END,
           lease_token = NULL, lease_until = NULL, updated_at = $5
         WHERE ${leaseFence} AND NOT job.dispatch_started`,
          [...this.fenceValues(claim, now), availableAt],
        ),
      { readCommitted: true },
    );
    return rowCount === 1;
  }

  async expire(now: Date) {
    const { rowCount } = await this.repository.systemTransaction(
      async (client) => {
        const expired = await client.query("DELETE FROM round_brief_jobs WHERE expires_at <= $1", [
          now,
        ]);
        await client.query("DELETE FROM round_brief_cancellations WHERE expires_at <= $1", [now]);
        return expired;
      },
      { readCommitted: true },
    );
    return rowCount ?? 0;
  }
}

export function createRoundBriefJobRepository(repository: Repository): RoundBriefJobRepository {
  if (repository instanceof MemoryRepository) return getMemoryRoundBriefJobs(repository);
  if (repository instanceof PostgresRepository) return new PostgresRoundBriefJobs(repository);
  throw new Error("Round brief jobs require the canonical repository");
}

function getMemoryRoundBriefJobs(repository: MemoryRepository) {
  return repository.getOrCreateLifecycleExtension(
    roundBriefJobExtension,
    () => new MemoryRoundBriefJobs(repository),
  );
}

export function readMemoryPresentationBriefForCreation(
  repository: MemoryRepository,
  input: PresentationBriefProposalAccess,
) {
  return getMemoryRoundBriefJobs(repository).readPresentationBriefForCreation(input);
}

export function readMemorySurveyBriefForCreation(
  repository: MemoryRepository,
  input: SurveyBriefProposalAccess,
) {
  return getMemoryRoundBriefJobs(repository).readSurveyBriefForCreation(input);
}

/** Called under the workspace transaction immediately before the staged Board writes. */
export function readMemoryIdeaBoardBriefForCreation(
  repository: MemoryRepository,
  input: IdeaBoardBriefProposalAccess,
) {
  return getMemoryRoundBriefJobs(repository).readIdeaBoardBriefForCreation(input);
}

/** Called under the workspace transaction and actor locks for the Survey save. */
export function readPostgresSurveyBriefForCreation(
  client: PoolClient,
  input: SurveyBriefProposalAccess,
) {
  return readPostgresCitedBriefForCreation(client, input, "survey", reviewedSurveyBrief);
}

/** Called under the workspace transaction and actor locks for the Board save. */
export function readPostgresIdeaBoardBriefForCreation(
  client: PoolClient,
  input: IdeaBoardBriefProposalAccess,
) {
  return readPostgresCitedBriefForCreation(client, input, "board", reviewedIdeaBoardBrief);
}

async function readPostgresCitedBriefForCreation<
  Access extends CitedBriefProposalAccess,
  Reviewed extends { catalog?: RoundBriefCatalogRefs | undefined },
>(
  client: PoolClient,
  input: Access,
  purpose: CitedBriefPurpose,
  readReviewed: (
    job: Pick<RoundBriefJob, "status" | "output" | "proposalReview">,
    input: Access,
  ) => Reviewed,
) {
  const ProposalError =
    purpose === "survey" ? SurveyBriefProposalError : IdeaBoardBriefProposalError;
  const queueColumn = purpose === "survey" ? "survey_available_at" : "board_available_at";
  await client.query("SELECT set_config('app.system_access','on',true)");
  if (purpose === "board") {
    const active = await client.query(
      `SELECT 1 FROM workspaces workspace JOIN organizations organization
       ON organization.id = workspace.organization_id WHERE workspace.id = $1
         AND workspace.platform_status = 'active' AND organization.status = 'active'
       FOR SHARE OF organization`,
      [input.workspaceId],
    );
    if (!active.rowCount) throw new ProposalError("UNAVAILABLE");
  }
  const {
    rows: [job],
  } = await client.query<
    Pick<PostgresJobRow, "status" | "output" | "proposalReview" | "expiresAt" | "sessionId">
  >(
    `SELECT status, output, proposal_review AS "proposalReview", expires_at AS "expiresAt",
       session_id AS "sessionId" FROM round_brief_jobs
     WHERE workspace_id = $1 AND id = $2 AND actor_id = $3 AND ${queueColumn} IS NOT NULL
     FOR SHARE`,
    [input.workspaceId, input.jobId, input.actorId],
  );
  const {
    rows: [session],
  } = await client.query<{ sessionExpiresAt: Date }>(
    `SELECT least(expires_at, idle_expires_at) AS "sessionExpiresAt" FROM creator_sessions
     WHERE id = $1 AND user_id = $2 AND active_workspace_id = $3 AND revoked_at IS NULL FOR SHARE`,
    [input.sessionId, input.actorId, input.workspaceId],
  );
  if (!session) throw new ProposalError("SOURCE_NOT_FOUND");
  if (!job) throw new ProposalError("BRIEF_PROPOSAL_UNAVAILABLE");
  if (job.sessionId !== input.sessionId) throw new ProposalError("SOURCE_NOT_FOUND");
  const reviewed = readReviewed(
    {
      ...job,
      proposalReview: job.proposalReview ?? undefined,
      output: readStoredCitedOutput(job.output, job.proposalReview, purpose),
    },
    input,
  );
  if (!(await citedCatalogRoundCurrent(client, input.workspaceId, reviewed.catalog?.round)))
    throw new ProposalError("SOURCE_CONFLICT");
  const {
    rows: [clock],
  } = await client.query<{ now: Date; featurePolicyRevision: string }>(
    `SELECT greatest($1::timestamptz, clock_timestamp()) AS now,
       coalesce((SELECT (data ->> 'revision')::bigint FROM platform_records
         WHERE kind = 'feature_policy' AND id = 'global'), 0) AS "featurePolicyRevision"`,
    [input.now],
  );
  const state = await readPostgresRoundBriefDispatchState(client, { ...input, now: clock!.now });
  assertCitedBriefDispatchAllowed(
    state,
    Number(clock!.featurePolicyRevision),
    input.featurePolicyRevision,
    ProposalError,
  );
  await client.query("SELECT set_config('app.system_access','',true)");
  const expiry = { expiresAt: job.expiresAt, sessionExpiresAt: session.sessionExpiresAt };
  const assertUnexpired =
    purpose === "survey"
      ? assertSurveyBriefCreationUnexpired
      : assertIdeaBoardBriefCreationUnexpired;
  assertUnexpired(expiry, clock!.now);
  return { ...reviewed, ...expiry, now: clock!.now };
}

/** Called under the same workspace transaction and actor locks as the save receipt. */
export async function readPostgresPresentationBriefForCreation(
  client: PoolClient,
  input: PresentationBriefProposalAccess,
) {
  await client.query("SELECT set_config('app.system_access','on',true)");
  const {
    rows: [job],
  } = await client.query<{
    status: RoundBriefJob["status"];
    output: unknown;
    expiresAt: Date;
    sessionId: string;
  }>(
    `SELECT job.status, job.output, job.expires_at AS "expiresAt", job.session_id AS "sessionId"
     FROM round_brief_jobs job WHERE job.workspace_id = $1 AND job.id = $2
       AND job.actor_id = $3 AND job.presentation_available_at IS NOT NULL FOR SHARE OF job`,
    [input.workspaceId, input.jobId, input.actorId],
  );
  const {
    rows: [session],
  } = await client.query<{ sessionExpiresAt: Date }>(
    `SELECT least(expires_at, idle_expires_at) AS "sessionExpiresAt" FROM creator_sessions
     WHERE id = $1 AND user_id = $2 AND active_workspace_id = $3 AND revoked_at IS NULL FOR SHARE`,
    [input.sessionId, input.actorId, input.workspaceId],
  );
  if (!session) throw new PresentationCreationError("SOURCE_NOT_FOUND");
  const {
    rows: [clock],
  } = await client.query<{ now: Date; featurePolicyRevision: string }>(
    `SELECT greatest($1::timestamptz, clock_timestamp()) AS now,
       coalesce((SELECT (data ->> 'revision')::bigint FROM platform_records
         WHERE kind = 'feature_policy' AND id = 'global'), 0) AS "featurePolicyRevision"`,
    [input.now],
  );
  const state = await readPostgresRoundBriefDispatchState(client, {
    ...input,
    now: clock!.now,
    presentation: true,
  });
  assertPresentationBriefDispatchAllowed(
    state,
    Number(clock!.featurePolicyRevision),
    input.featurePolicyRevision,
  );
  await client.query("SELECT set_config('app.system_access','',true)");
  if (!job) throw new PresentationCreationError("BRIEF_PROPOSAL_UNAVAILABLE");
  if (job.sessionId !== input.sessionId) throw new PresentationCreationError("SOURCE_NOT_FOUND");
  const expiry = { expiresAt: job.expiresAt, sessionExpiresAt: session.sessionExpiresAt };
  assertPresentationBriefCreationUnexpired(expiry, clock!.now);
  return { ...reviewedPresentationBrief(job, input), ...expiry, now: clock!.now };
}
