import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QuizDraft } from "@openround/contracts";
import {
  MemoryRepository,
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  projectPrivateRoundTemplateSeed,
  type Repository,
} from "../src/index.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { starterCopyFixture } from "./support/starter-copy-conformance.js";
import { summaryMember } from "./support/session-summary-conformance.js";

describe("Private Round template projections", () => {
  const scope = {
    workspaceId: "28eb93c2-ecd8-47f6-bc1e-a5f954aeaf14",
    actorId: "01d2fe86-c25e-4f85-a484-b41c22a0dff9",
  };
  const id = "55b59030-7c59-4eff-a05b-62eea5a14480";
  const draft = {
    title: "Fraction strips",
    description: "Private description",
    experiencePreset: { id: "studio", version: 1 },
  } as const;
  const settings = { timeLimitSeconds: 30, basePoints: 100, confidence: "off" } as const;
  const select = (choiceCount: number, purpose?: "practice" | "diagnostic") => ({
    ...settings,
    id: randomUUID(),
    type: "single_select" as const,
    purpose,
    prompt: "Private question",
    explanation: "Private rationale",
    conceptKeys: ["private.concept"],
    mediaId: randomUUID(),
    mediaAlt: "Private imagery",
    choices: Array.from({ length: choiceCount }, (_, index) => ({
      id: randomUUID(),
      label: `Private choice ${index}`,
      isCorrect: index === 0,
      feedback: "Private feedback",
    })),
  });
  const project = (
    questions: QuizDraft["questions"],
    mode: "structure" | "style" | "both" = "both",
  ) => projectPrivateRoundTemplateSeed(scope, { id, mode }, { ...draft, questions });
  const recheck = { ...select(3), delivery: "recheck" } as const;
  const diagnostic = { ...select(3, "diagnostic"), linkedRecheckQuestionId: recheck.id };

  it("keeps existing three-choice linked and style-only pins", () => {
    const questions = [diagnostic, recheck];
    const structure = [
      { ...settings, purpose: "diagnostic" },
      { ...settings, purpose: "practice" },
    ];
    expect(project(questions, "structure")).toEqual({
      ref: {
        id,
        mode: "structure",
        digest: "cd5fb9e50d741ed1ffd8e4bfae161c59e5a27291c748df97302a84a634209fc9",
      },
      title: draft.title,
      structure,
    });
    expect(project(questions, "style")).toEqual({
      ref: {
        id,
        mode: "style",
        digest: "d4f99654354217e8afa6d432d9e15a6ed54e978fc7eeae0db871c39d2e53a913",
      },
      title: draft.title,
      experiencePreset: draft.experiencePreset,
    });
    expect(project(questions)).toEqual({
      ref: {
        id,
        mode: "both",
        digest: "0cc5d90fe05a0a54c810a304aec9af04d79579daad20300387c4ad8b90313504",
      },
      title: draft.title,
      structure,
      experiencePreset: draft.experiencePreset,
    });
  });

  it("projects one through four standalone checkpoints with only design settings", () => {
    const questions = [
      select(2),
      select(3, "practice"),
      select(4, "diagnostic"),
      select(2, "practice"),
    ];
    const structure = [
      { ...settings, purpose: "diagnostic", delivery: "main", choiceCount: 2 },
      { ...settings, purpose: "practice", delivery: "main" },
      { ...settings, purpose: "diagnostic", delivery: "main", choiceCount: 4 },
      { ...settings, purpose: "practice", delivery: "main", choiceCount: 2 },
    ];
    for (const length of [1, 2, 3, 4]) {
      expect(project(questions.slice(0, length))).toEqual({
        ref: { id, mode: "both", digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
        title: draft.title,
        structure: structure.slice(0, length),
        experiencePreset: draft.experiencePreset,
      });
    }
  });

  it("projects nondefault choice counts without changing the linked delivery shape", () => {
    expect(
      project([
        select(3),
        { ...diagnostic, choices: select(2).choices },
        { ...recheck, choices: select(4).choices },
      ])?.structure,
    ).toEqual([
      { ...settings, purpose: "practice" },
      { ...settings, purpose: "diagnostic", choiceCount: 2 },
      { ...settings, purpose: "practice", choiceCount: 4 },
    ]);
  });

  it("rejects unsupported structures while preserving style", () => {
    for (const questions of [
      [],
      Array.from({ length: 5 }, () => select(3)),
      [select(5)],
      [{ ...select(3), type: "multi_select" }],
      [{ ...select(3), purpose: "opinion" }],
      [{ ...select(3), basePoints: 0 }],
      [diagnostic],
      [select(3), recheck],
      [select(3, "diagnostic"), diagnostic, recheck],
      [diagnostic, recheck, select(3)],
      [diagnostic, diagnostic, recheck],
    ] satisfies QuizDraft["questions"][]) {
      expect(project(questions)).toBeNull();
      expect(project(questions, "structure")).toBeNull();
      expect(project(questions, "style")?.experiencePreset).toEqual(draft.experiencePreset);
    }
  });
});

async function fixture(repository: Repository) {
  const { actor, record } = await starterCopyFixture(repository);
  const mediaId = randomUUID();
  await repository.createMediaAsset({
    id: mediaId,
    workspaceId: actor.workspaceId,
    objectKey: `media/${actor.workspaceId}/${mediaId}.png`,
    mimeType: "image/png",
    sizeBytes: 20,
    scanStatus: "clean",
    altText: "Private source diagram",
    createdAt: new Date(),
  });
  const candidate = record();
  candidate.draft.questions = [
    {
      id: randomUUID(),
      type: "numeric",
      prompt: "How many checks are needed?",
      correctValue: "2",
      tolerance: "0",
      unit: null,
      timeLimitSeconds: 20,
      basePoints: 1000,
      explanation: "",
      mediaId,
      mediaAlt: "Private source diagram",
      sourceCitations: [
        {
          sourceName: "Private source",
          sourceDigest: "a".repeat(64),
          locator: "page 1",
          excerpt: "Private evidence",
        },
      ],
    },
  ];
  const source = await repository.createQuiz(candidate);
  const scope = { actorId: actor.userId, workspaceId: actor.workspaceId };
  const save = { ...scope, id: randomUUID(), sourceRoundId: source.id, sourceDraftRevision: 0 };
  return { actor, scope, source, save, record, mediaId };
}

function conformance(repository: () => Repository) {
  it("serializes save, pins a projected snapshot and recovers after source changes", async () => {
    const db = repository();
    const { scope, save, source, mediaId } = await fixture(db);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => db.savePrivateRoundTemplate(save)),
    );
    expect(results.filter(({ status }) => status === "created")).toHaveLength(1);
    expect(await db.listPrivateRoundTemplates(scope)).toEqual([
      {
        id: save.id,
        title: source.title,
        description: source.description,
        createdAt: results[0]!.template.createdAt,
        questionCount: 1,
      },
    ]);
    const stored = await db.getPrivateRoundTemplate(scope, save.id);
    expect(stored?.draft.questions[0]).toMatchObject({
      id: source.draft.questions[0]!.id,
      prompt: "How many checks are needed?",
      correctValue: "2",
      mediaId: null,
      mediaAlt: null,
    });
    expect(stored?.draft.questions[0]).not.toHaveProperty("sourceCitations");

    await db.updateQuiz(scope.workspaceId, source.id, { ...source.draft, title: "Later revision" });
    await expect(db.savePrivateRoundTemplate({ ...save, id: randomUUID() })).rejects.toMatchObject({
      code: "SOURCE_CHANGED",
    });
    await expect(
      db.savePrivateRoundTemplate({ ...save, sourceDraftRevision: 1 }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await db.archiveQuiz(scope.workspaceId, source.id, true);
    await expect(db.savePrivateRoundTemplate({ ...save, id: randomUUID() })).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
    });

    expect(await db.deleteQuiz(scope.workspaceId, source.id)).toBe("deleted");
    expect(await db.listMediaReferences(scope.workspaceId, mediaId)).toEqual([]);
    expect(await db.getMediaAsset(scope.workspaceId, mediaId)).toMatchObject({
      id: mediaId,
      scanStatus: "clean",
    });
    expect(await db.savePrivateRoundTemplate(save)).toEqual({
      status: "duplicate",
      template: stored,
    });
  });

  it("isolates owners and workspaces and enforces current authoring permissions", async () => {
    const db = repository();
    const { actor, scope, save } = await fixture(db);
    const peer = await assistanceIdentity(db);
    await summaryMember(db, actor, peer, "editor");
    await summaryMember(db, peer, actor, "editor");
    await db.savePrivateRoundTemplate(save);
    const peerScope = { workspaceId: scope.workspaceId, actorId: peer.userId };
    const otherScope = { ...scope, workspaceId: peer.workspaceId };
    for (const foreignScope of [peerScope, otherScope]) {
      expect(await db.getPrivateRoundTemplate(foreignScope, save.id)).toBeNull();
      expect(await db.listPrivateRoundTemplates(foreignScope)).toEqual([]);
      expect(await db.deletePrivateRoundTemplate(foreignScope, save.id)).toBe(false);
    }
    await expect(db.savePrivateRoundTemplate({ ...save, ...otherScope })).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
    });

    const ownSave = { ...save, ...peerScope, id: randomUUID() };
    await db.savePrivateRoundTemplate(ownSave);
    await db.updateWorkspaceMemberRole(scope.workspaceId, peer.userId, "viewer");
    await expect(db.getPrivateRoundTemplate(peerScope, ownSave.id)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(db.savePrivateRoundTemplate(ownSave)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await db.removeWorkspaceMember(scope.workspaceId, peer.userId);
    await expect(db.listPrivateRoundTemplates(peerScope)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await db.claimWorkspaceMediaDeletion(scope.workspaceId);
    await expect(db.deletePrivateRoundTemplate(scope, save.id)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("requires a real Round design and admits only one save at the collection limit", async () => {
    const db = repository();
    const { scope, save, record } = await fixture(db);
    const empty = await db.createQuiz(record());
    await expect(
      db.savePrivateRoundTemplate({ ...save, sourceRoundId: empty.id }),
    ).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    const requests = Array.from({ length: 99 }, () => ({ ...save, id: randomUUID() }));
    for (const request of requests) await db.savePrivateRoundTemplate(request);

    const competing = [save, { ...save, id: randomUUID() }];
    const results = await Promise.allSettled(
      competing.map((request) => db.savePrivateRoundTemplate(request)),
    );
    const committed = results.find((result) => result.status === "fulfilled");
    expect(committed?.status).toBe("fulfilled");
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "TEMPLATE_LIMIT" },
    });
    const snapshot = await db.listPrivateRoundTemplates(scope);
    expect(snapshot).toHaveLength(100);
    const committedId = committed!.value.template.id;
    expect(await db.savePrivateRoundTemplate({ ...save, id: committedId })).toMatchObject({
      status: "duplicate",
      template: { id: committedId },
    });
    await db.deletePrivateRoundTemplate(scope, requests[0]!.id);
    const next = competing.find(({ id }) => id !== committedId)!;
    expect((await db.savePrivateRoundTemplate(next)).status).toBe("created");
  });

  it("commits one independent remix and preserves receipts after template removal", async () => {
    const db = repository();
    const { actor, scope, save, source, record } = await fixture(db);
    await expect(
      db.createImportedQuiz(
        record(),
        {
          ...scope,
          idempotencyKey: randomUUID(),
          requestHash: "b".repeat(64),
        },
        { privateRoundTemplateId: save.id },
      ),
    ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
    const { template } = await db.savePrivateRoundTemplate(save);
    const peer = await assistanceIdentity(db);
    await summaryMember(db, actor, peer, "editor");
    const foreign = { ...peer, workspaceId: scope.workspaceId };
    await expect(
      db.createImportedQuiz(
        record(foreign),
        {
          ...scope,
          actorId: peer.userId,
          idempotencyKey: randomUUID(),
          requestHash: "b".repeat(64),
        },
        { privateRoundTemplateId: save.id },
      ),
    ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
    const remix = { ...record(), title: template.title, draft: template.draft };
    const intent = { ...scope, idempotencyKey: randomUUID(), requestHash: "b".repeat(64) };
    const options = { privateRoundTemplateId: save.id };
    const copies = await Promise.all([
      db.createImportedQuiz(remix, intent, options),
      db.createImportedQuiz({ ...remix, id: randomUUID() }, intent, options),
    ]);
    expect(copies.filter(({ status }) => status === "created")).toHaveLength(1);
    const target = copies[0]!.quiz;
    expect(target.id).not.toBe(source.id);
    expect(target.currentVersionId).toBeNull();
    expect(await db.listQuizDraftHistory(scope.workspaceId, target.id, 20)).toHaveLength(1);
    expect(await db.deletePrivateRoundTemplate(scope, save.id)).toBe(true);
    expect(await db.deletePrivateRoundTemplate(scope, save.id)).toBe(false);
    expect(await db.listPrivateRoundTemplates(scope)).toEqual([]);
    expect(await db.getPrivateRoundTemplate(scope, save.id)).toBeNull();
    await expect(db.savePrivateRoundTemplate(save)).rejects.toMatchObject({
      code: "TEMPLATE_UNAVAILABLE",
    });
    expect(await db.createImportedQuiz(remix, intent, options)).toMatchObject({
      status: "duplicate",
      quiz: { id: target.id },
    });
    expect(await db.listQuizzes(scope.workspaceId)).toHaveLength(2);
  });
}

describe("Private Round templates in memory", () => {
  conformance(() => new MemoryRepository());
});

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!(adminUrl && runtimeUrl))("Private Round templates in PostgreSQL", () => {
  const database = `private_round_templates_${randomUUID().replaceAll("-", "")}`;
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

  it("enforces actor RLS, clears tombstones, and erases template rows with identity or workspace", async () => {
    const { actor, scope, save } = await fixture(repository);
    await repository.savePrivateRoundTemplate(save);
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [scope.workspaceId]);
      expect((await client.query("SELECT id FROM private_round_templates")).rows).toEqual([]);
      await client.query("SELECT set_config('app.user_id',$1,true)", [scope.actorId]);
      expect((await client.query("SELECT id FROM private_round_templates")).rows).toEqual([
        { id: save.id },
      ]);
      await expect(
        client.query("UPDATE private_round_templates SET draft=draft WHERE id=$1", [save.id]),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }

    const peer = await assistanceIdentity(repository);
    await summaryMember(repository, actor, peer, "editor");
    const peerSave = { ...save, actorId: peer.userId, id: randomUUID() };
    await repository.savePrivateRoundTemplate(peerSave);
    await repository.deletePrivateRoundTemplate(scope, save.id);
    expect(
      (
        await administrator.pool.query("SELECT draft FROM private_round_templates WHERE id=$1", [
          save.id,
        ])
      ).rows,
    ).toEqual([{ draft: null }]);
    await repository.deleteUserIdentity(peer.userId);
    expect(
      (
        await administrator.pool.query("SELECT id FROM private_round_templates WHERE id=$1", [
          peerSave.id,
        ])
      ).rows,
    ).toEqual([]);
    await repository.deleteAccount(scope.actorId);
    expect(
      (
        await administrator.pool.query("SELECT id FROM private_round_templates WHERE id=$1", [
          save.id,
        ])
      ).rows,
    ).toEqual([]);
  });
});
