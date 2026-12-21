import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z, ZodError } from "zod";
import {
  CreateReviewedBriefIdeaBoardSchema,
  CreateSourceIdeaBoardBriefDraftSchema,
  IdeaBoardCreateSchema,
  IdeaBoardHostCommandSchema,
  IdeaBoardJoinSchema,
  IdeaBoardSubmitSchema,
  IdeaBoardVoteSchema,
  MediaUploadRequestSchema,
  UpdateIdeaBoardSetupSchema,
  type CreateReviewedBriefIdeaBoard,
  type IdeaBoardCreate,
  type IdeaBoardFacilitatorSetup,
  type IdeaBoardGuestView,
} from "@openround/contracts";
import {
  IdeaBoardError,
  IdeaBoardBriefProposalError,
  PrivateIdeaBoardTemplateError,
  PlatformError,
  type CreatorContext,
  type IdeaBoardRepository,
  type IdeaBoardSourcePolicy,
  type Repository,
} from "@openround/db";
import type { AppConfig } from "./config.js";
import type { AuthService } from "./auth.js";
import { featureResolver, workspaceFeatureEnabled } from "./feature-policy.js";
import {
  BoardLaunchUnavailableError,
  boardLaunchOrganizationRestricted,
  ideaBoardLaunchRequiresActiveOrganization,
} from "./board-launch-availability.js";
import { roomCreationPolicy, subscriptionRoomEntitlements } from "./room-entitlements.js";
import { entitlementsFor } from "./entitlements.js";
import { cleanPlainText, hashToken } from "./security.js";
import type { StorageService } from "./storage.js";
import type { MetricsService } from "./metrics.js";
import { completeMediaFinalization, MediaFinalizationConflictError } from "./media-finalization.js";
import type { AuthoringAiGenerationDecision } from "./authoring-ai-policy.js";
import { sendRoundBriefResultPaused } from "./round-brief-access.js";
import { registerPrivateIdeaBoardTemplateRoutes } from "./private-idea-board-template-routes.js";
import {
  assertRoundBriefStarterCurrent,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";

const Id = z.object({ id: z.string().uuid() }).strict();
const MediaParams = z.object({ id: z.string().uuid(), mediaId: z.string().uuid() }).strict();
const CreateMutation = IdeaBoardCreateSchema.extend({
  idempotencyKey: z.string().uuid(),
  // An optional stale-tab guard. These caller values never grant authority.
  setupContext: CreateReviewedBriefIdeaBoardSchema.shape.setupContext.optional(),
});
// Accommodates all bounded text when a JSON sender escapes each UTF-16 code unit.
const reviewedSetupBodyLimit = 24 * 1024;
// A full board may poll behind one shared office/school IP. Match the shared
// budget instead of applying Fastify's 300/minute production default here.
const routeOptions = { config: { rateLimit: { max: 10_000, timeWindow: 60_000 } } };
const Page = z
  .object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(50),
    search: z.string().trim().max(160).default(""),
  })
  .strict();
const HostMutation = z
  .object({
    schemaVersion: z.literal(1).default(1),
    idempotencyKey: z.string().uuid(),
    expectedRevision: z.number().int().nonnegative(),
    command: IdeaBoardHostCommandSchema,
  })
  .strict();

function plainText(value: string, limit: number, required = true) {
  const cleaned = cleanPlainText(value.normalize("NFC"), limit);
  if (required && !cleaned)
    throw new IdeaBoardError("VALIDATION_ERROR", "Enter visible text before submitting");
  return cleaned;
}

function verifySetupContext(
  actor: CreatorContext,
  context: CreateReviewedBriefIdeaBoard["setupContext"] | undefined,
  reply: FastifyReply,
) {
  if (!context || (context.userId === actor.userId && context.workspaceId === actor.workspaceId))
    return true;
  setupContextChanged(reply);
  return false;
}

function setupContextChanged(reply: FastifyReply) {
  return reply.code(409).send({
    error: {
      code: "SETUP_CONTEXT_CHANGED",
      message: "Restore the account and active workspace used for this saved setup before retrying",
      requestId: reply.request.id,
    },
  });
}

function sourceDraftAllowance(
  config: AppConfig,
  workspaceId: string,
  policy: IdeaBoardSourcePolicy,
  decision: AuthoringAiGenerationDecision,
) {
  const { plan, rules, organization, licensed } = policy;
  const features = featureResolver(rules, config, plan, workspaceId);
  if (decision === "denied" || !features.enabled("builderV2") || !features.enabled("ideaBoards"))
    throw new IdeaBoardBriefProposalError("UNAVAILABLE");
  if (decision === "paused") throw new IdeaBoardBriefProposalError("SOURCE_PAUSED");
  if (!config.COMMUNITY_MODE && organization?.licenseUnit === "user" && !licensed)
    throw new IdeaBoardBriefProposalError("SOURCE_NOT_FOUND");
  requireBoardDraftLaunch(config, policy);
  return boardDraftLimits(config, policy);
}

function requireBoardDraftLaunch(
  config: AppConfig,
  { sessionCreation, organization }: IdeaBoardSourcePolicy,
) {
  if (!sessionCreation)
    throw new BoardLaunchUnavailableError(
      "ROOM_CLOSED",
      "New board launches are temporarily paused",
      "operational_pause",
    );
  if (ideaBoardLaunchRequiresActiveOrganization(config) && organization?.status !== "active")
    throw new BoardLaunchUnavailableError(
      "ROOM_CLOSED",
      "New board launches are paused for this workspace",
      "organization_restricted",
    );
}

function boardDraftLimits(
  config: AppConfig,
  { plan, licensed, offerEntitlements }: IdeaBoardSourcePolicy,
) {
  const commercial = ideaBoardLaunchRequiresActiveOrganization(config);
  const limits =
    commercial && licensed
      ? subscriptionRoomEntitlements(plan, config, offerEntitlements)
      : entitlementsFor(commercial ? "free" : plan, config);
  return {
    participantLimit: Math.min(250, limits.maxParticipants),
    reportRetentionDays: limits.reportRetentionDays,
  };
}

export async function registerIdeaBoardRoutes(
  app: FastifyInstance,
  deps: {
    auth: AuthService;
    config: AppConfig;
    repository: Repository;
    boards: IdeaBoardRepository;
    storage: StorageService;
    metrics: MetricsService;
    sourceBriefResultDecision: (workspaceId: string) => Promise<AuthoringAiGenerationDecision>;
    consumeAdmission: (key: string, maximum: number, windowMs: number) => Promise<boolean>;
  },
) {
  await app.register(async (routes) => {
    routes.setErrorHandler((error, request, reply) => {
      const parseStatus = (error as { statusCode?: number }).statusCode;
      if (parseStatus === 400 || parseStatus === 413 || parseStatus === 415)
        return reply.code(parseStatus).send({
          error: {
            code: "VALIDATION_ERROR",
            message:
              parseStatus === 413
                ? "This board request is too large"
                : "Send a valid JSON board request",
            requestId: request.id,
          },
        });
      if (error instanceof ZodError)
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: "Check the submitted board values",
            requestId: request.id,
          },
        });
      if (
        error instanceof IdeaBoardError ||
        error instanceof PlatformError ||
        error instanceof BoardLaunchUnavailableError
      ) {
        const status =
          error.code === "NOT_FOUND"
            ? 404
            : error.code === "UNAUTHORIZED"
              ? 401
              : error.code === "FORBIDDEN" || error.code === "ADMISSION_RESTRICTED"
                ? 403
                : error.code === "RATE_LIMITED"
                  ? 429
                  : error.code === "POLICY_BUSY"
                    ? 503
                    : error.code === "ENTITLEMENT_LIMIT"
                      ? 402
                      : error.code === "VALIDATION_ERROR"
                        ? 422
                        : 409;
        if (error.code === "RATE_LIMITED") reply.header("retry-after", "60");
        if (error.code === "POLICY_BUSY") reply.header("retry-after", "1");
        return reply.code(status).send({
          error: {
            code: error.code,
            message: error.message,
            requestId: request.id,
            ...(error.code === "RATE_LIMITED" ? { retryAfterSeconds: 60 } : {}),
            ...(error instanceof BoardLaunchUnavailableError && {
              details: { boardLaunchUnavailableReason: error.reason },
            }),
          },
        });
      }
      throw error;
    });
    // This shared IP budget runs before body parsing and credential lookup. Never put
    // caller-selected board IDs in its key, which would allow unlimited fresh buckets.
    routes.addHook("onRequest", async (request, reply) => {
      reply.header("cache-control", "private, no-store");
      if (!(await deps.consumeAdmission(`idea-board-ip:${request.ip}`, 10_000, 60_000)))
        throw new IdeaBoardError("RATE_LIMITED", "Too many requests. Wait a minute and retry");
    });
    registerPrivateIdeaBoardTemplateRoutes(routes, {
      auth: deps.auth,
      boards: deps.boards,
      policy: (workspaceId, purpose) => ({
        communityMode: deps.config.COMMUNITY_MODE,
        authorize: (current) => {
          if (
            !featureResolver(current.rules, deps.config, current.plan, workspaceId).enabled(
              "ideaBoards",
            )
          )
            throw new PrivateIdeaBoardTemplateError("AUTHORING_UNAVAILABLE");
          if (purpose === "use") requireBoardDraftLaunch(deps.config, current);
          return boardDraftLimits(deps.config, current);
        },
      }),
    });
    const creator = async (request: FastifyRequest, reply: FastifyReply, write = false) => {
      const actor = await deps.auth.requireCreator(request, reply);
      if (!actor) return null;
      if (write && actor.role === "viewer") {
        reply.code(403).send({
          error: {
            code: "UNAUTHORIZED",
            message: "Your role allows viewing boards, not managing them",
            requestId: request.id,
          },
        });
        return null;
      }
      return actor;
    };
    const guestHash = async (request: FastifyRequest) => {
      const authorization = request.headers.authorization;
      if (!authorization || !/^Bearer [a-f0-9]{64}$/.test(authorization))
        throw new IdeaBoardError("UNAUTHORIZED", "Join this board to receive board-scoped access");
      const tokenHash = hashToken(authorization.slice(7));
      if (!(await deps.consumeAdmission(`idea-board-guest:${tokenHash}`, 120, 60_000)))
        throw new IdeaBoardError("RATE_LIMITED", "Too many requests. Wait a minute and retry");
      return tokenHash;
    };
    const uploadsAvailable = async () =>
      deps.storage.mediaUploadsEnabled &&
      (await deps.repository.getOperationalFeatures()).mediaUploads;
    const guestResponse = async (read: () => Promise<IdeaBoardGuestView>) => {
      // Operational reads may block across expiry. Resolve this display hint before
      // the store performs its fresh authorization and retained-content projection.
      const imageUploadsAvailable = await uploadsAvailable();
      return { ...(await read()), imageUploadsAvailable };
    };
    const unavailable = (request: FastifyRequest, reply: FastifyReply) =>
      reply.code(503).send({
        error: {
          code: "DEPENDENCY_UNAVAILABLE",
          message:
            "Image uploads are unavailable. The operator must enable media storage and malware scanning.",
          requestId: request.id,
        },
      });
    const requireCreation = async (workspaceId: string) => {
      if (!(await workspaceFeatureEnabled(deps.repository, deps.config, workspaceId, "ideaBoards")))
        throw new IdeaBoardError("NOT_FOUND", "Board creation is not enabled for this workspace");
      const operational = await deps.repository.getOperationalFeatures();
      if (!operational.sessionCreation)
        throw new BoardLaunchUnavailableError(
          "ROOM_CLOSED",
          "New board launches are temporarily paused",
          "operational_pause",
        );
      if (
        ideaBoardLaunchRequiresActiveOrganization(deps.config) &&
        (await boardLaunchOrganizationRestricted(deps.repository, workspaceId))
      )
        throw new BoardLaunchUnavailableError(
          "ROOM_CLOSED",
          "New board launches are paused for this workspace",
          "organization_restricted",
        );
    };
    const draftLimits = async (workspaceId: string, windowDays: number) => {
      const { entitlements } = await roomCreationPolicy(deps.repository, deps.config, workspaceId);
      const closesAt = Date.now() + windowDays * 86_400_000;
      return {
        participantLimit: Math.min(250, entitlements.maxParticipants),
        closesAt: new Date(closesAt).toISOString(),
        expiresAt: new Date(closesAt + entitlements.reportRetentionDays * 86_400_000).toISOString(),
      };
    };
    const createDraft = async (
      actor: CreatorContext,
      parsed: IdeaBoardCreate,
      idempotencyKey: string,
      requestId: string,
      facilitatorSetup?: IdeaBoardFacilitatorSetup,
    ) => {
      // Reviewed setup is already normalized by its plain-text contract. Board views render it as text.
      const input = facilitatorSetup
        ? parsed
        : {
            ...parsed,
            title: plainText(parsed.title, 160),
            description: plainText(parsed.description, 2_000, false),
          };
      const { workspaceId } = actor;
      const previous = await deps.boards.getCreation(workspaceId, idempotencyKey);
      // Exact accepted retries retain their original limits and deadlines after rollout,
      // operational, or plan changes. The store still checks the input fingerprint.
      if (!previous) {
        await requireCreation(workspaceId);
        if (
          facilitatorSetup &&
          !(await workspaceFeatureEnabled(deps.repository, deps.config, workspaceId, "builderV2"))
        )
          throw new IdeaBoardError("NOT_FOUND", "Reviewed brief creation is unavailable");
      }
      const limits = previous ?? (await draftLimits(workspaceId, input.windowDays));
      // Caller-selected retry keys must never choose a participant link, including
      // after deletion or retention purging removes the original creation receipt.
      const board = await deps.boards.create(
        workspaceId,
        previous?.id ?? randomUUID(),
        input,
        idempotencyKey,
        {
          participantLimit: limits.participantLimit,
          closesAt: limits.closesAt,
          expiresAt: limits.expiresAt,
          replayOnly: Boolean(previous),
          facilitatorSetup,
        },
        () => new Date(),
      );
      if (!previous)
        await deps.repository.recordAudit({
          workspaceId,
          actorId: actor.userId,
          action: "idea_board.created",
          targetType: "idea_board",
          targetId: board.id,
          requestId,
          metadata: {},
        });
      return board;
    };
    routes.get("/v1/idea-boards", routeOptions, async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      const input = Page.parse(request.query);
      const rows = (
        await deps.boards.list(actor.workspaceId, () => new Date(), actor.role !== "viewer")
      )
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter(
          (row) =>
            (!input.cursor || row.id > input.cursor) &&
            row.title.toLocaleLowerCase().includes(input.search.toLocaleLowerCase()),
        );
      const boards = rows.slice(0, input.limit);
      return { boards, nextCursor: rows.length > input.limit ? boards.at(-1)!.id : null };
    });
    routes.post(
      "/v1/idea-boards",
      { ...routeOptions, bodyLimit: 8 * 1024 },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const { idempotencyKey, setupContext, ...parsed } = CreateMutation.parse(request.body);
        if (!verifySetupContext(actor, setupContext, reply)) return;
        const board = await createDraft(actor, parsed, idempotencyKey, request.id);
        return reply.code(201).send({ board });
      },
    );
    routes.post(
      "/v1/idea-boards/reviewed-brief-drafts",
      { ...routeOptions, bodyLimit: reviewedSetupBodyLimit },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const { idempotencyKey, setupContext, title, description, language, notes } =
          CreateReviewedBriefIdeaBoardSchema.parse(request.body);
        if (!verifySetupContext(actor, setupContext, reply)) return;
        const board = await createDraft(
          actor,
          IdeaBoardCreateSchema.parse({
            title,
            description,
            identityMode: "anonymous",
            moderationEnabled: true,
            ideasVisible: false,
          }),
          idempotencyKey,
          request.id,
          {
            ...notes,
            language,
            source: "reviewed_brief",
            version: 1,
          },
        );
        return reply.code(201).send({ board });
      },
    );
    routes.post(
      "/v1/idea-boards/source-brief-drafts",
      { ...routeOptions, bodyLimit: 4 * 1024 },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const { setupContext, ...approval } = CreateSourceIdeaBoardBriefDraftSchema.parse(
          request.body,
        );
        const session = await deps.auth.sessionFromRequest(request);
        if (!verifySetupContext(actor, setupContext, reply)) return;
        if (!session || session.workspaceId !== actor.workspaceId)
          return setupContextChanged(reply);
        const { workspaceId, userId: actorId } = actor;
        try {
          const decision = await deps.sourceBriefResultDecision(workspaceId);
          const { board, status } = await deps.boards.createSourceBrief(
            {
              ...approval,
              workspaceId,
              actorId,
              sessionId: session.sessionId,
              requestId: request.id,
              policy: {
                communityMode: deps.config.COMMUNITY_MODE,
                authorize: (policy) =>
                  sourceDraftAllowance(deps.config, workspaceId, policy, decision),
              },
            },
            () => new Date(),
            assertRoundBriefStarterCurrent,
          );
          return reply.code(status === "created" ? 201 : 200).send({ board });
        } catch (error) {
          if (!(
            error instanceof IdeaBoardBriefProposalError ||
            error instanceof RoundBriefCatalogStaleError
          ))
            throw error;
          const code =
            error instanceof IdeaBoardBriefProposalError ? error.code : "SOURCE_CONFLICT";
          if (code === "SOURCE_PAUSED") return sendRoundBriefResultPaused(reply);
          if (code === "UNAVAILABLE" || code === "SOURCE_NOT_FOUND")
            throw new IdeaBoardError("NOT_FOUND", "Reviewed Idea Board creation is unavailable");
          if (code === "TEMPLATE_SETTINGS_UNAVAILABLE") {
            return reply.code(409).send({
              error: {
                code: "IDEA_BOARD_TEMPLATE_SETTINGS_UNAVAILABLE",
                message: "Review another private Idea Board template or use the default settings.",
                requestId: request.id,
              },
            });
          }
          const expired = code === "BRIEF_PROPOSAL_UNAVAILABLE";
          return reply.code(expired ? 410 : 409).send({
            error: {
              code: expired
                ? "IDEA_BOARD_BRIEF_PROPOSAL_UNAVAILABLE"
                : "IDEA_BOARD_BRIEF_SOURCE_CHANGED",
              message: expired
                ? "The reviewed Idea Board proposal is no longer available"
                : "The reviewed Idea Board proposal or its source changed. Review the setup again.",
              requestId: request.id,
            },
          });
        }
      },
    );
    routes.get("/v1/idea-boards/:id", routeOptions, async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      const id = Id.parse(request.params).id;
      const board = await (actor.role === "viewer"
        ? deps.boards.getViewer(actor.workspaceId, id, () => new Date())
        : deps.boards.getHost(actor.workspaceId, id));
      return { board };
    });
    routes.patch(
      "/v1/idea-boards/:id/setup",
      { ...routeOptions, bodyLimit: reviewedSetupBodyLimit },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const { id } = Id.parse(request.params);
        const { idempotencyKey, setupContext, expectedRevision, title, description, notes } =
          UpdateIdeaBoardSetupSchema.parse(request.body);
        if (!verifySetupContext(actor, setupContext, reply)) return;
        return deps.boards.updateSetup(
          actor.workspaceId,
          id,
          { title, description, notes },
          expectedRevision,
          idempotencyKey,
          { actorId: actor.userId, requestId: request.id },
          () => new Date(),
        );
      },
    );
    routes.post(
      "/v1/idea-boards/:id/commands",
      { ...routeOptions, bodyLimit: 4 * 1024 },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const id = Id.parse(request.params).id;
        const input = HostMutation.parse(request.body);
        const current = await deps.boards.getModerator(actor.workspaceId, id, () => new Date());
        // A completed collect retry reaches the receipt check even when new opens pause.
        if (
          (input.command.type === "collect" && current.status === "draft") ||
          (input.command.type === "reopen" &&
            current.status === "closed" &&
            (input.command.roundNumber ?? 1) === current.roundNumber)
        )
          await requireCreation(actor.workspaceId);
        let command = input.command;
        if (command.type === "group.create" || command.type === "group.rename")
          command = { ...command, name: plainText(command.name, 80) };
        const result = await deps.boards.hostCommand(
          actor.workspaceId,
          id,
          command,
          input.expectedRevision,
          input.idempotencyKey,
          () => new Date(),
        );
        await deps.repository.recordAudit({
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          action: `idea_board.${command.type}`,
          targetType: "idea_board",
          targetId: id,
          requestId: request.id,
          metadata: {
            ...("ideaId" in command ? { ideaId: command.ideaId } : {}),
            ...("groupId" in command ? { groupId: command.groupId } : {}),
          },
        });
        return result;
      },
    );
    routes.delete("/v1/idea-boards/:id", routeOptions, async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      if (actor.role !== "owner")
        return reply.code(403).send({
          error: {
            code: "UNAUTHORIZED",
            message: "Only the workspace owner can permanently delete a board",
            requestId: request.id,
          },
        });
      const id = Id.parse(request.params).id;
      await deps.boards.delete(actor.workspaceId, id);
      await deps.repository.recordAudit({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "idea_board.deleted",
        targetType: "idea_board",
        targetId: id,
        requestId: request.id,
        metadata: {},
      });
      return reply.code(204).send();
    });
    routes.get("/v1/idea-boards/:id/public", routeOptions, async (request) => ({
      board: await deps.boards.getPublicInfo(Id.parse(request.params).id, () => new Date()),
    }));
    routes.post(
      "/v1/idea-boards/:id/join",
      { ...routeOptions, bodyLimit: 1024 },
      async (request) => {
        const tokenHash = await guestHash(request);
        if (!(await deps.consumeAdmission(`idea-board-admit:${request.ip}`, 1_000, 60_000)))
          throw new IdeaBoardError("RATE_LIMITED", "Too many admissions. Wait a minute and retry");
        const input = IdeaBoardJoinSchema.parse(request.body ?? {});
        const alias = input.alias == null ? null : plainText(input.alias, 40);
        return guestResponse(() =>
          deps.boards.join(Id.parse(request.params).id, tokenHash, alias, () => new Date()),
        );
      },
    );
    routes.get("/v1/idea-boards/:id/guest", routeOptions, async (request) => {
      const tokenHash = await guestHash(request);
      return guestResponse(() =>
        deps.boards.getGuest(Id.parse(request.params).id, tokenHash, () => new Date()),
      );
    });
    routes.post(
      "/v1/idea-boards/:id/ideas",
      { ...routeOptions, bodyLimit: 64 * 1024 },
      async (request) => {
        const tokenHash = await guestHash(request);
        const input = IdeaBoardSubmitSchema.parse(request.body);
        return guestResponse(() =>
          deps.boards.submitIdea(
            Id.parse(request.params).id,
            tokenHash,
            plainText(input.body, 1_000),
            input.idempotencyKey,
            () => new Date(),
            {
              attachments: input.attachments,
              links: input.links,
              sketch: input.sketch,
              canvas: input.canvas,
            },
            input.roundNumber,
          ),
        );
      },
    );
    routes.put(
      "/v1/idea-boards/:id/votes",
      { ...routeOptions, bodyLimit: 2 * 1024 },
      async (request) => {
        const tokenHash = await guestHash(request);
        const input = IdeaBoardVoteSchema.parse(request.body);
        return guestResponse(() =>
          deps.boards.vote(
            Id.parse(request.params).id,
            tokenHash,
            input.ideaIds,
            input.expectedRevision,
            input.idempotencyKey,
            () => new Date(),
            input.roundNumber,
          ),
        );
      },
    );
    routes.post(
      "/v1/idea-boards/:id/media",
      { ...routeOptions, bodyLimit: 2 * 1024 },
      async (request, reply) => {
        const tokenHash = await guestHash(request);
        const id = Id.parse(request.params).id;
        const workspaceId = await deps.boards.getUploadContext(id, tokenHash, () => new Date());
        if (!(await uploadsAvailable())) return unavailable(request, reply);
        const parsed = MediaUploadRequestSchema.parse(request.body);
        const upload = await deps.storage.createUpload({
          workspaceId,
          ...parsed,
          altText: plainText(parsed.altText, 300),
        });
        await deps.boards.reserveMedia(id, tokenHash, upload.media, () => new Date());
        await deps.repository.recordAudit({
          workspaceId,
          actorId: null,
          action: "idea_board.media_upload_requested",
          targetType: "idea_board",
          targetId: id,
          requestId: request.id,
          metadata: {
            mediaId: upload.media.id,
            mimeType: upload.media.mimeType,
            sizeBytes: upload.media.sizeBytes,
          },
        });
        return reply.code(201).send({
          mediaId: upload.media.id,
          uploadUrl: upload.uploadUrl,
          expiresInSeconds: upload.expiresInSeconds,
          scanStatus: upload.media.scanStatus,
        });
      },
    );
    routes.post(
      "/v1/idea-boards/:id/media/:mediaId/complete",
      { ...routeOptions, bodyLimit: 1024 },
      async (request, reply) => {
        const tokenHash = await guestHash(request);
        const { id, mediaId } = MediaParams.parse(request.params);
        const asset = await deps.boards.getGuestUpload(id, tokenHash, mediaId, () => new Date());
        if (asset.scanStatus === "clean" || asset.scanStatus === "rejected")
          return { media: { id: asset.id, scanStatus: asset.scanStatus, altText: asset.altText } };
        if (!(await uploadsAvailable())) return unavailable(request, reply);
        try {
          return await completeMediaFinalization(
            {
              workspaceId: asset.workspaceId,
              asset,
              actorId: null,
              requestId: request.id,
              log: request.log,
              repository: deps.repository,
              storage: deps.storage,
              metrics: deps.metrics,
            },
            async (updated) => {
              // Scanning can outlive collection or removal. Recheck the board before
              // acknowledging an upload; content delivery has its own fresh authorization.
              await deps.boards.getGuestUpload(id, tokenHash, mediaId, () => new Date());
              return {
                media: { id: updated.id, scanStatus: updated.scanStatus, altText: updated.altText },
              };
            },
          );
        } catch (error) {
          if (!(error instanceof MediaFinalizationConflictError)) throw error;
          return reply
            .code(409)
            .send({ error: { code: "CONFLICT", message: error.message, requestId: request.id } });
        }
      },
    );
    routes.get(
      "/v1/idea-boards/:id/media/:mediaId/content",
      routeOptions,
      async (request, reply) => {
        const { id, mediaId } = MediaParams.parse(request.params);
        const tokenHash =
          request.headers.authorization === undefined ? null : await guestHash(request);
        const authorize = async () => {
          if (tokenHash !== null)
            return deps.boards.authorizeGuestMedia(id, tokenHash, mediaId, () => new Date());
          // Membership, role and active workspace can change while object storage
          // is reading. Resolve the current creator on every authorization pass.
          const actor = await creator(request, reply);
          return actor
            ? deps.boards.authorizeHostMedia(
                actor.workspaceId,
                id,
                mediaId,
                actor.role !== "viewer",
                () => new Date(),
              )
            : null;
        };
        const workspaceId = await authorize();
        if (!workspaceId) return;
        const asset = await deps.repository.getMediaAsset(workspaceId, mediaId);
        if (!asset || asset.scanStatus !== "clean")
          throw new IdeaBoardError("NOT_FOUND", "Image not found");
        let content: Buffer;
        try {
          content = await deps.storage.readImage(asset);
        } catch (error) {
          request.log.warn(
            { errorType: error instanceof Error ? error.name : "unknown", mediaId },
            "board image read unavailable",
          );
          return reply.code(503).send({
            error: {
              code: "DEPENDENCY_UNAVAILABLE",
              message: "This image is temporarily unavailable",
              requestId: request.id,
            },
          });
        }
        const current = await deps.repository.getMediaAsset(workspaceId, mediaId);
        if (current?.scanStatus !== "clean" || current.objectKey !== asset.objectKey)
          throw new IdeaBoardError("NOT_FOUND", "Image not found");
        // Keep the fresh board authorization last: even the metadata read above
        // may wait past expiry or a moderation change after storage returns.
        const currentWorkspaceId = await authorize();
        if (!currentWorkspaceId) return;
        if (currentWorkspaceId !== workspaceId)
          throw new IdeaBoardError("NOT_FOUND", "Image not found");
        return reply
          .header("cache-control", "private, no-store")
          .header("referrer-policy", "no-referrer")
          .header("x-content-type-options", "nosniff")
          .type(asset.mimeType)
          .send(content);
      },
    );
  });
}
