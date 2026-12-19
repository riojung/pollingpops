import type { AuthoringAiOperation } from "@openround/contracts";
import type { PoolClient } from "pg";
import {
  authoringAiCloudSettingsFromStore,
  type AuthoringAiCloudSettingsRepository,
} from "./authoring-ai-cloud-settings.js";
import { authoringPausedSql, memoryAuthoringPaused } from "./authoring-worker-control.js";
import { MemoryRepository } from "./memory.js";
import { getMemoryPlatformRepository, MemoryPlatformStore } from "./platform-memory.js";
import { PostgresPlatformStore } from "./platform-postgres.js";
import {
  assertPlatformAuditDetails,
  PlatformService,
  type PlatformStore,
} from "./platform-service.js";
import {
  PlatformError,
  type OrganizationRecord,
  type OrganizationWorkspaceRecord,
  type PlatformRepository,
} from "./platform-types.js";
import { PostgresRepository } from "./postgres.js";
import type { CreatorContext, Repository } from "./types.js";

export interface AuthoringAiRegistryProfile {
  id: string;
  revision: number;
  provider: string;
  model: string;
  modelVersion: string;
  processingRegion: string;
  storageRegion: string;
  structuredOutput: boolean;
  operations: AuthoringAiOperation[];
  credentialRef?: string;
  credentialVersion?: string;
}

export type AuthoringAiProbeResult =
  "passed" | "http_error" | "invalid_response" | "unreachable" | "timed_out";

interface OperatorStamp {
  actorId: string;
  at: string;
}

export interface AuthoringAiRegistryRow {
  profile: AuthoringAiRegistryProfile;
  fingerprint: string;
  version: number;
  status: "registered" | "tested" | "approved" | "revoked";
  test: (OperatorStamp & { result: AuthoringAiProbeResult }) | null;
  approved: OperatorStamp | null;
}

interface OperatorAction {
  actorId: string;
  reason: string;
  requestId: string;
}

export interface AuthoringAiRegistryRegistration extends OperatorAction {
  profile: AuthoringAiRegistryProfile;
  fingerprint: string;
}

export interface AuthoringAiRegistryAction extends OperatorAction {
  id: string;
  revision: number;
  expectedVersion: number;
}

export interface AuthoringAiDeployment {
  id: string;
  revision: number;
  fingerprint: string;
}

interface AuthoringAiDispatchCandidates {
  primary?: AuthoringAiDeployment;
  fallback?: AuthoringAiDeployment;
}

interface AuthoringAiDispatchState {
  paused: boolean;
  primaryApproved: boolean;
  fallbackApproved: boolean;
}

export interface AuthoringAiRegistryRepository {
  list(limit?: number): Promise<AuthoringAiRegistryRow[]>;
  get(id: string, revision: number): Promise<AuthoringAiRegistryRow | null>;
  getDispatchState(candidates: AuthoringAiDispatchCandidates): Promise<AuthoringAiDispatchState>;
  register(input: AuthoringAiRegistryRegistration): Promise<AuthoringAiRegistryRow | null>;
  recordTest(
    input: AuthoringAiRegistryAction & { result: AuthoringAiProbeResult },
  ): Promise<AuthoringAiRegistryRow | null>;
  approve(input: AuthoringAiRegistryAction): Promise<AuthoringAiRegistryRow | null>;
  revoke(input: AuthoringAiRegistryAction): Promise<AuthoringAiRegistryRow | null>;
  /** Bind registry changes, operator authorization and command receipts to one transaction. */
  withOperatorTransaction<T>(
    work: (
      registry: AuthoringAiRegistryRepository,
      platform: PlatformRepository,
      settings: AuthoringAiCloudSettingsRepository,
    ) => Promise<T>,
  ): Promise<T>;
}

type RegistryAction = "registered" | "tested" | "approved" | "revoked";
const maxRegistryInteger = 2_147_483_647;

function isRegistryInteger(value: number) {
  return Number.isInteger(value) && value > 0 && value <= maxRegistryInteger;
}

interface RegistryRows {
  list(limit: number): Promise<AuthoringAiRegistryRow[]>;
  get(id: string, revision: number): Promise<AuthoringAiRegistryRow | null>;
  getDispatchState: AuthoringAiRegistryRepository["getDispatchState"];
  insert(row: AuthoringAiRegistryRow): Promise<boolean>;
  update(row: AuthoringAiRegistryRow, expectedVersion: number): Promise<boolean>;
}

function publicProfile(profile: AuthoringAiRegistryProfile): AuthoringAiRegistryProfile {
  const { credentialRef, credentialVersion } = profile;
  if (
    (credentialRef !== undefined || credentialVersion !== undefined) &&
    (typeof credentialRef !== "string" ||
      !/^[a-z][a-z0-9_-]{0,63}$/u.test(credentialRef) ||
      typeof credentialVersion !== "string" ||
      !/^[!-~]{1,120}$/u.test(credentialVersion))
  )
    throw new PlatformError("VALIDATION_ERROR", "Invalid provider credential reference or version");

  return {
    id: profile.id,
    revision: profile.revision,
    provider: profile.provider,
    model: profile.model,
    modelVersion: profile.modelVersion,
    processingRegion: profile.processingRegion,
    storageRegion: profile.storageRegion,
    structuredOutput: profile.structuredOutput,
    operations: [...profile.operations],
    ...(credentialRef && credentialVersion ? { credentialRef, credentialVersion } : {}),
  };
}

function evidence(row: AuthoringAiRegistryRow | null) {
  if (!row) return null;
  return {
    profile: row.profile,
    version: row.version,
    status: row.status,
    test: row.test,
    approved: row.approved,
  };
}

async function appendRegistryAudit(
  store: PlatformStore,
  { actorId, reason, requestId }: OperatorAction,
  action: RegistryAction,
  before: AuthoringAiRegistryRow | null,
  after: AuthoringAiRegistryRow,
) {
  await new PlatformService(store).appendAuditEvent({
    actorId,
    organizationId: null,
    action: `authoring_ai.provider_${action}`,
    targetId: `${after.profile.id}:${after.profile.revision}`,
    reason,
    requestId,
    before: evidence(before),
    after: evidence(after),
  });
}

class AuthoringAiRegistry implements AuthoringAiRegistryRepository {
  constructor(
    private readonly platformStore: PlatformStore,
    private readonly rows: (store: PlatformStore) => RegistryRows,
  ) {}

  private read<T>(work: (rows: RegistryRows) => Promise<T>) {
    const store = this.platformStore;
    if (store instanceof MemoryPlatformStore) return work(this.rows(store));
    return store.transaction("read", (store) => work(this.rows(store)));
  }

  async list(limit = 100) {
    if (!Number.isSafeInteger(limit) || limit < 0)
      throw new PlatformError("VALIDATION_ERROR", "Registry limit must be a nonnegative integer");
    return this.read((rows) => rows.list(limit));
  }

  async get(id: string, revision: number) {
    if (!isRegistryInteger(revision)) return null;
    return this.read((rows) => rows.get(id, revision));
  }

  getDispatchState({ primary, fallback }: AuthoringAiDispatchCandidates) {
    return this.read((rows) =>
      rows.getDispatchState({
        primary: primary && isRegistryInteger(primary.revision) ? primary : undefined,
        fallback: fallback && isRegistryInteger(fallback.revision) ? fallback : undefined,
      }),
    );
  }

  withOperatorTransaction<T>(
    work: (
      registry: AuthoringAiRegistryRepository,
      platform: PlatformRepository,
      settings: AuthoringAiCloudSettingsRepository,
    ) => Promise<T>,
  ): Promise<T> {
    return this.platformStore.transaction("operator", (store) =>
      work(
        new AuthoringAiRegistry(store, this.rows),
        new PlatformService(store),
        authoringAiCloudSettingsFromStore(store),
      ),
    );
  }

  async register(input: AuthoringAiRegistryRegistration) {
    assertPlatformAuditDetails(input);
    if (!isRegistryInteger(input.profile.revision) || !input.profile.id)
      throw new PlatformError("VALIDATION_ERROR", "Invalid provider revision identity");
    if (!/^[0-9a-f]{64}$/.test(input.fingerprint))
      throw new PlatformError("VALIDATION_ERROR", "Invalid provider configuration fingerprint");
    const next: AuthoringAiRegistryRow = {
      profile: publicProfile(input.profile),
      fingerprint: input.fingerprint,
      status: "registered",
      version: 1,
      test: null,
      approved: null,
    };
    return this.platformStore.transaction("operator", async (store) => {
      if (!(await this.rows(store).insert(next))) return null;
      await appendRegistryAudit(store, input, "registered", null, next);
      return next;
    });
  }

  private transition(
    input: AuthoringAiRegistryAction,
    action: RegistryAction,
    apply: (row: AuthoringAiRegistryRow, stamp: OperatorStamp) => AuthoringAiRegistryRow | null,
  ) {
    return this.platformStore.transaction("operator", async (store) => {
      assertPlatformAuditDetails(input);
      const { id, revision, expectedVersion, actorId } = input;
      if (
        !isRegistryInteger(revision) ||
        !isRegistryInteger(expectedVersion) ||
        expectedVersion === maxRegistryInteger
      )
        return null;
      const rows = this.rows(store);
      const previous = await rows.get(id, revision);
      if (!previous || previous.version !== expectedVersion) return null;
      const next = apply(previous, { actorId, at: new Date().toISOString() });
      if (!next) return null;
      next.version = previous.version + 1;
      if (!(await rows.update(next, expectedVersion))) return null;
      await appendRegistryAudit(store, input, action, previous, next);
      return next;
    });
  }

  recordTest(input: AuthoringAiRegistryAction & { result: AuthoringAiProbeResult }) {
    return this.transition(input, "tested", (row, stamp) =>
      row.status === "approved"
        ? null
        : { ...row, status: "tested", test: { ...stamp, result: input.result }, approved: null },
    );
  }

  approve(input: AuthoringAiRegistryAction) {
    return this.transition(input, "approved", (row, stamp) =>
      row.status === "tested" && row.test?.result === "passed" && row.test.actorId !== stamp.actorId
        ? { ...row, status: "approved", approved: stamp }
        : null,
    );
  }

  revoke(input: AuthoringAiRegistryAction) {
    return this.transition(input, "revoked", (row) =>
      row.status === "approved" ? { ...row, status: "revoked", approved: null } : null,
    );
  }
}

const registryKind = "authoring_ai_provider_registry";
const profileKey = (id: string, revision: number) => JSON.stringify([id, revision]);

export function memoryAuthoringProviderApproved(
  store: MemoryPlatformStore,
  { id, revision, fingerprint }: AuthoringAiDeployment,
  operation?: AuthoringAiOperation,
) {
  const row = store.getSync<AuthoringAiRegistryRow>(registryKind, profileKey(id, revision));
  return (
    row?.status === "approved" &&
    row.fingerprint === fingerprint &&
    (!operation || row.profile.operations.includes(operation))
  );
}

export type RoundBriefDispatchState = "allowed" | "paused" | "unavailable" | "identity_changed";

type RoundBriefDispatchIdentity = {
  actorId: string;
  workspaceId: string;
  now: Date;
  presentation?: boolean;
};
type RoundBriefDispatchInput = RoundBriefDispatchIdentity &
  ({ tokenHash: string } | { sessionId: string });

export async function getRoundBriefCreatorBySession(
  repository: Repository,
  { sessionId, actorId, workspaceId, now }: RoundBriefDispatchIdentity & { sessionId: string },
): Promise<CreatorContext | null> {
  if (!(repository instanceof MemoryRepository || repository instanceof PostgresRepository))
    return null;
  const creator = await repository.getCreatorBySessionId(sessionId, now);
  return creator?.userId === actorId && creator.workspaceId === workspaceId ? creator : null;
}

const roundBriefWorkspaceAvailableSql = `workspace.platform_status = 'active'
  AND organization.status = 'active' AND workspace.deletion_started_at IS NULL
  AND NOT (workspace.authoring_ai_disabled_operations && ARRAY['round_source', 'round_brief'])`;

export const roundBriefDispatchAvailableSql = `${roundBriefWorkspaceAvailableSql}
  AND NOT ${authoringPausedSql}`;

export const roundBriefPresentationAvailableSql = `NOT (
  workspace.authoring_ai_disabled_operations && ARRAY['presentation_outline']
)`;

export const roundBriefDispatchSessionSql = `FROM creator_sessions session
  JOIN users actor ON actor.id = session.user_id AND actor.deleted_at IS NULL
  JOIN workspace_members membership ON membership.user_id = actor.id
    AND membership.workspace_id = session.active_workspace_id
  JOIN workspaces workspace ON workspace.id = membership.workspace_id
  LEFT JOIN organizations organization ON organization.id = workspace.organization_id`;

export async function readPostgresRoundBriefDispatchState(
  client: PoolClient,
  input: RoundBriefDispatchInput,
): Promise<RoundBriefDispatchState> {
  const byId = "sessionId" in input;
  const {
    rows: [row],
  } = await client.query<{ role: CreatorContext["role"]; available: boolean; paused: boolean }>(
    `SELECT membership.role, (${roundBriefWorkspaceAvailableSql}
       ${input.presentation ? `AND ${roundBriefPresentationAvailableSql}` : ""}) AS available,
       ${authoringPausedSql} AS paused
     ${roundBriefDispatchSessionSql}
     WHERE session.${byId ? "id" : "token_hash"} = $1 AND actor.id = $2 AND workspace.id = $3
       AND session.revoked_at IS NULL AND session.expires_at > $4 AND session.idle_expires_at > $4`,
    [byId ? input.sessionId : input.tokenHash, input.actorId, input.workspaceId, input.now],
  );
  if (!row) return "identity_changed";
  if (!row.available || (row.role !== "owner" && row.role !== "editor")) return "unavailable";
  return row.paused ? "paused" : "allowed";
}

export function readMemoryRoundBriefDispatchState(
  memoryStore: MemoryPlatformStore,
  creator: CreatorContext | null,
  { actorId, workspaceId, presentation }: RoundBriefDispatchIdentity,
): RoundBriefDispatchState {
  if (creator?.userId !== actorId || creator.workspaceId !== workspaceId) return "identity_changed";
  const workspace = memoryStore.getSync<OrganizationWorkspaceRecord>("workspace", workspaceId);
  const organization = workspace
    ? memoryStore.getSync<OrganizationRecord>("organization", workspace.organizationId)
    : null;
  const { repository } = memoryStore;
  const disabled = repository.workspaces.get(workspaceId)?.authoringAiDisabledOperations;
  const available =
    (creator.role === "owner" || creator.role === "editor") &&
    workspace?.status === "active" &&
    organization?.status === "active" &&
    !disabled?.has("round_source") &&
    !disabled?.has("round_brief") &&
    (!presentation || !disabled?.has("presentation_outline")) &&
    !repository.workspaceMediaDeletionClaims.has(workspaceId);
  if (!available) return "unavailable";
  return memoryAuthoringPaused(memoryStore) ? "paused" : "allowed";
}

/** Sample the live session and local-provider restrictions in one storage read. */
export async function readRoundBriefDispatchState(
  repository: Repository,
  input: RoundBriefDispatchInput,
): Promise<RoundBriefDispatchState> {
  const { now } = input;
  if (repository instanceof MemoryRepository) {
    const { memoryStore } = getMemoryPlatformRepository(repository);
    return memoryStore.read(async () => {
      const creator =
        "sessionId" in input
          ? repository.getCreatorBySessionId(input.sessionId, now)
          : await repository.getCreatorBySession(input.tokenHash, now);
      return readMemoryRoundBriefDispatchState(memoryStore, creator, input);
    });
  }
  if (!(repository instanceof PostgresRepository)) return "unavailable";
  return repository.systemTransaction((client) =>
    readPostgresRoundBriefDispatchState(client, input),
  );
}

function memoryRegistryRows(store: PlatformStore): RegistryRows {
  if (!(store instanceof MemoryPlatformStore))
    throw new Error("Authoring AI provider registry requires the memory platform store");
  const get: RegistryRows["get"] = (id, revision) =>
    store.get(registryKind, profileKey(id, revision));
  const put = (row: AuthoringAiRegistryRow) =>
    store.put(registryKind, profileKey(row.profile.id, row.profile.revision), null, row);
  const approved = (deployment?: AuthoringAiDeployment) => {
    return !!deployment && memoryAuthoringProviderApproved(store, deployment);
  };
  return {
    get,
    getDispatchState({ primary, fallback }) {
      return store.read(() => ({
        paused: memoryAuthoringPaused(store),
        primaryApproved: approved(primary),
        fallbackApproved: approved(fallback),
      }));
    },
    async list(limit) {
      const rows = await store.list<AuthoringAiRegistryRow>(registryKind);
      return rows
        .sort((a, b) => {
          if (a.profile.id === b.profile.id) return b.profile.revision - a.profile.revision;
          return a.profile.id < b.profile.id ? -1 : 1;
        })
        .slice(0, limit);
    },
    async insert(row) {
      if (await get(row.profile.id, row.profile.revision)) return false;
      await put(row);
      return true;
    },
    async update(row) {
      // The memory platform transaction serializes reads and writes through one store.
      await put(row);
      return true;
    },
  };
}

interface PostgresRegistryRow {
  id: string;
  revision: number;
  provider: string;
  model: string;
  model_version: string;
  processing_region: string;
  storage_region: string;
  structured_output: boolean;
  operations: AuthoringAiOperation[];
  credential_ref: string | null;
  credential_version: string | null;
  fingerprint: string;
  version: number;
  status: AuthoringAiRegistryRow["status"];
  test_result: AuthoringAiProbeResult | null;
  test_actor_id: string | null;
  tested_at: Date | null;
  approval_actor_id: string | null;
  approved_at: Date | null;
}

function mapPostgresRow(row: PostgresRegistryRow): AuthoringAiRegistryRow {
  return {
    profile: {
      id: row.id,
      revision: row.revision,
      provider: row.provider,
      model: row.model,
      modelVersion: row.model_version,
      processingRegion: row.processing_region,
      storageRegion: row.storage_region,
      structuredOutput: row.structured_output,
      operations: row.operations,
      ...(row.credential_ref && row.credential_version
        ? { credentialRef: row.credential_ref, credentialVersion: row.credential_version }
        : {}),
    },
    fingerprint: row.fingerprint,
    version: row.version,
    status: row.status,
    test:
      row.test_result && row.test_actor_id && row.tested_at
        ? { result: row.test_result, actorId: row.test_actor_id, at: row.tested_at.toISOString() }
        : null,
    approved:
      row.approval_actor_id && row.approved_at
        ? { actorId: row.approval_actor_id, at: row.approved_at.toISOString() }
        : null,
  };
}

function postgresRegistryRows(store: PlatformStore): RegistryRows {
  if (!(store instanceof PostgresPlatformStore) || !store.client)
    throw new Error("Authoring AI provider registry requires a PostgreSQL transaction");
  const { client } = store;
  return {
    async get(id, revision) {
      const { rows } = await client.query<PostgresRegistryRow>(
        "SELECT * FROM authoring_ai_provider_registry WHERE id=$1 AND revision=$2",
        [id, revision],
      );
      return rows[0] ? mapPostgresRow(rows[0]) : null;
    },
    async getDispatchState({ primary, fallback }) {
      const { rows } = await client.query<AuthoringAiDispatchState>(
        `SELECT
           ${authoringPausedSql} AS paused,
           EXISTS (
             SELECT 1 FROM authoring_ai_provider_registry
             WHERE id=$1 AND revision=$2 AND fingerprint=$3 AND status='approved'
           ) AS "primaryApproved",
           EXISTS (
             SELECT 1 FROM authoring_ai_provider_registry
             WHERE id=$4 AND revision=$5 AND fingerprint=$6 AND status='approved'
           ) AS "fallbackApproved"`,
        [
          primary?.id ?? null,
          primary?.revision ?? null,
          primary?.fingerprint ?? null,
          fallback?.id ?? null,
          fallback?.revision ?? null,
          fallback?.fingerprint ?? null,
        ],
      );
      return rows[0]!;
    },
    async list(limit) {
      const { rows } = await client.query<PostgresRegistryRow>(
        "SELECT * FROM authoring_ai_provider_registry ORDER BY id, revision DESC LIMIT $1",
        [limit],
      );
      return rows.map(mapPostgresRow);
    },
    async insert({ profile, fingerprint }) {
      const { rowCount } = await client.query(
        `INSERT INTO authoring_ai_provider_registry
           (id, revision, provider, model, model_version, processing_region, storage_region,
            structured_output, operations, fingerprint, credential_ref, credential_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (id, revision) DO NOTHING`,
        [
          profile.id,
          profile.revision,
          profile.provider,
          profile.model,
          profile.modelVersion,
          profile.processingRegion,
          profile.storageRegion,
          profile.structuredOutput,
          profile.operations,
          fingerprint,
          profile.credentialRef ?? null,
          profile.credentialVersion ?? null,
        ],
      );
      return rowCount === 1;
    },
    async update({ profile, version, status, test, approved }, expectedVersion) {
      const { rowCount } = await client.query(
        `UPDATE authoring_ai_provider_registry
         SET version=$4, status=$5, test_result=$6, test_actor_id=$7, tested_at=$8,
             approval_actor_id=$9, approved_at=$10
         WHERE id=$1 AND revision=$2 AND version=$3`,
        [
          profile.id,
          profile.revision,
          expectedVersion,
          version,
          status,
          test?.result ?? null,
          test?.actorId ?? null,
          test?.at ?? null,
          approved?.actorId ?? null,
          approved?.at ?? null,
        ],
      );
      return rowCount === 1;
    },
  };
}

export function createAuthoringAiRegistryRepository(
  repository: Repository,
): AuthoringAiRegistryRepository {
  if (repository instanceof MemoryRepository)
    return new AuthoringAiRegistry(
      getMemoryPlatformRepository(repository).memoryStore,
      memoryRegistryRows,
    );
  if (repository instanceof PostgresRepository)
    return new AuthoringAiRegistry(
      new PostgresPlatformStore(repository.pool),
      postgresRegistryRows,
    );
  throw new Error("Authoring AI provider registry requires the canonical repository");
}
