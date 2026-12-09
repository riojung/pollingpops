import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  sourceSurveyBriefSourceDigest,
  surveyBriefProposalRevision,
  type Plan,
  type RoundBrief,
  type SourceSurveyBriefProposal,
} from "@openround/contracts";
import { SurveyContentSchema } from "@openround/contracts/surveys";
import {
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  createRoundBriefJobRepository,
  createSurveyRepository,
  roundBriefCatalogRoundDigest,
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
  it("saves grouped source questions and replays their receipt after page policy pause and job expiry under forced RLS", async () => {
    const { workspaceId, userId: actorId } = await assistanceIdentity(repository);
    const now = new Date();
    const sessionId = randomUUID();
    const tokenHash = randomUUID();
    await repository.createCreatorSession({
      id: sessionId,
      userId: actorId,
      activeWorkspaceId: workspaceId,
      tokenHash,
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const brief: RoundBrief = {
      title: "Orientation feedback",
      objective: "Evaluate the orientation resources.",
      audience: "Staff",
      language: "en-CA",
      style: "Self-paced",
      durationMinutes: 3,
      assumptions: ["Participants attended orientation."],
    };
    const excerpt = {
      id: "page-1",
      locator: "Private guide",
      text: "The reference guide covers the three onboarding stages.",
    };
    const roundDraft = { title: "Onboarding resources", description: excerpt.text, questions: [] };
    const round = await repository.createQuiz({
      id: randomUUID(),
      workspaceId,
      title: roundDraft.title,
      description: roundDraft.description,
      draft: roundDraft,
      status: "draft",
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });
    const revision = { id: round.id, revision: round.draftRevision ?? 0 };
    const ref = {
      ...revision,
      digest: roundBriefCatalogRoundDigest(workspaceId, revision, roundDraft),
    };
    const catalog = {
      round: { ref, title: roundDraft.title, description: roundDraft.description },
    };
    const proposal: SourceSurveyBriefProposal = {
      provider: "test-provider",
      model: "test-model",
      sourceDigest: sourceSurveyBriefSourceDigest([excerpt], catalog),
      questions: [
        {
          question: {
            type: "rating",
            prompt: "How clear were the onboarding resources?",
            minLabel: "Unclear",
            maxLabel: "Clear",
          },
          required: false,
          citations: [{ sourceId: excerpt.id, locator: excerpt.locator, quote: excerpt.text }],
        },
        {
          question: {
            type: "poll",
            prompt: "Which onboarding resource would you use first?",
            choices: ["Guide", "Walkthrough", "Neither or unsure"],
          },
          required: false,
          citations: [{ sourceId: excerpt.id, locator: excerpt.locator, quote: excerpt.text }],
        },
      ],
    };
    const jobId = randomUUID();
    const platform = createPlatformRepository(repository);
    const previous = await platform.getFeaturePolicy();
    await repository.setPlan(workspaceId, "pro");
    const { revision: featurePolicyRevision } = await platform.saveFeaturePolicy({
      expectedRevision: previous?.revision ?? 0,
      features: {
        ...previous?.features,
        surveyPages: { enabled: true, plans: ["pro"] },
      },
    });
    const jobs = createRoundBriefJobRepository(repository);
    await jobs.admit(
      {
        id: jobId,
        actorId,
        workspaceId,
        sessionId,
        requestHash: "a".repeat(64),
        turnDigest: "b".repeat(64),
        historyExpiresAt: null,
        createdAt: now,
        payload: {
          prompt: brief.objective,
          language: brief.language,
          surveyBrief: brief,
          excerpts: [excerpt],
          catalog: { round: ref },
        },
      },
      now,
      null,
    );
    const claim = await jobs.claim(new Date(), new Date(Date.now() + 60_000));
    expect(claim?.id).toBe(jobId);
    expect(
      await jobs.beginDispatch(claim!, () => new Date(), { featurePolicyRevision, catalog }),
    ).toBeTruthy();
    expect(
      await jobs.complete(
        claim!,
        { brief, summary: [], surveyProposal: proposal },
        new Date(),
        catalog,
        featurePolicyRevision,
      ),
    ).toBe(true);

    const surveys = createSurveyRepository(repository);
    const input = {
      id: randomUUID(),
      requestId: randomUUID(),
      creationRequestId: randomUUID(),
      workspaceId,
      actorId,
      sessionId,
      now,
      jobId,
      proposalRevision: surveyBriefProposalRevision(proposal),
      selection: [{ index: 0, required: true }],
      featurePolicyRevision,
    };
    const paged = {
      ...input,
      id: randomUUID(),
      creationRequestId: randomUUID(),
      selection: [{ index: 1, required: false }, ...input.selection],
      pageBreaks: [1],
      pagePolicy: { communityMode: false, allowsPlan: (plan: Plan) => plan === "pro" },
    };
    const create = (command: Parameters<typeof surveys.createSourceBrief>[0], allowNew = true) =>
      surveys.createSourceBrief(command, allowNew, () => undefined);
    const flat = await create(input);
    expect(flat.survey.schemaVersion).toBe(2);
    const legacyHash = createHash("sha256")
      .update(
        JSON.stringify([
          "create_source_brief",
          workspaceId,
          actorId,
          sessionId,
          jobId,
          input.proposalRevision,
          input.selection,
        ]),
      )
      .digest("hex");
    const legacyReceipt = await administrator.pool.query(
      "SELECT request_hash, receipt FROM survey_mutation_receipts WHERE owner_id=$1 AND idempotency_key=$2",
      [input.id, input.creationRequestId],
    );
    expect(legacyReceipt.rows).toEqual([{ request_hash: legacyHash, receipt: { id: input.id } }]);

    const responses = await Promise.all([create(paged), create(paged), create(paged)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([
      "created",
      "replayed",
      "replayed",
    ]);
    const survey = responses[0]!.survey;
    expect(survey).toMatchObject({
      draft: {
        schemaVersion: 3,
        items: [
          {
            required: true,
            question: { type: "rating", prompt: proposal.questions[0]!.question.prompt },
          },
          {
            required: false,
            question: { type: "poll", prompt: proposal.questions[1]!.question.prompt },
          },
        ],
      },
      provenance: {
        source: "source_brief",
        sourceDigest: proposal.sourceDigest,
        provider: "test-provider",
        model: "test-model",
      },
    });
    const draft = SurveyContentSchema.parse(survey.draft);
    if (draft.schemaVersion !== 3) throw new Error("Expected an ordered Survey");
    expect(draft.pages.map((page) => page.questionIds)).toEqual(
      draft.items.map((item) => [item.question.id]),
    );
    expect(JSON.stringify(responses)).not.toContain(excerpt.text);

    // The authoritative organization plan can change without touching the legacy plan
    // or the operator policy revision used to approve the request.
    const organization = (await platform.getOrganizationForWorkspace(workspaceId))!;
    const subscription = await platform.getSubscription(organization.id);
    await platform.applySubscriptionSnapshot({ ...subscription, status: "canceled" });
    expect(await repository.getPlan(workspaceId)).toBe("free");
    expect((await repository.getBillingProfile(workspaceId)).plan).toBe("pro");
    expect((await platform.getFeaturePolicy())?.revision).toBe(featurePolicyRevision);
    await expect(
      create({ ...paged, id: randomUUID(), creationRequestId: randomUUID() }),
    ).rejects.toMatchObject({ code: "SURVEY_PAGES_NOT_ENABLED" });
    await expect(create(paged)).resolves.toEqual({ status: "replayed", survey });

    const policy = await platform.saveFeaturePolicy({
      expectedRevision: featurePolicyRevision,
      features: {
        ...previous?.features,
        surveyPages: { enabled: false, plans: ["free", "pro", "team"] },
      },
    });
    const paused = {
      ...paged,
      featurePolicyRevision: policy.revision,
      pagePolicy: undefined,
    };
    const fresh = { ...paused, id: randomUUID(), creationRequestId: randomUUID() };
    await expect(create(fresh)).rejects.toMatchObject({ code: "SURVEY_PAGES_NOT_ENABLED" });
    await repository.updateQuiz(workspaceId, round.id, {
      ...roundDraft,
      description: "The source changed.",
    });
    await expect(create(fresh)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    await jobs.expire(new Date(Date.now() + 11 * 60_000));
    await expect(create(paused, false)).resolves.toEqual({ status: "replayed", survey });
    await expect(
      create({ ...input, featurePolicyRevision: policy.revision }, false),
    ).resolves.toMatchObject({
      status: "replayed",
      survey: { id: input.id },
    });
    await repository.revokeCreatorSession(tokenHash);
    await expect(create(paused, false)).rejects.toMatchObject({ code: "SOURCE_NOT_FOUND" });
    expect(await surveys.list(workspaceId)).toHaveLength(2);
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
