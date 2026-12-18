import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { privatePresentationTemplateLimit } from "@openround/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MemoryRepository,
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  type Repository,
} from "../src/index.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import { presentationCreationFixture } from "./support/presentation-creation-conformance.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { summaryMember } from "./support/session-summary-conformance.js";

async function fixture(repository: Repository) {
  const f = await presentationCreationFixture(repository);
  const record = f.record();
  const block = record.draft.blocks[0]!;
  if (block.kind !== "content" || !block.scene) throw new Error("Expected a native content slide");
  block.speakerNotes = "Creator-only cue";
  for (const node of block.scene.nodes)
    if (node.type === "text")
      node.text = node.role === "title" ? "Opening slide" : "Topic overview";
  const source = await f.presentations.createPresentation(record);
  const scope = { workspaceId: f.actor.workspaceId, actorId: f.actor.userId };
  const save = { ...scope, id: randomUUID(), sourceId: source.id, sourceRevision: 0 };
  const use = {
    ...scope,
    id: save.id,
    requestId: randomUUID(),
    title: "A new deck",
    description: "",
  };
  return { ...f, source, scope, save, use };
}

function conformance(repository: () => Repository) {
  it("snapshots the checked draft revision and scopes saves, reads, and removals to the owner", async () => {
    const db = repository();
    const { actor, presentations, source, scope, save } = await fixture(db);
    const first = await presentations.savePrivatePresentationTemplate(save);
    expect(first).toMatchObject({
      status: "created",
      template: {
        id: save.id,
        title: source.title,
        description: source.description,
        blockCount: 1,
      },
    });
    expect(JSON.stringify(first.template.draft)).not.toContain("Creator-only cue");
    expect(JSON.stringify(first.template.draft)).toContain("Topic overview");
    first.template.draft.title = "Local change";
    const updated = await presentations.updatePresentationDraft({
      workspaceId: scope.workspaceId,
      presentationId: source.id,
      draft: { ...source.draft, title: "Edited source" },
      expectedRevision: 0,
      mutationId: randomUUID(),
      editorId: scope.actorId,
      draftHash: "a".repeat(64),
    });
    expect(updated?.draftRevision).toBe(1);
    await expect(presentations.savePrivatePresentationTemplate(save, false)).resolves.toMatchObject(
      {
        status: "duplicate",
        template: { title: source.title, draft: { title: source.title } },
      },
    );
    await expect(
      presentations.savePrivatePresentationTemplate({ ...save, id: randomUUID() }),
    ).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    await expect(
      presentations.savePrivatePresentationTemplate(
        { ...save, sourceRevision: 1, id: randomUUID() },
        false,
      ),
    ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
    await expect(
      presentations.savePrivatePresentationTemplate({ ...save, sourceRevision: 1 }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    const summaries = await presentations.listPrivatePresentationTemplates(scope);
    expect(summaries).toEqual([
      {
        id: save.id,
        title: source.title,
        description: source.description,
        blockCount: 1,
        createdAt: first.template.createdAt,
      },
    ]);

    const peer = await assistanceIdentity(db);
    await summaryMember(db, actor, peer, "editor");
    const peerScope = { ...scope, actorId: peer.userId };
    await expect(presentations.listPrivatePresentationTemplates(peerScope)).resolves.toEqual([]);
    await expect(
      presentations.getPrivatePresentationTemplate(peerScope, save.id),
    ).resolves.toBeNull();
    await expect(presentations.deletePrivatePresentationTemplate(peerScope, save.id)).resolves.toBe(
      false,
    );
    await expect(
      presentations.getPrivatePresentationTemplate(
        { workspaceId: peer.workspaceId, actorId: peer.userId },
        save.id,
      ),
    ).resolves.toBeNull();
    await db.updateWorkspaceMemberRole(scope.workspaceId, peer.userId, "viewer");
    await expect(presentations.listPrivatePresentationTemplates(peerScope)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("creates one independent draft with an exact receipt that survives template removal", async () => {
    const db = repository();
    const { presentations, scope, source, save, use: intent } = await fixture(db);
    const use = { ...intent, auditRequestId: "first-http-request" };
    await presentations.savePrivatePresentationTemplate(save);
    await presentations.archivePresentation(scope.workspaceId, source.id, true);
    await expect(
      presentations.savePrivatePresentationTemplate({ ...save, id: randomUUID() }),
    ).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    await expect(presentations.usePrivatePresentationTemplate(use, false)).rejects.toMatchObject({
      code: "AUTHORING_UNAVAILABLE",
    });
    const attempts = await Promise.all(
      Array.from({ length: 4 }, () => presentations.usePrivatePresentationTemplate(use)),
    );
    expect(attempts.filter(({ status }) => status === "created")).toHaveLength(1);
    const targetId = attempts[0]!.presentationId;
    expect(new Set(attempts.map(({ presentationId }) => presentationId))).toEqual(
      new Set([targetId]),
    );
    expect(targetId).not.toBe(source.id);
    const other = await fixture(db);
    const unrelatedUse = { ...other.use, requestId: use.requestId };
    await expect(presentations.usePrivatePresentationTemplate(unrelatedUse)).rejects.toMatchObject({
      code: "TEMPLATE_UNAVAILABLE",
    });
    await presentations.savePrivatePresentationTemplate(other.save);
    await expect(presentations.usePrivatePresentationTemplate(unrelatedUse)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    await expect(presentations.listPresentations(other.scope.workspaceId)).resolves.toEqual([
      expect.objectContaining({ id: other.source.id }),
    ]);
    await expect(presentations.getPresentation(scope.workspaceId, targetId)).resolves.toMatchObject(
      {
        id: targetId,
        title: use.title,
        description: use.description,
        status: "draft",
        draftRevision: 0,
        currentVersionId: null,
        publishedDraftRevision: null,
        folderId: null,
        draft: { title: use.title, description: use.description },
      },
    );
    expect(await presentations.listPresentationHistory(scope.workspaceId, targetId)).toHaveLength(
      1,
    );
    await expect(presentations.deletePrivatePresentationTemplate(scope, save.id)).resolves.toBe(
      true,
    );
    await expect(presentations.deletePrivatePresentationTemplate(scope, save.id)).resolves.toBe(
      false,
    );
    await expect(presentations.getPrivatePresentationTemplate(scope, save.id)).resolves.toBeNull();
    await expect(presentations.savePrivatePresentationTemplate(save)).rejects.toMatchObject({
      code: "TEMPLATE_UNAVAILABLE",
    });
    await expect(
      presentations.usePrivatePresentationTemplate({ ...use, requestId: randomUUID() }),
    ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
    await expect(
      presentations.usePrivatePresentationTemplate({ ...use, title: "Different" }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await presentations.archivePresentation(scope.workspaceId, targetId, true);
    await expect(
      presentations.usePrivatePresentationTemplate(
        { ...use, auditRequestId: "retry-http-request" },
        false,
      ),
    ).resolves.toEqual({ status: "duplicate", presentationId: targetId });
    expect(await presentations.deletePresentation(scope.workspaceId, targetId)).toBe("deleted");
    await expect(presentations.usePrivatePresentationTemplate(use)).rejects.toMatchObject({
      code: "IMPORT_TARGET_UNAVAILABLE",
    });
    expect(
      (await db.listAuditEvents(scope.workspaceId, null, 30)).filter(
        ({ action }) => action === "presentation.create",
      ),
    ).toEqual([
      {
        ...scope,
        id: expect.any(String),
        action: "presentation.create",
        targetType: "presentation",
        targetId,
        requestId: use.auditRequestId,
        metadata: { source: "private_presentation_template" },
        createdAt: expect.any(Date),
      },
    ]);
  });
  it("requires current authoring authority for private snapshot access and receipt recovery", async () => {
    const db = repository();
    const { actor, presentations, scope, save, use } = await fixture(db);
    const platform = createPlatformRepository(db);
    const organization = (await platform.getOrganizationForWorkspace(scope.workspaceId))!;
    const peer = await assistanceIdentity(db);
    await summaryMember(db, actor, peer, "editor");
    const editorScope = { ...scope, actorId: peer.userId };
    await presentations.savePrivatePresentationTemplate({ ...save, ...editorScope });
    const copy = await presentations.usePrivatePresentationTemplate({ ...use, ...editorScope });

    await platform.updateWorkspaceStatus(scope.workspaceId, "suspended");
    await expect(
      presentations.getPrivatePresentationTemplate(editorScope, save.id),
    ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
    await platform.updateWorkspaceStatus(scope.workspaceId, "active");
    await platform.updateOrganizationStatus(organization.id, "suspended");
    await expect(
      presentations.usePrivatePresentationTemplate({ ...use, ...editorScope }),
    ).rejects.toMatchObject({ code: "AUTHORING_UNAVAILABLE" });
    await platform.updateOrganizationStatus(organization.id, "active");

    await db.updateWorkspaceMemberRole(scope.workspaceId, peer.userId, "viewer");
    await expect(
      presentations.usePrivatePresentationTemplate({ ...use, ...editorScope }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await db.updateWorkspaceMemberRole(scope.workspaceId, peer.userId, "editor");
    await expect(
      presentations.usePrivatePresentationTemplate({ ...use, ...editorScope }),
    ).resolves.toEqual({ ...copy, status: "duplicate" });
    await expect(presentations.usePrivatePresentationTemplate(use)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
  });

  it("enforces the collection cap under concurrent saves and releases space on removal", async () => {
    const { presentations, scope, save } = await fixture(repository());
    const inputs = Array.from({ length: privatePresentationTemplateLimit + 1 }, () => ({
      ...save,
      id: randomUUID(),
    }));
    const results = await Promise.allSettled(
      inputs.map((input) => presentations.savePrivatePresentationTemplate(input)),
    );
    const active = await presentations.listPrivatePresentationTemplates(scope);
    expect(active).toHaveLength(privatePresentationTemplateLimit);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      privatePresentationTemplateLimit,
    );
    const deniedIndex = results.findIndex(({ status }) => status === "rejected");
    expect(results[deniedIndex]).toMatchObject({ reason: { code: "TEMPLATE_LIMIT" } });
    await presentations.deletePrivatePresentationTemplate(scope, active[0]!.id);
    await expect(
      presentations.savePrivatePresentationTemplate(inputs[deniedIndex]!),
    ).resolves.toMatchObject({ status: "created" });
  }, 20_000);
}

describe("Private Presentation templates in memory", () => {
  conformance(() => new MemoryRepository());

  it("blocks template writes while account erasure is waiting on another lifecycle extension", async () => {
    const db = new MemoryRepository();
    const { actor, presentations, scope, save } = await fixture(db);
    const other = await fixture(db);
    await summaryMember(db, actor, other.actor, "editor");
    await summaryMember(db, other.actor, actor, "editor");
    let started!: () => void;
    let release!: () => void;
    const deleting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const blocker = new Promise<void>((resolve) => {
      release = resolve;
    });
    db.getOrCreateLifecycleExtension("test-template-erasure", () => ({
      exportAccount: () => ({}),
      deleteAccount: () => {
        started();
        return blocker;
      },
    }));

    const erasure = db.deleteAccount(scope.actorId);
    await deleting;
    try {
      await expect(
        presentations.savePrivatePresentationTemplate({
          ...other.save,
          actorId: scope.actorId,
        }),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(
        presentations.savePrivatePresentationTemplate({
          ...save,
          actorId: other.actor.userId,
        }),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    } finally {
      release();
      await erasure;
    }
  });
});

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))("Private Presentation templates in PostgreSQL", () => {
  const database = `presentation_templates_${randomUUID().replaceAll("-", "")}`;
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

  it("rolls back the draft, receipt, and audit event together when audit recording fails", async () => {
    const { presentations, scope, source, save, use } = await fixture(repository);
    await presentations.savePrivatePresentationTemplate(save);
    const insertAuditEvent = repository.insertAuditEvent.bind(repository);
    const write = vi
      .spyOn(repository, "insertAuditEvent")
      .mockImplementationOnce(async (...args) => {
        await insertAuditEvent(...args);
        throw new Error("Audit write failed");
      });
    try {
      await expect(presentations.usePrivatePresentationTemplate(use)).rejects.toThrow(
        "Audit write failed",
      );
    } finally {
      write.mockRestore();
    }
    expect((await presentations.listPresentations(scope.workspaceId)).map(({ id }) => id)).toEqual([
      source.id,
    ]);
    expect(
      (await repository.listAuditEvents(scope.workspaceId, null, 30)).filter(
        ({ action }) => action === "presentation.create",
      ),
    ).toEqual([]);
    await expect(presentations.usePrivatePresentationTemplate(use, false)).rejects.toMatchObject({
      code: "AUTHORING_UNAVAILABLE",
    });
    const { status, presentationId } = await presentations.usePrivatePresentationTemplate(use);
    expect(status).toBe("created");
    expect(
      (await repository.listAuditEvents(scope.workspaceId, null, 30)).filter(
        ({ action }) => action === "presentation.create",
      ),
    ).toMatchObject([{ targetId: presentationId, requestId: use.requestId }]);
  });

  it("restricts raw runtime access and erases deleted identities and workspaces", async () => {
    const { actor, presentations, scope, save } = await fixture(repository);
    const peer = await assistanceIdentity(repository);
    await summaryMember(repository, actor, peer, "editor");
    const peerSave = { ...save, actorId: peer.userId, id: randomUUID() };
    await presentations.savePrivatePresentationTemplate(save);
    await presentations.savePrivatePresentationTemplate(peerSave);
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [scope.workspaceId]);
      expect((await client.query("SELECT id FROM private_presentation_templates")).rows).toEqual(
        [],
      );
      await client.query("SELECT set_config('app.user_id',$1,true)", [scope.actorId]);
      expect((await client.query("SELECT id FROM private_presentation_templates")).rows).toEqual([
        { id: save.id },
      ]);
      await client.query("SAVEPOINT verify_snapshot_immutability");
      await expect(
        client.query("UPDATE private_presentation_templates SET draft=draft WHERE id=$1", [
          save.id,
        ]),
      ).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK TO SAVEPOINT verify_snapshot_immutability");
      await expect(
        client.query(
          "UPDATE private_presentation_templates SET draft = NULL, request_hash = $2 WHERE id = $1",
          [save.id, "b".repeat(64)],
        ),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }

    await presentations.deletePrivatePresentationTemplate(scope, save.id);
    const rows = () =>
      administrator.pool.query(
        "SELECT id, draft FROM private_presentation_templates WHERE workspace_id=$1 ORDER BY id",
        [scope.workspaceId],
      );
    expect((await rows()).rows).toContainEqual({ id: save.id, draft: null });
    await repository.deleteUserIdentity(peer.userId);
    expect((await rows()).rows).toEqual([{ id: save.id, draft: null }]);
    await repository.deleteAccount(scope.actorId);
    expect((await rows()).rows).toEqual([]);
  });

  it("checks the source revision after waiting for a concurrent edit", async () => {
    const { presentations, scope, source, save } = await fixture(repository);
    const blocker = await administrator.pool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "UPDATE presentations SET draft_revision = 1 WHERE workspace_id=$1 AND id=$2",
        [scope.workspaceId, source.id],
      );
      pending = presentations.savePrivatePresentationTemplate(save);
      const rejected = expect(pending).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
      let waiting = false;
      for (let index = 0; index < 100 && !waiting; index++) {
        const result = await administrator.pool.query(
          `SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock'
           AND query LIKE '%FROM presentations%status <> ''archived'' FOR SHARE%'`,
          [database],
        );
        waiting = result.rows.length > 0;
        if (!waiting) await delay(10);
      }
      expect(waiting).toBe(true);
      await blocker.query("COMMIT");
      await rejected;
      await expect(presentations.listPrivatePresentationTemplates(scope)).resolves.toEqual([]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });
});
