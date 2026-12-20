import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { IdeaBoardCreateSchema } from "@openround/contracts";
import {
  assertRestrictedRuntimeDatabasePrincipal,
  createIdeaBoardRepository,
  createPlatformRepository,
  MemoryRepository,
  PostgresRepository,
  PrivateIdeaBoardTemplateError,
  type PrivateIdeaBoardTemplatePolicy,
  type Repository,
} from "../src/index.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { summaryMember } from "./support/session-summary-conformance.js";

const day = 86_400_000;
const allowance = { participantLimit: 40, reportRetentionDays: 10 };
const policy: PrivateIdeaBoardTemplatePolicy = {
  communityMode: false,
  authorize: () => allowance,
};
const creating: PrivateIdeaBoardTemplatePolicy = {
  ...policy,
  authorize: (current) => {
    if (!current.sessionCreation) throw new PrivateIdeaBoardTemplateError("AUTHORING_UNAVAILABLE");
    return allowance;
  },
};

async function fixture(db: Repository, now = new Date(), withNotes = true) {
  const actor = await assistanceIdentity(db);
  const boards = createIdeaBoardRepository(db);
  const scope = { workspaceId: actor.workspaceId, actorId: actor.userId };
  const settings = IdeaBoardCreateSchema.parse({
    title: "Workshop design",
    description: "Review a prompt together",
    identityMode: "alias",
    moderationEnabled: false,
    voteBudget: 5,
    ideasVisible: true,
    windowDays: 2,
  });
  const notes = {
    language: "en-CA" as const,
    agenda: "Share the prompt",
    suggestedGroups: ["Options"],
    starterIdeas: ["Start with an example"],
  };
  const source = await boards.create(
    scope.workspaceId,
    randomUUID(),
    settings,
    randomUUID(),
    {
      participantLimit: 8,
      closesAt: new Date(+now + day).toISOString(),
      expiresAt: new Date(+now + 2 * day).toISOString(),
      ...(withNotes
        ? { facilitatorSetup: { source: "reviewed_brief", version: 1, ...notes } }
        : {}),
    },
    now,
  );
  const save = { ...scope, id: randomUUID(), sourceId: source.id, sourceRevision: source.revision };
  const use = {
    ...scope,
    id: save.id,
    requestId: randomUUID(),
    title: "Reviewed remix",
    description: "A new discussion",
    auditRequestId: "private-board-template-use",
  };
  return { actor, boards, source, scope, settings, notes, save, use };
}

function conformance(repository: () => Repository) {
  it("pins the reviewed revision and scopes immutable copies to author and workspace", async () => {
    const db = repository();
    const { actor, boards, source, scope, settings, notes, save, use } = await fixture(db);
    const preview = await boards.getPrivateIdeaBoardTemplateSource(scope, source.id, policy);
    expect(preview).toEqual({
      sourceRevision: 0,
      draft: {
        title: settings.title,
        description: settings.description,
        identityMode: "alias",
        moderationEnabled: false,
        voteBudget: 5,
        facilitatorNotes: notes,
      },
    });
    const results = await Promise.all([
      boards.savePrivateIdeaBoardTemplate(save, policy),
      boards.savePrivateIdeaBoardTemplate(save, policy),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(["created", "replayed"]);
    const [first] = results;
    expect(first!.template.draft).toEqual(preview.draft);
    first!.template.draft.facilitatorNotes!.starterIdeas.push("Changed in memory");
    await boards.updateSetup(
      scope.workspaceId,
      source.id,
      {
        title: "Edited source",
        description: "",
        notes: {
          agenda: notes.agenda,
          suggestedGroups: notes.suggestedGroups,
          starterIdeas: notes.starterIdeas,
        },
      },
      source.revision,
      randomUUID(),
      { actorId: scope.actorId, requestId: "setup-edit" },
      new Date(),
    );
    await expect(boards.savePrivateIdeaBoardTemplate(save, policy)).resolves.toMatchObject({
      status: "replayed",
      template: { draft: preview.draft },
    });
    await expect(
      boards.savePrivateIdeaBoardTemplate({ ...save, id: randomUUID() }, policy),
    ).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    await expect(
      boards.savePrivateIdeaBoardTemplate({ ...save, sourceRevision: 1 }, policy),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(boards.listPrivateIdeaBoardTemplates(scope)).resolves.toEqual([
      {
        id: save.id,
        title: settings.title,
        description: settings.description,
        createdAt: first!.template.createdAt,
      },
    ]);

    const editor = await assistanceIdentity(db);
    await summaryMember(db, actor, editor, "editor");
    const peerScope = { ...scope, actorId: editor.userId };
    await expect(boards.listPrivateIdeaBoardTemplates(peerScope)).resolves.toEqual([]);
    await expect(boards.getPrivateIdeaBoardTemplate(peerScope, save.id)).resolves.toBeNull();
    await expect(boards.deletePrivateIdeaBoardTemplate(peerScope, save.id)).resolves.toBe(false);
    await expect(
      boards.usePrivateIdeaBoardTemplate({ ...use, ...peerScope }, creating),
    ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
    await expect(
      boards.getPrivateIdeaBoardTemplateSource(
        { actorId: editor.userId, workspaceId: editor.workspaceId },
        source.id,
        policy,
      ),
    ).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    await db.updateWorkspaceMemberRole(scope.workspaceId, editor.userId, "viewer");
    await expect(boards.listPrivateIdeaBoardTemplates(peerScope)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(boards.getPrivateIdeaBoardTemplate(peerScope, save.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("snapshots a retained closed workshop and creates one new draft with fresh deadlines and settings", async () => {
    const db = repository();
    const { boards, source, scope, notes, save, use } = await fixture(db);
    const now = new Date();
    const guestHash = createHash("sha256").update(randomUUID()).digest("hex");
    await boards.hostCommand(
      scope.workspaceId,
      source.id,
      { type: "collect" },
      0,
      randomUUID(),
      now,
    );
    await boards.join(source.id, guestHash, "Guest nickname", now);
    const submitted = await boards.submitIdea(
      source.id,
      guestHash,
      "Participant's idea",
      randomUUID(),
      now,
    );
    const closed = await boards.hostCommand(
      scope.workspaceId,
      source.id,
      { type: "close" },
      submitted.board.revision,
      randomUUID(),
      now,
    );
    const pinned = { ...save, sourceRevision: closed.board.revision };
    const { template } = await boards.savePrivateIdeaBoardTemplate(pinned, policy);
    expect(template.draft).toEqual({
      title: source.title,
      description: source.description,
      identityMode: "alias",
      moderationEnabled: false,
      voteBudget: 5,
      facilitatorNotes: notes,
    });
    const attempts = await Promise.all([
      boards.usePrivateIdeaBoardTemplate(use, creating),
      boards.usePrivateIdeaBoardTemplate(use, creating),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual(["created", "replayed"]);
    const { boardId } = attempts[0]!;
    expect(attempts[1]!.boardId).toBe(boardId);
    expect(boardId).not.toBe(source.id);
    const draft = await boards.getHost(scope.workspaceId, boardId);
    expect(draft).toMatchObject({
      title: use.title,
      description: use.description,
      status: "draft",
      revision: 0,
      roundNumber: 1,
      identityMode: "alias",
      moderationEnabled: false,
      voteBudget: 5,
      ideasVisible: false,
      groups: [],
      ideas: [],
      facilitatorSetup: { source: "private_template", version: 1, ...notes },
    });
    expect(await boards.getViewer(scope.workspaceId, boardId)).not.toHaveProperty(
      "facilitatorSetup",
    );
    expect(Date.parse(draft.closesAt) - Date.parse(draft.createdAt)).toBe(7 * day);
    expect(Date.parse(draft.expiresAt) - Date.parse(draft.closesAt)).toBe(10 * day);
    const created = (await db.listAuditEvents(scope.workspaceId, null, 100)).filter(
      ({ action }) => action === "idea_board.created",
    );
    expect(created).toMatchObject([
      {
        targetId: boardId,
        requestId: use.auditRequestId,
        metadata: { source: "private_idea_board_template" },
      },
    ]);
    await db.updateOperationalFeatures({ sessionCreation: false }, "pause-board-creation");
    try {
      await expect(boards.listPrivateIdeaBoardTemplates(scope)).resolves.toHaveLength(1);
      await expect(
        boards.usePrivateIdeaBoardTemplate({ ...use, requestId: randomUUID() }, creating),
      ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
      await expect(boards.deletePrivateIdeaBoardTemplate(scope, save.id)).resolves.toBe(true);
      await expect(boards.getPrivateIdeaBoardTemplate(scope, save.id)).resolves.toBeNull();
      await expect(boards.savePrivateIdeaBoardTemplate(pinned, policy)).rejects.toMatchObject({
        code: "TEMPLATE_UNAVAILABLE",
      });
      await expect(boards.usePrivateIdeaBoardTemplate(use, creating)).resolves.toEqual({
        status: "replayed",
        boardId,
      });
      await expect(
        boards.usePrivateIdeaBoardTemplate({ ...use, title: "Changed request" }, creating),
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      await boards.delete(scope.workspaceId, boardId);
      await expect(boards.usePrivateIdeaBoardTemplate(use, creating)).rejects.toMatchObject({
        code: "IMPORT_TARGET_UNAVAILABLE",
      });
      await expect(boards.list(scope.workspaceId)).resolves.toHaveLength(1);
    } finally {
      await db.updateOperationalFeatures({ sessionCreation: true }, "resume-board-creation");
    }
  });

  it("requires retention on fresh snapshots and keeps a saved snapshot independent of its source", async () => {
    const { boards, source, scope, save } = await fixture(
      repository(),
      new Date(Date.now() - 3 * day),
    );
    await expect(
      boards.getPrivateIdeaBoardTemplateSource(scope, source.id, policy),
    ).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    await expect(boards.savePrivateIdeaBoardTemplate(save, policy)).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
    });

    const live = await fixture(repository(), new Date(), false);
    await live.boards.savePrivateIdeaBoardTemplate(live.save, policy);
    await live.boards.delete(live.scope.workspaceId, live.source.id);
    const { boardId } = await live.boards.usePrivateIdeaBoardTemplate(live.use, creating);
    expect((await live.boards.getHost(live.scope.workspaceId, boardId)).facilitatorSetup).toEqual({
      source: "private_template",
      version: 1,
      agenda: "",
      suggestedGroups: [],
      starterIdeas: [],
    });
  });

  it("caps active templates atomically per author and workspace", async () => {
    const { boards, scope, save } = await fixture(repository());
    for (let index = 0; index < 99; index++)
      await boards.savePrivateIdeaBoardTemplate({ ...save, id: randomUUID() }, policy);
    const results = await Promise.allSettled([
      boards.savePrivateIdeaBoardTemplate(save, policy),
      boards.savePrivateIdeaBoardTemplate({ ...save, id: randomUUID() }, policy),
    ]);
    const [created, denied] = [
      results.find((result) => result.status === "fulfilled"),
      results.find((result) => result.status === "rejected"),
    ];
    expect(denied?.reason).toMatchObject({ code: "TEMPLATE_LIMIT" });
    await expect(boards.listPrivateIdeaBoardTemplates(scope)).resolves.toHaveLength(100);
    await boards.deletePrivateIdeaBoardTemplate(scope, created!.value.template.id);
    await expect(
      boards.savePrivateIdeaBoardTemplate({ ...save, id: randomUUID() }, policy),
    ).resolves.toMatchObject({ status: "created" });
  });

  it("rechecks editor and active organization access before receipt lookup", async () => {
    const db = repository();
    const { actor, boards, scope, save, use } = await fixture(db);
    const editor = await assistanceIdentity(db);
    await summaryMember(db, actor, editor, "editor");
    const editorScope = { ...scope, actorId: editor.userId };
    const editorUse = { ...use, ...editorScope };
    await boards.savePrivateIdeaBoardTemplate({ ...save, ...editorScope }, policy);
    await boards.usePrivateIdeaBoardTemplate(editorUse, creating);
    await db.updateWorkspaceMemberRole(scope.workspaceId, editor.userId, "viewer");
    await expect(boards.usePrivateIdeaBoardTemplate(editorUse, creating)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await db.updateWorkspaceMemberRole(scope.workspaceId, editor.userId, "editor");
    const platform = createPlatformRepository(db);
    const org = (await platform.getOrganizationForWorkspace(scope.workspaceId))!;
    await platform.updateOrganizationStatus(org.id, "suspended");
    await expect(boards.usePrivateIdeaBoardTemplate(editorUse, creating)).rejects.toMatchObject({
      code: "AUTHORING_UNAVAILABLE",
    });
    await expect(boards.listPrivateIdeaBoardTemplates(editorScope)).rejects.toMatchObject({
      code: "AUTHORING_UNAVAILABLE",
    });
  });

  it("uses current Board availability and plan while preserving an accepted retry", async () => {
    const db = repository();
    const { boards, scope, save, use } = await fixture(db);
    const platform = createPlatformRepository(db);
    const before = await platform.getFeaturePolicy();
    const currentPolicy: PrivateIdeaBoardTemplatePolicy = {
      communityMode: false,
      authorize: ({ plan, rules }) => {
        if (!rules.ideaBoards?.enabled || !rules.ideaBoards.plans.includes(plan))
          throw new PrivateIdeaBoardTemplateError("AUTHORING_UNAVAILABLE");
        return { ...allowance, participantLimit: plan === "team" ? 120 : 25 };
      },
    };
    const permitted = await platform.saveFeaturePolicy({
      expectedRevision: before?.revision ?? 0,
      features: { ...before?.features, ideaBoards: { enabled: true, plans: ["team"] } },
    });
    await expect(
      boards.getPrivateIdeaBoardTemplateSource(scope, save.sourceId, currentPolicy),
    ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
    await db.setPlan(scope.workspaceId, "team");
    await boards.savePrivateIdeaBoardTemplate(save, currentPolicy);
    const created = await boards.usePrivateIdeaBoardTemplate(use, currentPolicy);
    await expect(boards.getHost(scope.workspaceId, created.boardId)).resolves.toMatchObject({
      participantLimit: 120,
    });
    const denied = await platform.saveFeaturePolicy({
      expectedRevision: permitted.revision,
      features: { ...before?.features, ideaBoards: { enabled: false, plans: [] } },
    });
    try {
      await expect(
        boards.usePrivateIdeaBoardTemplate({ ...use, requestId: randomUUID() }, currentPolicy),
      ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
      await expect(boards.usePrivateIdeaBoardTemplate(use, currentPolicy)).resolves.toEqual({
        status: "replayed",
        boardId: created.boardId,
      });
    } finally {
      await platform.saveFeaturePolicy({
        expectedRevision: denied.revision,
        features: before?.features ?? {},
      });
    }
  });
}

describe("private Idea Board templates in memory", () => {
  conformance(() => new MemoryRepository());

  it("discards the staged Board, receipt and audit when membership changes during the audit", async () => {
    const db = new MemoryRepository();
    const { actor, boards, scope, save, use } = await fixture(db);
    const editor = await assistanceIdentity(db);
    await summaryMember(db, actor, editor, "editor");
    const editorScope = { ...scope, actorId: editor.userId };
    const editorUse = { ...use, ...editorScope };
    await boards.savePrivateIdeaBoardTemplate({ ...save, ...editorScope }, policy);
    const recordAudit = db.recordAudit.bind(db);
    vi.spyOn(db, "recordAudit").mockImplementationOnce(async (...args) => {
      await db.updateWorkspaceMemberRole(scope.workspaceId, editor.userId, "viewer");
      return recordAudit(...args);
    });
    await expect(boards.usePrivateIdeaBoardTemplate(editorUse, creating)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(boards.list(scope.workspaceId)).resolves.toHaveLength(1);
    await expect(boards.listPrivateIdeaBoardTemplates(editorScope)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(
      (await db.listAuditEvents(scope.workspaceId, null, 100)).filter(
        ({ action }) => action === "idea_board.created",
      ),
    ).toHaveLength(0);
    await db.updateWorkspaceMemberRole(scope.workspaceId, editor.userId, "editor");
    await expect(boards.usePrivateIdeaBoardTemplate(editorUse, creating)).resolves.toMatchObject({
      status: "created",
    });
  });

  it("rejects an expired receipt target without creating another draft", async () => {
    const { boards, scope, save, use } = await fixture(new MemoryRepository());
    await boards.savePrivateIdeaBoardTemplate(save, policy);
    const result = await boards.usePrivateIdeaBoardTemplate(use, creating);
    const target = await boards.getHost(scope.workspaceId, result.boardId);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(target.expiresAt));
      await expect(boards.usePrivateIdeaBoardTemplate(use, creating)).rejects.toMatchObject({
        code: "IMPORT_TARGET_UNAVAILABLE",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))(
  "private Idea Board templates under restricted PostgreSQL",
  () => {
    const database = `idea_templates_${randomUUID().replaceAll("-", "")}`;
    let created = false;
    let repository: PostgresRepository;
    let admin: PostgresRepository;

    beforeAll(async () => {
      await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
      const cluster = new PostgresRepository(adminUrl!);
      try {
        await cluster.pool.query(`CREATE DATABASE "${database}"`);
        created = true;
      } finally {
        await cluster.close();
      }
      const adminTestUrl = new URL(adminUrl!);
      const runtimeTestUrl = new URL(runtimeUrl!);
      adminTestUrl.pathname = runtimeTestUrl.pathname = `/${database}`;
      admin = new PostgresRepository(adminTestUrl.toString());
      await admin.migrate();
      repository = new PostgresRepository(runtimeTestUrl.toString());
      await repository.initialize();
      assertRestrictedRuntimeDatabasePrincipal(await repository.inspectRuntimeDatabasePrincipal());
    }, 60_000);

    afterAll(async () => {
      await repository?.close();
      await admin?.close();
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

    it("rejects a save pinned to the source revision before a concurrent write commits", async () => {
      const { boards, scope, save } = await fixture(repository);
      await expect(
        boards.getPrivateIdeaBoardTemplateSource(scope, save.sourceId, policy),
      ).resolves.toMatchObject({ sourceRevision: 0 });
      const writer = await admin.pool.connect();
      try {
        await writer.query("BEGIN");
        await writer.query(
          "UPDATE idea_boards SET data = jsonb_set(data,'{revision}','1') WHERE id = $1",
          [save.sourceId],
        );
        const attempt = expect(
          boards.savePrivateIdeaBoardTemplate(save, policy),
        ).rejects.toMatchObject({
          code: "SOURCE_CHANGED",
        });
        await writer.query("COMMIT");
        await attempt;
      } finally {
        await writer.query("ROLLBACK");
        writer.release();
      }
      await expect(boards.listPrivateIdeaBoardTemplates(scope)).resolves.toEqual([]);
    });

    it("enforces SQL actor, workspace and immutable snapshot scope, and erases the author without deleting the target", async () => {
      const { actor, boards, scope, save, use } = await fixture(repository);
      const editor = await assistanceIdentity(repository);
      await summaryMember(repository, actor, editor, "editor");
      const editorSave = { ...save, actorId: editor.userId };
      await boards.savePrivateIdeaBoardTemplate(editorSave, policy);
      await boards.savePrivateIdeaBoardTemplate(save, policy);
      const { boardId } = await boards.usePrivateIdeaBoardTemplate(
        { ...use, actorId: editor.userId },
        creating,
      );
      const client = await repository.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)",
          [scope.workspaceId, scope.actorId],
        );
        expect((await client.query("SELECT id FROM private_idea_board_templates")).rows).toEqual([
          { id: save.id },
        ]);
        expect(
          (await client.query("SELECT board_id FROM private_idea_board_template_uses")).rows,
        ).toEqual([]);
        await expect(
          client.query("UPDATE private_idea_board_templates SET draft = draft || $1::jsonb", [
            { title: "Replacement" },
          ]),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      await repository.deleteUserIdentity(editor.userId);
      const erasure = await admin.pool.query(
        `SELECT (SELECT count(*)::int FROM private_idea_board_templates WHERE actor_id = $1) AS templates,
         (SELECT count(*)::int FROM private_idea_board_template_uses WHERE actor_id = $1) AS receipts`,
        [editor.userId],
      );
      expect(erasure.rows).toEqual([{ templates: 0, receipts: 0 }]);
      await expect(boards.getHost(scope.workspaceId, boardId)).resolves.toMatchObject({
        status: "draft",
      });
      await expect(boards.getPrivateIdeaBoardTemplate(scope, save.id)).resolves.toMatchObject({
        id: save.id,
      });
    });
  },
);
