import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  presentationQuestionSuggestionsSourceFingerprint,
  presentationQuestionSuggestionsSourceDigest,
  presentationQuestionSuggestionsRequestHash,
  presentationQuestionSuggestionsProposalHash,
} from "@openround/contracts";
import {
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import {
  expectCanceledQuestionsPreserveApplyReceipts,
  expectPresentationAiCancellation,
  expectPresentationAiSuspensionPreservesAdmission,
  expectPresentationAiWorkspaceChange,
  presentationAiQueues,
} from "./support/presentation-ai-cancellation-conformance.js";
import {
  expectQuestionSuggestionsConformance,
  expectQuestionSuggestionsLanguageFilter,
  expectQuestionSuggestionsCapacity,
  expectQuestionSuggestionsSourceFence,
  expectQuestionSuggestionsInsertionFence,
  expectQuestionSuggestionsLifecycle,
  expectQuestionSuggestionsRevocation,
  expectQuestionSuggestionsMotionConformance,
  questionSuggestionsFixture,
  questionInsertion,
  questionProposal,
  questionFence,
} from "./support/presentation-question-suggestions-conformance.js";
import {
  assistanceIdentity,
  assistanceProposal,
  assistanceFence,
} from "./support/presentation-assistance-conformance.js";
import { textFence, textProposal } from "./support/presentation-text-assistance-conformance.js";
import { summaryMember } from "./support/session-summary-conformance.js";
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL,
  runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))("Presentation question suggestions PostgreSQL", () => {
  const database = `presentation_question_suggestions_${randomUUID().replaceAll("-", "")}`;
  let created = false,
    repository: PostgresRepository,
    administrator: PostgresRepository;
  beforeAll(async () => {
    await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
    const cluster = new PostgresRepository(adminUrl!);
    try {
      await cluster.pool.query(`CREATE DATABASE "${database}"`);
      created = true;
    } finally {
      await cluster.close();
    }
    const admin = new URL(adminUrl!),
      runtime = new URL(runtimeUrl!);
    admin.pathname = runtime.pathname = `/${database}`;
    administrator = new PostgresRepository(admin.toString());
    await administrator.migrate();
    await administrator.migrate();
    repository = new PostgresRepository(runtime.toString());
    await repository.initialize();
    expect(
      assertRestrictedRuntimeDatabasePrincipal(await repository.inspectRuntimeDatabasePrincipal()),
    ).toMatchObject({ superuser: false, bypassRls: false });
    expect(
      (await administrator.pool.query("SELECT name FROM _openround_migrations WHERE version=104"))
        .rows,
    ).toEqual([{ name: "presentation_question_suggestions" }]);
    expect(
      (
        await administrator.pool.query(
          "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='presentation_question_suggestions_jobs'",
        )
      ).rows,
    ).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  }, 60000);
  afterAll(async () => {
    await repository?.close();
    await administrator?.close();
    if (created) {
      const cluster = new PostgresRepository(adminUrl!);
      try {
        await dropPostgresTestDatabase(cluster.pool, database);
      } finally {
        await cluster.close();
      }
    }
  });
  it.each(presentationAiQueues)(
    "cancels and scrubs queued, leased and ready %s jobs",
    async (queue) => {
      await expectPresentationAiCancellation(repository, queue, async (kind, ids) => {
        const sourceColumn = {
          assistance: "outline",
          text_assistance: "original_text",
          question_suggestions: "source_snapshot",
        }[kind];
        const { rows } = await administrator.pool.query(
          `SELECT canceled_at, ${sourceColumn} AS source, proposal, proposal_hash, proposal_model_version,
                lease_token, lease_until FROM presentation_${kind}_jobs WHERE id=ANY($1::uuid[])`,
          [ids],
        );
        expect(rows).toHaveLength(ids.length);
        for (const row of rows)
          expect(row).toEqual({
            canceled_at: expect.any(Date),
            source: null,
            proposal: null,
            proposal_hash: null,
            proposal_model_version: null,
            lease_token: null,
            lease_until: null,
          });
      });
    },
  );
  it.each(presentationAiQueues)(
    "checks current membership and suspension at the live claim and apply fences for %s",
    async (queue) => {
      await expectPresentationAiWorkspaceChange(repository, queue, async (jobId) => {
        const sourceColumn = {
          assistance: "outline",
          text_assistance: "original_text",
          question_suggestions: "source_snapshot",
        }[queue];
        await expect(
          administrator.pool.query(
            `SELECT status, created_by, ${sourceColumn} AS source, proposal,
                    proposal_hash, lease_token, lease_until
               FROM presentation_${queue}_jobs WHERE id=$1`,
            [jobId],
          ),
        ).resolves.toMatchObject({
          rows: [
            {
              status: "failed",
              created_by: null,
              source: null,
              proposal: null,
              proposal_hash: null,
              lease_token: null,
              lease_until: null,
            },
          ],
        });
      });
    },
  );
  it("discards completion when the lease expires while PostgreSQL is waiting for the job row", async () => {
    const f = await questionSuggestionsFixture(repository);
    const { job } = await f.jobs.create(f.create());
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 1_500);
    const claim = (await f.jobs.claim(now, leaseUntil))!;
    expect(claim.id).toBe(job.id);
    const blocker = await administrator.pool.connect();
    let completing: Promise<boolean> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT id FROM presentation_question_suggestions_jobs WHERE id=$1 FOR UPDATE",
        [job.id],
      );
      const {
        rows: [backend],
      } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      completing = f.jobs.complete({
        ...questionFence(claim, now),
        proposal: questionProposal(claim),
      });
      await expect
        .poll(
          async () =>
            (
              await administrator.pool.query(
                "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND $2 = ANY(pg_blocking_pids(pid))",
                [database, backend!.pid],
              )
            ).rowCount,
        )
        .toBe(1);
      expect(Date.now()).toBeLessThan(leaseUntil.getTime());
      await delay(Math.max(0, leaseUntil.getTime() - Date.now()) + 10);
      await blocker.query("COMMIT");
      await expect(completing).resolves.toBe(false);
      await expect(f.jobs.get({ ...f.context, jobId: job.id })).resolves.toMatchObject({
        status: "processing",
        proposal: null,
      });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await completing?.catch(() => undefined);
      await repository.deleteAccount(f.actor.userId);
    }
  });
  it.each(
    presentationAiQueues.flatMap((queue) =>
      (["workspace", "organization"] as const).map((scope) => [queue, scope] as const),
    ),
  )("keeps pending %s jobs and admission through %s suspension", async (queue, scope) => {
    await expectPresentationAiSuspensionPreservesAdmission(repository, queue, scope);
  });
  it("filters suspended jobs before the claim candidate limit", async () => {
    const platform = createPlatformRepository(repository);
    const actors: string[] = [];
    try {
      // Each workspace admits at most two jobs. Fill all 50 candidate positions.
      for (let i = 0; i < 25; i++) {
        const pending = await questionSuggestionsFixture(repository);
        actors.push(pending.actor.userId);
        await pending.jobs.create(pending.create());
        await pending.jobs.create(pending.create());
        if (i % 2 === 0)
          await platform.updateWorkspaceStatus(pending.actor.workspaceId, "suspended");
        else {
          const organization = await platform.getOrganizationForWorkspace(
            pending.actor.workspaceId,
          );
          await platform.updateOrganizationStatus(organization!.id, "suspended");
        }
      }
      const f = await questionSuggestionsFixture(repository);
      actors.push(f.actor.userId);
      const { job } = await f.jobs.create(f.create());
      const now = new Date();
      await expect(f.jobs.claim(now, new Date(now.getTime() + 60_000))).resolves.toMatchObject({
        id: job.id,
        attempt: 1,
      });
    } finally {
      for (const userId of actors) await repository.deleteAccount(userId);
    }
  }, 30_000);

  it("preserves a candidate suspended while waiting for the workspace lock", async () => {
    const f = await questionSuggestionsFixture(repository);
    const { job } = await f.jobs.create(f.create());
    const { workspaceId } = f.actor;
    const blocker = await administrator.pool.connect();
    let claiming: ReturnType<typeof f.jobs.claim> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM workspaces WHERE id=$1 FOR UPDATE", [workspaceId]);
      const {
        rows: [backend],
      } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const now = new Date();
      const leaseUntil = new Date(now.getTime() + 60_000);
      claiming = f.jobs.claim(now, leaseUntil);
      await expect
        .poll(
          async () =>
            (
              await administrator.pool.query(
                "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND $2 = ANY(pg_blocking_pids(pid))",
                [database, backend!.pid],
              )
            ).rowCount,
        )
        .toBe(1);
      await blocker.query("UPDATE workspaces SET platform_status='suspended' WHERE id=$1", [
        workspaceId,
      ]);
      await blocker.query("COMMIT");

      await expect(claiming).resolves.toBeNull();
      await createPlatformRepository(repository).updateWorkspaceStatus(workspaceId, "active");
      await expect(f.jobs.get({ ...f.context, jobId: job.id })).resolves.toEqual(job);
      await expect(f.jobs.claim(now, leaseUntil)).resolves.toMatchObject({
        id: job.id,
        attempt: 1,
      });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await claiming?.catch(() => undefined);
      await repository.deleteAccount(f.actor.userId);
    }
  });
  it("filters list before the limit and fences cancellation by output language", async () => {
    await expectQuestionSuggestionsLanguageFilter(repository);
  });
  it("replays the accepted apply receipt after canceling the historical proposal", async () => {
    await expectCanceledQuestionsPreserveApplyReceipts(repository);
  });
  it.each(["assistance", "text_assistance", "question_suggestions"] as const)(
    "persists an immutable version marker for %s requests under the runtime role",
    async (queue) => {
      const f = await questionSuggestionsFixture(repository);
      const { job } =
        queue === "assistance"
          ? await f.outlineJobs.create(f.outlineCreate())
          : queue === "text_assistance"
            ? await f.textJobs.create(f.textCreate())
            : await f.jobs.create(f.create());
      const table = `presentation_${queue}_jobs`;
      const client = await repository.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.workspace_id', $1, true)", [
          f.actor.workspaceId,
        ]);
        expect(
          (
            await client.query(`SELECT request_contract_version FROM ${table} WHERE id=$1`, [
              job.id,
            ])
          ).rows,
        ).toEqual([{ request_contract_version: 1 }]);
        await expect(
          client.query(`UPDATE ${table} SET request_contract_version=NULL WHERE id=$1`, [job.id]),
        ).rejects.toMatchObject({ code: "23514" });
      } finally {
        await client.query("ROLLBACK");
        client.release();
        await repository.deleteAccount(f.actor.userId);
      }
    },
  );
  it.each(["assistance", "text_assistance", "question_suggestions"] as const)(
    "persists rollback-compatible %s proposals and clears model versions on expiry and erasure",
    async (queue) => {
      const f = await questionSuggestionsFixture(repository);
      const jobs =
        queue === "assistance" ? f.outlineJobs : queue === "text_assistance" ? f.textJobs : f.jobs;
      const table = `presentation_${queue}_jobs`;
      const modelVersion = "test-2026-12-03";
      async function complete({
        actorId = f.actor.userId,
        expiresAt,
      }: {
        actorId?: string;
        expiresAt?: Date;
      }) {
        const leaseUntil = new Date(f.now.getTime() + 10_000);
        if (queue === "assistance") {
          const { job } = await f.outlineJobs.create({ ...f.outlineCreate(), actorId, expiresAt });
          const claim = (await f.outlineJobs.claim(f.now, leaseUntil))!;
          expect(claim.id).toBe(job.id);
          const proposal = assistanceProposal(job);
          await expect(
            f.outlineJobs.complete({
              ...assistanceFence(claim, f.now),
              proposal: { ...proposal, modelVersion },
            }),
          ).resolves.toBe(true);
          return { job, proposal };
        }
        if (queue === "text_assistance") {
          const { job } = await f.textJobs.create({ ...f.textCreate(), actorId, expiresAt });
          const claim = (await f.textJobs.claim(f.now, leaseUntil))!;
          expect(claim.id).toBe(job.id);
          const proposal = textProposal(claim);
          await expect(
            f.textJobs.complete({
              ...textFence(claim, f.now),
              proposal: { ...proposal, modelVersion },
            }),
          ).resolves.toBe(true);
          return { job, proposal };
        }
        const { job } = await f.jobs.create({ ...f.create(), actorId, expiresAt });
        const claim = (await f.jobs.claim(f.now, leaseUntil))!;
        expect(claim.id).toBe(job.id);
        const proposal = questionProposal(claim);
        await expect(
          f.jobs.complete({
            ...questionFence(claim, f.now),
            proposal: { ...proposal, modelVersion },
          }),
        ).resolves.toBe(true);
        return { job, proposal };
      }

      const expiresAt = new Date(f.now.getTime() + 60_000);
      const { job, proposal } = await complete({ expiresAt });
      // The fixtures produce the canonical v1 field order.
      const proposalHash = createHash("sha256").update(JSON.stringify(proposal)).digest("hex");
      const client = await repository.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
        const { rows } = await client.query(
          `SELECT proposal,proposal_hash,proposal_model_version FROM ${table} WHERE id=$1`,
          [job.id],
        );
        expect(rows).toEqual([
          { proposal, proposal_hash: proposalHash, proposal_model_version: modelVersion },
        ]);
        await expect(
          client.query(`UPDATE ${table} SET proposal_model_version='substituted' WHERE id=$1`, [
            job.id,
          ]),
        ).rejects.toMatchObject({ code: "23514" });
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      await expect(jobs.get({ ...f.context, jobId: job.id })).resolves.toMatchObject({
        status: "ready",
        proposal: { ...proposal, modelVersion },
        proposalHash,
      });
      const exportKeys = {
        assistance: "presentationAssistanceJobs",
        text_assistance: "presentationTextAssistanceJobs",
        question_suggestions: "presentationQuestionSuggestionsJobs",
      } as const;
      const exported = await repository.exportAccount(f.actor.userId);
      expect(exported[exportKeys[queue]]).toMatchObject([
        { id: job.id, proposal: { ...proposal, modelVersion }, proposal_hash: proposalHash },
      ]);

      const editor = await assistanceIdentity(repository);
      await summaryMember(repository, f.actor, editor, "editor");
      const { job: erasedJob } = await complete({ actorId: editor.userId });
      await expect(jobs.purgeExpired(expiresAt)).resolves.toContain(job.id);
      await repository.deleteAccount(editor.userId);
      const { rows } = await administrator.pool.query(
        `SELECT id,status,proposal,proposal_hash,proposal_model_version FROM ${table} WHERE id=ANY($1::uuid[])`,
        [[job.id, erasedJob.id]],
      );
      expect(rows).toHaveLength(2);
      for (const [id, status] of [
        [job.id, "expired"],
        [erasedJob.id, "failed"],
      ]) {
        expect(rows).toContainEqual({
          id,
          status,
          proposal: null,
          proposal_hash: null,
          proposal_model_version: null,
        });
      }
    },
  );
  it.each(["assistance", "text_assistance", "question_suggestions"] as const)(
    "refunds a deferred %s attempt under its live lease and retains the retry receipt",
    async (queue) => {
      const f = await questionSuggestionsFixture(repository);
      const { jobs, created } =
        queue === "assistance"
          ? { jobs: f.outlineJobs, created: await f.outlineJobs.create(f.outlineCreate()) }
          : queue === "text_assistance"
            ? { jobs: f.textJobs, created: await f.textJobs.create(f.textCreate()) }
            : { jobs: f.jobs, created: await f.jobs.create(f.create()) };
      const retryAt = new Date(f.now.getTime() + 2_000);
      const first = (await jobs.claim(f.now, new Date(f.now.getTime() + 10_000)))!;
      expect(first.id).toBe(created.job.id);
      await expect(
        jobs.fail({
          jobId: first.id,
          attempt: first.attempt,
          leaseToken: first.leaseToken,
          now: f.now,
          errorCode: "PROVIDER_UNAVAILABLE",
          terminal: false,
          availableAt: retryAt,
        }),
      ).resolves.toBe(true);
      const retry = (await jobs.claim(retryAt, new Date(retryAt.getTime() + 10_000)))!;
      expect(retry).toMatchObject({ attempt: 2, previousErrorCode: "PROVIDER_UNAVAILABLE" });
      const deferredUntil = new Date(retryAt.getTime() + 5_000);
      const defer = {
        jobId: retry.id,
        attempt: retry.attempt,
        leaseToken: retry.leaseToken,
        now: retryAt,
        availableAt: deferredUntil,
        previousErrorCode: retry.previousErrorCode,
      };
      await rawReject(
        `UPDATE presentation_${queue}_jobs SET status='pending',attempts=attempts-1,lease_token=NULL,lease_until=NULL,updated_at=lease_until,available_at=lease_until+interval '1 second' WHERE id=$1`,
        [retry.id],
        f.actor.workspaceId,
      );
      await expect(jobs.defer(defer)).resolves.toBe(true);
      await expect(jobs.get({ ...f.context, jobId: retry.id })).resolves.toMatchObject({
        status: "pending",
        attempts: 1,
        error: { code: "PROVIDER_UNAVAILABLE" },
        sourceDigest: created.job.sourceDigest,
      });
      await expect(
        jobs.claim(new Date(deferredUntil.getTime() - 1), retry.leaseUntil),
      ).resolves.toBeNull();
      const resumed = (await jobs.claim(deferredUntil, retry.leaseUntil))!;
      expect(resumed).toMatchObject({ id: retry.id, attempt: retry.attempt });
      expect(resumed.leaseToken).not.toBe(retry.leaseToken);
      await expect(jobs.defer({ ...defer, now: deferredUntil })).resolves.toBe(false);
      await expect(
        jobs.fail({
          jobId: resumed.id,
          attempt: resumed.attempt,
          leaseToken: resumed.leaseToken,
          now: deferredUntil,
          errorCode: "PROVIDER_UNAVAILABLE",
          terminal: true,
        }),
      ).resolves.toBe(true);
    },
  );
  it("preserves exact canonical source/proposal bytes, normal insertion and accepted receipts after expiry", async () => {
    const f = await expectQuestionSuggestionsConformance(repository);
    expect(
      (
        await administrator.pool.query(
          "SELECT status,source_snapshot,proposal,proposal_hash,created_by FROM presentation_question_suggestions_jobs WHERE workspace_id=$1",
          [f.actor.workspaceId],
        )
      ).rows,
    ).toEqual([
      {
        status: "expired",
        source_snapshot: null,
        proposal: null,
        proposal_hash: null,
        created_by: null,
      },
    ]);
  });
  it.each([false, true])(
    "admits, completes and applies suggestions on scene8 with the original text digest (motion cleared: %s)",
    async (cleared) => {
      const f = await expectQuestionSuggestionsMotionConformance(repository, cleared);
      const projected = (
        await administrator.pool.query(
          `SELECT source,openround_question_suggestions_source_json(source) canonical,
          encode(sha256(convert_to(openround_question_suggestions_source_json(source),'UTF8')),'hex') digest
         FROM (SELECT openround_question_suggestions_source($1::jsonb) source) projected`,
          [JSON.stringify(f.block)],
        )
      ).rows[0]!;
      expect(projected.source).toEqual(f.source);
      expect(projected.canonical).toBe(presentationQuestionSuggestionsSourceFingerprint(f.source));
      expect(projected.digest).toBe(presentationQuestionSuggestionsSourceDigest(f.source));
    },
  );
  it("retains scene1–7 source projections and rejects unsupported scene9 and invalid motion design", async () => {
    const f = await questionSuggestionsFixture(repository);
    const block = f.presentation.draft.blocks[0]!;
    if (block.kind !== "content" || !block.scene) throw new Error("Expected native source");
    const project = async (value: unknown) =>
      (
        await administrator.pool.query(
          "SELECT openround_question_suggestions_source($1::jsonb) source",
          [JSON.stringify(value)],
        )
      ).rows[0]!.source;
    for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(await project({ ...block, scene: { ...block.scene, schemaVersion } })).toEqual(
        f.source,
      );
    expect(await project({ ...block, scene: { ...block.scene, schemaVersion: 10 } })).toBeNull();
    expect(
      await project({
        ...block,
        scene: {
          ...block.scene,
          schemaVersion: 8,
          design: { theme: "ocean", font: "serif", spacing: "compact", motionBackground: "none" },
        },
      }),
    ).toBeNull();
    await repository.deleteAccount(f.actor.userId);
  });
  it("shares monthly allowance and combined presentation capacity across all three queues", async () => {
    await expectQuestionSuggestionsCapacity(repository);
  });
  it("rechecks full source language, rich paragraph kinds and reading order under the insertion lock", async () => {
    await expectQuestionSuggestionsSourceFence(repository);
  });
  it("rejects substituted question/block content and expired new insertions", async () => {
    await expectQuestionSuggestionsInsertionFence(repository);
  });
  it("fences reclaimed leases and the three-attempt ceiling", async () => {
    await expectQuestionSuggestionsLifecycle(repository);
  });
  it("scrubs private sources/proposals on author removal, downgrade and deletion without losing accepted receipts", async () => {
    for (const row of await expectQuestionSuggestionsRevocation(repository))
      expect(
        (
          await administrator.pool.query(
            "SELECT source_snapshot,proposal,proposal_hash,created_by,error_code FROM presentation_question_suggestions_jobs WHERE id=$1",
            [row.jobId],
          )
        ).rows,
      ).toEqual([
        {
          source_snapshot: null,
          proposal: null,
          proposal_hash: null,
          created_by: null,
          error_code: "SOURCE_UNAVAILABLE",
        },
      ]);
  });
  async function rawReject(sql: string, values: unknown[], workspaceId: string) {
    const client = await administrator.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [workspaceId]);
      await expect(client.query(sql, values)).rejects.toMatchObject({ code: "23514" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }
  it("binds localized rows to their exact locale and schedules them only for locale-aware workers", async () => {
    const f = await questionSuggestionsFixture(repository);
    const input = f.create();
    const request = { ...input.request, outputLanguage: "zh-Hant" as const };
    const { job } = await f.jobs.create({ ...input, request });
    expect(job).toMatchObject({
      outputLanguage: "zh-Hant",
      requestContract: { promptVersion: 2, outputLocale: "zh-Hant" },
    });
    await expect(f.jobs.create({ ...input, request, source: null })).resolves.toEqual({
      status: "duplicate",
      job,
    });
    await expect(f.jobs.create(input)).rejects.toMatchObject({ code: "CONFLICT" });
    const oldWorkerCandidates = async (now: Date) =>
      administrator.pool.query(
        `SELECT id FROM presentation_question_suggestions_jobs WHERE id=$1
          AND status IN ('pending','processing') AND available_at<=$2
          AND (lease_until IS NULL OR lease_until<=$2) AND expires_at>$2`,
        [job.id, now],
      );
    expect((await oldWorkerCandidates(f.now)).rows).toEqual([]);
    await rawReject(
      "UPDATE presentation_question_suggestions_jobs SET available_at=localized_available_at WHERE id=$1",
      [job.id],
      f.actor.workspaceId,
    );
    const leaseUntil = new Date(f.now.getTime() + 60_000);
    const first = (await f.jobs.claim(f.now, leaseUntil))!;
    expect(first).toMatchObject({ id: job.id, attempt: 1, outputLanguage: "zh-Hant" });
    const retryAt = new Date(f.now.getTime() + 2_000);
    const firstFence = questionFence(first, f.now);
    expect(
      await f.jobs.fail({
        ...firstFence,
        errorCode: "PROVIDER_UNAVAILABLE",
        terminal: false,
        availableAt: retryAt,
      }),
    ).toBe(true);
    expect((await oldWorkerCandidates(retryAt)).rows).toEqual([]);
    await expect(f.jobs.claim(new Date(retryAt.getTime() - 1), leaseUntil)).resolves.toBeNull();
    const retry = (await f.jobs.claim(retryAt, leaseUntil))!;
    expect(retry).toMatchObject({ id: job.id, attempt: 2, outputLanguage: "zh-Hant" });
    const deferredUntil = new Date(retryAt.getTime() + 5_000);
    expect(
      await f.jobs.defer({
        ...questionFence(retry, retryAt),
        availableAt: deferredUntil,
        previousErrorCode: retry.previousErrorCode,
      }),
    ).toBe(true);
    expect((await oldWorkerCandidates(deferredUntil)).rows).toEqual([]);
    await expect(
      f.jobs.claim(new Date(deferredUntil.getTime() - 1), leaseUntil),
    ).resolves.toBeNull();
    const resumed = (await f.jobs.claim(deferredUntil, leaseUntil))!;
    expect(resumed).toMatchObject({ id: job.id, attempt: 2, outputLanguage: "zh-Hant" });
    expect(resumed.leaseToken).not.toBe(retry.leaseToken);
    const english = questionProposal(resumed);
    const proposal = structuredClone({ ...english, outputLanguage: request.outputLanguage });
    proposal.suggestions[0]!.prompt = "這段文字如何影響共同討論？";
    proposal.suggestions[1]!.prompt = "在採用這段文字之前，你會如何審查它？";
    const resumedFence = questionFence(resumed, deferredUntil);
    await expect(f.jobs.complete({ ...resumedFence, proposal: english })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    for (const outputLanguage of ["fr", "zh-hant", null]) {
      await rawReject(
        `UPDATE presentation_question_suggestions_jobs SET status='ready',source_snapshot=NULL,
           lease_token=NULL,lease_until=NULL,proposal=$2,updated_at=$3,
           proposal_hash=encode(sha256(convert_to(openround_question_suggestions_proposal_json($2::jsonb),'UTF8')),'hex') WHERE id=$1`,
        [job.id, JSON.stringify({ ...proposal, outputLanguage }), deferredUntil],
        f.actor.workspaceId,
      );
    }
    expect(await f.jobs.complete({ ...resumedFence, proposal })).toBe(true);
    const proposalHash = presentationQuestionSuggestionsProposalHash(proposal);
    expect(
      (
        await administrator.pool.query(
          `SELECT request_hash,proposal_hash,available_at=expires_at AS legacy_queue_fenced,
                  localized_available_at,openround_question_suggestions_proposal_json(proposal) AS canonical
             FROM presentation_question_suggestions_jobs WHERE id=$1`,
          [job.id],
        )
      ).rows,
    ).toEqual([
      {
        request_hash: presentationQuestionSuggestionsRequestHash(request),
        proposal_hash: proposalHash,
        legacy_queue_fenced: true,
        localized_available_at: deferredUntil,
        canonical: JSON.stringify(proposal),
      },
    ]);
    await expect(
      f.jobs.get({ ...f.context, jobId: job.id, now: deferredUntil }),
    ).resolves.toMatchObject({
      status: "ready",
      outputLanguage: "zh-Hant",
      proposal,
      proposalHash,
    });
    const application = questionInsertion(f, { jobId: job.id, claim: resumed, proposal });
    const accepted = await f.presentations.updatePresentationDraft(application);
    expect(accepted?.draft.blocks[1]).toMatchObject({
      kind: "question",
      question: { prompt: proposal.suggestions[0]!.prompt },
      citations: proposal.suggestions[0]!.citations,
    });
    const expiration = new Date(job.expiresAt);
    await expect(f.jobs.purgeExpired(expiration)).resolves.toContain(job.id);
    await expect(
      f.jobs.get({ ...f.context, jobId: job.id, now: expiration }),
    ).resolves.toMatchObject({
      status: "expired",
      outputLanguage: "zh-Hant",
      proposal: null,
      proposalHash: null,
    });
    await expect(f.presentations.updatePresentationDraft(application)).resolves.toEqual(accepted);
    await repository.deleteAccount(f.actor.userId);
  });
  it("enforces the same two-active cap in all three raw SQL admission guards", async () => {
    const f = await questionSuggestionsFixture(repository);
    const outline = await f.outlineJobs.create(f.outlineCreate());
    await f.textJobs.create(f.textCreate());
    const input = f.create(),
      values = [
        input.request.requestId,
        f.actor.workspaceId,
        f.presentation.id,
        f.actor.userId,
        presentationQuestionSuggestionsRequestHash(input.request),
        input.request.sourceDigest,
        f.blockId,
        JSON.stringify(f.source),
        f.now,
        new Date(f.now.getTime() + 86_400_000),
      ];
    await rawReject(
      `INSERT INTO presentation_question_suggestions_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,block_id,source_revision,output_language,source_snapshot,status,attempts,available_at,created_at,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,1,'en',$8,'pending',0,$9,$9,$9,$10)`,
      values,
      f.actor.workspaceId,
    );
    const claim = (await f.outlineJobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!;
    expect(claim.id).toBe(outline.job.id);
    await f.outlineJobs.complete({
      ...assistanceFence(claim, f.now),
      proposal: assistanceProposal(claim),
    });
    await f.jobs.create(input);
    const statements = [
      `INSERT INTO presentation_assistance_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,source_name,slide_count,outline,status,attempts,available_at,created_at,updated_at,expires_at) SELECT $1,workspace_id,presentation_id,created_by,request_hash,source_digest,source_name,slide_count,'A sufficiently long copied source outline for raw admission capacity checks.','pending',0,available_at,created_at,updated_at,expires_at FROM presentation_assistance_jobs WHERE workspace_id=$2 LIMIT 1`,
      `INSERT INTO presentation_text_assistance_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,block_id,node_id,operation,role,source_revision,original_text,status,attempts,available_at,created_at,updated_at,expires_at) SELECT $1,workspace_id,presentation_id,created_by,request_hash,source_digest,block_id,node_id,operation,role,source_revision,original_text,'pending',0,available_at,created_at,updated_at,expires_at FROM presentation_text_assistance_jobs WHERE workspace_id=$2 LIMIT 1`,
    ];
    for (const statement of statements) {
      await rawReject(statement, [randomUUID(), f.actor.workspaceId], f.actor.workspaceId);
      // Caller-controlled future timestamps cannot make the two real active jobs disappear.
      const future = statement.replaceAll(
        "0,available_at,created_at,updated_at,expires_at",
        "0,statement_timestamp()+interval '48 hours',statement_timestamp()+interval '48 hours',statement_timestamp()+interval '48 hours',statement_timestamp()+interval '72 hours'",
      );
      await rawReject(future, [randomUUID(), f.actor.workspaceId], f.actor.workspaceId);
    }
    const futureRequest = { ...input.request, requestId: randomUUID() };
    const futureValues = [...values];
    futureValues[0] = futureRequest.requestId;
    futureValues[4] = presentationQuestionSuggestionsRequestHash(futureRequest);
    futureValues[8] = new Date(f.now.getTime() + 48 * 60 * 60_000);
    futureValues[9] = new Date(f.now.getTime() + 72 * 60 * 60_000);
    await rawReject(
      `INSERT INTO presentation_question_suggestions_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,block_id,source_revision,output_language,source_snapshot,status,attempts,available_at,created_at,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,1,'en',$8,'pending',0,$9,$9,$9,$10)`,
      futureValues,
      f.actor.workspaceId,
    );
    expect(await repository.countAuthoringJobsSince(f.actor.workspaceId, f.since)).toBe(3);
    await repository.deleteAccount(f.actor.userId);
  });
  it("binds raw admission to the exact saved source and rejects mutable identity and invented ready citations", async () => {
    const f = await questionSuggestionsFixture(repository),
      input = f.create();
    await f.jobs.create(input);
    const stored = (
      await administrator.pool.query(
        "SELECT source_snapshot,openround_question_suggestions_source_json(source_snapshot) canonical FROM presentation_question_suggestions_jobs WHERE id=$1",
        [input.request.requestId],
      )
    ).rows[0]!;
    expect(stored.canonical).toBe(presentationQuestionSuggestionsSourceFingerprint(f.source));
    await rawReject(
      "UPDATE presentation_question_suggestions_jobs SET source_digest=$2 WHERE id=$1",
      [input.request.requestId, "f".repeat(64)],
      f.actor.workspaceId,
    );
    const changed = structuredClone(f.source);
    changed.title.text = "Caller substituted title";
    const second = f.create();
    second.source = changed;
    await expect(f.jobs.create(second)).rejects.toMatchObject({ code: "CONFLICT" });
    const spoofRequest = {
      ...input.request,
      requestId: randomUUID(),
      sourceDigest: presentationQuestionSuggestionsSourceDigest(changed),
    };
    const spoofValues = [
      spoofRequest.requestId,
      f.actor.workspaceId,
      f.presentation.id,
      f.actor.userId,
      presentationQuestionSuggestionsRequestHash(spoofRequest),
      spoofRequest.sourceDigest,
      f.blockId,
      JSON.stringify(changed),
      f.now,
      new Date(f.now.getTime() + 86_400_000),
    ];
    // The snapshot, digest and request hash agree with one another; only the saved source differs.
    await rawReject(
      `INSERT INTO presentation_question_suggestions_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,block_id,source_revision,output_language,source_snapshot,status,attempts,available_at,created_at,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,1,'en',$8,'pending',0,$9,$9,$9,$10)`,
      spoofValues,
      f.actor.workspaceId,
    );
    const invalidRequestValues = [...spoofValues];
    invalidRequestValues[0] = randomUUID();
    invalidRequestValues[4] = "f".repeat(64);
    invalidRequestValues[5] = input.request.sourceDigest;
    invalidRequestValues[7] = JSON.stringify(f.source);
    await rawReject(
      `INSERT INTO presentation_question_suggestions_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,block_id,source_revision,output_language,source_snapshot,status,attempts,available_at,created_at,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,1,'en',$8,'pending',0,$9,$9,$9,$10)`,
      invalidRequestValues,
      f.actor.workspaceId,
    );
    const claim = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!,
      proposal = questionProposal(claim),
      invalid = structuredClone(proposal);
    invalid.suggestions[0]!.citations[0]!.excerpt = "Invented source quotation";
    await rawReject(
      "UPDATE presentation_question_suggestions_jobs SET status='ready',source_snapshot=NULL,lease_token=NULL,lease_until=NULL,proposal=$2,proposal_hash=encode(sha256(convert_to(openround_question_suggestions_proposal_json($2::jsonb),'UTF8')),'hex') WHERE id=$1",
      [claim.id, JSON.stringify(invalid)],
      f.actor.workspaceId,
    );
    expect(
      (
        await administrator.pool.query(
          "SELECT openround_question_suggestions_proposal_json($1::jsonb) canonical",
          [JSON.stringify(proposal)],
        )
      ).rows[0]?.canonical,
    ).toBe(JSON.stringify(proposal));
    for (const prefix of ["\t", "\u00a0"]) {
      const untrimmed = { ...proposal, provider: prefix + proposal.provider };
      await rawReject(
        "UPDATE presentation_question_suggestions_jobs SET status='ready',source_snapshot=NULL,lease_token=NULL,lease_until=NULL,proposal=$2,proposal_hash=encode(sha256(convert_to(openround_question_suggestions_proposal_json($2::jsonb),'UTF8')),'hex') WHERE id=$1",
        [claim.id, JSON.stringify(untrimmed)],
        f.actor.workspaceId,
      );
    }
    expect(await f.jobs.complete({ ...questionFence(claim, f.now), proposal })).toBe(true);
    await rawReject(
      "UPDATE presentation_question_suggestions_jobs SET proposal=proposal||'{\"extraPrivatePayload\":true}'::jsonb WHERE id=$1",
      [claim.id],
      f.actor.workspaceId,
    );
    const restricted = await repository.pool.connect();
    try {
      expect(
        (
          await restricted.query(
            "SELECT id FROM presentation_question_suggestions_jobs WHERE id=$1",
            [claim.id],
          )
        ).rows,
      ).toEqual([]);
      await restricted.query("BEGIN");
      await restricted.query("SELECT set_config('app.workspace_id',$1,true)", [randomUUID()]);
      expect(
        (
          await restricted.query(
            "SELECT id FROM presentation_question_suggestions_jobs WHERE id=$1",
            [claim.id],
          )
        ).rows,
      ).toEqual([]);
    } finally {
      await restricted.query("ROLLBACK");
      restricted.release();
    }
    await repository.deleteAccount(f.actor.userId);
  });
});
