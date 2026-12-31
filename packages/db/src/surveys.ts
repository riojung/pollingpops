import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  Plan,
  ProductFeaturePolicy,
  RoundBriefCatalogRefs,
  SupportedLocale,
} from "@openround/contracts";
import {
  CreateSourceSurveyBriefDraftSchema,
  PrivateSurveyTemplateUseSchema,
  SurveyContentSchema,
  SurveyDraftSchema,
  SurveyResponsesSchema,
  applyPrivateSurveyTemplateStructure,
  createSourceSurveyBriefDraft,
  copySurveyDraftWithIds,
  privateSurveyTemplateDraft,
  privateSurveyTemplateLimit,
  privateSurveyTemplateStructure,
  surveyAggregate,
  validateSurveyResponses,
  type CreateSourceSurveyBriefDraft,
  type PrivateSurveyTemplateStructureRef,
  type SurveyDraft,
  type SurveyResponses,
} from "@openround/contracts/surveys";
import {
  SurveyReadableContentSchema,
  SurveyReadableDraftSchema,
  validateSurveyBranchingResponses,
  type SurveyReadableDraft,
} from "@openround/contracts/survey-branching";
import {
  isMemoryAuthoringWorkspaceActive,
  lockActivePostgresAuthoringWorkspace,
} from "./authoring-workspace-state.js";
import { MemoryRepository, type MemoryRepositoryLifecycleContext } from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import {
  MemoryPrivateSurveyTemplates,
  PrivateSurveyTemplateError,
  postgresPrivateSurveyTemplates,
  privateSurveyTemplateRecord,
  privateSurveyTemplateStructureDigest,
  type PrivateSurveyTemplateScope,
  type PrivateSurveyTemplateStore,
  type SavePrivateSurveyTemplateInput,
  type UsePrivateSurveyTemplateInput,
} from "./private-survey-templates.js";
import {
  assertSurveyBriefCreationUnexpired,
  readMemorySurveyBriefForCreation,
  readPostgresSurveyBriefForCreation,
  SurveyBriefProposalError,
  type SurveyBriefProposalAccess,
} from "./round-brief-jobs.js";
import { assertAudienceAdmissionInMemory, getMemoryPlatformRepository } from "./platform-memory.js";
import {
  assertAudienceAdmissionForTransaction,
  lockPostgresPlatformScope,
  tryLockPostgresPlatformScopeShared,
} from "./platform-postgres.js";
import {
  PlatformError,
  type OrganizationRecord,
  type OrganizationWorkspaceRecord,
} from "./platform-types.js";
import {
  MemorySurveyResultsHistory,
  PostgresSurveyResultsHistory,
  type SurveyResultsHistoryRepository,
} from "./survey-results-history.js";
import {
  PublishedQuizLimitError,
  SessionCodeConflictError,
  type AuditEventRecord,
  type AuditInput,
  type Repository,
  type LiveRoomCodeRecord,
} from "./types.js";

export class SurveyError extends Error {
  constructor(
    public readonly code:
      | "SURVEY_CLIENT_UPDATE_REQUIRED"
      | "SURVEY_PAGES_NOT_ENABLED"
      | "SURVEY_BRIEF_IDENTITY_CHANGED"
      | "SURVEY_BRIEF_POLICY_CHANGED"
      | "SURVEY_BRANCHING_NOT_ENABLED"
      | "SURVEY_BRANCHING_RESULTS_NOT_AVAILABLE"
      | "NOT_FOUND"
      | "UNAUTHORIZED"
      | "FORBIDDEN"
      | "STALE_DRAFT"
      | "IDEMPOTENCY_CONFLICT"
      | "ROOM_CLOSED"
      | "VALIDATION_ERROR"
      | "PARTICIPANT_LIMIT"
      | "ADMISSION_RESTRICTED"
      | "RATE_LIMITED"
      | "PASSWORD_REQUIRED"
      | "INVALID_PASSWORD"
      | "ENTITLEMENT_LIMIT",
    message: string,
  ) {
    super(message);
  }
}
export interface SurveyRecord {
  schemaVersion: 1 | 2 | 3 | 4;
  id: string;
  workspaceId: string;
  draft: SurveyReadableDraft;
  revision: number;
  status: "draft" | "published" | "archived";
  versionId: string | null;
  publishedRevision: number | null;
  folderId?: string | null;
  updatedAt?: string;
  /** Creator Library metadata. Published and participant snapshots carry only the draft. */
  provenance?:
    | { source: "reviewed_brief"; version: 1; language: SupportedLocale }
    | ({
        version: 1;
        language: SupportedLocale;
        provider: string;
        model: string;
      } & (
        | { source: "reviewed_brief_ai"; briefDigest: string }
        | { source: "source_brief"; sourceDigest: string }
      ));
}
export interface SurveyVersion {
  schemaVersion: 1 | 2 | 3 | 4;
  id: string;
  workspaceId: string;
  surveyId: string;
  content: SurveyReadableDraft;
  revision: number;
}
export interface SurveyRoom {
  schemaVersion: 1 | 2 | 3 | 4;
  id: string;
  workspaceId: string;
  surveyId: string;
  versionId: string;
  content: SurveyReadableDraft;
  code: string;
  /** Server-private salted verifier; never part of audience responses or content. */
  joinPasswordHash?: string | null;
  closesAt: string;
  expiresAt: string;
  closed: boolean;
  /** Stable completion instant; legacy closures use the first capture or earlier deadline. */
  closedAt?: string;
  participantLimit: number;
  identityPolicy: "organizer_blind";
}
interface Guest {
  schemaVersion: 1 | 2 | 3 | 4;
  id: string;
  workspaceId: string;
  roomId: string;
  tokenHash: string;
  revision: number;
  responses: SurveyResponses;
  finalized: boolean;
  receipt: string | null;
}
type Documents = {
  surveys: SurveyRecord;
  survey_versions: SurveyVersion;
  survey_feedback_rooms: SurveyRoom;
  survey_guests: Guest;
};
type Table = keyof Documents;
function compatibleDocument<T extends Table>(table: T, value: unknown): Documents[T] {
  const row = value as Documents[T];
  if (!row || ![1, 2, 3, 4].includes(row.schemaVersion))
    throw new Error(`Unsupported stored ${table} schema; keep compatible readers deployed`);
  if ("draft" in row) SurveyReadableDraftSchema.parse(row.draft);
  if ("content" in row) SurveyReadableContentSchema.parse(row.content);
  if ("responses" in row) {
    SurveyResponsesSchema.parse(row.responses);
    if (
      row.schemaVersion === 1 &&
      Object.values(row.responses).some(
        (response) => response.kind === "poll" && response.choiceIds.length > 1,
      )
    )
      throw new Error("Multiple-selection responses require stored Survey schema version 2");
  }
  const content = "draft" in row ? row.draft : "content" in row ? row.content : null;
  if (content && content.schemaVersion !== row.schemaVersion)
    throw new Error(`Stored ${table} and content schema versions must match`);
  return row;
}
type Receipt = {
  workspaceId: string;
  surveyId: string;
  roomId: string | null;
  ownerId: string;
  key: string;
  requestHash: string;
  receipt: unknown;
};
interface Transaction {
  assertAudienceAdmission(workspaceId: string): Promise<void>;
  folderExists(id: string): Promise<boolean>;
  get<T extends Table>(table: T, id: string): Promise<Documents[T] | null>;
  list<T extends Table>(table: T, roomId?: string): Promise<Documents[T][]>;
  put<T extends Table>(
    table: T,
    row: Documents[T],
    options?: { insert?: boolean; preserveUpdatedAt?: boolean },
  ): Promise<void>;
  remove(table: Table, id: string): Promise<void>;
  countPublished(workspaceId: string): Promise<number>;
  receipt(ownerId: string, key: string): Promise<Receipt | null>;
  remember(receipt: Receipt): Promise<void>;
  recordAudit(input: AuditInput): Promise<void>;
  assertSurveyAuthoringPlan(
    workspaceId: string,
    policy: ReviewedBriefPagePolicy,
    unavailable?: () => Error,
  ): Promise<void>;
  assertPrivateTemplatePolicy(featurePolicyRevision: number): Promise<void>;
  privateTemplates?: PrivateSurveyTemplateStore;
  readReviewedBriefTemplateDraft(id: string): Promise<SurveyDraft | null>;
  readSourceBrief(
    input: SurveyBriefProposalAccess,
  ): ReturnType<typeof readPostgresSurveyBriefForCreation>;
}
type SurveyBriefSession = Pick<SurveyBriefProposalAccess, "sessionId" | "now">;
type Run = <T>(
  workspaceId: string | null,
  work: (tx: Transaction) => Promise<T>,
  publication?: boolean,
  scope?: {
    admissionRoomId?: string;
    privateTemplate?: PrivateSurveyTemplateScope;
    reviewedBrief?: {
      actorId: string;
      featurePolicyRevision: number;
      sourceSession?: SurveyBriefSession;
    };
  },
) => Promise<T>;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function roomDocument(room: SurveyRoom) {
  const data = { ...room };
  delete data.joinPasswordHash;
  return data;
}
function requireRecord<T>(row: T | null): T {
  if (!row) throw new SurveyError("NOT_FOUND", "Survey or room not found");
  return row;
}
function revision(actual: number, expected: number) {
  if (actual !== expected)
    throw new SurveyError("STALE_DRAFT", "This draft changed. Reload it before editing again");
}
function open(room: SurveyRoom, now: Date) {
  if (room.closed || new Date(room.closesAt) <= now || new Date(room.expiresAt) <= now)
    throw new SurveyError(
      "ROOM_CLOSED",
      "This survey is closed. Ask the facilitator for a new link",
    );
}
function authorized(guest: Guest | undefined, tokenHash: string): Guest {
  if (
    !guest ||
    guest.tokenHash.length !== tokenHash.length ||
    !timingSafeEqual(Buffer.from(guest.tokenHash), Buffer.from(tokenHash))
  )
    throw new SurveyError(
      "UNAUTHORIZED",
      "Your survey access is invalid. Join again using the shared code",
    );
  return guest;
}

export interface SurveyWritePolicy {
  /** Trusted server-side grant. Unspecified policies keep ordinary writers at version 2. */
  maximumSchemaVersion?: 2 | 3;
}
interface ReviewedBriefPagePolicy {
  communityMode: boolean;
  allowsPlan(plan: Plan): boolean;
}
export interface PrivateSurveyTemplateWritePolicy extends SurveyWritePolicy {
  featurePolicyRevision?: number;
  authoringPolicy?: ReviewedBriefPagePolicy;
  pagePolicy?: ReviewedBriefPagePolicy;
}
interface ReviewedSurveyCreationIdentity {
  workspaceId: string;
  id: string;
  actorId: string;
  creationRequestId: string;
  requestId: string;
  featurePolicyRevision: number;
  pagePolicy?: ReviewedBriefPagePolicy;
}
interface ReviewedBriefSurveyCreation extends ReviewedSurveyCreationIdentity {
  reviewedIntentDigest: string;
  language: SupportedLocale;
  draft: SurveyDraft;
}
type SourceBriefSurveyCreation = ReviewedSurveyCreationIdentity &
  SurveyBriefSession &
  Pick<
    CreateSourceSurveyBriefDraft,
    "jobId" | "proposalRevision" | "selection" | "pageBreaks" | "templateStructure"
  >;

async function resolveReviewedBriefTemplateStructure(
  tx: Transaction,
  ref: PrivateSurveyTemplateStructureRef,
  selection: SourceBriefSurveyCreation["selection"],
) {
  const draft = await tx.readReviewedBriefTemplateDraft(ref.id);
  const structure = draft && privateSurveyTemplateStructure(draft);
  const applied =
    structure &&
    privateSurveyTemplateStructureDigest(structure) === ref.digest &&
    applyPrivateSurveyTemplateStructure(selection, structure);
  if (!applied) throw new SurveyBriefProposalError("TEMPLATE_STRUCTURE_UNAVAILABLE");
  return applied;
}

function requireSurveyWriter(
  content: SurveyReadableDraft,
  policy: SurveyWritePolicy,
): asserts content is SurveyDraft {
  if (content.schemaVersion === 4)
    throw new SurveyError(
      "SURVEY_BRANCHING_NOT_ENABLED",
      "Creating or changing conditional Surveys is not enabled yet",
    );
  if (content.schemaVersion === 3 && policy.maximumSchemaVersion !== 3)
    throw surveyPagesNotEnabled();
}
function surveyPagesNotEnabled() {
  return new SurveyError(
    "SURVEY_PAGES_NOT_ENABLED",
    "Creating or changing paged Surveys is not enabled yet",
  );
}
function requireSurveyReader(room: SurveyRoom, maximumSchemaVersion: 2 | 3 | 4) {
  if (room.schemaVersion > maximumSchemaVersion)
    throw new SurveyError(
      "SURVEY_CLIENT_UPDATE_REQUIRED",
      "Update this Survey page before continuing",
    );
}
function compatibleGuest(room: SurveyRoom, guest: Guest) {
  if (
    guest.schemaVersion !== room.schemaVersion ||
    guest.workspaceId !== room.workspaceId ||
    guest.roomId !== room.id
  )
    throw new Error("Stored Survey guest and room must have matching scope and schema versions");
  return guest;
}

function privateTemplateSource(source: SurveyRecord | null, expectedRevision?: number) {
  if (!source || source.status === "archived")
    throw new PrivateSurveyTemplateError("SOURCE_UNAVAILABLE");
  if (expectedRevision !== undefined && source.revision !== expectedRevision)
    throw new PrivateSurveyTemplateError("SOURCE_CHANGED");
  if (source.draft.schemaVersion === 4) {
    throw new PrivateSurveyTemplateError(
      "SOURCE_UNAVAILABLE",
      "Conditional Surveys cannot be saved as templates yet. Choose a flat or paged Survey.",
    );
  }
  const draft = privateSurveyTemplateDraft(source.draft);
  if (!draft) throw new PrivateSurveyTemplateError("SOURCE_UNAVAILABLE");
  return { draft, sourceRevision: source.revision };
}

/** Shared business rules; PostgreSQL and memory differ only in transaction/storage mechanics. */
export class SurveyRepository {
  constructor(
    private readonly run: Run,
    readonly resultsHistory: SurveyResultsHistoryRepository,
  ) {}
  private async mutate<T>(
    tx: Transaction,
    owner: { workspaceId: string; surveyId: string; roomId?: string; ownerId: string },
    key: string,
    input: unknown,
    work: () => Promise<T>,
    compatibleRetryInput?: unknown,
  ): Promise<T> {
    const requestHash = hash(input);
    const previous = await tx.receipt(owner.ownerId, key);
    if (previous) {
      if (
        previous.requestHash !== requestHash &&
        (compatibleRetryInput === undefined || previous.requestHash !== hash(compatibleRetryInput))
      )
        throw new SurveyError(
          "IDEMPOTENCY_CONFLICT",
          "This retry key was already used for a different operation",
        );
      return structuredClone(previous.receipt) as T;
    }
    const receipt = await work();
    await tx.remember({ ...owner, roomId: owner.roomId ?? null, key, requestHash, receipt });
    return receipt;
  }
  private async insertDraft(
    tx: Transaction,
    workspaceId: string,
    id: string,
    draft: SurveyDraft,
    policy: SurveyWritePolicy,
    provenance?: SurveyRecord["provenance"],
  ) {
    requireSurveyWriter(draft, policy);
    const record: SurveyRecord = {
      schemaVersion: draft.schemaVersion,
      id,
      workspaceId,
      draft: SurveyDraftSchema.parse(draft),
      revision: 0,
      status: "draft",
      versionId: null,
      publishedRevision: null,
      folderId: null,
      ...(provenance ? { provenance } : {}),
    };
    await tx.put("surveys", record, { insert: true });
    return record;
  }

  private withPrivateTemplates<T>(
    scope: PrivateSurveyTemplateScope,
    work: (templates: PrivateSurveyTemplateStore, tx: Transaction) => Promise<T>,
  ) {
    return this.run(
      scope.workspaceId,
      (tx) => {
        if (!tx.privateTemplates) throw new Error("Missing Survey template scope");
        return work(tx.privateTemplates, tx);
      },
      false,
      { privateTemplate: scope },
    );
  }

  listPrivateSurveyTemplates(scope: PrivateSurveyTemplateScope) {
    return this.withPrivateTemplates(scope, (templates) =>
      templates.list(privateSurveyTemplateLimit),
    );
  }

  getPrivateSurveyTemplate(scope: PrivateSurveyTemplateScope, id: string) {
    return this.withPrivateTemplates(scope, async (templates) => {
      const row = await templates.get(id.toLowerCase());
      return row?.draft ? privateSurveyTemplateRecord(row.id, row.draft, row.createdAt) : null;
    });
  }

  getPrivateSurveyTemplateSource(
    scope: PrivateSurveyTemplateScope,
    sourceId: string,
    allowPreview = true,
    policy: PrivateSurveyTemplateWritePolicy = {},
  ) {
    return this.withPrivateTemplates(scope, async (_templates, tx) => {
      await this.requireNewPrivateTemplateWrite(tx, scope.workspaceId, allowPreview, policy);
      return privateTemplateSource(await tx.get("surveys", sourceId.toLowerCase()));
    });
  }

  deletePrivateSurveyTemplate(scope: PrivateSurveyTemplateScope, id: string) {
    return this.withPrivateTemplates(scope, (templates) => templates.remove(id.toLowerCase()));
  }

  private async requireNewPrivateTemplateWrite(
    tx: Transaction,
    workspaceId: string,
    allowed: boolean,
    policy: PrivateSurveyTemplateWritePolicy,
  ) {
    if (!allowed) throw new PrivateSurveyTemplateError("AUTHORING_UNAVAILABLE");
    if (policy.featurePolicyRevision !== undefined)
      await tx.assertPrivateTemplatePolicy(policy.featurePolicyRevision);
    if (policy.authoringPolicy)
      await tx.assertSurveyAuthoringPlan(
        workspaceId,
        policy.authoringPolicy,
        () => new PrivateSurveyTemplateError("AUTHORING_UNAVAILABLE"),
      );
  }

  savePrivateSurveyTemplate(
    input: SavePrivateSurveyTemplateInput,
    allowNewTemplate = true,
    policy: PrivateSurveyTemplateWritePolicy = {},
  ) {
    return this.withPrivateTemplates(input, async (templates, tx) => {
      const id = input.id.toLowerCase();
      const sourceId = input.sourceId.toLowerCase();
      const requestHash = hash(["private_survey_template_save", sourceId, input.sourceRevision]);
      const prior = await templates.get(id);
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new PrivateSurveyTemplateError("IDEMPOTENCY_CONFLICT");
        if (!prior.draft) throw new PrivateSurveyTemplateError("TEMPLATE_UNAVAILABLE");
        return {
          status: "replayed" as const,
          template: privateSurveyTemplateRecord(id, prior.draft, prior.createdAt),
        };
      }
      await this.requireNewPrivateTemplateWrite(tx, input.workspaceId, allowNewTemplate, policy);
      const { draft } = privateTemplateSource(
        await tx.get("surveys", sourceId),
        input.sourceRevision,
      );
      if ((await templates.list(privateSurveyTemplateLimit)).length >= privateSurveyTemplateLimit)
        throw new PrivateSurveyTemplateError("TEMPLATE_LIMIT");
      const createdAt = new Date();
      await templates.insert({ id, requestHash, draft, createdAt });
      return {
        status: "created" as const,
        template: privateSurveyTemplateRecord(id, draft, createdAt),
      };
    });
  }

  usePrivateSurveyTemplate(
    input: UsePrivateSurveyTemplateInput,
    allowNewDraft = true,
    policy: PrivateSurveyTemplateWritePolicy = {},
  ) {
    return this.withPrivateTemplates(input, async (templates, tx) => {
      const { workspaceId, actorId } = input;
      const id = input.id.toLowerCase();
      const parsed = PrivateSurveyTemplateUseSchema.safeParse({
        requestId: input.requestId,
        title: input.title,
        description: input.description,
      });
      if (!parsed.success)
        throw new SurveyError("VALIDATION_ERROR", "Check the new Survey's title and description");
      const { requestId, title, description } = parsed.data;
      const requestHash = hash(["private_survey_template_use", id, title, description]);
      const prior = await templates.getUse(requestId);
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new PrivateSurveyTemplateError("IDEMPOTENCY_CONFLICT");
        const survey = await tx.get("surveys", prior.surveyId);
        if (!survey || survey.status === "archived")
          throw new PrivateSurveyTemplateError("IMPORT_TARGET_UNAVAILABLE");
        return { status: "replayed" as const, surveyId: prior.surveyId };
      }
      await this.requireNewPrivateTemplateWrite(tx, workspaceId, allowNewDraft, policy);
      const template = await templates.get(id);
      if (!template?.draft) throw new PrivateSurveyTemplateError("TEMPLATE_UNAVAILABLE");
      requireSurveyWriter(template.draft, policy);
      if (template.draft.schemaVersion === 3 && policy.pagePolicy)
        await tx.assertSurveyAuthoringPlan(workspaceId, policy.pagePolicy);

      const draft = copySurveyDraftWithIds({ ...template.draft, title, description }, () =>
        randomUUID(),
      );
      const survey = await this.insertDraft(tx, workspaceId, randomUUID(), draft, policy);
      await templates.recordUse(requestId, { requestHash, surveyId: survey.id });
      await tx.recordAudit({
        workspaceId,
        actorId,
        action: "survey.created",
        targetType: "survey",
        targetId: survey.id,
        requestId: input.auditRequestId ?? requestId,
        metadata: { source: "private_survey_template" },
      });
      return { status: "created" as const, surveyId: survey.id };
    });
  }

  create(
    workspaceId: string,
    id: string,
    draft: SurveyDraft,
    key: string,
    policy: SurveyWritePolicy = {},
  ) {
    const legacyDraft = { ...draft, schemaVersion: 1 as const };
    // Creation requests generate their draft on the server. A version-only writer upgrade
    // must still replay an accepted v1 receipt, without rewriting it or relaxing content checks.
    const compatibleRetryInput =
      draft.schemaVersion === 2 && SurveyDraftSchema.safeParse(legacyDraft).success
        ? { action: "create", draft: legacyDraft }
        : undefined;
    return this.run(workspaceId, async (tx) =>
      this.mutate(
        tx,
        { workspaceId, surveyId: id, ownerId: id },
        key,
        { action: "create", draft },
        () => this.insertDraft(tx, workspaceId, id, draft, policy),
        compatibleRetryInput,
      ),
    );
  }
  createReviewedBrief(input: ReviewedBriefSurveyCreation, allowNewDraft = true) {
    const { actorId, reviewedIntentDigest, language } = input;
    return this.createReviewedDraft(
      input,
      { action: "create_reviewed_brief", actorId, reviewedIntentDigest, language },
      async () => {
        if (!allowNewDraft) throw reviewedBriefUnavailable();
        return {
          draft: input.draft,
          provenance: { source: "reviewed_brief", version: 1, language },
        };
      },
    );
  }
  createSourceBrief(
    input: SourceBriefSurveyCreation,
    allowNewDraft: boolean,
    assertStarterCurrent: (starter: NonNullable<RoundBriefCatalogRefs["starter"]>) => void,
  ) {
    const { actorId, workspaceId, sessionId, now } = input;
    const approval = CreateSourceSurveyBriefDraftSchema.safeParse({
      creationRequestId: input.creationRequestId,
      creationContext: { actorId, workspaceId },
      jobId: input.jobId,
      proposalRevision: input.proposalRevision,
      selection: input.selection,
      pageBreaks: input.pageBreaks,
      templateStructure: input.templateStructure,
      reviewed: true,
    });
    if (!approval.success || !Number.isFinite(now.getTime()))
      throw new SurveyBriefProposalError("SOURCE_CONFLICT");
    const { jobId, proposalRevision, selection, pageBreaks, templateStructure } = approval.data;
    // Accepted flat creations predate page grouping and retain their original receipt hash.
    const intent = [
      "create_source_brief",
      workspaceId,
      actorId,
      sessionId,
      jobId,
      proposalRevision,
      selection,
      ...(pageBreaks ? [pageBreaks] : []),
      ...(templateStructure ? [{ templateStructure }] : []),
    ];
    return this.createReviewedDraft(
      input,
      intent,
      async (tx) => {
        if (!allowNewDraft) throw new SurveyBriefProposalError("UNAVAILABLE");
        const { brief, proposal, catalog } = await tx.readSourceBrief({
          workspaceId,
          actorId,
          sessionId,
          jobId,
          proposalRevision,
          questionIndices: selection.map(({ index }) => index),
          featurePolicyRevision: input.featurePolicyRevision,
          now,
        });
        if (catalog?.starter) assertStarterCurrent(catalog.starter);
        const reviewed = templateStructure
          ? await resolveReviewedBriefTemplateStructure(tx, templateStructure, selection)
          : { selection, pageBreaks };
        const { basis, provider, model, sourceDigest } = proposal;
        const provenance = { version: 1 as const, language: brief.language, provider, model };
        return {
          draft: createSourceSurveyBriefDraft(
            brief,
            proposal,
            reviewed.selection,
            randomUUID,
            reviewed.pageBreaks,
          ),
          provenance:
            basis === "reviewed-brief"
              ? { source: "reviewed_brief_ai", ...provenance, briefDigest: sourceDigest }
              : { source: "source_brief", ...provenance, sourceDigest },
        };
      },
      { sessionId, now },
    );
  }
  private createReviewedDraft(
    input: ReviewedSurveyCreationIdentity,
    intent: unknown,
    build: (
      tx: Transaction,
    ) => Promise<{ draft: SurveyDraft; provenance: NonNullable<SurveyRecord["provenance"]> }>,
    sourceSession?: SurveyBriefSession,
  ) {
    const { workspaceId, id, actorId, creationRequestId, featurePolicyRevision } = input;
    return this.run(
      workspaceId,
      async (tx) => {
        let created: SurveyRecord | undefined;
        // Keep only the new Survey ID in the receipt. An exact replay reads the current
        // Survey so edits, publication and archiving after creation are preserved.
        await this.mutate(
          tx,
          { workspaceId, surveyId: id, ownerId: id },
          creationRequestId,
          intent,
          async () => {
            const { draft, provenance } = await build(tx);
            const pagePolicy = draft.schemaVersion === 3 ? input.pagePolicy : undefined;
            if (pagePolicy) await tx.assertSurveyAuthoringPlan(workspaceId, pagePolicy);
            created = await this.insertDraft(
              tx,
              workspaceId,
              id,
              draft,
              pagePolicy ? { maximumSchemaVersion: 3 } : {},
              provenance,
            );
            await tx.recordAudit({
              workspaceId,
              actorId,
              action: "survey.created",
              targetType: "survey",
              targetId: id,
              requestId: input.requestId,
              metadata: {
                source: provenance.source,
                contentLocale: provenance.language,
                contentVersion: 1,
              },
            });
            return { id };
          },
        );
        return created
          ? { status: "created" as const, survey: created }
          : { status: "replayed" as const, survey: requireRecord(await tx.get("surveys", id)) };
      },
      false,
      { reviewedBrief: { actorId, featurePolicyRevision, sourceSession } },
    );
  }
  list(workspaceId: string) {
    return this.run(workspaceId, (tx) => tx.list("surveys"));
  }
  get(workspaceId: string, id: string) {
    return this.run(workspaceId, (tx) => tx.get("surveys", id));
  }
  organize(
    workspaceId: string,
    id: string,
    folderId: string | null,
    expected: number,
    key: string,
  ) {
    return this.run(workspaceId, async (tx) => {
      const record = requireRecord(await tx.get("surveys", id));
      return this.mutate(
        tx,
        { workspaceId, surveyId: id, ownerId: id },
        key,
        { action: "organize", folderId, expected },
        async () => {
          revision(record.revision, expected);
          if (folderId && !(await tx.folderExists(folderId)))
            throw new SurveyError("NOT_FOUND", "Selected folder not found in this workspace");
          // Filing advances the editor revision while retaining the draft's update time.
          record.folderId = folderId;
          if (record.publishedRevision === record.revision) record.publishedRevision++;
          record.revision++;
          await tx.put("surveys", record, { preserveUpdatedAt: true });
          return record;
        },
      );
    });
  }
  save(
    workspaceId: string,
    id: string,
    draft: SurveyDraft,
    expected: number,
    key: string,
    policy: SurveyWritePolicy = {},
  ) {
    return this.run(workspaceId, async (tx) => {
      const record = requireRecord(await tx.get("surveys", id));
      return this.mutate(
        tx,
        { workspaceId, surveyId: id, ownerId: id },
        key,
        { action: "save", draft, expected },
        async () => {
          revision(record.revision, expected);
          if (record.status === "archived")
            throw new SurveyError(
              "VALIDATION_ERROR",
              "Duplicate an archived survey before editing it",
            );
          requireSurveyWriter(draft, policy);
          if (record.draft.schemaVersion === 4) requireSurveyWriter(record.draft, policy);
          if (record.draft.schemaVersion === 3 && draft.schemaVersion !== 3)
            throw new SurveyError(
              "VALIDATION_ERROR",
              "Paged Surveys cannot be downgraded to a flat schema",
            );
          record.draft = SurveyDraftSchema.parse(draft);
          record.schemaVersion = record.draft.schemaVersion;
          record.revision++;
          await tx.put("surveys", record);
          return record;
        },
      );
    });
  }
  publish(
    workspaceId: string,
    id: string,
    expected: number,
    key: string,
    limit: number | null,
    policy: SurveyWritePolicy = {},
  ) {
    return this.run(
      workspaceId,
      async (tx) => {
        const record = requireRecord(await tx.get("surveys", id));
        return this.mutate(
          tx,
          { workspaceId, surveyId: id, ownerId: id },
          key,
          { action: "publish", expected },
          async () => {
            revision(record.revision, expected);
            if (record.status === "archived")
              throw new SurveyError(
                "VALIDATION_ERROR",
                "Duplicate an archived survey before publishing",
              );
            requireSurveyWriter(record.draft, policy);
            const content = SurveyContentSchema.parse(record.draft);
            if (
              record.status !== "published" &&
              limit !== null &&
              (await tx.countPublished(workspaceId)) >= limit
            )
              throw new PublishedQuizLimitError(limit);
            if (record.publishedRevision !== record.revision || !record.versionId) {
              const version: SurveyVersion = {
                schemaVersion: content.schemaVersion,
                id: randomUUID(),
                workspaceId,
                surveyId: id,
                content,
                revision: record.revision,
              };
              await tx.put("survey_versions", version, { insert: true });
              record.versionId = version.id;
            }
            record.status = "published";
            record.publishedRevision = record.revision;
            await tx.put("surveys", record);
            return record;
          },
        );
      },
      true,
    );
  }
  archive(workspaceId: string, id: string, expected: number, key: string) {
    return this.run(
      workspaceId,
      async (tx) => {
        const record = requireRecord(await tx.get("surveys", id));
        return this.mutate(
          tx,
          { workspaceId, surveyId: id, ownerId: id },
          key,
          { action: "archive", expected },
          async () => {
            revision(record.revision, expected);
            record.status = "archived";
            record.revision++;
            await tx.put("surveys", record);
            return record;
          },
        );
      },
      true,
    );
  }
  /**
   * Read an already accepted room creation without opening a new room. Call createRoom with the
   * full retry input afterward: only its request fingerprint can authorize a successful replay.
   */
  getRoomCreation(workspaceId: string, surveyId: string, key: string): Promise<SurveyRoom | null> {
    return this.run(workspaceId, async (tx) => {
      const previous = await tx.receipt(surveyId, key);
      if (
        !previous ||
        previous.workspaceId !== workspaceId ||
        previous.surveyId !== surveyId ||
        !previous.roomId ||
        !previous.receipt ||
        typeof previous.receipt !== "object"
      )
        return null;
      const accepted = previous.receipt as Partial<SurveyRoom>;
      if (
        accepted.id !== previous.roomId ||
        accepted.workspaceId !== workspaceId ||
        accepted.surveyId !== surveyId
      )
        return null;
      const room = await tx.get("survey_feedback_rooms", previous.roomId);
      return room?.workspaceId === workspaceId && room.surveyId === surveyId ? room : null;
    });
  }
  createRoom(
    workspaceId: string,
    id: string,
    expected: number,
    key: string,
    settings: {
      code: string;
      closesAt: string;
      expiresAt: string;
      participantLimit: number;
      windowDays: number;
      /** Stable for retries of this creation request; never a plaintext password. */
      joinPasswordHash?: string | null;
      /** A previously accepted retry must never create a replacement after deletion. */
      replayOnly?: boolean;
      maximumSchemaVersion?: 2 | 3;
    },
  ) {
    return this.run(workspaceId, async (tx) => {
      const survey = requireRecord(await tx.get("surveys", id));
      const roomId = randomUUID();
      return this.mutate(
        tx,
        { workspaceId, surveyId: id, roomId, ownerId: id },
        key,
        {
          action: "room.create",
          expected,
          windowDays: settings.windowDays,
          ...(settings.joinPasswordHash ? { joinPasswordHash: settings.joinPasswordHash } : {}),
        },
        async () => {
          if (settings.replayOnly)
            throw new SurveyError("NOT_FOUND", "The accepted Survey room is no longer available");
          revision(survey.revision, expected);
          if (
            survey.status !== "published" ||
            survey.publishedRevision !== survey.revision ||
            !survey.versionId
          )
            throw new SurveyError(
              "VALIDATION_ERROR",
              "Save and publish your latest changes before sharing this survey",
            );
          const version = requireRecord(await tx.get("survey_versions", survey.versionId));
          requireSurveyWriter(version.content, settings);
          const closesAt = Date.parse(settings.closesAt);
          const expiresAt = Date.parse(settings.expiresAt);
          if (!Number.isFinite(closesAt) || !Number.isFinite(expiresAt) || expiresAt <= closesAt)
            throw new SurveyError(
              "VALIDATION_ERROR",
              "The survey must retain results after its submission deadline",
            );
          const room: SurveyRoom = {
            schemaVersion: version.content.schemaVersion,
            id: roomId,
            workspaceId,
            surveyId: id,
            versionId: version.id,
            content: version.content,
            code: settings.code,
            joinPasswordHash: settings.joinPasswordHash ?? null,
            closesAt: settings.closesAt,
            expiresAt: settings.expiresAt,
            participantLimit: settings.participantLimit,
            closed: false,
            identityPolicy: "organizer_blind",
          };
          await tx.put("survey_feedback_rooms", room, { insert: true });
          return room;
        },
      );
    });
  }
  getRoom(id: string, workspaceId: string | null = null) {
    return this.run(workspaceId, (tx) => tx.get("survey_feedback_rooms", id));
  }
  listRooms(workspaceId: string) {
    return this.run(workspaceId, (tx) => tx.list("survey_feedback_rooms"));
  }
  admit(
    id: string,
    tokenHash: string,
    clock: Date | (() => Date),
    maximumSchemaVersion: 2 | 3 | 4 = 2,
  ) {
    return this.run(
      null,
      async (tx) => {
        const room = requireRecord(await tx.get("survey_feedback_rooms", id));
        requireSurveyReader(room, maximumSchemaVersion);
        const now = typeof clock === "function" ? clock() : clock;
        open(room, now);
        const guests = await tx.list("survey_guests", id);
        const existing = guests.find((g) => g.tokenHash === tokenHash);
        if (existing) return this.attemptView(room, existing);
        try {
          await tx.assertAudienceAdmission(room.workspaceId);
        } catch (error) {
          if (error instanceof PlatformError && error.code === "ADMISSION_RESTRICTED")
            throw new SurveyError(error.code, error.message);
          throw error;
        }
        if (guests.length >= room.participantLimit)
          throw new SurveyError(
            "PARTICIPANT_LIMIT",
            "This survey has reached its participation limit",
          );
        const guest: Guest = {
          schemaVersion: room.schemaVersion,
          id: randomUUID(),
          workspaceId: room.workspaceId,
          roomId: id,
          tokenHash,
          revision: 0,
          responses: {},
          finalized: false,
          receipt: null,
        };
        await tx.put("survey_guests", guest, { insert: true });
        return this.attemptView(room, guest);
      },
      false,
      { admissionRoomId: id },
    );
  }
  private attemptView(room: SurveyRoom, guest: Guest) {
    compatibleGuest(room, guest);
    return {
      schemaVersion: room.schemaVersion,
      responseSchemaVersion: guest.schemaVersion,
      roomId: room.id,
      content: room.content,
      closesAt: room.closesAt,
      closed: room.closed,
      revision: guest.revision,
      responses: guest.responses,
      finalized: guest.finalized,
      receipt: guest.receipt,
    };
  }
  attempt(id: string, tokenHash: string, now: Date, maximumSchemaVersion: 2 | 3 | 4 = 2) {
    return this.run(null, async (tx) => {
      const room = requireRecord(await tx.get("survey_feedback_rooms", id));
      requireSurveyReader(room, maximumSchemaVersion);
      if (new Date(room.expiresAt) <= now)
        throw new SurveyError("NOT_FOUND", "This survey has expired");
      const guest = authorized(
        (await tx.list("survey_guests", id)).find((g) => g.tokenHash === tokenHash),
        tokenHash,
      );
      return this.attemptView(room, guest);
    });
  }
  respond(
    id: string,
    tokenHash: string,
    responses: unknown,
    expected: number,
    key: string,
    final: boolean,
    clock: Date | (() => Date),
    maximumSchemaVersion: 2 | 3 | 4 = 2,
  ) {
    return this.run(null, async (tx) => {
      const room = requireRecord(await tx.get("survey_feedback_rooms", id));
      requireSurveyReader(room, maximumSchemaVersion);
      const now = typeof clock === "function" ? clock() : clock;
      if (new Date(room.expiresAt) <= now)
        throw new SurveyError("NOT_FOUND", "This survey has expired");
      const guest = authorized(
        (await tx.list("survey_guests", id)).find((g) => g.tokenHash === tokenHash),
        tokenHash,
      );
      compatibleGuest(room, guest);
      if (room.content.schemaVersion === 4) {
        const issues = validateSurveyBranchingResponses(room.content, responses, final);
        if (issues.length)
          throw new SurveyError("VALIDATION_ERROR", "Select valid responses for visible questions");
      }
      const normalizedResponses = SurveyResponsesSchema.parse(responses);
      return this.mutate(
        tx,
        { workspaceId: room.workspaceId, surveyId: room.surveyId, roomId: id, ownerId: guest.id },
        key,
        { action: final ? "submit" : "save", responses: normalizedResponses, expected },
        async () => {
          open(room, typeof clock === "function" ? clock() : clock);
          revision(guest.revision, expected);
          if (guest.finalized)
            throw new SurveyError("VALIDATION_ERROR", "This survey has already been submitted");
          const issues =
            room.content.schemaVersion === 4
              ? []
              : validateSurveyResponses(room.content, normalizedResponses, final);
          if (issues.length) throw new SurveyError("VALIDATION_ERROR", issues.join(". "));
          guest.responses = normalizedResponses;
          guest.revision++;
          guest.finalized = final;
          if (final) guest.receipt = randomUUID();
          await tx.put("survey_guests", guest);
          return this.attemptView(room, guest);
        },
      );
    });
  }
  results(workspaceId: string, id: string, now: Date) {
    return this.run(workspaceId, async (tx) => {
      const room = requireRecord(await tx.get("survey_feedback_rooms", id));
      if (new Date(room.expiresAt) <= now)
        throw new SurveyError("NOT_FOUND", "This survey has expired");
      if (room.content.schemaVersion === 4)
        throw new SurveyError(
          "SURVEY_BRANCHING_RESULTS_NOT_AVAILABLE",
          "Conditional Survey results are not available yet",
        );
      if ((room.closed || new Date(room.closesAt) <= now) && (!room.closed || !room.closedAt)) {
        // Final publication fences queued submissions carrying older request timestamps.
        room.closed = true;
        room.closedAt ??= new Date(
          Math.min(Date.parse(room.closesAt), now.getTime()),
        ).toISOString();
        await tx.put("survey_feedback_rooms", room);
      }
      return surveyAggregate(
        room.content,
        (await tx.list("survey_guests", id)).filter((g) => g.finalized).map((g) => g.responses),
        room.closed || new Date(room.closesAt) <= now,
      );
    });
  }
  close(workspaceId: string, id: string) {
    return this.run(workspaceId, async (tx) => {
      const room = requireRecord(await tx.get("survey_feedback_rooms", id));
      const now = new Date();
      room.closedAt ??= room.closed
        ? new Date(Math.min(Date.parse(room.closesAt), now.getTime())).toISOString()
        : now.toISOString();
      room.closed = true;
      await tx.put("survey_feedback_rooms", room);
    });
  }
  deleteRoom(workspaceId: string, id: string) {
    return this.run(workspaceId, async (tx) => {
      requireRecord(await tx.get("survey_feedback_rooms", id));
      await tx.remove("survey_feedback_rooms", id);
    });
  }
}

class MemorySurveyStore {
  readonly surveys = new Map<string, SurveyRecord>();
  readonly survey_versions = new Map<string, SurveyVersion>();
  readonly survey_feedback_rooms = new Map<string, SurveyRoom>();
  readonly resultsHistory = new MemorySurveyResultsHistory(this.survey_feedback_rooms, (read) =>
    this.queue.then(read),
  );
  readonly survey_guests = new Map<string, Guest>();
  private receipts = new Map<string, Receipt>();
  private readonly templates = new MemoryPrivateSurveyTemplates();
  private readonly erasedTemplateActors = new Set<string>();
  private readonly erasedTemplateWorkspaces = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  getSessionSummarySource(
    workspaceId: string,
    kind: "presentation" | "survey",
    sourceId: string,
    now: Date,
    freeze = false,
  ) {
    if (kind !== "survey") return null;
    const room = this.survey_feedback_rooms.get(sourceId);
    if (!room || room.workspaceId !== workspaceId) return null;
    if (freeze && (room.closed || new Date(room.closesAt) <= now)) {
      room.closed = true;
      room.closedAt ??= new Date(Math.min(Date.parse(room.closesAt), now.getTime())).toISOString();
    }
    return {
      ready: room.closed || new Date(room.closesAt) <= now,
      expiresAt: new Date(room.expiresAt),
    };
  }
  constructor(private readonly parent: MemoryRepository) {}

  private assertReviewedBriefAccess(
    workspaceId: string | null,
    actorId: string,
    featurePolicyRevision: number,
  ) {
    const { memoryStore } = getMemoryPlatformRepository(this.parent);
    // A platform transaction can be waiting on a queued Survey read.
    if (memoryStore.busy) throw reviewedBriefPolicyChanged();
    const actor = this.parent.users.get(actorId);
    const member = this.parent.workspaceMembers.get(`${workspaceId}:${actorId}`);
    if (
      !actor ||
      actor.deletedAt ||
      (member?.role !== "owner" && member?.role !== "editor") ||
      !workspaceId ||
      !this.parent.workspaces.has(workspaceId) ||
      this.parent.workspaceMediaDeletionClaims.has(workspaceId)
    )
      throw reviewedBriefEditorRequired();
    const workspace = memoryStore.getSync<OrganizationWorkspaceRecord>("workspace", workspaceId);
    const organization =
      workspace &&
      memoryStore.getSync<OrganizationRecord>("organization", workspace.organizationId);
    if (workspace?.status !== "active" || organization?.status !== "active")
      throw reviewedBriefUnavailable();
    const policy = memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
    if ((policy?.revision ?? 0) !== featurePolicyRevision) throw reviewedBriefPolicyChanged();
  }

  private assertSourceBriefSession(
    workspaceId: string | null,
    actorId: string,
    { sessionId, now }: SurveyBriefSession,
  ) {
    const creator = this.parent.getCreatorBySessionId(
      sessionId,
      new Date(Math.max(now.getTime(), Date.now())),
    );
    if (creator?.userId !== actorId || creator.workspaceId !== workspaceId)
      throw new SurveyBriefProposalError("SOURCE_NOT_FOUND");
  }

  private assertPrivateTemplateAccess({ workspaceId, actorId }: PrivateSurveyTemplateScope) {
    const { memoryStore } = getMemoryPlatformRepository(this.parent);
    if (memoryStore.busy) throw new PrivateSurveyTemplateError("POLICY_CHANGED");
    const actor = this.parent.users.get(actorId);
    const membership = this.parent.workspaceMembers.get(`${workspaceId}:${actorId}`);
    if (
      !actor ||
      actor.deletedAt ||
      (membership?.role !== "owner" && membership?.role !== "editor") ||
      !this.parent.workspaces.has(workspaceId) ||
      this.erasedTemplateActors.has(actorId) ||
      this.erasedTemplateWorkspaces.has(workspaceId)
    )
      throw new PrivateSurveyTemplateError("FORBIDDEN");
    if (!isMemoryAuthoringWorkspaceActive(this.parent, workspaceId))
      throw new PrivateSurveyTemplateError("AUTHORING_UNAVAILABLE");
  }

  private assertPrivateTemplatePolicy(revision: number) {
    const { memoryStore } = getMemoryPlatformRepository(this.parent);
    const policy = memoryStore.getSync<ProductFeaturePolicy>("feature_policy", "global");
    if ((policy?.revision ?? 0) !== revision)
      throw new PrivateSurveyTemplateError("POLICY_CHANGED");
  }

  private assertSurveyAuthoringPlan(
    workspaceId: string,
    policy: ReviewedBriefPagePolicy,
    unavailable: () => Error = surveyPagesNotEnabled,
  ) {
    const plan = policy.communityMode ? "team" : this.parent.getPlanSync(workspaceId);
    if (!policy.allowsPlan(plan)) throw unavailable();
  }

  run: Run = (workspaceId, work, _publication = false, scope = {}) => {
    const { admissionRoomId, reviewedBrief, privateTemplate } = scope;
    const execute = async () => {
      const staged =
        reviewedBrief || privateTemplate
          ? {
              surveys: new Map<string, SurveyRecord>(),
              receipts: new Map<string, Receipt>(),
            }
          : null;
      const templateStage = privateTemplate && this.templates.stage(privateTemplate);
      if (privateTemplate) this.assertPrivateTemplateAccess(privateTemplate);
      if (reviewedBrief) {
        this.assertReviewedBriefAccess(
          workspaceId,
          reviewedBrief.actorId,
          reviewedBrief.featurePolicyRevision,
        );
        if (reviewedBrief.sourceSession)
          this.assertSourceBriefSession(
            workspaceId,
            reviewedBrief.actorId,
            reviewedBrief.sourceSession,
          );
      }
      let sourceApproval: SurveyBriefProposalAccess | undefined;
      let reviewedTemplateRead = false;
      let privatePolicyRevision: number | undefined;
      const planApprovals: Array<Parameters<MemorySurveyStore["assertSurveyAuthoringPlan"]>> = [];
      const rollback =
        staged === null
          ? structuredClone({
              surveys: this.surveys,
              survey_versions: this.survey_versions,
              survey_feedback_rooms: this.survey_feedback_rooms,
              survey_guests: this.survey_guests,
              receipts: this.receipts,
            })
          : null;
      const auditEvents: AuditEventRecord[] = [];
      const reservedClaims: Array<{
        code: string;
        artifactId: string;
        previous?: LiveRoomCodeRecord;
      }> = [];
      const tx: Transaction = {
        assertAudienceAdmission: async (workspace) =>
          assertAudienceAdmissionInMemory(this.parent, workspace),
        folderExists: async (id) =>
          this.parent.folders.get(id)?.workspaceId === workspaceId &&
          this.parent.folders.get(id)?.artifactType === "survey",
        get: async (table, id) => {
          const row =
            (table === "surveys" ? staged?.surveys.get(id) : undefined) ?? this[table].get(id);
          return row && (!workspaceId || row.workspaceId === workspaceId)
            ? (compatibleDocument(table, structuredClone(row)) as never)
            : null;
        },
        list: async (table, roomId) =>
          [...this[table].values()]
            .filter(
              (r) =>
                (!workspaceId || r.workspaceId === workspaceId) &&
                (!roomId || ("roomId" in r && r.roomId === roomId)),
            )
            .map((r) => compatibleDocument(table, structuredClone(r))) as never,
        put: async (table, row, { insert, preserveUpdatedAt } = {}) => {
          if (staged && (table !== "surveys" || !insert))
            throw new Error("Staged Survey creation can only insert Surveys");
          if (table === "surveys") {
            const survey = row as SurveyRecord;
            if (survey.folderId) {
              const folder = this.parent.folders.get(survey.folderId);
              if (
                !folder ||
                folder.workspaceId !== survey.workspaceId ||
                folder.artifactType !== "survey"
              )
                throw new SurveyError(
                  "NOT_FOUND",
                  "Selected folder not found in this content library",
                );
            }
            if (!preserveUpdatedAt) survey.updatedAt = new Date().toISOString();
          }
          if (table === "survey_feedback_rooms" && insert) {
            const room = row as SurveyRoom;
            await this.parent.assertWorkspaceLiveSessionCreationAllowed(room.workspaceId);
            reservedClaims.push({
              code: room.code,
              artifactId: room.id,
              previous: this.parent.liveRoomCodes.get(room.code),
            });
            await this.parent.claimLiveRoomCode({
              code: room.code,
              workspaceId: room.workspaceId,
              artifactType: "feedback_room",
              artifactId: room.id,
              createdAt: new Date(),
              expiresAt: new Date(room.closesAt),
            });
            this.parent.assertNewRoomLaunchAllowed(room.workspaceId);
          }
          if (insert && (this[table].has(row.id) || staged?.surveys.has(row.id)))
            throw new SurveyError("IDEMPOTENCY_CONFLICT", "This identifier is already used");
          if (staged) staged.surveys.set(row.id, structuredClone(row as SurveyRecord));
          else (this[table] as Map<string, Documents[Table]>).set(row.id, structuredClone(row));
        },
        remove: async (table, id) => {
          if (staged) throw new Error("Staged Survey creation cannot remove Survey records");
          const row = this[table].get(id);
          this[table].delete(id);
          if (table === "survey_feedback_rooms" && row) this.deleteRoomData(id, row.workspaceId);
        },
        countPublished: async (ws) =>
          [...this.parent.quizzes.values()].filter(
            (q) => q.workspaceId === ws && q.status === "published",
          ).length + this.publishedSurveyCount(ws),
        receipt: async (owner, key) => {
          const receiptKey = `${owner}:${key}`;
          const r = staged?.receipts.get(receiptKey) ?? this.receipts.get(receiptKey);
          return r && (!workspaceId || r.workspaceId === workspaceId) ? structuredClone(r) : null;
        },
        remember: async (receipt) => {
          (staged?.receipts ?? this.receipts).set(
            `${receipt.ownerId}:${receipt.key}`,
            structuredClone(receipt),
          );
        },
        recordAudit: (input) => this.parent.recordAudit(input, auditEvents),
        assertSurveyAuthoringPlan: async (workspaceId, policy, unavailable) => {
          this.assertSurveyAuthoringPlan(workspaceId, policy, unavailable);
          planApprovals.push([workspaceId, policy, unavailable]);
        },
        assertPrivateTemplatePolicy: async (revision) => {
          this.assertPrivateTemplatePolicy(revision);
          privatePolicyRevision = revision;
        },
        privateTemplates: templateStage?.store,
        readReviewedBriefTemplateDraft: async (id) => {
          if (!workspaceId || !reviewedBrief) throw new Error("Missing reviewed Survey scope");
          reviewedTemplateRead = true;
          const { store } = this.templates.stage({ workspaceId, actorId: reviewedBrief.actorId });
          return (await store.get(id))?.draft ?? null;
        },
        readSourceBrief: async (input) => {
          sourceApproval = input;
          return readMemorySurveyBriefForCreation(this.parent, input);
        },
      };
      try {
        const result = await work(tx);
        // Publish staged writes in the same turn as the final access check.
        if (reviewedBrief) {
          this.assertReviewedBriefAccess(
            workspaceId,
            reviewedBrief.actorId,
            reviewedBrief.featurePolicyRevision,
          );
          const { actorId, sourceSession } = reviewedBrief;
          // Account erasure can clear private templates outside the Survey queue.
          if (
            reviewedTemplateRead &&
            (this.erasedTemplateActors.has(actorId) ||
              this.erasedTemplateWorkspaces.has(workspaceId!))
          )
            throw new SurveyBriefProposalError("TEMPLATE_STRUCTURE_UNAVAILABLE");
          // A job or source can change during an awaited draft or audit write.
          // Re-read the approved job immediately before publishing staged writes.
          if (sourceApproval) readMemorySurveyBriefForCreation(this.parent, sourceApproval);
          else if (sourceSession)
            this.assertSourceBriefSession(workspaceId, actorId, sourceSession);
        }
        if (privateTemplate) {
          this.assertPrivateTemplateAccess(privateTemplate);
          if (privatePolicyRevision !== undefined)
            this.assertPrivateTemplatePolicy(privatePolicyRevision);
        }
        if (staged) {
          for (const approval of planApprovals) this.assertSurveyAuthoringPlan(...approval);
          for (const [id, row] of staged.surveys) this.surveys.set(id, row);
          for (const [key, receipt] of staged.receipts) this.receipts.set(key, receipt);
          templateStage?.commit();
        }
        this.parent.audits.push(...auditEvents);
        return result;
      } catch (error) {
        if (!rollback) throw error;
        for (const table of [
          "surveys",
          "survey_versions",
          "survey_feedback_rooms",
          "survey_guests",
        ] as const) {
          this[table].clear();
          for (const [id, row] of rollback[table])
            (this[table] as Map<string, Documents[Table]>).set(id, row);
        }
        // Folder deletion can occur while an asynchronous Survey transaction is running.
        // Never restore a stale folder assignment from its rollback snapshot.
        for (const survey of this.surveys.values()) {
          if (survey.folderId && !this.parent.folders.has(survey.folderId)) survey.folderId = null;
        }
        this.receipts = rollback.receipts;
        // Roll back only this extension's claims; unrelated Round/Presentation claims remain intact.
        for (const { code, artifactId, previous } of reservedClaims) {
          if (this.parent.liveRoomCodes.get(code)?.artifactId !== artifactId) continue;
          if (previous) this.parent.liveRoomCodes.set(code, previous);
          else this.parent.liveRoomCodes.delete(code);
        }
        throw error;
      }
    };
    const task = this.queue.then(() => {
      if (admissionRoomId) return getMemoryPlatformRepository(this.parent).withTransaction(execute);
      return workspaceId ? this.parent.withPublicationLock(workspaceId, execute) : execute();
    });
    this.queue = task.catch(() => undefined);
    return task;
  };
  publishedSurveyCount(workspaceId: string) {
    return [...this.surveys.values()].filter(
      (s) => s.workspaceId === workspaceId && s.status === "published",
    ).length;
  }
  retainedSessionCounts(workspaceId: string) {
    let surveys = 0;
    for (const room of this.survey_feedback_rooms.values()) {
      if (room.workspaceId === workspaceId) surveys += 1;
    }
    return { surveys };
  }
  hasLibraryArtifact(workspaceId: string, artifactType: string, artifactId: string) {
    return artifactType === "survey" && this.surveys.get(artifactId)?.workspaceId === workspaceId;
  }
  deleteFolderMetadata(workspaceId: string, folderId: string) {
    for (const survey of this.surveys.values())
      if (survey.workspaceId === workspaceId && survey.folderId === folderId)
        survey.folderId = null;
  }
  private deleteRoomData(id: string, workspaceId: string) {
    this.parent.deleteSessionSummarySource(workspaceId, "survey", id);
    for (const guest of this.survey_guests.values())
      if (guest.roomId === id) this.survey_guests.delete(guest.id);
    for (const [key, receipt] of this.receipts)
      if (receipt.roomId === id) this.receipts.delete(key);
    for (const [code, claim] of this.parent.liveRoomCodes)
      if (claim.artifactType === "feedback_room" && claim.artifactId === id)
        this.parent.liveRoomCodes.delete(code);
  }
  exportAccount({ ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    return {
      surveys: [...this.surveys.values()].filter((r) => ownedWorkspaceIds.has(r.workspaceId)),
      surveyVersions: [...this.survey_versions.values()].filter((r) =>
        ownedWorkspaceIds.has(r.workspaceId),
      ),
      surveyRooms: [...this.survey_feedback_rooms.values()]
        .filter((r) => ownedWorkspaceIds.has(r.workspaceId))
        .map(roomDocument),
    };
  }
  deleteAccount({ userId, ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    this.erasedTemplateActors.add(userId);
    for (const workspaceId of ownedWorkspaceIds) this.erasedTemplateWorkspaces.add(workspaceId);
    this.templates.erase(userId, ownedWorkspaceIds);
    for (const room of this.survey_feedback_rooms.values())
      if (ownedWorkspaceIds.has(room.workspaceId)) {
        this.survey_feedback_rooms.delete(room.id);
        this.deleteRoomData(room.id, room.workspaceId);
      }
    for (const table of [this.surveys, this.survey_versions])
      for (const row of table.values())
        if (ownedWorkspaceIds.has(row.workspaceId)) table.delete(row.id);
    for (const [key, receipt] of this.receipts)
      if (ownedWorkspaceIds.has(receipt.workspaceId)) this.receipts.delete(key);
  }
  purgeExpired(now: Date) {
    const ids: string[] = [];
    for (const room of this.survey_feedback_rooms.values())
      if (new Date(room.expiresAt) <= now) {
        ids.push(room.id);
        this.survey_feedback_rooms.delete(room.id);
        this.deleteRoomData(room.id, room.workspaceId);
      }
    return ids;
  }
}

function reviewedBriefEditorRequired() {
  return new SurveyError("FORBIDDEN", "Your workspace role does not allow creating this Survey");
}

function reviewedBriefUnavailable() {
  return new SurveyError("NOT_FOUND", "Survey creation is unavailable");
}

function reviewedBriefPolicyChanged() {
  return new SurveyError(
    "SURVEY_BRIEF_POLICY_CHANGED",
    "Survey creation settings changed. Retry the draft",
  );
}

function postgresRun(repository: PostgresRepository): Run {
  return async (workspaceId, work, _publication, scope = {}) => {
    const { admissionRoomId, reviewedBrief, privateTemplate } = scope;
    const client: PoolClient = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      let sessionExpiresAt: Date | undefined;
      const authoringActor = reviewedBrief?.actorId ?? privateTemplate?.actorId;
      if (authoringActor) {
        // Policy writers take the exclusive operator lock. Acquire the shared lock
        // before row locks so even the first policy write is fenced.
        await lockPostgresPlatformScope(client, "operator", "shared");
        // Account erasure locks the actor before the workspace. Lock in the same
        // order before the creation audit takes a foreign-key lock on the actor.
        if (!(await repository.lockAuthoringActors(client, [authoringActor])).length)
          throw privateTemplate
            ? new PrivateSurveyTemplateError("FORBIDDEN")
            : reviewedBriefEditorRequired();
      }
      await client.query("SELECT set_config($1, $2, true)", [
        workspaceId ? "app.workspace_id" : "app.system_access",
        workspaceId ?? "on",
      ]);
      // The workspace lock serializes source edits, template save caps, removal, and remix receipts.
      if (workspaceId)
        await client.query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE", [workspaceId]);
      if (privateTemplate) {
        const { workspaceId, actorId } = privateTemplate;
        if (!(await repository.lockAuthoringEditors(client, workspaceId, [actorId])).has(actorId))
          throw new PrivateSurveyTemplateError("FORBIDDEN");
        if (!(await lockActivePostgresAuthoringWorkspace(client, workspaceId)))
          throw new PrivateSurveyTemplateError("AUTHORING_UNAVAILABLE");
        await client.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
      }
      if (reviewedBrief) {
        const editor = await client.query(
          `SELECT member.user_id FROM workspace_members member
           JOIN workspaces workspace ON workspace.id = member.workspace_id
           WHERE member.workspace_id = $1 AND member.user_id = $2
             AND member.role IN ('owner','editor') AND workspace.deletion_started_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM workspace_media_deletion_jobs deletion
               WHERE deletion.workspace_id = workspace.id)
           FOR SHARE OF member`,
          [workspaceId, reviewedBrief.actorId],
        );
        if (!editor.rowCount) throw reviewedBriefEditorRequired();
        // The workspace is already locked. Hold the organization status through
        // receipt lookup or creation, then return to workspace-scoped access.
        await client.query("SELECT set_config('app.system_access','on',true)");
        const {
          rows: [active],
        } = await client.query<{ policyRevision: string }>(
          `SELECT coalesce((SELECT (data ->> 'revision')::bigint FROM platform_records
                     WHERE kind = 'feature_policy' AND id = 'global'), 0) AS "policyRevision"
           FROM workspaces workspace
           JOIN organizations organization ON organization.id = workspace.organization_id
           WHERE workspace.id = $1 AND workspace.platform_status = 'active'
             AND organization.status = 'active' FOR SHARE OF organization`,
          [workspaceId],
        );
        await client.query("SELECT set_config('app.system_access','',true)");
        if (!active) throw reviewedBriefUnavailable();
        if (Number(active.policyRevision) !== reviewedBrief.featurePolicyRevision)
          throw reviewedBriefPolicyChanged();
        if (reviewedBrief.sourceSession) {
          // Hold the signed-in session through receipt replay or draft creation.
          // Workspace selection locks the destination workspace before its session.
          const { sessionId, now } = reviewedBrief.sourceSession;
          await client.query("SELECT set_config('app.system_access','on',true)");
          const {
            rows: [session],
          } = await client.query<{ expireAt: Date }>(
            `SELECT least(expires_at, idle_expires_at) AS "expireAt" FROM creator_sessions
             WHERE id = $1 AND user_id = $2 AND active_workspace_id = $3 AND revoked_at IS NULL
               AND least(expires_at, idle_expires_at) > greatest($4::timestamptz, clock_timestamp())
             FOR SHARE`,
            [sessionId, reviewedBrief.actorId, workspaceId, now],
          );
          await client.query("SELECT set_config('app.system_access','',true)");
          if (!session) throw new SurveyBriefProposalError("SOURCE_NOT_FOUND");
          sessionExpiresAt = session.expireAt;
        }
      }
      if (admissionRoomId) {
        const room = await client.query<{ workspace_id: string }>(
          "SELECT workspace_id FROM survey_feedback_rooms WHERE id = $1",
          [admissionRoomId],
        );
        if (room.rows[0])
          // Match other audience admissions and workspace-scoped Survey mutations:
          // lock the workspace before the room, then re-read both room and restriction.
          await client.query("SELECT id FROM workspaces WHERE id = $1 FOR SHARE", [
            room.rows[0].workspace_id,
          ]);
      }
      let sourceExpiry:
        | Pick<
            Awaited<ReturnType<typeof readPostgresSurveyBriefForCreation>>,
            "expiresAt" | "sessionExpiresAt"
          >
        | undefined;
      const tx: Transaction = {
        assertAudienceAdmission: (workspace) =>
          assertAudienceAdmissionForTransaction(client, workspace),
        folderExists: async (id) =>
          Boolean(
            (
              await client.query(
                "SELECT id FROM folders WHERE workspace_id = $1 AND id = $2 AND artifact_type = 'survey' FOR KEY SHARE",
                [workspaceId, id],
              )
            ).rowCount,
          ),
        get: async (table, id) => {
          const result = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [
            id,
          ]);
          const row = result.rows[0];
          return row
            ? compatibleDocument(
                table,
                table === "surveys"
                  ? {
                      ...row.data,
                      folderId: row.folder_id,
                      updatedAt: row.updated_at.toISOString(),
                    }
                  : table === "survey_feedback_rooms"
                    ? { ...row.data, joinPasswordHash: row.join_password_hash ?? null }
                    : row.data,
              )
            : null;
        },
        list: async (table, roomId) =>
          (
            await client.query(
              `SELECT * FROM ${table}${roomId ? " WHERE room_id = $1" : ""} ORDER BY id`,
              roomId ? [roomId] : [],
            )
          ).rows.map((r) =>
            compatibleDocument(
              table,
              table === "surveys"
                ? {
                    ...r.data,
                    folderId: r.folder_id,
                    updatedAt: r.updated_at.toISOString(),
                  }
                : table === "survey_feedback_rooms"
                  ? { ...r.data, joinPasswordHash: r.join_password_hash ?? null }
                  : r.data,
            ),
          ),
        put: async (table, row, { insert, preserveUpdatedAt } = {}) => {
          const updatedAt =
            table === "surveys" && !preserveUpdatedAt ? new Date().toISOString() : null;
          if (updatedAt) (row as SurveyRecord).updatedAt = updatedAt;
          if (!insert) {
            if (table === "surveys")
              await client.query(
                "UPDATE surveys SET data = $2, folder_id = $3, updated_at = COALESCE($4, updated_at) WHERE id = $1",
                [row.id, row, (row as SurveyRecord).folderId ?? null, updatedAt],
              );
            else if (table === "survey_feedback_rooms") {
              await client.query("UPDATE survey_feedback_rooms SET data = $2 WHERE id = $1", [
                row.id,
                roomDocument(row as SurveyRoom),
              ]);
            } else await client.query(`UPDATE ${table} SET data = $2 WHERE id = $1`, [row.id, row]);
            return;
          }
          if (table === "surveys")
            await client.query(
              "INSERT INTO surveys (id, workspace_id, data, folder_id, updated_at) VALUES ($1,$2,$3,$4,$5)",
              [row.id, row.workspaceId, row, (row as SurveyRecord).folderId ?? null, updatedAt],
            );
          else if (table === "survey_versions") {
            const version = row as SurveyVersion;
            await client.query(
              "INSERT INTO survey_versions (id, workspace_id, survey_id, data) VALUES ($1,$2,$3,$4)",
              [row.id, row.workspaceId, version.surveyId, row],
            );
          } else if (table === "survey_feedback_rooms") {
            const room = row as SurveyRoom;
            await client.query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE", [
              room.workspaceId,
            ]);
            const deletion = await client.query(
              "SELECT 1 FROM workspace_media_deletion_jobs WHERE workspace_id = $1",
              [room.workspaceId],
            );
            if (deletion.rowCount)
              throw new SurveyError("ROOM_CLOSED", "This workspace is being deleted");
            await client.query(
              "INSERT INTO survey_feedback_rooms (id, workspace_id, survey_id, version_id, code, closes_at, retention_expires_at, data, join_password_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
              [
                room.id,
                room.workspaceId,
                room.surveyId,
                room.versionId,
                room.code,
                room.closesAt,
                room.expiresAt,
                roomDocument(room),
                room.joinPasswordHash ?? null,
              ],
            );
          } else {
            const guest = row as Guest;
            await client.query(
              "INSERT INTO survey_guests (id, workspace_id, room_id, data) VALUES ($1,$2,$3,$4)",
              [row.id, row.workspaceId, guest.roomId, row],
            );
          }
        },
        remove: async (table, id) => {
          await client.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
        },
        countPublished: async (ws) =>
          Number(
            (
              await client.query(
                "SELECT (SELECT count(*) FROM quizzes WHERE workspace_id = $1 AND status = 'published') + (SELECT count(*) FROM surveys WHERE workspace_id = $1 AND data->>'status' = 'published') AS count",
                [ws],
              )
            ).rows[0].count,
          ),
        receipt: async (owner, key) => {
          const r = (
            await client.query(
              "SELECT * FROM survey_mutation_receipts WHERE owner_id = $1 AND idempotency_key = $2",
              [owner, key],
            )
          ).rows[0];
          return r
            ? {
                workspaceId: r.workspace_id,
                surveyId: r.survey_id,
                roomId: r.room_id,
                ownerId: owner,
                key,
                requestHash: r.request_hash,
                receipt: r.receipt,
              }
            : null;
        },
        remember: async (r) => {
          await client.query(
            "INSERT INTO survey_mutation_receipts (workspace_id, survey_id, room_id, owner_id, idempotency_key, request_hash, receipt) VALUES ($1,$2,$3,$4,$5,$6,$7)",
            [r.workspaceId, r.surveyId, r.roomId, r.ownerId, r.key, r.requestHash, r.receipt],
          );
        },
        recordAudit: (input) =>
          repository.insertAuditEvent(client, {
            ...input,
            id: randomUUID(),
            createdAt: new Date(),
          }),
        assertSurveyAuthoringPlan: async (
          workspaceId,
          policy,
          unavailable = surveyPagesNotEnabled,
        ) => {
          let plan: Plan = "team";
          if (!policy.communityMode) {
            if (privateTemplate) {
              const {
                rows: [workspace],
              } = await client.query<{ organization_id: string }>(
                "SELECT organization_id FROM workspaces WHERE id = $1",
                [workspaceId],
              );
              // Billing and license updates use the organization scope. The workspace is
              // already locked, so do not wait on an organization operation that needs it.
              if (
                !workspace ||
                !(await tryLockPostgresPlatformScopeShared(
                  client,
                  `org:${workspace.organization_id}`,
                ))
              )
                throw new PrivateSurveyTemplateError("POLICY_CHANGED");
            }
            // Lock the legacy workspace subscription through the write. The workspace lock
            // above already fences insertion of the first subscription row.
            await client.query(
              "SELECT workspace_id FROM subscriptions WHERE workspace_id = $1 FOR SHARE",
              [workspaceId],
            );
            // Authoritative organization subscriptions and offers require system read scope.
            const {
              rows: [clock],
            } = await client.query<{ now: Date }>(
              "SELECT clock_timestamp() AS now, set_config('app.system_access','on',true)",
            );
            plan = await repository.getPlan(workspaceId, { client, now: clock!.now });
            await client.query("SELECT set_config('app.system_access','',true)");
          }
          if (!policy.allowsPlan(plan)) throw unavailable();
        },
        assertPrivateTemplatePolicy: async (revision) => {
          await client.query("SELECT set_config('app.system_access','on',true)");
          const { rows } = await client.query<{ revision: string }>(
            "SELECT data->>'revision' AS revision FROM platform_records WHERE kind = 'feature_policy' AND id = 'global'",
          );
          await client.query("SELECT set_config('app.system_access','',true)");
          if (Number(rows[0]?.revision ?? 0) !== revision)
            throw new PrivateSurveyTemplateError("POLICY_CHANGED");
        },
        privateTemplates:
          privateTemplate && postgresPrivateSurveyTemplates(client, privateTemplate),
        readReviewedBriefTemplateDraft: async (id) => {
          if (!workspaceId || !reviewedBrief) throw new Error("Missing reviewed Survey scope");
          const { actorId } = reviewedBrief;
          // The reviewed creation transaction already holds the workspace and actor
          // locks, which also fence template removal and account erasure.
          await client.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
          return (
            (await postgresPrivateSurveyTemplates(client, { workspaceId, actorId }).get(id))
              ?.draft ?? null
          );
        },
        readSourceBrief: async (input) => {
          // Direct worker-control writes use their own lock, while operator commands
          // already share the operator scope above.
          await lockPostgresPlatformScope(client, "write:worker_control", "shared");
          const source = await readPostgresSurveyBriefForCreation(client, input);
          const { expiresAt, sessionExpiresAt } = source;
          sourceExpiry = { expiresAt, sessionExpiresAt };
          return source;
        },
      };
      const result = await work(tx);
      if (sessionExpiresAt) {
        const {
          rows: [clock],
        } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
        if (clock!.now >= sessionExpiresAt) throw new SurveyBriefProposalError("SOURCE_NOT_FOUND");
        if (sourceExpiry) assertSurveyBriefCreationUnexpired(sourceExpiry, clock!.now);
      }
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (
        typeof error === "object" &&
        error &&
        "code" in error &&
        error.code === "23505" &&
        "constraint" in error
      ) {
        if (error.constraint === "live_room_codes_pkey")
          throw new SessionCodeConflictError("reserved");
        if (error.constraint === "surveys_pkey")
          throw new SurveyError("IDEMPOTENCY_CONFLICT", "This identifier is already used");
      }
      throw error;
    } finally {
      client.release();
    }
  };
}
export function createSurveyRepository(repository: Repository) {
  if (repository instanceof PostgresRepository)
    return new SurveyRepository(
      postgresRun(repository),
      new PostgresSurveyResultsHistory(repository.pool),
    );
  if (repository instanceof MemoryRepository) {
    const store = repository.getOrCreateLifecycleExtension(
      "surveys",
      () => new MemorySurveyStore(repository),
    );
    return new SurveyRepository(store.run, store.resultsHistory);
  }
  throw new Error("Unsupported survey repository");
}
/** Aggregate-only internal operational projection; no guest identities or responses. */
export function countSurveyParticipantsInMemory(repository: MemoryRepository, roomId: string) {
  const store = repository.getOrCreateLifecycleExtension(
    "surveys",
    () => new MemorySurveyStore(repository),
  );
  return [...store.survey_guests.values()].filter((guest) => guest.roomId === roomId).length;
}
