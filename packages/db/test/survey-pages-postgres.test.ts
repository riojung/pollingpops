import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SurveyContentSchema } from "@openround/contracts/surveys";
import {
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  createSurveyRepository,
} from "../src/index.js";
import { preparePostgresTestRuntime } from "./support/postgres-test-runtime.js";
import {
  expectSurveyPagesAudience,
  expectSurveyPagesWriterBoundary,
  seedPagedSurvey,
} from "./support/survey-pages-conformance.js";
import {
  expectSurveyConformance,
  expectSurveyCreationUpgradeConformance,
  surveyFixture,
} from "./support/survey-conformance.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import { expectReviewedBriefSurveyCreation } from "./support/reviewed-brief-survey-conformance.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL,
  runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))("Survey page readers with restricted PostgreSQL", () => {
  const database = `survey_pages_${randomUUID().replaceAll("-", "")}`;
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
    expect(
      (await administrator.pool.query("SELECT name FROM _openround_migrations WHERE version=117"))
        .rows,
    ).toEqual([{ name: "survey_pages_readers" }]);
    repository = new PostgresRepository(runtime.toString());
    await repository.initialize();
    expect(
      assertRestrictedRuntimeDatabasePrincipal(await repository.inspectRuntimeDatabasePrincipal()),
    ).toMatchObject({
      superuser: false,
      bypassRls: false,
      createRole: false,
      createDatabase: false,
    });
  }, 60_000);
  afterAll(async () => {
    await repository?.close();
    await administrator?.close();
    if (created) {
      const cluster = new PostgresRepository(adminUrl!);
      try {
        for (let index = 0; index < 100; index++) {
          if (
            Number(
              (
                await cluster.pool.query(
                  "SELECT count(*) AS count FROM pg_stat_activity WHERE datname=$1",
                  [database],
                )
              ).rows[0].count,
            ) === 0
          )
            break;
          await delay(10);
        }
        await cluster.pool.query(`DROP DATABASE "${database}"`);
      } finally {
        await cluster.close();
      }
    }
  });
  it("creates a reviewed brief once with workspace-scoped receipts under forced RLS", async () => {
    await expectReviewedBriefSurveyCreation(repository, await assistanceIdentity(repository));
  });
  it("fences reviewed Survey writes and replays against current policy and suspensions", async () => {
    const actor = await assistanceIdentity(repository);
    const platform = createPlatformRepository(repository);
    const surveys = createSurveyRepository(repository);
    const organization = (await platform.getOrganizationForWorkspace(actor.workspaceId))!;
    const input = {
      id: randomUUID(),
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      creationRequestId: randomUUID(),
      requestId: randomUUID(),
      reviewedIntentDigest: "a".repeat(64),
      featurePolicyRevision: (await platform.getFeaturePolicy())?.revision ?? 0,
      language: "en-CA" as const,
      draft: SurveyContentSchema.parse({ ...surveyFixture(), schemaVersion: 2 }),
    };
    const createAnother = (featurePolicyRevision = input.featurePolicyRevision) =>
      surveys.createReviewedBrief({
        ...input,
        featurePolicyRevision,
        id: randomUUID(),
        creationRequestId: randomUUID(),
      });
    await expect(surveys.createReviewedBrief(input)).resolves.toMatchObject({ status: "created" });

    const suspender = await administrator.pool.connect();
    try {
      await suspender.query("BEGIN");
      await suspender.query("UPDATE workspaces SET platform_status = 'suspended' WHERE id = $1", [
        actor.workspaceId,
      ]);
      const waitingReplay = surveys.createReviewedBrief(input).catch((error: unknown) => error);
      await expect
        .poll(async () => {
          const { rows } = await suspender.query<{ blocked: boolean }>(
            `SELECT EXISTS(SELECT 1 FROM pg_locks
               WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS blocked`,
          );
          return rows[0]?.blocked;
        })
        .toBe(true);
      await suspender.query("COMMIT");
      expect(await waitingReplay).toMatchObject({ code: "NOT_FOUND" });
    } finally {
      await suspender.query("ROLLBACK");
      suspender.release();
    }
    await expect(createAnother()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await platform.updateWorkspaceStatus(actor.workspaceId, "active");

    await platform.updateOrganizationStatus(organization.id, "suspended");
    await expect(surveys.createReviewedBrief(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createAnother()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await platform.updateOrganizationStatus(organization.id, "active");

    const current = await platform.saveFeaturePolicy({
      expectedRevision: input.featurePolicyRevision,
      features: { builderV2: { enabled: false, plans: [] } },
    });
    await expect(surveys.createReviewedBrief(input)).rejects.toMatchObject({
      code: "SURVEY_BRIEF_POLICY_CHANGED",
    });
    await expect(createAnother()).rejects.toMatchObject({ code: "SURVEY_BRIEF_POLICY_CHANGED" });
    await expect(
      surveys.createReviewedBrief({ ...input, featurePolicyRevision: current.revision }, false),
    ).resolves.toMatchObject({ status: "replayed" });
    expect(await surveys.list(actor.workspaceId)).toHaveLength(1);
    expect(
      (await repository.listAuditEvents(actor.workspaceId, null, 20)).filter(
        ({ action }) => action === "survey.created",
      ),
    ).toHaveLength(1);
  });
  it("preserves v3 snapshots and exact author receipts while disabling fresh page writers", () =>
    expectSurveyPagesWriterBoundary(repository));
  it("negotiates audience readers, preserves aggregate privacy and cascades room deletion", () =>
    expectSurveyPagesAudience(repository));
  it("keeps both historical paths and the exact v1-to-v2 creation receipt compatibility", async () => {
    const actor = await assistanceIdentity(repository);
    await expectSurveyCreationUpgradeConformance(repository, actor.workspaceId);
    await expectSurveyConformance(repository, actor.workspaceId, 1);
    await expectSurveyConformance(repository, actor.workspaceId, 2);
  });
  it("retains forced RLS, immutable pages, future-version rejection and untouched stored receipts", async () => {
    const f = await seedPagedSurvey(repository);
    const before = await administrator.pool.query(
      "SELECT request_hash,receipt FROM survey_mutation_receipts WHERE workspace_id=$1 ORDER BY idempotency_key",
      [f.actor.workspaceId],
    );
    await f.surveys.get(f.actor.workspaceId, f.id);
    await f.surveys.getRoom(f.room.id);
    await f.surveys.list(f.actor.workspaceId);
    const after = await administrator.pool.query(
      "SELECT request_hash,receipt FROM survey_mutation_receipts WHERE workspace_id=$1 ORDER BY idempotency_key",
      [f.actor.workspaceId],
    );
    expect(after.rows).toEqual(before.rows);
    await expect(
      administrator.pool.query(
        "UPDATE survey_versions SET data=jsonb_set(data,'{content,pages,0,title}','\"changed\"') WHERE id=$1",
        [f.published.versionId],
      ),
    ).rejects.toMatchObject({ code: "P0001" });
    await expect(
      administrator.pool.query(
        "UPDATE survey_feedback_rooms SET data=jsonb_set(data,'{content,pages,0,title}','\"changed\"') WHERE id=$1",
        [f.room.id],
      ),
    ).rejects.toMatchObject({ code: "P0001" });
    await expect(
      administrator.pool.query(
        "UPDATE surveys SET data=jsonb_set(data,'{schemaVersion}','5') WHERE id=$1",
        [f.id],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    expect(
      (await repository.pool.query("SELECT id FROM surveys WHERE id=$1", [f.id])).rows,
    ).toEqual([]);
    expect(
      (
        await administrator.pool.query(
          "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1::text[])",
          [["surveys", "survey_versions", "survey_feedback_rooms", "survey_guests"]],
        )
      ).rows,
    ).toEqual(
      Array.from({ length: 4 }, () => ({ relrowsecurity: true, relforcerowsecurity: true })),
    );
    await repository.deleteAccount(f.actor.userId);
    for (const table of [
      "surveys",
      "survey_versions",
      "survey_feedback_rooms",
      "survey_guests",
      "survey_mutation_receipts",
    ])
      expect(
        (
          await administrator.pool.query(
            `SELECT workspace_id FROM ${table} WHERE workspace_id=$1`,
            [f.actor.workspaceId],
          )
        ).rows,
      ).toEqual([]);
  });
});
