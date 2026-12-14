import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  presentationAssistanceProposalHash,
  presentationAssistanceRequestHash,
  presentationAssistanceSourceDigest,
} from "@openround/contracts";
import {
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPresentationAssistanceRepository,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import {
  expectPresentationAssistanceConformance,
  expectPresentationAssistanceCreatorRevocation,
  expectPresentationAssistanceLocales,
  expectPresentationAssistanceQuota,
  expectPresentationAssistanceErasure,
  presentationAssistanceFixture,
  assistanceProposal,
  assistanceFence,
  assistanceIdentity,
} from "./support/presentation-assistance-conformance.js";
import { lockPresentationAssistanceActors } from "../src/presentation-assistance-identity.js";
import { summaryMember } from "./support/session-summary-conformance.js";
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL,
  runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))("Presentation outline assistance PostgreSQL", () => {
  const database = `presentation_assistance_${randomUUID().replaceAll("-", "")}`;
  let created = false,
    repository: PostgresRepository,
    administrator: PostgresRepository,
    runtimeDatabaseUrl: string;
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
    runtimeDatabaseUrl = runtime.toString();
    administrator = new PostgresRepository(admin.toString());
    await administrator.migrate();
    await administrator.migrate();
    expect(
      (await administrator.pool.query("SELECT name FROM _openround_migrations WHERE version=100"))
        .rows,
    ).toEqual([{ name: "presentation_assistance" }]);
    repository = new PostgresRepository(runtimeDatabaseUrl);
    await repository.initialize();
    expect(
      assertRestrictedRuntimeDatabasePrincipal(await repository.inspectRuntimeDatabasePrincipal()),
    ).toMatchObject({
      superuser: false,
      bypassRls: false,
      createRole: false,
      createDatabase: false,
    });
    expect(
      (
        await administrator.pool.query(
          "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1::text[]) ORDER BY relname",
          [["authoring_admission_receipts", "presentation_assistance_jobs"]],
        )
      ).rows,
    ).toEqual(
      ["authoring_admission_receipts", "presentation_assistance_jobs"].map((relname) => ({
        relname,
        relrowsecurity: true,
        relforcerowsecurity: true,
      })),
    );
  }, 60_000);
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
  it("persists complete normalized proposals, protects legacy DTOs and erases private data at expiry", async () => {
    const f = await expectPresentationAssistanceConformance(repository);
    const rows = (
      await administrator.pool.query(
        "SELECT status,outline,proposal,proposal_hash,source_name,created_by FROM presentation_assistance_jobs WHERE workspace_id=$1 ORDER BY created_at,id",
        [f.actor.workspaceId],
      )
    ).rows;
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row).toEqual({
        status: "expired",
        outline: null,
        proposal: null,
        proposal_hash: null,
        source_name: "Erased outline",
        created_by: null,
      });
    expect(
      (
        await administrator.pool.query(
          "SELECT count(*)::integer AS used FROM authoring_admission_receipts WHERE workspace_id=$1",
          [f.actor.workspaceId],
        )
      ).rows[0].used,
    ).toBe(3);
  });
  it("binds optional output languages to claims, history, cancellation and fingerprints", async () => {
    await expectPresentationAssistanceLocales(repository);
  });
  it("fences explicitly localized rows from older claim queries across defer and retry", async () => {
    const f = await presentationAssistanceFixture(repository);
    const request = { ...f.request(), outputLanguage: "fr" as const };
    const { job } = await f.jobs.create({ ...f.create(), request });
    const { job: english } = await f.jobs.create({
      ...f.create(),
      request: { ...f.request(), outputLanguage: "en" },
    });
    const beforeExpiry = new Date(Date.parse(job.expiresAt) - 1);
    const legacyCandidates = () =>
      administrator.pool.query(
        `SELECT id FROM presentation_assistance_jobs
        WHERE status IN('pending','processing') AND available_at<=$1
          AND (lease_until IS NULL OR lease_until<=$1) AND expires_at>$1 AND workspace_id=$2`,
        [beforeExpiry, f.actor.workspaceId],
      );
    expect((await legacyCandidates()).rows).toEqual([]);
    expect(await f.jobs.cancel({ ...f.context, jobId: english.id })).toMatchObject({
      status: "failed",
      outputLanguage: "en",
    });
    for (const sql of [
      "UPDATE presentation_assistance_jobs SET available_at=localized_available_at WHERE id=$1",
      "UPDATE presentation_assistance_jobs SET output_language='ja' WHERE id=$1",
      "UPDATE presentation_assistance_jobs SET request_contract_version=1 WHERE id=$1",
    ]) {
      await expect(administrator.pool.query(sql, [job.id])).rejects.toMatchObject({
        code: "23514",
      });
    }
    const claim = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 10_000)))!;
    expect(claim).toMatchObject({ id: job.id, outputLanguage: "fr", attempt: 1 });
    const deferredUntil = new Date(f.now.getTime() + 1000);
    expect(
      await f.jobs.defer({
        ...assistanceFence(claim, f.now),
        availableAt: deferredUntil,
        previousErrorCode: null,
      }),
    ).toBe(true);
    expect(await f.jobs.claim(f.now, deferredUntil)).toBeNull();
    expect((await legacyCandidates()).rows).toEqual([]);
    const retryAt = new Date(deferredUntil.getTime() + 1000);
    const next = (await f.jobs.claim(deferredUntil, retryAt))!;
    expect(next).toMatchObject({ id: job.id, outputLanguage: "fr", attempt: 1 });
    expect(
      await f.jobs.fail({
        ...assistanceFence(next, deferredUntil),
        terminal: false,
        errorCode: "PROVIDER_UNAVAILABLE",
        availableAt: retryAt,
      }),
    ).toBe(true);
    expect(await f.jobs.claim(deferredUntil, retryAt)).toBeNull();
    expect((await legacyCandidates()).rows).toEqual([]);
    const last = (await f.jobs.claim(retryAt, new Date(retryAt.getTime() + 1000)))!;
    expect(last).toMatchObject({ id: job.id, outputLanguage: "fr", attempt: 2 });
    const baseProposal = assistanceProposal(last);
    const proposal = {
      ...baseProposal,
      slides: baseProposal.slides.map((slide) => ({
        ...slide,
        title: "Une « diapositive » 🗒️",
        body: 'Un résumé.\nSuivi avec "exemples".',
      })),
      outputLanguage: "fr" as const,
      modelVersion: "qualified-2026-12",
    };
    const { modelVersion, ...proposalContent } = proposal;
    const wrongLanguage = { ...proposalContent, outputLanguage: "ja" as const };
    const proposalHash = presentationAssistanceProposalHash(proposal);
    for (const [storedProposal, hash] of [
      [wrongLanguage, presentationAssistanceProposalHash(wrongLanguage)],
      [proposalContent, "c".repeat(64)],
    ]) {
      await expect(
        administrator.pool.query(
          `UPDATE presentation_assistance_jobs
            SET status='ready',outline=NULL,lease_token=NULL,lease_until=NULL,proposal=$2,proposal_hash=$3
            WHERE id=$1`,
          [job.id, JSON.stringify(storedProposal), hash],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    }
    expect(await f.jobs.complete({ ...assistanceFence(last, retryAt), proposal })).toBe(true);
    expect(
      (
        await administrator.pool.query(
          `SELECT request_hash,proposal_hash,output_language,request_contract_version,
              localized_available_at,available_at=expires_at AS legacy_queue_fenced,
              outline,proposal_model_version
         FROM presentation_assistance_jobs WHERE id=$1`,
          [job.id],
        )
      ).rows,
    ).toEqual([
      {
        request_hash: presentationAssistanceRequestHash(request),
        proposal_hash: proposalHash,
        output_language: "fr",
        request_contract_version: 2,
        localized_available_at: retryAt,
        legacy_queue_fenced: true,
        outline: null,
        proposal_model_version: modelVersion,
      },
    ]);
    expect(await f.jobs.purgeExpired(new Date(job.expiresAt))).toContain(job.id);
    expect(
      (await f.jobs.create({ ...f.create(), request, now: new Date(job.expiresAt) })).job,
    ).toMatchObject({
      status: "expired",
      outputLanguage: "fr",
      proposal: null,
      proposalHash: null,
      sourceName: "Erased outline",
    });
  });
  it("rejects mismatched localized request fingerprints before recording admission", async () => {
    const f = await presentationAssistanceFixture(repository);
    const { request } = f.create();
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
      await expect(
        client.query(
          `INSERT INTO presentation_assistance_jobs
           (id,workspace_id,presentation_id,created_by,request_hash,source_digest,source_name,slide_count,outline,
            status,attempts,available_at,localized_available_at,created_at,updated_at,expires_at,request_contract_version,output_language)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',0,$11,$10,$10,$10,$11,2,'fr')`,
          [
            request.requestId,
            f.actor.workspaceId,
            f.presentation.id,
            f.actor.userId,
            presentationAssistanceRequestHash({ ...request, outputLanguage: "en" }),
            presentationAssistanceSourceDigest(request.outline),
            request.sourceName,
            request.slideCount,
            request.outline,
            f.now,
            new Date(f.now.getTime() + 60_000),
          ],
        ),
      ).rejects.toMatchObject({
        code: "23514",
        message: "Assistance localized request fingerprint invalid",
      });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect(await f.jobs.usage({ ...f.context, since: f.since })).toEqual({ used: 0, active: 0 });
  });
  it("reads and replays a historical outline job with its original response shape", async () => {
    const f = await presentationAssistanceFixture(repository);
    const input = f.create();
    const { request } = input;
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [input.workspaceId]);
      const inserted = await client.query(
        `INSERT INTO presentation_assistance_jobs(id,workspace_id,presentation_id,created_by,request_hash,source_digest,source_name,slide_count,outline,status,attempts,available_at,created_at,updated_at,expires_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',0,$10,$10,$10,$11)
         RETURNING request_contract_version`,
        [
          request.requestId,
          input.workspaceId,
          input.presentationId,
          input.actorId,
          presentationAssistanceRequestHash(request),
          presentationAssistanceSourceDigest(request.outline),
          request.sourceName,
          request.slideCount,
          request.outline,
          f.now,
          new Date(f.now.getTime() + 60_000),
        ],
      );
      expect(inserted.rows).toEqual([{ request_contract_version: null }]);
      await client.query("SAVEPOINT immutable_version");
      await expect(
        client.query(
          "UPDATE presentation_assistance_jobs SET request_contract_version=1 WHERE id=$1",
          [request.requestId],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT immutable_version");
      await client.query("COMMIT");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    const job = await f.jobs.get({ ...f.context, jobId: request.requestId });
    expect(job).toMatchObject({ status: "pending", requestId: request.requestId });
    expect(job).not.toHaveProperty("requestContract");
    expect(await f.jobs.create(input)).toEqual({ status: "duplicate", job });
    await repository.deleteAccount(f.actor.userId);
  });
  it("serializes the final allowance across both admission paths and distinguishes cross-stream UUIDs", async () => {
    await expectPresentationAssistanceQuota(repository);
  });
  it("retains compact admissions after actor erasure, deck deletion and expired private-source cleanup", async () => {
    const f = await expectPresentationAssistanceErasure(repository);
    expect(
      (
        await administrator.pool.query(
          "SELECT count(*)::integer AS count FROM presentation_assistance_jobs WHERE workspace_id=$1",
          [f.actor.workspaceId],
        )
      ).rows[0].count,
    ).toBe(0);
    expect(
      (
        await administrator.pool.query(
          "SELECT count(*)::integer AS count FROM authoring_admission_receipts WHERE workspace_id=$1",
          [f.actor.workspaceId],
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it("reopens ready proposals with JSONB key order and clears raw sources on success or terminal failure", async () => {
    const f = await presentationAssistanceFixture(repository),
      created = await f.jobs.create(f.create()),
      claim = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!;
    expect(claim.id).toBe(created.job.id);
    const proposal = { ...assistanceProposal(claim), modelVersion: 'qualified-"2026-12"' };
    expect(await f.jobs.complete({ ...assistanceFence(claim, f.now), proposal })).toBe(true);
    const reopened = new PostgresRepository(runtimeDatabaseUrl);
    try {
      expect(
        (
          await createPresentationAssistanceRepository(reopened).get({
            ...f.context,
            jobId: created.job.id,
          })
        )?.proposal,
      ).toEqual(proposal);
    } finally {
      await reopened.close();
    }
    expect(
      (
        await administrator.pool.query(
          "SELECT outline FROM presentation_assistance_jobs WHERE id=$1",
          [created.job.id],
        )
      ).rows[0].outline,
    ).toBeNull();
    const failure = await f.jobs.create(f.create()),
      next = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!;
    expect(next.id).toBe(failure.job.id);
    expect(
      await f.jobs.fail({
        ...assistanceFence(next, f.now),
        terminal: true,
        errorCode: "PROVIDER_UNAVAILABLE",
      }),
    ).toBe(true);
    expect(
      (
        await administrator.pool.query(
          "SELECT outline,proposal,status FROM presentation_assistance_jobs WHERE id=$1",
          [failure.job.id],
        )
      ).rows[0],
    ).toEqual({ outline: null, proposal: null, status: "failed" });
  });
  it("rechecks revoked creators and forces tenant RLS plus source, output and attempt invariants", async () => {
    const f = await presentationAssistanceFixture(repository),
      member = await assistanceIdentity(repository);
    await summaryMember(repository, f.actor, member, "editor");
    const input = { ...f.create(), actorId: member.userId },
      created = await f.jobs.create(input),
      claim = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!;
    expect(claim.id).toBe(created.job.id);
    expect(
      (
        await repository.pool.query(
          "SELECT count(*)::integer AS count FROM presentation_assistance_jobs",
        )
      ).rows[0].count,
    ).toBe(0);
    expect(
      (
        await repository.pool.query(
          "SELECT count(*)::integer AS count FROM authoring_admission_receipts",
        )
      ).rows[0].count,
    ).toBe(0);
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [randomUUID()]);
      expect(
        (
          await client.query(
            "SELECT count(*)::integer AS count FROM presentation_assistance_jobs WHERE id=$1",
            [created.job.id],
          )
        ).rows[0].count,
      ).toBe(0);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    for (const sql of [
      "UPDATE presentation_assistance_jobs SET request_hash=repeat('b',64) WHERE id=$1",
      "UPDATE presentation_assistance_jobs SET outline=repeat('changed',20) WHERE id=$1",
      "UPDATE presentation_assistance_jobs SET attempts=0 WHERE id=$1",
      "UPDATE presentation_assistance_jobs SET status='ready',outline=NULL,lease_token=NULL,lease_until=NULL,proposal='{}',proposal_hash=repeat('c',64) WHERE id=$1",
    ])
      await expect(administrator.pool.query(sql, [created.job.id])).rejects.toMatchObject({
        code: "23514",
      });
    await repository.updateWorkspaceMemberRole(f.actor.workspaceId, member.userId, "viewer");
    expect(
      await f.jobs.complete({
        ...assistanceFence(claim, f.now),
        proposal: assistanceProposal(claim),
      }),
    ).toBe(false);
    await expect(f.jobs.create({ ...input, request: f.request() })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(
      (
        await administrator.pool.query(
          "SELECT created_by,outline,proposal,source_name,status FROM presentation_assistance_jobs WHERE id=$1",
          [created.job.id],
        )
      ).rows[0],
    ).toEqual({
      created_by: null,
      outline: null,
      proposal: null,
      source_name: "Erased outline",
      status: "failed",
    });
  });
  it.each([undefined, "de"] as const)(
    "keeps identity reads scoped while atomically applying a reviewed draft in locale %s",
    async (outputLanguage) => {
      const f = await presentationAssistanceFixture(repository),
        created = await f.jobs.create({
          ...f.create(),
          request: { ...f.request(), outputLanguage },
        }),
        claim = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!;
      expect(
        await f.jobs.complete({
          ...assistanceFence(claim, f.now),
          proposal: { ...assistanceProposal(claim), outputLanguage },
        }),
      ).toBe(true);
      const ready = (await f.jobs.get({ ...f.context, jobId: created.job.id }))!;
      const draft = { ...f.presentation.draft, title: "Reviewed outline insertion" },
        input = {
          workspaceId: f.actor.workspaceId,
          presentationId: f.presentation.id,
          draft,
          expectedRevision: 0,
          mutationId: randomUUID(),
          editorId: f.actor.userId,
          draftHash: createHash("sha256").update(JSON.stringify(draft)).digest("hex"),
          assistanceJobId: ready.id,
          assistanceProposalHash: ready.proposalHash!,
        };
      const inserted = await f.presentations.updatePresentationDraft(input);
      expect(inserted?.draftRevision).toBe(1);
      expect(inserted?.draft.title).toBe(draft.title);
      await f.jobs.purgeExpired(new Date(ready.expiresAt));
      expect(await f.presentations.updatePresentationDraft(input)).toEqual(inserted);
      await expect(
        f.presentations.updatePresentationDraft({
          ...input,
          expectedRevision: 1,
          mutationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        (await f.presentations.getPresentation(f.actor.workspaceId, f.presentation.id))
          ?.draftRevision,
      ).toBe(1);
      const client = await repository.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
        expect(
          (await client.query("SELECT count(*)::integer AS count FROM users")).rows[0].count,
        ).toBe(0);
        expect((await lockPresentationAssistanceActors(client, [f.actor.userId])).rows).toEqual([
          { id: f.actor.userId },
        ]);
        expect(
          (await client.query("SELECT count(*)::integer AS count FROM users")).rows[0].count,
        ).toBe(0);
        await expect(
          lockPresentationAssistanceActors(client, ["invalid-uuid"]),
        ).rejects.toMatchObject({ code: "22P02" });
        expect(
          (await client.query("SELECT count(*)::integer AS count FROM users")).rows[0].count,
        ).toBe(0);
        expect(
          (
            await client.query("SELECT presentation_assistance_author_active($1,$2) AS active", [
              f.actor.workspaceId,
              f.actor.userId,
            ])
          ).rows[0].active,
        ).toBe(true);
        await client.query("SELECT set_config('app.workspace_id',$1,true)", [randomUUID()]);
        expect(
          (
            await client.query("SELECT presentation_assistance_author_active($1,$2) AS active", [
              f.actor.workspaceId,
              f.actor.userId,
            ])
          ).rows[0].active,
        ).toBe(false);
        expect(
          (await client.query("SELECT count(*)::integer AS count FROM users")).rows[0].count,
        ).toBe(0);
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    },
  );
  it("erases ready source/proposal bodies before get or list when their creator is removed or downgraded", async () => {
    const scenarios = await expectPresentationAssistanceCreatorRevocation(repository);
    expect(scenarios).toHaveLength(4);
    for (const scenario of scenarios) {
      expect(
        (
          await administrator.pool.query(
            "SELECT created_by,outline,proposal,proposal_hash,source_name,status,error_code FROM presentation_assistance_jobs WHERE id=$1",
            [scenario.jobId],
          )
        ).rows[0],
      ).toEqual({
        created_by: null,
        outline: null,
        proposal: null,
        proposal_hash: null,
        source_name: "Erased outline",
        status: "failed",
        error_code: "SOURCE_UNAVAILABLE",
      });
    }
  });
  it("locks the creator before its workspace and rechecks a concurrent role change for get and list", async () => {
    for (const read of ["get", "list"] as const) {
      const f = await presentationAssistanceFixture(repository),
        creator = await assistanceIdentity(repository);
      await summaryMember(repository, f.actor, creator, "editor");
      const created = await f.jobs.create({ ...f.create(), actorId: creator.userId }),
        claim = (await f.jobs.claim(f.now, new Date(f.now.getTime() + 60_000)))!;
      expect(claim.id).toBe(created.job.id);
      expect(
        await f.jobs.complete({
          ...assistanceFence(claim, f.now),
          proposal: assistanceProposal(claim),
        }),
      ).toBe(true);
      const blocker = await administrator.pool.connect();
      let pending: Promise<{ jobs: unknown[]; error: unknown }> | undefined;
      try {
        await blocker.query("BEGIN");
        // Account deletion acquires this identity lock before workspace/source cleanup.
        await blocker.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [creator.userId]);
        pending = (
          read === "get"
            ? f.jobs.get({ ...f.context, jobId: created.job.id }).then((job) => [job])
            : f.jobs.list(f.context)
        ).then(
          (jobs) => ({ jobs, error: null }),
          (error) => ({ jobs: [], error }),
        );
        let blocked = false;
        for (let index = 0; index < 100; index++) {
          blocked = !!(
            await administrator.pool.query(
              "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND state='active' AND wait_event_type='Lock' AND query LIKE '%users%'",
              [database],
            )
          ).rowCount;
          if (blocked) break;
          await delay(5);
        }
        expect(blocked, `${read} must lock the creator identity`).toBe(true);
        // A workspace-first reader would fail this NOWAIT while waiting for our creator lock.
        await blocker.query("SELECT id FROM workspaces WHERE id=$1 FOR UPDATE NOWAIT", [
          f.actor.workspaceId,
        ]);
        await blocker.query(
          "UPDATE workspace_members SET role='viewer' WHERE workspace_id=$1 AND user_id=$2",
          [f.actor.workspaceId, creator.userId],
        );
        await blocker.query("COMMIT");
        expect(await pending).toEqual({
          error: null,
          jobs: [
            expect.objectContaining({
              id: created.job.id,
              status: "failed",
              sourceName: "Erased outline",
              proposal: null,
              proposalHash: null,
              error: expect.objectContaining({ code: "SOURCE_UNAVAILABLE" }),
            }),
          ],
        });
        expect(
          (
            await administrator.pool.query(
              "SELECT created_by,outline,proposal,proposal_hash FROM presentation_assistance_jobs WHERE id=$1",
              [created.job.id],
            )
          ).rows[0],
        ).toEqual({ created_by: null, outline: null, proposal: null, proposal_hash: null });
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
        await pending;
      }
    }
  });
  it("uses the generic retention hook even without a model worker and preserves quota receipts", async () => {
    const f = await presentationAssistanceFixture(repository),
      created = await f.jobs.create({ ...f.create(), expiresAt: new Date(f.now.getTime() + 1000) });
    await repository.purgeExpired(new Date(f.now.getTime() + 1000));
    expect(
      (
        await administrator.pool.query(
          "SELECT status,outline,proposal,source_name FROM presentation_assistance_jobs WHERE id=$1",
          [created.job.id],
        )
      ).rows[0],
    ).toEqual({ status: "expired", outline: null, proposal: null, source_name: "Erased outline" });
    expect(await repository.countAuthoringJobsSince(f.actor.workspaceId, f.since)).toBe(1);
  });
});
