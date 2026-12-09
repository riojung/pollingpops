import {
  featureResolver,
  resolveWorkspaceFeatures,
  workspaceFeatureEnabled,
} from "./feature-policy.js";
import { randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  SessionHistorySearchSchema,
  StarterIdSchema,
  SupportedLocaleSchema,
  SurveyResultsAnalyticsSchema,
  SurveyResultsPageSchema,
  SurveyResultsSourcesSchema,
  type Plan,
} from "@openround/contracts";
import {
  CreateReviewedBriefSurveySchema,
  CreateSourceSurveyBriefDraftSchema,
  createReviewedBriefSurveyDraft,
  SurveyDraftSchema,
  SurveyMutationSchema,
  SurveyRoomCreateSchema,
  SurveyAttemptMutationSchema,
  SURVEY_READER_HEADER,
} from "@openround/contracts/surveys";
import {
  PublishedQuizLimitError,
  SessionCodeConflictError,
  SurveyBriefProposalError,
  SurveyError,
  createPlatformRepository,
  type Repository,
  type SurveyRepository,
  type SurveyWritePolicy,
} from "@openround/db";
import type { AppConfig } from "./config.js";
import type { AuthService } from "./auth.js";
import type { AuthoringAiGenerationDecision } from "./authoring-ai-policy.js";
import { requireExpectedWorkspace } from "./customer-account.js";
import {
  entitlementsFor,
  workspaceEntitlements,
  passwordProtectionAllowed,
} from "./entitlements.js";
import { hashToken } from "./security.js";
import { hashRoomPassword, verifyRoomPassword } from "./room-password.js";
import { roomCreationPolicy } from "./room-entitlements.js";
import {
  instantiateSurveyStarter,
  starterGuideForLocale,
  surveyStarterSummariesForLocale,
} from "./starters.js";
import { STARTER_CONTENT_VERSION, surveyCreationCopy } from "./starter-localization.js";
import { StarterLocaleRequestSchema } from "./starter-locale-request.js";
import { HistoryDateRangeQuery, HistoryPaginationQuery, historyCursor } from "./history-query.js";
import { sendRoundBriefResultPaused } from "./round-brief-access.js";
import {
  assertRoundBriefStarterCurrent,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";

const Id = z.object({ id: z.string().uuid() }).strict();
const Key = z
  .object({ idempotencyKey: z.string().uuid(), expectedRevision: z.number().int().nonnegative() })
  .strict();
const Create = z
  .object({
    idempotencyKey: z.string().uuid(),
    title: z.string().trim().min(1).max(160).optional(),
    locale: SupportedLocaleSchema.default("en-CA"),
    templateId: StarterIdSchema.optional(),
    sourceId: z.string().uuid().optional(),
  })
  .strict()
  .refine((value) => !(value.templateId && value.sourceId), "Choose one source");
const Page = z
  .object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(50),
  })
  .strict();
const SurveyResultsFiltersSchema = z.object({
  ...HistoryDateRangeQuery,
  surveyId: z.string().uuid().optional(),
  search: SessionHistorySearchSchema.refine(
    (value) => !value.includes("\u0000"),
    "Search cannot contain a null character",
  ).optional(),
});
const SurveyResultsQuerySchema = SurveyResultsFiltersSchema.extend(HistoryPaginationQuery);

function surveyResultsFilters({
  from,
  to,
  surveyId,
  search,
}: z.infer<typeof SurveyResultsFiltersSchema>) {
  return {
    now: new Date(),
    from: from ? new Date(from) : undefined,
    to: to ? new Date(to) : undefined,
    surveyId,
    search,
  };
}

const Password = z.string().max(128).optional();
const Join = z.object({ code: z.string().regex(/^\d{7}$/), password: Password }).strict();
const DirectJoin = z.object({ password: Password }).strict();
function publicRoom(room: {
  id: string;
  surveyId: string;
  code: string;
  content: { title: string };
  closesAt: string;
  expiresAt: string;
  closed: boolean;
  joinPasswordHash?: string | null;
}) {
  return {
    id: room.id,
    surveyId: room.surveyId,
    code: room.code,
    title: room.content.title,
    closesAt: room.closesAt,
    expiresAt: room.expiresAt,
    closed: room.closed,
    passwordRequired: Boolean(room.joinPasswordHash),
    identityPolicy: "organizer_blind",
    delivery: "self_paced",
  };
}

export async function registerSurveyRoutes(
  app: FastifyInstance,
  deps: {
    auth: AuthService;
    config: AppConfig;
    repository: Repository;
    surveys: SurveyRepository;
    sourceBriefGenerationDecision: (workspaceId: string) => Promise<AuthoringAiGenerationDecision>;
    consumeAdmission: (key: string, maximum: number, windowMs: number) => Promise<boolean>;
  },
) {
  await app.register(async (scoped) => {
    scoped.setErrorHandler((error, request, reply) => {
      if (error instanceof SurveyError || error instanceof PublishedQuizLimitError) {
        const code = error instanceof SurveyError ? error.code : "ENTITLEMENT_LIMIT";
        return reply
          .code(
            code === "NOT_FOUND"
              ? 404
              : code === "UNAUTHORIZED" ||
                  code === "PASSWORD_REQUIRED" ||
                  code === "INVALID_PASSWORD"
                ? 401
                : code === "ENTITLEMENT_LIMIT"
                  ? 402
                  : code === "ADMISSION_RESTRICTED" || code === "FORBIDDEN"
                    ? 403
                    : code === "RATE_LIMITED"
                      ? 429
                      : code === "VALIDATION_ERROR"
                        ? 422
                        : 409,
          )
          .send({
            error: {
              code,
              message:
                error instanceof PublishedQuizLimitError
                  ? `Your plan allows ${error.limit} published Rounds and Surveys combined. Archive an item or upgrade before publishing.`
                  : error.message,
              requestId: request.id,
            },
          });
      }
      throw error;
    });
    scoped.addHook("onRequest", async (_request, reply) => {
      reply.header("cache-control", "private, no-store");
    });
    const creator = async (
      request: Parameters<AuthService["requireCreator"]>[0],
      reply: Parameters<AuthService["requireCreator"]>[1],
      edit = false,
      create = false,
    ) => {
      const actor = await deps.auth.requireCreator(request, reply);
      if (!actor) return null;
      if (edit && actor.role === "viewer") {
        reply.code(403).send({
          error: {
            code: "UNAUTHORIZED",
            message: "Your role allows viewing surveys, not editing or sharing them",
          },
        });
        return null;
      }
      if (
        create &&
        !(await workspaceFeatureEnabled(deps.repository, deps.config, actor.workspaceId, "surveys"))
      ) {
        reply.code(404).send({
          error: {
            code: "NOT_FOUND",
            message: "Survey creation is not enabled for this workspace yet",
          },
        });
        return null;
      }
      return actor;
    };
    const readerVersion = (request: Parameters<AuthService["requireCreator"]>[0]): 2 | 3 | 4 =>
      request.headers[SURVEY_READER_HEADER] === "4"
        ? 4
        : request.headers[SURVEY_READER_HEADER] === "3"
          ? 3
          : 2;
    const requireBranchingReader = (
      version: number,
      request: Parameters<AuthService["requireCreator"]>[0],
    ) => {
      if (version === 4 && readerVersion(request) < 4)
        throw new SurveyError(
          "SURVEY_CLIENT_UPDATE_REQUIRED",
          "Update this Survey page before continuing",
        );
    };
    // Pass the current grant into the repository; exact accepted receipts replay before
    // its writer check, including after page authoring is paused.
    const writerPolicy = async (workspaceId: string): Promise<SurveyWritePolicy> => ({
      maximumSchemaVersion: (await workspaceFeatureEnabled(
        deps.repository,
        deps.config,
        workspaceId,
        "surveyPages",
      ))
        ? 3
        : 2,
    });
    const reviewedBriefPagePolicy = (
      workspaceId: string,
      features: Awaited<ReturnType<typeof resolveWorkspaceFeatures>>,
    ) =>
      features.enabled("surveyPages")
        ? {
            communityMode: deps.config.COMMUNITY_MODE,
            allowsPlan: (plan: Plan) =>
              featureResolver(features.rules, deps.config, plan, workspaceId).enabled(
                "surveyPages",
              ),
          }
        : undefined;
    const guestHash = async (request: Parameters<AuthService["requireCreator"]>[0]) => {
      if (!(await deps.consumeAdmission(`survey-ip:${request.ip}`, 600, 60000)))
        throw new SurveyError("RATE_LIMITED", "Too many requests. Wait a minute and retry");
      const authorization = request.headers.authorization;
      if (!authorization || !/^Bearer [a-f0-9]{64}$/.test(authorization))
        throw new SurveyError("UNAUTHORIZED", "Join this survey to receive room-scoped access");
      const tokenHash = hashToken(authorization.slice(7));
      if (!(await deps.consumeAdmission(`survey-guest:${tokenHash}`, 120, 60000)))
        throw new SurveyError("RATE_LIMITED", "Too many requests. Wait a minute and retry");
      return tokenHash;
    };
    scoped.get("/v1/surveys", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      const input = Page.parse(request.query);
      const records = await deps.surveys.list(actor.workspaceId);
      for (const record of records) requireBranchingReader(record.schemaVersion, request);
      const all = records
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter((row) => !input.cursor || row.id > input.cursor);
      const page = all.slice(0, input.limit);
      return { surveys: page, nextCursor: all.length > input.limit ? page.at(-1)!.id : null };
    });
    scoped.post("/v1/surveys", async (request, reply) => {
      const actor = await creator(request, reply, true, true);
      if (!actor) return;
      const input = Create.parse(request.body);
      const copy = surveyCreationCopy(input.locale);
      let draft = SurveyDraftSchema.parse({
        schemaVersion: 2,
        title: input.title ?? copy.title,
        items: [],
      });
      if (input.templateId) {
        const template = instantiateSurveyStarter(input.templateId, input.locale);
        if (!template)
          throw new SurveyError(
            "VALIDATION_ERROR",
            "Choose a poll or feedback template for a Survey",
          );
        draft = template;
      }
      if (input.sourceId) {
        const source = await deps.surveys.get(actor.workspaceId, input.sourceId);
        if (!source) throw new SurveyError("NOT_FOUND", "Survey not found");
        if (source.draft.schemaVersion === 4)
          throw new SurveyError(
            "SURVEY_BRANCHING_NOT_ENABLED",
            "Copying conditional Surveys is not enabled yet",
          );
        draft = structuredClone(source.draft);
        if (draft.schemaVersion !== 3) draft.schemaVersion = 2;
        draft.title = `${draft.title.slice(0, 150)} ${copy.copy}`;
      }
      const questionIds = new Map(
        draft.items.map((item, index) => [
          item.question.id,
          stableId(`${input.idempotencyKey}:question:${index}`),
        ]),
      );
      // Stable IDs make a lost creation response retryable without exposing credentials.
      for (const [index, item] of draft.items.entries()) {
        item.question.id = stableId(`${input.idempotencyKey}:question:${index}`);
        if ("choices" in item.question)
          item.question.choices.forEach((choice, offset) => {
            choice.id = stableId(`${input.idempotencyKey}:choice:${index}:${offset}`);
          });
      }
      if (draft.schemaVersion === 3)
        draft.pages = draft.pages.map((page, index) => ({
          ...page,
          id: stableId(`${input.idempotencyKey}:page:${index}`),
          questionIds: page.questionIds.map((id) => questionIds.get(id)!),
        }));
      const survey = await deps.surveys.create(
        actor.workspaceId,
        input.idempotencyKey,
        draft,
        input.idempotencyKey,
        await writerPolicy(actor.workspaceId),
      );
      await deps.repository.recordAudit({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "survey.created",
        targetType: "survey",
        targetId: survey.id,
        requestId: request.id,
        metadata: {
          contentLocale: input.locale,
          contentVersion: STARTER_CONTENT_VERSION,
          ...(input.templateId ? { starterId: input.templateId, starterVersion: 1 } : {}),
        },
      });
      return reply.code(201).send({ survey });
    });
    scoped.post(
      "/v1/surveys/reviewed-brief-drafts",
      { bodyLimit: 64 * 1024 },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const input = CreateReviewedBriefSurveySchema.parse(request.body);
        if (
          input.creationContext.actorId !== actor.userId.toLowerCase() ||
          input.creationContext.workspaceId !== actor.workspaceId.toLowerCase()
        )
          throw new SurveyError(
            "SURVEY_BRIEF_IDENTITY_CHANGED",
            "This creation request belongs to a different account or workspace",
          );
        const features = await resolveWorkspaceFeatures(
          deps.repository,
          deps.config,
          actor.workspaceId,
        );
        if (!features.enabled("surveys"))
          throw new SurveyError("NOT_FOUND", "Survey creation is unavailable");
        const { creationRequestId, creationContext, ...reviewedIntent } = input;
        // Scope the durable creation ID and receipt to this workspace and creation mode.
        const id = stableId(`${actor.workspaceId}:reviewed-brief-survey:${creationRequestId}`);
        const { status, survey } = await deps.surveys.createReviewedBrief(
          {
            workspaceId: actor.workspaceId,
            actorId: creationContext.actorId,
            id,
            creationRequestId,
            requestId: request.id,
            featurePolicyRevision: features.policyRevision,
            pagePolicy: reviewedBriefPagePolicy(actor.workspaceId, features),
            reviewedIntentDigest: hashToken(JSON.stringify(reviewedIntent)),
            language: input.language,
            draft: createReviewedBriefSurveyDraft(input, randomUUID),
          },
          features.enabled("builderV2"),
        );
        return reply.code(status === "created" ? 201 : 200).send({ survey });
      },
    );
    scoped.post(
      "/v1/surveys/source-brief-drafts",
      { bodyLimit: 4 * 1024 },
      async (request, reply) => {
        const actor = await creator(request, reply, true);
        if (!actor) return;
        const { userId: actorId, workspaceId } = actor;
        const {
          creationContext,
          creationRequestId,
          jobId,
          proposalRevision,
          selection,
          pageBreaks,
        } = CreateSourceSurveyBriefDraftSchema.parse(request.body);
        const session = await deps.auth.sessionFromRequest(request);
        if (
          creationContext.actorId !== actorId.toLowerCase() ||
          creationContext.workspaceId !== workspaceId.toLowerCase() ||
          session?.workspaceId !== workspaceId
        )
          throw new SurveyError(
            "SURVEY_BRIEF_IDENTITY_CHANGED",
            "This creation request belongs to a different account or workspace",
          );

        const features = await resolveWorkspaceFeatures(deps.repository, deps.config, workspaceId);
        const unavailable = () => new SurveyError("NOT_FOUND", "Survey creation is unavailable");
        if (!features.enabled("surveys")) throw unavailable();
        const decision = features.enabled("builderV2")
          ? await deps.sourceBriefGenerationDecision(workspaceId)
          : "denied";
        try {
          const { status, survey } = await deps.surveys.createSourceBrief(
            {
              id: stableId(`${workspaceId}:source-brief-survey:${creationRequestId}`),
              workspaceId,
              actorId,
              sessionId: session.sessionId,
              creationRequestId,
              jobId,
              proposalRevision,
              selection,
              pageBreaks,
              featurePolicyRevision: features.policyRevision,
              pagePolicy: reviewedBriefPagePolicy(workspaceId, features),
              requestId: request.id,
              now: new Date(),
            },
            decision === "allowed",
            assertRoundBriefStarterCurrent,
          );
          return reply.code(status === "created" ? 201 : 200).send({ survey });
        } catch (error) {
          if (!(
            error instanceof SurveyBriefProposalError ||
            error instanceof RoundBriefCatalogStaleError
          ))
            throw error;
          const code = error instanceof SurveyBriefProposalError ? error.code : "SOURCE_CONFLICT";
          if (code === "SOURCE_PAUSED" || (code === "UNAVAILABLE" && decision === "paused"))
            return sendRoundBriefResultPaused(reply);
          if (code === "SOURCE_NOT_FOUND" || code === "UNAVAILABLE") throw unavailable();
          return reply.code(code === "BRIEF_PROPOSAL_UNAVAILABLE" ? 410 : 409).send({
            error: {
              code:
                code === "BRIEF_PROPOSAL_UNAVAILABLE"
                  ? "SURVEY_BRIEF_PROPOSAL_UNAVAILABLE"
                  : "CONFLICT",
              message:
                code === "BRIEF_PROPOSAL_UNAVAILABLE"
                  ? "The reviewed Survey proposal is no longer available"
                  : "The reviewed Survey proposal or its source changed. Review the proposal again.",
              requestId: request.id,
            },
          });
        }
      },
    );
    scoped.get("/v1/surveys/templates", async (request, reply) => {
      if (!(await creator(request, reply))) return;
      const { locale } = StarterLocaleRequestSchema.parse(request.query);
      return {
        contentLocale: locale,
        contentVersion: STARTER_CONTENT_VERSION,
        templates: surveyStarterSummariesForLocale(locale),
      };
    });
    scoped.get("/v1/surveys/templates/:id", async (request, reply) => {
      if (!(await creator(request, reply))) return;
      const { id } = z.object({ id: StarterIdSchema }).strict().parse(request.params);
      const { locale } = StarterLocaleRequestSchema.parse(request.query);
      const draft = instantiateSurveyStarter(id, locale);
      if (!draft)
        throw new SurveyError(
          "VALIDATION_ERROR",
          "Choose a poll or feedback template for a Survey",
        );
      return {
        draft,
        guide: starterGuideForLocale(id, locale, true),
        contentLocale: locale,
        contentVersion: STARTER_CONTENT_VERSION,
      };
    });
    scoped.get("/v1/surveys/:id", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      const survey = await deps.surveys.get(actor.workspaceId, Id.parse(request.params).id);
      if (!survey) throw new SurveyError("NOT_FOUND", "Survey not found");
      requireBranchingReader(survey.schemaVersion, request);
      return { survey };
    });
    scoped.put("/v1/surveys/:id", async (request, reply) => {
      const actor = await creator(request, reply, true);
      if (!actor) return;
      const input = SurveyMutationSchema.parse(request.body);
      return {
        survey: await deps.surveys.save(
          actor.workspaceId,
          Id.parse(request.params).id,
          input.draft,
          input.expectedRevision,
          input.idempotencyKey,
          await writerPolicy(actor.workspaceId),
        ),
      };
    });
    scoped.post("/v1/surveys/:id/publish", async (request, reply) => {
      const actor = await creator(request, reply, true, true);
      if (!actor) return;
      const input = Key.parse(request.body);
      const limits = await workspaceEntitlements(
        deps.repository,
        deps.config,
        actor.workspaceId,
        actor.plan,
      );
      return {
        survey: await deps.surveys.publish(
          actor.workspaceId,
          Id.parse(request.params).id,
          input.expectedRevision,
          input.idempotencyKey,
          limits.maxPublishedQuizzes,
          await writerPolicy(actor.workspaceId),
        ),
      };
    });
    scoped.post("/v1/surveys/:id/archive", async (request, reply) => {
      const actor = await creator(request, reply, true);
      if (!actor) return;
      const input = Key.parse(request.body);
      return {
        survey: await deps.surveys.archive(
          actor.workspaceId,
          Id.parse(request.params).id,
          input.expectedRevision,
          input.idempotencyKey,
        ),
      };
    });
    scoped.patch("/v1/surveys/:id/organization", async (request, reply) => {
      const actor = await creator(request, reply, true);
      if (!actor) return;
      const input = Key.extend({ folderId: z.string().uuid().nullable() }).parse(request.body);
      const id = Id.parse(request.params).id;
      const survey = await deps.surveys.organize(
        actor.workspaceId,
        id,
        input.folderId,
        input.expectedRevision,
        input.idempotencyKey,
      );
      await deps.repository.recordAudit({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "survey.organize",
        targetType: "survey",
        targetId: id,
        requestId: request.id,
      });
      return { survey };
    });
    scoped.post("/v1/surveys/:id/rooms", async (request, reply) => {
      const actor = await creator(request, reply, true, true);
      if (!actor) return;
      const input = SurveyRoomCreateSchema.parse(request.body);
      const id = Id.parse(request.params).id;
      const previous = await deps.surveys.getRoomCreation(
        actor.workspaceId,
        id,
        input.idempotencyKey,
      );
      // Accepted creation receipts retain their password requirement after a plan change. The
      // repository still checks the exact request fingerprint before replaying any receipt.
      const limits = previous
        ? entitlementsFor("free", deps.config)
        : (await roomCreationPolicy(deps.repository, deps.config, actor.workspaceId)).entitlements;
      if (!previous && input.joinPassword !== undefined && !passwordProtectionAllowed(limits)) {
        throw new SurveyError(
          "ENTITLEMENT_LIMIT",
          "Password protection is not enabled for this workspace",
        );
      }
      const joinPasswordHash =
        input.joinPassword === undefined
          ? undefined
          : await hashRoomPassword(
              input.joinPassword,
              `${actor.workspaceId}:feedback_room:${id}:${input.idempotencyKey}`,
            );
      const features = await deps.repository.getOperationalFeatures();
      if (!previous && !features.sessionCreation)
        throw new SurveyError("ROOM_CLOSED", "New room creation is temporarily paused");
      if (!previous && deps.config.BUSINESS_PLATFORM_ENABLED && !deps.config.COMMUNITY_MODE) {
        const platform = createPlatformRepository(deps.repository);
        const organization = await platform.getOrganizationForWorkspace(actor.workspaceId);
        const workspace = organization
          ? (await platform.listOrganizationWorkspacesForOperator(organization.id)).find(
              (entry) => entry.id === actor.workspaceId,
            )
          : null;
        if (!organization || organization.status !== "active" || workspace?.status !== "active") {
          throw new SurveyError("ROOM_CLOSED", "New launches are paused for this workspace");
        }
      }
      const now = Date.now();
      const closesAt = new Date(now + input.windowDays * 86400000);
      // Retain final results after collection closes, including the maximum Free window.
      // Both deadlines are frozen with the run; manual early closure does not extend them.
      const expiresAt = new Date(closesAt.getTime() + limits.reportRetentionDays * 86400000);
      const policy = await writerPolicy(actor.workspaceId);
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          const room = await deps.surveys.createRoom(
            actor.workspaceId,
            id,
            input.expectedRevision,
            input.idempotencyKey,
            {
              code: String(randomInt(1000000, 10000000)),
              closesAt: closesAt.toISOString(),
              expiresAt: expiresAt.toISOString(),
              participantLimit: limits.maxParticipants,
              windowDays: input.windowDays,
              joinPasswordHash,
              replayOnly: Boolean(previous),
              ...policy,
            },
          );
          return reply.code(201).send({ room: publicRoom(room) });
        } catch (error) {
          if (!(error instanceof SessionCodeConflictError)) throw error;
        }
      }
      throw new SurveyError("VALIDATION_ERROR", "Could not reserve a room code. Retry shortly");
    });
    scoped.get("/v1/survey-rooms", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      const input = Page.parse(request.query);
      const rooms = (await deps.surveys.listRooms(actor.workspaceId))
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter((row) => !input.cursor || row.id > input.cursor);
      const page = rooms.slice(0, input.limit);
      return {
        rooms: page.map(publicRoom),
        nextCursor: rooms.length > input.limit ? page.at(-1)!.id : null,
      };
    });
    scoped.get("/v1/survey-rooms/results", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      requireExpectedWorkspace(request.query, actor.workspaceId);
      const query = SurveyResultsQuerySchema.parse(request.query);
      const filters = surveyResultsFilters(query);
      const { items, next } = await deps.surveys.resultsHistory.list(actor.workspaceId, {
        ...filters,
        limit: query.limit,
        cursor: query.cursor
          ? { id: query.cursor.id, closesAt: query.cursor.createdAt }
          : undefined,
      });
      return SurveyResultsPageSchema.parse({
        items,
        sampledAt: filters.now.toISOString(),
        nextCursor: next
          ? historyCursor({
              id: next.id,
              createdAt: new Date(next.closesAt),
              cursorCreatedAt: next.closesAt,
            })
          : null,
      });
    });
    scoped.get("/v1/survey-rooms/results/analytics", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      requireExpectedWorkspace(request.query, actor.workspaceId);
      const query = SurveyResultsFiltersSchema.parse(request.query);
      return SurveyResultsAnalyticsSchema.parse(
        await deps.surveys.resultsHistory.analytics(actor.workspaceId, surveyResultsFilters(query)),
      );
    });
    scoped.get("/v1/survey-rooms/results/sources", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      requireExpectedWorkspace(request.query, actor.workspaceId);
      return SurveyResultsSourcesSchema.parse(
        await deps.surveys.resultsHistory.sources(actor.workspaceId, new Date()),
      );
    });
    const admit = async (
      request: Parameters<AuthService["requireCreator"]>[0],
      roomId: string,
      password?: string,
    ) => {
      const tokenHash = await guestHash(request);
      if (!(await deps.consumeAdmission(`survey-admission:${request.ip}`, 30, 60000)))
        throw new SurveyError("RATE_LIMITED", "Too many admissions. Wait a minute and retry");
      const room = await deps.surveys.getRoom(roomId);
      if (!room) throw new SurveyError("NOT_FOUND", "Survey room not found or expired");
      // A bearer credential that has already been admitted keeps its access on reconnect.
      try {
        const existing = await deps.surveys.attempt(
          roomId,
          tokenHash,
          new Date(),
          readerVersion(request),
        );
        return { attempt: existing };
      } catch (error) {
        if (!(error instanceof SurveyError) || error.code !== "UNAUTHORIZED") throw error;
      }
      if (room.joinPasswordHash && !password)
        throw new SurveyError("PASSWORD_REQUIRED", "Enter the room password to join");
      if (!(await verifyRoomPassword(password, room.joinPasswordHash)))
        throw new SurveyError("INVALID_PASSWORD", "The room password is incorrect");
      return {
        attempt: await deps.surveys.admit(
          roomId,
          tokenHash,
          () => new Date(),
          readerVersion(request),
        ),
      };
    };
    scoped.post("/v1/survey-rooms/join", async (request) => {
      const { code, password } = Join.parse(request.body);
      const claim = await deps.repository.getLiveRoomCode(code, new Date());
      if (!claim || claim.artifactType !== "feedback_room")
        throw new SurveyError(
          "NOT_FOUND",
          "This survey code is unavailable. Check it with the facilitator",
        );
      return admit(request, claim.artifactId, password);
    });
    scoped.get("/v1/survey-rooms/:id/public", async (request) => {
      if (!(await deps.consumeAdmission(`survey-public:${request.ip}`, 60, 60000)))
        throw new SurveyError("RATE_LIMITED", "Too many requests. Wait a minute and retry");
      const room = await deps.surveys.getRoom(Id.parse(request.params).id);
      if (
        !room ||
        room.closed ||
        new Date(room.closesAt) <= new Date() ||
        new Date(room.expiresAt) <= new Date()
      )
        throw new SurveyError("NOT_FOUND", "Survey room not found or expired");
      requireBranchingReader(room.schemaVersion, request);
      return { room: publicRoom(room) };
    });
    scoped.post("/v1/survey-rooms/:id/join", async (request) => {
      const { password } = DirectJoin.parse(request.body ?? {});
      return admit(request, Id.parse(request.params).id, password);
    });
    scoped.get("/v1/survey-rooms/:id/attempt", async (request) => ({
      attempt: await deps.surveys.attempt(
        Id.parse(request.params).id,
        await guestHash(request),
        new Date(),
        readerVersion(request),
      ),
    }));
    for (const final of [false, true])
      scoped.post(`/v1/survey-rooms/:id/${final ? "submit" : "draft"}`, async (request) => {
        const input = SurveyAttemptMutationSchema.parse(request.body);
        return {
          attempt: await deps.surveys.respond(
            Id.parse(request.params).id,
            await guestHash(request),
            input.responses,
            input.expectedRevision,
            input.idempotencyKey,
            final,
            () => new Date(),
            readerVersion(request),
          ),
        };
      });
    scoped.get("/v1/survey-rooms/:id/results", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      return {
        results: await deps.surveys.results(
          actor.workspaceId,
          Id.parse(request.params).id,
          new Date(),
        ),
      };
    });
    scoped.get("/v1/survey-rooms/:id", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      const room = await deps.surveys.getRoom(Id.parse(request.params).id, actor.workspaceId);
      if (!room || new Date(room.expiresAt) <= new Date())
        throw new SurveyError("NOT_FOUND", "Survey room not found or expired");
      return { room: publicRoom(room) };
    });
    scoped.post("/v1/survey-rooms/:id/close", async (request, reply) => {
      const actor = await creator(request, reply, true);
      if (!actor) return;
      z.object({ idempotencyKey: z.string().uuid() }).strict().parse(request.body);
      await deps.surveys.close(actor.workspaceId, Id.parse(request.params).id);
      return reply.code(204).send();
    });
    scoped.delete("/v1/survey-rooms/:id", async (request, reply) => {
      const actor = await creator(request, reply);
      if (!actor) return;
      if (actor.role !== "owner")
        return reply.code(403).send({
          error: {
            code: "UNAUTHORIZED",
            message:
              "Only the workspace owner can permanently delete a survey run and its responses",
            requestId: request.id,
          },
        });
      await deps.surveys.deleteRoom(actor.workspaceId, Id.parse(request.params).id);
      return reply.code(204).send();
    });
  });
}
function stableId(value: string) {
  const hex = hashToken(value);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
