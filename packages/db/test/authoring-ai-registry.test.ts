import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertRestrictedRuntimeDatabasePrincipal,
  createAuthoringAiCloudSettingsRepository,
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  MemoryRepository,
  PostgresRepository,
  readRoundBriefDispatchState,
  type AuthoringAiRegistryRepository,
  type AuthoringAiCloudSettings,
  type AuthoringAiRegistryRegistration,
  type Repository,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
const invalidCredentialMetadata = [
  { credentialRef: "primary" },
  { credentialVersion: "v2" },
  { credentialRef: "AUTHORING_AI_API_KEY", credentialVersion: "v2" },
  { credentialRef: "a".repeat(65), credentialVersion: "v2" },
  { credentialRef: "primary", credentialVersion: "" },
  { credentialRef: "primary", credentialVersion: "v 2" },
  { credentialRef: "primary", credentialVersion: "v".repeat(121) },
];

function registration(): AuthoringAiRegistryRegistration {
  return {
    profile: {
      id: randomUUID(),
      revision: 7,
      provider: "Provider",
      model: "sample-model",
      modelVersion: "2026-11-30",
      processingRegion: "ca-central",
      storageRegion: "ca-central",
      structuredOutput: true,
      operations: ["round_source", "round_brief", "presentation_text"],
    },
    fingerprint: "f".repeat(64),
    actorId: "registry-operator",
    requestId: randomUUID(),
    reason: "Register deployment for qualification",
  };
}

for (const backend of ["memory", "postgres"] as const) {
  describe.skipIf(backend === "postgres" && !(adminUrl && runtimeUrl))(
    `authoring AI provider registry (${backend})`,
    () => {
      const database = `authoring_ai_${randomUUID().replaceAll("-", "")}`;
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
          await dropPostgresTestDatabase(cluster.pool, database);
        } finally {
          await cluster.close();
        }
      });

      it("persists cloud settings atomically with registry evidence under system-only access", async () => {
        const vault = createAuthoringAiCloudSettingsRepository(repository);
        const registry = createAuthoringAiRegistryRepository(repository);
        const previous = { version: 0, active: null, pending: null };
        const next: AuthoringAiCloudSettings = {
          ...previous,
          version: 1,
          pending: {
            revision: 1,
            qualificationRevision: 1,
            provider: "openai",
            model: "test-model",
            models: {},
            monthlyAttemptLimit: 50,
            monthlyTokenLimit: null,
            monthlyUsdMicrosLimit: null,
            encryptedCredential: "v1.example-ciphertext-for-storage-test-only",
          },
        };
        const provider = registration();
        expect(await vault.get()).toEqual(previous);

        await expect(
          registry.withOperatorTransaction(async (boundRegistry, _platform, settings) => {
            expect(await boundRegistry.register(provider)).toMatchObject({ status: "registered" });
            expect(await settings.update(0, next)).toBe(true);
            throw new Error("Rollback this cloud settings change");
          }),
        ).rejects.toThrow("Rollback this cloud settings change");
        expect(await vault.get()).toEqual(previous);
        expect(await registry.get(provider.profile.id, provider.profile.revision)).toBeNull();

        await registry.withOperatorTransaction(async (boundRegistry, _platform, settings) => {
          expect(await boundRegistry.register(provider)).toMatchObject({ status: "registered" });
          expect(await settings.update(0, next)).toBe(true);
        });
        expect(await vault.get()).toEqual(next);
        expect(await vault.update(0, previous)).toBe(false);

        if (repository instanceof PostgresRepository) {
          const direct = await repository.pool.query("SELECT * FROM authoring_ai_cloud_settings");
          expect(direct.rows).toEqual([]);
          const update = await repository.pool.query(
            "UPDATE authoring_ai_cloud_settings SET version=2",
          );
          expect(update.rowCount).toBe(0);
        }
      });

      it("reads the live Round brief session, workspace, and outbound policy together", async () => {
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 60_000);
        const magicToken = randomUUID();
        await repository.createMagicToken({
          id: randomUUID(),
          email: `brief-dispatch-${randomUUID()}@example.com`,
          segment: "workplace",
          tokenHash: magicToken,
          policyVersion: "test-v1",
          expiresAt,
          consumedAt: null,
        });
        const creator = (await repository.consumeMagicToken(magicToken, now))!;
        const { workspaceId, userId } = creator;
        const tokenHash = randomUUID();
        await repository.createCreatorSession({
          id: randomUUID(),
          userId,
          tokenHash,
          activeWorkspaceId: workspaceId,
          expiresAt,
        });
        const session = { tokenHash, actorId: userId, workspaceId, now };
        const read = () => readRoundBriefDispatchState(repository, session);
        await expect(read()).resolves.toBe("allowed");
        await expect(
          readRoundBriefDispatchState(repository, { ...session, workspaceId: randomUUID() }),
        ).resolves.toBe("identity_changed");

        const platform = createPlatformRepository(repository);
        await platform.setWorkerControl("authoring-ai", true);
        try {
          await expect(read()).resolves.toBe("paused");
        } finally {
          await platform.setWorkerControl("authoring-ai", false);
        }
        await repository.setWorkspaceAuthoringAiOperation({
          workspaceId,
          actorId: userId,
          operation: "round_source",
          enabled: false,
        });
        await expect(read()).resolves.toBe("unavailable");
        await repository.revokeCreatorSession(tokenHash);
        await expect(read()).resolves.toBe("identity_changed");
      });

      it("stores immutable revisions and applies versioned qualification, approval and revocation", async () => {
        const registry = createAuthoringAiRegistryRepository(repository);
        const reader = createAuthoringAiRegistryRepository(repository);
        const input = registration();
        const { id, revision } = input.profile;
        const endpoint = "https://configured-route.example.test/v1/chat/completions";
        const submitted = { ...input, profile: { ...input.profile, endpoint } };
        const [first, second] = await Promise.all([
          registry.register(submitted),
          reader.register(submitted),
        ]);
        const registered = first ?? second;
        expect([first, second].filter(Boolean)).toHaveLength(1);
        expect(registered).toStrictEqual({
          profile: input.profile,
          fingerprint: input.fingerprint,
          version: 1,
          status: "registered",
          test: null,
          approved: null,
        });
        expect(await reader.get(id, revision)).toStrictEqual(registered);
        expect(await reader.list()).toContainEqual(registered);
        expect(await registry.register({ ...input, fingerprint: "0".repeat(64) })).toBeNull();
        const action = (expectedVersion: number, actorId = "registry-reviewer") => ({
          id,
          revision,
          expectedVersion,
          actorId,
          requestId: randomUUID(),
          reason: "Review synthetic test evidence",
        });
        expect(await registry.approve(action(1))).toBeNull();
        const failed = await registry.recordTest({
          ...action(1, "registry-tester"),
          result: "invalid_response",
        });
        expect(failed).toMatchObject({ status: "tested", version: 2 });
        expect(await registry.approve(action(2))).toBeNull();

        const test = { ...action(2, "registry-tester"), result: "passed" as const };
        const results = await Promise.all([registry.recordTest(test), reader.recordTest(test)]);
        expect(results.filter(Boolean)).toHaveLength(1);
        expect(await registry.approve(action(2))).toBeNull();
        expect(await registry.approve(action(3, test.actorId))).toBeNull();
        const approve = action(3);
        const approved = await registry.approve(approve);
        expect(approved).toMatchObject({
          version: 4,
          status: "approved",
          test: { actorId: test.actorId, result: "passed", at: expect.any(String) },
          approved: { actorId: approve.actorId, at: expect.any(String) },
        });
        const platform = createPlatformRepository(repository);
        const deployment = { id, revision, fingerprint: input.fingerprint };
        const getDispatchState = () =>
          reader.getDispatchState({
            primary: { ...deployment, fingerprint: "0".repeat(64) },
            fallback: deployment,
          });
        expect(await getDispatchState()).toEqual({
          paused: false,
          primaryApproved: false,
          fallbackApproved: true,
        });
        expect(await reader.getDispatchState({ primary: deployment })).toEqual({
          paused: false,
          primaryApproved: true,
          fallbackApproved: false,
        });
        for (const workerId of ["authoring", "authoring-ai"]) {
          await platform.setWorkerControl(workerId, true);
          try {
            expect(await getDispatchState()).toMatchObject({ paused: true });
            expect(await reader.getDispatchState({})).toEqual({
              paused: true,
              primaryApproved: false,
              fallbackApproved: false,
            });
          } finally {
            await platform.setWorkerControl(workerId, false);
          }
        }
        expect(await registry.recordTest({ ...test, expectedVersion: 4 })).toBeNull();
        expect(await registry.revoke(action(3))).toBeNull();
        expect(await registry.revoke(action(4))).toMatchObject({ status: "revoked", version: 5 });
        expect(await getDispatchState()).toMatchObject({ paused: false, fallbackApproved: false });
        expect(await registry.approve(action(5))).toBeNull();
        expect(await registry.recordTest({ ...test, expectedVersion: 5 })).toMatchObject({
          status: "tested",
          version: 6,
          approved: null,
        });

        const newProfile = { ...input.profile, revision: revision + 1, modelVersion: "2026-12-01" };
        const fresh = await registry.register({ ...input, profile: newProfile });
        expect(fresh).toMatchObject({ status: "registered", version: 1, profile: newProfile });
        const allRevisions = (await reader.list()).filter((row) => row.profile.id === id);
        expect(allRevisions.map((row) => row.profile.revision)).toEqual([revision + 1, revision]);
        expect(await registry.list(0)).toEqual([]);

        const audit = (await platform.listAuditEvents()).filter(
          (event) => event.targetId === `${id}:${revision}`,
        );
        expect(audit).toHaveLength(6);
        expect(audit).toContainEqual({
          id: expect.any(String),
          createdAt: expect.any(Date),
          action: "authoring_ai.provider_approved",
          actorId: approve.actorId,
          organizationId: null,
          reason: approve.reason,
          requestId: approve.requestId,
          targetId: `${id}:${revision}`,
          before: expect.objectContaining({ status: "tested", version: 3 }),
          after: expect.objectContaining({ status: "approved", version: 4 }),
        });
        const auditJson = JSON.stringify(audit);
        expect(auditJson).not.toContain(input.fingerprint);
        expect(auditJson).not.toContain(endpoint);
      });

      it("keeps versioned credential metadata on each revision and in audit evidence", async () => {
        const registry = createAuthoringAiRegistryRepository(repository);
        const input = registration();
        const { id, revision } = input.profile;
        const apiKey = "synthetic-provider-secret-value";
        const profile = {
          ...input.profile,
          credentialRef: "primary-ca",
          credentialVersion: "release-2026-12-02.1",
        };
        const submitted = { ...input, profile: { ...profile, apiKey } };
        const registered = await registry.register(submitted);
        expect(registered?.profile).toStrictEqual(profile);

        const rotated = { ...profile, credentialVersion: "release-2026-12-02.2" };
        expect(await registry.register({ ...input, profile: rotated })).toBeNull();
        const nextProfile = { ...rotated, revision: revision + 1 };
        const next = await registry.register({ ...input, profile: nextProfile });
        expect(next?.profile).toStrictEqual(nextProfile);
        expect(await registry.get(id, revision)).toStrictEqual(registered);
        expect((await registry.list()).filter((row) => row.profile.id === id)).toStrictEqual([
          next,
          registered,
        ]);

        await registry.recordTest({
          id,
          revision,
          expectedVersion: 1,
          actorId: "registry-tester",
          requestId: randomUUID(),
          reason: "Verify named deployment",
          result: "passed",
        });
        const audit = (await createPlatformRepository(repository).listAuditEvents()).filter(
          (event) => event.targetId === `${id}:${revision}`,
        );
        expect(audit).toHaveLength(2);
        expect(audit).toContainEqual(
          expect.objectContaining({
            action: "authoring_ai.provider_registered",
            before: null,
            after: expect.objectContaining({ profile }),
          }),
        );
        expect(audit).toContainEqual(
          expect.objectContaining({
            action: "authoring_ai.provider_tested",
            before: expect.objectContaining({ profile }),
            after: expect.objectContaining({ profile }),
          }),
        );
        const projected = JSON.stringify({ audit, registered, next });
        expect(projected).not.toContain(apiKey);
        expect(JSON.stringify(audit)).not.toContain(input.fingerprint);
      });

      it("validates the named credential reference and version together", async () => {
        const registry = createAuthoringAiRegistryRepository(repository);
        const input = registration();
        for (const metadata of invalidCredentialMetadata) {
          await expect(
            registry.register({ ...input, profile: { ...input.profile, ...metadata } }),
          ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        }
        expect(await registry.get(input.profile.id, input.profile.revision)).toBeNull();
      });

      it("rolls back registration, audit and command receipt together", async () => {
        const registry = createAuthoringAiRegistryRepository(repository);
        const platform = createPlatformRepository(repository);
        const input = registration();
        const { id, revision } = input.profile;
        const command = {
          actorId: input.actorId,
          idempotencyKey: randomUUID(),
          requestHash: "request-digest",
        };
        const register = (via: AuthoringAiRegistryRepository = registry) =>
          via.withOperatorTransaction(async (bound, operator) => {
            const { created, receipt } = await operator.beginCommand(command);
            expect(created).toBe(true);
            expect(await bound.register(input)).toMatchObject({ status: "registered" });
            expect(await bound.get(id, revision)).toMatchObject({ version: 1 });
            return operator.completeCommand(receipt.id, { registered: true });
          });
        await expect(
          registry.withOperatorTransaction(async (bound) => {
            await register(bound);
            throw new Error("Abort operator command");
          }),
        ).rejects.toThrow("Abort operator command");
        expect(await registry.get(id, revision)).toBeNull();
        expect((await platform.listAuditEvents()).map((event) => event.targetId)).not.toContain(
          `${id}:${revision}`,
        );
        expect(await register()).toMatchObject({ state: "complete" });
        expect(await registry.get(id, revision)).toMatchObject({ status: "registered" });
        expect((await platform.listAuditEvents()).map((event) => event.targetId)).toContain(
          `${id}:${revision}`,
        );
      });

      it("reclaims an interrupted command receipt once and fences late completions", async () => {
        const platform = createPlatformRepository(repository);
        const command = {
          actorId: "registry-tester",
          idempotencyKey: randomUUID(),
          requestHash: "probe-request-digest",
        };
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
          // An interrupted command written before leases were added has no token.
          const original = await platform.beginCommand(command);
          const leasedCommand = { ...command, leaseMs: 1000 };
          expect((await platform.beginCommand(leasedCommand)).created).toBe(false);
          vi.setSystemTime(Date.now() + 1000);
          const [first, second] = await Promise.all([
            platform.beginCommand(leasedCommand),
            platform.beginCommand(leasedCommand),
          ]);
          expect([first.created, second.created]).toContain(true);
          expect([first.created, second.created]).toContain(false);
          const attempt = first.created ? first.receipt : second.receipt;
          expect(attempt.id).toBe(original.receipt.id);
          expect(attempt.createdAt).toEqual(original.receipt.createdAt);
          expect(attempt.lease?.token).toEqual(expect.any(String));
          await expect(
            platform.completeCommand(attempt.id, { obsolete: true }),
          ).rejects.toMatchObject({ code: "COMMAND_LEASE_LOST" });

          vi.setSystemTime(Date.now() + 1000);
          await expect(
            platform.completeCommand(attempt.id, { obsolete: true }, attempt.lease?.token),
          ).rejects.toMatchObject({ code: "COMMAND_LEASE_LOST" });
          const replacement = await platform.beginCommand(leasedCommand);
          expect(replacement.created).toBe(true);
          expect(replacement.receipt.lease?.token).not.toBe(attempt.lease?.token);
          await expect(
            platform.failCommand(attempt.id, "obsolete attempt", attempt.lease?.token),
          ).rejects.toMatchObject({ code: "COMMAND_LEASE_LOST" });
          const complete = await platform.completeCommand(
            replacement.receipt.id,
            { result: "passed" },
            replacement.receipt.lease?.token,
          );
          expect(complete).toMatchObject({ state: "complete", result: { result: "passed" } });
          expect(complete.lease).toBeUndefined();
          expect(await platform.beginCommand(leasedCommand)).toEqual({
            created: false,
            receipt: complete,
          });
        } finally {
          vi.useRealTimers();
        }
      });

      it.skipIf(backend !== "postgres")("limits registry access to trusted scope", async () => {
        const input = registration();
        const postgres = repository as PostgresRepository;
        await createAuthoringAiRegistryRepository(postgres).register(input);
        expect(
          (await postgres.pool.query("SELECT id FROM authoring_ai_provider_registry")).rows,
        ).toEqual([]);
        const client = await postgres.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SELECT set_config('app.system_access', 'on', true)");
          await expect(
            client.query("UPDATE authoring_ai_provider_registry SET fingerprint=$1 WHERE id=$2", [
              "0".repeat(64),
              input.profile.id,
            ]),
          ).rejects.toMatchObject({ code: "42501" });
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
      });

      it.skipIf(backend !== "postgres")(
        "enforces credential column constraints and keeps metadata immutable at the runtime principal",
        async () => {
          const input = registration();
          const postgres = repository as PostgresRepository;
          await createAuthoringAiRegistryRepository(postgres).register(input);
          const client = await postgres.pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT set_config('app.system_access', 'on', true)");
            await client.query("SAVEPOINT invalid_credential_metadata");
            for (const { credentialRef, credentialVersion } of invalidCredentialMetadata) {
              await expect(
                client.query(
                  `INSERT INTO authoring_ai_provider_registry
                     (id, revision, provider, model, model_version, processing_region, storage_region,
                      structured_output, operations, fingerprint, credential_ref, credential_version)
                   SELECT id, revision + 1, provider, model, model_version, processing_region,
                          storage_region, structured_output, operations, fingerprint, $3, $4
                   FROM authoring_ai_provider_registry WHERE id=$1 AND revision=$2`,
                  [
                    input.profile.id,
                    input.profile.revision,
                    credentialRef ?? null,
                    credentialVersion ?? null,
                  ],
                ),
              ).rejects.toMatchObject({ code: "23514" });
              await client.query("ROLLBACK TO SAVEPOINT invalid_credential_metadata");
            }
            await expect(
              client.query(
                `UPDATE authoring_ai_provider_registry
                 SET credential_ref='primary', credential_version='v2' WHERE id=$1 AND revision=$2`,
                [input.profile.id, input.profile.revision],
              ),
            ).rejects.toMatchObject({ code: "42501" });
          } finally {
            await client.query("ROLLBACK");
            client.release();
          }
        },
      );
    },
  );
}
