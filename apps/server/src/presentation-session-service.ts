import type { Plan } from "@openround/contracts";
import { passwordProtectionAllowed } from "./entitlements.js";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  PresentationCompanionSnapshotSchema,
  PresentationCompanionRecoveryPackCatalogSchema,
  PresentationCompanionPublishedQuestionCatalogSchema,
  PresentationReportEnvelopeSchema,
  PresentationReportSchema,
  PresentationReportWithSessionContextEnvelopeSchema,
  PresentationTextModerationAckSchema,
  PresentationTextModerationPageSchema,
  PresentationTextResponseResultsSchema,
  requiresPresentationTextOpinions,
  TEXT_RESPONSE_MAX_PER_ROUND,
  type PresentationTextModerationRequest,
  type PresentationTextModerationQuery,
  type PresentationTextResultsQuery,
  type PresentationCommand,
  type PresentationCompanionCommand,
  type PresentationCompanionSnapshot,
  type PresentationHostSnapshot,
  type PresentationParticipantSnapshot,
  type PresentationStageSnapshot,
  type PresentationResponseAck,
  type PresentationResponseSubmit,
  type PresentationRoleSnapshot,
  type PresentationSessionResponse,
  type PresentationSyncRequest,
  type PresentationSyncResponse,
  type PresentationTimeMode,
} from "@openround/contracts";
import {
  presentationContentBlockMediaIds,
  SessionCodeConflictError,
  WorkspaceDeletionInProgressError,
  createPlatformRepository,
  PlatformError,
  PresentationTextReadError,
  type PresentationRepository,
  type PresentationSessionRecord,
  type PresentationSessionRepository,
  type PresentationSessionCredentialRole,
  type RecoveryPackRepository,
  type Repository,
  type ScopedQnaRepository,
  type PresentationTextReadActor,
} from "@openround/db";
import { retentionExpiry } from "./entitlements.js";
import {
  roomCreationPolicy,
  roomEntitlements,
  coverageRequest,
  roomCreationIdentity,
} from "./room-entitlements.js";
import type { RoomEntitlementConfig } from "./room-entitlements.js";
import {
  PresentationLiveMutationService,
  type SubmitPresentationResponseInput,
} from "./presentation-live-mutation-service.js";
import type { ProductEventDispatcher, ProductEventInput } from "./product-events.js";
import {
  generatePresentationReport,
  presentationReportRestProjection,
} from "./presentation-reporting.js";
import {
  PresentationSessionServiceError,
  type PresentationSessionServiceErrorCode,
} from "./presentation-session-errors.js";
import {
  buildPresentationCompanionSnapshot,
  buildPresentationHostSnapshot,
  buildPresentationListSnapshot,
  buildPresentationParticipantSnapshot,
  buildPresentationStageSnapshot,
  buildPresentationProjectionData,
  presentationCurrentBlock,
  type PresentationProjectionData,
} from "./presentation-session-projections.js";
import type { StorageService } from "./storage.js";
import { presentationCanInsertRecoveryPack } from "./presentation-live-recovery-packs.js";
import { presentationCanInsertQuickCheck } from "./presentation-live-quick-checks.js";
import { presentationCanInsertPublishedQuestion } from "./presentation-live-published-questions.js";
import { presentationOpinionSummary } from "./presentation-opinion-results.js";
import { presentationResponsesForContent } from "./presentation-response-identifiers.js";

import { hashRoomPassword, verifyRoomPassword } from "./room-password.js";

const PRESENTATION_SESSION_LIFETIME_MS = 24 * 60 * 60 * 1_000;
const PRESENTATION_COMPANION_PASS_LIFETIME_MS = 60 * 60 * 1_000;
const PRESENTATION_STAGE_PASS_LIFETIME_MS = 60 * 60 * 1_000;

export {
  presentationCurrentBlock,
  presentationParticipantBlock,
} from "./presentation-session-projections.js";
export { PresentationSessionServiceError, type PresentationSessionServiceErrorCode };

/**
 * Aggregate reads raced durable room mutations too many times to construct one coherent
 * projection. This is deliberately distinct from a missing credential: transports should retry
 * the room projection without disconnecting otherwise-authorized sockets.
 */
export class PresentationBroadcastConsistencyError extends Error {
  constructor(public readonly sessionId: string) {
    super("Presentation room changed while its broadcast snapshot was being built");
    this.name = "PresentationBroadcastConsistencyError";
  }
}

export type { SubmitPresentationResponseInput } from "./presentation-live-mutation-service.js";

export type PresentationHashedSyncRequest =
  | {
      sessionId: string;
      projection: "participant";
      participantTokenHash: string;
      afterSeq?: number;
    }
  | { sessionId: string; projection: "host"; controlTokenHash: string; afterSeq?: number }
  | { sessionId: string; projection: "companion"; companionTokenHash: string; afterSeq?: number };

export type PresentationConnectedParticipantIdsProvider = (
  sessionId: string,
) => Promise<ReadonlySet<string>>;

export function presentationParticipantTokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function presentationCredentialToken() {
  return `${randomUUID()}.${randomBytes(24).toString("base64url")}`;
}

export function presentationLiveSessionExpired(
  session: PresentationSessionRecord,
  now = new Date(),
) {
  return session.liveExpiresAt.getTime() <= now.getTime();
}

export class PresentationSessionService {
  private connectedParticipantIdsProvider: PresentationConnectedParticipantIdsProvider | null =
    null;
  private sessionDeletedHandler: ((sessionId: string) => void) | null = null;
  private sessionUpdatedHandler: ((sessionId: string) => void) | null = null;
  private readonly liveMutations: PresentationLiveMutationService;

  constructor(
    private readonly dependencies: {
      repository: Repository;
      presentations: PresentationRepository;
      sessions: PresentationSessionRepository;
      scopedQna?: Pick<ScopedQnaRepository, "getStageSpotlight">;
      packs?: RecoveryPackRepository;
      config: RoomEntitlementConfig;
      storage: StorageService;
      productEvents?: ProductEventDispatcher;
      workspaceEnabled?: (workspaceId: string, planOverride?: Plan) => boolean | Promise<boolean>;
      liveFlexModeEnabled?: (
        workspaceId: string,
        planOverride?: Plan,
      ) => boolean | Promise<boolean>;
      productEventsEnabled?: (
        workspaceId: string,
        sessionId?: string,
      ) => boolean | Promise<boolean>;
      recoveryPackCardsEnabled?: (
        workspaceId: string,
        planOverride?: Plan,
      ) => boolean | Promise<boolean>;
      recoveryPackLiveInsertionEnabled?: (
        workspaceId: string,
        sessionId?: string,
      ) => boolean | Promise<boolean>;
      quickCheckLiveInsertionEnabled?: (
        workspaceId: string,
        sessionId?: string,
      ) => boolean | Promise<boolean>;
      publishedQuestionLiveInsertionEnabled?: (
        workspaceId: string,
        sessionId?: string,
      ) => boolean | Promise<boolean>;
    },
  ) {
    this.liveMutations = new PresentationLiveMutationService({
      sessions: dependencies.sessions,
      repository: dependencies.repository,
      config: dependencies.config,
      resolveRoomEntitlements: (sessionId, workspaceId) =>
        roomEntitlements(
          dependencies.repository,
          dependencies.config,
          "presentation",
          sessionId,
          workspaceId,
        ),
      packs: dependencies.packs,
      recoveryPackLiveInsertionEnabled: dependencies.recoveryPackLiveInsertionEnabled,
      quickCheckLiveInsertionEnabled: dependencies.quickCheckLiveInsertionEnabled,
      publishedQuestionLiveInsertionEnabled: dependencies.publishedQuestionLiveInsertionEnabled,
      participantTokenHash: presentationParticipantTokenHash,
      sessionExpired: presentationLiveSessionExpired,
      authorizeHostCredential: (sessionId, token) =>
        this.authorizeCredential(sessionId, token, "host"),
      authorizeCompanionCredential: (sessionId, token) =>
        this.authorizeCredential(sessionId, token, "companion"),
      realtimeHostSnapshot: (session) => this.realtimeHostSnapshot(session),
      realtimeCompanionSnapshot: (session) => this.realtimeCompanionSnapshot(session),
      restHostSnapshot: (session) => this.restHostSnapshot(session),
      closedOpinionSummary: async (session) => {
        // Only the rare closed E04 receipt replay requests this aggregate. Keep normal/legacy
        // acknowledgements on their existing row-level read path, and do not attach a result if
        // the host moved the room while the aggregate was read.
        const responses = await this.sessions.listResponses(session.id);
        const confirmed = await this.sessions.getSessionById(session.id);
        if (
          !confirmed ||
          confirmed.revision !== session.revision ||
          confirmed.eventSeq !== session.eventSeq ||
          confirmed.phase !== session.phase ||
          presentationCurrentBlock(confirmed)?.id !== presentationCurrentBlock(session)?.id
        )
          return undefined;
        return presentationOpinionSummary(presentationCurrentBlock(confirmed), responses);
      },
      recordProductEvents: (workspaceId, events) => this.recordProductEvents(workspaceId, events),
    });
  }

  private get sessions() {
    return this.dependencies.sessions;
  }

  private async recordProductEvents(workspaceId: string, events: ProductEventInput[]) {
    try {
      if (
        events.length === 0 ||
        !this.dependencies.productEvents ||
        !(await this.dependencies.productEventsEnabled?.(workspaceId))
      ) {
        return;
      }
      this.dependencies.productEvents.enqueue({ workspaceId, events });
    } catch {
      // Telemetry must not reject an already accepted product operation.
    }
  }

  /**
   * Supplies transport presence for staff-only REST projections. Socket.IO owns this view because
   * it can query every adapter node without turning routine fan-out into participant-row writes.
   */
  setConnectedParticipantIdsProvider(provider: PresentationConnectedParticipantIdsProvider | null) {
    this.connectedParticipantIdsProvider = provider;
  }

  setSessionDeletedHandler(handler: ((sessionId: string) => void) | null) {
    this.sessionDeletedHandler = handler;
  }

  /** Notify the live transport after commands or credential changes, including REST requests. */
  setSessionUpdatedHandler(handler: ((sessionId: string) => void) | null) {
    this.sessionUpdatedHandler = handler;
  }

  private async uniqueJoinCode() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const code = String(randomInt(0, 10_000_000)).padStart(7, "0");
      if (!(await this.dependencies.repository.getLiveRoomCode(code))) return code;
    }
    throw new Error("Unable to allocate a presentation join code");
  }

  async listHostSnapshots(workspaceId: string) {
    const sessions = await this.sessions.listSessions(workspaceId, new Date(), true);
    return Promise.all(sessions.map((session) => this.hostSnapshot(session)));
  }

  async deleteSession(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    requestId: string;
  }) {
    const deletion = await this.sessions.deleteSession(input.workspaceId, input.sessionId);
    if (deletion.status === "not_found") {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    if (deletion.status === "active") {
      throw new PresentationSessionServiceError(
        409,
        "CONFLICT",
        "Finish this Presentation session before deleting it",
      );
    }
    this.sessionDeletedHandler?.(input.sessionId);
    await this.dependencies.repository.recordAudit({
      workspaceId: input.workspaceId,
      actorId: input.userId,
      action: "presentation.session.delete",
      targetType: "presentation_live_session",
      targetId: input.sessionId,
      requestId: input.requestId,
    });
  }

  async createSession(input: {
    workspaceId: string;
    userId: string;
    presentationId: string;
    timeMode?: PresentationTimeMode;
    showStageFinalStandings?: true;
    requestId: string;
    useEventCredit?: boolean;
    joinPassword?: string;
    idempotencyKey?: string;
  }) {
    const previousIdentity =
      this.dependencies.config.BUSINESS_PLATFORM_ENABLED && !this.dependencies.config.COMMUNITY_MODE
        ? roomCreationIdentity(input.workspaceId, "presentation", input.idempotencyKey, {})
        : null;
    const previousRoom = previousIdentity
      ? await this.sessions.getSessionForWorkspace(input.workspaceId, previousIdentity.roomId)
      : null;
    const policy = previousRoom
      ? {
          entitlements: await roomEntitlements(
            this.dependencies.repository,
            this.dependencies.config,
            "presentation",
            previousRoom.id,
            input.workspaceId,
          ),
          funding: null,
        }
      : await roomCreationPolicy(
          this.dependencies.repository,
          this.dependencies.config,
          input.workspaceId,
          input.useEventCredit,
        );
    if (input.joinPassword !== undefined && !passwordProtectionAllowed(policy.entitlements)) {
      throw new PresentationSessionServiceError(
        402,
        "ENTITLEMENT_LIMIT",
        "Password protection is not enabled for this workspace",
      );
    }
    const joinPasswordHash =
      input.joinPassword === undefined
        ? undefined
        : await hashRoomPassword(
            input.joinPassword,
            input.idempotencyKey
              ? `${input.workspaceId}:presentation:${input.idempotencyKey}`
              : undefined,
          );
    const creation =
      this.dependencies.config.BUSINESS_PLATFORM_ENABLED && !this.dependencies.config.COMMUNITY_MODE
        ? roomCreationIdentity(input.workspaceId, "presentation", input.idempotencyKey, {
            presentationId: input.presentationId,
            timeMode: input.timeMode ?? "timed",
            useEventCredit: input.useEventCredit ?? false,
            joinPasswordHash,
            ...(input.showStageFinalStandings ? { showStageFinalStandings: true } : {}),
          })
        : null;
    const replay = async (existing: PresentationSessionRecord) => {
      const coverage = await createPlatformRepository(this.dependencies.repository).getRoomCoverage(
        "presentation",
        existing.id,
      );
      if (!creation || coverage?.creationKey !== creation.creationKey) {
        throw new PlatformError(
          "CONFLICT",
          "Room idempotency key was used for a different request",
        );
      }
      const pass = await this.createControlPass({
        workspaceId: input.workspaceId,
        userId: input.userId,
        sessionId: existing.id,
        requestId: input.requestId,
      });
      return {
        snapshot: await this.restHostSnapshot(existing),
        controlToken: pass.controlToken,
        controlCredentialId: pass.credentialId,
      };
    };
    // A retained entitlement snapshot only authorizes replay of this accepted room. Never
    // carry it into a replacement creation if the room is deleted while hashing the request.
    if (previousRoom) return replay(previousRoom);
    if (creation) {
      const existing = await this.sessions.getSessionForWorkspace(
        input.workspaceId,
        creation.roomId,
      );
      if (existing) return replay(existing);
    }
    if (
      this.dependencies.workspaceEnabled &&
      !(await this.dependencies.workspaceEnabled(input.workspaceId, policy.entitlements.plan))
    ) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    if (
      input.timeMode === "flex" &&
      this.dependencies.liveFlexModeEnabled &&
      !(await this.dependencies.liveFlexModeEnabled(input.workspaceId, policy.entitlements.plan))
    ) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Flex session not found");
    }
    const institutionPolicy = await this.dependencies.repository.getInstitutionPolicy(
      input.workspaceId,
    );
    if (institutionPolicy.identityRequirement === "institution") {
      throw new PresentationSessionServiceError(
        403,
        "INSTITUTION_AUTH_REQUIRED",
        "Institution-identified Presentation participation is not enabled in this release",
      );
    }
    const presentation = await this.dependencies.presentations.getPresentation(
      input.workspaceId,
      input.presentationId,
    );
    if (!presentation) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation not found");
    }
    if (!presentation.currentVersionId) {
      throw new PresentationSessionServiceError(
        422,
        "VALIDATION_ERROR",
        "Publish this Presentation before hosting it",
      );
    }
    const version = await this.dependencies.presentations.getPresentationVersion(
      input.workspaceId,
      presentation.currentVersionId,
    );
    if (!version) {
      throw new PresentationSessionServiceError(
        404,
        "NOT_FOUND",
        "Published Presentation not found",
      );
    }
    const now = new Date();
    let session: PresentationSessionRecord | null = null;
    let controlToken: string | null = null;
    let controlCredentialId: string | null = null;
    for (let attempt = 0; attempt < 20 && !session; attempt += 1) {
      const candidateSessionId = creation?.roomId ?? randomUUID();
      const candidateControlToken = presentationCredentialToken();
      try {
        const liveExpiresAt = new Date(now.getTime() + PRESENTATION_SESSION_LIFETIME_MS);
        const created = await this.sessions.createSessionWithCredential(
          {
            id: candidateSessionId,
            workspaceId: input.workspaceId,
            joinPasswordHash,
            commercialCoverage: coverageRequest(policy, {
              artifactType: "presentation",
              roomId: candidateSessionId,
              workspaceId: input.workspaceId,
              actorId: input.userId,
              expiresAt: liveExpiresAt,
              creationKey: creation?.creationKey,
            }),
            presentationId: presentation.id,
            presentationVersionId: version.id,
            title: version.content.title,
            content: version.content,
            code: await this.uniqueJoinCode(),
            status: "active",
            phase: "lobby",
            currentBlockIndex: -1,
            revision: 0,
            settings: { timeMode: input.timeMode ?? "timed" },
            showStageFinalStandings: input.showStageFinalStandings ?? false,
            recoveryPackCardsEnabled:
              (await this.dependencies.recoveryPackCardsEnabled?.(
                input.workspaceId,
                policy.entitlements.plan,
              )) ?? false,
            trustMode: "learning",
            eventSeq: 0,
            questionOpenedAt: null,
            questionClosesAt: null,
            createdBy: input.userId,
            createdAt: now,
            updatedAt: now,
            finishedAt: null,
            liveExpiresAt,
            retentionExpiresAt: retentionExpiry(now, policy.entitlements),
          },
          {
            id: randomUUID(),
            workspaceId: input.workspaceId,
            sessionId: candidateSessionId,
            role: "host",
            tokenHash: presentationParticipantTokenHash(candidateControlToken),
            createdAt: now,
            expiresAt: liveExpiresAt,
            revokedAt: null,
          },
        );
        session = created.session;
        controlToken = candidateControlToken;
        controlCredentialId = created.credential.id;
      } catch (error) {
        if (error instanceof WorkspaceDeletionInProgressError) {
          throw new PresentationSessionServiceError(
            409,
            "CONFLICT",
            "This workspace is being deleted",
          );
        }
        const databaseError = error as { code?: string; constraint?: string; message?: string };
        if (creation && databaseError.code === "23505") {
          const existing = await this.sessions.getSessionForWorkspace(
            input.workspaceId,
            creation.roomId,
          );
          if (existing) return replay(existing);
        }
        const codeConflict =
          error instanceof SessionCodeConflictError ||
          (databaseError.code === "23505" &&
            (databaseError.constraint === "live_room_codes_pkey" ||
              databaseError.constraint === "presentation_live_sessions_join_code_key"));
        if (!codeConflict && !/join code already exists/i.test(databaseError.message ?? "")) {
          throw error;
        }
      }
    }
    if (!session || !controlToken || !controlCredentialId) {
      throw new Error("Unable to allocate a presentation join code");
    }
    // The session and its first credential are already durable. Audit failure must not turn a
    // successful creation into an orphaned room whose credential was never delivered.
    await this.dependencies.repository
      .recordAudit({
        workspaceId: input.workspaceId,
        actorId: input.userId,
        action: "presentation.session.create",
        targetType: "presentation_live_session",
        targetId: session.id,
        requestId: input.requestId,
        metadata: { presentationId: presentation.id, presentationVersionId: version.id },
      })
      .catch(() => undefined);
    return {
      snapshot: await this.restHostSnapshot(session),
      controlToken,
      controlCredentialId,
    };
  }

  async createControlPass(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    requestId: string;
  }) {
    const session = await this.sessions.getSessionForWorkspace(input.workspaceId, input.sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    if (presentationLiveSessionExpired(session)) {
      throw new PresentationSessionServiceError(
        409,
        "PHASE_CLOSED",
        "This Presentation session has expired",
      );
    }
    const controlToken = presentationCredentialToken();
    const credential = await this.sessions.rotateCredential({
      id: randomUUID(),
      workspaceId: session.workspaceId,
      sessionId: session.id,
      role: "host",
      tokenHash: presentationParticipantTokenHash(controlToken),
      createdAt: new Date(),
      expiresAt: session.liveExpiresAt,
      revokedAt: null,
    });
    await this.dependencies.repository.recordAudit({
      workspaceId: input.workspaceId,
      actorId: input.userId,
      action: "presentation.session.control_pass.create",
      targetType: "presentation_live_session",
      targetId: session.id,
      requestId: input.requestId,
      metadata: { credentialId: credential.id },
    });
    return {
      credentialId: credential.id,
      controlToken,
      expiresAt: credential.expiresAt.toISOString(),
    };
  }

  async revokeControlPass(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    credentialId: string;
    requestId: string;
  }) {
    const session = await this.sessions.getSessionForWorkspace(input.workspaceId, input.sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    const credential = await this.sessions.revokeCredential(
      input.workspaceId,
      input.sessionId,
      input.credentialId,
      new Date(),
      "host",
    );
    if (!credential) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Control pass not found");
    }
    await this.dependencies.repository.recordAudit({
      workspaceId: input.workspaceId,
      actorId: input.userId,
      action: "presentation.session.control_pass.revoke",
      targetType: "presentation_live_session",
      targetId: input.sessionId,
      requestId: input.requestId,
      metadata: { credentialId: credential.id },
    });
  }

  async createCompanionPass(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    requestId: string;
  }) {
    const session = await this.sessions.getSessionForWorkspace(input.workspaceId, input.sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    const now = new Date();
    if (session.status === "finished" || presentationLiveSessionExpired(session, now)) {
      throw new PresentationSessionServiceError(
        409,
        "PHASE_CLOSED",
        "This Presentation session is no longer accepting companion passes",
      );
    }
    const companionToken = presentationCredentialToken();
    const credential = await this.sessions.rotateCredential({
      id: randomUUID(),
      workspaceId: session.workspaceId,
      sessionId: session.id,
      role: "companion",
      tokenHash: presentationParticipantTokenHash(companionToken),
      createdAt: now,
      expiresAt: new Date(
        Math.min(
          now.getTime() + PRESENTATION_COMPANION_PASS_LIFETIME_MS,
          session.liveExpiresAt.getTime(),
        ),
      ),
      revokedAt: null,
    });
    this.sessionUpdatedHandler?.(session.id);
    // Rotation is already durable and has revoked the previous companion pass. Audit failure
    // must not prevent delivery of the replacement credential, as with session creation.
    await this.dependencies.repository
      .recordAudit({
        workspaceId: input.workspaceId,
        actorId: input.userId,
        action: "presentation.session.companion_pass.create",
        targetType: "presentation_live_session",
        targetId: session.id,
        requestId: input.requestId,
        metadata: { credentialId: credential.id },
      })
      .catch(() => undefined);
    return {
      credentialId: credential.id,
      companionToken,
      expiresAt: credential.expiresAt.toISOString(),
    };
  }

  async createStagePass(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    requestId: string;
  }) {
    const session = await this.sessions.getSessionForWorkspace(input.workspaceId, input.sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    const now = new Date();
    if (session.status === "finished" || presentationLiveSessionExpired(session, now)) {
      throw new PresentationSessionServiceError(
        409,
        "PHASE_CLOSED",
        "This Presentation session is no longer accepting stage passes",
      );
    }
    const stageToken = presentationCredentialToken();
    const credential = await this.sessions.rotateCredential({
      id: randomUUID(),
      workspaceId: session.workspaceId,
      sessionId: session.id,
      role: "stage",
      tokenHash: presentationParticipantTokenHash(stageToken),
      createdAt: now,
      expiresAt: new Date(
        Math.min(
          now.getTime() + PRESENTATION_STAGE_PASS_LIFETIME_MS,
          session.liveExpiresAt.getTime(),
        ),
      ),
      revokedAt: null,
    });
    // Rotation is durable; an audit outage must not lose the replacement credential.
    await this.dependencies.repository
      .recordAudit({
        workspaceId: input.workspaceId,
        actorId: input.userId,
        action: "presentation.session.stage_pass.create",
        targetType: "presentation_live_session",
        targetId: session.id,
        requestId: input.requestId,
        metadata: { credentialId: credential.id },
      })
      .catch(() => undefined);
    return {
      credentialId: credential.id,
      stageToken,
      expiresAt: credential.expiresAt.toISOString(),
    };
  }

  async revokeStagePass(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    credentialId: string;
    requestId: string;
  }) {
    const session = await this.sessions.getSessionForWorkspace(input.workspaceId, input.sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    const result = await this.sessions.revokeActiveCredential(
      input.workspaceId,
      input.sessionId,
      input.credentialId,
      new Date(),
      "stage",
    );
    if (result.status === "not_found") {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Stage pass not found");
    }
    if (result.status === "stale") {
      throw new PresentationSessionServiceError(
        409,
        "CONFLICT",
        "This stage pass is no longer current. No current stage access was revoked; a newer stage may still be open.",
        { reason: "STALE_STAGE_PASS" },
      );
    }
    await this.dependencies.repository.recordAudit({
      workspaceId: input.workspaceId,
      actorId: input.userId,
      action: "presentation.session.stage_pass.revoke",
      targetType: "presentation_live_session",
      targetId: input.sessionId,
      requestId: input.requestId,
      metadata: { credentialId: result.credential.id },
    });
  }

  async getStageSnapshot(
    sessionId: string,
    stageToken: string,
    {
      slideTransitionVersion = 2,
      includeSingleChoicePollResults = false,
      includeFinalStandings = false,
      includeQnaSpotlight = false,
    }: {
      slideTransitionVersion?: 0 | 1 | 2;
      includeSingleChoicePollResults?: boolean;
      includeFinalStandings?: boolean;
      includeQnaSpotlight?: boolean;
    } = {},
  ): Promise<PresentationStageSnapshot> {
    const authorized = await this.authorizeCredential(sessionId, stageToken, "stage");
    const projection = await this.consistentProjection(authorized);
    if (!projection) {
      throw new PresentationSessionServiceError(401, "UNAUTHORIZED", "Stage credential is invalid");
    }
    const { session, data } = projection;
    const snapshot = buildPresentationStageSnapshot(session, data, {
      includeSingleChoicePollResults,
      includeFinalStandings,
    });
    if (slideTransitionVersion === 0) {
      // Older stage clients reject fields beyond their strict snapshot contract.
      delete snapshot.slideTransition;
    } else if (snapshot.slideTransition === undefined && session.presentationVersionId) {
      // Older live writers can drop the optional field when rewriting the room snapshot.
      const transition =
        await this.dependencies.presentations.getPresentationVersionSlideTransition(
          session.workspaceId,
          session.presentationId,
          session.presentationVersionId,
        );
      if (transition !== undefined) snapshot.slideTransition = transition;
    }
    if (slideTransitionVersion === 1 && snapshot.slideTransition === "slide") {
      delete snapshot.slideTransition;
    }
    if (includeQnaSpotlight && session.status === "active" && this.dependencies.scopedQna) {
      const spotlight = await this.dependencies.scopedQna.getStageSpotlight({
        workspaceId: session.workspaceId,
        scopeId: sessionId,
        now: new Date(),
      });
      if (spotlight) {
        // The spotlight read can outlive revocation or replacement of the stage pass.
        if (await this.dependencies.repository.workspaceDeletionStarted(session.workspaceId)) {
          throw new PresentationSessionServiceError(
            401,
            "UNAUTHORIZED",
            "Stage credential is invalid",
          );
        }
        const current = await this.authorizeCredential(sessionId, stageToken, "stage");
        if (current.status === "active") snapshot.qnaSpotlight = spotlight;
      }
    }
    return snapshot;
  }

  async revokeCompanionPass(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    credentialId: string;
    requestId: string;
  }) {
    const session = await this.sessions.getSessionForWorkspace(input.workspaceId, input.sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    const credential = await this.sessions.revokeCredential(
      input.workspaceId,
      input.sessionId,
      input.credentialId,
      new Date(),
      "companion",
    );
    if (!credential) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Companion pass not found");
    }
    this.sessionUpdatedHandler?.(input.sessionId);
    await this.dependencies.repository.recordAudit({
      workspaceId: input.workspaceId,
      actorId: input.userId,
      action: "presentation.session.companion_pass.revoke",
      targetType: "presentation_live_session",
      targetId: input.sessionId,
      requestId: input.requestId,
      metadata: { credentialId: credential.id },
    });
  }

  async getCompanionSnapshot(
    sessionId: string,
    companionToken: string,
  ): Promise<PresentationCompanionSnapshot> {
    const synchronized = await this.sync({ sessionId, projection: "companion", companionToken });
    return PresentationCompanionSnapshotSchema.parse(synchronized.snapshot);
  }

  async getCompanionRecoveryPacks(sessionId: string, companionToken: string) {
    const session = await this.authorizeCredential(sessionId, companionToken, "companion");
    if (
      !this.dependencies.packs ||
      session.status !== "active" ||
      !session.recoveryPackCardsEnabled ||
      !(await this.dependencies.recoveryPackLiveInsertionEnabled?.(session.workspaceId, session.id))
    ) {
      throw new PresentationSessionServiceError(
        404,
        "NOT_FOUND",
        "Live Recovery Pack insertion is not enabled in this workspace",
      );
    }
    return PresentationCompanionRecoveryPackCatalogSchema.parse({
      packs: await this.dependencies.packs.listPublishedRecoveryPackMetadata(
        session.workspaceId,
        100,
      ),
    });
  }

  async getCompanionPublishedQuestions(sessionId: string, companionToken: string, search = "") {
    const session = await this.authorizeCredential(sessionId, companionToken, "companion");
    if (
      session.status !== "active" ||
      !(await this.dependencies.publishedQuestionLiveInsertionEnabled?.(
        session.workspaceId,
        session.id,
      ))
    )
      throw new PresentationSessionServiceError(
        404,
        "NOT_FOUND",
        "Live published question insertion is not enabled in this workspace",
      );
    return PresentationCompanionPublishedQuestionCatalogSchema.parse(
      await this.dependencies.repository.listPublishedQuizQuestionMetadata(
        session.workspaceId,
        search,
        100,
      ),
    );
  }

  async getHostSnapshot(workspaceId: string, sessionId: string) {
    const session = await this.sessions.getSessionForWorkspace(workspaceId, sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    if (presentationLiveSessionExpired(session)) {
      throw new PresentationSessionServiceError(
        409,
        "PHASE_CLOSED",
        "This Presentation session has expired",
      );
    }
    return this.restHostSnapshot(session);
  }

  async advance(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    expectedRevision: number;
    requestId: string;
  }) {
    const snapshot = await this.liveMutations.advance(input);
    this.sessionUpdatedHandler?.(input.sessionId);
    return snapshot;
  }

  async join(code: string, nickname: string, password?: string) {
    const session = await this.sessions.getSessionByCode(code);
    if (!session || session.status === "finished" || presentationLiveSessionExpired(session)) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Active Presentation not found");
    }
    const institutionPolicy = await this.dependencies.repository.getInstitutionPolicy(
      session.workspaceId,
    );
    if (institutionPolicy.identityRequirement === "institution") {
      throw new PresentationSessionServiceError(
        403,
        "INSTITUTION_AUTH_REQUIRED",
        "This workspace requires institution identity; anonymous code entry is disabled",
      );
    }
    if (session.joinPasswordHash && !password) {
      throw new PresentationSessionServiceError(
        401,
        "PASSWORD_REQUIRED",
        "Enter the room password to join",
      );
    }
    if (!(await verifyRoomPassword(password, session.joinPasswordHash))) {
      throw new PresentationSessionServiceError(
        401,
        "INVALID_PASSWORD",
        "The room password is incorrect",
      );
    }
    const participantToken = `${randomUUID()}.${randomBytes(24).toString("base64url")}`;
    const now = new Date();
    const planParticipantLimit = (
      await roomEntitlements(
        this.dependencies.repository,
        this.dependencies.config,
        "presentation",
        session.id,
        session.workspaceId,
      )
    ).maxParticipants;
    const participantLimit = requiresPresentationTextOpinions(session.content)
      ? Math.min(planParticipantLimit, TEXT_RESPONSE_MAX_PER_ROUND)
      : planParticipantLimit;
    const joined = await this.sessions
      .joinParticipantWithinLimit(
        {
          id: randomUUID(),
          workspaceId: session.workspaceId,
          sessionId: session.id,
          nickname,
          tokenHash: presentationParticipantTokenHash(participantToken),
          joinedAt: now,
          lastSeenAt: now,
        },
        participantLimit,
      )
      .catch((error: unknown) => {
        if (error instanceof WorkspaceDeletionInProgressError) {
          throw new PresentationSessionServiceError(
            404,
            "NOT_FOUND",
            "Active Presentation not found",
          );
        }
        throw error;
      });
    if (joined.status === "closed") {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Active Presentation not found");
    }
    if (joined.status === "full") {
      throw new PresentationSessionServiceError(
        409,
        "PARTICIPANT_LIMIT",
        "This Presentation is full",
      );
    }
    this.recordProductEvents(session.workspaceId, [
      {
        name: "participant_joined",
        occurredAt: joined.participant.joinedAt.toISOString(),
        dimensions: { artifactType: "presentation" },
      },
    ]);
    const currentSession = await this.sessions.getSessionById(session.id);
    if (!currentSession) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Active Presentation not found");
    }
    return {
      workspaceId: currentSession.workspaceId,
      participantToken,
      snapshot: await this.realtimeParticipantSnapshot(currentSession, joined.participant.id),
    };
  }

  async getParticipantSnapshot(sessionId: string, token: string) {
    const { session, participantId } = await this.authorizeParticipant(sessionId, token);
    return {
      workspaceId: session.workspaceId,
      snapshot: await this.realtimeParticipantSnapshot(session, participantId),
    };
  }

  async getParticipantMedia(sessionId: string, mediaId: string, token: string) {
    const { session } = await this.authorizeParticipant(sessionId, token);
    return this.getCurrentMedia(session, mediaId);
  }

  async getHostMedia(workspaceId: string, sessionId: string, mediaId: string) {
    const session = await this.sessions.getSessionForWorkspace(workspaceId, sessionId);
    if (!session || presentationLiveSessionExpired(session)) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Media not found");
    }
    return this.getCurrentMedia(session, mediaId, true);
  }

  async getStageMedia(sessionId: string, mediaId: string, stageToken: string) {
    const session = await this.authorizeCredential(sessionId, stageToken, "stage");
    return this.getCurrentMedia(session, mediaId);
  }

  async getCompanionMedia(sessionId: string, mediaId: string, companionToken: string) {
    const session = await this.authorizeCredential(sessionId, companionToken, "companion");
    return this.getCurrentMedia(session, mediaId);
  }

  private async getCurrentMedia(
    session: PresentationSessionRecord,
    mediaId: string,
    includeNext = false,
  ) {
    const blocks = [presentationCurrentBlock(session)];
    if (includeNext && session.status !== "finished") {
      blocks.push(session.content.blocks[session.currentBlockIndex + 1] ?? null);
    }
    const referenced = blocks.some((block) =>
      block?.kind === "content"
        ? presentationContentBlockMediaIds(block).includes(mediaId)
        : block?.kind === "question" && block.question.mediaId === mediaId,
    );
    if (!referenced) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Media not found");
    }
    const asset = await this.dependencies.repository.getMediaAsset(session.workspaceId, mediaId);
    if (!asset || asset.scanStatus !== "clean") {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Media not found");
    }
    return {
      workspaceId: session.workspaceId,
      media: { id: asset.id, scanStatus: asset.scanStatus },
      downloadUrl: await this.dependencies.storage.createDownloadUrl(asset),
    };
  }

  async sync(input: PresentationSyncRequest): Promise<PresentationSyncResponse> {
    let authorizedSession: PresentationSessionRecord;
    let participantId: string | null = null;
    let snapshot: PresentationRoleSnapshot;
    if (input.projection === "participant") {
      const authorized = await this.authorizeParticipant(input.sessionId, input.participantToken);
      authorizedSession = authorized.session;
      participantId = authorized.participantId;
    } else if (input.projection === "host") {
      authorizedSession = await this.authorizeCredential(
        input.sessionId,
        input.controlToken,
        "host",
      );
    } else {
      authorizedSession = await this.authorizeCredential(
        input.sessionId,
        input.companionToken,
        "companion",
      );
    }
    const projection = await this.consistentProjection(authorizedSession);
    if (!projection) {
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        input.projection === "participant"
          ? "Participant credential is invalid"
          : "Presentation control credential is invalid",
      );
    }
    if (input.projection === "participant") {
      snapshot = await this.realtimeParticipantSnapshot(
        projection.session,
        participantId!,
        projection.data,
      );
    } else if (input.projection === "host") {
      snapshot = await this.realtimeHostSnapshot(projection.session, projection.data);
    } else {
      snapshot = await this.realtimeCompanionSnapshot(projection.session, projection.data);
    }
    return {
      resetRequired: (input.afterSeq ?? 0) !== snapshot.seq,
      events: [],
      snapshot,
    };
  }

  /**
   * Builds a room broadcast from one aggregate read. Explicit sync still refreshes last-seen, but
   * routine fan-out must not turn 250 connected participants into hundreds of database writes and
   * repeated full-response scans for every accepted answer.
   */
  async syncManyByCredentialHash(
    inputs: PresentationHashedSyncRequest[],
    connectedParticipantIds: ReadonlySet<string> = new Set(),
  ): Promise<Array<PresentationSyncResponse | null>> {
    if (!inputs.length) return [];
    const sessionIds = new Set(inputs.map(({ sessionId }) => sessionId));
    if (sessionIds.size !== 1) {
      return inputs.map(() => null);
    }
    const sessionId = inputs[0]!.sessionId;
    let session = await this.sessions.getSessionById(sessionId);
    if (!session || presentationLiveSessionExpired(session)) return inputs.map(() => null);
    const projection = await this.consistentProjection(session);
    if (!projection) return inputs.map(() => null);
    session = projection.session;
    const data = projection.data;
    const participantByTokenHash = new Map(
      data.participants.map((participant) => [participant.tokenHash, participant]),
    );
    let hostSnapshot: PresentationHostSnapshot | null = null;
    let companionSnapshot: PresentationRoleSnapshot | null = null;

    return Promise.all(
      inputs.map(async (input): Promise<PresentationSyncResponse | null> => {
        try {
          let snapshot: PresentationRoleSnapshot;
          if (input.projection === "participant") {
            const participant = participantByTokenHash.get(input.participantTokenHash);
            if (!participant) return null;
            snapshot = await this.realtimeParticipantSnapshot(session, participant.id, data);
          } else if (input.projection === "host") {
            await this.authorizeCredentialHash(input.sessionId, input.controlTokenHash, "host");
            hostSnapshot ??= await this.realtimeHostSnapshot(
              session,
              data,
              connectedParticipantIds,
            );
            snapshot = hostSnapshot;
          } else {
            await this.authorizeCredentialHash(
              input.sessionId,
              input.companionTokenHash,
              "companion",
            );
            companionSnapshot ??= await this.realtimeCompanionSnapshot(
              session,
              data,
              connectedParticipantIds,
            );
            snapshot = companionSnapshot;
          }
          return {
            resetRequired: (input.afterSeq ?? 0) !== snapshot.seq,
            events: [],
            snapshot,
          };
        } catch {
          return null;
        }
      }),
    );
  }

  async command(input: PresentationCommand): Promise<PresentationHostSnapshot> {
    const snapshot = await this.liveMutations.command(input);
    this.sessionUpdatedHandler?.(input.sessionId);
    return snapshot;
  }

  async companionCommand(
    input: PresentationCompanionCommand,
  ): Promise<PresentationCompanionSnapshot> {
    const snapshot = await this.liveMutations.companionCommand(input);
    this.sessionUpdatedHandler?.(input.sessionId);
    return snapshot;
  }

  async submitResponse(
    input: SubmitPresentationResponseInput | (PresentationResponseSubmit & { receivedAt?: Date }),
  ): Promise<PresentationResponseAck> {
    return this.liveMutations.submitResponse(input);
  }

  async submitLegacyResponse(input: {
    sessionId: string;
    participantToken: string;
    response: PresentationSessionResponse;
    receivedAt?: Date;
  }) {
    return this.liveMutations.submitLegacyResponse(input);
  }

  /** A private queue always requires a live host pass, including when a creator cookie exists. */
  async getTextModerationPage(
    sessionId: string,
    token: string,
    query: PresentationTextModerationQuery,
  ) {
    const { session, credentialId } = await this.authorizeTextHost(sessionId, token);
    try {
      return PresentationTextModerationPageSchema.parse(
        await this.sessions.getTextModerationPage({
          ...query,
          workspaceId: session.workspaceId,
          sessionId,
          hostCredentialId: credentialId,
        }),
      );
    } catch (error) {
      this.textReadError(error);
    }
  }

  async moderateTextResponse(
    sessionId: string,
    token: string,
    responseId: string,
    input: PresentationTextModerationRequest,
  ) {
    const { session, credentialId } = await this.authorizeTextHost(sessionId, token);
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          sessionId,
          responseId: responseId.toLowerCase(),
          hostCredentialId: credentialId,
          expectedRevision: input.expectedRevision,
          expectedModerationVersion: input.expectedModerationVersion,
          status: input.status,
        }),
      )
      .digest("hex");
    const result = await this.sessions.moderateTextResponse({
      ...input,
      sessionId,
      responseId,
      workspaceId: session.workspaceId,
      hostCredentialId: credentialId,
      requestHash,
      occurredAt: new Date(),
    });
    if (result.status === "stale")
      throw new PresentationSessionServiceError(
        409,
        "STALE_SESSION",
        "This response changed. Refresh the moderation queue before continuing.",
        {
          expectedRevision: input.expectedRevision,
          currentRevision: result.session.revision,
          expectedModerationVersion: input.expectedModerationVersion,
          currentModerationVersion: result.actualModerationVersion,
        },
      );
    if (result.status === "idempotency_conflict")
      throw new PresentationSessionServiceError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "This command key was already used for a different request",
      );
    if (result.status === "phase_closed")
      throw new PresentationSessionServiceError(
        409,
        "PHASE_CLOSED",
        "Text moderation is closed for this session or response",
      );
    if (result.status === "unauthorized")
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        "Presentation control credential is invalid",
      );
    if (result.status === "not_found")
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Text response not found");
    if (result.status === "limit_reached")
      throw new PresentationSessionServiceError(
        422,
        "VALIDATION_ERROR",
        "Text moderation command limit reached",
      );
    if (result.status !== "accepted" && result.status !== "duplicate")
      throw new Error("Unexpected moderation outcome");
    const { receipt } = result;
    // PostgreSQL UUID columns fold case; retain the frozen authored spelling on the wire.
    // The original receipt, stored response, and request fingerprint remain unchanged.
    const response = presentationResponsesForContent(result.session.content, [result.response])[0]!;
    const ack = PresentationTextModerationAckSchema.parse({
      sessionId,
      revision: result.session.revision,
      seq: result.session.eventSeq,
      accepted: true,
      duplicate: result.status === "duplicate",
      receipt: {
        commandId: receipt.commandId,
        responseId: receipt.responseId,
        blockId: response.blockId,
        previousStatus: receipt.previousStatus,
        status: receipt.status,
        expectedRevision: receipt.expectedRevision,
        expectedModerationVersion: receipt.expectedModerationVersion,
        resultingModerationVersion: receipt.resultingModerationVersion,
        acceptedAt: receipt.acceptedAt.toISOString(),
      },
      response: {
        responseId: response.id,
        blockId: response.blockId,
        status: response.moderationStatus,
        moderationVersion: response.moderationVersion,
      },
    });
    if (result.status === "accepted") this.sessionUpdatedHandler?.(sessionId);
    return ack;
  }

  async getTextResponseResults(input: {
    sessionId: string;
    query: PresentationTextResultsQuery;
    token?: string;
    creator?: { workspaceId: string; userId: string };
  }) {
    const { sessionId, query } = input;
    let session: PresentationSessionRecord;
    let actor: PresentationTextReadActor;
    if (query.role === "creator") {
      if (!input.creator)
        throw new PresentationSessionServiceError(
          401,
          "UNAUTHORIZED",
          "Creator authentication is required",
        );
      const found = await this.sessions.getSessionForWorkspace(
        input.creator.workspaceId,
        sessionId,
      );
      if (!found || presentationLiveSessionExpired(found))
        throw new PresentationSessionServiceError(
          404,
          "NOT_FOUND",
          "Presentation session not found",
        );
      session = found;
      actor = { role: "creator", userId: input.creator.userId };
    } else if (query.role === "participant") {
      const authorized = await this.authorizeParticipant(sessionId, input.token ?? "");
      session = authorized.session;
      actor = { role: "participant", participantId: authorized.participantId };
    } else {
      session = await this.authorizeCredential(sessionId, input.token ?? "", query.role);
      const credential = await this.sessions.findValidCredential(
        sessionId,
        presentationParticipantTokenHash(input.token ?? ""),
        query.role,
        new Date(),
      );
      if (!credential)
        throw new PresentationSessionServiceError(
          401,
          "UNAUTHORIZED",
          "Presentation control credential is invalid",
        );
      actor = { role: query.role, credentialId: credential.id };
    }
    try {
      return PresentationTextResponseResultsSchema.parse(
        await this.sessions.getTextResponseResults({
          ...query,
          workspaceId: session.workspaceId,
          sessionId,
          actor,
        }),
      );
    } catch (error) {
      this.textReadError(error);
    }
  }

  private async authorizeTextHost(sessionId: string, token: string) {
    const session = await this.authorizeCredential(sessionId, token, "host");
    const credential = await this.sessions.findValidCredential(
      sessionId,
      presentationParticipantTokenHash(token),
      "host",
      new Date(),
    );
    if (!credential || credential.workspaceId !== session.workspaceId)
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        "Presentation control credential is invalid",
      );
    return { session, credentialId: credential.id };
  }

  private textReadError(error: unknown): never {
    if (error instanceof PresentationTextReadError) {
      const status = error.code === "UNAUTHORIZED" ? 401 : error.code === "NOT_FOUND" ? 404 : 409;
      throw new PresentationSessionServiceError(
        status,
        error.code,
        error.code === "CONFLICT"
          ? "The room changed. Refresh this page of results."
          : "Text responses are unavailable",
      );
    }
    throw error;
  }

  async getReport(
    workspaceId: string,
    sessionId: string,
    includeSessionContext = false,
    includeQuickChecks = false,
    includeOpinionResults = false,
    includeTextResults = false,
    includeNavigation = false,
    includeInteractions = false,
  ) {
    const session = await this.sessions.getSessionForWorkspace(workspaceId, sessionId);
    if (!session) {
      throw new PresentationSessionServiceError(404, "NOT_FOUND", "Presentation session not found");
    }
    if (session.status !== "finished") {
      throw new PresentationSessionServiceError(
        409,
        "PHASE_CLOSED",
        "The Presentation report is available after the session finishes",
      );
    }
    const stored = await this.sessions.getReport(workspaceId, sessionId);
    if (!stored) {
      throw new PresentationSessionServiceError(
        503,
        "REPORT_UNAVAILABLE",
        "The Presentation report has not been queued for reconciliation",
      );
    }
    let report = null;
    if (stored.status === "ready") {
      report = PresentationReportSchema.parse(stored.payload);
    } else if (stored.status === "pending") {
      // Keep the original `/v1` response useful immediately after finish while the durable worker
      // reconciles the same immutable inputs in the background. Existing clients can continue to
      // read `report`; newer clients can also observe `reportStatus`.
      const [participants, responses, timeline, textEvidence] = await Promise.all([
        this.sessions.listParticipants(sessionId),
        this.sessions.listResponses(sessionId),
        this.sessions.listTimeline(sessionId),
        requiresPresentationTextOpinions(session.content)
          ? this.sessions.getTextReportEvidence({ workspaceId, sessionId })
          : Promise.resolve([]),
      ]);
      report = generatePresentationReport({
        session,
        participants,
        responses,
        timeline,
        textEvidence,
      });
    }
    const envelope = PresentationReportEnvelopeSchema.parse({
      reportStatus: stored.status,
      report: report
        ? presentationReportRestProjection(
            report,
            includeQuickChecks,
            includeOpinionResults,
            includeTextResults,
            includeNavigation,
            includeInteractions,
          )
        : null,
    });
    return includeSessionContext
      ? PresentationReportWithSessionContextEnvelopeSchema.parse({
          ...envelope,
          sessionContext: { timeMode: session.settings.timeMode },
        })
      : envelope;
  }

  async workspaceForCode(code: string) {
    return (await this.sessions.getSessionByCode(code))?.workspaceId ?? null;
  }

  async workspaceForSession(sessionId: string) {
    return (await this.sessions.getSessionById(sessionId))?.workspaceId ?? null;
  }

  private async authorizeParticipant(sessionId: string, token: string) {
    const session = await this.sessions.getSessionById(sessionId);
    if (!session || presentationLiveSessionExpired(session)) {
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        "Participant credential is invalid",
      );
    }
    const participant = await this.sessions.findParticipant(
      sessionId,
      presentationParticipantTokenHash(token),
    );
    if (!participant) {
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        "Participant credential is invalid",
      );
    }
    return { session, participantId: participant.id };
  }

  private async authorizeCredential(
    sessionId: string,
    token: string,
    role: PresentationSessionCredentialRole,
  ) {
    return this.authorizeCredentialHash(sessionId, presentationParticipantTokenHash(token), role);
  }

  private async authorizeCredentialHash(
    sessionId: string,
    tokenHash: string,
    role: PresentationSessionCredentialRole,
  ) {
    const session = await this.sessions.getSessionById(sessionId);
    if (!session || presentationLiveSessionExpired(session)) {
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        "Presentation control credential is invalid",
      );
    }
    const credential = await this.sessions.findValidCredential(
      sessionId,
      tokenHash,
      role,
      new Date(),
    );
    if (!credential || credential.workspaceId !== session.workspaceId) {
      throw new PresentationSessionServiceError(
        401,
        "UNAUTHORIZED",
        "Presentation control credential is invalid",
      );
    }
    return session;
  }

  private async realtimeHostSnapshot(
    session: PresentationSessionRecord,
    projectionData?: PresentationProjectionData,
    connectedParticipantIds: ReadonlySet<string> = new Set(),
  ): Promise<PresentationHostSnapshot> {
    const data = projectionData ?? (await this.projectionData(session));
    return buildPresentationHostSnapshot(session, data, connectedParticipantIds);
  }

  private async restHostSnapshot(session: PresentationSessionRecord) {
    let connectedParticipantIds: ReadonlySet<string> = new Set();
    if (this.connectedParticipantIdsProvider) {
      try {
        connectedParticipantIds = await this.connectedParticipantIdsProvider(session.id);
      } catch {
        // Persisted heartbeat recency remains the conservative fallback if adapter presence fails.
      }
    }
    return {
      ...(await this.realtimeHostSnapshot(session, undefined, connectedParticipantIds)),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }

  private async realtimeParticipantSnapshot(
    session: PresentationSessionRecord,
    participantId: string,
    projectionData?: PresentationProjectionData,
  ): Promise<PresentationParticipantSnapshot> {
    const data = projectionData ?? (await this.projectionData(session));
    return buildPresentationParticipantSnapshot(session, participantId, data);
  }

  private async realtimeCompanionSnapshot(
    session: PresentationSessionRecord,
    projectionData?: PresentationProjectionData,
    connectedParticipantIds: ReadonlySet<string> = new Set(),
  ): Promise<PresentationCompanionSnapshot> {
    const data = projectionData ?? (await this.projectionData(session));
    return buildPresentationCompanionSnapshot(
      session,
      data,
      connectedParticipantIds,
      Boolean(
        this.dependencies.packs &&
        (await this.dependencies.recoveryPackLiveInsertionEnabled?.(
          session.workspaceId,
          session.id,
        )) &&
        presentationCanInsertRecoveryPack(session),
      ),
      Boolean(
        (await this.dependencies.quickCheckLiveInsertionEnabled?.(
          session.workspaceId,
          session.id,
        )) && presentationCanInsertQuickCheck(session),
      ),
      Boolean(
        (await this.dependencies.publishedQuestionLiveInsertionEnabled?.(
          session.workspaceId,
          session.id,
        )) && presentationCanInsertPublishedQuestion(session),
      ),
    );
  }

  private async projectionData(
    session: PresentationSessionRecord,
  ): Promise<PresentationProjectionData> {
    const [participants, responses, timeline] = await Promise.all([
      this.sessions.listParticipants(session.id),
      this.sessions.listResponses(session.id),
      this.sessions.listTimeline(session.id),
    ]);
    return buildPresentationProjectionData(session, participants, responses, timeline);
  }

  private async consistentProjection(
    initialSession: PresentationSessionRecord,
  ): Promise<{ session: PresentationSessionRecord; data: PresentationProjectionData } | null> {
    let session = initialSession;
    if (presentationLiveSessionExpired(session)) return null;
    // Participant and response lists are separate repository reads. Confirm the aggregate fence
    // after collecting them so explicit reconnects and room broadcasts cannot label a mixed
    // projection with an older sequence or expose results from a newly opened question.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const data = await this.projectionData(session);
      const confirmed = await this.sessions.getSessionById(session.id);
      if (!confirmed || presentationLiveSessionExpired(confirmed)) return null;
      if (confirmed.eventSeq === session.eventSeq) {
        return { session: confirmed, data };
      }
      session = confirmed;
    }
    throw new PresentationBroadcastConsistencyError(session.id);
  }

  private async hostSnapshot(session: PresentationSessionRecord) {
    const [participants, responses] = await Promise.all([
      this.sessions.listParticipants(session.id),
      this.sessions.listResponses(session.id),
    ]);
    return buildPresentationListSnapshot(session, participants, responses);
  }
}
