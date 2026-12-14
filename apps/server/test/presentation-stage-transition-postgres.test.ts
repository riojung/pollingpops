import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authoredPresentationSlideTransition,
  type PresentationSlideTransition,
  type PresentationStageSnapshot,
} from "@openround/contracts";
import { PostgresRepository, type PresentationVersionRecord } from "@openround/db";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "../../../packages/db/test/support/postgres-test-runtime.js";
import { presentationSharingFixture } from "../../../packages/db/test/support/presentation-sharing-conformance.js";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!(adminUrl && runtimeUrl))("Presentation Stage transition PostgreSQL", () => {
  const database = `stage_transition_${randomUUID().replaceAll("-", "")}`;
  let administrator: PostgresRepository | undefined;
  let repository: PostgresRepository | undefined;
  let built: Awaited<ReturnType<typeof buildApp>> | undefined;

  beforeAll(async () => {
    await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
    const cluster = new PostgresRepository(adminUrl!);
    try {
      await cluster.pool.query(`CREATE DATABASE "${database}"`);
    } finally {
      await cluster.close();
    }
    const admin = new URL(adminUrl!);
    const runtime = new URL(runtimeUrl!);
    admin.pathname = runtime.pathname = `/${database}`;
    administrator = new PostgresRepository(admin.toString());
    await administrator.migrate();
    repository = new PostgresRepository(runtime.toString());
    built = await buildApp(
      ConfigSchema.parse({
        NODE_ENV: "test",
        DATABASE_URL: runtime.toString(),
        WEB_ORIGIN: "http://localhost:3000",
        PUBLIC_API_URL: "http://localhost:4000",
        LOG_LEVEL: "silent",
      }),
      { repository, cache: new MemorySessionCache() },
    );
  }, 60_000);

  afterAll(async () => {
    if (built) await built.app.close();
    else await repository?.close();
    await administrator?.close();
    const cluster = new PostgresRepository(adminUrl!);
    try {
      await dropPostgresTestDatabase(cluster.pool, database, { ifExists: true });
    } finally {
      await cluster.close();
    }
  }, 60_000);

  it("recovers omitted transitions after an older writer rewrites live content", async () => {
    const { app, presentations, presentationSessions, presentationService } = built!;
    const f = await presentationSharingFixture(repository!, "stage-transition");
    const { workspaceId, userId } = f.actor;
    const presentationId = f.presentation.id;
    let revision = 0;
    let code = 2_000_000;
    async function publish(slideTransition: PresentationSlideTransition) {
      const authored =
        slideTransition === "slide"
          ? { slideTransitionEffect: slideTransition }
          : { slideTransition };
      const content = { ...f.content, ...authored };
      const contentHash = createHash("sha256").update(JSON.stringify(content)).digest("hex");
      await f.presentations.updatePresentationDraft({
        workspaceId,
        presentationId,
        draft: content,
        expectedRevision: revision,
        mutationId: randomUUID(),
        editorId: userId,
        draftHash: contentHash,
      });
      revision += 1;
      return f.presentations.publishPresentation(
        {
          ...f.version,
          id: randomUUID(),
          version: revision + 1,
          content,
          contentHash,
          sourceDraftRevision: revision,
        },
        revision,
      );
    }

    async function startRoom(
      version: PresentationVersionRecord,
      slideTransition?: PresentationSlideTransition,
    ) {
      expect(authoredPresentationSlideTransition(version.content)).toBe(slideTransition);
      const session = await presentationSessions.createSession({
        id: randomUUID(),
        workspaceId,
        presentationId,
        presentationVersionId: version.id,
        title: version.content.title,
        content: version.content,
        code: String(code++),
        status: "active",
        phase: "lobby",
        currentBlockIndex: -1,
        revision: 0,
        createdBy: userId,
        createdAt: f.now,
        updatedAt: f.now,
        finishedAt: null,
        liveExpiresAt: new Date(f.now.getTime() + 3_600_000),
        retentionExpiresAt: new Date(f.now.getTime() + 86_400_000),
      });
      const pass = await presentationService.createStagePass({
        workspaceId,
        userId,
        sessionId: session.id,
        requestId: randomUUID(),
      });
      return {
        stage: `/v1/presentation-sessions/${session.id}/stage`,
        headers: { authorization: `Bearer ${pass.stageToken}` },
        sessionId: session.id,
        versionId: version.id,
        slideTransition,
      };
    }

    const legacyRoom = await startRoom(f.version);
    const fadeRoom = await startRoom(await publish("fade"), "fade");
    const noneRoom = await startRoom(await publish("none"), "none");
    const slideRoom = await startRoom(await publish("slide"), "slide");
    const latest = await publish("rise");
    expect(
      await f.presentations.archivePresentation(workspaceId, presentationId, true),
    ).toMatchObject({
      status: "archived",
      currentVersionId: latest.id,
    });

    const oldContent = {
      ...f.content,
      blocks: [...f.content.blocks, { ...f.content.blocks[0]!, id: randomUUID() }],
    };
    const lookup = vi.spyOn(presentations, "getPresentationVersionSlideTransition");
    for (const { stage, headers, sessionId, versionId, slideTransition } of [
      legacyRoom,
      fadeRoom,
      noneRoom,
      slideRoom,
    ]) {
      // An earlier API parsed away the unknown field before persisting the mutated snapshot.
      await administrator!.pool.query(
        "UPDATE presentation_live_sessions SET content_snapshot = $2::jsonb WHERE id = $1",
        [sessionId, JSON.stringify(oldContent)],
      );
      expect((await presentationSessions.getSessionById(sessionId))?.content).not.toHaveProperty(
        "slideTransition",
      );
      expect((await presentationSessions.getSessionById(sessionId))?.content).not.toHaveProperty(
        "slideTransitionEffect",
      );
      lookup.mockClear();
      expect(
        (
          await app.inject({
            url: `${stage}?slideTransition=1`,
            headers: { authorization: `Bearer ${randomUUID()}` },
          })
        ).statusCode,
      ).toBe(401);

      const legacy = await app.inject({ url: stage, headers });
      expect(legacy.statusCode, legacy.body).toBe(200);
      expect(legacy.json().snapshot).not.toHaveProperty("slideTransition");
      expect(lookup).not.toHaveBeenCalled();

      const current = await app.inject({
        url: `${stage}?slideTransition=1&slideTransitionVersion=2`,
        headers,
      });
      expect(current.statusCode, current.body).toBe(200);
      const { snapshot } = current.json<{ snapshot: PresentationStageSnapshot }>();
      expect(lookup).toHaveBeenCalledExactlyOnceWith(workspaceId, presentationId, versionId);
      expect(snapshot.presentationVersionId).toBe(versionId);
      expect(snapshot.blockCount).toBe(oldContent.blocks.length);
      if (slideTransition === undefined) {
        expect(snapshot).not.toHaveProperty("slideTransition");
      } else {
        expect(snapshot.slideTransition).toBe(slideTransition);
      }
      if (slideTransition === "slide") {
        const legacy = await app.inject({ url: `${stage}?slideTransition=1`, headers });
        expect(legacy.statusCode, legacy.body).toBe(200);
        expect(legacy.json().snapshot).not.toHaveProperty("slideTransition");
      }
    }
  });
});
