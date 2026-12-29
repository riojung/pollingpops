import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  authoringDraftContentHash,
  ideaBoardBriefProposalRevision,
  PresentationSessionSettingsSchema,
  sourceIdeaBoardBriefSourceDigest,
  sourceSurveyBriefSourceDigest,
  surveyBriefProposalRevision,
  type RoundBriefGeneration,
} from "@openround/contracts";
import {
  IdeaBoardBriefProposalError,
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createIdeaBoardRepository,
  createPlatformRepository,
  createPresentationSessionRepository,
  createRoundBriefJobRepository,
  readPostgresIdeaBoardBriefForCreation,
  readPostgresSurveyBriefForCreation,
  roundBriefCatalogRoundDigest,
  type IdeaBoardSourcePolicy,
  type PresentationSessionCreateInput,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { lockPostgresPlatformScope } from "../src/platform-postgres.js";
import {
  expectPresentationCreationRecovery,
  expectPresentationCreationAuthority,
  expectPresentationCreationDeletion,
  expectReviewedBriefPresentationCreation,
  expectExtendedPresentationBriefCreation,
  expectSourcePresentationBriefChartApproval,
  expectSourcePresentationBriefCreation,
  expectSourcePresentationBriefDiagramApproval,
  expectSourcePresentationBriefInsertion,
  expectSourcePresentationBriefInteractionApproval,
  expectSourcePresentationBriefTemplateChartStructure,
  expectSourcePresentationBriefTemplateDiagramStructure,
  expectSourcePresentationBriefTemplateFills,
  expectSourcePresentationBriefTemplatePolls,
  expectSourcePresentationBriefTemplateSections,
  expectSourcePresentationBriefTemplateStructure,
  expectSourcePresentationBriefTemplateStyle,
  legacySourceProposalImportHash,
  presentationCreationFixture,
  presentationSourceJobFixture,
  sourcePresentationBriefFixture,
} from "./support/presentation-creation-conformance.js";
import {
  expectExtendedPresentationBriefTemplateReuse,
  expectSourcePresentationBriefTemplateImages,
  expectSourcePresentationBriefTemplateImagesAndFills,
  sourcePresentationBriefTemplateImagesFixture,
} from "./support/presentation-template-images-conformance.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import { presentationSharingFixture } from "./support/presentation-sharing-conformance.js";
import { summaryMember } from "./support/session-summary-conformance.js";
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL,
  runtimeUrl = process.env.TEST_DATABASE_URL;
const citedBriefPurposes = ["Survey", "Idea Board"] as const;
describe.skipIf(!(adminUrl && runtimeUrl))("Presentation creation PostgreSQL", () => {
  const database = `presentation_creation_${randomUUID().replaceAll("-", "")}`;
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
      (await administrator.pool.query("SELECT name FROM _openround_migrations WHERE version=101"))
        .rows,
    ).toEqual([{ name: "presentation_creation_receipts" }]);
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
        await dropPostgresTestDatabase(cluster.pool, database);
      } finally {
        await cluster.close();
      }
    }
  });
  it("keeps the stage finale opt-in through legacy session writes", async () => {
    const { actor, presentation, version, content, now } = await presentationSharingFixture(
      repository,
      "stage-finale",
    );
    const sessions = createPresentationSessionRepository(repository);
    const input: PresentationSessionCreateInput = {
      id: randomUUID(),
      workspaceId: actor.workspaceId,
      presentationId: presentation.id,
      presentationVersionId: version.id,
      title: content.title,
      content,
      code: "2012101",
      status: "active",
      phase: "lobby",
      currentBlockIndex: -1,
      revision: 0,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      liveExpiresAt: new Date(now.getTime() + 3_600_000),
      retentionExpiresAt: new Date(now.getTime() + 86_400_000),
    };
    const optedIn = await sessions.createSession({ ...input, showStageFinalStandings: true });
    const defaultRoom = await sessions.createSession({
      ...input,
      id: randomUUID(),
      code: "2012102",
    });
    expect(optedIn.showStageFinalStandings).toBe(true);
    expect(defaultRoom.showStageFinalStandings).toBe(false);

    const legacyId = randomUUID();
    const legacySettings = { timeMode: "timed" };
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [actor.workspaceId]);
      // An older binary can still insert a session without naming the new column.
      const inserted = await client.query(
        `INSERT INTO presentation_live_sessions
           (id, workspace_id, presentation_id, presentation_version_id, title, content_snapshot,
            join_code, settings, created_by)
         SELECT $1, workspace_id, presentation_id, presentation_version_id, title, content_snapshot,
                '2012103', settings, created_by
           FROM presentation_live_sessions WHERE id = $2
         RETURNING show_stage_final_standings`,
        [legacyId, optedIn.id],
      );
      expect(inserted.rows).toEqual([{ show_stage_final_standings: false }]);

      // Simulate the previous writer's settings serialization and revision update.
      const updated = await client.query(
        `UPDATE presentation_live_sessions SET settings = $2::jsonb, revision = revision + 1,
                                               updated_at = $3
          WHERE id = $1`,
        [optedIn.id, JSON.stringify(legacySettings), new Date(now.getTime() + 1_000)],
      );
      expect(updated.rowCount).toBe(1);
      await client.query("COMMIT");

      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [actor.workspaceId]);
      await expect(
        client.query(
          "UPDATE presentation_live_sessions SET show_stage_final_standings = false WHERE id = $1",
          [optedIn.id],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }

    for (const id of [optedIn.id, defaultRoom.id, legacyId]) {
      const session = await sessions.getSessionById(id);
      expect(session).toMatchObject({
        showStageFinalStandings: id === optedIn.id,
        revision: id === optedIn.id ? 1 : 0,
      });
      expect(session?.settings).toEqual(legacySettings);
      expect(PresentationSessionSettingsSchema.parse(session?.settings)).toEqual({
        ...legacySettings,
        trustMode: "learning",
      });
    }
  });
  it("serializes concurrent creation and recovers current edits/publication without allowance use", async () => {
    const f = await expectPresentationCreationRecovery(repository);
    const rows = (
      await administrator.pool.query(
        "SELECT request_id,presentation_id,intent_hash FROM presentation_creation_receipts WHERE workspace_id=$1",
        [f.actor.workspaceId],
      )
    ).rows;
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.request_id === f.creationRequestId)).toMatchObject({
      presentation_id: f.presentation.id,
      intent_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });
  it("atomically records a compact reviewed brief receipt with the populated draft", async () => {
    const f = await expectReviewedBriefPresentationCreation(repository);
    const result = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1",
      [f.actor.workspaceId],
    );
    expect(result.rows).toEqual([
      {
        request_id: f.creationRequestId,
        workspace_id: f.actor.workspaceId,
        presentation_id: f.presentation.id,
        intent_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
        created_at: expect.any(Date),
      },
    ]);
    expect(JSON.stringify(result.rows)).not.toContain(f.speakerNotes);
  });
  it("atomically saves a live source-backed proposal with a private, source-free receipt", async () => {
    const f = await expectSourcePresentationBriefCreation(repository);
    const result = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1",
      [f.actor.workspaceId],
    );
    const legacyIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: f.actor.userId, workspaceId: f.actor.workspaceId },
      f.intent.jobId,
      f.intent.proposalRevision,
      [1, 2],
    ];
    expect(result.rows).toEqual([
      {
        request_id: f.intent.creationRequestId,
        workspace_id: f.actor.workspaceId,
        presentation_id: f.presentation.id,
        intent_hash: createHash("sha256").update(JSON.stringify(legacyIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
    expect(JSON.stringify(result.rows)).not.toContain(f.intent.jobId);
  });
  it("creates and inserts the approved sixth slide and its poll on exact retry", async () => {
    await expectExtendedPresentationBriefCreation(repository);
  });
  it("applies a current owned style under RLS and binds the pin in the compact receipt", async () => {
    const { intent, presentationId } = await expectSourcePresentationBriefTemplateStyle(repository);
    const result = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1",
      [intent.workspaceId],
    );
    const styledIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [1, 2],
      [1],
      { templateStyle: intent.templateStyle },
    ];
    expect(result.rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(styledIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("applies a current owned template structure under RLS and pins the approved geometry in the receipt", async () => {
    const { intent, presentationId } =
      await expectSourcePresentationBriefTemplateStructure(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const structuredIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0, 1, 2],
      [2],
      { chartSlideIndex: 1 },
      { diagramSlideIndex: 0 },
      { templateStyle: intent.templateStyle },
      { templateStructure: intent.templateStructure },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(structuredIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("reuses owned template chart layouts under RLS and binds the format in the compact receipt", async () => {
    const { intent, presentationId } =
      await expectSourcePresentationBriefTemplateChartStructure(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const structuredIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0, 1, 2],
      [1],
      { chartSlideIndex: 1 },
      { diagramSlideIndex: 0 },
      { templateStructure: intent.templateStructure },
      { templateSections: intent.templateSections },
      { templatePolls: intent.templatePolls },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(structuredIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("reuses owned template sequence layouts under RLS and binds the format in the compact receipt", async () => {
    const { intent, presentationId } =
      await expectSourcePresentationBriefTemplateDiagramStructure(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1",
      [intent.workspaceId],
    );
    const structuredIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0],
      { diagramSlideIndex: 0 },
      { templateStructure: intent.templateStructure },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(structuredIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("saves author fills under RLS with only their canonical intent hash in the receipt", async () => {
    const { intent, presentationId } = await expectSourcePresentationBriefTemplateFills(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const filledIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0, 1, 2],
      { templateStructure: intent.templateStructure },
      { templateFills: intent.templateFills.toReversed() },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(filledIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("applies owned template sections under RLS and binds the pin in the compact receipt", async () => {
    const { intent, presentationId } =
      await expectSourcePresentationBriefTemplateSections(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const groupedIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0, 1, 2],
      [1, 2],
      { chartSlideIndex: 0 },
      { templateSections: intent.templateSections },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(groupedIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("applies owned template poll timers under RLS and binds the pin in the compact receipt", async () => {
    const { intent, presentationId } = await expectSourcePresentationBriefTemplatePolls(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const pollIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [1, 2],
      [1, 2],
      { templatePolls: intent.templatePolls },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(pollIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("retains approved template images under RLS and binds the sorted approval in the compact receipt", async () => {
    const { intent, presentationId } = await expectSourcePresentationBriefTemplateImages(
      repository,
      async (mediaId) => {
        await administrator.pool.query(
          "UPDATE media_assets SET scan_status='rejected' WHERE id=$1",
          [mediaId],
        );
      },
    );
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const imageIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0, 1, 2],
      [2],
      { templateImages: { ...intent.templateImages, slideIndices: [1, 2] } },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(imageIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("applies template images and fills under RLS and binds both approvals in a single receipt", async () => {
    const { intent, presentationId } =
      await expectSourcePresentationBriefTemplateImagesAndFills(repository);
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const combinedIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [1, 2],
      [2],
      { templateStructure: intent.templateStructure },
      { templateImages: intent.templateImages },
      { templateFills: intent.templateFills },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(combinedIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("applies template slots through slide six under RLS and records only the reviewed intent", async () => {
    const { intent, presentationId } = await expectExtendedPresentationBriefTemplateReuse(
      repository,
      async (mediaId) => {
        await administrator.pool.query(
          "UPDATE media_assets SET scan_status='rejected' WHERE id=$1",
          [mediaId],
        );
      },
    );
    const { rows } = await administrator.pool.query(
      "SELECT * FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [intent.workspaceId, intent.creationRequestId],
    );
    const reviewedIntent = [
      "presentation-source-brief-creation-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [0, 1, 3, 4, 5],
      [1, 5],
      { templateStructure: intent.templateStructure },
      { templateSections: intent.templateSections },
      { templatePolls: intent.templatePolls },
      { templateImages: { ...intent.templateImages, slideIndices: [0, 4] } },
      { templateFills: intent.templateFills },
    ];
    expect(rows).toEqual([
      {
        request_id: intent.creationRequestId,
        workspace_id: intent.workspaceId,
        presentation_id: presentationId,
        intent_hash: createHash("sha256").update(JSON.stringify(reviewedIntent)).digest("hex"),
        created_at: expect.any(Date),
      },
    ]);
  });
  it("waits for the selected asset lock and leaves no receipt when revocation wins", async () => {
    const { owned, intent, presentations } =
      await sourcePresentationBriefTemplateImagesFixture(repository);
    const blocker = await administrator.pool.connect();
    let applying: Promise<unknown> | undefined;
    try {
      await blocker.query("BEGIN");
      const {
        rows: [blocking],
      } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await blocker.query("UPDATE media_assets SET scan_status='rejected' WHERE id=$1", [
        owned.mediaIds[1],
      ]);
      applying = presentations.createPresentationFromBriefProposal(intent);
      void applying.catch(() => {});
      await expect
        .poll(async () => {
          const { rowCount } = await administrator.pool.query(
            `SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
             AND position('openround_assert_private_presentation_template_media' in query) > 0`,
            [blocking!.pid],
          );
          return rowCount;
        })
        .toBe(1);
      await blocker.query("COMMIT");
      await expect(applying).rejects.toMatchObject({ code: "TEMPLATE_IMAGES_UNAVAILABLE" });
      expect(await presentations.listPresentations(intent.workspaceId)).toHaveLength(1);
      expect(
        (
          await administrator.pool.query(
            "SELECT request_id FROM presentation_creation_receipts WHERE workspace_id=$1",
            [intent.workspaceId],
          )
        ).rowCount,
      ).toBe(0);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await applying?.catch(() => {});
    }
  });
  it("inserts reviewed source slides into the specified draft revision and recovers exact saves", async () => {
    const { intent } = await expectSourcePresentationBriefInsertion(repository);
    const legacyIntent = [
      "presentation-source-brief-insert-v1",
      { actorId: intent.actorId, workspaceId: intent.workspaceId },
      intent.jobId,
      intent.proposalRevision,
      [1, 2],
      intent.afterBlockId,
    ];
    const result = await administrator.pool.query(
      "SELECT draft_hash FROM presentation_draft_mutations WHERE workspace_id = $1 AND mutation_id = $2",
      [intent.workspaceId, intent.mutationId],
    );
    expect(result.rows).toEqual([
      { draft_hash: createHash("sha256").update(JSON.stringify(legacyIntent)).digest("hex") },
    ]);
  });
  it("saves only approved source polls alongside their slides", async () => {
    await expectSourcePresentationBriefInteractionApproval(repository);
  });
  it("saves a chart only after explicit approval and recovers exact saves", async () => {
    await expectSourcePresentationBriefChartApproval(repository);
  });
  it("binds sequence approval to private receipts while preserving chart-only hashes", async () => {
    const { chartOnlyCreation, chartOnlyInsertion, diagramCreation, diagramInsertion } =
      await expectSourcePresentationBriefDiagramApproval(repository);
    for (const [creation, insertion, approvals] of [
      [chartOnlyCreation, chartOnlyInsertion, [{ chartSlideIndex: 1 }]],
      [diagramCreation, diagramInsertion, [{ chartSlideIndex: 1 }, { diagramSlideIndex: 0 }]],
    ] as const) {
      const context = { actorId: creation.actorId, workspaceId: creation.workspaceId };
      const proposal = [context, creation.jobId, creation.proposalRevision, [0, 1]];
      const creationIntent = ["presentation-source-brief-creation-v1", ...proposal, ...approvals];
      const insertionIntent = [
        "presentation-source-brief-insert-v1",
        ...proposal,
        insertion.afterBlockId,
        ...approvals,
      ];
      const hash = (intent: unknown[]) =>
        createHash("sha256").update(JSON.stringify(intent)).digest("hex");
      const creationReceipt = await administrator.pool.query(
        "SELECT intent_hash FROM presentation_creation_receipts WHERE workspace_id = $1 AND request_id = $2",
        [creation.workspaceId, creation.creationRequestId],
      );
      expect(creationReceipt.rows).toEqual([{ intent_hash: hash(creationIntent) }]);
      const insertionReceipt = await administrator.pool.query(
        "SELECT draft_hash FROM presentation_draft_mutations WHERE workspace_id = $1 AND mutation_id = $2",
        [insertion.workspaceId, insertion.mutationId],
      );
      expect(insertionReceipt.rows).toEqual([{ draft_hash: hash(insertionIntent) }]);
    }
  });
  it.each([
    {
      change: "cancellation",
      update: "SET status = 'canceled', output = NULL",
      error: { code: "BRIEF_PROPOSAL_UNAVAILABLE" },
    },
    {
      change: "expiry",
      update:
        "SET expires_at = created_at + interval '1 millisecond', available_at = created_at + interval '1 millisecond'",
      error: { code: "BRIEF_PROPOSAL_UNAVAILABLE" },
    },
  ])("prevents a fresh save after $change wins the job lock", async ({ update, error }) => {
    const f = await sourcePresentationBriefFixture(repository);
    await f.complete();
    const blocker = await administrator.pool.connect();
    let applying: Promise<unknown> | undefined;
    try {
      await blocker.query("BEGIN");
      const {
        rows: [blocking],
      } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const values = [f.actor.workspaceId, f.job.id];
      await blocker.query(
        "SELECT id FROM round_brief_jobs WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
        values,
      );
      applying = f.presentations.createPresentationFromBriefProposal(f.intent);
      void applying.catch(() => {});
      let blocked = false;
      for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
        const waiting = await administrator.pool.query(
          `SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
             AND position('FOR SHARE OF job' in query) > 0`,
          [blocking!.pid],
        );
        blocked = waiting.rowCount === 1;
        if (!blocked) await delay(10);
      }
      expect(blocked).toBe(true);
      await blocker.query(
        `UPDATE round_brief_jobs ${update} WHERE workspace_id = $1 AND id = $2`,
        values,
      );
      await blocker.query("COMMIT");
      await expect(applying).rejects.toMatchObject(error);
      expect(await f.presentations.listPresentations(f.actor.workspaceId)).toEqual([]);
      expect(
        (
          await administrator.pool.query(
            "SELECT request_id FROM presentation_creation_receipts WHERE workspace_id = $1",
            [f.actor.workspaceId],
          )
        ).rowCount,
      ).toBe(0);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await applying?.catch(() => {});
    }
  });
  it("keeps source Presentation jobs outside both earlier worker schedules through requeue", async () => {
    const f = await sourcePresentationBriefFixture(repository);
    const schedules = () =>
      repository.systemTransaction((client) =>
        client.query(
          `SELECT available_at = expires_at AS original_hidden,
         coalesce(rewrite_available_at, available_at) = expires_at AS rewrite_worker_hidden,
         rewrite_available_at IS NULL AS rewrite_marker_unset,
         presentation_available_at < expires_at AS current_worker_visible
       FROM round_brief_jobs WHERE workspace_id = $1 AND id = $2`,
          [f.actor.workspaceId, f.job.id],
        ),
      );
    const expected = [
      {
        original_hidden: true,
        rewrite_worker_hidden: true,
        rewrite_marker_unset: true,
        current_worker_visible: true,
      },
    ];
    expect((await schedules()).rows).toEqual(expected);
    const claim = await f.jobs.claim(new Date(), new Date(Date.now() + 60_000));
    expect(claim?.id).toBe(f.job.id);
    const now = new Date();
    expect(await f.jobs.requeueUnsent(claim!, new Date(now.getTime() + 100), now)).toBe(true);
    expect((await schedules()).rows).toEqual(expected);
    const following = new Date(now.getTime() + 101);
    expect((await f.jobs.claim(following, new Date(Date.now() + 60_000)))?.id).toBe(f.job.id);
    await f.jobs.cancel(f.job, new Date());
  });
  it.each(citedBriefPurposes)("protects %s work and output", async (purpose) => {
    const board = purpose === "Idea Board";
    const { userId: actorId, workspaceId } = await assistanceIdentity(repository);
    const id = randomUUID();
    const sessionId = randomUUID();
    const createdAt = new Date();
    await repository.createCreatorSession({
      id: sessionId,
      userId: actorId,
      activeWorkspaceId: workspaceId,
      tokenHash: randomUUID(),
      expiresAt: new Date(createdAt.getTime() + 15 * 60_000),
    });
    const brief = {
      title: "Library orientation",
      audience: "Visitors",
      style: "Accessible",
      durationMinutes: 5,
      objective: "Measure how easy it was to find the entrance.",
      language: "en-CA" as const,
      assumptions: ["Visitors have seen the orientation guide."],
    };
    const excerpt = {
      id: "guide",
      locator: "Guide, page 2",
      text: "Use the Pine Street entrance.",
    };
    const roundMetadata = {
      title: "Orientation workshop",
      description: "Find the library entrance.",
    };
    const round = await repository.createQuiz({
      id: randomUUID(),
      workspaceId,
      ...roundMetadata,
      draft: { ...roundMetadata, questions: [] },
      currentVersionId: null,
      status: "draft",
      createdAt,
      updatedAt: createdAt,
    });
    const roundRef = { id: round.id, revision: round.draftRevision ?? 0 };
    const ref = {
      ...roundRef,
      digest: roundBriefCatalogRoundDigest(workspaceId, roundRef, roundMetadata),
    };
    const catalog = { round: { ...roundMetadata, ref } };
    const policy = await createPlatformRepository(repository).getFeaturePolicy();
    const featurePolicyRevision = policy?.revision ?? 0;
    const job = { id, workspaceId, actorId };
    const jobs = createRoundBriefJobRepository(repository);
    expect(
      await jobs.admit(
        {
          ...job,
          sessionId,
          createdAt,
          historyExpiresAt: null,
          requestHash: "a".repeat(64),
          turnDigest: "b".repeat(64),
          payload: {
            prompt: brief.objective,
            language: brief.language,
            ...(board ? { boardBrief: brief } : { surveyBrief: brief }),
            excerpts: [excerpt],
            catalog: { round: ref },
          },
        },
        createdAt,
        null,
      ),
    ).toMatchObject({ created: true });
    const schedules = () =>
      repository.systemTransaction((client) =>
        client.query(
          `SELECT available_at = expires_at AS original_hidden,
         coalesce(rewrite_available_at, available_at) = expires_at AS rewrite_worker_hidden,
         coalesce(presentation_available_at, rewrite_available_at, available_at) = expires_at
           AS presentation_worker_hidden,
         coalesce(survey_available_at, presentation_available_at, rewrite_available_at,
           available_at) = expires_at AS survey_worker_hidden,
         coalesce(board_available_at, survey_available_at, presentation_available_at,
           rewrite_available_at, available_at) < expires_at AS current_worker_visible
       FROM round_brief_jobs WHERE workspace_id = $1 AND id = $2`,
          [workspaceId, id],
        ),
      );
    const expected = [
      {
        original_hidden: true,
        rewrite_worker_hidden: true,
        presentation_worker_hidden: true,
        survey_worker_hidden: board,
        current_worker_visible: true,
      },
    ];
    expect((await schedules()).rows).toEqual(expected);
    const leaseUntil = new Date(Date.now() + 60_000);
    const claim = await jobs.claim(new Date(), leaseUntil);
    expect(claim?.id).toBe(id);
    const now = new Date();
    const retryAt = new Date(now.getTime() + 100);
    expect(await jobs.requeueUnsent(claim!, retryAt, now)).toBe(true);
    expect((await schedules()).rows).toEqual(expected);
    const following = await jobs.claim(retryAt, leaseUntil);
    expect(following?.id).toBe(id);
    expect(
      await jobs.beginDispatch(following!, () => retryAt, { featurePolicyRevision, catalog }),
    ).toBeTruthy();
    const citations = [{ sourceId: excerpt.id, locator: excerpt.locator, quote: excerpt.text }];
    const output: RoundBriefGeneration = board
      ? {
          brief,
          summary: [],
          boardProposal: {
            provider: "ollama",
            model: "qwen3:8b",
            sourceDigest: sourceIdeaBoardBriefSourceDigest([excerpt], catalog),
            suggestions: [{ kind: "agenda", text: "Discuss the Pine Street entrance.", citations }],
          },
        }
      : {
          brief,
          summary: [],
          surveyProposal: {
            provider: "ollama",
            model: "qwen3:8b",
            sourceDigest: sourceSurveyBriefSourceDigest([excerpt], catalog),
            questions: [
              {
                question: {
                  type: "rating",
                  prompt: "How easy was it to find the Pine Street entrance?",
                  minLabel: "Very difficult",
                  maxLabel: "Very easy",
                },
                required: true,
                citations,
              },
            ],
          },
        };
    expect(await jobs.complete(following!, output, retryAt, catalog, featurePolicyRevision)).toBe(
      true,
    );
    expect(await jobs.get(job, retryAt)).toMatchObject({ output });
    const readyIdentity = { ...job, sessionId, communityMode: false };
    const readReady = () =>
      board
        ? jobs.readReadyCitedProposal({ ...readyIdentity, purpose: "board" }, () => true)
        : jobs.readReadySurvey(readyIdentity, () => true);
    expect(await readReady()).toMatchObject({
      state: "readable",
      job: { ...job, status: "ready", output },
    });
    const preference = { workspaceId, actorId, operation: "round_brief" as const };
    expect(
      await repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: false }),
    ).toBe(true);
    expect(await readReady()).toEqual({ state: "denied" });
    expect(
      await repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: true }),
    ).toBe(true);
    const legacy = await repository.systemTransaction((client) =>
      client.query("SELECT output FROM round_brief_jobs WHERE workspace_id = $1 AND id = $2", [
        workspaceId,
        id,
      ]),
    );
    expect(legacy.rows).toEqual([{ output: { brief, summary: [] } }]);
    const review = {
      workspaceId,
      actorId,
      sessionId,
      jobId: id,
      now: retryAt,
      featurePolicyRevision,
      questionIndices: [0],
      proposalRevision: board
        ? ideaBoardBriefProposalRevision(output.boardProposal!)
        : surveyBriefProposalRevision(output.surveyProposal!),
    };
    const readSource = (override: Partial<typeof review> = {}) =>
      repository.systemTransaction(async (client) => {
        const input = { ...review, ...override };
        return board
          ? readPostgresIdeaBoardBriefForCreation(client, input)
          : readPostgresSurveyBriefForCreation(client, input);
      });
    expect(await readSource()).toMatchObject({
      brief,
      proposal: output.boardProposal ?? output.surveyProposal,
      catalog: { round: ref },
    });
    await expect(
      readSource(board ? { proposalRevision: "f".repeat(64) } : { questionIndices: [1] }),
    ).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    const boards = createIdeaBoardRepository(repository);
    const key = randomUUID();
    const authorize = vi.fn(({ plan }: IdeaBoardSourcePolicy) => {
      if (plan !== "pro") throw new IdeaBoardBriefProposalError("UNAVAILABLE");
      return { participantLimit: 15, reportRetentionDays: 30 };
    });
    const apply = (idempotencyKey = key) =>
      boards.createSourceBrief(
        {
          ...review,
          requestId: randomUUID(),
          idempotencyKey,
          selection: [0],
          policy: {
            communityMode: false,
            authorize,
          },
        },
        () => new Date(),
        () => {},
      );
    const queries = new Map<PoolClient, MockInstance<PoolClient["query"]>>();
    const observeQueries = (client: PoolClient) => {
      if (!queries.has(client)) queries.set(client, vi.spyOn(client, "query"));
    };
    const boardReads: unknown[][] = [];
    if (board) await repository.setPlan(workspaceId, "pro");
    if (board) repository.pool.on("acquire", observeQueries);
    const applied = board
      ? await Promise.all([apply(), apply()]).finally(() => {
          repository.pool.removeListener("acquire", observeQueries);
          for (const query of queries.values()) {
            boardReads.push(
              ...query.mock.calls.filter(
                ([sql]) => typeof sql === "string" && /\bSELECT data FROM idea_boards\b/.test(sql),
              ),
            );
            query.mockRestore();
          }
        })
      : [];
    if (board) {
      const targetedRead = [
        expect.stringMatching(/\bworkspace_id\s*=\s*\$1\s+AND\s+creation_key\s*=\s*\$2\b/),
        [workspaceId, key],
      ];
      expect(boardReads).toEqual([targetedRead, targetedRead]);
      expect(applied.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
      expect(applied[0]!.board.id).toBe(applied[1]!.board.id);
      expect(applied[0]!.board).toMatchObject({
        status: "draft",
        facilitatorSetup: { agenda: "Discuss the Pine Street entrance." },
      });
      expect(JSON.stringify(applied)).not.toContain(excerpt.text);
      await repository.setPlan(workspaceId, "free");
      await expect(apply(randomUUID())).rejects.toMatchObject({ code: "UNAVAILABLE" });
      expect(authorize.mock.lastCall?.[0].plan).toBe("free");
      authorize.mockClear();
      expect(await apply()).toEqual({ status: "duplicate", board: applied[0]!.board });
      expect(authorize).not.toHaveBeenCalled();
      await repository.setPlan(workspaceId, "pro");

      const organization =
        await createPlatformRepository(repository).getOrganizationForWorkspace(workspaceId);
      let markLocked!: () => void;
      let releaseWriter!: () => void;
      const locked = new Promise<void>((resolve) => {
        markLocked = resolve;
      });
      const release = new Promise<void>((resolve) => {
        releaseWriter = resolve;
      });
      const writer = administrator.systemTransaction(async (client) => {
        await lockPostgresPlatformScope(client, `org:${organization!.id}`);
        markLocked();
        await release;
      });
      await Promise.race([locked, writer]);
      const pendingKey = randomUUID();
      let save: Promise<string> | undefined;
      try {
        expect(await apply()).toEqual({ status: "duplicate", board: applied[0]!.board });
        save = apply(pendingKey).then(
          () => "saved",
          (error: { code: string }) => error.code,
        );
        expect(await Promise.race([save, delay(1_000, "waiting")])).toBe("POLICY_BUSY");
      } finally {
        releaseWriter();
        await writer;
        await save;
      }
      expect(await apply(pendingKey)).toMatchObject({ status: "created" });
    }
    await repository.updateQuiz(workspaceId, round.id, {
      ...round.draft,
      description: "Unapproved change.",
    });
    expect(await readReady()).toEqual({ state: "missing" });
    await expect(readSource()).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    if (board) {
      expect(await apply()).toMatchObject({
        status: "duplicate",
        board: { id: applied[0]!.board.id },
      });
      await expect(apply(randomUUID())).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    }
    await jobs.cancel(job, new Date());
    expect(await readReady()).toMatchObject({
      state: "readable",
      job: { status: "canceled", output: null },
    });
    await expect(readSource()).rejects.toMatchObject({ code: "BRIEF_PROPOSAL_UNAVAILABLE" });
  });
  it("binds current author/workspace and keeps receipts after account erasure", async () => {
    const f = await expectPresentationCreationAuthority(repository);
    expect(
      (
        await administrator.pool.query(
          "SELECT request_id FROM presentation_creation_receipts WHERE request_id=$1",
          [f.editorIntent.creationRequestId],
        )
      ).rows,
    ).toHaveLength(1);
  });
  it("retains erased-target request identity without recreating a deck or history", async () => {
    const f = await expectPresentationCreationDeletion(repository);
    expect(
      (
        await administrator.pool.query(
          "SELECT presentation_id FROM presentation_creation_receipts WHERE request_id=$1",
          [f.creationRequestId],
        )
      ).rows,
    ).toEqual([{ presentation_id: f.presentation.id }]);
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
      await expect(
        client.query("DELETE FROM presentation_creation_receipts WHERE request_id=$1", [
          f.creationRequestId,
        ]),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
  it("keeps compact receipts forced-RLS protected, immutable to runtime and finite", async () => {
    expect(
      (
        await administrator.pool.query(
          "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='presentation_creation_receipts'",
        )
      ).rows,
    ).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    expect(
      (
        await administrator.pool.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='presentation_creation_receipts' ORDER BY ordinal_position",
        )
      ).rows.map((row) => row.column_name),
    ).toEqual(["request_id", "workspace_id", "presentation_id", "intent_hash", "created_at"]);
    const f = await presentationCreationFixture(repository);
    await f.presentations.createPresentationIdempotently(f.record(), f.intent());
    const client = await repository.pool.connect();
    try {
      expect(
        (
          await client.query(
            "SELECT request_id FROM presentation_creation_receipts WHERE request_id=$1",
            [f.creationRequestId],
          )
        ).rows,
      ).toEqual([]);
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
      expect(
        (
          await client.query(
            "SELECT request_id FROM presentation_creation_receipts WHERE request_id=$1",
            [f.creationRequestId],
          )
        ).rows,
      ).toHaveLength(1);
      await expect(
        client.query("DELETE FROM presentation_creation_receipts WHERE request_id=$1", [
          f.creationRequestId,
        ]),
      ).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK");
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
      await expect(
        client.query(
          "UPDATE presentation_creation_receipts SET intent_hash=$2 WHERE request_id=$1",
          [f.creationRequestId, "b".repeat(64)],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK");
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [f.actor.workspaceId]);
      await expect(
        client.query(
          "INSERT INTO presentation_creation_receipts(request_id,workspace_id,presentation_id,intent_hash,created_at) VALUES($1,$2,$3,$4,'infinity')",
          [randomUUID(), f.actor.workspaceId, randomUUID(), "a".repeat(64)],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    // Whole-workspace erasure remains the only permitted removal of compact identities.
    await repository.deleteAccount(f.actor.userId);
    expect(
      (
        await administrator.pool.query("SELECT id FROM workspaces WHERE id=$1", [
          f.actor.workspaceId,
        ])
      ).rows,
    ).toEqual([]);
    expect(
      (
        await administrator.pool.query(
          "SELECT request_id FROM presentation_creation_receipts WHERE request_id=$1",
          [f.creationRequestId],
        )
      ).rows,
    ).toEqual([]);
  });
  it("rolls back deck and creation receipt when initial history cannot be saved", async () => {
    const f = await presentationCreationFixture(repository),
      input = f.record();
    input.title = input.draft.title = "CREATION_ROLLBACK_PROBE";
    await administrator.pool.query(
      "CREATE FUNCTION reject_creation_history_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'creation history probe failure'; END $$",
    );
    try {
      await administrator.pool.query(
        "CREATE TRIGGER reject_creation_history_probe BEFORE INSERT ON presentation_draft_history FOR EACH ROW WHEN (NEW.draft->>'title'='CREATION_ROLLBACK_PROBE') EXECUTE FUNCTION reject_creation_history_probe()",
      );
      await expect(
        f.presentations.createPresentationIdempotently(input, f.intent()),
      ).rejects.toThrow("creation history probe failure");
      expect(
        (
          await administrator.pool.query("SELECT id FROM presentations WHERE workspace_id=$1", [
            f.actor.workspaceId,
          ])
        ).rows,
      ).toEqual([]);
      expect(
        (
          await administrator.pool.query(
            "SELECT request_id FROM presentation_creation_receipts WHERE request_id=$1",
            [f.creationRequestId],
          )
        ).rows,
      ).toEqual([]);
    } finally {
      await administrator.pool.query(
        "DROP TRIGGER IF EXISTS reject_creation_history_probe ON presentation_draft_history",
      );
      await administrator.pool.query("DROP FUNCTION reject_creation_history_probe()");
    }
    expect((await f.presentations.createPresentationIdempotently(input, f.intent())).status).toBe(
      "created",
    );
  });
  it("rechecks editor authority while holding the creation transaction", async () => {
    const f = await presentationCreationFixture(repository),
      member = await assistanceIdentity(repository);
    await summaryMember(repository, f.actor, member, "editor");
    const editor = { ...member, workspaceId: f.actor.workspaceId, role: "editor" as const };
    const blocker = await administrator.pool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT user_id FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE",
        [editor.workspaceId, editor.userId],
      );
      pending = f.presentations.createPresentationIdempotently(f.record(editor), f.intent(editor));
      // Attach rejection handling before releasing the deliberately blocked membership row.
      const rejected = expect(pending).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      let waiting = false;
      for (let index = 0; index < 100 && !waiting; index++) {
        waiting =
          Number(
            (
              await administrator.pool.query(
                "SELECT count(*) AS count FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%workspace_members%'",
                [database],
              )
            ).rows[0].count,
          ) > 0;
        if (!waiting) await delay(10);
      }
      expect(waiting).toBe(true);
      await blocker.query(
        "UPDATE workspace_members SET role='viewer' WHERE workspace_id=$1 AND user_id=$2",
        [editor.workspaceId, editor.userId],
      );
      await blocker.query("COMMIT");
      await rejected;
      expect(await f.presentations.listPresentations(f.actor.workspaceId)).toEqual([]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });
  it("recovers a reviewed source apply after job erasure across runtime connections", async () => {
    const f = await presentationCreationFixture(repository);
    const member = await assistanceIdentity(repository);
    await summaryMember(repository, f.actor, member, "editor");
    const { job, output } = await presentationSourceJobFixture(repository, {
      ...member,
      workspaceId: f.actor.workspaceId,
    });
    const input = {
      workspaceId: f.actor.workspaceId,
      actorId: f.actor.userId,
      jobId: job.id,
      requestId: randomUUID(),
      mutationId: randomUUID(),
      proposalHash: authoringDraftContentHash(output),
    };
    const apply = (command = input) =>
      f.presentations.createPresentationFromAuthoringJob(command, () => f.record().draft);
    const results = await Promise.all(Array.from({ length: 5 }, () => apply()));
    expect(results.filter(({ status }) => status === "created")).toHaveLength(1);
    const { presentation } = results[0]!;
    expect(new Set(results.map((result) => result.presentation.id))).toEqual(
      new Set([presentation.id]),
    );

    await repository.updateWorkspaceMemberRole(input.workspaceId, member.userId, "viewer");
    await expect(apply({ ...input, mutationId: randomUUID() })).rejects.toMatchObject({
      code: "SOURCE_CONFLICT",
    });
    await repository.purgeExpired(job.expiresAt);
    expect(await repository.getAuthoringJob(input.workspaceId, job.id)).toBeNull();
    expect((await apply()).presentation.id).toBe(presentation.id);
    await repository.updateWorkspaceMemberRole(input.workspaceId, member.userId, "editor");
    await expect(apply({ ...input, actorId: member.userId })).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
    });
    await expect(apply({ ...input, jobId: randomUUID() })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(await f.presentations.listPresentations(input.workspaceId)).toHaveLength(1);
    expect(
      await f.presentations.listPresentationHistory(input.workspaceId, presentation.id),
    ).toHaveLength(1);
    expect(
      (await repository.listAuditEvents(input.workspaceId, null, 30)).filter(
        ({ action }) => action === "presentation.source_proposal.apply",
      ),
    ).toHaveLength(1);
    await f.presentations.archivePresentation(input.workspaceId, presentation.id, true);
    expect(await f.presentations.deletePresentation(input.workspaceId, presentation.id)).toBe(
      "deleted",
    );
    await expect(apply()).rejects.toMatchObject({ code: "DELETED" });
  });

  it("retains ordered source insert IDs with the accepted revision after source erasure and predecessor pruning", async () => {
    const f = await presentationCreationFixture(repository);
    const member = await assistanceIdentity(repository);
    await summaryMember(repository, f.actor, member, "editor");
    const { job, output } = await presentationSourceJobFixture(repository, {
      ...member,
      workspaceId: f.actor.workspaceId,
    });
    const target = await f.presentations.createPresentation(f.record());
    const inserted = [f.record().draft.blocks[0]!, f.record().draft.blocks[0]!];
    const identity = {
      workspaceId: target.workspaceId,
      presentationId: target.id,
      expectedRevision: 0,
      mutationId: randomUUID(),
      draftHash: legacySourceProposalImportHash({
        authoringJobId: job.id,
        selectedContentSlideIds: output
          .contentSlideProposals!.map(({ id }) => id)
          .toSorted()
          .toReversed(),
        selectedQuestionIds: [],
        afterBlockId: null,
      }),
    };
    const sourceProposal = {
      jobId: job.id,
      proposalHash: authoringDraftContentHash(output),
      requestId: randomUUID(),
    };
    const command = {
      ...identity,
      editorId: f.actor.userId,
      draft: { ...target.draft, blocks: [...inserted, ...target.draft.blocks] },
      sourceProposal,
      requestedSourceProposalHash: sourceProposal.proposalHash,
    };
    const results = await Promise.all(
      Array.from({ length: 4 }, () => f.presentations.updatePresentationDraft(command)),
    );
    const accepted = results[0]!;
    expect(accepted.presentation.draftRevision).toBe(1);
    expect(accepted.insertedBlockIds).toEqual(inserted.map(({ id }) => id));
    expect(results).toEqual(Array.from({ length: 4 }, () => accepted));
    expect(
      (
        await administrator.pool.query(
          `SELECT draft_hash, source_proposal_hash, source_proposal_inserted_block_ids
         FROM presentation_draft_mutations WHERE workspace_id=$1 AND mutation_id=$2`,
          [identity.workspaceId, identity.mutationId],
        )
      ).rows,
    ).toEqual([
      {
        draft_hash: identity.draftHash,
        source_proposal_hash: sourceProposal.proposalHash,
        source_proposal_inserted_block_ids: accepted.insertedBlockIds,
      },
    ]);
    const legacyCommand = { ...identity, editorId: f.actor.userId, draft: command.draft };
    expect(await f.presentations.updatePresentationDraft(legacyCommand)).toEqual(
      accepted.presentation,
    );
    await f.presentations.updatePresentationDraft({
      ...identity,
      expectedRevision: 1,
      mutationId: randomUUID(),
      draftHash: "b".repeat(64),
      editorId: f.actor.userId,
      draft: { ...target.draft, title: "Later edit" },
    });
    await repository.deleteUserIdentity(member.userId);
    expect(await repository.getAuthoringJob(target.workspaceId, job.id)).toBeNull();
    await administrator.pool.query(
      "DELETE FROM presentation_draft_history WHERE presentation_id=$1 AND revision=0",
      [target.id],
    );
    const recovery = {
      ...identity,
      sourceProposalEditorId: f.actor.userId,
      requestedSourceProposalHash: sourceProposal.proposalHash,
    };
    expect(await f.presentations.recoverPresentationDraftMutation(recovery)).toEqual(accepted);
    expect(
      await f.presentations.recoverPresentationDraftMutation({
        ...recovery,
        requestedSourceProposalHash: undefined,
      }),
    ).toEqual(accepted);
    expect(await f.presentations.updatePresentationDraft(command)).toEqual(accepted);
    const wrongHash = { requestedSourceProposalHash: "b".repeat(64) };
    await expect(
      f.presentations.recoverPresentationDraftMutation({ ...recovery, ...wrongHash }),
    ).rejects.toMatchObject({ mutationId: identity.mutationId });
    await expect(
      f.presentations.updatePresentationDraft({ ...command, ...wrongHash }),
    ).rejects.toMatchObject({
      mutationId: identity.mutationId,
    });
    await expect(
      f.presentations.updatePresentationDraft({
        ...command,
        expectedRevision: 2,
        mutationId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "SOURCE_NOT_FOUND" });
    expect(await f.presentations.getPresentation(target.workspaceId, target.id)).toMatchObject({
      title: "Later edit",
      draftRevision: 2,
    });
    expect(
      (await repository.listAuditEvents(target.workspaceId, null, 30)).filter(
        ({ action }) => action === "presentation.source_proposal.insert",
      ),
    ).toMatchObject([
      { targetId: target.id, requestId: sourceProposal.requestId, metadata: { count: 2 } },
    ]);
  });

  it("recovers an old writer's exact insert through migration 132 after the source is erased", async () => {
    const f = await presentationCreationFixture(repository);
    const { job, output } = await presentationSourceJobFixture(repository, f.actor);
    const target = await f.presentations.createPresentation(f.record());
    const inserted = [f.record().draft.blocks[0]!, f.record().draft.blocks[0]!];
    const draft = { ...target.draft, blocks: [...target.draft.blocks, ...inserted] };
    const identity = {
      workspaceId: target.workspaceId,
      presentationId: target.id,
      expectedRevision: 0,
      mutationId: randomUUID().toUpperCase(),
      draftHash: legacySourceProposalImportHash({
        authoringJobId: job.id,
        selectedContentSlideIds: output
          .contentSlideProposals!.map(({ id }) => id)
          .toSorted()
          .toReversed(),
        selectedQuestionIds: [],
        afterBlockId: target.draft.blocks[0]!.id,
      }),
    };
    await repository.systemTransaction(async (client) => {
      const receipt = await client.query(
        `INSERT INTO presentation_draft_mutations
           (mutation_id, workspace_id, presentation_id, expected_revision, resulting_revision,
            draft_hash, recovery_pack_update_source_revision)
         VALUES ($1,$2,$3,0,1,$4,NULL) RETURNING source_proposal_hash, source_proposal_inserted_block_ids`,
        [identity.mutationId, target.workspaceId, target.id, identity.draftHash],
      );
      expect(receipt.rows).toEqual([
        { source_proposal_hash: null, source_proposal_inserted_block_ids: null },
      ]);
      await client.query(
        `UPDATE presentations SET draft=$3,draft_revision=1,updated_at=now(),last_edited_by=$4
         WHERE workspace_id=$1 AND id=$2`,
        [target.workspaceId, target.id, JSON.stringify(draft), f.actor.userId],
      );
    });
    await repository.purgeExpired(job.expiresAt);
    const proposalHash = authoringDraftContentHash(output);
    const recovered = await f.presentations.recoverPresentationDraftMutation({
      ...identity,
      sourceProposalEditorId: f.actor.userId,
      requestedSourceProposalHash: proposalHash,
    });
    expect(recovered).toMatchObject({
      presentation: { draftRevision: 1, draft },
      insertedBlockIds: inserted.map(({ id }) => id),
    });
    expect(
      await f.presentations.updatePresentationDraft({
        ...identity,
        editorId: f.actor.userId,
        draft,
        sourceProposal: { jobId: job.id, proposalHash, requestId: randomUUID() },
        requestedSourceProposalHash: proposalHash,
      }),
    ).toEqual(recovered);
  });

  it.each(["creation", "insertion"])(
    "checks current expiry after %s waits on the reviewed source row",
    async (operation) => {
      const f = await presentationCreationFixture(repository);
      const { job, output } = await presentationSourceJobFixture(repository, f.actor);
      const target =
        operation === "insertion" ? await f.presentations.createPresentation(f.record()) : null;
      const sourceProposal = {
        jobId: job.id,
        requestId: randomUUID(),
        proposalHash: authoringDraftContentHash(output),
      };
      const blocker = await administrator.pool.connect();
      let pending: Promise<unknown> | undefined;
      try {
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM authoring_jobs WHERE id=$1 FOR UPDATE", [job.id]);
        pending = target
          ? f.presentations.updatePresentationDraft({
              workspaceId: target.workspaceId,
              presentationId: target.id,
              editorId: f.actor.userId,
              expectedRevision: 0,
              mutationId: randomUUID(),
              draftHash: "a".repeat(64),
              draft: {
                ...target.draft,
                blocks: [...target.draft.blocks, ...f.record().draft.blocks],
              },
              sourceProposal,
            })
          : f.presentations.createPresentationFromAuthoringJob(
              {
                ...sourceProposal,
                workspaceId: f.actor.workspaceId,
                actorId: f.actor.userId,
                mutationId: randomUUID(),
              },
              () => f.record().draft,
            );
        const rejected = expect(pending).rejects.toMatchObject({ code: "SOURCE_NOT_FOUND" });
        let waiting = false;
        for (let index = 0; index < 100 && !waiting; index++) {
          const result = await administrator.pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%FROM authoring_jobs%FOR SHARE%'",
            [database],
          );
          waiting = result.rows.length > 0;
          if (!waiting) await delay(10);
        }
        expect(waiting).toBe(true);
        await blocker.query("UPDATE authoring_jobs SET expires_at=clock_timestamp() WHERE id=$1", [
          job.id,
        ]);
        await blocker.query("COMMIT");
        await rejected;
        expect(await f.presentations.listPresentations(f.actor.workspaceId)).toMatchObject(
          target ? [{ id: target.id, draftRevision: 0 }] : [],
        );
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
        await pending?.catch(() => undefined);
      }
    },
  );
});
