import { SURVEY_READER_HEADER } from "@openround/contracts/surveys";
import { registerPresentationInsightsRoutes } from "./presentation-insights-routes.js";
import { registerPresentationQnaTranscriptRoutes } from "./presentation-qna-transcript-routes.js";
import { roundBriefProviderHeader, type Plan } from "@openround/contracts";
import type { Socket } from "node:net";
import { resolveWorkspaceFeatures, workspaceFeatureEnabled } from "./feature-policy.js";
import Fastify from "fastify";
import { trace } from "@opentelemetry/api";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import formbody from "@fastify/formbody";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import rawBody from "fastify-raw-body";
import type Stripe from "stripe";
import {
  createCollaborationGroupRepository,
  createOrganizationGroupRepository,
  createAudienceScopeRepository,
  createScopedQnaRepository,
  createSurveyRepository,
  createIdeaBoardRepository,
  createCanvasBoardRepository,
  createBoardInvitationRepository,
  createSessionSummaryRepository,
  createLibraryMetadataRepository,
  createLibraryDiscoveryRepository,
  createLibrarySharingRepository,
  createPresentationRepository,
  createPresentationShareRepository,
  createPresentationAssignmentRepository,
  createPresentationPracticeAssignmentRepository,
  createPresentationReviewFeedbackRepository,
  createRecoveryPackRepository,
  createPresentationSessionRepository,
  createPlatformRepository,
  MemoryRepository,
  PostgresRepository,
  type Repository,
} from "@openround/db";
import { AuthService } from "./auth.js";
import { registerPlatformRoutes } from "./platform-routes.js";
import { registerRoomFundingRoutes } from "./room-funding-routes.js";
import { AudienceOutboxWorker } from "./audience-outbox-worker.js";
import { AudienceScopeService } from "./audience-scope-service.js";
import { registerAudienceScopeRoutes } from "./audience-scope-routes.js";
import { configureAuthoringAiProviders } from "./authoring-ai-providers.js";
import type { AuthoringAssistant } from "./authoring-assistant.js";
import { AuthoringService } from "./authoring-service.js";
import { AuthoringWorker } from "./authoring-worker.js";
import type { PresentationAssistanceProvider } from "./presentation-assistance-provider.js";
import { PresentationAssistanceService } from "./presentation-assistance-service.js";
import { PresentationAssistanceWorker } from "./presentation-assistance-worker.js";
import { registerPresentationAssistanceRoutes } from "./presentation-assistance-routes.js";
import type { PresentationTextAssistanceProvider } from "./presentation-text-assistance-provider.js";
import { PresentationTextAssistanceService } from "./presentation-text-assistance-service.js";
import { PresentationTextAssistanceWorker } from "./presentation-text-assistance-worker.js";
import type { PresentationQuestionSuggestionsProvider } from "./presentation-question-suggestions-provider.js";
import { PresentationQuestionSuggestionsService } from "./presentation-question-suggestions-service.js";
import { PresentationQuestionSuggestionsWorker } from "./presentation-question-suggestions-worker.js";
import { registerPresentationQuestionSuggestionsRoutes } from "./presentation-question-suggestions-routes.js";
import { registerPresentationTextAssistanceRoutes } from "./presentation-text-assistance-routes.js";
import { PresentationVisualImportService } from "./presentation-visual-import-service.js";
import { PresentationVisualImportWorker } from "./presentation-visual-import-worker.js";
import { registerPresentationVisualImportRoutes } from "./presentation-visual-import-routes.js";
import { MemorySessionCache, RedisSessionCache, type SessionCache } from "./cache.js";
import { isLocalProductAdminDevelopment, type AppConfig } from "./config.js";
import { ConsoleMailer, SmtpMailer, type Mailer } from "./mailer.js";
import { FollowupService } from "./followup-service.js";
import { ClamAvScanner, type MalwareScanner } from "./malware-scanner.js";
import { MetricsService } from "./metrics.js";
import { LtiService, ltiJwtAdapterFromConfig, type LtiJwtAdapter } from "./lti-service.js";
import { InteractionService } from "./interaction-service.js";
import { GenericOidcProvider, OidcService, type OidcProvider } from "./oidc-service.js";
import { originAllowed } from "./origin.js";
import { QnaService } from "./qna-service.js";
import { registerRoutes } from "./routes.js";
import { ReportWorker } from "./report-worker.js";
import { PresentationReportWorker } from "./presentation-report-worker.js";
import { presentationRecoveryPackLiveInsertionEnabled } from "./presentation-live-recovery-packs.js";
import { presentationLiveInsertionEnabled } from "./presentation-live-insertion.js";
import { RetentionService } from "./retention.js";
import { SessionService } from "./session-service.js";
import { StorageService } from "./storage.js";
import { ProductEventDispatcher } from "./product-events.js";
import { registerPresentationRoutes } from "./presentation-routes.js";
import { registerPrivatePresentationTemplateRoutes } from "./private-presentation-template-routes.js";
import { registerPresentationSharingRoutes } from "./presentation-sharing-routes.js";
import { registerPresentationAssignmentRoutes } from "./presentation-assignment-routes.js";
import { registerPresentationPracticeRoutes } from "./presentation-practice-routes.js";
import { registerPresentationReviewFeedbackRoutes } from "./presentation-review-feedback-routes.js";
import { registerPresentationStaticExportRoutes } from "./presentation-static-export-routes.js";
import { registerPresentationSessionRoutes } from "./presentation-session-routes.js";
import { PresentationSessionService } from "./presentation-session-service.js";
import { registerGroupRoutes } from "./group-routes.js";
import { registerHomeRoutes } from "./home-routes.js";
import { registerLibraryRoutes } from "./library-routes.js";
import { registerLibraryDiscoveryRoutes } from "./library-discovery-routes.js";
import { registerLibrarySharingRoutes } from "./library-sharing-routes.js";
import { registerLiveRoomRoutes } from "./live-room-routes.js";
import { registerSurveyRoutes } from "./survey-routes.js";
import { registerIdeaBoardRoutes } from "./idea-board-routes.js";
import { registerCanvasBoardRoutes } from "./canvas-board-routes.js";
import { registerBoardInvitationRoutes } from "./board-invitation-routes.js";
import { registerSessionSummaryRoutes } from "./session-summary-routes.js";
import { createSessionSummaryExportService } from "./session-summary-export.js";
import { registerFeedbackRoutes } from "./feedback-routes.js";
import { registerQuestionHealthRoutes } from "./question-health-routes.js";
import { registerRoundBriefDocumentRoutes } from "./round-brief-document-routes.js";
import { registerRoundBriefDraftRoutes } from "./round-brief-draft-routes.js";
import {
  roundBriefTurnGenerationDecision,
  roundBriefWorkspaceAccess,
} from "./round-brief-access.js";
import { registerRoundBriefGenerationRoutes } from "./round-brief-generation-routes.js";
import { configuredRoundBriefProvider } from "./round-brief-generation.js";
import { createRoundBriefWorker } from "./round-brief-worker.js";
import { registerRecoveryPackRoutes } from "./recovery-pack-routes.js";
import { registerRecoveryPackPortabilityRoutes } from "./recovery-pack-portability-routes.js";
import { registerRecoveryPackSourceRoutes } from "./recovery-pack-source-routes.js";
import { registerRecoveryPackPracticeRoutes } from "./recovery-pack-practice-routes.js";
import { registerRecoveryPackPresentationRoutes } from "./recovery-pack-presentation-routes.js";
import { registerRecoveryPackPresentationUpdateRoutes } from "./recovery-pack-presentation-update-routes.js";

export async function buildApp(
  config: AppConfig,
  overrides: {
    repository?: Repository;
    cache?: SessionCache;
    mailer?: Mailer;
    scanner?: MalwareScanner | null;
    stripe?: Stripe | null;
    readiness?: () => Promise<void>;
    authoringAssistant?: AuthoringAssistant | null;
    presentationAssistanceProvider?: PresentationAssistanceProvider | null;
    presentationTextAssistanceProvider?: PresentationTextAssistanceProvider | null;
    presentationQuestionSuggestionsProvider?: PresentationQuestionSuggestionsProvider | null;
    oidcProvider?: OidcProvider | null;
    ltiJwtAdapter?: LtiJwtAdapter | null;
    summaryExports?: ReturnType<typeof createSessionSummaryExportService>;
  } = {},
) {
  const app = Fastify({
    // Forwarded client addresses affect IP rate-limit keys. Trust only the exact address of the
    // deployment's dedicated Caddy-to-server link; an unset value keeps Fastify's safe default.
    trustProxy: config.TRUSTED_PROXY_IP ?? false,
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "request.headers.authorization",
          "request.headers.cookie",
          "*.participantToken",
          "*.hostToken",
          "*.controlToken",
          "*.companionToken",
          "*.token",
          "req.body.token",
          "request.body.token",
          "body.token",
          "pin",
          "pinHash",
          "challengeId",
          "*.pin",
          "*.pinHash",
          "*.debugPin",
          "*.challengeId",
          "*.attemptToken",
          "*.genericToken",
          "*.accessSeed",
          "*.nickname",
          "password",
          "joinPassword",
          "joinPasswordHash",
          "*.password",
          "*.joinPassword",
          "*.joinPasswordHash",
          "*.body",
          "*.email",
        ],
        censor: "[REDACTED]",
      },
      serializers: {
        // Authorization callbacks and magic links carry one-time credentials in the query.
        // Keep request logging useful without ever serializing the query string.
        req(request) {
          return {
            method: request.method,
            url: request.url?.split("?", 1)[0],
            remoteAddress: request.socket?.remoteAddress,
          };
        },
      },
      transport:
        config.NODE_ENV === "development"
          ? { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard" } }
          : undefined,
    },
    bodyLimit: 128 * 1024,
    requestIdHeader: "x-request-id",
  });

  // Node 22 does not reap accepted sockets that have never sent HTTP data during
  // server.close(). Cancelled fetches can leave these replacement connections open.
  const awaitingHttp = new Set<Socket>();
  let closing = false;
  app.server.on("connection", (socket) => {
    if (closing) {
      socket.destroy();
      return;
    }
    awaitingHttp.add(socket);
    const untrack = () => awaitingHttp.delete(socket);
    socket.once("data", untrack);
    socket.once("close", untrack);
  });
  app.addHook("preClose", async () => {
    closing = true;
    for (const socket of awaitingHttp) socket.destroy();
    awaitingHttp.clear();
  });
  app.addHook("onSend", async (_request, reply, payload) => {
    if (closing) reply.header("connection", "close");
    return payload;
  });

  const repository =
    overrides.repository ??
    (config.DATABASE_URL
      ? new PostgresRepository(config.DATABASE_URL)
      : config.ALLOW_IN_MEMORY || config.NODE_ENV === "test"
        ? new MemoryRepository({
            initialWorkspaceId: config.TEST_INITIAL_WORKSPACE_ID,
            initialPlan: config.TEST_INITIAL_PLAN,
          })
        : (() => {
            throw new Error("DATABASE_URL is required unless ALLOW_IN_MEMORY=true");
          })());
  const metrics = new MetricsService();
  if (config.BUSINESS_PLATFORM_ENABLED && !config.COMMUNITY_MODE) {
    const healthRepository = createPlatformRepository(repository);
    metrics.bindBusinessHealth(async () => {
      const [health, productQueues] = await Promise.all([
        healthRepository.getBusinessHealth(),
        healthRepository.getProductQueueHealth(),
      ]);
      return { ...health, productQueues };
    });
  }
  const presentations = createPresentationRepository(repository);
  const presentationShares = createPresentationShareRepository(repository);
  const presentationAssignments = createPresentationAssignmentRepository(repository);
  const presentationPractice = createPresentationPracticeAssignmentRepository(repository);
  const presentationReviewFeedback = createPresentationReviewFeedbackRepository(repository);
  const recoveryPacks = createRecoveryPackRepository(repository);
  const presentationSessions = createPresentationSessionRepository(repository, {
    concurrentResponseWrites: config.PRESENTATION_CONCURRENT_RESPONSE_WRITES,
  });
  const groups = createCollaborationGroupRepository(repository);
  const organizationGroups = createOrganizationGroupRepository(repository);
  const libraryShares = createLibrarySharingRepository(repository, {
    communityMode: config.COMMUNITY_MODE,
  });
  const libraryMetadata = createLibraryMetadataRepository(repository);
  const productEventsEnabled = (workspaceId: string) =>
    workspaceFeatureEnabled(repository, config, workspaceId, "uxBeta");
  const workspaceShellEnabled = (workspaceId: string) =>
    workspaceFeatureEnabled(repository, config, workspaceId, "workspaceShell");
  const presentationsUnavailableReason = async (workspaceId: string) =>
    (await resolveWorkspaceFeatures(repository, config, workspaceId)).unavailableReason(
      "presentations",
    );
  const presentationsEnabled = async (workspaceId: string) =>
    (await presentationsUnavailableReason(workspaceId)) === undefined;
  const presentationRealtimeCreationEnabled = (workspaceId: string, planOverride?: Plan) =>
    workspaceFeatureEnabled(repository, config, workspaceId, "presentationRealtime", planOverride);
  const groupsEnabled = (workspaceId: string) =>
    workspaceFeatureEnabled(repository, config, workspaceId, "groups");
  if (repository instanceof PostgresRepository) metrics.bindPostgres(repository.pool);
  if (repository instanceof PostgresRepository && config.RUN_MIGRATIONS) {
    if (config.DATABASE_MIGRATION_URL && config.DATABASE_MIGRATION_URL !== config.DATABASE_URL) {
      const migrationRepository = new PostgresRepository(config.DATABASE_MIGRATION_URL);
      try {
        await migrationRepository.migrate();
      } finally {
        await migrationRepository.close();
      }
    } else {
      await repository.migrate();
    }
  }
  await repository.initialize();

  let cache: SessionCache;
  if (overrides.cache) cache = overrides.cache;
  else if (config.REDIS_URL) {
    const redis = new RedisSessionCache(config.REDIS_URL);
    await redis.connect();
    cache = redis;
  } else cache = new MemorySessionCache();

  await app.register(cors, {
    origin: isLocalProductAdminDevelopment(config)
      ? [config.WEB_ORIGIN, new URL(config.CONTROL_PRODUCT_ORIGIN!).origin]
      : config.WEB_ORIGIN,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      SURVEY_READER_HEADER,
      roundBriefProviderHeader,
      "content-type",
      "authorization",
      "x-request-id",
      "x-idempotency-key",
      "traceparent",
      "tracestate",
    ],
    exposedHeaders: [
      "x-request-id",
      "x-trace-id",
      "retry-after",
      ...(isLocalProductAdminDevelopment(config) ? ["x-local-operator-revocation"] : []),
    ],
  });
  await app.register(cookie);
  await app.register(formbody);
  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  });
  // Browser tests share one loopback address and deliberately exercise many independent
  // users in a short window. Keep endpoint-specific limits active, but do not let the
  // production-wide IP budget make unrelated end-to-end tests fail each other.
  await app.register(rateLimit, {
    global: true,
    max: config.NODE_ENV === "test" ? 10_000 : 300,
    timeWindow: "1 minute",
  });
  await app.register(rawBody, { field: "rawBody", global: false, encoding: false, runFirst: true });

  app.addHook("preHandler", async (request, reply) => {
    const requestPath = request.url.split("?", 1)[0];
    if (
      ["GET", "HEAD", "OPTIONS"].includes(request.method) ||
      request.url.startsWith("/v1/webhooks/stripe") ||
      (request.method === "POST" &&
        (requestPath === "/v1/lti/login" || requestPath === "/v1/lti/launch"))
    )
      return;
    const allowed =
      (isLocalProductAdminDevelopment(config) &&
        request.headers.origin === new URL(config.CONTROL_PRODUCT_ORIGIN!).origin) ||
      originAllowed({
        origin: request.headers.origin,
        host: request.headers.host,
        forwardedProto: request.headers["x-forwarded-proto"],
        encrypted: Boolean((request.raw.socket as { encrypted?: boolean }).encrypted),
        configuredOrigin: config.WEB_ORIGIN,
      });
    if (!allowed) {
      return reply.code(403).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Request origin is not allowed",
          requestId: request.id,
        },
      });
    }
  });

  const mailer =
    overrides.mailer ?? (config.SMTP_URL ? new SmtpMailer(config) : new ConsoleMailer());
  const auth = new AuthService(repository, mailer, config);
  const oidcProvider =
    overrides.oidcProvider !== undefined
      ? overrides.oidcProvider
      : config.OIDC_MODE === "generic"
        ? new GenericOidcProvider(config)
        : null;
  const oidc = new OidcService(repository, config, oidcProvider);
  const ltiJwtAdapter =
    overrides.ltiJwtAdapter !== undefined
      ? overrides.ltiJwtAdapter
      : ltiJwtAdapterFromConfig(config);
  const lti = new LtiService(repository, config, ltiJwtAdapter);
  const productEvents = new ProductEventDispatcher(repository, metrics, (error) => {
    app.log.warn(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "product event persistence failed",
    );
  });
  const sessions = new SessionService(
    repository,
    cache,
    config,
    metrics,
    productEvents,
    async (code) => Boolean(await presentationSessions.getSessionByCode(code)),
  );
  const interactions = new InteractionService(repository, sessions, config, metrics);
  const qna = new QnaService(repository, sessions, interactions);
  const audienceScopes = createAudienceScopeRepository(repository);
  const scopedQna = createScopedQnaRepository(repository);
  const audienceScopeService = new AudienceScopeService({
    repository,
    presentations: presentationSessions,
    scopes: audienceScopes,
    config,
    interactions,
    qna,
    scopedQna,
  });
  const audienceOutboxWorker = new AudienceOutboxWorker(repository, interactions, metrics);
  const followups = new FollowupService(repository);
  const scanner =
    overrides.scanner !== undefined
      ? overrides.scanner
      : config.MEDIA_SCAN_MODE === "clamav"
        ? new ClamAvScanner(config.CLAMAV_HOST!, config.CLAMAV_PORT, config.CLAMAV_TIMEOUT_MS)
        : null;
  if (scanner instanceof ClamAvScanner) metrics.bindScannerHealth(() => scanner.checkHealth());
  const aiProviders = configureAuthoringAiProviders(repository, config, overrides);
  const authoringAi = aiProviders.policy;
  const authoringAssistant = aiProviders.round.primary;
  const presentationAssistanceProvider = aiProviders.outline.primary;
  const presentationTextAssistanceProvider = aiProviders.text.primary;
  const presentationQuestionSuggestionsProvider = aiProviders.questions.primary;
  const canGenerateRound = authoringAi.canGenerate("round_source");
  const roundBriefGenerationDecision = authoringAi.generationDecision("round_brief");
  const roundBrief = createRoundBriefWorker({
    repository,
    config,
    generationDecision: roundBriefGenerationDecision,
    executionBudget: aiProviders.roundBriefExecutionBudget,
  });
  const canGenerateOutline = authoringAi.canGenerate("presentation_outline");
  const canGenerateText = authoringAi.canGenerate("presentation_text");
  const canGenerateQuestions = authoringAi.canGenerate("presentation_questions");
  const authoring = new AuthoringService(
    repository,
    Boolean(authoringAssistant),
    scanner,
    canGenerateRound,
  );
  const authoringWorker = new AuthoringWorker(
    repository,
    authoringAssistant,
    config.AUTHORING_WORKER_LEASE_MS,
    config.AUTHORING_EXTRACTION_TIMEOUT_MS,
    metrics,
    undefined,
    authoringAi.workerDecision("round_source", aiProviders.round.fallback),
    aiProviders.executionBudget,
  );
  const presentationAssistance = new PresentationAssistanceService(
    repository,
    presentations,
    Boolean(presentationAssistanceProvider),
    presentationsEnabled,
    canGenerateOutline,
  );
  const presentationAssistanceWorker = new PresentationAssistanceWorker(
    repository,
    presentationAssistanceProvider,
    presentationAssistance,
    config.AUTHORING_WORKER_LEASE_MS,
    authoringAi.workerDecision("presentation_outline", aiProviders.outline.fallback),
    aiProviders.executionBudget,
  );
  const presentationTextAssistance = new PresentationTextAssistanceService(
    repository,
    presentations,
    Boolean(presentationTextAssistanceProvider),
    presentationsEnabled,
    canGenerateText,
  );
  const presentationTextAssistanceWorker = new PresentationTextAssistanceWorker(
    repository,
    presentationTextAssistanceProvider,
    presentationTextAssistance,
    config.AUTHORING_WORKER_LEASE_MS,
    authoringAi.workerDecision("presentation_text", aiProviders.text.fallback),
    aiProviders.executionBudget,
  );
  const presentationQuestionSuggestions = new PresentationQuestionSuggestionsService(
    repository,
    presentations,
    Boolean(presentationQuestionSuggestionsProvider),
    presentationsEnabled,
    canGenerateQuestions,
  );
  const presentationQuestionSuggestionsWorker = new PresentationQuestionSuggestionsWorker(
    repository,
    presentationQuestionSuggestionsProvider,
    presentationQuestionSuggestions,
    config.AUTHORING_WORKER_LEASE_MS,
    authoringAi.workerDecision("presentation_questions", aiProviders.questions.fallback),
    aiProviders.executionBudget,
  );
  const storage = new StorageService(config, scanner);
  const presentationVisualImports = new PresentationVisualImportService(
    repository,
    presentations,
    storage,
    scanner,
    presentationsUnavailableReason,
  );
  const presentationVisualImportWorker = new PresentationVisualImportWorker(
    repository,
    storage,
    app.log,
    metrics,
  );
  const presentationService = new PresentationSessionService({
    workspaceEnabled: presentationRealtimeCreationEnabled,
    liveFlexModeEnabled: (workspaceId, planOverride) =>
      workspaceFeatureEnabled(repository, config, workspaceId, "liveFlexMode", planOverride),
    repository,
    presentations,
    sessions: presentationSessions,
    scopedQna,
    packs: recoveryPacks,
    config,
    storage,
    productEvents,
    productEventsEnabled,
    recoveryPackCardsEnabled: (workspaceId, planOverride) =>
      workspaceFeatureEnabled(
        repository,
        config,
        workspaceId,
        "recoveryPackLiveCards",
        planOverride,
      ),
    recoveryPackLiveInsertionEnabled: (workspaceId, sessionId) =>
      presentationRecoveryPackLiveInsertionEnabled(config, workspaceId, repository, sessionId),
    quickCheckLiveInsertionEnabled: (workspaceId, sessionId) =>
      presentationLiveInsertionEnabled(config, workspaceId, repository, sessionId),
    publishedQuestionLiveInsertionEnabled: (workspaceId, sessionId) =>
      presentationLiveInsertionEnabled(config, workspaceId, repository, sessionId),
  });
  const readiness =
    overrides.readiness ??
    (async () => {
      await Promise.all([
        repository.getOperationalFeatures(),
        cache.get("00000000-0000-0000-0000-000000000000"),
      ]);
    });
  const retention = new RetentionService(
    repository,
    storage,
    config.MEDIA_QUARANTINE_RETENTION_HOURS,
    metrics,
    (sessionIds) => sessions.invalidate(sessionIds),
    config.AUDIT_RETENTION_DAYS,
  );
  const reportWorker = new ReportWorker(repository, config.REPORT_WORKER_LEASE_MS, metrics, {
    dispatcher: productEvents,
    workspaceEnabled: productEventsEnabled,
  });
  const presentationReportWorker = new PresentationReportWorker(
    presentationSessions,
    config.REPORT_WORKER_LEASE_MS,
    metrics,
    {
      dispatcher: productEvents,
      workspaceEnabled: productEventsEnabled,
    },
  );
  const requestStarts = new WeakMap<object, number>();
  app.addHook("onRequest", async (request) => {
    requestStarts.set(request, performance.now());
  });
  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
    const span = trace.getActiveSpan()?.spanContext();
    if (span?.traceId) reply.header("x-trace-id", span.traceId);
  });
  app.addHook("onResponse", async (request, reply) => {
    const startedAt = requestStarts.get(request);
    if (startedAt === undefined) return;
    metrics.observeHttp(
      request.method,
      request.routeOptions.url ?? "unmatched",
      reply.statusCode,
      (performance.now() - startedAt) / 1_000,
    );
  });
  await registerRoutes(app, {
    config,
    repository,
    auth,
    oidc,
    lti,
    sessions,
    qna,
    interactions,
    followups,
    authoring,
    authoringAi,
    storage,
    retention,
    metrics,
    productEvents,
    readiness,
    consumeAuthBudget: cache.consumeRateLimit.bind(cache),
    consumeAuthIpBudget: cache.consumeRateLimitBudget.bind(cache),
    consumeEmailAuthBudget: cache.consumeEmailAuthBudget.bind(cache),
    stripeClient: overrides.stripe,
  });
  registerRoundBriefDocumentRoutes(app, {
    config,
    repository,
    auth,
    scanner,
    consumeRateLimitBudget: cache.consumeRateLimitBudget.bind(cache),
  });
  const roundBriefRouteServices = {
    config,
    repository,
    auth,
    generationDecision: roundBriefGenerationDecision,
  };
  registerRoundBriefDraftRoutes(app, roundBriefRouteServices);
  registerRoundBriefGenerationRoutes(app, roundBriefRouteServices);
  await registerQuestionHealthRoutes(app, { config, repository, auth });
  const { platformBillingWorker } = await registerPlatformRoutes(app, {
    config,
    repository,
    auth,
    stripeClient: overrides.stripe,
  });
  await registerRoomFundingRoutes(app, { config, repository, auth });
  await registerAudienceScopeRoutes(app, audienceScopeService, cache.consumeRateLimit.bind(cache));
  await registerRecoveryPackRoutes(app, { config, repository, packs: recoveryPacks, auth });
  await registerRecoveryPackPortabilityRoutes(app, { packs: recoveryPacks, auth });
  await registerRecoveryPackSourceRoutes(app, { config, repository, packs: recoveryPacks, auth });
  await registerRecoveryPackPracticeRoutes(app, {
    config,
    repository,
    packs: recoveryPacks,
    auth,
    productEvents,
  });
  await registerRecoveryPackPresentationRoutes(app, {
    config,
    repository,
    presentations,
    packs: recoveryPacks,
    auth,
    workspaceEnabled: presentationsEnabled,
  });
  await registerRecoveryPackPresentationUpdateRoutes(app, {
    config,
    repository,
    presentations,
    packs: recoveryPacks,
    auth,
    workspaceEnabled: presentationsEnabled,
  });
  await registerLiveRoomRoutes(app, {
    repository,
    sessions,
    presentationSessions,
    config,
    surveys: createSurveyRepository(repository),
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  await registerSurveyRoutes(app, {
    repository,
    auth,
    config,
    surveys: createSurveyRepository(repository),
    sourceBriefGenerationDecision: (workspaceId) =>
      configuredRoundBriefProvider(config)
        ? roundBriefRouteServices.generationDecision(workspaceId)
        : Promise.resolve("denied"),
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  const ideaBoards = createIdeaBoardRepository(repository);
  await registerIdeaBoardRoutes(app, {
    repository,
    auth,
    config,
    boards: ideaBoards,
    storage,
    metrics,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  const canvasBoards = createCanvasBoardRepository(repository, {
    communityMode: config.COMMUNITY_MODE,
    communityRetentionDays: config.COMMUNITY_REPORT_RETENTION_DAYS,
  });
  const canvasBoardLive = await registerCanvasBoardRoutes(app, {
    repository,
    auth,
    config,
    canvases: canvasBoards,
    cache,
    storage,
    metrics,
  });
  await registerBoardInvitationRoutes(app, {
    auth,
    config,
    repository,
    canvases: canvasBoards,
    boards: ideaBoards,
    deliveries: createBoardInvitationRepository(repository),
    mailer,
    cache,
    deliveryAvailable: Boolean(config.SMTP_URL || overrides.mailer?.sendBoardInvitation),
  });
  const summaryExports = overrides.summaryExports ?? createSessionSummaryExportService();
  await registerSessionSummaryRoutes(app, {
    repository,
    auth,
    config,
    summaries: createSessionSummaryRepository(repository),
    surveys: createSurveyRepository(repository),
    presentationSessions,
    exports: summaryExports,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  await registerFeedbackRoutes(app, {
    repository,
    auth,
    config,
    consumeAdmission: cache.consumeIdempotentRateLimit.bind(cache),
  });
  // Presentation read and recovery routes remain registered when a rollout is paused. Route-level
  // workspace gates still prevent creation and other new authoring mutations.
  await registerPresentationRoutes(app, {
    repository,
    presentations,
    auth,
    workspaceEnabled: presentationsEnabled,
    reviewedBriefWorkspaceAccess: (creator) =>
      roundBriefWorkspaceAccess(repository, config, creator),
    sourceBriefGenerationDecision: (workspaceId) =>
      configuredRoundBriefProvider(config)
        ? roundBriefTurnGenerationDecision(roundBriefRouteServices, workspaceId, true)
        : Promise.resolve("denied"),
    productEvents,
    productEventsEnabled,
  });
  registerPrivatePresentationTemplateRoutes(app, {
    repository,
    presentations,
    auth,
    workspaceEnabled: presentationsEnabled,
  });
  await registerPresentationAssistanceRoutes(app, {
    repository,
    auth,
    config,
    service: presentationAssistance,
  });
  await registerPresentationTextAssistanceRoutes(app, {
    repository,
    auth,
    config,
    service: presentationTextAssistance,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  await registerPresentationQuestionSuggestionsRoutes(app, {
    repository,
    auth,
    config,
    service: presentationQuestionSuggestions,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  await registerPresentationVisualImportRoutes(app, {
    repository,
    presentations,
    auth,
    service: presentationVisualImports,
    storage,
    workspaceEnabled: presentationsEnabled,
  });
  await registerPresentationSharingRoutes(app, {
    auth,
    repository,
    shares: presentationShares,
    storage,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    featureEnabled: presentationsEnabled,
  });
  await registerPresentationReviewFeedbackRoutes(app, {
    auth,
    repository,
    feedback: presentationReviewFeedback,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    featureEnabled: presentationsEnabled,
  });
  await registerPresentationAssignmentRoutes(app, {
    auth,
    repository,
    assignments: presentationAssignments,
    storage,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    featureEnabled: presentationsEnabled,
  });
  await registerPresentationPracticeRoutes(app, {
    auth,
    repository,
    assignments: presentationPractice,
    storage,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    featureEnabled: presentationsEnabled,
  });
  await registerPresentationStaticExportRoutes(app, {
    auth,
    repository,
    presentations,
    storage,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    featureEnabled: presentationsEnabled,
  });
  await registerPresentationInsightsRoutes(app, {
    repository,
    presentations,
    sessions: presentationSessions,
    qna: scopedQna,
    auth,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    metrics,
  });
  await registerPresentationQnaTranscriptRoutes(app, {
    repository,
    sessions: presentationSessions,
    scopes: audienceScopes,
    qna: scopedQna,
    auth,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
  });
  await registerPresentationSessionRoutes(app, {
    repository,
    presentations,
    presentationSessions,
    auth,
    config,
    storage,
    workspaceEnabled: presentationRealtimeCreationEnabled,
    metrics,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    service: presentationService,
  });
  const librarySharingService = await registerLibrarySharingRoutes(app, {
    repository,
    shares: libraryShares,
    auth,
    storage,
    config,
    consumeAdmission: cache.consumeRateLimit.bind(cache),
    featureEnabled: async (workspaceId, artifactType) => {
      if (!(await workspaceShellEnabled(workspaceId))) return false;
      if (artifactType === "presentation") return presentationsEnabled(workspaceId);
      if (artifactType === "survey")
        return workspaceFeatureEnabled(repository, config, workspaceId, "surveys");
      return true;
    },
  });

  {
    await registerGroupRoutes(app, {
      repository,
      presentations,
      groups,
      organizationGroups,
      libraryShares,
      summarizeLibraryShare: librarySharingService.summary.bind(librarySharingService),
      auth,
      workspaceEnabled: groupsEnabled,
      presentationsEnabled,
      boards: ideaBoards,
      canvases: canvasBoards,
      ideaBoardsEnabled: (workspaceId) =>
        workspaceFeatureEnabled(repository, config, workspaceId, "ideaBoards"),
      canvasEnabled: (workspaceId) =>
        workspaceFeatureEnabled(repository, config, workspaceId, "canvasBoards"),
    });
  }
  await registerHomeRoutes(app, {
    repository,
    presentations,
    presentationSessions,
    groups,
    surveys: createSurveyRepository(repository),
    ideaBoards,
    canvasBoards,
    auth,
    workspaceEnabled: workspaceShellEnabled,
    presentationsEnabled,
    groupsEnabled,
  });
  await registerLibraryRoutes(app, {
    repository,
    presentations,
    libraryMetadata,
    surveys: createSurveyRepository(repository),
    auth,
    workspaceEnabled: workspaceShellEnabled,
    presentationsEnabled,
  });
  await registerLibraryDiscoveryRoutes(app, {
    discovery: createLibraryDiscoveryRepository({
      repository,
      presentations,
      surveys: createSurveyRepository(repository),
      libraryMetadata,
    }),
    auth,
    workspaceEnabled: workspaceShellEnabled,
  });

  app.addHook("onClose", async () => {
    sessions.close();
    await summaryExports.close();
    await productEvents.close();
    await cache.close();
    await repository.close();
  });

  return {
    app,
    repository,
    cache,
    sessions,
    qna,
    interactions,
    audienceOutboxWorker,
    audienceScopes,
    audienceScopeService,
    followups,
    authoring,
    oidc,
    lti,
    authoringWorker,
    roundBrief,
    presentationAssistance,
    presentationAssistanceWorker,
    presentationTextAssistance,
    presentationTextAssistanceWorker,
    presentationQuestionSuggestions,
    presentationQuestionSuggestionsWorker,
    presentationVisualImportWorker,
    presentationVisualImports,
    storage,
    retention,
    reportWorker,
    presentationReportWorker,
    platformBillingWorker,
    metrics,
    productEvents,
    presentations,
    presentationSessions,
    presentationService,
    presentationShares,
    presentationAssignments,
    presentationReviewFeedback,
    groups,
    libraryMetadata,
    canvasBoards,
    canvasBoardLive,
  };
}
