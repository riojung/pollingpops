import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  IDEA_BOARD_MAX_GUEST_IDEAS,
  IDEA_BOARD_MAX_GROUPS,
  IDEA_BOARD_MAX_IDEAS,
  IDEA_BOARD_MAX_RECEIPTS,
  IDEA_BOARD_MAX_ROUNDS,
  IDEA_BOARD_MAX_RENDERED_OBJECTS,
  IdeaBoardAliasSchema,
  IdeaBoardBodySchema,
  IdeaBoardCreateSchema,
  IdeaBoardFacilitatorSetupSchema,
  IdeaBoardHostCommandSchema,
  IdeaBoardPublicInfoSchema,
  IdeaBoardStoredSchema,
  IdeaBoardVoteSchema,
  IdeaBoardRichContentSchema,
  PrivateIdeaBoardTemplateSaveSchema,
  PrivateIdeaBoardTemplateUseSchema,
  UpdateIdeaBoardSetupSchema,
  ideaBoardRichContent,
  ideaBoardProjection,
  privateIdeaBoardTemplateDraft,
  privateIdeaBoardTemplateLimit,
  privateIdeaBoardTemplateSettings,
  type CreateSourceIdeaBoardBriefDraft,
  type Entitlements,
  type ProductFeatureRules,
  type IdeaBoardCreate,
  type IdeaBoardFacilitatorSetup,
  type IdeaBoardGuestView,
  type IdeaBoardHostCommand,
  type IdeaBoardHostView,
  type IdeaBoardReceipt,
  type IdeaBoardStored,
  type IdeaBoardRichContent,
  type PrivateIdeaBoardTemplateDraft,
  type RoundBriefCatalogRefs,
  type UpdateIdeaBoardSetup,
} from "@openround/contracts";
import {
  isMemoryAuthoringWorkspaceActive,
  lockActivePostgresAuthoringWorkspace,
} from "./authoring-workspace-state.js";
import { MemoryRepository, type MemoryRepositoryLifecycleContext } from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import { assertAudienceAdmissionInMemory, getMemoryPlatformRepository } from "./platform-memory.js";
import {
  assertAudienceAdmissionForTransaction,
  lockPostgresPlatformScope,
  PostgresPlatformStore,
  tryLockPostgresPlatformScopeShared,
} from "./platform-postgres.js";
import { PlatformService } from "./platform-service.js";
import type { OrganizationRecord, PlatformRepository } from "./platform-types.js";
import {
  MemoryPrivateIdeaBoardTemplates,
  postgresPrivateIdeaBoardTemplates,
  privateIdeaBoardTemplateRecord,
  privateIdeaBoardTemplateSettingsDigest,
  PrivateIdeaBoardTemplateError,
  type PrivateIdeaBoardTemplateScope,
  type PrivateIdeaBoardTemplateStore,
  type SavePrivateIdeaBoardTemplateInput,
  type UsePrivateIdeaBoardTemplateInput,
} from "./private-idea-board-templates.js";
import {
  assertIdeaBoardBriefCreationUnexpired,
  IdeaBoardBriefProposalError,
  readMemoryIdeaBoardBriefForCreation,
  readPostgresIdeaBoardBriefForCreation,
  type IdeaBoardBriefProposalAccess,
} from "./round-brief-jobs.js";
import type {
  AuditEventRecord,
  AuditInput,
  MediaAssetCreateInput,
  MediaAssetRecord,
  Plan,
  Repository,
} from "./types.js";
import { ideaBoardMediaIds } from "./media-references.js";

export class IdeaBoardError extends Error {
  constructor(
    public readonly code:
      | "NOT_FOUND"
      | "UNAUTHORIZED"
      | "STALE_DRAFT"
      | "IDEMPOTENCY_CONFLICT"
      | "ROOM_CLOSED"
      | "VALIDATION_ERROR"
      | "PARTICIPANT_LIMIT"
      | "ENTITLEMENT_LIMIT"
      | "POLICY_BUSY"
      | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
  }
}
type Clock = Date | (() => Date);
type Guest = IdeaBoardStored["guests"][number];
type DraftLimits = Pick<IdeaBoardStored, "participantLimit" | "closesAt" | "expiresAt">;
type SourceDraftAllowance = { participantLimit: number; reportRetentionDays: number };
export interface IdeaBoardSourcePolicy {
  plan: Plan;
  rules: ProductFeatureRules;
  sessionCreation: boolean;
  organization: OrganizationRecord | null;
  licensed: boolean;
  offerEntitlements?: Entitlements;
}
export interface PrivateIdeaBoardTemplatePolicy {
  communityMode: boolean;
  authorize: (policy: IdeaBoardSourcePolicy) => SourceDraftAllowance;
}
type SourceDraftPolicy = PrivateIdeaBoardTemplatePolicy;
type SourceBriefSession = Pick<IdeaBoardBriefProposalAccess, "actorId" | "sessionId"> & {
  clock: Clock;
  policy: SourceDraftPolicy;
};
type SourceBriefRequest = Omit<IdeaBoardBriefProposalAccess, "featurePolicyRevision">;
type SourceBriefCreation = Omit<SourceBriefRequest, "now"> &
  Pick<CreateSourceIdeaBoardBriefDraft, "idempotencyKey" | "selection" | "templateSettings"> & {
    requestId: string;
    policy: SourceDraftPolicy;
  };
interface Transaction {
  get(id: string): Promise<IdeaBoardStored | null>;
  getByCreationKey(key: string): Promise<IdeaBoardStored | null>;
  list(): Promise<IdeaBoardStored[]>;
  put(row: IdeaBoardStored, insert?: boolean, audit?: AuditEventRecord): Promise<void>;
  readSourceBrief?(
    input: SourceBriefRequest,
  ): Promise<
    Awaited<ReturnType<typeof readPostgresIdeaBoardBriefForCreation>> & SourceDraftAllowance
  >;
  readSourceTemplateDraft?(id: string): Promise<PrivateIdeaBoardTemplateDraft | null>;
  privateTemplates?: {
    store: PrivateIdeaBoardTemplateStore;
    now(): Promise<Date>;
    authorize(policy: PrivateIdeaBoardTemplatePolicy, now: Date): Promise<SourceDraftAllowance>;
  };
  remove(id: string, now?: Date): Promise<void>;
  admission(workspaceId: string): Promise<void>;
  isBoardMedia?(mediaId: string): Promise<boolean>;
  getMedia?(
    workspaceId: string,
    mediaId: string,
  ): Promise<{
    asset: MediaAssetRecord;
    boardId: string;
    guestId: string;
    retained: boolean;
  } | null>;
  reserveMedia?(
    row: IdeaBoardStored,
    guestId: string,
    input: MediaAssetCreateInput,
  ): Promise<MediaAssetRecord>;
}
type Run = <T>(
  workspaceId: string | null,
  boardId: string | null,
  work: (tx: Transaction) => Promise<T>,
  scope?: { sourceSession?: SourceBriefSession; privateTemplate?: PrivateIdeaBoardTemplateScope },
) => Promise<T>;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const instant = (clock: Clock) => (typeof clock === "function" ? clock() : clock);

async function readSourceDraftPolicy(
  platform: PlatformRepository,
  workspaceId: string,
  policy: SourceDraftPolicy,
  now: Date,
  getPlan: () => Plan | Promise<Plan>,
  sessionCreation: () => boolean,
) {
  const features = await platform.getFeaturePolicy();
  const organization = policy.communityMode
    ? null
    : await platform.getOrganizationForWorkspace(workspaceId);
  const licensed = Boolean(organization && (await platform.workspaceHasLicense(workspaceId, now)));
  const offerId =
    licensed && organization && (await platform.getSubscription(organization.id)).offerId;
  const offer = offerId ? await platform.getOffer(offerId) : null;
  const plan = policy.communityMode ? "team" : await getPlan();
  return {
    featurePolicyRevision: features?.revision ?? 0,
    allowance: policy.authorize({
      plan,
      rules: features?.features ?? {},
      sessionCreation: sessionCreation(),
      organization,
      licensed,
      offerEntitlements: offer?.entitlements,
    }),
  };
}

async function resolveSourceTemplateSettings(
  tx: Transaction,
  ref: NonNullable<SourceBriefCreation["templateSettings"]>,
) {
  const draft = await tx.readSourceTemplateDraft?.(ref.id);
  const settings = draft && privateIdeaBoardTemplateSettings(draft);
  if (!settings || privateIdeaBoardTemplateSettingsDigest(settings) !== ref.digest)
    throw new IdeaBoardBriefProposalError("TEMPLATE_SETTINGS_UNAVAILABLE");
  return settings;
}

function found(row: IdeaBoardStored | null, now: Date) {
  if (!row || Date.parse(row.expiresAt) <= now.getTime())
    throw new IdeaBoardError("NOT_FOUND", "Idea board not found or expired");
  return row;
}
function writable(row: IdeaBoardStored, now: Date) {
  if (row.status === "closed" || Date.parse(row.closesAt) <= now.getTime())
    throw new IdeaBoardError("ROOM_CLOSED", "This idea board is closed");
}
function collecting(row: IdeaBoardStored, now: Date) {
  writable(row, now);
  if (row.status !== "collecting")
    throw new IdeaBoardError("VALIDATION_ERROR", "This action is available while collecting ideas");
}
function currentRound(row: IdeaBoardStored, supplied?: number) {
  IdeaBoardVoteSchema.shape.roundNumber.parse(supplied);
  if ((supplied ?? 1) !== row.roundNumber)
    throw new IdeaBoardError(
      "STALE_DRAFT",
      "This workshop has started a new round. Refresh before continuing",
    );
}
function votedInRound(row: IdeaBoardStored, guest: Guest) {
  return (guest.votedRound ?? (guest.revision > 0 ? 1 : 0)) === row.roundNumber;
}
function guestFor(row: IdeaBoardStored, tokenHash: string): Guest {
  const guest = row.guests.find(
    (candidate) =>
      candidate.tokenHash.length === tokenHash.length &&
      timingSafeEqual(Buffer.from(candidate.tokenHash), Buffer.from(tokenHash)),
  );
  if (!guest)
    throw new IdeaBoardError("UNAUTHORIZED", "Join this idea board using its shared link");
  return guest;
}
function guestView(row: IdeaBoardStored, guest: Guest, now: Date): IdeaBoardGuestView {
  const board = ideaBoardProjection(row, now);
  const own = ideaBoardProjection(row, now, true).ideas.filter((idea) =>
    guest.ideaIds.includes(idea.id),
  );
  return {
    board,
    ownIdeas: own,
    votedIdeaIds: [...guest.votedIdeaIds],
    revision: guest.revision,
    hasVoted: votedInRound(row, guest),
  };
}
function hostView(row: IdeaBoardStored, now: Date): IdeaBoardHostView {
  const board = ideaBoardProjection(row, now, true);
  return row.facilitatorSetup
    ? { ...board, facilitatorSetup: structuredClone(row.facilitatorSetup) }
    : board;
}
function retry(row: IdeaBoardStored, owner: string, key: string, input: unknown) {
  const previous = row.receipts.find((receipt) => receipt.owner === owner && receipt.key === key);
  if (previous && previous.hash !== hash(input))
    throw new IdeaBoardError(
      "IDEMPOTENCY_CONFLICT",
      "This retry key was already used for another action",
    );
  return previous?.receipt;
}
function remember(
  row: IdeaBoardStored,
  owner: string,
  key: string,
  input: unknown,
  kind: string,
  revision: number,
  ideaId: string | null = null,
) {
  if (row.receipts.length >= IDEA_BOARD_MAX_RECEIPTS)
    throw new IdeaBoardError("RATE_LIMITED", "This board has reached its command limit");
  const receipt: IdeaBoardReceipt = { id: randomUUID(), kind, revision, ideaId };
  row.receipts.push({ owner, key, hash: hash(input), receipt });
  return receipt;
}
async function commitHostChange(
  tx: Transaction,
  row: IdeaBoardStored,
  now: Date,
  key: string,
  input: unknown,
  kind: string,
  audit?: AuditEventRecord,
) {
  row.revision++;
  const receipt = remember(row, "host", key, input, kind, row.revision);
  await tx.put(row, false, audit);
  return { board: hostView(row, now), receipt };
}
function checkHostRevision(row: IdeaBoardStored, expectedRevision: number) {
  if (row.revision !== expectedRevision)
    throw new IdeaBoardError("STALE_DRAFT", "This board changed. Refresh before continuing");
}
function validKey(key: string) {
  IdeaBoardVoteSchema.shape.idempotencyKey.parse(key);
}
function unavailableMedia(): never {
  throw new IdeaBoardError("NOT_FOUND", "Image not found or unavailable for this board");
}
async function boardMedia(tx: Transaction, row: IdeaBoardStored, mediaId: string) {
  const media = await tx.getMedia?.(row.workspaceId, mediaId);
  if (
    !media ||
    media.boardId !== row.id ||
    !media.retained ||
    media.asset.scanStatus === "deleting"
  )
    return unavailableMedia();
  return media;
}
export function ideaBoardAccountExport(value: unknown, now = new Date()) {
  return ideaBoardProjection(IdeaBoardStoredSchema.parse(value), now, true);
}
function validateStored(row: IdeaBoardStored) {
  const parsed = IdeaBoardStoredSchema.parse(row);
  const json = JSON.stringify(parsed);
  // jsonb::text inserts one space after each structural comma and colon. Mirror
  // PostgreSQL's byte bound in memory and reject before a database constraint error.
  const separatorCount = json.replace(/"(?:\\.|[^"\\])*"/g, "").match(/[,:]/g)?.length ?? 0;
  if (Buffer.byteLength(json, "utf8") + separatorCount > 1_048_576)
    throw new IdeaBoardError("ENTITLEMENT_LIMIT", "This board has reached its retained data limit");
  return parsed;
}

const setupChangesSchema = UpdateIdeaBoardSetupSchema.pick({
  title: true,
  description: true,
  notes: true,
});

function retainedTemplateBoard(
  row: IdeaBoardStored | null,
  now: Date,
  missing: "SOURCE_UNAVAILABLE" | "IMPORT_TARGET_UNAVAILABLE",
) {
  if (!row || Date.parse(row.expiresAt) <= +now) throw new PrivateIdeaBoardTemplateError(missing);
  return row;
}

function privateTemplateSourceDraft(row: IdeaBoardStored) {
  try {
    return privateIdeaBoardTemplateDraft(row);
  } catch {
    throw new PrivateIdeaBoardTemplateError("SOURCE_UNAVAILABLE");
  }
}

/** Both stores execute the same bounded state machine under one serialized board transaction. */
export class IdeaBoardRepository {
  constructor(private readonly run: Run) {}

  private withPrivateTemplates<T>(
    scope: PrivateIdeaBoardTemplateScope,
    work: (templates: NonNullable<Transaction["privateTemplates"]>, tx: Transaction) => Promise<T>,
  ) {
    return this.run(
      scope.workspaceId,
      null,
      (tx) => {
        if (!tx.privateTemplates) throw new Error("Missing Idea Board template scope");
        return work(tx.privateTemplates, tx);
      },
      { privateTemplate: scope },
    );
  }

  listPrivateIdeaBoardTemplates(scope: PrivateIdeaBoardTemplateScope) {
    return this.withPrivateTemplates(scope, ({ store }) =>
      store.list(privateIdeaBoardTemplateLimit),
    );
  }

  getPrivateIdeaBoardTemplate(scope: PrivateIdeaBoardTemplateScope, id: string) {
    return this.withPrivateTemplates(scope, async ({ store }) => {
      const row = await store.get(id.toLowerCase());
      return row?.draft ? privateIdeaBoardTemplateRecord(row.id, row.draft, row.createdAt) : null;
    });
  }

  deletePrivateIdeaBoardTemplate(scope: PrivateIdeaBoardTemplateScope, id: string) {
    return this.withPrivateTemplates(scope, ({ store }) => store.remove(id.toLowerCase()));
  }

  getPrivateIdeaBoardTemplateSource(
    scope: PrivateIdeaBoardTemplateScope,
    sourceId: string,
    policy: PrivateIdeaBoardTemplatePolicy,
  ) {
    return this.withPrivateTemplates(scope, async (templates, tx) => {
      await templates.authorize(policy, await templates.now());
      const source = retainedTemplateBoard(
        await tx.get(sourceId.toLowerCase()),
        await templates.now(),
        "SOURCE_UNAVAILABLE",
      );
      return { sourceRevision: source.revision, draft: privateTemplateSourceDraft(source) };
    });
  }

  savePrivateIdeaBoardTemplate(
    input: SavePrivateIdeaBoardTemplateInput,
    policy: PrivateIdeaBoardTemplatePolicy,
  ) {
    return this.withPrivateTemplates(input, async (templates, tx) => {
      const { store } = templates;
      const { id, sourceId, sourceRevision } = PrivateIdeaBoardTemplateSaveSchema.parse({
        id: input.id,
        sourceId: input.sourceId,
        sourceRevision: input.sourceRevision,
      });
      const requestHash = hash(["private-idea-board-template-save-v1", sourceId, sourceRevision]);
      const prior = await store.get(id);
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new PrivateIdeaBoardTemplateError("IDEMPOTENCY_CONFLICT");
        if (!prior.draft) throw new PrivateIdeaBoardTemplateError("TEMPLATE_UNAVAILABLE");
        return {
          status: "replayed" as const,
          template: privateIdeaBoardTemplateRecord(id, prior.draft, prior.createdAt),
        };
      }
      await templates.authorize(policy, await templates.now());
      const sourceRow = await tx.get(sourceId);
      const source = retainedTemplateBoard(sourceRow, await templates.now(), "SOURCE_UNAVAILABLE");
      if (source.revision !== sourceRevision)
        throw new PrivateIdeaBoardTemplateError("SOURCE_CHANGED");
      if ((await store.list(privateIdeaBoardTemplateLimit)).length >= privateIdeaBoardTemplateLimit)
        throw new PrivateIdeaBoardTemplateError("TEMPLATE_LIMIT");
      const draft = privateTemplateSourceDraft(source);
      const createdAt = await templates.now();
      await store.insert({ id, requestHash, draft, createdAt });
      retainedTemplateBoard(source, await templates.now(), "SOURCE_UNAVAILABLE");
      return {
        status: "created" as const,
        template: privateIdeaBoardTemplateRecord(id, draft, createdAt),
      };
    });
  }

  usePrivateIdeaBoardTemplate(
    input: UsePrivateIdeaBoardTemplateInput,
    policy: PrivateIdeaBoardTemplatePolicy,
  ) {
    return this.withPrivateTemplates(input, async (templates, tx) => {
      const { store } = templates;
      const { workspaceId, actorId } = input;
      const id = input.id.toLowerCase();
      const use = PrivateIdeaBoardTemplateUseSchema.safeParse({
        requestId: input.requestId,
        title: input.title,
        description: input.description,
      });
      if (!use.success)
        throw new IdeaBoardError("VALIDATION_ERROR", "Check the new Idea Board's title and prompt");
      const { requestId, title, description } = use.data;
      const requestHash = hash(["private-idea-board-template-use-v1", id, title, description]);
      const prior = await store.getUse(requestId);
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new PrivateIdeaBoardTemplateError("IDEMPOTENCY_CONFLICT");
        retainedTemplateBoard(
          await tx.get(prior.boardId),
          await templates.now(),
          "IMPORT_TARGET_UNAVAILABLE",
        );
        return { status: "replayed" as const, boardId: prior.boardId };
      }
      const { participantLimit, reportRetentionDays } = await templates.authorize(
        policy,
        await templates.now(),
      );
      const template = await store.get(id);
      if (!template?.draft) throw new PrivateIdeaBoardTemplateError("TEMPLATE_UNAVAILABLE");
      const { identityMode, moderationEnabled, voteBudget, facilitatorNotes } = template.draft;
      const draft = IdeaBoardCreateSchema.parse({
        title,
        description,
        identityMode,
        moderationEnabled,
        voteBudget,
        ideasVisible: false,
      });
      const setup = IdeaBoardFacilitatorSetupSchema.parse({
        agenda: "",
        suggestedGroups: [],
        starterIdeas: [],
        ...facilitatorNotes,
        source: "private_template",
        version: 1,
      });
      const boardId = randomUUID();
      const now = await templates.now();
      const closesAt = +now + draft.windowDays * 86_400_000;
      await this.insertDraft(
        tx,
        workspaceId,
        boardId,
        draft,
        randomUUID(),
        requestHash,
        {
          participantLimit,
          closesAt: new Date(closesAt).toISOString(),
          expiresAt: new Date(closesAt + reportRetentionDays * 86_400_000).toISOString(),
        },
        now,
        setup,
        {
          id: randomUUID(),
          workspaceId,
          actorId,
          action: "idea_board.created",
          targetType: "idea_board",
          targetId: boardId,
          requestId: input.auditRequestId ?? requestId,
          metadata: { source: "private_idea_board_template" },
          createdAt: now,
        },
      );
      await store.recordUse(requestId, { requestHash, boardId });
      const commitAllowance = await templates.authorize(policy, await templates.now());
      if (
        participantLimit !== commitAllowance.participantLimit ||
        reportRetentionDays !== commitAllowance.reportRetentionDays
      )
        throw new PrivateIdeaBoardTemplateError("POLICY_CHANGED");
      return { status: "created" as const, boardId };
    });
  }

  async create(
    workspaceId: string,
    id: string,
    input: IdeaBoardCreate,
    key: string,
    settings: {
      participantLimit: number;
      closesAt: string;
      expiresAt: string;
      replayOnly?: boolean;
      facilitatorSetup?: IdeaBoardFacilitatorSetup;
    },
    clock: Clock,
  ) {
    const parsed = IdeaBoardCreateSchema.parse(input);
    validKey(key);
    const facilitatorSetup = IdeaBoardFacilitatorSetupSchema.optional().parse(
      settings.facilitatorSetup,
    );
    const creationHash = hash(facilitatorSetup ? { board: parsed, facilitatorSetup } : parsed);
    return this.run(workspaceId, null, async (tx) => {
      const previous = await tx.getByCreationKey(key);
      const now = instant(clock);
      if (previous) {
        if (previous.creationHash !== creationHash)
          throw new IdeaBoardError(
            "IDEMPOTENCY_CONFLICT",
            "This creation key was already used for another board",
          );
        return hostView(found(previous, now), now);
      }
      if (settings.replayOnly)
        throw new IdeaBoardError("NOT_FOUND", "The accepted idea board is no longer available");
      return this.insertDraft(
        tx,
        workspaceId,
        id,
        parsed,
        key,
        creationHash,
        settings,
        now,
        facilitatorSetup,
      );
    });
  }

  createSourceBrief(
    input: SourceBriefCreation,
    clock: Clock,
    assertStarterCurrent: (starter: NonNullable<RoundBriefCatalogRefs["starter"]>) => void,
  ) {
    const { workspaceId, actorId, sessionId, idempotencyKey, selection, templateSettings, policy } =
      input;
    validKey(idempotencyKey);
    const fingerprint = hash([
      "idea-board-source-brief-v1",
      actorId,
      input.jobId,
      input.proposalRevision,
      selection,
      // Preserve the original fingerprint for receipts created without a template.
      ...(templateSettings ? [[templateSettings.id, templateSettings.digest]] : []),
    ]);
    return this.run(
      workspaceId,
      null,
      async (tx) => {
        const previous = await tx.getByCreationKey(idempotencyKey);
        const now = instant(clock);
        // A committed receipt can be recovered after the proposal expires or creation pauses.
        if (previous) {
          if (previous.creationHash !== fingerprint)
            throw new IdeaBoardError(
              "IDEMPOTENCY_CONFLICT",
              "This creation key was already used for another board",
            );
          return { status: "duplicate" as const, board: hostView(found(previous, now), now) };
        }
        if (!tx.readSourceBrief) throw new IdeaBoardBriefProposalError("UNAVAILABLE");
        const { brief, proposal, catalog, participantLimit, reportRetentionDays } =
          await tx.readSourceBrief({
            workspaceId,
            actorId,
            sessionId,
            jobId: input.jobId,
            proposalRevision: input.proposalRevision,
            now,
          });
        if (catalog?.starter) assertStarterCurrent(catalog.starter);
        const approved = selection.map((index) => proposal.suggestions[index]);
        if (approved.some((suggestion) => !suggestion))
          throw new IdeaBoardBriefProposalError("SOURCE_CONFLICT");
        const selected = (kind: (typeof proposal.suggestions)[number]["kind"]) =>
          approved.flatMap((item) => (item?.kind === kind ? [item.text] : []));
        const settings = templateSettings
          ? await resolveSourceTemplateSettings(tx, templateSettings)
          : undefined;
        const draft = IdeaBoardCreateSchema.parse({
          ...settings,
          title: brief.title,
          description: selected("prompt")[0] ?? "",
        });
        const setup = IdeaBoardFacilitatorSetupSchema.parse({
          source: "reviewed_brief",
          version: 1,
          language: brief.language,
          agenda: selected("agenda")[0] ?? "",
          suggestedGroups: selected("group"),
          starterIdeas: selected("starter"),
        });
        const id = randomUUID();
        const closesAt = now.getTime() + draft.windowDays * 86_400_000;
        const board = await this.insertDraft(
          tx,
          workspaceId,
          id,
          draft,
          idempotencyKey,
          fingerprint,
          {
            participantLimit,
            closesAt: new Date(closesAt).toISOString(),
            expiresAt: new Date(closesAt + reportRetentionDays * 86_400_000).toISOString(),
          },
          now,
          setup,
          {
            id: randomUUID(),
            workspaceId,
            actorId,
            action: "idea_board.created",
            targetType: "idea_board",
            targetId: id,
            requestId: input.requestId,
            createdAt: now,
            // Retain origin and approval in the audit without changing the stored Board reader shape.
            metadata: {
              source: proposal.basis === "reviewed-brief" ? "reviewed_brief" : "source_brief",
              contentLocale: brief.language,
              contentVersion: 1,
              proposalRevision: input.proposalRevision,
              sourceDigest: proposal.sourceDigest,
              approvedSuggestionCount: selection.length,
            },
          },
        );
        return { status: "created" as const, board };
      },
      { sourceSession: { actorId, sessionId, clock, policy } },
    );
  }

  private async insertDraft(
    tx: Transaction,
    workspaceId: string,
    id: string,
    parsed: IdeaBoardCreate,
    key: string,
    creationHash: string,
    settings: DraftLimits,
    now: Date,
    facilitatorSetup?: IdeaBoardFacilitatorSetup,
    audit?: AuditEventRecord,
  ) {
    const closesAt = Date.parse(settings.closesAt),
      expiresAt = Date.parse(settings.expiresAt);
    if (
      !Number.isFinite(closesAt) ||
      !Number.isFinite(expiresAt) ||
      closesAt <= now.getTime() ||
      expiresAt <= closesAt ||
      closesAt > now.getTime() + parsed.windowDays * 86_400_000
    )
      throw new IdeaBoardError(
        "VALIDATION_ERROR",
        "Choose valid board deadlines within the collection window",
      );
    if (
      !Number.isInteger(settings.participantLimit) ||
      settings.participantLimit < 1 ||
      settings.participantLimit > 250
    )
      throw new IdeaBoardError(
        "ENTITLEMENT_LIMIT",
        "Idea boards support up to 250 participants within the plan limit",
      );
    const row: IdeaBoardStored = {
      schemaVersion: 1,
      id,
      workspaceId,
      title: parsed.title,
      description: parsed.description,
      identityMode: parsed.identityMode,
      moderationEnabled: parsed.moderationEnabled,
      voteBudget: parsed.voteBudget,
      ideasVisible: parsed.ideasVisible,
      status: "draft",
      roundNumber: 1,
      roundHistory: [],
      revision: 0,
      participantLimit: settings.participantLimit,
      createdAt: now.toISOString(),
      closesAt: settings.closesAt,
      expiresAt: settings.expiresAt,
      creationKey: key,
      creationHash,
      ...(facilitatorSetup ? { facilitatorSetup } : {}),
      groups: [],
      ideas: [],
      guests: [],
      receipts: [],
    };
    await tx.put(row, true, audit);
    return hostView(row, now);
  }

  async getCreation(workspaceId: string, key: string, clock: Clock = () => new Date()) {
    if (!IdeaBoardVoteSchema.shape.idempotencyKey.safeParse(key).success) return null;
    return this.run(workspaceId, null, async (tx) => {
      const row = await tx.getByCreationKey(key);
      const now = instant(clock);
      return row && Date.parse(row.expiresAt) > now.getTime()
        ? ideaBoardProjection(row, now, true)
        : null;
    });
  }
  list(workspaceId: string, clock: Clock = () => new Date(), moderator = true) {
    return this.run(workspaceId, null, async (tx) => {
      const rows = await tx.list();
      const now = instant(clock);
      return rows
        .filter((row) => Date.parse(row.expiresAt) > now.getTime())
        .map((row) => ({
          ...ideaBoardProjection({ ...row, roundHistory: [] }, now, moderator),
          ideas: [],
          groups: [],
        }));
    });
  }
  getModerator(workspaceId: string, id: string, clock: Clock = () => new Date()) {
    return this.run(workspaceId, id, async (tx) => {
      const row = await tx.get(id);
      const now = instant(clock);
      return ideaBoardProjection(found(row, now), now, true);
    });
  }
  getHost(workspaceId: string, id: string, clock: Clock = () => new Date()) {
    return this.run(workspaceId, id, async (tx) => {
      const row = await tx.get(id);
      const now = instant(clock);
      return hostView(found(row, now), now);
    });
  }
  getViewer(workspaceId: string, id: string, clock: Clock = () => new Date()) {
    return this.run(workspaceId, id, async (tx) => {
      const row = await tx.get(id);
      const now = instant(clock);
      return ideaBoardProjection(found(row, now), now);
    });
  }
  getPublicInfo(id: string, clock: Clock = () => new Date()) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id);
      const now = instant(clock);
      const row = found(locked, now);
      const view = ideaBoardProjection(row, now);
      return IdeaBoardPublicInfoSchema.parse({
        schemaVersion: 1,
        id: row.id,
        title: row.title,
        description: row.description,
        identityMode: row.identityMode,
        moderationEnabled: row.moderationEnabled,
        voteBudget: row.voteBudget,
        ideasVisible: row.ideasVisible,
        status: view.status,
        closesAt: row.closesAt,
        expiresAt: row.expiresAt,
        roundNumber: row.roundNumber,
      });
    });
  }
  join(id: string, tokenHash: string, alias: string | null, clock: Clock) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id);
      let now = instant(clock);
      const row = found(locked, now);
      if (!/^[a-f0-9]{64}$/.test(tokenHash))
        throw new IdeaBoardError("UNAUTHORIZED", "Invalid guest credential");
      const existing = row.guests.find((guest) => guest.tokenHash === tokenHash);
      if (existing) return guestView(row, existing, now);
      writable(row, now);
      if (row.status === "draft")
        throw new IdeaBoardError("ROOM_CLOSED", "The facilitator has not opened this board");
      await tx.admission(row.workspaceId);
      now = instant(clock);
      found(row, now);
      writable(row, now);
      if (row.guests.length >= row.participantLimit)
        throw new IdeaBoardError(
          "PARTICIPANT_LIMIT",
          "This board has reached its participant limit",
        );
      if (row.identityMode === "anonymous" && alias !== null)
        throw new IdeaBoardError("VALIDATION_ERROR", "Anonymous boards do not collect nicknames");
      const nickname = row.identityMode === "alias" ? IdeaBoardAliasSchema.parse(alias) : null;
      const guest: Guest = {
        id: randomUUID(),
        tokenHash,
        alias: nickname,
        revision: 0,
        ideaIds: [],
        votedIdeaIds: [],
        votedRound: 0,
      };
      row.guests.push(guest);
      await tx.put(row);
      return guestView(row, guest, now);
    });
  }
  getGuest(id: string, tokenHash: string, clock: Clock = () => new Date()) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id);
      const now = instant(clock);
      const row = found(locked, now);
      return guestView(row, guestFor(row, tokenHash), now);
    });
  }
  async updateSetup(
    workspaceId: string,
    id: string,
    changes: Pick<UpdateIdeaBoardSetup, "title" | "description" | "notes">,
    expectedRevision: number,
    key: string,
    audit: Pick<AuditInput, "actorId" | "requestId">,
    clock: Clock,
  ) {
    const parsed = setupChangesSchema.parse(changes);
    validKey(key);
    return this.run(workspaceId, id, async (tx) => {
      const locked = await tx.get(id);
      const now = instant(clock);
      const row = found(locked, now);
      if (!row.facilitatorSetup)
        throw new IdeaBoardError("NOT_FOUND", "Facilitator setup is unavailable for this board");
      const kind = "setup.update";
      const input = { command: { type: kind, ...parsed }, expectedRevision };
      const previous = retry(row, "host", key, input);
      if (previous) return { board: hostView(row, now), receipt: previous };
      writable(row, now);
      if (row.status !== "draft")
        throw new IdeaBoardError(
          "VALIDATION_ERROR",
          "Edit facilitator setup before opening collection",
        );
      checkHostRevision(row, expectedRevision);
      row.title = parsed.title;
      row.description = parsed.description;
      row.facilitatorSetup = { ...row.facilitatorSetup, ...parsed.notes };
      return commitHostChange(tx, row, now, key, input, kind, {
        id: randomUUID(),
        workspaceId,
        actorId: audit.actorId,
        action: "idea_board.setup.update",
        targetType: "idea_board",
        targetId: id,
        requestId: audit.requestId,
        metadata: {},
        createdAt: now,
      });
    });
  }
  async hostCommand(
    workspaceId: string,
    id: string,
    command: IdeaBoardHostCommand,
    expectedRevision: number,
    key: string,
    clock: Clock,
    reopenDeadline?: string,
  ) {
    const parsed = IdeaBoardHostCommandSchema.parse(command);
    validKey(key);
    return this.run(workspaceId, id, async (tx) => {
      const locked = await tx.get(id);
      const now = instant(clock),
        row = found(locked, now),
        input = { command: parsed, expectedRevision };
      const previous = retry(row, "host", key, input);
      if (previous) return { board: hostView(row, now), receipt: previous };
      currentRound(row, parsed.roundNumber);
      if (parsed.type !== "reopen") writable(row, now);
      checkHostRevision(row, expectedRevision);
      if (parsed.type === "reopen") {
        if (row.status !== "closed" && Date.parse(row.closesAt) > now.getTime())
          throw new IdeaBoardError("VALIDATION_ERROR", "Close this workshop before reopening it");
        if (row.roundNumber >= IDEA_BOARD_MAX_ROUNDS)
          throw new IdeaBoardError(
            "ENTITLEMENT_LIMIT",
            "This workshop has reached its 20-round limit",
          );
        const hardDeadline = Math.min(
          Date.parse(row.expiresAt),
          reopenDeadline === undefined ? Infinity : Date.parse(reopenDeadline),
        );
        if (!Number.isFinite(hardDeadline) || hardDeadline <= now.getTime())
          throw new IdeaBoardError("ROOM_CLOSED", "This workshop's retention window has ended");
        const ballots = row.guests.filter((guest) => votedInRound(row, guest));
        row.roundHistory.push({
          roundNumber: row.roundNumber,
          closedAt:
            row.closedAt ?? (Date.parse(row.closesAt) <= now.getTime() ? row.closesAt : null),
          ballotCount: ballots.length,
          results: row.ideas
            .filter((idea) => idea.status === "approved")
            .map((idea) => ({
              ideaId: idea.id,
              voteCount: ballots.filter((guest) => guest.votedIdeaIds.includes(idea.id)).length,
            })),
        });
        row.roundNumber++;
        row.status = "collecting";
        row.closedAt = null;
        row.closesAt = new Date(
          Math.min(hardDeadline, now.getTime() + (parsed.windowDays ?? 7) * 86_400_000),
        ).toISOString();
        for (const guest of row.guests) {
          guest.votedIdeaIds = [];
          guest.votedRound = 0;
          guest.revision++;
        }
      } else if (parsed.type === "collect") {
        if (row.status !== "draft")
          throw new IdeaBoardError("VALIDATION_ERROR", "Only draft boards can open collection");
        row.status = "collecting";
      } else if (parsed.type === "start_voting") {
        collecting(row, now);
        if (!row.ideas.some((idea) => idea.status === "approved"))
          throw new IdeaBoardError("VALIDATION_ERROR", "Approve at least one idea before voting");
        row.status = "voting";
      } else if (parsed.type === "close") {
        row.status = "closed";
        row.closedAt = now.toISOString();
      } else {
        collecting(row, now);
        if (parsed.type === "visibility") row.ideasVisible = parsed.visible;
        else if (parsed.type === "moderate") {
          const idea = row.ideas.find((candidate) => candidate.id === parsed.ideaId);
          if (
            !idea ||
            idea.status === "removed" ||
            (parsed.status === "approved" && idea.status !== "pending")
          )
            throw new IdeaBoardError(
              "VALIDATION_ERROR",
              "This idea cannot make that moderation transition",
            );
          idea.status = parsed.status;
          if (parsed.status === "removed") {
            idea.body = null;
            idea.alias = null;
            idea.groupId = null;
            delete idea.attachments;
            delete idea.links;
            delete idea.sketch;
            delete idea.canvas;
          }
        } else if (parsed.type === "group.create") {
          if (row.groups.length >= IDEA_BOARD_MAX_GROUPS)
            throw new IdeaBoardError("ENTITLEMENT_LIMIT", "Use up to 20 groups per board");
          if (row.groups.some((group) => group.id === parsed.id))
            throw new IdeaBoardError("VALIDATION_ERROR", "This group identifier is already used");
          row.groups.push({ id: parsed.id, name: parsed.name });
        } else if (parsed.type === "group.rename" || parsed.type === "group.delete") {
          const group = row.groups.find((candidate) => candidate.id === parsed.groupId);
          if (!group) throw new IdeaBoardError("NOT_FOUND", "Group not found");
          if (parsed.type === "group.rename") group.name = parsed.name;
          else {
            row.groups = row.groups.filter((candidate) => candidate.id !== group.id);
            for (const idea of row.ideas) if (idea.groupId === group.id) idea.groupId = null;
          }
        } else {
          const idea = row.ideas.find((candidate) => candidate.id === parsed.ideaId);
          if (
            !idea ||
            idea.status !== "approved" ||
            (parsed.groupId && !row.groups.some((group) => group.id === parsed.groupId))
          )
            throw new IdeaBoardError(
              "VALIDATION_ERROR",
              "Choose an approved idea and an existing group",
            );
          idea.groupId = parsed.groupId;
        }
      }
      return commitHostChange(tx, row, now, key, input, parsed.type);
    });
  }
  async submitIdea(
    id: string,
    tokenHash: string,
    body: string,
    key: string,
    clock: Clock,
    rich: IdeaBoardRichContent = {},
    roundNumber?: number,
  ) {
    const parsed = IdeaBoardBodySchema.parse(body);
    const content = ideaBoardRichContent(IdeaBoardRichContentSchema.parse(rich));
    validKey(key);
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id);
      let now = instant(clock);
      const row = found(locked, now),
        guest = guestFor(row, tokenHash),
        input = { body: parsed, ...content, ...(roundNumber === undefined ? {} : { roundNumber }) };
      const previous = retry(row, guest.id, key, input);
      if (previous) return { ...guestView(row, guest, now), receipt: previous };
      currentRound(row, roundNumber);
      collecting(row, now);
      for (const attachment of content.attachments ?? []) {
        const media = await boardMedia(tx, row, attachment.mediaId);
        if (media.guestId !== guest.id || media.asset.scanStatus !== "clean") unavailableMedia();
      }
      now = instant(clock);
      found(row, now);
      collecting(row, now);
      if (
        guest.ideaIds.length >= IDEA_BOARD_MAX_GUEST_IDEAS ||
        row.ideas.length >= IDEA_BOARD_MAX_IDEAS
      )
        throw new IdeaBoardError(
          "ENTITLEMENT_LIMIT",
          "Use up to 10 ideas per guest and 200 ideas per board",
        );
      const rendered = row.ideas.reduce(
        (count, idea) =>
          count + (idea.status === "removed" ? 0 : 1 + (idea.canvas?.objects.length ?? 0)),
        0,
      );
      if (rendered + 1 + (content.canvas?.objects.length ?? 0) > IDEA_BOARD_MAX_RENDERED_OBJECTS)
        throw new IdeaBoardError(
          "ENTITLEMENT_LIMIT",
          "This board has reached its 200 submitted canvas object limit",
        );
      const ideaId = randomUUID();
      row.ideas.push({
        id: ideaId,
        body: parsed,
        alias: guest.alias,
        groupId: null,
        status: row.moderationEnabled ? "pending" : "approved",
        createdAt: now.toISOString(),
        guestId: guest.id,
        ...content,
      });
      guest.ideaIds.push(ideaId);
      row.revision++;
      const receipt = remember(row, guest.id, key, input, "idea.submit", guest.revision, ideaId);
      await tx.put(row);
      return { ...guestView(row, guest, now), receipt };
    });
  }
  getUploadContext(id: string, tokenHash: string, clock: Clock = () => new Date()) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id),
        now = instant(clock),
        row = found(locked, now);
      guestFor(row, tokenHash);
      collecting(row, now);
      return row.workspaceId;
    });
  }
  /** Generic creator media routes must not bypass a board's content projection or expiry. */
  isBoardMedia(mediaId: string): Promise<boolean> {
    return this.run(null, null, async (tx) => {
      if (!tx.isBoardMedia) throw new Error("Board media provenance is unavailable");
      return tx.isBoardMedia(mediaId);
    });
  }
  reserveMedia(
    id: string,
    tokenHash: string,
    input: MediaAssetCreateInput,
    clock: Clock = () => new Date(),
  ) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id),
        now = instant(clock),
        row = found(locked, now);
      const guest = guestFor(row, tokenHash);
      collecting(row, now);
      if (
        input.workspaceId !== row.workspaceId ||
        !tx.reserveMedia ||
        !IdeaBoardVoteSchema.shape.idempotencyKey.safeParse(input.id).success ||
        input.scanStatus !== "pending" ||
        !["image/jpeg", "image/png", "image/webp"].includes(input.mimeType) ||
        !Number.isInteger(input.sizeBytes) ||
        input.sizeBytes < 1 ||
        input.sizeBytes > 10 * 1024 * 1024 ||
        !input.objectKey ||
        input.objectKey.length > 1_024 ||
        input.altText.length > 300 ||
        !Number.isFinite(input.createdAt.getTime())
      )
        throw new IdeaBoardError(
          "VALIDATION_ERROR",
          "Choose a JPEG, PNG or WebP image up to 10 MiB",
        );
      if (
        (guest.uploadCount ?? 0) >= 40 ||
        (row.uploadCount ?? 0) >= 600 ||
        (row.uploadBytes ?? 0) + input.sizeBytes > 200 * 1024 * 1024
      )
        throw new IdeaBoardError(
          "ENTITLEMENT_LIMIT",
          "This board has reached its image upload limit",
        );
      guest.uploadCount = (guest.uploadCount ?? 0) + 1;
      row.uploadCount = (row.uploadCount ?? 0) + 1;
      row.uploadBytes = (row.uploadBytes ?? 0) + input.sizeBytes;
      validateStored(row);
      return tx.reserveMedia(row, guest.id, input);
    });
  }
  getGuestUpload(id: string, tokenHash: string, mediaId: string, clock: Clock = () => new Date()) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id),
        row = found(locked, instant(clock));
      const guest = guestFor(row, tokenHash),
        media = await boardMedia(tx, row, mediaId);
      const now = instant(clock);
      found(row, now);
      collecting(row, now);
      if (media.guestId !== guest.id) unavailableMedia();
      return media.asset;
    });
  }
  authorizeGuestMedia(
    id: string,
    tokenHash: string,
    mediaId: string,
    clock: Clock = () => new Date(),
  ) {
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id),
        row = found(locked, instant(clock));
      const guest = guestFor(row, tokenHash),
        media = await boardMedia(tx, row, mediaId);
      const now = instant(clock);
      found(row, now);
      if (media.asset.scanStatus !== "clean") unavailableMedia();
      const view = guestView(row, guest, now);
      const submitted = [...view.board.ideas, ...view.ownIdeas].some((idea) =>
        idea.attachments?.some((attachment) => attachment.mediaId === mediaId),
      );
      const preview =
        media.guestId === guest.id &&
        row.status === "collecting" &&
        Date.parse(row.closesAt) > now.getTime();
      if (!submitted && !preview) unavailableMedia();
      return row.workspaceId;
    });
  }
  authorizeHostMedia(
    workspaceId: string,
    id: string,
    mediaId: string,
    moderator: boolean,
    clock: Clock = () => new Date(),
  ) {
    return this.run(workspaceId, id, async (tx) => {
      const locked = await tx.get(id),
        row = found(locked, instant(clock));
      const media = await boardMedia(tx, row, mediaId),
        now = instant(clock);
      found(row, now);
      if (
        media.asset.scanStatus !== "clean" ||
        !ideaBoardProjection(row, now, moderator).ideas.some((idea) =>
          idea.attachments?.some((attachment) => attachment.mediaId === mediaId),
        )
      )
        unavailableMedia();
      return row.workspaceId;
    });
  }
  async vote(
    id: string,
    tokenHash: string,
    ideaIds: string[],
    expectedRevision: number,
    key: string,
    clock: Clock,
    roundNumber?: number,
  ) {
    const parsed = IdeaBoardVoteSchema.parse({
      ideaIds,
      expectedRevision,
      idempotencyKey: key,
      ...(roundNumber === undefined ? {} : { roundNumber }),
    });
    const ordered = [...parsed.ideaIds].sort();
    return this.run(null, id, async (tx) => {
      const locked = await tx.get(id);
      const now = instant(clock),
        row = found(locked, now),
        guest = guestFor(row, tokenHash),
        input = {
          ideaIds: ordered,
          expectedRevision,
          ...(roundNumber === undefined ? {} : { roundNumber }),
        };
      const previous = retry(row, guest.id, key, input);
      if (previous) return { ...guestView(row, guest, now), receipt: previous };
      currentRound(row, roundNumber);
      writable(row, now);
      if (row.status !== "voting")
        throw new IdeaBoardError("VALIDATION_ERROR", "Voting is not open");
      if (guest.revision !== expectedRevision)
        throw new IdeaBoardError(
          "STALE_DRAFT",
          "Your saved ballot changed. Refresh before continuing",
        );
      if (votedInRound(row, guest))
        throw new IdeaBoardError(
          "VALIDATION_ERROR",
          "Your final ballot has already been submitted",
        );
      if (
        ordered.length < 1 ||
        ordered.length > row.voteBudget ||
        ordered.some(
          (ideaId) => !row.ideas.some((idea) => idea.id === ideaId && idea.status === "approved"),
        )
      )
        throw new IdeaBoardError(
          "VALIDATION_ERROR",
          "Choose approved ideas within this board's vote budget",
        );
      guest.votedIdeaIds = ordered;
      guest.votedRound = row.roundNumber;
      guest.revision++;
      const receipt = remember(row, guest.id, key, input, "vote.submit", guest.revision);
      await tx.put(row);
      return { ...guestView(row, guest, now), receipt };
    });
  }
  delete(workspaceId: string, id: string) {
    return this.run(workspaceId, id, async (tx) => {
      if (!(await tx.get(id))) throw new IdeaBoardError("NOT_FOUND", "Idea board not found");
      await tx.remove(id);
    });
  }
  purge(now: Date) {
    return this.run(null, null, async (tx) => {
      const ids: string[] = [];
      for (const row of await tx.list())
        if (Date.parse(row.expiresAt) <= now.getTime()) {
          await tx.remove(row.id, now);
          ids.push(row.id);
        }
      return ids;
    });
  }
}

class MemoryIdeaBoards {
  readonly rows = new Map<string, IdeaBoardStored>();
  private readonly creationIds = new Map<string, string>();
  private readonly templates = new MemoryPrivateIdeaBoardTemplates();
  private readonly erasedTemplateActors = new Set<string>();
  private readonly erasedTemplateWorkspaces = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly parent: MemoryRepository) {}
  saveFromCanvas(row: IdeaBoardStored) {
    this.save(row);
  }
  private assertWritable(row: IdeaBoardStored, insert = false) {
    if (!this.parent.workspaces.has(row.workspaceId) || (!insert && !this.rows.has(row.id)))
      throw new IdeaBoardError("NOT_FOUND", "Idea board workspace was deleted");
    this.parent.assertWorkspaceLiveSessionCreationAllowed(row.workspaceId);
    if (insert && this.rows.has(row.id))
      throw new IdeaBoardError("IDEMPOTENCY_CONFLICT", "Board identifier already used");
  }
  private validateImages(row: IdeaBoardStored) {
    for (const idea of row.ideas)
      for (const attachment of idea.attachments ?? []) {
        const owner = this.parent.ideaBoardMediaOwners.get(attachment.mediaId);
        const asset = this.parent.mediaAssets.get(attachment.mediaId);
        if (
          idea.status === "removed" ||
          !owner?.retained ||
          owner.workspaceId !== row.workspaceId ||
          owner.boardId !== row.id ||
          owner.guestId !== idea.guestId ||
          asset?.scanStatus !== "clean"
        )
          unavailableMedia();
      }
  }
  private tombstone(mediaId: string, now: Date) {
    const asset = this.parent.mediaAssets.get(mediaId);
    if (asset) {
      asset.scanStatus = "deleting";
      asset.deletionStartedAt ??= new Date(now);
      this.parent.mediaFinalizationLeases.delete(mediaId);
      this.parent.mediaObjectCleanup.delete(mediaId);
    }
  }
  private save(row: IdeaBoardStored, insert = false) {
    const parsed = validateStored(structuredClone(row));
    this.assertWritable(parsed, insert);
    this.validateImages(parsed);
    const previousIds = this.rows.get(row.id) ? ideaBoardMediaIds(this.rows.get(row.id)!) : [];
    const nextIds = new Set(ideaBoardMediaIds(parsed));
    for (const mediaId of previousIds)
      if (!nextIds.has(mediaId)) {
        const owner = this.parent.ideaBoardMediaOwners.get(mediaId);
        if (owner) owner.retained = false;
      }
    for (const [key, reference] of this.parent.mediaReferences)
      if (reference.ownerType === "idea_board" && reference.ownerId === row.id)
        this.parent.mediaReferences.delete(key);
    for (const [mediaId, owner] of this.parent.ideaBoardMediaOwners) {
      if (owner.boardId !== row.id) continue;
      if (!owner.retained) this.tombstone(mediaId, new Date());
      else {
        const asset = this.parent.mediaAssets.get(mediaId);
        if (!asset || asset.scanStatus === "deleting") continue;
        this.parent.mediaReferences.set(`${row.workspaceId}:${mediaId}:idea_board:${row.id}`, {
          workspaceId: row.workspaceId,
          mediaId,
          ownerType: "idea_board",
          ownerId: row.id,
          createdAt: new Date(asset.createdAt),
        });
      }
    }
    this.rows.set(row.id, parsed);
    if (insert) this.creationIds.set(`${row.workspaceId}:${row.creationKey}`, row.id);
    this.parent.updateIdeaBoardCanvasMetadata(row.id);
  }
  private remove(id: string, now = new Date()) {
    const row = this.rows.get(id);
    if (!row) return;
    this.parent.removeMediaReferencesForOwners(row.workspaceId, [
      { ownerType: "idea_board", ownerId: id },
    ]);
    for (const [mediaId, owner] of this.parent.ideaBoardMediaOwners)
      if (owner.boardId === id) {
        this.tombstone(mediaId, now);
        this.parent.ideaBoardMediaOwners.delete(mediaId);
      }
    this.parent.deleteIdeaBoardCanvasMetadata(id);
    this.rows.delete(id);
    this.creationIds.delete(`${row.workspaceId}:${row.creationKey}`);
  }
  private assertPrivateTemplateAccess({ actorId, workspaceId }: PrivateIdeaBoardTemplateScope) {
    const actor = this.parent.users.get(actorId);
    const member = this.parent.workspaceMembers.get(`${workspaceId}:${actorId}`);
    if (
      !actor ||
      actor.deletedAt ||
      (member?.role !== "owner" && member?.role !== "editor") ||
      !this.parent.workspaces.has(workspaceId) ||
      this.erasedTemplateActors.has(actorId) ||
      this.erasedTemplateWorkspaces.has(workspaceId)
    )
      throw new PrivateIdeaBoardTemplateError("FORBIDDEN");
    if (!isMemoryAuthoringWorkspaceActive(this.parent, workspaceId))
      throw new PrivateIdeaBoardTemplateError("AUTHORING_UNAVAILABLE");
  }
  run: Run = (workspaceId, _boardId, work, { sourceSession, privateTemplate } = {}) => {
    const platform = getMemoryPlatformRepository(this.parent);
    const execute = async () => {
      let approval: IdeaBoardBriefProposalAccess | undefined;
      let sourceTemplateRead = false;
      const templateStage = privateTemplate && this.templates.stage(privateTemplate);
      let templateDraft: IdeaBoardStored | undefined;
      const templateAudit: AuditEventRecord[] = [];
      const currentPolicy = (id: string, policy: SourceDraftPolicy, now: Date) =>
        readSourceDraftPolicy(
          platform,
          id,
          policy,
          now,
          () => this.parent.getPlanSync(id),
          () => this.parent.operationalFeatures.sessionCreation,
        );
      const sourcePolicy = (now: Date) => {
        if (!sourceSession || !workspaceId)
          throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
        return currentPolicy(workspaceId, sourceSession.policy, now);
      };
      const assertSourceEditor = () => {
        if (!sourceSession) return;
        const { actorId, sessionId, clock } = sourceSession;
        const creator = this.parent.getCreatorSessionContextById(
          sessionId,
          instant(clock),
        )?.creator;
        if (
          creator?.userId !== actorId ||
          creator.workspaceId !== workspaceId ||
          !["owner", "editor"].includes(creator.role)
        )
          throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
      };
      assertSourceEditor();
      if (privateTemplate) this.assertPrivateTemplateAccess(privateTemplate);
      const tx: Transaction = {
        get: async (id) => {
          const row = this.rows.get(id);
          return row && (!workspaceId || row.workspaceId === workspaceId)
            ? IdeaBoardStoredSchema.parse(structuredClone(row))
            : null;
        },
        getByCreationKey: async (key) => {
          const id = this.creationIds.get(`${workspaceId}:${key}`);
          const row = id ? this.rows.get(id) : undefined;
          return row ? IdeaBoardStoredSchema.parse(structuredClone(row)) : null;
        },
        list: async () =>
          [...this.rows.values()]
            .filter((row) => !workspaceId || row.workspaceId === workspaceId)
            .map((row) => IdeaBoardStoredSchema.parse(structuredClone(row))),
        put: async (row, insert, audit) => {
          if (privateTemplate) {
            if (!insert || !audit || templateDraft)
              throw new Error("A private Idea Board template can only insert one audited draft");
            templateDraft = row;
            await this.parent.recordAudit(audit, templateAudit, audit.createdAt, audit.id);
            return;
          }
          if (!audit) {
            this.save(row, insert);
            return;
          }
          // Publish the audit only after the board and its receipt have both been stored.
          const stagedAudit: AuditEventRecord[] = [];
          await this.parent.recordAudit(audit, stagedAudit, audit.createdAt, audit.id);
          if (approval && sourceSession) {
            const now = instant(sourceSession.clock);
            const { featurePolicyRevision, allowance } = await sourcePolicy(now);
            // The audit can yield. Recheck the exact proposal and source before publishing.
            readMemoryIdeaBoardBriefForCreation(this.parent, {
              ...approval,
              featurePolicyRevision,
              now,
            });
            // Account erasure can clear templates outside the Board queue.
            if (
              sourceTemplateRead &&
              (this.erasedTemplateActors.has(sourceSession.actorId) ||
                this.erasedTemplateWorkspaces.has(row.workspaceId))
            )
              throw new IdeaBoardBriefProposalError("TEMPLATE_SETTINGS_UNAVAILABLE");
            row.participantLimit = allowance.participantLimit;
            row.expiresAt = new Date(
              Date.parse(row.closesAt) + allowance.reportRetentionDays * 86_400_000,
            ).toISOString();
          }
          this.save(row, insert);
          this.parent.audits.push(...stagedAudit);
        },
        readSourceBrief: async (input) => {
          const { featurePolicyRevision, allowance } = await sourcePolicy(input.now);
          approval = { ...input, featurePolicyRevision };
          return { ...readMemoryIdeaBoardBriefForCreation(this.parent, approval), ...allowance };
        },
        readSourceTemplateDraft: async (id) => {
          if (!sourceSession || !workspaceId) throw new Error("Missing reviewed Idea Board scope");
          sourceTemplateRead = true;
          const { store } = this.templates.stage({ workspaceId, actorId: sourceSession.actorId });
          return (await store.get(id))?.draft ?? null;
        },
        privateTemplates: privateTemplate &&
          templateStage && {
            store: templateStage.store,
            now: async () => new Date(),
            authorize: async (policy, now) =>
              (await currentPolicy(privateTemplate.workspaceId, policy, now)).allowance,
          },
        remove: async (id, now) => {
          const row = this.rows.get(id);
          if (row && (!workspaceId || row.workspaceId === workspaceId)) this.remove(id, now);
        },
        admission: async (id) => assertAudienceAdmissionInMemory(this.parent, id),
        isBoardMedia: async (mediaId) => this.parent.ideaBoardMediaOwners.has(mediaId),
        getMedia: async (workspaceId, mediaId) => {
          const asset = this.parent.mediaAssets.get(mediaId),
            owner = this.parent.ideaBoardMediaOwners.get(mediaId);
          return asset && owner && asset.workspaceId === workspaceId
            ? { asset: structuredClone(asset), ...owner }
            : null;
        },
        reserveMedia: async (row, guestId, input) => {
          validateStored(row);
          this.assertWritable(row);
          this.validateImages(row);
          if (
            this.parent.mediaAssets.has(input.id) ||
            this.parent.ideaBoardMediaOwners.has(input.id)
          )
            throw new IdeaBoardError("IDEMPOTENCY_CONFLICT", "Image identifier already used");
          const asset: MediaAssetRecord = {
            ...structuredClone(input),
            deletionStartedAt: null,
            finalizedAt: null,
          };
          this.parent.mediaAssets.set(asset.id, asset);
          this.parent.ideaBoardMediaOwners.set(asset.id, {
            workspaceId: row.workspaceId,
            boardId: row.id,
            guestId,
            retained: true,
          });
          this.save(row);
          return structuredClone(asset);
        },
      };
      // Mutators edit detached documents and commit only after all validation succeeds.
      const result = await work(tx);
      if (!approval) assertSourceEditor();
      if (privateTemplate) {
        this.assertPrivateTemplateAccess(privateTemplate);
        if (templateDraft) this.save(templateDraft, true);
        templateStage!.commit();
        this.parent.audits.push(...templateAudit);
      }
      return result;
    };
    const task = this.queue.then(async () => {
      if (!privateTemplate) return platform.withTransaction(execute);
      // The staged transaction has no writes on failure. Preserve access changes made
      // by concurrent memory operations instead of rolling back their workspace state.
      const outcome = await platform.withTransaction(async () => {
        try {
          return { result: await execute() } as const;
        } catch (error) {
          return { error } as const;
        }
      });
      if ("error" in outcome) throw outcome.error;
      return outcome.result;
    });
    this.queue = task.catch(() => undefined);
    return task;
  };
  exportAccount({ ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    const now = new Date();
    return {
      ideaBoards: [...this.rows.values()]
        .filter(
          (row) =>
            ownedWorkspaceIds.has(row.workspaceId) && Date.parse(row.expiresAt) > now.getTime(),
        )
        .map((row) => ideaBoardAccountExport(row, now)),
    };
  }
  deleteAccount({ userId, ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    this.erasedTemplateActors.add(userId);
    for (const workspaceId of ownedWorkspaceIds) this.erasedTemplateWorkspaces.add(workspaceId);
    this.templates.erase(userId, ownedWorkspaceIds);
    for (const [id, row] of this.rows) if (ownedWorkspaceIds.has(row.workspaceId)) this.remove(id);
  }
  purgeExpired(now: Date) {
    const ids: string[] = [];
    for (const [id, row] of this.rows)
      if (Date.parse(row.expiresAt) <= now.getTime()) {
        this.remove(id, now);
        ids.push(id);
      }
    return ids;
  }
}
function postgresRun(repository: PostgresRepository): Run {
  return async (workspaceId, boardId, work, { sourceSession, privateTemplate } = {}) => {
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = sourceSession?.actorId ?? privateTemplate?.actorId;
      if (actorId) {
        // Match account erasure and policy writers: policy, actor, then workspace.
        await lockPostgresPlatformScope(client, "operator", "shared");
        if (!(await repository.lockAuthoringActors(client, [actorId])).length)
          throw privateTemplate
            ? new PrivateIdeaBoardTemplateError("FORBIDDEN")
            : new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
      }
      await client.query("SELECT set_config($1,$2,true)", [
        workspaceId ? "app.workspace_id" : "app.system_access",
        workspaceId ?? "on",
      ]);
      if (workspaceId)
        await client.query("SELECT id FROM workspaces WHERE id=$1 FOR UPDATE", [workspaceId]);
      else if (boardId) {
        const board = await client.query("SELECT workspace_id FROM idea_boards WHERE id=$1", [
          boardId,
        ]);
        if (board.rows[0])
          await client.query("SELECT id FROM workspaces WHERE id=$1 FOR SHARE", [
            board.rows[0].workspace_id,
          ]);
      }
      let sessionExpiresAt: Date | undefined;
      let approval: Awaited<ReturnType<typeof readPostgresIdeaBoardBriefForCreation>> | undefined;
      let sourceAllowance: SourceDraftAllowance | undefined;
      const clockNow = async () => {
        const { rows } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
        return rows[0]!.now;
      };
      const currentPolicy = async (id: string, policy: SourceDraftPolicy, now: Date) => {
        await client.query("SELECT set_config('app.system_access','on',true)");
        try {
          const {
            rows: [operational],
          } = await client.query<{ session_creation_enabled: boolean }>(
            "SELECT session_creation_enabled FROM operational_settings WHERE id='global' FOR SHARE",
          );
          return await readSourceDraftPolicy(
            new PlatformService(new PostgresPlatformStore(null, client)),
            id,
            policy,
            now,
            () => repository.getPlan(id, { client, now }),
            () => operational?.session_creation_enabled !== false,
          );
        } finally {
          await client.query("SELECT set_config('app.system_access','',true)");
        }
      };
      const sourcePolicy = (now: Date) => {
        if (!sourceSession || !workspaceId)
          throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
        return currentPolicy(workspaceId, sourceSession.policy, now);
      };
      const lockOrganizationPolicy = async () => {
        const {
          rows: [scope],
        } = await client.query<{ organization_id: string | null }>(
          "SELECT organization_id FROM workspaces WHERE id=$1",
          [workspaceId],
        );
        // A license writer can hold the organization scope while waiting for this workspace.
        return (
          !scope?.organization_id ||
          tryLockPostgresPlatformScopeShared(client, `org:${scope.organization_id}`)
        );
      };
      if (privateTemplate) {
        const { workspaceId, actorId } = privateTemplate;
        if (!(await repository.lockAuthoringEditors(client, workspaceId, [actorId])).has(actorId))
          throw new PrivateIdeaBoardTemplateError("FORBIDDEN");
        if (!(await lockOrganizationPolicy()))
          throw new PrivateIdeaBoardTemplateError("POLICY_CHANGED");
        if (!(await lockActivePostgresAuthoringWorkspace(client, workspaceId)))
          throw new PrivateIdeaBoardTemplateError("AUTHORING_UNAVAILABLE");
        await client.query("SELECT set_config('app.user_id',$1,true)", [actorId]);
      }
      if (sourceSession) {
        const { actorId, sessionId, clock } = sourceSession;
        const member = await client.query(
          `SELECT member.user_id FROM workspace_members member
           JOIN workspaces workspace ON workspace.id=member.workspace_id
           WHERE member.workspace_id=$1 AND member.user_id=$2 AND member.role IN ('owner','editor')
             AND workspace.deletion_started_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM workspace_media_deletion_jobs deletion
               WHERE deletion.workspace_id=workspace.id)
           FOR SHARE OF member`,
          [workspaceId, actorId],
        );
        if (!member.rowCount) throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
        await client.query("SELECT set_config('app.system_access','on',true)");
        const {
          rows: [session],
        } = await client.query<{ expiresAt: Date }>(
          `SELECT least(expires_at, idle_expires_at) AS "expiresAt" FROM creator_sessions
           WHERE id=$1 AND user_id=$2 AND active_workspace_id=$3 AND revoked_at IS NULL
             AND least(expires_at,idle_expires_at)>greatest($4::timestamptz, clock_timestamp())
           FOR SHARE`,
          [sessionId, actorId, workspaceId, instant(clock)],
        );
        await client.query("SELECT set_config('app.system_access','',true)");
        if (!session) throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
        sessionExpiresAt = session.expiresAt;
      }
      const tx: Transaction = {
        get: async (id) => {
          const result = await client.query(
            "SELECT data FROM idea_boards WHERE id=$1 AND ($2::uuid IS NULL OR workspace_id=$2) FOR UPDATE",
            [id, workspaceId],
          );
          return result.rows[0] ? IdeaBoardStoredSchema.parse(result.rows[0].data) : null;
        },
        getByCreationKey: async (key) => {
          const {
            rows: [record],
          } = await client.query(
            "SELECT data FROM idea_boards WHERE workspace_id=$1 AND creation_key=$2",
            [workspaceId, key],
          );
          const row = record ? IdeaBoardStoredSchema.parse(record.data) : null;
          // Preserve exact key matching even though PostgreSQL compares UUIDs case-insensitively.
          return row?.creationKey === key ? row : null;
        },
        list: async () =>
          (await client.query("SELECT data FROM idea_boards ORDER BY id")).rows.map((row) =>
            IdeaBoardStoredSchema.parse(row.data),
          ),
        put: async (row, insert, audit) => {
          validateStored(row);
          if (insert) {
            if (
              (
                await client.query(
                  "SELECT 1 FROM workspace_media_deletion_jobs WHERE workspace_id=$1",
                  [row.workspaceId],
                )
              ).rowCount
            )
              throw new IdeaBoardError("ROOM_CLOSED", "This workspace is being deleted");
            await client.query(
              "INSERT INTO idea_boards(id,workspace_id,creation_key,retention_expires_at,data) VALUES($1,$2,$3,$4,$5)",
              [row.id, row.workspaceId, row.creationKey, row.expiresAt, row],
            );
          } else await client.query("UPDATE idea_boards SET data=$2 WHERE id=$1", [row.id, row]);
          if (audit) await repository.insertAuditEvent(client, audit);
        },
        readSourceBrief: async (input) => {
          await lockPostgresPlatformScope(client, "write:worker_control", "shared");
          // Billing and license writes share the organization scope. Lock any legacy
          // subscription row too. The workspace lock fences its first insertion.
          if (!(await lockOrganizationPolicy()))
            throw new IdeaBoardError(
              "POLICY_BUSY",
              "Board creation settings are changing. Retry the same request",
            );
          await client.query("SELECT 1 FROM subscriptions WHERE workspace_id=$1 FOR SHARE", [
            workspaceId,
          ]);
          const now = await clockNow();
          const { featurePolicyRevision, allowance } = await sourcePolicy(now);
          sourceAllowance = allowance;
          approval = await readPostgresIdeaBoardBriefForCreation(client, {
            ...input,
            featurePolicyRevision,
            now,
          });
          return { ...approval, ...allowance };
        },
        readSourceTemplateDraft: async (id) => {
          if (!sourceSession || !workspaceId) throw new Error("Missing reviewed Idea Board scope");
          const { actorId } = sourceSession;
          // The transaction already holds the actor and workspace locks used by
          // template mutations and account erasure.
          await client.query("SELECT set_config('app.user_id',$1,true)", [actorId]);
          return (
            (await postgresPrivateIdeaBoardTemplates(client, { workspaceId, actorId }).get(id))
              ?.draft ?? null
          );
        },
        privateTemplates: privateTemplate && {
          store: postgresPrivateIdeaBoardTemplates(client, privateTemplate),
          now: clockNow,
          authorize: async (policy, now) => {
            await client.query("SELECT 1 FROM subscriptions WHERE workspace_id=$1 FOR SHARE", [
              privateTemplate.workspaceId,
            ]);
            return (await currentPolicy(privateTemplate.workspaceId, policy, now)).allowance;
          },
        },
        remove: async (id) => {
          await client.query("DELETE FROM idea_boards WHERE id=$1", [id]);
        },
        admission: (id) => assertAudienceAdmissionForTransaction(client, id),
        isBoardMedia: async (mediaId) =>
          Boolean(
            (await client.query("SELECT 1 FROM idea_board_uploads WHERE media_id=$1", [mediaId]))
              .rowCount,
          ),
        getMedia: async (workspaceId, mediaId) => {
          const result = await client.query(
            `SELECT asset.*, upload.board_id, upload.guest_id, upload.retained
             FROM media_assets asset JOIN idea_board_uploads upload
               ON upload.workspace_id=asset.workspace_id AND upload.media_id=asset.id
             WHERE asset.workspace_id=$1 AND asset.id=$2 FOR SHARE OF asset, upload`,
            [workspaceId, mediaId],
          );
          const value = result.rows[0];
          if (!value) return null;
          return {
            boardId: String(value.board_id),
            guestId: String(value.guest_id),
            retained: Boolean(value.retained),
            asset: {
              id: String(value.id),
              workspaceId: String(value.workspace_id),
              objectKey: String(value.object_key),
              mimeType: value.mime_type,
              sizeBytes: Number(value.size_bytes),
              scanStatus: value.scan_status,
              altText: String(value.alt_text),
              createdAt: new Date(value.created_at),
              deletionStartedAt: value.deletion_started_at
                ? new Date(value.deletion_started_at)
                : null,
              finalizedAt: value.finalized_at ? new Date(value.finalized_at) : null,
            },
          };
        },
        reserveMedia: async (row, guestId, input) => {
          const eligible = await client.query(
            `SELECT id FROM workspaces WHERE id=$1 AND deletion_started_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM workspace_media_deletion_jobs WHERE workspace_id=$1) FOR SHARE`,
            [row.workspaceId],
          );
          if (!eligible.rowCount)
            throw new IdeaBoardError("ROOM_CLOSED", "This workspace is being deleted");
          await client.query(
            `INSERT INTO media_assets(id,workspace_id,object_key,mime_type,size_bytes,scan_status,alt_text,created_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              input.id,
              row.workspaceId,
              input.objectKey,
              input.mimeType,
              input.sizeBytes,
              input.scanStatus,
              input.altText,
              input.createdAt,
            ],
          );
          await client.query(
            "INSERT INTO idea_board_uploads(workspace_id,board_id,guest_id,media_id) VALUES($1,$2,$3,$4)",
            [row.workspaceId, row.id, guestId, input.id],
          );
          await tx.put(row);
          return { ...input, deletionStartedAt: null, finalizedAt: null };
        },
      };
      const value = await work(tx);
      if (sessionExpiresAt) {
        const {
          rows: [clock],
        } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
        if (clock!.now >= sessionExpiresAt)
          throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
        if (approval && sourceAllowance) {
          // Licenses can expire by time even while their rows are fenced.
          const { allowance } = await sourcePolicy(clock!.now);
          if (
            allowance.participantLimit !== sourceAllowance.participantLimit ||
            allowance.reportRetentionDays !== sourceAllowance.reportRetentionDays
          )
            throw new IdeaBoardBriefProposalError("UNAVAILABLE");
          const {
            rows: [commitClock],
          } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
          assertIdeaBoardBriefCreationUnexpired(approval, commitClock!.now);
        }
      }
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error && typeof error === "object" && "code" in error && error.code === "23505")
        throw new IdeaBoardError(
          "IDEMPOTENCY_CONFLICT",
          "This board identifier or creation key is already used",
        );
      throw error;
    } finally {
      client.release();
    }
  };
}
export function createIdeaBoardRepository(repository: Repository) {
  if (repository instanceof PostgresRepository)
    return new IdeaBoardRepository(postgresRun(repository));
  if (repository instanceof MemoryRepository)
    return new IdeaBoardRepository(
      repository.getOrCreateLifecycleExtension("ideaBoards", () => new MemoryIdeaBoards(repository))
        .run,
    );
  throw new Error("Unsupported idea board repository");
}

/** Trusted canvas transaction bridge. Call only under the shared memory platform transaction. */
export function memoryIdeaBoardCanvasMetadata(
  repository: MemoryRepository,
  id: string,
  guestHash?: string,
) {
  createIdeaBoardRepository(repository);
  const store = repository.getOrCreateLifecycleExtension(
    "ideaBoards",
    () => new MemoryIdeaBoards(repository),
  );
  const row = store.rows.get(id);
  return row
    ? {
        id: row.id,
        workspaceId: row.workspaceId,
        revision: row.revision,
        status: row.status,
        closesAt: row.closesAt,
        expiresAt: row.expiresAt,
        guestPresent: Boolean(
          guestHash && row.guests.some((guest) => guest.tokenHash === guestHash),
        ),
      }
    : null;
}
/** Trusted canvas transaction bridge. Call only under the shared memory platform transaction. */
export function memoryIdeaBoardCanvasSource(repository: MemoryRepository, id: string) {
  createIdeaBoardRepository(repository);
  const store = repository.getOrCreateLifecycleExtension(
    "ideaBoards",
    () => new MemoryIdeaBoards(repository),
  );
  const row = store.rows.get(id);
  return row ? structuredClone(row) : null;
}
/** Preserve the normal rich-media retention checks when an ACL-authorized canvas facilitates its source. */
export function saveMemoryIdeaBoardCanvasSource(
  repository: MemoryRepository,
  row: IdeaBoardStored,
) {
  createIdeaBoardRepository(repository);
  const store = repository.getOrCreateLifecycleExtension(
    "ideaBoards",
    () => new MemoryIdeaBoards(repository),
  );
  store.saveFromCanvas(row);
}
