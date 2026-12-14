import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authoringAiOperations,
  authoringDraftContentHash,
  type AuthoringAiOperation,
  type AuthoringDraft,
  type PresentationOutlineAuthoringJobRequestV1,
} from "@openround/contracts";
import {
  AuthoringJobAdmissionDisabledError,
  AuthoringJobCanceledError,
  AuthoringJobRequestConflictError,
  AuthoringJobUnavailableError,
  MemoryRepository,
  PostgresRepository,
  RecoveryPackSourceReviewConflictError,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  createRecoveryPackRepository,
  type AuthoringJobRecord,
  type CreatorContext,
  type QuizRecord,
  type Repository,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { sourcePackFixture } from "./support/recovery-pack-source-conformance.js";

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

async function inviteSourceEditor(repository: Repository, owner: CreatorContext) {
  const editor = await createCreator(repository);
  const now = new Date();
  const tokenHash = randomUUID();
  await repository.createWorkspaceInvitation({
    id: randomUUID(),
    workspaceId: owner.workspaceId,
    email: editor.email,
    role: "editor",
    tokenHash,
    invitedBy: owner.userId,
    expiresAt: new Date(now.getTime() + 60_000),
    acceptedAt: null,
    revokedAt: null,
    createdAt: now,
  });
  await repository.acceptWorkspaceInvitation(tokenHash, now, "test");
  return { ...editor, workspaceId: owner.workspaceId, role: "editor" as const };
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

function keyedSourceJob(creator: CreatorContext, now: Date): AuthoringJobRecord {
  const job = sourceJob(creator, now);
  return {
    ...job,
    requestContract: {
      schemaVersion: 1,
      requestId: randomUUID(),
      operation: "round_source",
      destination: "source_proposal",
      sourceDigest: job.sourceDigest,
      inputLocale: null,
      outputLocale: null,
      promptVersion: 1,
      outputSchemaVersion: 1,
    },
  };
}

function sourceProposal(job: AuthoringJobRecord): AuthoringDraft {
  const checkpointId = randomUUID();
  return {
    schemaVersion: 1,
    sourceName: job.sourceName,
    sourceDigest: job.sourceDigest,
    checkpointSet: {
      title: "Generated maintenance review",
      description: "",
      category: "general",
      experiencePreset: { id: "focus", version: 1 },
      questions: [
        {
          id: checkpointId,
          type: "single_select",
          prompt: "What physically isolates hazardous energy?",
          purpose: "diagnostic",
          confidence: "optional",
          delivery: "main",
          conceptKeys: ["isolation"],
          linkedRecheckQuestionId: null,
          choices: [
            { id: randomUUID(), label: "Lockout", isCorrect: true },
            { id: randomUUID(), label: "A reminder", isCorrect: false },
          ],
          timeLimitSeconds: 30,
          basePoints: 1_000,
          explanation: "Lockout physically isolates hazardous energy.",
          mediaId: null,
          mediaAlt: null,
        },
      ],
    },
    citations: [
      { checkpointId, locator: "paragraph 1", excerpt: "Lockout physically isolates" },
      { checkpointId, locator: "paragraph 1", excerpt: "hazardous energy" },
    ],
    generatedAt: job.createdAt.toISOString(),
    provider: "test-provider",
    model: "test-model",
  };
}

function rejectNextAcceptanceAudit(
  repository: Repository,
  inspectStagedWrite: () => Promise<void>,
) {
  const error = new Error("Unable to write the acceptance audit");
  const reject = async () => {
    await inspectStagedWrite();
    throw error;
  };
  if (repository instanceof PostgresRepository) {
    const write = repository.insertAuditEvent.bind(repository);
    vi.spyOn(repository, "insertAuditEvent").mockImplementationOnce(async (...args) => {
      await write(...args);
      await reject();
    });
  } else {
    const memory = repository as MemoryRepository;
    const write = memory.recordAudit.bind(memory);
    vi.spyOn(memory, "recordAudit").mockImplementationOnce(async (...args) => {
      await write(...args);
      await reject();
    });
  }
  return error;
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
          await dropPostgresTestDatabase(cluster.pool, database);
        } finally {
          await cluster.close();
        }
      });

      afterEach(() => vi.restoreAllMocks());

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
        expect(writes.slice(0, -1)).toEqual(Array(authoringAiOperations.length + 1).fill(true));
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
        ).toEqual([
          "round_brief",
          "round_summary",
          "presentation_outline",
          "presentation_questions",
        ]);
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

      it("cancels a leased source once across authorized writers and preserves other terminal outcomes", async () => {
        const owner = await createCreator(repository);
        const editor = await inviteSourceEditor(repository, owner);
        const outsider = await createCreator(repository);
        const { workspaceId, userId } = owner;
        const now = new Date();
        const job = {
          ...keyedSourceJob(owner, now),
          status: "processing" as const,
          attempts: 1,
          availableAt: new Date(now.getTime() + 60_000),
          updatedAt: new Date(now.getTime() + 10_000),
        };
        const failed = {
          ...sourceJob(owner, now),
          status: "failed" as const,
          sourceText: null,
          lastError: "Terminal extraction failure",
        };
        const expired = { ...sourceJob(owner, now), expiresAt: now };
        await repository.createAuthoringJob(job);
        await repository.createAuthoringJob(failed);
        await repository.createAuthoringJob(expired);
        expect(
          await repository.cancelAuthoringJob(workspaceId, job.id, outsider.userId, now),
        ).toBeNull();
        expect(
          await repository.cancelAuthoringJob(outsider.workspaceId, job.id, outsider.userId, now),
        ).toBeNull();
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "viewer");
        expect(
          await repository.cancelAuthoringJob(workspaceId, job.id, editor.userId, now),
        ).toBeNull();
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "editor");
        expect(await repository.cancelAuthoringJob(workspaceId, failed.id, userId, now)).toBe(
          "not_cancelable",
        );
        expect(await repository.getAuthoringJob(workspaceId, failed.id)).toMatchObject({
          status: "failed",
          lastError: failed.lastError,
        });
        expect(
          await repository.cancelAuthoringJob(workspaceId, expired.id, userId, now),
        ).toBeNull();

        const canceled = await Promise.all([
          repository.cancelAuthoringJob(workspaceId, job.id, editor.userId, new Date()),
          repository.cancelAuthoringJob(workspaceId, job.id, userId, new Date(Date.now() + 1)),
        ]);
        expect(canceled[0]).toMatchObject({
          status: "failed",
          canceledAt: expect.any(Date),
          attempts: 1,
          sourceText: null,
          sourceBlob: null,
          output: null,
          lastError: null,
        });
        expect(canceled[1]).toEqual(canceled[0]);
        const stored = await repository.getAuthoringJob(workspaceId, job.id);
        expect(stored).toEqual(canceled[0]);
        expect(stored?.canceledAt?.getTime()).toBeGreaterThanOrEqual(job.updatedAt.getTime());
        expect(await repository.recoverAuthoringJobRequest(job, now)).toEqual(stored);
        expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(3);

        const staleClaim = { jobId: job.id, attempts: job.attempts, claimedAt: job.updatedAt };
        expect(await repository.isAuthoringJobClaimCurrent(staleClaim, now)).toBe(false);
        expect(await repository.completeAuthoringJob(staleClaim, sourceProposal(job), now)).toBe(
          false,
        );
        expect(await repository.retryAuthoringJob(staleClaim, "Late error", now, false)).toBe(
          false,
        );
        expect(await repository.deferAuthoringJob(staleClaim, job.availableAt)).toBe(false);
      });

      it("requires a retained source to commit a new reviewed Pack and preserves accepted creation", async () => {
        const owner = await createCreator(repository);
        const { workspaceId, userId } = owner;
        const now = new Date();
        const { record, provenance } = sourcePackFixture(workspaceId, userId);
        const job = {
          ...sourceJob(owner, now),
          id: provenance.authoringJobId,
          status: "ready" as const,
          sourceName: provenance.sourceName,
          sourceDigest: provenance.sourceDigest,
          sourceText: null,
        };
        const output = sourceProposal(job);
        const reviewed = { ...provenance, sourceOutputHash: authoringDraftContentHash(output) };
        await repository.createAuthoringJob({ ...job, output });
        const packs = createRecoveryPackRepository(repository);
        const mutationId = randomUUID();
        const requestHash = "b".repeat(64);
        const accepted = await packs.createSourceRecoveryPack(
          record,
          reviewed,
          mutationId,
          requestHash,
        );
        await repository.cancelAuthoringJob(workspaceId, job.id, userId, now);
        const otherPack = { ...record, id: randomUUID() };
        await expect(
          packs.createSourceRecoveryPack(otherPack, reviewed, randomUUID(), requestHash),
        ).rejects.toBeInstanceOf(AuthoringJobCanceledError);
        await expect(
          packs.createSourceRecoveryPack(otherPack, reviewed, mutationId, requestHash),
        ).resolves.toEqual(accepted);
        expect(await packs.listRecoveryPacks(workspaceId)).toHaveLength(1);
      });

      it.each(["uploader removal", "applying editor demotion", "uploader erasure"] as const)(
        "blocks new reviewed Pack creation after %s and preserves eligible replay",
        async (event) => {
          const owner = await createCreator(repository);
          const editor = await inviteSourceEditor(repository, owner);
          const sourceEditor = event !== "applying editor demotion";
          const uploader = sourceEditor ? editor : owner;
          const applier = sourceEditor ? owner : editor;
          const { workspaceId } = owner;
          const { record, provenance, output } = sourcePackFixture(workspaceId, applier.userId);
          const now = new Date();
          await repository.createAuthoringJob({
            ...sourceJob(uploader, now),
            id: provenance.authoringJobId,
            status: "ready",
            sourceName: provenance.sourceName,
            sourceDigest: provenance.sourceDigest,
            sourceText: null,
            output,
          });
          const packs = createRecoveryPackRepository(repository);
          const mutationId = randomUUID();
          const requestHash = "b".repeat(64);
          const accepted = await packs.createSourceRecoveryPack(
            record,
            provenance,
            mutationId,
            requestHash,
          );
          if (event === "uploader erasure") await repository.deleteAccount(editor.userId);
          else if (event === "uploader removal")
            await repository.removeWorkspaceMember(workspaceId, editor.userId);
          else await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "viewer");
          await expect(
            packs.replaySourceRecoveryPack(workspaceId, mutationId, requestHash, editor.userId),
          ).resolves.toBeNull();
          await expect(
            packs.replaySourceRecoveryPack(workspaceId, mutationId, requestHash, owner.userId),
          ).resolves.toEqual(accepted);

          const retry = { ...record, id: randomUUID() };
          await expect(
            packs.createSourceRecoveryPack(retry, provenance, randomUUID(), requestHash),
          ).rejects.toBeInstanceOf(RecoveryPackSourceReviewConflictError);
          await expect(
            packs.createSourceRecoveryPack(
              { ...retry, lastEditedBy: owner.userId },
              provenance,
              mutationId,
              requestHash,
            ),
          ).resolves.toEqual(accepted);
          expect(await packs.listRecoveryPacks(workspaceId)).toHaveLength(1);
        },
      );

      it("rejects an in-deck request contract in the source queue", async () => {
        const owner = await createCreator(repository);
        const now = new Date();
        const job = sourceJob(owner, now);
        const requestContract = {
          schemaVersion: 1,
          requestId: randomUUID(),
          destination: "presentation",
          presentationId: randomUUID(),
          operation: "presentation_outline",
          sourceDigest: job.sourceDigest,
          inputLocale: null,
          outputLocale: null,
          promptVersion: 1,
          outputSchemaVersion: 1,
        } satisfies PresentationOutlineAuthoringJobRequestV1;

        await expect(
          repository.createAuthoringJob({
            ...job,
            requestContract: requestContract as unknown as AuthoringJobRecord["requestContract"],
          }),
        ).rejects.toMatchObject({ name: "ZodError" });
        expect(await repository.countAuthoringJobsSince(owner.workspaceId, now)).toBe(0);
      });

      it("recovers concurrent keyed admissions and protects quotas after source retention", async () => {
        const owner = await createCreator(repository);
        const now = new Date();
        const job = keyedSourceJob(owner, now);
        expect(await repository.recoverAuthoringJobRequest(job, now)).toBeNull();
        const admitted = await Promise.all(
          Array.from({ length: 4 }, (_, index) =>
            repository.admitAuthoringJobWithinLimit(job, now, 1, `admission-${index}`),
          ),
        );
        expect(admitted.map((result) => result?.job.id)).toEqual(Array(4).fill(job.id));
        expect(admitted.filter((result) => result?.created)).toHaveLength(1);
        await repository.setWorkspaceAuthoringAiOperation({
          workspaceId: owner.workspaceId,
          actorId: owner.userId,
          operation: "round_source",
          enabled: false,
        });
        await expect(
          repository.admitAuthoringJobWithinLimit(job, now, 0, "replay"),
        ).resolves.toMatchObject({ created: false, job: { requestContract: job.requestContract } });
        const accepted = admitted.findIndex((result) => result?.created);
        expect(await repository.listAuditEvents(owner.workspaceId, null, 10)).toMatchObject([
          {
            workspaceId: owner.workspaceId,
            actorId: owner.userId,
            action: "authoring.job.create",
            targetType: "authoring_job",
            targetId: job.id,
            requestId: `admission-${accepted}`,
            metadata: { sourceType: job.sourceType },
          },
        ]);
        await expect(
          repository.recoverAuthoringJobRequest({ ...job, sourceName: "Changed source" }, now),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        await expect(
          repository.recoverAuthoringJobRequest(job, job.expiresAt),
        ).rejects.toBeInstanceOf(AuthoringJobUnavailableError);
        await repository.purgeExpired(job.expiresAt);
        expect(await repository.getAuthoringJob(owner.workspaceId, job.id)).toBeNull();
        await expect(
          repository.admitAuthoringJobWithinLimit(job, now, null),
        ).rejects.toBeInstanceOf(AuthoringJobUnavailableError);
        expect(await repository.countAuthoringJobsSince(owner.workspaceId, now)).toBe(1);
      });

      it("binds an explicit output locale to the accepted source request", async () => {
        const owner = await createCreator(repository);
        const now = new Date();
        const legacy = keyedSourceJob(owner, now);
        const job = { ...keyedSourceJob(owner, now), outputLocale: "zh-Hant" as const };
        await expect(repository.admitAuthoringJobWithinLimit(job, now, 1)).resolves.toMatchObject({
          created: true,
          job: { outputLocale: "zh-Hant" },
        });
        await expect(repository.admitAuthoringJobWithinLimit(job, now, 1)).resolves.toMatchObject({
          created: false,
          job: { id: job.id, outputLocale: "zh-Hant" },
        });
        await expect(repository.getAuthoringJob(owner.workspaceId, job.id)).resolves.toMatchObject({
          outputLocale: "zh-Hant",
        });
        await expect(repository.listAuthoringJobs(owner.workspaceId, 5)).resolves.toMatchObject([
          { outputLocale: "zh-Hant" },
        ]);

        for (const outputLocale of ["zh-Hans", undefined] as const) {
          await expect(
            repository.recoverAuthoringJobRequest({ ...job, outputLocale }, now),
          ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        }
        await repository.admitAuthoringJobWithinLimit(legacy, now, 2);
        await expect(repository.recoverAuthoringJobRequest(legacy, now)).resolves.toMatchObject({
          id: legacy.id,
          requestContract: legacy.requestContract,
        });
        await expect(
          repository.recoverAuthoringJobRequest({ ...legacy, outputLocale: "en" }, now),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        await expect(
          repository.createAuthoringJob({ ...sourceJob(owner, now), outputLocale: "en" }),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        await expect(
          repository.cancelAuthoringJob(owner.workspaceId, job.id, owner.userId, now),
        ).resolves.toMatchObject({ outputLocale: "zh-Hant", status: "failed" });
      });

      it.skipIf(backend !== "postgres")(
        "lets the old worker claim the next default job in a mixed queue",
        async () => {
          const postgres = repository as PostgresRepository;
          const owner = await createCreator(postgres);
          const now = new Date(Date.now() + 90_000);
          const claimAt = new Date(now.getTime() + 1_000);
          const legacyLeaseUntil = new Date(now.getTime() + 10_000);
          const leaseUntil = new Date(now.getTime() + 15_000);
          const nextLeaseUntil = new Date(now.getTime() + 20_000);
          const retryAt = new Date(now.getTime() + 25_000);
          const retryLeaseUntil = new Date(now.getTime() + 30_000);
          const deferUntil = new Date(now.getTime() + 35_000);
          const finalLeaseUntil = new Date(now.getTime() + 40_000);
          const legacy = keyedSourceJob(owner, claimAt);
          const job = { ...keyedSourceJob(owner, now), outputLocale: "fr" as const };
          await postgres.createAuthoringJob(legacy);
          await postgres.createAuthoringJob(job);

          // Use the former worker's global candidate selection and ordering.
          const claimFromOldWorker = (claimedAt: Date, until: Date) =>
            postgres.systemTransaction((client) =>
              client.query(
                `WITH candidate AS (
                   SELECT job.id FROM authoring_jobs job
                   JOIN workspaces ON workspaces.id = job.workspace_id
                   WHERE job.status IN ('pending', 'processing') AND job.available_at <= $1
                     AND job.expires_at > $1 AND workspaces.deletion_started_at IS NULL
                     AND NOT EXISTS (
                       SELECT 1 FROM workspace_media_deletion_jobs WHERE workspace_id = job.workspace_id
                     )
                     AND (job.request_contract IS NULL OR EXISTS (
                       SELECT 1 FROM users
                       JOIN workspace_members member ON member.user_id = users.id
                       WHERE users.id = job.created_by AND users.deleted_at IS NULL
                         AND member.workspace_id = job.workspace_id AND member.role IN ('owner', 'editor')
                     ))
                   ORDER BY job.available_at, job.created_at
                   FOR UPDATE OF job SKIP LOCKED
                   LIMIT 1
                 )
                 UPDATE authoring_jobs job
                 SET status = 'processing', attempts = attempts + 1, available_at = $2,
                     updated_at = $1
                 FROM candidate WHERE job.id = candidate.id
                 RETURNING job.id, job.request_contract`,
                [claimedAt, until],
              ),
            );
          const legacyClaim = { id: legacy.id, request_contract: legacy.requestContract };
          expect((await claimFromOldWorker(claimAt, legacyLeaseUntil)).rows).toEqual([legacyClaim]);
          expect((await claimFromOldWorker(claimAt, legacyLeaseUntil)).rows).toEqual([]);
          await expect(
            postgres.claimAuthoringJob(legacyLeaseUntil, leaseUntil),
          ).resolves.toMatchObject({
            id: job.id,
            outputLocale: "fr",
            status: "processing",
            attempts: 1,
            availableAt: leaseUntil,
          });
          const claim = { jobId: job.id, attempts: 1, claimedAt: legacyLeaseUntil };
          expect(await postgres.isAuthoringJobClaimCurrent(claim, legacyLeaseUntil)).toBe(true);
          expect(await postgres.isAuthoringJobClaimCurrent(claim, leaseUntil)).toBe(false);
          expect((await claimFromOldWorker(legacyLeaseUntil, leaseUntil)).rows).toEqual([
            legacyClaim,
          ]);
          expect((await claimFromOldWorker(leaseUntil, nextLeaseUntil)).rows).toEqual([
            legacyClaim,
          ]);
          await postgres.cancelAuthoringJob(owner.workspaceId, legacy.id, owner.userId, leaseUntil);
          await expect(
            postgres.claimAuthoringJob(leaseUntil, nextLeaseUntil),
          ).resolves.toMatchObject({ id: job.id, attempts: 2, availableAt: nextLeaseUntil });

          const secondClaim = { jobId: job.id, attempts: 2, claimedAt: leaseUntil };
          expect(await postgres.retryAuthoringJob(secondClaim, "Try again", retryAt, false)).toBe(
            true,
          );
          expect(await postgres.claimAuthoringJob(nextLeaseUntil, retryLeaseUntil)).toBeNull();
          expect((await claimFromOldWorker(retryAt, retryLeaseUntil)).rows).toEqual([]);
          await expect(postgres.claimAuthoringJob(retryAt, retryLeaseUntil)).resolves.toMatchObject(
            {
              id: job.id,
              attempts: 3,
            },
          );

          const thirdClaim = { jobId: job.id, attempts: 3, claimedAt: retryAt };
          expect(await postgres.deferAuthoringJob(thirdClaim, deferUntil)).toBe(true);
          expect(await postgres.claimAuthoringJob(retryLeaseUntil, finalLeaseUntil)).toBeNull();
          await expect(
            postgres.claimAuthoringJob(deferUntil, finalLeaseUntil),
          ).resolves.toMatchObject({ id: job.id, attempts: 3, availableAt: finalLeaseUntil });

          const stored = await postgres.systemTransaction((client) =>
            client.query(
              "SELECT request_contract, output_locale, available_at FROM authoring_jobs WHERE id=$1",
              [job.id],
            ),
          );
          expect(stored.rows).toEqual([
            {
              request_contract: job.requestContract,
              output_locale: "fr",
              available_at: job.expiresAt,
            },
          ]);
          await postgres.cancelAuthoringJob(owner.workspaceId, job.id, owner.userId, deferUntil);
        },
      );

      it.skipIf(backend !== "postgres")(
        "keeps localized jobs out of the old queue when either operator build requeues them",
        async () => {
          const postgres = repository as PostgresRepository;
          const owner = await createCreator(postgres);
          const now = new Date();
          const past = new Date(now.getTime() - 1_000);
          const localizedFailure = () => ({
            ...keyedSourceJob(owner, past),
            outputLocale: "fr" as const,
            status: "failed" as const,
          });
          const oldJob = await postgres.createAuthoringJob(localizedFailure());
          const newJob = await postgres.createAuthoringJob(localizedFailure());
          const requeued = await postgres.systemTransaction((client) =>
            client.query(
              `UPDATE authoring_jobs SET status='pending',available_at=$2,last_error=NULL,updated_at=$2
               WHERE id=$1 AND status='failed' AND expires_at>$2 AND applied_quiz_id IS NULL
                 AND output IS NULL AND (source_text IS NOT NULL OR source_blob IS NOT NULL) RETURNING id`,
              [oldJob.id, now],
            ),
          );
          expect(requeued.rowCount).toBe(1);
          const platform = createPlatformRepository(postgres);
          expect(await platform.retryFailedProductJob("authoring", newJob.id, now)).toBe(true);
          for (const job of [oldJob, newJob]) {
            await expect(
              postgres.getAuthoringJob(owner.workspaceId, job.id),
            ).resolves.toMatchObject({ status: "pending", availableAt: now });
            const stored = await postgres.systemTransaction((client) =>
              client.query("SELECT available_at FROM authoring_jobs WHERE id=$1", [job.id]),
            );
            expect(stored.rows).toEqual([{ available_at: job.expiresAt }]);
            await postgres.cancelAuthoringJob(owner.workspaceId, job.id, owner.userId, now);
          }
        },
      );

      it.each([
        { kind: "keyed", createJob: keyedSourceJob },
        { kind: "legacy", createJob: sourceJob },
      ])(
        "rolls back $kind source admission and usage when the audit write fails",
        async ({ createJob }) => {
          const owner = await createCreator(repository);
          const { workspaceId } = owner;
          const now = new Date();
          const job = createJob(owner, now);
          const error = rejectNextAcceptanceAudit(repository, async () => {
            expect(await repository.getAuthoringJob(workspaceId, job.id)).toBeNull();
            expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(0);
            expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);
          });
          await expect(
            repository.admitAuthoringJobWithinLimit(job, now, 1, "failed-admission"),
          ).rejects.toBe(error);
          expect(await repository.getAuthoringJob(workspaceId, job.id)).toBeNull();
          expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(0);
          expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);

          await expect(
            repository.admitAuthoringJobWithinLimit(job, now, 1, "retried-admission"),
          ).resolves.toMatchObject({ created: true, job: { id: job.id } });
          expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(1);
          expect(await repository.listAuditEvents(workspaceId, null, 10)).toMatchObject([
            { requestId: "retried-admission", targetId: job.id },
          ]);
        },
      );

      it.skipIf(backend !== "memory").each(["keyed", "legacy"] as const)(
        "preserves a downgrade while a %s source admission audit is staged",
        async (kind) => {
          const memory = repository as MemoryRepository;
          const owner = await createCreator(memory);
          const editor = await inviteSourceEditor(memory, owner);
          const now = new Date();
          const job = kind === "keyed" ? keyedSourceJob(editor, now) : sourceJob(editor, now);
          const write = memory.recordAudit.bind(memory);
          vi.spyOn(memory, "recordAudit").mockImplementationOnce(async (...args) => {
            await write(...args);
            await memory.updateWorkspaceMemberRole(editor.workspaceId, editor.userId, "viewer");
          });
          await expect(
            memory.admitAuthoringJobWithinLimit(job, now, 1, "downgraded-admission"),
          ).rejects.toBeInstanceOf(AuthoringJobUnavailableError);
          expect(await memory.getCreatorByUserId(editor.userId, editor.workspaceId)).toMatchObject({
            role: "viewer",
          });
          expect(await memory.getAuthoringJob(editor.workspaceId, job.id)).toBeNull();
          expect(await memory.countAuthoringJobsSince(editor.workspaceId, now)).toBe(0);
          expect(await memory.listAuditEvents(editor.workspaceId, null, 10)).toEqual([]);
        },
      );

      it("fences trusted-source admission, apply and replay during workspace or organization suspension", async () => {
        const owner = await createCreator(repository);
        const { workspaceId, userId: actorId } = owner;
        const now = new Date(Date.now() + 120_000);
        const job = keyedSourceJob(owner, now);
        const proposal = sourceProposal(job);
        const leaseUntil = new Date(now.getTime() + 30_000);
        await repository.admitAuthoringJobWithinLimit(job, now, 20);
        expect(await repository.claimAuthoringJob(now, leaseUntil)).toMatchObject({ id: job.id });
        expect(
          await repository.completeAuthoringJob(
            { jobId: job.id, attempts: 1, claimedAt: now },
            proposal,
            now,
          ),
        ).toBe(true);

        const quiz: QuizRecord = {
          id: randomUUID(),
          workspaceId,
          title: proposal.checkpointSet.title,
          description: "",
          status: "draft",
          draft: proposal.checkpointSet,
          lastEditedBy: actorId,
          currentVersionId: null,
          createdAt: now,
          updatedAt: now,
        };
        const intent = {
          workspaceId,
          actorId,
          jobId: job.id,
          mutationId: randomUUID(),
          applyHash: "a".repeat(64),
          proposalHash: authoringDraftContentHash(proposal),
          buildQuiz: () => quiz,
          now,
        };
        const platform = createPlatformRepository(repository);
        const organization = (await platform.getOrganizationForWorkspace(workspaceId))!;
        const setStatus = [
          (status: "active" | "suspended") => platform.updateWorkspaceStatus(workspaceId, status),
          (status: "active" | "suspended") =>
            platform.updateOrganizationStatus(organization.id, status),
        ];
        for (const update of setStatus) {
          await update("suspended");
          try {
            await expect(repository.applyAuthoringRoundDraft(intent)).rejects.toBeInstanceOf(
              AuthoringJobUnavailableError,
            );
            await expect(repository.applyAuthoringJobDraft(intent)).resolves.toBeNull();
            await expect(
              repository.admitAuthoringJobWithinLimit(sourceJob(owner, now), now, 20),
            ).rejects.toBeInstanceOf(AuthoringJobUnavailableError);
            expect(await repository.getQuiz(workspaceId, quiz.id)).toBeNull();
            expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(1);
          } finally {
            await update("active");
          }
        }
        const accepted = (await repository.applyAuthoringRoundDraft(intent))!;
        expect(accepted.created).toBe(true);
        for (const update of setStatus) {
          await update("suspended");
          try {
            await expect(repository.recoverAuthoringRoundApply(intent)).rejects.toBeInstanceOf(
              AuthoringJobUnavailableError,
            );
          } finally {
            await update("active");
          }
        }
        await expect(repository.recoverAuthoringRoundApply(intent)).resolves.toMatchObject({
          receipt: accepted.receipt,
        });
      });

      it("fences Round creation by the ready proposal and retains the accepted receipt", async () => {
        const owner = await createCreator(repository);
        const editor = await inviteSourceEditor(repository, owner);
        const now = new Date(Date.now() + 120_000);
        const { workspaceId, userId: actorId } = owner;
        const job = keyedSourceJob(editor, now);
        const proposal = sourceProposal(job);
        await repository.admitAuthoringJobWithinLimit(job, now, 2);
        const leaseUntil = new Date(now.getTime() + 30_000);
        await expect(repository.claimAuthoringJob(now, leaseUntil)).resolves.toMatchObject({
          id: job.id,
          attempts: 1,
        });
        const claim = { jobId: job.id, attempts: 1, claimedAt: now };
        expect(await repository.completeAuthoringJob(claim, proposal, job.expiresAt)).toBe(false);
        expect(
          await repository.completeAuthoringJob(
            claim,
            { ...proposal, sourceDigest: "a".repeat(64) },
            now,
          ),
        ).toBe(false);
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "viewer");
        expect(await repository.completeAuthoringJob(claim, proposal, now)).toBe(false);
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "editor");
        expect(await repository.completeAuthoringJob(claim, proposal, now)).toBe(true);

        const quiz: QuizRecord = {
          id: randomUUID(),
          workspaceId,
          title: proposal.checkpointSet.title,
          description: "",
          status: "draft",
          draft: proposal.checkpointSet,
          lastEditedBy: actorId,
          currentVersionId: null,
          folderId: null,
          tags: ["ai-assisted"],
          createdAt: now,
          updatedAt: now,
        };
        const intent = {
          workspaceId,
          actorId,
          jobId: job.id,
          mutationId: randomUUID(),
          applyHash: "1".repeat(64),
          proposalHash: authoringDraftContentHash(proposal),
          buildQuiz: () => quiz,
          now,
          auditRequestId: "round-apply",
        };
        await expect(
          repository.applyAuthoringRoundDraft({
            ...intent,
            proposalHash: "0".repeat(64),
          }),
        ).resolves.toBeNull();
        expect(await repository.getQuiz(workspaceId, quiz.id)).toBeNull();
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "viewer");
        await expect(repository.applyAuthoringRoundDraft(intent)).rejects.toBeInstanceOf(
          AuthoringJobUnavailableError,
        );
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "editor");
        const auditError = rejectNextAcceptanceAudit(repository, async () => {
          expect(await repository.getQuiz(workspaceId, quiz.id)).toBeNull();
          expect(await repository.listQuizDraftHistory(workspaceId, quiz.id)).toEqual([]);
          expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);
        });
        await expect(
          repository.applyAuthoringRoundDraft({ ...intent, auditRequestId: "failed-apply" }),
        ).rejects.toBe(auditError);
        expect(await repository.getQuiz(workspaceId, quiz.id)).toBeNull();
        expect(await repository.listQuizDraftHistory(workspaceId, quiz.id)).toEqual([]);
        expect(await repository.recoverAuthoringRoundApply(intent)).toBeNull();
        expect(await repository.getAuthoringJob(workspaceId, job.id)).toMatchObject({
          appliedQuizId: null,
        });
        expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);

        const [first, second] = await Promise.all([
          repository.applyAuthoringRoundDraft(intent),
          repository.applyAuthoringRoundDraft({
            ...intent,
            buildQuiz: () => ({ ...quiz, id: randomUUID() }),
            auditRequestId: "concurrent-apply",
          }),
        ]);
        expect([first, second].filter((result) => result?.created)).toHaveLength(1);
        expect(first!.receipt).toEqual(second!.receipt);
        expect(first!.receipt).toEqual({
          schemaVersion: 1,
          mutationId: intent.mutationId,
          jobId: job.id,
          destination: "round",
          artifactId: first!.quiz.id,
        });
        expect(await repository.listQuizDraftHistory(workspaceId, first!.quiz.id)).toMatchObject([
          { revision: 0, savedBy: actorId },
        ]);
        await expect(
          repository.applyAuthoringRoundDraft({
            ...intent,
            mutationId: randomUUID(),
            auditRequestId: "second-mutation",
          }),
        ).resolves.toMatchObject({ created: false, quiz: { id: first!.quiz.id } });
        expect(await repository.listAuditEvents(workspaceId, null, 10)).toMatchObject([
          {
            workspaceId,
            actorId,
            action: "authoring.job.apply",
            targetType: "quiz",
            targetId: first!.quiz.id,
            requestId: first!.created ? "round-apply" : "concurrent-apply",
            metadata: { authoringJobId: job.id },
          },
        ]);
        await expect(
          repository.recoverAuthoringRoundApply({ ...intent, applyHash: "2".repeat(64) }),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        await expect(
          repository.cancelAuthoringJob(workspaceId, job.id, actorId, now),
        ).resolves.toMatchObject({ status: "failed", appliedQuizId: first!.quiz.id, output: null });
        const buildQuiz = vi.fn(() => quiz);
        await expect(
          repository.applyAuthoringJobDraft({
            workspaceId,
            jobId: job.id,
            actorId,
            now,
            buildQuiz,
          }),
        ).resolves.toMatchObject({ id: first!.quiz.id });
        expect(buildQuiz).not.toHaveBeenCalled();
        await expect(repository.applyAuthoringRoundDraft(intent)).resolves.toMatchObject({
          created: false,
          receipt: first!.receipt,
        });
        await expect(
          repository.applyAuthoringRoundDraft({
            ...intent,
            mutationId: randomUUID(),
            now: job.expiresAt,
          }),
        ).rejects.toBeInstanceOf(AuthoringJobUnavailableError);
        const lateJob = keyedSourceJob(editor, now);
        await repository.admitAuthoringJobWithinLimit(lateJob, now, 2);
        await expect(repository.claimAuthoringJob(now, leaseUntil)).resolves.toMatchObject({
          id: lateJob.id,
        });
        await repository.deleteAccount(editor.userId);
        expect(await repository.getAuthoringJob(workspaceId, job.id)).toBeNull();
        expect(
          await repository.completeAuthoringJob(
            { jobId: lateJob.id, attempts: 1, claimedAt: now },
            sourceProposal(lateJob),
            now,
          ),
        ).toBe(false);
        expect(await repository.countAuthoringJobsSince(workspaceId, now)).toBe(2);
        await repository.purgeExpired(job.expiresAt);
        await expect(repository.recoverAuthoringRoundApply(intent)).resolves.toMatchObject({
          receipt: first!.receipt,
        });

        await repository.archiveQuiz(workspaceId, first!.quiz.id, true);
        expect(await repository.deleteQuiz(workspaceId, first!.quiz.id)).toBe("deleted");
        await expect(repository.recoverAuthoringRoundApply(intent)).rejects.toBeInstanceOf(
          AuthoringJobUnavailableError,
        );
        await expect(repository.applyAuthoringRoundDraft(intent)).rejects.toBeInstanceOf(
          AuthoringJobUnavailableError,
        );
      });

      it("suspends existing source claims and resumes pending work after workspace restoration", async () => {
        const owner = await createCreator(repository);
        const platform = createPlatformRepository(repository);
        const now = new Date(Date.now() + 180_000);
        const leaseUntil = new Date(now.getTime() + 10_000);
        const nextLease = new Date(now.getTime() + 20_000);
        const claimedJob = sourceJob(owner, now);
        const nextJob = keyedSourceJob(owner, new Date(now.getTime() + 1));
        await repository.createAuthoringJob(claimedJob);
        await repository.createAuthoringJob(nextJob);
        await expect(repository.claimAuthoringJob(now, leaseUntil)).resolves.toMatchObject({
          id: claimedJob.id,
        });
        const claim = { jobId: claimedJob.id, attempts: 1, claimedAt: now };

        await platform.updateWorkspaceStatus(owner.workspaceId, "suspended");
        expect(await repository.isAuthoringJobClaimCurrent(claim, now)).toBe(false);
        expect(await repository.completeAuthoringJob(claim, sourceProposal(claimedJob), now)).toBe(
          false,
        );
        await expect(
          repository.claimAuthoringJob(nextJob.createdAt, nextLease),
        ).resolves.toBeNull();
        await expect(
          repository.getAuthoringJob(owner.workspaceId, claimedJob.id),
        ).resolves.toMatchObject({
          status: "processing",
          output: null,
        });
        await expect(
          repository.getAuthoringJob(owner.workspaceId, nextJob.id),
        ).resolves.toMatchObject({
          status: "pending",
          sourceText: nextJob.sourceText,
        });

        await platform.updateWorkspaceStatus(owner.workspaceId, "active");
        await expect(repository.claimAuthoringJob(leaseUntil, nextLease)).resolves.toMatchObject({
          id: nextJob.id,
        });
        expect(
          await repository.completeAuthoringJob(claim, sourceProposal(claimedJob), leaseUntil),
        ).toBe(false);
      });

      it("clears only the revoked uploader's pending and leased sources and claims the next live job", async () => {
        const owner = await createCreator(repository);
        const editor = await inviteSourceEditor(repository, owner);
        const unrelated = await createCreator(repository);
        const now = new Date(Date.now() + 180_000);
        const leaseUntil = new Date(now.getTime() + 30_000);
        const later = new Date(now.getTime() + 1_000);
        const { workspaceId } = owner;
        const leased = {
          ...keyedSourceJob(editor, now),
          outputLocale: "fr" as const,
          sourceType: "pdf" as const,
          sourceMimeType: "application/pdf",
          sourceText: null,
          sourceBlob: Buffer.from("Synthetic PDF source"),
        };
        const healthyLease = keyedSourceJob(owner, new Date(now.getTime() + 1));
        const pending = {
          ...sourceJob(editor, new Date(now.getTime() + 2)),
        };
        const next = keyedSourceJob(unrelated, new Date(now.getTime() + 3));
        const expired = keyedSourceJob(editor, new Date(now.getTime() - 120_000));
        const claim = { jobId: leased.id, attempts: 1, claimedAt: now };
        const healthyClaim = {
          jobId: healthyLease.id,
          attempts: 1,
          claimedAt: healthyLease.createdAt,
        };
        for (const job of [leased, healthyLease, pending, next, expired])
          await repository.createAuthoringJob(job);
        await expect(repository.claimAuthoringJob(now, leaseUntil)).resolves.toMatchObject({
          id: leased.id,
          sourceBlob: expect.any(Uint8Array),
        });
        await expect(
          repository.claimAuthoringJob(healthyLease.createdAt, leaseUntil),
        ).resolves.toMatchObject({
          id: healthyLease.id,
          attempts: 1,
        });
        expect(await repository.isAuthoringJobClaimCurrent(claim, later)).toBe(true);

        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "viewer");
        expect(await repository.isAuthoringJobClaimCurrent(claim, later)).toBe(false);
        expect(await repository.completeAuthoringJob(claim, sourceProposal(leased), later)).toBe(
          false,
        );
        await expect(repository.claimAuthoringJob(later, leaseUntil)).resolves.toMatchObject({
          id: next.id,
          attempts: 1,
        });
        for (const job of [leased, pending]) {
          expect(await repository.getAuthoringJob(workspaceId, job.id)).toMatchObject({
            status: "failed",
            sourceText: null,
            sourceBlob: null,
            lastError: "The source author is no longer available",
          });
        }
        expect(await repository.getAuthoringJob(workspaceId, expired.id)).toMatchObject({
          status: "pending",
        });
        expect(await repository.isAuthoringJobClaimCurrent(healthyClaim, later)).toBe(true);
        expect(await repository.isAuthoringJobClaimCurrent(healthyClaim, leaseUntil)).toBe(false);
        await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "editor");
        expect(await repository.completeAuthoringJob(claim, sourceProposal(leased), later)).toBe(
          false,
        );
        expect(
          await repository.retryAuthoringJob(claim, "Lease already superseded", later, false),
        ).toBe(false);
        expect(await repository.deferAuthoringJob(claim, leaseUntil)).toBe(false);
        expect(
          await repository.completeAuthoringJob(healthyClaim, sourceProposal(healthyLease), later),
        ).toBe(true);
        await expect(repository.claimAuthoringJob(later, leaseUntil)).resolves.toBeNull();
      });

      it.skipIf(backend !== "postgres")(
        "rejects trusted-source completion when a receipt lock outlasts the lease",
        async () => {
          const postgres = repository as PostgresRepository;
          const owner = await createCreator(postgres);
          const now = new Date();
          const leaseUntil = new Date(now.getTime() + 4_000);
          const job = await postgres.createAuthoringJob({
            ...keyedSourceJob(owner, now),
            outputLocale: "fr",
            status: "processing",
            attempts: 1,
            availableAt: leaseUntil,
          });
          const blocker = await postgres.pool.connect();
          let completion: Promise<unknown> | undefined;
          try {
            await blocker.query("BEGIN");
            await blocker.query("SELECT set_config('app.workspace_id', $1, true)", [
              owner.workspaceId,
            ]);
            // Match the request-recovery row lock and release it without changing the job.
            await blocker.query("SELECT id FROM authoring_jobs WHERE id=$1 FOR SHARE", [job.id]);
            completion = postgres
              .completeAuthoringJob(
                { jobId: job.id, attempts: 1, claimedAt: now },
                sourceProposal(job),
                now,
              )
              .catch((error: unknown) => error);
            await expect
              .poll(
                async () => {
                  await blocker.query("SELECT pg_stat_clear_snapshot()");
                  const result = await blocker.query<{ waiting: boolean }>(
                    `SELECT EXISTS (
                       SELECT 1 FROM pg_stat_activity
                       WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
                         AND query LIKE '%authoring_jobs%'
                     ) AS waiting`,
                  );
                  return result.rows[0]?.waiting;
                },
                { timeout: 2_500 },
              )
              .toBe(true);
            expect(Date.now()).toBeLessThan(leaseUntil.getTime());
            await blocker.query("SELECT pg_sleep_until($1::timestamptz)", [leaseUntil]);
            await blocker.query("COMMIT");
            expect(await completion).toBe(false);
            expect(await postgres.getAuthoringJob(owner.workspaceId, job.id)).toMatchObject({
              status: "processing",
              output: null,
              sourceText: job.sourceText,
            });
          } finally {
            await blocker.query("ROLLBACK");
            blocker.release();
            await completion;
          }
        },
      );

      it.skipIf(backend !== "postgres")(
        "rejects a fresh Round apply when the source expires while waiting for its lock",
        async () => {
          const postgres = repository as PostgresRepository;
          const owner = await createCreator(postgres);
          const { workspaceId, userId: actorId } = owner;
          const now = new Date();
          const job = keyedSourceJob(owner, now);
          const output = sourceProposal(job);
          await postgres.createAuthoringJob({ ...job, status: "ready", output, sourceText: null });
          const writer = await postgres.pool.connect();
          let pending: Promise<unknown> | undefined;
          try {
            await writer.query("BEGIN");
            await writer.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
            await writer.query("SELECT id FROM authoring_jobs WHERE id=$1 FOR UPDATE", [job.id]);
            const accepted = postgres.applyAuthoringRoundDraft({
              workspaceId,
              actorId,
              jobId: job.id,
              mutationId: randomUUID(),
              applyHash: "a".repeat(64),
              proposalHash: authoringDraftContentHash(output),
              buildQuiz: () => {
                throw new Error("An expired source must never be applied");
              },
              now,
            });
            pending = accepted.catch((error: unknown) => error);
            await expect
              .poll(
                async () => {
                  await writer.query("SELECT pg_stat_clear_snapshot()");
                  const blocked = await writer.query<{ waiting: boolean }>(
                    `SELECT EXISTS (
                   SELECT 1 FROM pg_stat_activity
                   WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
                     AND query LIKE '%authoring_jobs%FOR UPDATE%'
                 ) AS waiting`,
                  );
                  return blocked.rows[0]?.waiting;
                },
                { timeout: 2_500 },
              )
              .toBe(true);
            await writer.query(
              "UPDATE authoring_jobs SET expires_at=clock_timestamp() WHERE id=$1",
              [job.id],
            );
            await writer.query("COMMIT");
            expect(await pending).toBeInstanceOf(AuthoringJobUnavailableError);
          } finally {
            await writer.query("ROLLBACK");
            writer.release();
            await pending;
          }
        },
      );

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
              .poll(
                async () => {
                  await writer.query("SELECT pg_stat_clear_snapshot()");
                  const blocked = await writer.query<{ waiting: boolean }>(
                    `SELECT EXISTS (
                     SELECT 1 FROM pg_stat_activity
                     WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
                       AND query LIKE '%authoring_ai_disabled_operations%'
                   ) AS waiting`,
                  );
                  return blocked.rows[0]?.waiting;
                },
                { timeout: 2_500 },
              )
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
