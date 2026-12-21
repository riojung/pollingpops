import type { PoolClient } from "pg";
import type {
  CanvasBoardCreate,
  CanvasBoardGuestView,
  CanvasBoardInvitation,
  CanvasBoardMutation,
  CanvasBoardMutationResponse,
  CanvasBoardRole,
  CanvasBoardView,
  CanvasObject,
  CanvasBoardEvent,
  IdeaBoardStored,
  CanvasCommentThread,
  CanvasTimer,
  CanvasVersionMetadata,
  CanvasFacilitationView,
  CanvasFacilitationMutation,
  CanvasFacilitationResponse,
  CanvasVersionView,
  CanvasGuestFacilitationView,
  CanvasBoardGroupGrant,
  CanvasBoardSharing,
  CanvasBoardShareGroups,
} from "@openround/contracts";
import type {
  OrganizationRecord,
  OrganizationMemberRecord,
  PlatformSubscription,
  UserLicenseAssignment,
} from "./platform-types.js";
import type { MediaAssetCreateInput, MediaAssetRecord } from "./types.js";

export type CanvasClock = Date | (() => Date);
export interface CanvasActor {
  userId: string;
}
export interface CanvasBoardAuthorization {
  boardId: string;
  workspaceId: string;
  canvasSeq: number;
  sourceRevision: number | null;
  role: CanvasBoardRole;
  capabilities: CanvasBoardView["capabilities"];
  expiresAt: string;
}
export interface CanvasBoardStored {
  schemaVersion: 1 | 2 | 3 | 4;
  id: string;
  workspaceId: string;
  organizationId: string;
  ownerUserId: string;
  title: string;
  boardType: "team" | "workshop";
  sourceBoardId: string | null;
  status: "active" | "archived";
  canvasSeq: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  creationKey: string;
  creationHash: string;
  uploadCount: number;
  uploadBytes: number;
}
export type CanvasRecentBoardMetadata = Pick<
  CanvasBoardView,
  | "id"
  | "workspaceId"
  | "title"
  | "boardType"
  | "sourceBoardId"
  | "status"
  | "updatedAt"
  | "role"
  | "capabilities"
>;
export interface CanvasRecentMetadata {
  boards: CanvasRecentBoardMetadata[];
  total: number;
  linkedSourceBoardIds: string[];
}
export interface CanvasRecentMetadataCandidates {
  boards: CanvasBoardStored[];
  total: number;
  linkedSourceBoardIds: string[];
}
export interface CanvasReceipt {
  operationId: string;
  actorId: string;
  hash: string;
  canvasSeq: number;
  // Last undo/redo action order; canvasSeq remains the original idempotent acknowledgement.
  historySeq?: number;
  type: string;
  before: CanvasObject[];
  after: CanvasObject[];
  undone: boolean;
  undoable: boolean;
  objectVersions?: Record<string, number>;
  facilitationEntities?: { threadId?: string; messageId?: string; versionId?: string };
}
export interface CanvasState {
  board: CanvasBoardStored;
  objects: CanvasObject[];
  grants: Array<{
    userId: string;
    role: "facilitator" | "editor" | "viewer";
    createdAt: string;
    label?: string;
  }>;
  invitations: CanvasBoardInvitation[];
  groupGrants?: CanvasBoardGroupGrant[];
  receipts: CanvasReceipt[];
  facilitation?: CanvasFacilitationStored;
}
/** Current-scene projection only. It cannot be passed to put(): it is not CanvasState. */
export type CanvasSceneRead = Readonly<
  Pick<CanvasState, "board" | "objects" | "grants" | "invitations">
>;
export interface CanvasHistoryHeads {
  readonly undoOperationId: string | null;
  readonly redoOperationId: string | null;
}
export interface CanvasSnapshotRead extends CanvasSceneRead {
  readonly historyHeads: CanvasHistoryHeads;
}
export interface CanvasSavedVersion {
  metadata: CanvasVersionMetadata;
  objects: CanvasObject[];
}
export interface CanvasFacilitationStored {
  threads: CanvasCommentThread[];
  timer: CanvasTimer;
  versions: CanvasSavedVersion[];
}
export interface CanvasMediaUpload {
  boardId: string;
  uploaderUserId: string;
  asset: MediaAssetRecord;
}
export interface CanvasAccessContext {
  workspace: {
    id: string;
    name: string;
    organizationId: string;
    ownerId: string;
    status: string;
    retentionDays: number;
    membership: "owner" | "editor" | "viewer" | null;
  };
  user: { userId: string; email: string; verified: boolean } | null;
  organization: OrganizationRecord | null;
  member: OrganizationMemberRecord | null;
  subscription: PlatformSubscription | null;
  assignments: UserLicenseAssignment[];
  commercialHold: boolean;
  workspaceDeleting: boolean;
  workspaceLicensed: boolean;
}
export interface CanvasSharingGroup {
  id: string;
  name: string;
  memberCount: number;
}
export interface CanvasTransaction {
  /** Internal shared transaction for same-workspace authoring link authorization. */
  sqlClient?: PoolClient;
  metadata(id: string): Promise<CanvasBoardStored | null>;
  creation(workspaceId: string, operationId: string): Promise<CanvasBoardStored | null>;
  countWorkspace(workspaceId: string, now: Date): Promise<number>;
  timer(boardId: string, lock?: boolean): Promise<CanvasTimer>;
  grant(boardId: string, userId: string): Promise<CanvasState["grants"][number] | null>;
  groupRoles(boardId: string, userId: string, lock?: boolean): Promise<CanvasBoardGroupGrant[]>;
  sharingGroups(
    workspaceId: string,
    userId: string,
    activeOnly?: boolean,
  ): Promise<CanvasSharingGroup[]>;
  sharingGroup(workspaceId: string, groupId: string): Promise<CanvasSharingGroup | null>;
  sourceMetadata(
    id: string,
    guestHash?: string,
    lock?: boolean,
  ): Promise<
    | (Pick<
        IdeaBoardStored,
        "id" | "workspaceId" | "revision" | "status" | "closesAt" | "expiresAt"
      > & { guestPresent: boolean })
    | null
  >;
  list(): Promise<CanvasBoardStored[]>;
  workshopLayoutCandidates(query: {
    workspaceId: string;
    userId: string;
    targetBoardId: string;
    cursor?: string;
    limit: number;
    now: Date;
  }): Promise<Array<Pick<CanvasBoardStored, "id" | "title">>>;
  /** Actor-scoped count and bounded recent metadata; never reads scene or receipt rows. */
  recentMetadata(
    workspaceId: string,
    userId: string,
    limit: number,
    now: Date,
  ): Promise<CanvasRecentMetadataCandidates>;
  get(id: string, lock?: boolean): Promise<CanvasState | null>;
  snapshot(id: string, actorId: string): Promise<CanvasSnapshotRead | null>;
  put(state: CanvasState, insert?: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  access(workspaceId: string, userId: string): Promise<CanvasAccessContext | null>;
  lockCreatorSession(
    sessionId: string,
    userId: string,
    workspaceId: string,
    now: () => Date,
  ): Promise<void>;
  findUser(
    email: string,
    organizationId: string,
  ): Promise<{ userId: string; email: string } | null>;
  source(id: string, lock?: boolean): Promise<IdeaBoardStored | null>;
  putSource(row: IdeaBoardStored): Promise<void>;
  emit(event: CanvasBoardEvent, expiresAt: string): Promise<void>;
  invitation(id: string): Promise<{ boardId: string } | null>;
  media(boardId: string, mediaId: string): Promise<CanvasMediaUpload | null>;
  reserveMedia(
    board: CanvasBoardStored,
    userId: string,
    input: MediaAssetCreateInput,
  ): Promise<MediaAssetRecord>;
  syncMedia(state: CanvasState): Promise<void>;
}
export type CanvasRun = <T>(
  actor: CanvasActor | null,
  scope: {
    boardId?: string;
    workspaceId?: string;
    sourceBoardId?: string;
    guestHash?: string;
    invitationId?: string;
  },
  work: (tx: CanvasTransaction) => Promise<T>,
) => Promise<T>;
export interface CanvasBoardRepositoryApi {
  sharing(actor: CanvasActor, id: string, clock?: CanvasClock): Promise<CanvasBoardSharing>;
  shareGroups(
    actor: CanvasActor,
    id: string,
    input: CanvasBoardShareGroups,
    clock?: CanvasClock,
  ): Promise<CanvasBoardSharing>;
  revokeGroup(
    actor: CanvasActor,
    id: string,
    groupId: string,
    operationId: string,
    clock?: CanvasClock,
  ): Promise<CanvasBoardSharing>;
  groupBoards(
    actor: CanvasActor,
    workspaceId: string,
    groupId: string,
    clock?: CanvasClock,
  ): Promise<CanvasBoardView[]>;
  getFacilitation(
    actor: CanvasActor,
    id: string,
    clock?: CanvasClock,
  ): Promise<CanvasFacilitationView>;
  facilitate(
    actor: CanvasActor,
    id: string,
    input: CanvasFacilitationMutation,
    clock?: CanvasClock,
  ): Promise<CanvasFacilitationResponse>;
  getVersion(
    actor: CanvasActor,
    id: string,
    versionId: string,
    clock?: CanvasClock,
  ): Promise<CanvasVersionView>;
  getGuestFacilitation(
    sourceBoardId: string,
    tokenHash: string,
    clock?: CanvasClock,
  ): Promise<CanvasGuestFacilitationView | null>;
  authorizeVersionMedia(
    actor: CanvasActor,
    id: string,
    versionId: string,
    mediaId: string,
    clock?: CanvasClock,
  ): Promise<{ workspaceId: string }>;
  create(
    actor: CanvasActor,
    input: CanvasBoardCreate,
    clock?: CanvasClock,
  ): Promise<CanvasBoardView>;
  list(
    actor: CanvasActor,
    query?: { scope?: "all" | "owned" | "shared" | "archived" },
    clock?: CanvasClock,
  ): Promise<CanvasBoardView[]>;
  get(actor: CanvasActor, id: string, clock?: CanvasClock): Promise<CanvasBoardView>;
  command(
    actor: CanvasActor,
    id: string,
    mutation: CanvasBoardMutation,
    clock?: CanvasClock,
  ): Promise<CanvasBoardMutationResponse>;
  getGuest(
    sourceBoardId: string,
    tokenHash: string,
    clock?: CanvasClock,
  ): Promise<CanvasBoardGuestView | null>;
}
