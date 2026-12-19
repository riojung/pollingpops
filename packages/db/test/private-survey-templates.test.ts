import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MemoryRepository,
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  createSurveyRepository,
  type Repository,
} from "../src/index.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { summaryMember } from "./support/session-summary-conformance.js";
import { seedBranchingSurvey } from "./support/survey-branching-conformance.js";
import { surveyFixture } from "./support/survey-conformance.js";
import { seedPagedSurvey } from "./support/survey-pages-conformance.js";

async function fixture(repository: Repository) {
  const actor = await assistanceIdentity(repository);
  const surveys = createSurveyRepository(repository);
  const source = await surveys.create(
    actor.workspaceId,
    randomUUID(),
    surveyFixture(),
    randomUUID(),
  );
  const scope = { workspaceId: actor.workspaceId, actorId: actor.userId };
  const save = { ...scope, id: randomUUID(), sourceId: source.id, sourceRevision: source.revision };
  return { actor, surveys, source, scope, save };
}

function conformance(repository: () => Repository) {
  it("pins the editable source revision, keeps the snapshot immutable, and scopes reads and writes", async () => {
    const db = repository();
    const { actor, surveys, source, scope, save } = await fixture(db);
    await expect(surveys.getPrivateSurveyTemplateSource(scope, source.id)).resolves.toEqual({
      sourceRevision: source.revision,
      draft: source.draft,
    });
    const saved = await Promise.all([
      surveys.savePrivateSurveyTemplate(save),
      surveys.savePrivateSurveyTemplate(save),
    ]);
    expect(saved.map(({ status }) => status).sort()).toEqual(["created", "replayed"]);
    const first = saved[0]!.template;
    expect(first.draft).toEqual(source.draft);
    first.draft.title = "Local change";
    await surveys.save(
      scope.workspaceId,
      source.id,
      { ...surveyFixture(), title: "Edited source" },
      source.revision,
      randomUUID(),
    );
    await expect(surveys.savePrivateSurveyTemplate(save, false)).resolves.toMatchObject({
      status: "replayed",
      template: { draft: source.draft },
    });
    await expect(
      surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID() }),
    ).rejects.toMatchObject({
      code: "SOURCE_CHANGED",
    });
    await expect(
      surveys.savePrivateSurveyTemplate({ ...save, sourceRevision: 1 }),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    expect(await surveys.listPrivateSurveyTemplates(scope)).toEqual([
      {
        id: save.id,
        title: source.draft.title,
        description: source.draft.description,
        questionCount: source.draft.items.length,
        createdAt: first.createdAt,
      },
    ]);

    const peer = await assistanceIdentity(db);
    await summaryMember(db, actor, peer, "editor");
    const peerScope = { ...scope, actorId: peer.userId };
    await expect(surveys.listPrivateSurveyTemplates(peerScope)).resolves.toEqual([]);
    await expect(surveys.getPrivateSurveyTemplate(peerScope, save.id)).resolves.toBeNull();
    await expect(surveys.deletePrivateSurveyTemplate(peerScope, save.id)).resolves.toBe(false);
    await expect(
      surveys.savePrivateSurveyTemplate({
        ...save,
        actorId: peer.userId,
        workspaceId: peer.workspaceId,
      }),
    ).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
    });
    await db.updateWorkspaceMemberRole(scope.workspaceId, peer.userId, "viewer");
    await expect(
      surveys.getPrivateSurveyTemplateSource(peerScope, source.id),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(surveys.getPrivateSurveyTemplate(peerScope, save.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("creates independent paged drafts and recovers one committed remix after removal or a write pause", async () => {
    const db = repository();
    const { actor, surveys, draft, id, policy } = await seedPagedSurvey(db);
    const editor = await assistanceIdentity(db);
    await summaryMember(db, actor, editor, "editor");
    const scope = { workspaceId: actor.workspaceId, actorId: editor.userId };
    const save = { ...scope, id: randomUUID(), sourceId: id, sourceRevision: 0 };
    const use = {
      ...scope,
      id: save.id,
      requestId: randomUUID(),
      title: "A new feedback form",
      description: "A reviewed introduction",
    };
    await surveys.savePrivateSurveyTemplate(save);
    await surveys.archive(scope.workspaceId, id, 0, randomUUID());
    await expect(
      surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID(), sourceRevision: 1 }),
    ).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
    });
    await expect(surveys.usePrivateSurveyTemplate(use, false, policy)).rejects.toMatchObject({
      code: "AUTHORING_UNAVAILABLE",
    });
    await expect(surveys.usePrivateSurveyTemplate(use, true, {})).rejects.toMatchObject({
      code: "SURVEY_PAGES_NOT_ENABLED",
    });
    const attempts = await Promise.all([
      surveys.usePrivateSurveyTemplate(use, true, policy),
      surveys.usePrivateSurveyTemplate(use, true, policy),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual(["created", "replayed"]);
    const remix = attempts[0]!;
    expect(attempts[1]!.surveyId).toBe(remix.surveyId);
    const record = await surveys.get(scope.workspaceId, remix.surveyId);
    expect(record).toMatchObject({
      id: remix.surveyId,
      status: "draft",
      revision: 0,
      versionId: null,
      publishedRevision: null,
      folderId: null,
      draft: { title: use.title, description: use.description },
    });
    expect(record?.provenance).toBeUndefined();
    if (draft.schemaVersion !== 3 || record?.draft.schemaVersion !== 3)
      throw new Error("Expected a paged Survey");
    const resultDraft = record.draft;
    const originalIds = new Set([
      ...draft.pages.map((page) => page.id),
      ...draft.items.flatMap(({ question }) => [
        question.id,
        ...(question.type === "poll" ? question.choices.map((choice) => choice.id) : []),
      ]),
    ]);
    const resultIds = [
      ...resultDraft.pages.map((page) => page.id),
      ...resultDraft.items.flatMap(({ question }) => [
        question.id,
        ...(question.type === "poll" ? question.choices.map((choice) => choice.id) : []),
      ]),
    ];
    expect(resultIds).toHaveLength(originalIds.size);
    expect(resultIds.every((resultId) => !originalIds.has(resultId))).toBe(true);
    expect(new Set(resultIds).size).toBe(resultIds.length);
    expect(resultDraft.pages.flatMap((page) => page.questionIds)).toEqual(
      resultDraft.items.map(({ question }) => question.id),
    );
    await expect(surveys.deletePrivateSurveyTemplate(scope, save.id)).resolves.toBe(true);
    await expect(surveys.getPrivateSurveyTemplate(scope, save.id)).resolves.toBeNull();
    await expect(surveys.savePrivateSurveyTemplate(save)).rejects.toMatchObject({
      code: "TEMPLATE_UNAVAILABLE",
    });
    await expect(
      surveys.usePrivateSurveyTemplate({ ...use, requestId: randomUUID() }, true, policy),
    ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
    await expect(surveys.usePrivateSurveyTemplate(use, false, {})).resolves.toEqual({
      status: "replayed",
      surveyId: remix.surveyId,
    });
    await expect(
      surveys.usePrivateSurveyTemplate({ ...use, title: "Changed intent" }, false, {}),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await db.updateWorkspaceMemberRole(scope.workspaceId, editor.userId, "viewer");
    await expect(surveys.usePrivateSurveyTemplate(use, false, {})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(
      (await db.listAuditEvents(scope.workspaceId, null, 100)).filter(
        ({ action }) => action === "survey.created",
      ),
    ).toHaveLength(1);
  });

  it("rejects stored conditional Survey snapshots without flattening them", async () => {
    const { actor, surveys, record } = await seedBranchingSurvey(repository());
    const scope = { workspaceId: actor.workspaceId, actorId: actor.userId };
    await expect(
      surveys.savePrivateSurveyTemplate({
        ...scope,
        id: randomUUID(),
        sourceId: record.id,
        sourceRevision: record.revision,
      }),
    ).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
      message: expect.stringMatching(/conditional/i),
    });
    await expect(surveys.getPrivateSurveyTemplateSource(scope, record.id)).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
      message: expect.stringMatching(/conditional/i),
    });
    await expect(surveys.listPrivateSurveyTemplates(scope)).resolves.toEqual([]);
  });

  it("enforces the template limit atomically and counts only active templates", async () => {
    const { surveys, scope, save } = await fixture(repository());
    for (let index = 0; index < 99; index++) {
      await surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID() });
    }
    const attempts = await Promise.allSettled([
      surveys.savePrivateSurveyTemplate(save),
      surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID() }),
    ]);
    const [created] = attempts.filter((row) => row.status === "fulfilled");
    const [rejected] = attempts.filter((row) => row.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "TEMPLATE_LIMIT" });
    await expect(surveys.listPrivateSurveyTemplates(scope)).resolves.toHaveLength(100);
    await surveys.deletePrivateSurveyTemplate(scope, created!.value.template.id);
    await expect(
      surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID() }),
    ).resolves.toMatchObject({ status: "created" });
  });

  it("checks fresh write policy and active organization without invalidating an accepted receipt", async () => {
    const db = repository();
    const { surveys, scope, save } = await fixture(db);
    await surveys.savePrivateSurveyTemplate(save);
    const use = {
      ...scope,
      id: save.id,
      requestId: randomUUID(),
      title: "New draft",
      description: "",
    };
    const platform = createPlatformRepository(db);
    const priorRevision = (await platform.getFeaturePolicy())?.revision ?? 0;
    const created = await surveys.usePrivateSurveyTemplate(use, true, {
      featurePolicyRevision: priorRevision,
    });
    const { revision } = await platform.saveFeaturePolicy({
      expectedRevision: priorRevision,
      features: {},
    });
    await expect(
      surveys.usePrivateSurveyTemplate({ ...use, requestId: randomUUID() }, true, {
        featurePolicyRevision: priorRevision,
      }),
    ).rejects.toMatchObject({ code: "POLICY_CHANGED" });
    await expect(
      surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID() }, true, {
        featurePolicyRevision: priorRevision,
      }),
    ).rejects.toMatchObject({ code: "POLICY_CHANGED" });
    await expect(
      surveys.savePrivateSurveyTemplate(save, false, { featurePolicyRevision: priorRevision }),
    ).resolves.toMatchObject({ status: "replayed" });
    const authoringPolicy = { communityMode: false, allowsPlan: () => false };
    await expect(
      surveys.usePrivateSurveyTemplate({ ...use, requestId: randomUUID() }, true, {
        featurePolicyRevision: revision,
        authoringPolicy,
      }),
    ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
    await expect(
      surveys.usePrivateSurveyTemplate(use, false, { featurePolicyRevision: priorRevision }),
    ).resolves.toEqual({ status: "replayed", surveyId: created.surveyId });
    const organization = (await platform.getOrganizationForWorkspace(scope.workspaceId))!;
    await platform.updateOrganizationStatus(organization.id, "suspended");
    await expect(surveys.usePrivateSurveyTemplate(use, false, {})).rejects.toMatchObject({
      code: "AUTHORING_UNAVAILABLE",
    });
  });
}

describe("Private Survey templates in memory", () => {
  conformance(() => new MemoryRepository());

  it("discards the staged Survey, receipt and audit when the editor loses access during reuse", async () => {
    const db = new MemoryRepository();
    const { actor, surveys, save } = await fixture(db);
    const editor = await assistanceIdentity(db);
    await summaryMember(db, actor, editor, "editor");
    const editorSave = { ...save, actorId: editor.userId };
    await surveys.savePrivateSurveyTemplate(editorSave);
    const use = {
      ...editorSave,
      requestId: randomUUID(),
      title: "A reviewed Survey",
      description: "",
    };

    let start!: () => void;
    let resume!: () => void;
    const auditStarted = new Promise<void>((resolve) => {
      start = resolve;
    });
    const auditResume = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const recordAudit = db.recordAudit.bind(db);
    vi.spyOn(db, "recordAudit").mockImplementationOnce(async (input, pending) => {
      start();
      await auditResume;
      await recordAudit(input, pending);
    });
    const attempt = surveys.usePrivateSurveyTemplate(use).catch((error: unknown) => error);
    await auditStarted;
    try {
      await db.updateWorkspaceMemberRole(save.workspaceId, editor.userId, "viewer");
    } finally {
      resume();
    }
    expect(await attempt).toMatchObject({ code: "FORBIDDEN" });
    await expect(surveys.list(save.workspaceId)).resolves.toHaveLength(1);
    expect(
      (await db.listAuditEvents(save.workspaceId, null, 100)).filter(
        ({ action }) => action === "survey.created",
      ),
    ).toHaveLength(0);
    await db.updateWorkspaceMemberRole(save.workspaceId, editor.userId, "editor");
    await expect(surveys.usePrivateSurveyTemplate(use)).resolves.toMatchObject({
      status: "created",
    });
  });
});

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))(
  "Private Survey templates under restricted PostgreSQL",
  () => {
    const database = `survey_templates_${randomUUID().replaceAll("-", "")}`;
    let created = false;
    let repository: PostgresRepository;
    let administrator: PostgresRepository;

    beforeAll(async () => {
      await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
      const cluster = new PostgresRepository(adminUrl!);
      try {
        await cluster.pool.query(`CREATE DATABASE "${database}"`);
        created = true;
      } finally {
        await cluster.close();
      }
      const admin = new URL(adminUrl!);
      const runtime = new URL(runtimeUrl!);
      admin.pathname = runtime.pathname = `/${database}`;
      administrator = new PostgresRepository(admin.toString());
      await administrator.migrate();
      repository = new PostgresRepository(runtime.toString());
      await repository.initialize();
      assertRestrictedRuntimeDatabasePrincipal(await repository.inspectRuntimeDatabasePrincipal());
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

    conformance(() => repository);

    it("isolates both tables by actor under RLS and erases private records while preserving the remix", async () => {
      const { actor, surveys, save, scope } = await fixture(repository);
      const editor = await assistanceIdentity(repository);
      await summaryMember(repository, actor, editor, "editor");
      const editorSave = { ...save, actorId: editor.userId };
      await surveys.savePrivateSurveyTemplate(editorSave);
      const retained = await surveys.savePrivateSurveyTemplate({ ...save, id: randomUUID() });
      const use = {
        ...editorSave,
        requestId: randomUUID(),
        title: "An editor's Survey",
        description: "",
      };
      const remix = await surveys.usePrivateSurveyTemplate(use);

      const client = await repository.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)",
          [scope.workspaceId, scope.actorId],
        );
        expect((await client.query("SELECT id FROM private_survey_templates")).rows).toEqual([
          { id: retained.template.id },
        ]);
        expect(
          (await client.query("SELECT survey_id FROM private_survey_template_uses")).rows,
        ).toEqual([]);
        const updated = await client.query(
          "UPDATE private_survey_templates SET draft = NULL WHERE id = $1",
          [editorSave.id],
        );
        expect(updated.rowCount).toBe(0);
        await expect(
          client.query(
            'UPDATE private_survey_templates SET draft = draft || \'{"title":"Replacement"}\' WHERE id = $1',
            [retained.template.id],
          ),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }

      await repository.deleteUserIdentity(editor.userId);
      const remaining = await administrator.pool.query(
        `SELECT (SELECT count(*)::int FROM private_survey_templates WHERE actor_id = $1) AS templates,
           (SELECT count(*)::int FROM private_survey_template_uses WHERE actor_id = $1) AS receipts`,
        [editor.userId],
      );
      expect(remaining.rows).toEqual([{ templates: 0, receipts: 0 }]);
      await expect(surveys.get(scope.workspaceId, remix.surveyId)).resolves.toMatchObject({
        status: "draft",
      });
      await expect(
        surveys.getPrivateSurveyTemplate(scope, retained.template.id),
      ).resolves.toMatchObject({ id: retained.template.id });
    });
  },
);
