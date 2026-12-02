import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authoringAiOperations, type AuthoringAiOperation } from "@openround/contracts";
import {
  AuthoringJobAdmissionDisabledError,
  MemoryRepository,
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  type AuthoringJobRecord,
  type CreatorContext,
  type Repository,
} from "../src/index.js";
import { preparePostgresTestRuntime } from "./support/postgres-test-runtime.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;

async function createCreator(repository: Repository): Promise<CreatorContext> {
  const now = new Date();
  const tokenHash = randomUUID();
  await repository.createMagicToken({
    id: randomUUID(),
    tokenHash,
    email: `${randomUUID()}@example.test`,
    segment: "workplace",
    policyVersion: "test",
    expiresAt: new Date(now.getTime() + 60_000),
    consumedAt: null,
  });
  const creator = await repository.consumeMagicToken(tokenHash, now);
  if (!creator) throw new Error("Expected creator");
  return creator;
}

function sourceJob(creator: CreatorContext, now: Date): AuthoringJobRecord {
  return {
    id: randomUUID(),
    workspaceId: creator.workspaceId,
    createdBy: creator.userId,
    sourceType: "pasted_text",
    sourceName: "Safety guide",
    sourceMimeType: null,
    sourceText: "Lockout physically isolates hazardous energy before maintenance.",
    sourceBlob: null,
    sourceDigest: "0".repeat(64),
    status: "pending",
    attempts: 0,
    appliedQuizId: null,
    availableAt: now,
    output: null,
    lastError: null,
    expiresAt: new Date(now.getTime() + 60_000),
    createdAt: now,
    updatedAt: now,
  };
}

for (const backend of ["memory", "postgres"] as const) {
  describe.skipIf(backend === "postgres" && !(adminUrl && runtimeUrl))(
    `workspace AI preferences (${backend})`,
    () => {
      const database = `workspace_ai_${randomUUID().replaceAll("-", "")}`;
      let repository: Repository;
      let databaseCreated = false;

      beforeAll(async () => {
        if (backend === "memory") {
          repository = new MemoryRepository();
          return;
        }
        await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
        const cluster = new PostgresRepository(adminUrl!);
        try {
          await cluster.pool.query(`CREATE DATABASE "${database}"`);
          databaseCreated = true;
        } finally {
          await cluster.close();
        }
        const admin = new URL(adminUrl!);
        const runtime = new URL(runtimeUrl!);
        admin.pathname = runtime.pathname = `/${database}`;
        const administrator = new PostgresRepository(admin.toString());
        try {
          await administrator.migrate();
        } finally {
          await administrator.close();
        }
        const postgres = new PostgresRepository(runtime.toString());
        repository = postgres;
        await postgres.initialize();
        assertRestrictedRuntimeDatabasePrincipal(await postgres.inspectRuntimeDatabasePrincipal());
      }, 60_000);

      afterAll(async () => {
        await repository?.close();
        if (!databaseCreated) return;
        const cluster = new PostgresRepository(adminUrl!);
        try {
          await cluster.pool.query(`DROP DATABASE "${database}" WITH (FORCE)`);
        } finally {
          await cluster.close();
        }
      });

      it("combines concurrent operation updates and keeps workspaces and settings independent", async () => {
        const owner = await createCreator(repository);
        const other = await createCreator(repository);
        const set = (operation: AuthoringAiOperation, enabled: boolean) =>
          repository.setWorkspaceAuthoringAiOperation({
            workspaceId: owner.workspaceId,
            actorId: owner.userId,
            operation,
            enabled,
          });

        expect(
          await repository.getWorkspaceAuthoringAiDisabledOperations(owner.workspaceId),
        ).toEqual([]);
        const policy = { idleTimeoutMinutes: 12, warningDurationSeconds: 60 as const };
        const writes = await Promise.all([
          ...authoringAiOperations.map((operation) => set(operation, false)),
          set("round_source", false),
          repository.updateWorkspaceSessionPolicy(owner.workspaceId, policy),
        ]);
        expect(writes.slice(0, -1)).toEqual([true, true, true, true, true]);
        expect(
          await repository.getWorkspaceAuthoringAiDisabledOperations(owner.workspaceId),
        ).toEqual(authoringAiOperations);
        expect(await repository.getWorkspaceSessionPolicy(owner.workspaceId)).toEqual(policy);
        expect(
          await repository.getWorkspaceAuthoringAiDisabledOperations(other.workspaceId),
        ).toEqual([]);

        await Promise.all([set("round_source", true), set("presentation_text", true)]);
        expect(
          await repository.getWorkspaceAuthoringAiDisabledOperations(owner.workspaceId),
        ).toEqual(["presentation_outline", "presentation_questions"]);
      });

      it("requires current owner membership, including after stewardship transfer or deletion", async () => {
        const owner = await createCreator(repository);
        const successor = await createCreator(repository);
        const { workspaceId } = owner;
        const change = (actorId: string, enabled: boolean) =>
          repository.setWorkspaceAuthoringAiOperation({
            workspaceId,
            actorId,
            operation: "round_source",
            enabled,
          });
        expect(await change(successor.userId, false)).toBe(false);
        expect(await change(owner.userId, false)).toBe(true);

        const tokenHash = randomUUID();
        const now = new Date();
        await repository.createWorkspaceInvitation({
          id: randomUUID(),
          workspaceId,
          email: successor.email,
          role: "editor",
          tokenHash,
          invitedBy: owner.userId,
          expiresAt: new Date(now.getTime() + 60_000),
          acceptedAt: null,
          revokedAt: null,
          createdAt: now,
        });
        await repository.acceptWorkspaceInvitation(tokenHash, now, "test");
        expect(await change(successor.userId, true)).toBe(false);
        await repository.updateWorkspaceMemberRole(workspaceId, successor.userId, "viewer");
        expect(await change(successor.userId, true)).toBe(false);
        expect(await repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId)).toEqual([
          "round_source",
        ]);

        const platform = createPlatformRepository(repository);
        await platform.transferWorkspaceOwnership(workspaceId, owner.userId, successor.userId);
        expect(await change(owner.userId, true)).toBe(false);
        expect(await change(successor.userId, true)).toBe(true);
        expect(await change(successor.userId, false)).toBe(true);
        await repository.deleteAccount(successor.userId);
        expect(await repository.getWorkspaceAuthoringAiDisabledOperations(workspaceId)).toEqual([]);
        expect(await change(successor.userId, false)).toBe(false);
      });

      it("checks the Round source preference before retaining a job or charging usage", async () => {
        const owner = await createCreator(repository);
        const { workspaceId, userId } = owner;
        const set = (operation: AuthoringAiOperation, enabled: boolean) =>
          repository.setWorkspaceAuthoringAiOperation({
            workspaceId,
            actorId: userId,
            operation,
            enabled,
          });
        const now = new Date();
        const admit = (limit: number | null) =>
          repository.createAuthoringJobWithinLimit(sourceJob(owner, now), now, limit);

        expect(await set("round_source", false)).toBe(true);
        await expect(admit(null)).rejects.toBeInstanceOf(AuthoringJobAdmissionDisabledError);
        await expect(admit(1)).rejects.toBeInstanceOf(AuthoringJobAdmissionDisabledError);
        expect(await repository.listAuthoringJobs(workspaceId, 10)).toEqual([]);
        expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(0);

        expect(await set("presentation_outline", false)).toBe(true);
        expect(await set("round_source", true)).toBe(true);
        await expect(admit(1)).resolves.toMatchObject({ status: "pending" });
        await expect(admit(1)).resolves.toBeNull();
        expect(await repository.listAuthoringJobs(workspaceId, 10)).toHaveLength(1);
        expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(1);
      });

      it.skipIf(backend !== "postgres")(
        "waits for an in-flight workspace preference write before admitting a Round source",
        async () => {
          const postgres = repository as PostgresRepository;
          const owner = await createCreator(postgres);
          const { workspaceId } = owner;
          const now = new Date();
          const writer = await postgres.pool.connect();
          let admission: Promise<unknown> | undefined;
          try {
            await writer.query("BEGIN");
            await writer.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
            await writer.query(
              "UPDATE workspaces SET authoring_ai_disabled_operations = ARRAY['round_source'] WHERE id = $1",
              [workspaceId],
            );
            admission = postgres
              .createAuthoringJobWithinLimit(sourceJob(owner, now), now, null)
              .catch((error: unknown) => error);
            await expect
              .poll(async () => {
                const blocked = await writer.query<{ waiting: boolean }>(
                  `SELECT EXISTS (
                     SELECT 1 FROM pg_stat_activity
                     WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
                       AND query LIKE '%authoring_ai_disabled_operations%'
                   ) AS waiting`,
                );
                return blocked.rows[0]?.waiting;
              })
              .toBe(true);
            await writer.query("COMMIT");
            expect(await admission).toBeInstanceOf(AuthoringJobAdmissionDisabledError);
            expect(await postgres.listAuthoringJobs(workspaceId, 10)).toEqual([]);
            expect(await postgres.countAuthoringJobsSince(workspaceId, now)).toBe(0);
          } finally {
            await writer.query("ROLLBACK");
            writer.release();
            await admission;
          }
        },
      );

      it.skipIf(backend !== "postgres")(
        "keeps preferences behind workspace row security",
        async () => {
          const postgres = repository as PostgresRepository;
          const owner = await createCreator(postgres);
          const other = await createCreator(postgres);
          const client = await postgres.pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT set_config('app.workspace_id', $1, true)", [
              owner.workspaceId,
            ]);
            const result = await client.query(
              "SELECT id, authoring_ai_disabled_operations FROM workspaces WHERE id IN ($1, $2)",
              [owner.workspaceId, other.workspaceId],
            );
            expect(result.rows).toEqual([
              { id: owner.workspaceId, authoring_ai_disabled_operations: [] },
            ]);
            const update = await client.query(
              "UPDATE workspaces SET authoring_ai_disabled_operations = ARRAY['round_source'] WHERE id = $1",
              [other.workspaceId],
            );
            expect(update.rowCount).toBe(0);
          } finally {
            await client.query("ROLLBACK");
            client.release();
          }
        },
      );
    },
  );
}
