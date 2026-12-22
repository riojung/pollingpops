import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasBoardCreateSchema,
  CanvasObjectCreateSchema,
  CanvasBoardMutationV1Schema,
  CanvasBoardMutationV2Schema,
  CanvasBoardMutationV3Schema,
  CanvasBoardCreateV2Schema,
  CanvasBoardCreateV3Schema,
  CanvasObjectCreateV2Schema,
  CanvasBoardCreateV1Schema,
  IdeaBoardCreateSchema,
  IdeaBoardCanvasSchema,
  CanvasFacilitationMutationSchema,
  canvasConnectorGeometry,
  canvasDiagramPort,
  type CanvasFacilitationCommand,
  type CanvasBoardCommand,
  type IdeaBoardHostCommand,
} from "@openround/contracts";
import {
  MemoryRepository,
  PostgresRepository,
  createCanvasBoardRepository,
  CanvasBoardRepository,
  createIdeaBoardRepository,
  createPlatformRepository,
  type Repository,
  type CreatorContext,
  type MediaAssetCreateInput,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { MemoryCanvasBoards, postgresCanvasRun } from "../src/canvas-board-store.js";
import type { CanvasState, CanvasTransaction } from "../src/canvas-board-types.js";
import { stablePlatformJson } from "../src/platform-service.js";

async function creator(repository: Repository) {
  const tokenHash = randomUUID(),
    now = new Date();
  await repository.createMagicToken({
    id: randomUUID(),
    tokenHash,
    email: `canvas-${randomUUID()}@example.test`,
    segment: "workplace",
    policyVersion: "test",
    expiresAt: new Date(now.getTime() + 60000),
    consumedAt: null,
  });
  return (await repository.consumeMagicToken(tokenHash, now))!;
}
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL,
  runtimeUrl = process.env.TEST_DATABASE_URL;
for (const backend of ["memory", "postgres"] as const)
  describe.skipIf(backend === "postgres" && !(adminUrl && runtimeUrl))(
    `Canvas boards ${backend}`,
    () => {
      let repository: Repository,
        owner: CreatorContext,
        editor: CreatorContext,
        outsider: CreatorContext,
        workspaceId: string,
        org: string;
      let canvases: ReturnType<typeof createCanvasBoardRepository>,
        platform: ReturnType<typeof createPlatformRepository>;
      const databaseName = `canvas_conformance_${randomUUID().replaceAll("-", "")}`;
      let runtimeDatabaseUrl = runtimeUrl;
      beforeAll(async () => {
        if (backend === "postgres") {
          await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
          const cluster = new PostgresRepository(adminUrl!);
          await cluster.pool.query(`CREATE DATABASE "${databaseName}"`);
          await cluster.close();
          const admin = new URL(adminUrl!),
            runtime = new URL(runtimeUrl!);
          admin.pathname = `/${databaseName}`;
          runtime.pathname = `/${databaseName}`;
          runtimeDatabaseUrl = runtime.toString();
          const migration = new PostgresRepository(admin.toString());
          try {
            await migration.migrate();
          } finally {
            await migration.close();
          }
        }
      });
      afterAll(async () => {
        if (backend === "postgres") {
          const cluster = new PostgresRepository(adminUrl!);
          try {
            await dropPostgresTestDatabase(cluster.pool, databaseName, { ifExists: true });
          } finally {
            await cluster.close();
          }
        }
      });
      beforeEach(async () => {
        repository =
          backend === "memory"
            ? new MemoryRepository()
            : new PostgresRepository(runtimeDatabaseUrl!);
        await repository.initialize();
        owner = await creator(repository);
        editor = await creator(repository);
        outsider = await creator(repository);
        platform = createPlatformRepository(repository);
        const organization = await platform.createOrganization({
          name: "Canvas team",
          actorId: owner.userId,
          accountType: "organization",
          licenseUnit: "user",
        });
        org = organization.id;
        await platform.applySubscriptionSnapshot({
          organizationId: org,
          customerId: null,
          subscriptionId: null,
          status: "active",
          licenseQuantity: 3,
          licenseUnit: "user",
          offerId: null,
          paidThrough: null,
          graceUntil: null,
          legacyPlan: "team",
        });
        await platform.setOrganizationMember({
          organizationId: org,
          actorId: owner.userId,
          userId: editor.userId,
          role: "member",
        });
        workspaceId = (
          await platform.getOrganizationUserLicenses(org, owner.userId)
        ).assignments.find((entry) => entry.userId === owner.userId)!.workspaceId;
        canvases = createCanvasBoardRepository(repository);
      });
      afterEach(async () => {
        await repository?.close();
      });
      const create = () =>
        canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            workspaceId,
            title: "Original shared board",
            boardType: "team",
            operationId: randomUUID(),
          }),
        );
      it("retains reviewed workshop setup without exposing it through the shared Canvas", async () => {
        const ideas = createIdeaBoardRepository(repository);
        const now = new Date();
        const source = await ideas.create(
          workspaceId,
          randomUUID(),
          IdeaBoardCreateSchema.parse({ title: "Workshop draft" }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(+now + 86_400_000).toISOString(),
            expiresAt: new Date(+now + 60 * 86_400_000).toISOString(),
            facilitatorSetup: {
              source: "reviewed_brief",
              version: 1,
              language: "en-CA",
              agenda: "Private initial planning",
              suggestedGroups: [],
              starterIdeas: [],
            },
          },
          now,
        );
        const notes = {
          agenda: "Private updated planning",
          suggestedGroups: ["Private proposed group"],
          starterIdeas: ["Private proposed starter"],
        };
        const changes = { title: source.title, description: "Participant prompt", notes };
        const audit = { actorId: owner.userId, requestId: "workshop-setup-edit" };
        const editKey = randomUUID();
        const edit = () =>
          ideas.updateSetup(workspaceId, source.id, changes, 0, editKey, audit, now);
        if (repository instanceof PostgresRepository) {
          // PostgreSQL must roll back the board and its receipt even when the audit insert fails.
          const write = vi.spyOn(repository, "insertAuditEvent");
          try {
            write.mockRejectedValueOnce(new Error("Audit store unavailable"));
            await expect(edit()).rejects.toThrow("Audit store unavailable");
            expect(await ideas.getHost(workspaceId, source.id, now)).toEqual(source);
          } finally {
            write.mockRestore();
          }
        }
        const [edited, replayed] = await Promise.all([edit(), edit()]);
        expect(replayed.receipt).toEqual(edited.receipt);
        expect(
          (await repository.listAuditEvents(workspaceId, null, 100)).filter(
            ({ action }) => action === "idea_board.setup.update",
          ),
        ).toEqual([expect.objectContaining({ ...audit, targetId: source.id, metadata: {} })]);
        const detail = await ideas.getHost(workspaceId, source.id, now);
        expect(detail.facilitatorSetup).toMatchObject(notes);
        await expect(ideas.getHost(outsider.workspaceId, source.id, now)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await expect(
          ideas.updateSetup(outsider.workspaceId, source.id, changes, 1, randomUUID(), audit, now),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        const canvas = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            workspaceId,
            title: source.title,
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
          now,
        );
        expect(canvas.sourceBoard).toMatchObject({
          id: source.id,
          ideas: [],
          groups: [],
          totalIdeas: 0,
        });
        expect(canvas.sourceBoard).not.toHaveProperty("facilitatorSetup");
      });
      it("atomically reopens the same linked canvas with retained layout and a fresh fenced voting round", async () => {
        const ideas = createIdeaBoardRepository(repository),
          now = new Date();
        const source = await ideas.create(
          workspaceId,
          randomUUID(),
          IdeaBoardCreateSchema.parse({ title: "Reusable linked workshop" }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(+now + 86_400_000).toISOString(),
            expiresAt: new Date(+now + 60 * 86_400_000).toISOString(),
          },
          now,
        );
        // Current workshop creation inherits source expiry. Model a retained canvas with an
        // earlier immutable deadline at INSERT, so the wrapped-reopen bound is exercised
        // independently of that creation default on both stores.
        const retainedCanvases = withReadTransaction((tx) => ({
          ...tx,
          put: async (state, insert) => {
            if (insert && state.board.sourceBoardId === source.id)
              state.board.expiresAt = new Date(+now + 30 * 86_400_000).toISOString();
            await tx.put(state, insert);
          },
        }));
        const board = await retainedCanvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            schemaVersion: CANVAS_SCHEMA_VERSION,
            workspaceId,
            title: "Retained canvas",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
          now,
        );
        expect(Date.parse(board.expiresAt)).toBeLessThan(Date.parse(source.expiresAt));
        const workshop = async (command: IdeaBoardHostCommand, clock = now) => {
          const current = await ideas.getModerator(workspaceId, source.id);
          return canvases.command(
            owner,
            board.id,
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              operationId: randomUUID(),
              command: { type: "workshop", expectedRevision: current.revision, command },
            },
            clock,
          );
        };
        await workshop({ type: "collect" });
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(source.id, token, null, now);
        const submitted = await ideas.submitIdea(
            source.id,
            token,
            "Approve this retained idea",
            randomUUID(),
            now,
            {
              canvas: IdeaBoardCanvasSchema.parse({
                schemaVersion: 1,
                x: -450,
                y: 320,
                width: 400,
                height: 240,
                objects: [
                  {
                    id: randomUUID(),
                    type: "sticky",
                    x: 10,
                    y: 10,
                    width: 200,
                    height: 160,
                    text: "Retained spatial content",
                  },
                ],
              }),
            },
          ),
          ideaId = submitted.ownIdeas[0]!.id;
        const before = await canvases.get(owner, board.id);
        expect(before.objects.some((object) => object.id === ideaId)).toBe(false);
        expect(JSON.stringify(await canvases.getGuest(source.id, token, now))).not.toContain(
          "Retained spatial content",
        );
        await expect(workshop({ type: "start_voting" })).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          message: "Approve at least one idea before voting",
        });
        expect((await canvases.get(owner, board.id)).canvasSeq).toBe(before.canvasSeq);
        await workshop({ type: "moderate", ideaId, status: "approved" });
        const initialReference = (await canvases.get(owner, board.id)).objects.find(
          (object) => object.id === ideaId,
        )!;
        expect(initialReference).toMatchObject({
          type: "idea_ref",
          x: -450,
          y: 320,
          width: 400,
          height: 240,
          idea: { canvas: { x: -450, y: 320 } },
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: ideaId,
              expectedVersion: initialReference.version,
              patch: { x: 750, y: 600 },
            },
          ],
        });
        expect(
          (await canvases.get(owner, board.id)).objects.find((object) => object.id === ideaId),
        ).toMatchObject({ x: 750, y: 600, width: 400, height: 240 });
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "create", object: note("Retain this canvas layout") }],
        });
        const geometry = (await canvases.get(owner, board.id)).objects.map(
          ({ id, x, y, width, height }) => ({ id, x, y, width, height }),
        );
        await workshop({ type: "start_voting" });
        expect((await canvases.get(owner, board.id)).status).toBe("frozen");
        expect(
          (await canvases.getGuest(source.id, token, now))?.objects.find(
            (object) => object.id === ideaId,
          ),
        ).toMatchObject({
          type: "idea_ref",
          x: 750,
          y: 600,
          idea: { canvas: { objects: [{ type: "sticky", text: "Retained spatial content" }] } },
        });
        await ideas.vote(source.id, token, [ideaId], 0, randomUUID(), now);
        await workshop({ type: "close" });
        await share(board.id, "viewer");
        const closedSource = await ideas.getModerator(workspaceId, source.id);
        await expect(
          canvases.command(
            editor,
            board.id,
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              operationId: randomUUID(),
              command: {
                type: "workshop",
                expectedRevision: closedSource.revision,
                command: { type: "reopen", roundNumber: 1 },
              },
            },
            now,
          ),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        const cursor = await lastOutboxCursor();
        const reopenedAt = new Date(Date.parse(board.expiresAt) - 86_400_000);
        const reopened = await workshop({ type: "reopen", roundNumber: 1 }, reopenedAt);
        expect(reopened.board.sourceBoard?.closesAt).toBe(board.expiresAt);
        expect(reopened.board).toMatchObject({
          id: board.id,
          status: "active",
          capabilities: { edit: true },
          sourceBoard: {
            id: source.id,
            roundNumber: 2,
            status: "collecting",
            roundHistory: [{ ballotCount: 1, results: [{ ideaId, voteCount: 1 }] }],
          },
        });
        expect(
          reopened.board.objects.map(({ id, x, y, width, height }) => ({
            id,
            x,
            y,
            width,
            height,
          })),
        ).toEqual(geometry);
        expect(await ideas.getGuest(source.id, token, now)).toMatchObject({
          hasVoted: false,
          revision: 2,
        });
        expect((await canvases.listOutbox(cursor, 500)).events).toHaveLength(1);
        await expect(workshop({ type: "close", roundNumber: 1 })).rejects.toMatchObject({
          code: "STALE_DRAFT",
        });
        const current = await ideas.getModerator(workspaceId, source.id);
        await ideas.hostCommand(
          workspaceId,
          source.id,
          { type: "close", roundNumber: 2 },
          current.revision,
          randomUUID(),
          reopenedAt,
        );
        const closed = await ideas.getModerator(workspaceId, source.id);
        await ideas.hostCommand(
          workspaceId,
          source.id,
          { type: "reopen", roundNumber: 2 },
          closed.revision,
          randomUUID(),
          reopenedAt,
        );
        expect(await canvases.authorize(owner, board.id, reopenedAt)).toMatchObject({
          canvasSeq: reopened.board.canvasSeq,
          sourceRevision: closed.revision + 1,
          capabilities: { edit: true },
        });
      });
      it.skipIf(backend !== "postgres")(
        "reads and reopens persisted pre-round workshop sources without rewriting reads or replaying old ballots",
        async () => {
          if (!(repository instanceof PostgresRepository))
            throw new Error("This fixture requires raw PostgreSQL storage");
          const pool = repository.pool,
            ideas = createIdeaBoardRepository(repository),
            now = new Date();
          const source = await ideas.create(
            workspaceId,
            randomUUID(),
            IdeaBoardCreateSchema.parse({
              title: "Pre-round retained workshop",
              moderationEnabled: false,
              ideasVisible: true,
            }),
            randomUUID(),
            {
              participantLimit: 10,
              closesAt: new Date(+now + 86_400_000).toISOString(),
              expiresAt: new Date(+now + 30 * 86_400_000).toISOString(),
            },
            now,
          );
          await ideas.hostCommand(
            workspaceId,
            source.id,
            { type: "collect" },
            0,
            randomUUID(),
            now,
          );
          const token = createHash("sha256").update(randomUUID()).digest("hex");
          await ideas.join(source.id, token, null, now);
          const submitted = await ideas.submitIdea(
              source.id,
              token,
              "Retain this approved legacy idea",
              randomUUID(),
              now,
            ),
            ideaId = submitted.ownIdeas[0]!.id;
          const board = await canvases.create(
            owner,
            CanvasBoardCreateSchema.parse({
              workspaceId,
              title: "Pre-round workshop canvas",
              boardType: "workshop",
              sourceBoardId: source.id,
              operationId: randomUUID(),
            }),
            now,
          );
          async function storedSource(legacyStatus?: "collecting" | "closed") {
            const client = await pool.connect();
            try {
              await client.query("BEGIN");
              await client.query("SELECT set_config('app.workspace_id',$1,true)", [workspaceId]);
              if (legacyStatus)
                await client.query(
                  `UPDATE idea_boards SET data=jsonb_set(
                    (data-ARRAY['roundNumber','roundHistory','closedAt'])
                      ||jsonb_build_object('status',$2::text),
                    '{guests}',
                    COALESCE((SELECT jsonb_agg(guest-'votedRound' ORDER BY ordinal)
                      FROM jsonb_array_elements(data->'guests') WITH ORDINALITY AS guests(guest,ordinal)),
                      '[]'::jsonb))
                   WHERE id=$1`,
                  [source.id, legacyStatus],
                );
              const result = await client.query<{ data: Record<string, unknown> }>(
                "SELECT data FROM idea_boards WHERE id=$1",
                [source.id],
              );
              await client.query("COMMIT");
              return result.rows[0]!.data;
            } catch (error) {
              await client.query("ROLLBACK");
              throw error;
            } finally {
              client.release();
            }
          }
          function expectLegacyFieldsAbsent(row: Record<string, unknown>) {
            for (const field of ["roundNumber", "roundHistory", "closedAt", "guests.0.votedRound"])
              expect(row).not.toHaveProperty(field);
          }
          const legacyActive = await storedSource("collecting");
          expectLegacyFieldsAbsent(legacyActive);
          const activeHost = await canvases.get(owner, board.id, now);
          expect(activeHost.sourceBoard).toMatchObject({
            roundNumber: 1,
            roundHistory: [],
            roundHistoryIdeas: [],
          });
          expect(await canvases.getGuest(source.id, token, now)).toMatchObject({
            sourceBoard: { roundNumber: 1, status: "collecting", roundHistory: [] },
          });
          expect(await storedSource()).toEqual(legacyActive);

          // This legacy command omits the round fence and must execute in round one.
          const voting = await change(owner, board.id, {
            type: "workshop",
            expectedRevision: activeHost.sourceBoard!.revision,
            command: { type: "start_voting" },
          });
          expect(voting.board).toMatchObject({
            status: "frozen",
            sourceBoard: { roundNumber: 1, status: "voting" },
          });
          const ballotKey = randomUUID(),
            accepted = await ideas.vote(source.id, token, [ideaId], 0, ballotKey, now);
          const beforeClosure = await storedSource();
          // Close and strip the additive fields in one update while OLD is still voting.
          // The immutable-closed-row trigger remains enabled throughout this fixture.
          const legacyClosed = await storedSource("closed");
          expectLegacyFieldsAbsent(legacyClosed);
          expect(legacyClosed.receipts).toEqual(beforeClosure.receipts);
          expect(legacyClosed.receipts).toContainEqual(
            expect.objectContaining({
              key: ballotKey,
              hash: createHash("sha256")
                .update(JSON.stringify({ ideaIds: [ideaId], expectedRevision: 0 }))
                .digest("hex"),
              receipt: accepted.receipt,
            }),
          );
          const closedHost = await canvases.get(owner, board.id, now);
          expect(closedHost).toMatchObject({
            status: "closed",
            sourceBoard: { roundNumber: 1, ideas: [{ id: ideaId, voteCount: 1 }] },
          });
          expect(await canvases.getGuest(source.id, token, now)).toMatchObject({
            status: "closed",
            sourceBoard: { roundNumber: 1, ideas: [{ id: ideaId, voteCount: 1 }] },
          });
          expect(await ideas.getGuest(source.id, token, now)).toMatchObject({
            hasVoted: true,
            revision: 1,
            votedIdeaIds: [ideaId],
          });
          expect(await storedSource()).toEqual(legacyClosed);

          const reopened = await change(owner, board.id, {
            type: "workshop",
            expectedRevision: closedHost.sourceBoard!.revision,
            command: { type: "reopen", roundNumber: 1 },
          });
          expect(reopened.board).toMatchObject({
            id: board.id,
            status: "active",
            sourceBoard: {
              id: source.id,
              roundNumber: 2,
              status: "collecting",
              roundHistory: [
                {
                  roundNumber: 1,
                  closedAt: null,
                  ballotCount: 1,
                  results: [{ ideaId, voteCount: 1 }],
                },
              ],
              roundHistoryIdeas: [{ ideaId, body: "Retain this approved legacy idea" }],
            },
          });
          expect(await ideas.getGuest(source.id, token, now)).toMatchObject({
            hasVoted: false,
            revision: accepted.revision + 1,
            votedIdeaIds: [],
          });
          const freshRound = await storedSource(),
            replay = await ideas.vote(source.id, token, [ideaId], 0, ballotKey, now);
          expect(replay).toMatchObject({
            receipt: accepted.receipt,
            hasVoted: false,
            revision: accepted.revision + 1,
            votedIdeaIds: [],
            board: { roundNumber: 2, roundHistory: reopened.board.sourceBoard!.roundHistory },
          });
          expect(await storedSource()).toEqual(freshRound);
        },
      );
      const change = (
        actor: CreatorContext,
        id: string,
        command: CanvasBoardCommand,
        operationId: string = randomUUID(),
      ) =>
        canvases.command(actor, id, { schemaVersion: CANVAS_SCHEMA_VERSION, operationId, command });
      const facilitate = (
        actor: CreatorContext,
        id: string,
        command: CanvasFacilitationCommand,
        operationId = randomUUID(),
        clock?: Date | (() => Date),
      ) =>
        canvases.facilitate(
          actor,
          id,
          CanvasFacilitationMutationSchema.parse({ schemaVersion: 1, operationId, command }),
          clock,
        );
      async function lastOutboxCursor() {
        let cursor = 0;
        for (;;) {
          const page = await canvases.listOutbox(cursor, 500);
          if (!page.events.length) return cursor;
          cursor = page.cursor;
        }
      }
      async function share(id: string, role: "facilitator" | "editor" | "viewer" = "editor") {
        const invitation = await canvases.invite(owner, id, {
          email: editor.email,
          role,
          operationId: randomUUID(),
        });
        return canvases.acceptInvitation(editor, invitation.id);
      }
      async function storedAccess(actor: CreatorContext, targetWorkspaceId = workspaceId) {
        const run =
          repository instanceof MemoryRepository
            ? repository.getOrCreateLifecycleExtension(
                "canvasBoards",
                () => new MemoryCanvasBoards(repository as MemoryRepository),
              ).run
            : postgresCanvasRun(repository as PostgresRepository);
        return run(actor, { workspaceId: targetWorkspaceId }, (tx) =>
          tx.access(targetWorkspaceId, actor.userId),
        );
      }
      it("keeps canvas access and platform license policy equal across current locked facts", async () => {
        const assertLicensed = async (expected: boolean) => {
          expect(await platform.workspaceHasLicense(workspaceId)).toBe(expected);
          for (const actor of [owner, editor]) {
            const access = await storedAccess(actor);
            expect(access?.workspaceLicensed).toBe(expected);
            expect(access?.member?.userId).toBe(actor.userId);
          }
        };
        await assertLicensed(true);
        await platform.setOrganizationCommercialHold(org, true, "License policy parity");
        await assertLicensed(false);
        await platform.setOrganizationCommercialHold(org, false, "License policy parity");
        await assertLicensed(true);
        await platform.updateOrganizationStatus(org, "suspended");
        await assertLicensed(false);
        await platform.updateOrganizationStatus(org, "active");
        await assertLicensed(true);
        const snapshot = {
          organizationId: org,
          customerId: null,
          subscriptionId: null,
          status: "active",
          licenseQuantity: 3,
          licenseUnit: "user" as const,
          offerId: null,
          paidThrough: null,
          graceUntil: null,
          legacyPlan: "team" as const,
        };
        await platform.applySubscriptionSnapshot({
          ...snapshot,
          paidThrough: new Date(Date.now() - 60_000),
        });
        await assertLicensed(false);
        await platform.applySubscriptionSnapshot(snapshot);
        await assertLicensed(true);
        await platform.applySubscriptionSnapshot({ ...snapshot, licenseQuantity: 0 });
        await assertLicensed(false);
        await platform.applySubscriptionSnapshot(snapshot);
        await assertLicensed(true);
      });
      it("licenses the origin workspace by its assignee rather than the accessing editor", async () => {
        const editorAssignment = (
          await platform.getOrganizationUserLicenses(org, owner.userId)
        ).assignments.find((assignment) => assignment.userId === editor.userId)!;
        expect(editorAssignment.workspaceId).not.toBe(workspaceId);
        expect((await storedAccess(editor))?.workspaceLicensed).toBe(true);
        await platform.assignOrganizationUserLicense(org, owner.userId, owner.userId, false);
        expect(await platform.workspaceHasLicense(editorAssignment.workspaceId)).toBe(true);
        expect(await platform.workspaceHasLicense(workspaceId)).toBe(false);
        expect((await storedAccess(editor))?.workspaceLicensed).toBe(false);
        expect((await storedAccess(editor))?.member?.userId).toBe(editor.userId);
      });
      it("preserves workspace-license assignments independently of user-seat facts", async () => {
        const legacyOrg = await platform.createOrganization({
          name: "Historical workspace license",
          actorId: owner.userId,
          licenseUnit: "workspace",
        });
        await platform.applySubscriptionSnapshot({
          organizationId: legacyOrg.id,
          customerId: null,
          subscriptionId: null,
          status: "active",
          licenseQuantity: 1,
          licenseUnit: "workspace",
          offerId: null,
          paidThrough: null,
          graceUntil: null,
          legacyPlan: "team",
        });
        const legacyWorkspace = await platform.createOrganizationWorkspace({
          organizationId: legacyOrg.id,
          actorId: owner.userId,
          name: "Licensed workspace",
          segment: "workplace",
        });
        await platform.assignWorkspaceLicense(legacyOrg.id, owner.userId, legacyWorkspace.id, true);
        expect(await platform.workspaceHasLicense(legacyWorkspace.id)).toBe(true);
        expect((await storedAccess(owner, legacyWorkspace.id))?.workspaceLicensed).toBe(true);
        await platform.assignWorkspaceLicense(
          legacyOrg.id,
          owner.userId,
          legacyWorkspace.id,
          false,
        );
        expect(await platform.workspaceHasLicense(legacyWorkspace.id)).toBe(false);
        expect((await storedAccess(owner, legacyWorkspace.id))?.workspaceLicensed).toBe(false);
      });
      const note = (text = "A concrete idea") =>
        CanvasObjectCreateSchema.parse({
          id: randomUUID(),
          type: "sticky",
          x: 10,
          y: 20,
          width: 240,
          height: 160,
          text,
        });
      it.skipIf(backend !== "postgres")(
        "isolates switched canvas scopes on one pooled connection after commit and rollback",
        async () => {
          const first = await create();
          const otherOrg = await platform.createOrganization({
            name: "Other canvas scope",
            actorId: owner.userId,
            accountType: "organization",
            licenseUnit: "user",
          });
          await platform.applySubscriptionSnapshot({
            organizationId: otherOrg.id,
            customerId: null,
            subscriptionId: null,
            status: "active",
            licenseQuantity: 1,
            licenseUnit: "user",
            offerId: null,
            paidThrough: null,
            graceUntil: null,
            legacyPlan: "team",
          });
          const otherWorkspaceId = (
            await platform.getOrganizationUserLicenses(otherOrg.id, owner.userId)
          ).assignments.find((assignment) => assignment.userId === owner.userId)!.workspaceId;
          expect(otherWorkspaceId).not.toBe(workspaceId);
          const second = await canvases.create(
            owner,
            CanvasBoardCreateSchema.parse({
              workspaceId: otherWorkspaceId,
              title: "Other organization board",
              boardType: "team",
              operationId: randomUUID(),
            }),
          );
          const firstObject = note("First workspace object"),
            secondObject = note("Other organization object");
          await change(owner, first.id, {
            type: "batch",
            operations: [{ type: "create", object: firstObject }],
          });
          await change(owner, second.id, {
            type: "batch",
            operations: [{ type: "create", object: secondObject }],
          });
          const targets = [
            { board: first, object: firstObject, organizationId: org },
            { board: second, object: secondObject, organizationId: otherOrg.id },
          ];
          const isolated = new PostgresRepository(runtimeDatabaseUrl!);
          isolated.pool.options.max = 1;
          isolated.pool.options.idleTimeoutMillis = 0;
          try {
            await expect(isolated.inspectRuntimeDatabasePrincipal()).resolves.toMatchObject({
              runtimeRoleMember: true,
              superuser: false,
              bypassRls: false,
              ownerRoleMember: false,
            });
            const tables = [
              "organizations",
              "workspaces",
              "canvas_boards",
              "canvas_board_objects",
              "canvas_board_receipts",
            ];
            const forced = await isolated.pool.query(
              "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1::text[])",
              [tables],
            );
            expect(forced.rows).toHaveLength(tables.length);
            expect(forced.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(
              true,
            );
            const pid = (await isolated.pool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
            const run = postgresCanvasRun(isolated);
            const boardIds = targets.map((target) => target.board.id);
            const workspaceIds = targets.map((target) => target.board.workspaceId);
            const organizationIds = targets.map((target) => target.organizationId);
            const assertSelected = async (
              tx: CanvasTransaction,
              target: (typeof targets)[number],
            ) => {
              const state = await tx.get(target.board.id);
              expect(state?.board.id).toBe(target.board.id);
              expect(state?.objects.map((object) => object.id)).toEqual([target.object.id]);
              const client = tx.sqlClient!;
              expect((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid).toBe(pid);
              expect(
                (
                  await client.query("SELECT id FROM organizations WHERE id=ANY($1::uuid[])", [
                    organizationIds,
                  ])
                ).rows,
              ).toEqual([{ id: target.organizationId }]);
              expect(
                (
                  await client.query("SELECT id FROM workspaces WHERE id=ANY($1::uuid[])", [
                    workspaceIds,
                  ])
                ).rows,
              ).toEqual([{ id: target.board.workspaceId }]);
              expect(
                (
                  await client.query(
                    "SELECT board_id,id FROM canvas_board_objects WHERE board_id=ANY($1::uuid[])",
                    [boardIds],
                  )
                ).rows,
              ).toEqual([{ board_id: target.board.id, id: target.object.id }]);
              expect(
                (
                  await client.query(
                    "SELECT board_id FROM canvas_board_receipts WHERE board_id=ANY($1::uuid[])",
                    [boardIds],
                  )
                ).rows,
              ).toEqual([{ board_id: target.board.id }]);
            };
            const assertReleasedScope = async () => {
              const client = await isolated.pool.connect();
              try {
                expect((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid).toBe(
                  pid,
                );
                for (const table of tables)
                  expect((await client.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
              } finally {
                client.release();
              }
            };
            for (const rollback of [false, true]) {
              const aborted = new Error("Intentional canvas transaction rollback");
              const result = run(owner, { boardId: first.id }, async (tx) => {
                await assertSelected(tx, targets[0]!);
                await assertSelected(tx, targets[1]!);
                await assertSelected(tx, targets[0]!);
                const updated = await tx.sqlClient!.query(
                  "UPDATE canvas_boards SET title=$2 WHERE id=$1 RETURNING id",
                  [first.id, rollback ? "Rolled back scope title" : "Committed scope title"],
                );
                expect(updated.rows).toEqual([{ id: first.id }]);
                if (rollback) throw aborted;
              });
              if (rollback) await expect(result).rejects.toBe(aborted);
              else await result;
              await assertReleasedScope();
              await expect(canvases.get(owner, first.id)).resolves.toMatchObject({
                title: "Committed scope title",
              });
            }
          } finally {
            await isolated.close();
          }
        },
      );
      function withReadTransaction(transform: (tx: CanvasTransaction) => CanvasTransaction) {
        const store =
          repository instanceof MemoryRepository
            ? repository.getOrCreateLifecycleExtension(
                "canvasBoards",
                () => new MemoryCanvasBoards(repository as MemoryRepository),
              )
            : (repository as PostgresRepository);
        const run = store instanceof MemoryCanvasBoards ? store.run : postgresCanvasRun(store);
        return new CanvasBoardRepository(
          (actor, scope, work) => run(actor, scope, (tx) => work(transform(tx))),
          store,
        );
      }
      it("returns bounded Home metadata with canonical role/seat facts and full linked-source deduplication", async () => {
        const now = new Date();
        const source = await createIdeaBoardRepository(repository).create(
          workspaceId,
          randomUUID(),
          IdeaBoardCreateSchema.parse({ title: "Private workshop source" }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(now.getTime() + 3_600_000).toISOString(),
            expiresAt: new Date(now.getTime() + 7_200_000).toISOString(),
          },
          now,
        );
        const workshop = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            schemaVersion: CANVAS_SCHEMA_VERSION,
            workspaceId,
            title: "Older workshop canvas",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
          now,
        );
        const latest = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            schemaVersion: CANVAS_SCHEMA_VERSION,
            workspaceId,
            title: "Latest team canvas",
            boardType: "team",
            operationId: randomUUID(),
          }),
          new Date(now.getTime() + 1000),
        );
        const calls: string[] = [];
        const metadata = withReadTransaction(
          (tx) =>
            new Proxy(tx, {
              get(target, property) {
                const value = target[property as keyof CanvasTransaction];
                if (typeof value !== "function") return value;
                return (...args: unknown[]) => {
                  const name = String(property);
                  calls.push(name);
                  if (["get", "snapshot", "source", "list"].includes(name))
                    throw new Error(`Home fetched ${name}`);
                  return Reflect.apply(value, target, args);
                };
              },
            }),
        );
        const page = await metadata.recentMetadata(
          owner,
          { workspaceId, limit: 1 },
          new Date(now.getTime() + 1000),
        );
        expect(page.total).toBe(2);
        expect(page.linkedSourceBoardIds).toEqual([source.id]);
        expect(page.boards).toEqual([
          expect.objectContaining({
            id: latest.id,
            role: "owner",
            title: latest.title,
            capabilities: {
              edit: true,
              facilitate: true,
              share: true,
              delete: true,
              archive: true,
            },
          }),
        ]);
        expect(Object.keys(page.boards[0]!).sort()).toEqual(
          [
            "id",
            "workspaceId",
            "title",
            "boardType",
            "sourceBoardId",
            "status",
            "updatedAt",
            "role",
            "capabilities",
          ].sort(),
        );
        expect(calls.filter((call) => call === "metadata")).toHaveLength(1);
        const query = { workspaceId: editor.workspaceId, limit: 6 };
        await share(workshop.id, "viewer");
        const viewerPage = await canvases.recentMetadata(editor, query);
        expect(viewerPage).toMatchObject({
          total: 1,
          linkedSourceBoardIds: [],
          boards: [{ id: workshop.id, role: "viewer", capabilities: { edit: false } }],
        });
        await platform.assignOrganizationUserLicense(org, owner.userId, editor.userId, false);
        expect((await canvases.recentMetadata(editor, query)).total).toBe(1);
        await platform.updateOrganizationStatus(org, "suspended");
        expect(await canvases.recentMetadata(editor, query)).toEqual({
          boards: [],
          total: 0,
          linkedSourceBoardIds: [],
        });
        await platform.updateOrganizationStatus(org, "active");
        expect(
          (await canvases.recentMetadata(editor, query, new Date(workshop.expiresAt))).total,
        ).toBe(0);
      });
      it("matches the full-state response with exact actor-owned uppercase history heads", async () => {
        const board = await create();
        const a = { ...note("Owner note"), id: "00000000-0000-4000-8000-000000000001" },
          b = { ...note("Independent editor note"), id: "00000000-0000-4000-8000-000000000002" };
        const creationId = "ABCDEF01-2345-4ABC-8DEF-0123456789AB";
        const editId = "ABCDEF02-2345-4ABC-8DEF-0123456789AB";
        const editorId = "ABCDEF03-2345-4ABC-8DEF-0123456789AB";
        await change(
          owner,
          board.id,
          {
            type: "batch",
            operations: [{ type: "create", object: a }],
          },
          creationId,
        );
        await share(board.id);
        const editorCommand: CanvasBoardCommand = {
          type: "batch",
          operations: [{ type: "create", object: b }],
        };
        await change(editor, board.id, editorCommand, editorId);
        await change(
          owner,
          board.id,
          {
            type: "batch",
            operations: [
              { type: "update", id: a.id, expectedVersion: 1, patch: { text: "Later edit" } },
            ],
          },
          editId,
        );
        const undoCommand: CanvasBoardCommand = { type: "undo", targetOperationId: editId };
        const undone = await change(owner, board.id, undoCommand);
        await facilitate(owner, board.id, {
          type: "comment_thread_create",
          threadId: randomUUID(),
          messageId: randomUUID(),
          objectId: a.id,
          text: "Retained discussion outside the ordinary snapshot",
        });
        await facilitate(owner, board.id, {
          type: "version_create",
          versionId: randomUUID(),
          name: "Retained saved scene",
        });
        // Exact retries return the existing full-state view without advancing its sequence.
        const fullOwner = (await change(owner, board.id, undoCommand, undone.receipt.operationId))
          .board;
        const fullEditor = (await change(editor, board.id, editorCommand, editorId)).board;
        const snapshots = withReadTransaction((tx) => ({
          ...tx,
          get: async () => {
            throw new Error("Ordinary reads must not hydrate full state");
          },
          timer: async () => {
            throw new Error("Ordinary reads must not hydrate facilitation");
          },
          put: async () => {
            throw new Error("A snapshot must never be written as CanvasState");
          },
        }));
        const ownerRead = await snapshots.get(owner, board.id);
        const editorRead = await snapshots.get(editor, board.id);
        // Reloads may reorder objects; retain exact content, counts, metadata and history heads.
        const orderedObjects = (view: typeof fullOwner) => ({
          ...view,
          objects: view.objects.toSorted((a, b) => a.id.localeCompare(b.id)),
        });
        expect(orderedObjects(ownerRead)).toEqual(orderedObjects(fullOwner));
        expect(orderedObjects(editorRead)).toEqual(orderedObjects(fullEditor));
        expect(ownerRead).toMatchObject({ undoOperationId: creationId, redoOperationId: editId });
        expect(editorRead).toMatchObject({ undoOperationId: editorId, redoOperationId: null });
        expect(ownerRead.grants).toHaveLength(1);
        expect(editorRead.grants).toEqual([]);
        const redone = await change(owner, board.id, {
          type: "redo",
          targetOperationId: ownerRead.redoOperationId!,
        });
        expect(orderedObjects(await snapshots.get(owner, board.id))).toEqual(
          orderedObjects(redone.board),
        );
      });
      it("keeps preflight before snapshot rows and rechecks the loaded role and expiry", async () => {
        const board = await create();
        let reads = 0;
        const counted = withReadTransaction((tx) => ({
          ...tx,
          snapshot: async (id, actorId) => {
            reads++;
            return tx.snapshot(id, actorId);
          },
        }));
        await expect(counted.get(editor, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(reads).toBe(0);
        await share(board.id);
        // Model a grant revocation between metadata preflight and acquiring the board read lock.
        const revoked = withReadTransaction((tx) => ({
          ...tx,
          snapshot: async (id, actorId) => {
            const read = await tx.snapshot(id, actorId);
            return (
              read && { ...read, grants: read.grants.filter((grant) => grant.userId !== actorId) }
            );
          },
        }));
        await expect(revoked.get(editor, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
        let milliseconds = Date.now();
        const expired = withReadTransaction((tx) => ({
          ...tx,
          snapshot: async (id, actorId) => {
            const read = await tx.snapshot(id, actorId);
            milliseconds = Date.parse(board.expiresAt);
            return read;
          },
        }));
        await expect(
          expired.get(owner, board.id, () => new Date(milliseconds)),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
      });
      it("does not mix snapshot objects or undo authority with an intervening undo", async () => {
        const board = await create(),
          object = note("Before edit");
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        const edited = await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "update", id: object.id, expectedVersion: 1, patch: { text: "After edit" } },
          ],
        });
        const [read, undone] = await Promise.all([
          canvases.get(owner, board.id),
          change(owner, board.id, { type: "undo", targetOperationId: edited.receipt.operationId }),
        ]);
        expect([edited.board, undone.board]).toContainEqual(read);
        expect(await canvases.get(owner, board.id)).toEqual(undone.board);
      });
      it("retains accepted V2 connector retries after V3 diagram edits and checkpoints", async () => {
        const board = await create();
        const legacyNote = (text: string) =>
          CanvasObjectCreateV2Schema.parse({
            id: randomUUID(),
            type: "sticky",
            x: 10,
            y: 20,
            width: 240,
            height: 160,
            text,
          });
        const a = legacyNote("Source"),
          b = legacyNote("Destination"),
          edgeId = randomUUID();
        const legacy = CanvasBoardMutationV2Schema.parse({
          schemaVersion: 2,
          operationId: randomUUID(),
          command: {
            type: "batch",
            operations: [
              { type: "create", object: a },
              { type: "create", object: b },
              {
                type: "create",
                object: {
                  id: edgeId,
                  type: "connector",
                  x: 0,
                  y: 0,
                  width: 100,
                  height: 100,
                  from: { objectId: a.id, x: 0, y: 0, anchor: "right" },
                  to: { objectId: b.id, x: 100, y: 100, anchor: "left" },
                  text: "Original label",
                },
              },
            ],
          },
        });
        const accepted = await canvases.command(owner, board.id, legacy);
        const updated = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: edgeId,
              expectedVersion: 1,
              patch: {
                routing: "elbow",
                lineStyle: "dashed",
                lineColor: "blue",
                startMarker: "arrow",
                text: "Current label",
              },
            },
            {
              type: "create",
              object: CanvasObjectCreateSchema.parse({
                id: randomUUID(),
                type: "diamond",
                x: 400,
                y: 200,
                width: 200,
                height: 160,
                text: "Decision",
              }),
            },
          ],
        });
        expect(updated.board.schemaVersion).toBe(4);
        const versionId = randomUUID();
        await facilitate(owner, board.id, {
          type: "version_create",
          versionId,
          name: "Diagram checkpoint",
        });
        const saved = await canvases.getVersion(owner, board.id, versionId);
        expect(saved.schemaVersion).toBe(3);
        expect(saved.objects.find((object) => object.id === edgeId)).toMatchObject({
          routing: "elbow",
          lineColor: "blue",
          text: "Current label",
        });
        const replay = await canvases.command(owner, board.id, legacy);
        expect(replay.receipt).toEqual(accepted.receipt);
        // A reload may change array order; every current object's content must stay identical.
        expect(replay.board.objects.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
          updated.board.objects.toSorted((a, b) => a.id.localeCompare(b.id)),
        );
        expect(JSON.stringify(legacy)).not.toMatch(/routing|lineStyle|lineColor|startMarker/);
        const changed = structuredClone(legacy);
        if (changed.command.type === "batch" && changed.command.operations[2]?.type === "create")
          changed.command.operations[2].object.text = "Changed original request";
        await expect(canvases.command(owner, board.id, changed)).rejects.toThrow();
      });

      it("converts simple objects atomically while keeping attachments, styles, fences and undo", async () => {
        const board = await create();
        const shape = CanvasObjectCreateSchema.parse({
          ...note("Manual shape"),
          type: "rect",
          shapeVariant: "star",
          color: "mint",
          fontSize: 24,
          fontFamily: "serif",
          fontWeight: "bold",
          fontStyle: "italic",
          textDecoration: "underline",
          textAlign: "center",
          strokeWidth: 6,
          opacity: 0.6,
        });
        const edge = CanvasObjectCreateSchema.parse({
          ...note("Attached edge"),
          type: "connector",
          from: { objectId: shape.id, x: 0, y: 0, anchor: "right" },
          to: { objectId: null, x: 600, y: 200 },
          strokeWidth: 8,
          opacity: 0.5,
          lineColor: "teal",
          lineStyle: "dashed",
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "create", object: shape },
            { type: "create", object: edge },
          ],
        });
        const converted = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: shape.id,
              expectedVersion: 1,
              patch: { type: "text", color: "orange" },
            },
          ],
        });
        expect(converted.board.objects.find((object) => object.id === shape.id)).toMatchObject({
          type: "text",
          version: 2,
          text: shape.text,
          x: shape.x,
          y: shape.y,
          fontSize: 24,
          strokeWidth: 6,
          opacity: 0.6,
          color: "orange",
        });
        expect(converted.board.objects.find((object) => object.id === shape.id)).not.toHaveProperty(
          "shapeVariant",
        );
        expect(converted.board.objects.find((object) => object.id === edge.id)).toMatchObject({
          version: 1,
          from: { objectId: shape.id, anchor: "right" },
          strokeWidth: 8,
          lineColor: "teal",
        });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              { type: "update", id: shape.id, expectedVersion: 1, patch: { type: "ellipse" } },
            ],
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        const undone = await change(owner, board.id, {
          type: "undo",
          targetOperationId: converted.receipt.operationId,
        });
        expect(undone.board.objects.find((object) => object.id === shape.id)).toMatchObject({
          type: "rect",
          shapeVariant: "star",
          fontSize: 24,
          color: "mint",
          opacity: 0.6,
        });
        const redone = await change(owner, board.id, {
          type: "redo",
          targetOperationId: converted.receipt.operationId,
        });
        const current = redone.board.objects.find((object) => object.id === shape.id)!;
        expect(current.type).toBe("text");
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: current.id,
                expectedVersion: current.version,
                patch: { shapeVariant: "triangle" },
              },
            ],
          }),
        ).rejects.toThrow();
        const rectangle = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: current.id,
              expectedVersion: current.version,
              patch: { type: "rect", shapeVariant: "triangle" },
            },
          ],
        });
        const final = rectangle.board.objects.find((object) => object.id === shape.id)!;
        expect(final).toMatchObject({
          type: "rect",
          shapeVariant: "triangle",
          fontFamily: "serif",
          textDecoration: "underline",
          textAlign: "center",
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: final.id,
              expectedVersion: final.version,
              patch: { locked: true },
            },
          ],
        });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: final.id,
                expectedVersion: final.version + 1,
                patch: { type: "ellipse" },
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      });
      it("rejects type conversions from frames, connectors, pen strokes and board-owned images", async () => {
        const board = await create();
        const media = await cleanImage(board.id);
        const protectedObjects = [
          CanvasObjectCreateSchema.parse({ ...note(), type: "frame" }),
          CanvasObjectCreateSchema.parse({
            ...note(),
            type: "pen",
            points: [
              [10, 20],
              [50, 70],
            ],
          }),
          CanvasObjectCreateSchema.parse({
            ...note(),
            type: "connector",
            from: { objectId: null, x: 0, y: 0 },
            to: { objectId: null, x: 50, y: 70 },
          }),
          CanvasObjectCreateSchema.parse({
            ...note(),
            type: "image",
            mediaId: media.id,
            altText: "Board image",
          }),
        ];
        await change(owner, board.id, {
          type: "batch",
          operations: protectedObjects.map((object) => ({ type: "create", object })),
        });
        for (const object of protectedObjects)
          await expect(
            change(owner, board.id, {
              type: "batch",
              operations: [
                { type: "update", id: object.id, expectedVersion: 1, patch: { type: "rect" } },
              ],
            }),
          ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        expect(
          (await canvases.get(owner, board.id)).objects.map((object) => object.type).sort(),
        ).toEqual(protectedObjects.map((object) => object.type).sort());
      });
      const pendingImage = (): MediaAssetCreateInput => {
        const id = randomUUID();
        return {
          id,
          workspaceId,
          objectKey: `quarantine/${workspaceId}/${id}.png`,
          mimeType: "image/png",
          sizeBytes: 8,
          scanStatus: "pending",
          altText: "A workshop diagram",
          createdAt: new Date(),
        };
      };
      async function cleanImage(boardId: string, actor = owner) {
        const input = pendingImage();
        await canvases.reserveMedia(actor, boardId, input);
        const token = randomUUID();
        expect(
          await repository.claimMediaAssetFinalization(workspaceId, input.id, token),
        ).not.toBeNull();
        return (await repository.updateMediaAsset(workspaceId, input.id, {
          scanStatus: "clean",
          objectKey: `media/${workspaceId}/${input.id}/${token}.png`,
          finalizationToken: token,
          finalizedAt: new Date(),
        }))!;
      }

      it("preserves owner workspace and grants only an accepted same-organization board", async () => {
        const board = await create();
        await expect(canvases.get(editor, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
        const invitation = await canvases.invite(owner, board.id, {
          email: editor.email,
          role: "editor",
          operationId: randomUUID(),
        });
        expect(await canvases.invitationWorkspace(editor, invitation.id)).toBe(workspaceId);
        await expect(canvases.acceptInvitation(outsider, invitation.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        const shared = await canvases.acceptInvitation(editor, invitation.id);
        expect(shared).toMatchObject({
          workspaceId,
          organizationId: org,
          role: "editor",
          capabilities: { edit: true, share: false },
        });
        expect(
          await repository.getCreatorByUserId(editor.userId, editor.workspaceId),
        ).toMatchObject({ workspaceId: editor.workspaceId });
        const unrelated = await create();
        await expect(canvases.get(editor, unrelated.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await expect(
          canvases.invite(owner, board.id, {
            email: outsider.email,
            role: "editor",
            operationId: randomUUID(),
          }),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        await canvases.revokeGrant(owner, board.id, editor.userId);
        await expect(canvases.authorize(editor, board.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
      });
      it("retries grant deletion without changing the durable canvas or emitting another event", async () => {
        const board = await create();
        const accepted = await share(board.id);
        const before = await canvases.listOutbox(0, 500);
        await canvases.revokeGrant(owner, board.id, editor.userId);
        const removed = await canvases.get(owner, board.id);
        expect(removed.canvasSeq).toBe(accepted.canvasSeq + 1);
        expect(removed.grants).toEqual([]);
        const committed = await canvases.listOutbox(before.cursor, 500);
        expect(committed.events).toHaveLength(1);
        expect(committed.events[0]).toMatchObject({
          boardId: board.id,
          type: "canvas.changed",
          canvasSeq: removed.canvasSeq,
        });
        // A lost response is retried without a client operation ID, including after reopening.
        const reopened = createCanvasBoardRepository(repository);
        await reopened.revokeGrant(owner, board.id, editor.userId);
        await reopened.revokeGrant(owner, board.id, editor.userId);
        await reopened.revokeGrant(owner, board.id, outsider.userId);
        expect(await reopened.get(owner, board.id)).toEqual(removed);
        expect(await reopened.listOutbox(committed.cursor, 500)).toEqual({
          cursor: committed.cursor,
          events: [],
        });
        await expect(reopened.get(editor, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
      });
      it("checks current board ownership, license and retention before an absent-grant no-op", async () => {
        const board = await create();
        await share(board.id);
        await expect(canvases.revokeGrant(editor, board.id, outsider.userId)).rejects.toMatchObject(
          { code: "FORBIDDEN" },
        );
        await expect(canvases.revokeGrant(outsider, board.id, editor.userId)).rejects.toMatchObject(
          { code: "NOT_FOUND" },
        );
        await expect(
          canvases.revokeGrant(owner, randomUUID(), editor.userId),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(canvases.revokeGrant(owner, board.id, owner.userId)).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
        });
        await canvases.revokeGrant(owner, board.id, editor.userId);
        const removed = await canvases.get(owner, board.id);
        await platform.assignOrganizationUserLicense(org, owner.userId, owner.userId, false);
        await expect(canvases.revokeGrant(owner, board.id, editor.userId)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await platform.assignOrganizationUserLicense(org, owner.userId, owner.userId, true);
        await expect(
          canvases.revokeGrant(owner, board.id, editor.userId, new Date(board.expiresAt)),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(await canvases.get(owner, board.id)).toEqual(removed);
        await canvases.delete(owner, board.id);
        const deleted = await canvases.listOutbox(0, 500);
        await expect(canvases.revokeGrant(owner, board.id, editor.userId)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        expect((await canvases.listOutbox(0, 500)).cursor).toBe(deleted.cursor);
        expect(await canvases.list(owner, { scope: "owned" })).toEqual([]);
      });
      it("resolves only current authorized canonical creation receipts without recreating deleted boards", async () => {
        const input = CanvasBoardCreateSchema.parse({
          workspaceId,
          title: "Café planning",
          boardType: "team",
          operationId: randomUUID(),
        });
        expect(await canvases.getCreation(owner, input)).toBeNull();
        const board = await canvases.create(owner, input);
        const before = await canvases.listOutbox(0, 500);
        expect(
          await canvases.getCreation(owner, { ...input, title: " Cafe\u0301 planning " }),
        ).toEqual({ id: board.id, workspaceId });
        expect(
          await canvases.getCreation(owner, { ...input, workspaceId: owner.workspaceId }),
        ).toBeNull();
        expect(await canvases.getCreation(editor, input)).toBeNull();
        await expect(
          canvases.getCreation(owner, { ...input, title: "Different request" }),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        await share(board.id);
        expect(await canvases.getCreation(editor, input)).toEqual({ id: board.id, workspaceId });
        await platform.assignOrganizationUserLicense(org, owner.userId, editor.userId, false);
        expect(await canvases.getCreation(editor, input)).toBeNull();
        await platform.assignOrganizationUserLicense(org, owner.userId, editor.userId, true);
        expect(await canvases.getCreation(editor, input)).toEqual({ id: board.id, workspaceId });
        await canvases.revokeGrant(owner, board.id, editor.userId);
        expect(await canvases.getCreation(editor, input)).toBeNull();
        expect(await canvases.getCreation(owner, input, new Date(board.expiresAt))).toBeNull();
        expect(
          (await canvases.listOutbox(before.cursor, 500)).events.every(
            (event) => event.type === "canvas.changed",
          ),
        ).toBe(true);
        await canvases.delete(owner, board.id);
        const afterDelete = await canvases.listOutbox(0, 500);
        expect(await canvases.getCreation(owner, input)).toBeNull();
        expect(await canvases.list(owner, { scope: "owned" })).toEqual([]);
        expect((await canvases.listOutbox(0, 500)).cursor).toBe(afterDelete.cursor);
      });
      it("commits independent object edits, fences conflicts and safely replays accepted batches", async () => {
        const board = await create();
        await share(board.id);
        const a = note("First"),
          b = note("Second");
        const operationId = randomUUID();
        const command: CanvasBoardCommand = {
          type: "batch",
          operations: [
            { type: "create", object: a },
            { type: "create", object: b },
          ],
        };
        const first = await change(owner, board.id, command, operationId);
        expect((await change(owner, board.id, command, operationId)).receipt).toEqual(
          first.receipt,
        );
        await expect(
          change(
            owner,
            board.id,
            { type: "batch", operations: [{ type: "create", object: note() }] },
            operationId,
          ),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        const results = await Promise.all([
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "update", id: a.id, expectedVersion: 1, patch: { x: 50 } }],
          }),
          change(editor, board.id, {
            type: "batch",
            operations: [{ type: "update", id: b.id, expectedVersion: 1, patch: { x: 70 } }],
          }),
        ]);
        expect(results).toHaveLength(2);
        await expect(
          change(editor, board.id, {
            type: "batch",
            operations: [
              { type: "update", id: a.id, expectedVersion: 1, patch: { text: "Stale overwrite" } },
            ],
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        expect(
          (await canvases.get(owner, board.id)).objects.map((object) => object.x).sort(),
        ).toEqual([50, 70]);
      });
      it("implements actor-owned undo and redo without rewinding another actor or reusing deleted versions", async () => {
        const board = await create();
        await share(board.id);
        const object = note();
        const created = await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "create", object }],
        });
        await expect(
          change(editor, board.id, {
            type: "undo",
            targetOperationId: created.receipt.operationId,
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        const undone = await change(owner, board.id, {
          type: "undo",
          targetOperationId: created.receipt.operationId,
        });
        expect(undone.board.objects).toHaveLength(0);
        const redone = await change(owner, board.id, {
          type: "redo",
          targetOperationId: created.receipt.operationId,
        });
        expect(redone.board.objects[0]!.version).toBeGreaterThan(1);
        const current = redone.board.objects[0]!;
        const moved = await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "update", id: object.id, expectedVersion: current.version, patch: { x: 80 } },
          ],
        });
        await change(editor, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: object.id,
              expectedVersion: moved.board.objects[0]!.version,
              patch: { text: "My collaborator's latest text" },
            },
          ],
        });
        await expect(
          change(owner, board.id, { type: "undo", targetOperationId: moved.receipt.operationId }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        const latest = (await canvases.get(owner, board.id)).objects[0]!;
        const deleted = await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: object.id, expectedVersion: latest.version }],
        });
        const restored = await change(owner, board.id, {
          type: "undo",
          targetOperationId: deleted.receipt.operationId,
        });
        expect(restored.board.objects[0]!.version).toBeGreaterThan(latest.version);
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: object.id,
                expectedVersion: 1,
                patch: { text: "Ancient stale version" },
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
      });
      it("undoes and redoes successive own changes in action order with monotonic versions", async () => {
        const board = await create(),
          object = note("Initial note");
        const creation: CanvasBoardCommand = {
          type: "batch",
          operations: [{ type: "create", object }],
        };
        const created = await change(owner, board.id, creation);
        const firstEdit = await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "update", id: object.id, expectedVersion: 1, patch: { text: "First edit" } },
          ],
        });
        let latest = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: object.id,
              expectedVersion: firstEdit.board.objects[0]!.version,
              patch: { text: "Second edit" },
            },
          ],
        });
        const secondEdit = latest;
        let version = latest.board.objects[0]!.version;
        for (const [operationId, text] of [
          [secondEdit.receipt.operationId, "First edit"],
          [firstEdit.receipt.operationId, "Initial note"],
          [created.receipt.operationId, null],
        ] as const) {
          expect(latest.board.undoOperationId).toBe(operationId);
          latest = await change(owner, board.id, { type: "undo", targetOperationId: operationId });
          if (text === null) expect(latest.board.objects).toHaveLength(0);
          else {
            expect(latest.board.objects[0]!.text).toBe(text);
            expect(latest.board.objects[0]!.version).toBeGreaterThan(version);
            version = latest.board.objects[0]!.version;
          }
        }
        expect(latest.board.undoOperationId).toBeNull();
        for (const [operationId, text] of [
          [created.receipt.operationId, "Initial note"],
          [firstEdit.receipt.operationId, "First edit"],
          [secondEdit.receipt.operationId, "Second edit"],
        ] as const) {
          expect(latest.board.redoOperationId).toBe(operationId);
          latest = await change(owner, board.id, { type: "redo", targetOperationId: operationId });
          expect(latest.board.objects[0]!.text).toBe(text);
          expect(latest.board.objects[0]!.version).toBeGreaterThan(version);
          version = latest.board.objects[0]!.version;
        }
        expect(latest.board.redoOperationId).toBeNull();
        expect(
          (await change(owner, board.id, creation, created.receipt.operationId)).receipt,
        ).toEqual(created.receipt);
        expect((await canvases.get(owner, board.id)).objects[0]!.text).toBe("Second edit");
      });
      it("preserves overlapping batch and connector-cascade history without undoing a collaborator", async () => {
        const board = await create();
        await share(board.id);
        const a = note("First node"),
          b = note("Second node"),
          connector = CanvasObjectCreateSchema.parse({
            id: randomUUID(),
            type: "connector",
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            from: { objectId: a.id, x: 0, y: 0 },
            to: { objectId: b.id, x: 0, y: 0 },
          });
        const created = await change(owner, board.id, {
          type: "batch",
          operations: [a, b, connector].map((object) => ({ type: "create", object })),
        });
        const edited = await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "update", id: a.id, expectedVersion: 1, patch: { text: "Edited node" } },
            { type: "update", id: b.id, expectedVersion: 1, patch: { x: 80 } },
          ],
        });
        let latest = await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: b.id, expectedVersion: 2 }],
          expectedRelated: [{ id: connector.id, expectedVersion: 1 }],
        });
        const deleted = latest;
        expect(latest.board.objects.map((object) => object.id)).toEqual([a.id]);
        for (const operationId of [
          deleted.receipt.operationId,
          edited.receipt.operationId,
          created.receipt.operationId,
        ]) {
          expect(latest.board.undoOperationId).toBe(operationId);
          latest = await change(owner, board.id, { type: "undo", targetOperationId: operationId });
        }
        expect(latest.board.objects).toHaveLength(0);
        for (const operationId of [
          created.receipt.operationId,
          edited.receipt.operationId,
          deleted.receipt.operationId,
        ]) {
          expect(latest.board.redoOperationId).toBe(operationId);
          latest = await change(owner, board.id, { type: "redo", targetOperationId: operationId });
        }
        expect(latest.board.objects).toHaveLength(1);
        expect(latest.board.objects[0]!.text).toBe("Edited node");
        latest = await change(owner, board.id, {
          type: "undo",
          targetOperationId: deleted.receipt.operationId,
        });
        const editedA = latest.board.objects.find((object) => object.id === a.id)!;
        await change(editor, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: a.id,
              expectedVersion: editedA.version,
              patch: { text: "Collaborator's current text" },
            },
          ],
        });
        const before = await canvases.get(owner, board.id);
        await expect(
          change(owner, board.id, { type: "undo", targetOperationId: edited.receipt.operationId }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        expect((await canvases.get(owner, board.id)).objects).toEqual(before.objects);
      });
      it.each(["no-op", "ABA"] as const)(
        "does not bridge a collaborator's %s version through a later own undo",
        async (mode) => {
          const board = await create();
          await share(board.id);
          const object = note();
          const created = await change(owner, board.id, {
            type: "batch",
            operations: [{ type: "create", object }],
          });
          let edited = await change(editor, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: object.id,
                expectedVersion: 1,
                patch: { x: mode === "ABA" ? 90 : object.x },
              },
            ],
          });
          if (mode === "ABA")
            edited = await change(editor, board.id, {
              type: "batch",
              operations: [
                {
                  type: "update",
                  id: object.id,
                  expectedVersion: edited.board.objects[0]!.version,
                  patch: { x: object.x },
                },
              ],
            });
          const ownEdit = await change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: object.id,
                expectedVersion: edited.board.objects[0]!.version,
                patch: { text: "Own temporary edit" },
              },
            ],
          });
          const undone = await change(owner, board.id, {
            type: "undo",
            targetOperationId: ownEdit.receipt.operationId,
          });
          expect(undone.board.objects[0]!.text).toBe(object.text);
          expect(undone.board.objects[0]!.x).toBe(object.x);
          await expect(
            change(owner, board.id, {
              type: "undo",
              targetOperationId: created.receipt.operationId,
            }),
          ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        },
      );
      it("never reuses a deleted object identifier across actors or rewinds its deletion", async () => {
        const board = await create(),
          object = note();
        await share(board.id);
        const created = await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "create", object }],
        });
        const deleted = await change(editor, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: object.id, expectedVersion: 1 }],
        });
        await expect(
          change(editor, board.id, {
            type: "batch",
            operations: [{ type: "create", object }],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await expect(
          change(owner, board.id, {
            type: "undo",
            targetOperationId: created.receipt.operationId,
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        const restored = await change(editor, board.id, {
          type: "undo",
          targetOperationId: deleted.receipt.operationId,
        });
        expect(restored.board.objects[0]!.version).toBeGreaterThan(1);
        await expect(
          change(owner, board.id, {
            type: "undo",
            targetOperationId: created.receipt.operationId,
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
      });
      it("rejects invalid graph operations atomically and preserves the object budget", async () => {
        const board = await create(),
          object = note();
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: object.id,
                expectedVersion: 1,
                patch: { text: "Should roll back" },
              },
              {
                type: "create",
                object: CanvasObjectCreateSchema.parse({
                  id: randomUUID(),
                  type: "connector",
                  x: 0,
                  y: 0,
                  width: 10,
                  height: 10,
                  from: { objectId: randomUUID(), x: 0, y: 0 },
                  to: { objectId: object.id, x: 0, y: 0 },
                }),
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        expect((await canvases.get(owner, board.id)).objects[0]!.text).toBe("A concrete idea");
      });
      it("keeps pending guest content private, protects references and freezes against legacy phase transitions", async () => {
        const ideas = createIdeaBoardRepository(repository),
          now = new Date(),
          sourceId = randomUUID();
        const source = await ideas.create(
          workspaceId,
          sourceId,
          IdeaBoardCreateSchema.parse({ title: "Workshop", ideasVisible: false }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(now.getTime() + 86400000).toISOString(),
            expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
          },
          now,
        );
        await ideas.hostCommand(workspaceId, source.id, { type: "collect" }, 0, randomUUID(), now);
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(source.id, token, null, now);
        const submitted = await ideas.submitIdea(
          source.id,
          token,
          "Private pending submission",
          randomUUID(),
          now,
        );
        const ideaId = submitted.ownIdeas[0]!.id;
        const board = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            workspaceId,
            title: "Workshop canvas",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
        );
        await share(board.id);
        expect(JSON.stringify(await canvases.get(editor, board.id))).not.toContain(
          "Private pending submission",
        );
        expect((await canvases.getGuest(source.id, token))!.objects).toHaveLength(0);
        const approved = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: submitted.board.revision,
          command: { type: "moderate", ideaId, status: "approved" },
        });
        const ref = approved.board.objects[0]!;
        expect(ref.type).toBe("idea_ref");
        expect(ref.idea?.body).toBe("Private pending submission");
        expect((await canvases.getGuest(source.id, token))!.objects).toHaveLength(0);
        expect((await canvases.get(editor, board.id)).objects).toHaveLength(0);
        await expect(
          change(editor, board.id, {
            type: "batch",
            operations: [
              { type: "update", id: ref.id, expectedVersion: ref.version, patch: { x: 30 } },
            ],
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: ref.id,
                expectedVersion: ref.version,
                patch: { text: "Rewrite a guest" },
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: ref.id,
                expectedVersion: ref.version,
                patch: { type: "sticky" },
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await change(owner, board.id, {
          type: "grant",
          userId: editor.userId,
          role: "facilitator",
        });
        const published = await change(editor, board.id, {
          type: "batch",
          operations: [
            {
              type: "create",
              object: { ...note("A published instruction"), visibility: "published" },
            },
          ],
        });
        await change(owner, board.id, { type: "grant", userId: editor.userId, role: "editor" });
        await expect(
          change(editor, board.id, {
            type: "undo",
            targetOperationId: published.receipt.operationId,
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        const beforeVote = await ideas.getModerator(workspaceId, source.id);
        const raced = await Promise.allSettled([
          ideas.hostCommand(
            workspaceId,
            source.id,
            { type: "start_voting" },
            beforeVote.revision,
            randomUUID(),
            now,
          ),
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "create", object: note("A racing team note") }],
          }),
        ]);
        expect(raced[0]!.status).toBe("fulfilled");
        expect((await canvases.get(owner, board.id)).status).toBe("frozen");
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "create", object: note() }],
          }),
        ).rejects.toMatchObject({ code: "ROOM_CLOSED" });
        expect((await canvases.authorizeGuest(source.id, token)).sourceRevision).toBeGreaterThan(
          beforeVote.revision,
        );
        const closed = await ideas.getModerator(workspaceId, source.id);
        await ideas.hostCommand(
          workspaceId,
          source.id,
          { type: "close" },
          closed.revision,
          randomUUID(),
          now,
        );
        expect((await canvases.get(owner, board.id)).status).toBe("closed");
      });
      it.each([
        { templateId: "possibility-map", occupiedX: [], side: "right" },
        { templateId: "flow-to-action", occupiedX: [1300], side: "left" },
        { templateId: "flow-to-action", occupiedX: [1300, -450], side: "right" },
      ] as const)(
        "keeps approved ideas clear of the $templateId workshop template with placements at $occupiedX",
        async ({ templateId, occupiedX, side }) => {
          const ideas = createIdeaBoardRepository(repository);
          const now = new Date();
          const source = await ideas.create(
            workspaceId,
            randomUUID(),
            IdeaBoardCreateSchema.parse({
              title: "Workshop with submissions",
              moderationEnabled: false,
              ideasVisible: true,
            }),
            randomUUID(),
            {
              participantLimit: 10,
              closesAt: new Date(now.getTime() + 86400000).toISOString(),
              expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
            },
            now,
          );
          await ideas.hostCommand(
            workspaceId,
            source.id,
            { type: "collect" },
            0,
            randomUUID(),
            now,
          );
          const token = createHash("sha256").update(randomUUID()).digest("hex");
          await ideas.join(source.id, token, null, now);
          const first = await ideas.submitIdea(
            source.id,
            token,
            "An idea approved before attachment",
            randomUUID(),
            now,
          );
          const firstId = first.ownIdeas[0]!.id;
          const spatialPositions: Array<{ id: string; x: number }> = [];
          for (const x of occupiedX) {
            const spatial = await ideas.submitIdea(
              source.id,
              token,
              "Spatial idea already placed beside the grid",
              randomUUID(),
              now,
              {
                canvas: IdeaBoardCanvasSchema.parse({
                  schemaVersion: 1,
                  x,
                  y: 40,
                  width: 400,
                  height: 240,
                  objects: [
                    {
                      id: randomUUID(),
                      type: "sticky",
                      x: 10,
                      y: 20,
                      width: 240,
                      height: 160,
                      text: "Keep this idea at its original position",
                    },
                  ],
                }),
              },
            );
            spatialPositions.push({ id: spatial.ownIdeas.at(-1)!.id, x });
          }
          const input = {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            workspaceId,
            title: source.title,
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
            templateId,
          } as const;
          const { board, outcome } = await canvases.createWithOutcome(owner, input);
          expect(outcome).toBe("created");
          expect(await canvases.createWithOutcome(owner, input)).toEqual({
            board,
            outcome: "replayed",
          });
          expect(
            await canvases.createWithOutcome(owner, {
              ...input,
              operationId: randomUUID(),
              templateId: "experience-retro",
            }),
          ).toEqual({ board, outcome: "existing" });
          const reference = board.objects.find((object) => object.id === firstId)!;
          const template = board.objects.filter((object) => object.type !== "idea_ref");
          const templateLeft = Math.min(...template.map((object) => object.x));
          const templateRight = Math.max(...template.map((object) => object.x + object.width));
          const expectClear = ({ x, y, width, height }: typeof reference) => {
            expect(
              template.every(
                (object) =>
                  x + width <= object.x ||
                  object.x + object.width <= x ||
                  y + height <= object.y ||
                  object.y + object.height <= y,
              ),
            ).toBe(true);
          };
          expect(reference).toMatchObject({ x: 0, y: 0, width: 250, height: 190 });
          expectClear(reference);
          for (const { id, x } of spatialPositions) {
            const spatialReference = board.objects.find((object) => object.id === id)!;
            expect(spatialReference).toMatchObject({ x, y: 40, width: 400, height: 240 });
            expectClear(spatialReference);
          }
          if (side === "left") expect(templateRight).toBeLessThan(0);
          else expect(templateLeft).toBeGreaterThan(3 * 280 + 250);
          const moved = await change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: firstId,
                expectedVersion: reference.version,
                patch: { y: -300 },
              },
            ],
          });
          const later = await ideas.submitIdea(
            source.id,
            token,
            "An idea approved after attachment",
            randomUUID(),
            now,
          );
          const laterId = later.ownIdeas.at(-1)!.id;
          const current = await canvases.get(owner, board.id);
          const laterReference = current.objects.find((object) => object.id === laterId)!;
          expect(laterReference).toMatchObject({ x: (occupiedX.length + 1) * 280, y: 0 });
          expectClear(laterReference);
          expect(current.objects.find((object) => object.id === firstId)).toEqual(
            moved.board.objects.find((object) => object.id === firstId),
          );
          expect((await canvases.getGuest(source.id, token))?.objects).toContainEqual(
            laterReference,
          );
        },
      );
      it.each(["autoapproved", "legacy-approved"] as const)(
        "atomically persists %s references before closing directly from collection",
        async (approval) => {
          const ideas = createIdeaBoardRepository(repository),
            now = new Date();
          const source = await ideas.create(
            workspaceId,
            randomUUID(),
            IdeaBoardCreateSchema.parse({
              title: "Direct closure workshop",
              moderationEnabled: approval !== "autoapproved",
              ideasVisible: true,
            }),
            randomUUID(),
            {
              participantLimit: 10,
              closesAt: new Date(now.getTime() + 86400000).toISOString(),
              expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
            },
            now,
          );
          await ideas.hostCommand(
            workspaceId,
            source.id,
            { type: "collect" },
            0,
            randomUUID(),
            now,
          );
          const board = await canvases.create(
            owner,
            CanvasBoardCreateSchema.parse({
              workspaceId,
              title: "Direct closure canvas",
              boardType: "workshop",
              sourceBoardId: source.id,
              operationId: randomUUID(),
            }),
          );
          const token = createHash("sha256").update(randomUUID()).digest("hex");
          await ideas.join(source.id, token, null, now);
          const submitted = await ideas.submitIdea(
            source.id,
            token,
            "Keep the approved workshop idea",
            randomUUID(),
            now,
          );
          const ideaId = submitted.ownIdeas[0]!.id;
          if (approval === "legacy-approved")
            await ideas.hostCommand(
              workspaceId,
              source.id,
              { type: "moderate", ideaId, status: "approved" },
              submitted.board.revision,
              randomUUID(),
              now,
            );
          const current = await ideas.getModerator(workspaceId, source.id);
          expect((await canvases.get(owner, board.id)).objects[0]).toMatchObject({
            id: ideaId,
            type: "idea_ref",
          });
          async function storedReferences() {
            if (!(repository instanceof PostgresRepository)) return null;
            const client = await repository.pool.connect();
            try {
              await client.query("BEGIN");
              await client.query(
                "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true),set_config('app.canvas_user_id',$3,true)",
                [workspaceId, board.id, owner.userId],
              );
              return (
                await client.query<{ id: string }>(
                  "SELECT id FROM canvas_board_objects WHERE board_id=$1 ORDER BY id",
                  [board.id],
                )
              ).rows.map((row) => row.id);
            } finally {
              await client.query("ROLLBACK");
              client.release();
            }
          }
          if (backend === "postgres") expect(await storedReferences()).toEqual([]);
          await expect(
            change(owner, board.id, {
              type: "workshop",
              expectedRevision: current.revision - 1,
              command: { type: "close" },
            }),
          ).rejects.toMatchObject({ code: "STALE_DRAFT" });
          await expect(
            canvases.command(
              owner,
              board.id,
              {
                schemaVersion: 1,
                operationId: randomUUID(),
                command: {
                  type: "workshop",
                  expectedRevision: current.revision,
                  command: { type: "close" },
                },
              },
              new Date(source.closesAt),
            ),
          ).rejects.toMatchObject({ code: "ROOM_CLOSED" });
          expect(await ideas.getModerator(workspaceId, source.id)).toMatchObject({
            status: "collecting",
            revision: current.revision,
          });
          expect((await canvases.get(owner, board.id)).canvasSeq).toBe(0);
          if (backend === "postgres") expect(await storedReferences()).toEqual([]);
          const command: CanvasBoardCommand = {
            type: "workshop",
            expectedRevision: current.revision,
            command: { type: "close" },
          };
          const closed = await change(owner, board.id, command);
          expect(closed.board).toMatchObject({
            status: "closed",
            canvasSeq: 1,
            capabilities: { edit: false },
            sourceBoard: { status: "closed", countsVisible: true },
          });
          expect(closed.board.objects).toHaveLength(1);
          expect(closed.board.objects[0]).toMatchObject({
            id: ideaId,
            idea: { body: "Keep the approved workshop idea", status: "approved" },
          });
          expect(
            (await change(owner, board.id, command, closed.receipt.operationId)).receipt,
          ).toEqual(closed.receipt);
          const reopened = createCanvasBoardRepository(repository);
          expect(await reopened.get(owner, board.id)).toEqual(closed.board);
          expect((await reopened.getGuest(source.id, token))!.objects).toHaveLength(1);
          if (backend === "postgres") expect(await storedReferences()).toEqual([ideaId]);
        },
      );
      it("enforces membership/seat revocation and fresh retained-content deadlines", async () => {
        const board = await create();
        await share(board.id);
        await platform.assignOrganizationUserLicense(org, owner.userId, editor.userId, false);
        await expect(canvases.get(editor, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(canvases.authorize(editor, board.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await expect(
          canvases.get(owner, board.id, new Date(board.expiresAt)),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        const events = await canvases.listOutbox(0, 100);
        expect(events.events.length).toBeGreaterThan(0);
        for (const event of events.events) {
          expect(event).not.toHaveProperty("objects");
          expect(event).not.toHaveProperty("userId");
        }
        const claim = await canvases.claimOutbox();
        expect(claim).not.toBeNull();
        expect(await canvases.completeOutbox(claim!.eventId, randomUUID())).toBe(false);
        expect(await canvases.completeOutbox(claim!.eventId, claim!.leaseToken!)).toBe(true);
      });
      it("exports only safe retained content, removes collaborator identity grants and purges canvas data", async () => {
        const board = await create();
        await share(board.id);
        const object = note("Retained organization content");
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        const exported = (await repository.exportAccount(owner.userId)).canvasBoards;
        expect(JSON.stringify(exported)).toContain("Retained organization content");
        for (const field of ["creationKey", "creationHash", "receipts", "invitations", "tokenHash"])
          expect(JSON.stringify(exported)).not.toContain(field);
        await platform.setOrganizationMember({
          organizationId: org,
          actorId: owner.userId,
          userId: outsider.userId,
          role: "billing",
        });
        const readerInvite = await canvases.invite(owner, board.id, {
          email: outsider.email,
          role: "viewer",
          operationId: randomUUID(),
        });
        await canvases.acceptInvitation(outsider, readerInvite.id);
        await repository.deleteUserIdentity(outsider.userId);
        const retained = await canvases.get(owner, board.id);
        expect(retained.objects[0]!.text).toBe("Retained organization content");
        expect(retained.grants.some((grant) => grant.userId === outsider.userId)).toBe(false);
        await expect(canvases.authorize(outsider, board.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await repository.purgeExpired(new Date(board.expiresAt));
        await expect(canvases.get(owner, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
      });
      it("removes moderated content from derived references and cascades source deletion even after voting freezes", async () => {
        const ideas = createIdeaBoardRepository(repository),
          now = new Date(),
          sourceId = randomUUID();
        const source = await ideas.create(
          workspaceId,
          sourceId,
          IdeaBoardCreateSchema.parse({ title: "Redaction workshop", ideasVisible: true }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(now.getTime() + 86400000).toISOString(),
            expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
          },
          now,
        );
        await ideas.hostCommand(workspaceId, source.id, { type: "collect" }, 0, randomUUID(), now);
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(source.id, token, null, now);
        const submission = await ideas.submitIdea(
          source.id,
          token,
          "REMOVE THIS PRIVATE TEXT",
          randomUUID(),
          now,
        );
        const ideaId = submission.ownIdeas[0]!.id;
        const board = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            workspaceId,
            title: "Redaction canvas",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
        );
        const approval = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: submission.board.revision,
          command: { type: "moderate", ideaId, status: "approved" },
        });
        const ref = approval.board.objects[0]!;
        const moved = await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "update", id: ref.id, expectedVersion: ref.version, patch: { x: 120 } },
          ],
        });
        await change(owner, board.id, {
          type: "workshop",
          expectedRevision: moved.board.sourceBoard!.revision,
          command: { type: "moderate", ideaId, status: "removed" },
        });
        expect(JSON.stringify(await canvases.get(owner, board.id))).not.toContain(
          "REMOVE THIS PRIVATE TEXT",
        );
        expect(JSON.stringify(await canvases.getGuest(source.id, token))).not.toContain(
          "REMOVE THIS PRIVATE TEXT",
        );
        await expect(
          change(owner, board.id, { type: "undo", targetOperationId: moved.receipt.operationId }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        const second = await ideas.submitIdea(
          source.id,
          token,
          "Another approved idea",
          randomUUID(),
          now,
        );
        const secondId = second.ownIdeas.at(-1)!.id;
        const nextApproval = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: second.board.revision,
          command: { type: "moderate", ideaId: secondId, status: "approved" },
        });
        const frozen = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: nextApproval.board.sourceBoard!.revision,
          command: { type: "start_voting" },
        });
        expect(frozen.board.status).toBe("frozen");
        const invitation = await canvases.invite(owner, board.id, {
          email: editor.email,
          role: "viewer",
          operationId: randomUUID(),
        });
        await canvases.acceptInvitation(editor, invitation.id);
        await canvases.revokeGrant(owner, board.id, editor.userId);
        const closed = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: frozen.board.sourceBoard!.revision,
          command: { type: "close" },
        });
        expect(closed.board.status).toBe("closed");
        await ideas.delete(workspaceId, source.id);
        await expect(canvases.get(owner, board.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
      });
      it.each([1, 2, 3] as const)(
        "upcasts actual stored V%s scenes and inverse history without rewriting accepted fingerprints or checkpoints",
        async (legacyVersion) => {
          const id = randomUUID(),
            objectId = randomUUID(),
            now = new Date().toISOString();
          const hash = (value: unknown) =>
            createHash("sha256").update(stablePlatformJson(value)).digest("hex");
          const createSchema = [
            CanvasBoardCreateV1Schema,
            CanvasBoardCreateV2Schema,
            CanvasBoardCreateV3Schema,
          ][legacyVersion - 1]!;
          const mutationSchema = [
            CanvasBoardMutationV1Schema,
            CanvasBoardMutationV2Schema,
            CanvasBoardMutationV3Schema,
          ][legacyVersion - 1]!;
          const input = createSchema.parse({
            schemaVersion: legacyVersion,
            workspaceId,
            title: "An actual V1 document",
            boardType: "team",
            operationId: randomUUID(),
          });
          const creation = mutationSchema.parse({
            schemaVersion: legacyVersion,
            operationId: randomUUID(),
            command: {
              type: "batch",
              operations: [
                {
                  type: "create",
                  object: {
                    id: objectId,
                    type: "sticky",
                    x: 10,
                    y: 20,
                    width: 240,
                    height: 160,
                    text: "Original V1 text",
                  },
                },
              ],
            },
          });
          const edit = mutationSchema.parse({
            schemaVersion: legacyVersion,
            operationId: randomUUID(),
            command: {
              type: "batch",
              operations: [
                {
                  type: "update",
                  id: objectId,
                  expectedVersion: 1,
                  patch: { text: "Edited V1 text" },
                },
              ],
            },
          });
          const operation =
            creation.command.type === "batch" ? creation.command.operations[0] : null;
          if (operation?.type !== "create") throw new Error("Expected legacy creation fixture");
          const original = { ...operation.object, version: 1 },
            edited = { ...original, text: "Edited V1 text", version: 2 };
          const board = {
            id,
            schemaVersion: legacyVersion,
            workspaceId,
            organizationId: org,
            ownerUserId: owner.userId,
            title: input.title,
            boardType: "team",
            sourceBoardId: null,
            status: "active",
            canvasSeq: 2,
            createdAt: now,
            updatedAt: now,
            expiresAt: new Date(Date.now() + 365 * 86400000).toISOString(),
            creationKey: input.operationId,
            creationHash: hash(input),
            uploadCount: 0,
            uploadBytes: 0,
          };
          const receipts = [
            {
              operationId: creation.operationId,
              actorId: owner.userId,
              hash: hash(creation),
              canvasSeq: 1,
              type: "batch",
              before: [],
              after: [original],
              undone: false,
              undoable: true,
              objectVersions: { [objectId]: 1 },
            },
            {
              operationId: edit.operationId,
              actorId: owner.userId,
              hash: hash(edit),
              canvasSeq: 2,
              type: "batch",
              before: [original],
              after: [edited],
              undone: false,
              undoable: true,
              objectVersions: { [objectId]: 2 },
            },
          ];
          expect(original).not.toHaveProperty("fontSize");
          if (legacyVersion === 1) expect(original).not.toHaveProperty("geometricGroupId");
          const checkpoint = {
            metadata: {
              id: randomUUID(),
              name: "Immutable legacy checkpoint",
              version: 1,
              createdAt: now,
              createdBy: owner.userId,
              canvasSeq: 2,
              objectCount: 1,
            },
            objects: [edited],
          };
          if (repository instanceof MemoryRepository) {
            repository
              .getOrCreateLifecycleExtension(
                "canvasBoards",
                () => new MemoryCanvasBoards(repository as MemoryRepository),
              )
              .rows.set(
                id,
                structuredClone({
                  board,
                  objects: [edited],
                  grants: [],
                  invitations: [],
                  receipts,
                  facilitation: {
                    threads: [],
                    versions: [checkpoint],
                    timer: {
                      revision: 0,
                      status: "idle",
                      durationSeconds: null,
                      remainingMs: 0,
                      deadlineAt: null,
                    },
                  },
                }) as unknown as CanvasState,
              );
          } else if (repository instanceof PostgresRepository) {
            const client = await repository.pool.connect();
            try {
              await client.query("BEGIN");
              await client.query(
                "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true),set_config('app.canvas_user_id',$3,true)",
                [workspaceId, id, owner.userId],
              );
              await client.query(
                "INSERT INTO canvas_boards(id,workspace_id,organization_id,owner_user_id,board_type,title,status,canvas_seq,creation_key,creation_hash,created_at,updated_at,expires_at,schema_version) VALUES($1,$2,$3,$4,'team',$5,'active',2,$6,$7,$8,$8,$9,$10)",
                [
                  id,
                  workspaceId,
                  org,
                  owner.userId,
                  input.title,
                  input.operationId,
                  hash(input),
                  now,
                  board.expiresAt,
                  legacyVersion,
                ],
              );
              await client.query(
                "INSERT INTO canvas_board_objects(board_id,workspace_id,id,version,data) VALUES($1,$2,$3,2,$4)",
                [id, workspaceId, objectId, edited],
              );
              for (const receipt of receipts)
                await client.query(
                  "INSERT INTO canvas_board_receipts(board_id,workspace_id,actor_id,operation_id,data) VALUES($1,$2,$3,$4,$5)",
                  [id, workspaceId, owner.userId, receipt.operationId, receipt],
                );
              const { createdBy, ...metadata } = checkpoint.metadata;
              await client.query(
                "INSERT INTO canvas_board_versions(board_id,workspace_id,id,created_by,created_at,data,objects) VALUES($1,$2,$3,$4,$5,$6,$7)",
                [
                  id,
                  workspaceId,
                  metadata.id,
                  createdBy,
                  now,
                  metadata,
                  JSON.stringify(checkpoint.objects),
                ],
              );
              await client.query("COMMIT");
            } catch (error) {
              await client.query("ROLLBACK");
              throw error;
            } finally {
              client.release();
            }
          }
          const read = await canvases.get(owner, id);
          expect(read).toMatchObject({
            schemaVersion: 4,
            objects: [
              {
                id: objectId,
                geometricGroupId: null,
                version: 2,
                fontSize: 16,
                strokeWidth: 2,
                opacity: 1,
              },
            ],
          });
          const saved = await canvases.getVersion(owner, id, checkpoint.metadata.id);
          expect(saved.schemaVersion).toBe(3);
          expect(saved.objects[0]).toMatchObject({ fontSize: 16, opacity: 1, version: 2 });
          expect(await canvases.getCreation(owner, input)).toEqual({ id, workspaceId });
          expect((await canvases.command(owner, id, edit)).receipt).toEqual({
            operationId: edit.operationId,
            canvasSeq: 2,
            type: "batch",
          });
          await change(owner, id, { type: "undo", targetOperationId: edit.operationId });
          const empty = await change(owner, id, {
            type: "undo",
            targetOperationId: creation.operationId,
          });
          expect(empty.board.objects).toEqual([]);
          await change(owner, id, { type: "redo", targetOperationId: creation.operationId });
          const restored = await change(owner, id, {
            type: "redo",
            targetOperationId: edit.operationId,
          });
          expect(restored.board.objects[0]).toMatchObject({
            text: "Edited V1 text",
            geometricGroupId: null,
          });
          expect((await canvases.command(owner, id, creation)).receipt.canvasSeq).toBe(1);
          expect((await canvases.create(owner, input)).id).toBe(id);
          if (repository instanceof MemoryRepository) {
            const retained = repository
              .getOrCreateLifecycleExtension(
                "canvasBoards",
                () => new MemoryCanvasBoards(repository as MemoryRepository),
              )
              .rows.get(id)!;
            expect(retained.board).toMatchObject({ schemaVersion: 4, creationHash: hash(input) });
            expect(retained.facilitation!.versions[0]).toEqual(checkpoint);
            for (const receipt of receipts)
              expect(
                retained.receipts.find((entry) => entry.operationId === receipt.operationId)!.hash,
              ).toBe(receipt.hash);
          } else if (repository instanceof PostgresRepository) {
            const client = await repository.pool.connect();
            try {
              await client.query("BEGIN");
              await client.query(
                "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true),set_config('app.canvas_user_id',$3,true)",
                [workspaceId, id, owner.userId],
              );
              expect(
                (
                  await client.query(
                    "SELECT schema_version,creation_hash FROM canvas_boards WHERE id=$1",
                    [id],
                  )
                ).rows[0],
              ).toEqual({ schema_version: 4, creation_hash: hash(input) });
              expect(
                (
                  await client.query(
                    "SELECT objects FROM canvas_board_versions WHERE board_id=$1 AND id=$2",
                    [id, checkpoint.metadata.id],
                  )
                ).rows[0].objects,
              ).toEqual(checkpoint.objects);
              for (const receipt of receipts)
                expect(
                  (
                    await client.query(
                      "SELECT data->>'hash' AS hash FROM canvas_board_receipts WHERE board_id=$1 AND operation_id=$2",
                      [id, receipt.operationId],
                    )
                  ).rows[0].hash,
                ).toBe(receipt.hash);
            } finally {
              await client.query("ROLLBACK");
              client.release();
            }
          }
        },
      );
      it("copies a pinned workshop diagram with fresh frame and connector relations", async () => {
        const ideas = createIdeaBoardRepository(repository);
        const now = new Date();
        const sessionId = randomUUID();
        await repository.createCreatorSession({
          id: sessionId,
          userId: owner.userId,
          tokenHash: randomUUID(),
          activeWorkspaceId: workspaceId,
          expiresAt: new Date(+now + 86_400_000),
          createdAt: now,
        });
        const workshop = async (title: string) => {
          const board = await ideas.create(
            workspaceId,
            randomUUID(),
            IdeaBoardCreateSchema.parse({ title, moderationEnabled: false, ideasVisible: true }),
            randomUUID(),
            {
              participantLimit: 10,
              closesAt: new Date(+now + 86_400_000).toISOString(),
              expiresAt: new Date(+now + 2 * 86_400_000).toISOString(),
            },
            now,
          );
          await ideas.hostCommand(workspaceId, board.id, { type: "collect" }, 0, randomUUID(), now);
          const token = createHash("sha256").update(randomUUID()).digest("hex");
          await ideas.join(board.id, token, null, now);
          return { board, token };
        };
        const canvasInput = (board: { id: string; title: string }) => ({
          schemaVersion: CANVAS_SCHEMA_VERSION,
          workspaceId,
          title: board.title,
          boardType: "workshop" as const,
          sourceBoardId: board.id,
          operationId: randomUUID(),
        });
        const original = await workshop("Original diagram workshop");
        const participantShapeId = randomUUID();
        const submitted = await ideas.submitIdea(
          original.board.id,
          original.token,
          "Source participant contribution",
          randomUUID(),
          now,
          {
            canvas: IdeaBoardCanvasSchema.parse({
              schemaVersion: 1,
              x: -600,
              y: 800,
              width: 240,
              height: 160,
              objects: [
                {
                  id: participantShapeId,
                  type: "sticky",
                  x: 15,
                  y: 20,
                  width: 180,
                  height: 120,
                  text: "Source participant diagram text",
                },
              ],
            }),
          },
        );
        const participantIdeaId = submitted.ownIdeas[0]!.id;
        const source = await canvases.create(owner, canvasInput(original.board), now);
        const outer = CanvasObjectCreateSchema.parse({
          ...note("Outer frame title"),
          type: "frame",
          x: 500,
          y: 200,
          width: 600,
          height: 420,
          visibility: "published",
        });
        const inner = CanvasObjectCreateSchema.parse({
          ...outer,
          id: randomUUID(),
          parentId: outer.id,
          text: "Nested frame title",
          x: 550,
          y: 250,
          width: 300,
          height: 250,
          zIndex: 1,
        });
        const start = CanvasObjectCreateSchema.parse({
          ...note("Start label"),
          parentId: inner.id,
          x: 570,
          y: 285,
          width: 150,
          height: 95,
          zIndex: 2,
        });
        const finish = CanvasObjectCreateSchema.parse({
          ...note("Finish label"),
          type: "rect",
          parentId: outer.id,
          x: 900,
          y: 500,
          width: 200,
          height: 100,
          zIndex: 3,
        });
        const link = CanvasObjectCreateSchema.parse({
          ...note("Original connector label"),
          type: "connector",
          parentId: outer.id,
          x: -5000,
          y: 5000,
          from: { objectId: start.id, x: -5000, y: 5000, anchor: "right" },
          to: { objectId: finish.id, x: -4900, y: 5100, anchor: "right" },
          routing: "elbow",
          lineStyle: "dashed",
          lineColor: "blue",
          strokeWidth: 12,
          zIndex: 4,
        });
        const participantLink = CanvasObjectCreateSchema.parse({
          ...link,
          id: randomUUID(),
          to: { objectId: participantIdeaId, x: -600, y: 800, anchor: "top" },
          text: "Source participant connector label",
        });
        const authored = [outer, inner, start, finish, link, participantLink];
        await change(owner, source.id, {
          type: "batch",
          operations: authored.map((object) => ({ type: "create", object })),
        });

        const { layout: legacy } = await canvases.getWorkshopCanvasLayout(
          owner,
          source.id,
          workspaceId,
          now,
        );
        expect(legacy.ref).not.toHaveProperty("format");
        expect(legacy.objects).toEqual([
          { type: "frame", x: 0, y: 0, width: 600, height: 420, color: "yellow" },
        ]);
        const { layout } = await canvases.getWorkshopCanvasLayout(
          owner,
          source.id,
          workspaceId,
          now,
          "structured",
        );
        expect(layout.ref).toEqual({ ...legacy.ref, format: "structured" });
        expect(layout.objects).toMatchObject([
          { type: "frame", x: 0, y: 0, width: 600, height: 420 },
          { type: "frame", x: 50, y: 50, parentIndex: 0 },
          { type: "sticky", x: 70, y: 85, parentIndex: 1 },
          { type: "rect", x: 400, y: 300, parentIndex: 0 },
          {
            type: "connector",
            parentIndex: 0,
            from: { objectIndex: 2, anchor: "right" },
            to: { objectIndex: 3, anchor: "right" },
            routing: "elbow",
            lineStyle: "dashed",
            lineColor: "blue",
            strokeWidth: 12,
          },
        ]);
        const preview = JSON.stringify(layout.objects);
        for (const object of authored) {
          expect(preview).not.toContain(object.id);
          expect(preview).not.toContain(object.text);
        }
        expect(preview).not.toContain(participantIdeaId);
        expect(preview).not.toContain(participantShapeId);
        expect(preview).not.toContain("Source participant");
        expect(preview).not.toContain("5000");

        const target = await workshop("Independent diagram workshop");
        await ideas.submitIdea(
          target.board.id,
          target.token,
          "Idea in the grid",
          randomUUID(),
          now,
        );
        await ideas.submitIdea(
          target.board.id,
          target.token,
          "Idea beside the grid",
          randomUUID(),
          now,
          {
            canvas: IdeaBoardCanvasSchema.parse({
              schemaVersion: 1,
              x: 1120,
              y: 0,
              width: 300,
              height: 240,
              objects: [{ id: randomUUID(), type: "sticky", x: 0, y: 0, width: 240, height: 160 }],
            }),
          },
        );
        const input = { ...canvasInput(target.board), workshopLayout: layout.ref };
        const { board, outcome } = await canvases.createWithOutcome(owner, input, now, {
          sessionId,
        });
        expect(outcome).toBe("created");
        const copied = board.objects
          .filter(({ type }) => type !== "idea_ref")
          .sort((a, b) => a.zIndex - b.zIndex);
        const [newOuter, newInner, newStart, newFinish, newLink] = copied;
        expect(copied).toHaveLength(5);
        expect(newLink?.type).toBe("connector");
        if (newLink?.type !== "connector") throw new Error("Expected the copied connector");
        expect(newInner?.parentId).toBe(newOuter?.id);
        expect(newStart?.parentId).toBe(newInner?.id);
        expect(newFinish?.parentId).toBe(newOuter?.id);
        expect(newLink).toMatchObject({
          parentId: newOuter?.id,
          routing: "elbow",
          lineStyle: "dashed",
          lineColor: "blue",
          strokeWidth: 12,
        });
        expect(newLink.from).toMatchObject({ objectId: newStart?.id, anchor: "right" });
        expect(newLink.to).toMatchObject({ objectId: newFinish?.id, anchor: "right" });
        for (const endpoint of [newLink.from, newLink.to])
          expect(endpoint).toMatchObject(canvasDiagramPort(endpoint, copied));
        const { bounds } = canvasConnectorGeometry(newLink, copied);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(-40);
        expect(newOuter!.x + newOuter!.width).toBeLessThan(0);
        expect(copied).toEqual(
          copied.map(() => expect.objectContaining({ text: "", visibility: "team", version: 1 })),
        );
        const stored = JSON.stringify(board.objects);
        for (const id of [...authored.map(({ id }) => id), participantIdeaId, participantShapeId])
          expect(stored).not.toContain(id);
        const targetIdeas = board.objects.filter(({ type }) => type === "idea_ref");
        expect(targetIdeas.map(({ x }) => x).sort((a, b) => a - b)).toEqual([0, 1120]);
        expect((await canvases.getGuest(target.board.id, target.token))?.objects).toHaveLength(2);
        expect(await canvases.createWithOutcome(owner, input, now, { sessionId })).toEqual({
          board,
          outcome: "replayed",
        });
        await expect(
          canvases.createWithOutcome(owner, { ...input, workshopLayout: legacy.ref }, now, {
            sessionId,
          }),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      });
      it("copies only an owned workshop layout and keeps the accepted copy after source removal", async () => {
        const ideas = createIdeaBoardRepository(repository);
        const now = new Date();
        const sessionId = randomUUID();
        const sessionTokenHash = randomUUID();
        const session = { sessionId };
        await repository.createCreatorSession({
          id: sessionId,
          userId: owner.userId,
          tokenHash: sessionTokenHash,
          activeWorkspaceId: workspaceId,
          expiresAt: new Date(+now + 7 * 86_400_000),
          createdAt: now,
        });
        const workshop = (title: string, windowDays = 1) =>
          ideas.create(
            workspaceId,
            randomUUID(),
            IdeaBoardCreateSchema.parse({ title, moderationEnabled: false, ideasVisible: true }),
            randomUUID(),
            {
              participantLimit: 10,
              closesAt: new Date(+now + windowDays * 86_400_000).toISOString(),
              expiresAt: new Date(+now + (windowDays + 1) * 86_400_000).toISOString(),
            },
            now,
          );
        const canvasInput = (board: { id: string; title: string }) => ({
          schemaVersion: CANVAS_SCHEMA_VERSION,
          workspaceId,
          title: board.title,
          boardType: "workshop" as const,
          sourceBoardId: board.id,
          operationId: randomUUID(),
        });

        const original = await workshop("Original workshop");
        const source = await canvases.create(owner, canvasInput(original), now);
        await expect(
          canvases.getWorkshopCanvasLayout(owner, source.id, workspaceId, now),
        ).rejects.toMatchObject({ code: "WORKSHOP_LAYOUT_UNAVAILABLE" });
        const sticky = {
          ...note("Original workshop's private text"),
          visibility: "published",
        } as const;
        await change(owner, source.id, {
          type: "batch",
          operations: [
            { type: "create", object: sticky },
            {
              type: "create",
              object: CanvasObjectCreateSchema.parse({
                ...note("Original workshop's private heading"),
                type: "text",
                x: 500,
              }),
            },
          ],
        });
        await share(source.id);
        const { layout: checked, expiresAt } = await canvases.getWorkshopCanvasLayout(
          owner,
          source.id,
          workspaceId,
        );
        expect(expiresAt).toBe(Date.parse(source.expiresAt));
        expect(checked.objects).toEqual([
          { type: "sticky", x: 0, y: 0, width: 240, height: 160, color: "yellow" },
        ]);
        expect(checked.ref.canvasId).toBe(source.id);
        await expect(
          canvases.getWorkshopCanvasLayout(editor, source.id, workspaceId),
        ).rejects.toMatchObject({ code: "WORKSHOP_LAYOUT_UNAVAILABLE" });
        await expect(
          canvases.getWorkshopCanvasLayout(owner, source.id, outsider.workspaceId),
        ).rejects.toMatchObject({ code: "WORKSHOP_LAYOUT_UNAVAILABLE" });

        const target = await workshop("Independent follow-up", 3);
        await ideas.hostCommand(workspaceId, target.id, { type: "collect" }, 0, randomUUID(), now);
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(target.id, token, null, now);
        const guest = await ideas.submitIdea(
          target.id,
          token,
          "The follow-up's own idea",
          randomUUID(),
          now,
          {
            canvas: IdeaBoardCanvasSchema.parse({
              schemaVersion: 1,
              x: 1130,
              y: 0,
              width: 300,
              height: 240,
              objects: [
                { id: randomUUID(), type: "sticky", x: 10, y: 20, width: 240, height: 160 },
              ],
            }),
          },
        );
        const ownIdeaId = guest.ownIdeas[0]!.id;
        await change(owner, source.id, {
          type: "batch",
          operations: [
            { type: "update", id: sticky.id, expectedVersion: 1, patch: { width: 260 } },
          ],
        });
        const input = { ...canvasInput(target), workshopLayout: checked.ref };
        await expect(canvases.createWithOutcome(owner, input, now, session)).rejects.toMatchObject({
          code: "WORKSHOP_LAYOUT_UNAVAILABLE",
        });
        const closing = await ideas.getModerator(workspaceId, original.id, now);
        await ideas.hostCommand(
          workspaceId,
          original.id,
          { type: "close" },
          closing.revision,
          randomUUID(),
          now,
        );
        const { layout: reviewed } = await canvases.getWorkshopCanvasLayout(
          owner,
          source.id,
          workspaceId,
        );
        const approved = { ...input, workshopLayout: reviewed.ref };

        const switching = withReadTransaction((tx) => ({
          ...tx,
          access: async (...args) => {
            const access = await tx.access(...args);
            await repository.setCreatorSessionWorkspace(
              sessionTokenHash,
              owner.userId,
              owner.workspaceId,
            );
            return access;
          },
        }));
        await expect(
          switching.createWithOutcome(owner, approved, now, session),
        ).rejects.toMatchObject({
          code: "SETUP_CONTEXT_CHANGED",
        });
        await expect(canvases.getCreation(owner, approved)).resolves.toBeNull();
        expect(
          await repository.setCreatorSessionWorkspace(sessionTokenHash, owner.userId, workspaceId),
        ).toBe(true);
        await expect(canvases.createWithOutcome(owner, approved, now)).rejects.toMatchObject({
          code: "SETUP_CONTEXT_CHANGED",
        });
        if (repository instanceof MemoryRepository) {
          const switchingDuringWrite = withReadTransaction((tx) => ({
            ...tx,
            put: async (state, insert) => {
              await tx.put(state, insert);
              await repository.setCreatorSessionWorkspace(
                sessionTokenHash,
                owner.userId,
                owner.workspaceId,
              );
            },
          }));
          await expect(
            switchingDuringWrite.createWithOutcome(owner, approved, now, session),
          ).rejects.toMatchObject({ code: "SETUP_CONTEXT_CHANGED" });
          await expect(canvases.getCreation(owner, approved)).resolves.toBeNull();
          expect(
            await repository.setCreatorSessionWorkspace(
              sessionTokenHash,
              owner.userId,
              workspaceId,
            ),
          ).toBe(true);
        }
        let commitClock = now;
        const lateCopy = withReadTransaction((tx) => ({
          ...tx,
          put: async (state, insert) => {
            await tx.put(state, insert);
            commitClock = new Date(source.expiresAt);
          },
        }));
        await expect(
          lateCopy.createWithOutcome(owner, approved, () => commitClock, session),
        ).rejects.toMatchObject({ code: "WORKSHOP_LAYOUT_UNAVAILABLE" });
        await expect(canvases.getCreation(owner, approved)).resolves.toBeNull();
        const { board, outcome } = await canvases.createWithOutcome(owner, approved, now, session);
        expect(outcome).toBe("created");
        const copied = board.objects.find(({ type }) => type === "sticky")!;
        expect(copied).toMatchObject({ width: 260, height: 160, text: "", visibility: "team" });
        expect(copied.x + copied.width).toBeLessThan(0);
        expect(copied.id).not.toBe(sticky.id);
        expect(board.objects).toHaveLength(2);
        expect(board.objects).toContainEqual(expect.objectContaining({ id: ownIdeaId, x: 1130 }));
        expect((await canvases.getGuest(target.id, token))?.objects).toEqual([
          expect.objectContaining({ id: ownIdeaId }),
        ]);
        expect((await canvases.get(owner, source.id)).objects).toContainEqual(
          expect.objectContaining({ id: sticky.id, text: sticky.text }),
        );

        await create();
        const nextWorkshop = await workshop("Fresh follow-up");
        const list = (targetId: string, cursor?: string, clock = now) =>
          canvases.listWorkshopCanvasLayouts(
            owner,
            workspaceId,
            targetId,
            { limit: 1, cursor },
            clock,
          );
        const page = await list(nextWorkshop.id);
        const byId = [source, board].sort((a, b) => a.id.localeCompare(b.id));
        expect(page).toEqual({
          canvases: [{ id: byId[0]!.id, title: byId[0]!.title }],
          nextCursor: byId[0]!.id,
        });
        expect(await list(nextWorkshop.id, page.nextCursor!)).toEqual({
          canvases: [{ id: byId[1]!.id, title: byId[1]!.title }],
          nextCursor: null,
        });
        expect(await list(target.id)).toEqual({
          canvases: [{ id: source.id, title: source.title }],
          nextCursor: null,
        });
        expect(await list(nextWorkshop.id, undefined, new Date(source.expiresAt))).toEqual({
          canvases: [{ id: board.id, title: board.title }],
          nextCursor: null,
        });
        await expect(
          canvases.listWorkshopCanvasLayouts(
            outsider,
            workspaceId,
            nextWorkshop.id,
            { limit: 1 },
            now,
          ),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });

        await canvases.delete(owner, source.id);
        expect(await canvases.getCreation(owner, approved)).toEqual({ id: board.id, workspaceId });
        expect(await canvases.createWithOutcome(owner, approved, now, session)).toEqual({
          board,
          outcome: "replayed",
        });
        expect(
          await canvases.createWithOutcome(
            owner,
            { ...approved, operationId: randomUUID() },
            now,
            session,
          ),
        ).toEqual({ board, outcome: "existing" });
        await expect(
          canvases.createWithOutcome(
            owner,
            {
              ...canvasInput(nextWorkshop),
              workshopLayout: reviewed.ref,
            },
            now,
            session,
          ),
        ).rejects.toMatchObject({ code: "WORKSHOP_LAYOUT_UNAVAILABLE" });
      });
      it("keeps accepted V1 fingerprints while creating and replaying atomic V2 templates", async () => {
        const board = await create();
        const mutation = CanvasBoardMutationV1Schema.parse({
          schemaVersion: 1,
          operationId: randomUUID(),
          command: {
            type: "batch",
            operations: [
              {
                type: "create",
                object: {
                  id: randomUUID(),
                  type: "sticky",
                  x: 10,
                  y: 20,
                  width: 240,
                  height: 160,
                  text: "A V1 operation",
                },
              },
            ],
          },
        });
        const first = await canvases.command(owner, board.id, mutation);
        expect(first.board.schemaVersion).toBe(4);
        const object = first.board.objects[0]!;
        const next = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: object.id,
              expectedVersion: object.version,
              patch: { geometricGroupId: randomUUID(), text: "V2 content" },
            },
          ],
        });
        const replay = await canvases.command(owner, board.id, mutation);
        expect(replay.receipt).toEqual(first.receipt);
        expect(replay.board.objects).toEqual(next.board.objects);
        const input = CanvasBoardCreateSchema.parse({
          schemaVersion: 2,
          workspaceId,
          title: "Original experience retrospective",
          boardType: "team",
          templateId: "experience-retro",
          operationId: randomUUID(),
        });
        const templated = await canvases.create(owner, input);
        expect(templated.objects.length).toBeGreaterThan(10);
        expect(templated.objects.length).toBeLessThanOrEqual(40);
        expect(templated.objects.some((entry) => entry.type === "frame")).toBe(true);
        expect(await canvases.create(owner, input)).toEqual(templated);
        expect(await canvases.getCreation(owner, input)).toEqual({ id: templated.id, workspaceId });
        await expect(
          canvases.getCreation(owner, {
            ...input,
            schemaVersion: 2,
            templateId: "project-kickoff",
          }),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      });
      it("moves complete fractional frame descendants and geometric groups with one undoable batch", async () => {
        const board = await create(),
          group = randomUUID();
        const frame = CanvasObjectCreateSchema.parse({
            ...note(),
            type: "frame",
            x: 0.1,
            y: 0.2,
            width: 800,
            height: 600,
          }),
          nested = CanvasObjectCreateSchema.parse({
            ...note(),
            type: "frame",
            x: 20.3,
            y: 30.4,
            parentId: frame.id,
          }),
          child = CanvasObjectCreateSchema.parse({
            ...note(),
            x: 32.7,
            y: 45.9,
            parentId: nested.id,
          }),
          a = CanvasObjectCreateSchema.parse({
            ...note(),
            x: 310.1,
            y: 240.2,
            parentId: frame.id,
            geometricGroupId: group,
          }),
          b = CanvasObjectCreateSchema.parse({
            ...note(),
            x: 550.4,
            y: 240.2,
            parentId: frame.id,
            geometricGroupId: group,
          });
        const objects = [frame, nested, child, a, b];
        await change(owner, board.id, {
          type: "batch",
          operations: objects.map((object) => ({ type: "create", object })),
        });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              { type: "update", id: frame.id, expectedVersion: 1, patch: { x: frame.x + 0.3 } },
            ],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "update", id: a.id, expectedVersion: 1, patch: { x: a.x + 0.3 } }],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        const moved = await change(owner, board.id, {
          type: "batch",
          operations: objects.map((object) => ({
            type: "update",
            id: object.id,
            expectedVersion: 1,
            patch: { x: object.x + 0.3, y: object.y + 0.7 },
          })),
        });
        for (const original of objects)
          expect(moved.board.objects.find((entry) => entry.id === original.id)).toMatchObject({
            x: original.x + 0.3,
            y: original.y + 0.7,
            version: 2,
          });
        const undone = await change(owner, board.id, {
          type: "undo",
          targetOperationId: moved.receipt.operationId,
        });
        for (const original of objects)
          expect(undone.board.objects.find((entry) => entry.id === original.id)).toMatchObject({
            x: original.x,
            y: original.y,
          });
        const currentFrame = undone.board.objects.find((entry) => entry.id === frame.id)!;
        const resized = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: frame.id,
              expectedVersion: currentFrame.version,
              patch: { width: 900 },
            },
          ],
        });
        expect(resized.board.objects.find((entry) => entry.id === child.id)).toEqual(
          undone.board.objects.find((entry) => entry.id === child.id),
        );
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: frame.id,
                expectedVersion: resized.board.objects.find((entry) => entry.id === frame.id)!
                  .version,
                patch: { parentId: nested.id },
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      });
      it("requires exact lock-only changes from every role and respects locked ancestors", async () => {
        const board = await create();
        await share(board.id);
        const frame = CanvasObjectCreateSchema.parse({ ...note(), type: "frame" }),
          child = CanvasObjectCreateSchema.parse({ ...note(), parentId: frame.id });
        await change(owner, board.id, {
          type: "batch",
          operations: [frame, child].map((object) => ({ type: "create", object })),
        });
        const locked = await change(editor, board.id, {
          type: "batch",
          operations: [
            { type: "update", id: frame.id, expectedVersion: 1, patch: { locked: true } },
          ],
        });
        for (const actor of [owner, editor]) {
          await expect(
            change(actor, board.id, {
              type: "batch",
              operations: [
                {
                  type: "update",
                  id: frame.id,
                  expectedVersion: 2,
                  patch: { locked: false, text: "A disguised edit" },
                },
              ],
            }),
          ).rejects.toMatchObject({ code: "FORBIDDEN" });
          await expect(
            change(actor, board.id, {
              type: "batch",
              operations: [
                {
                  type: "update",
                  id: child.id,
                  expectedVersion: 1,
                  patch: { text: "Edit under a locked parent" },
                },
              ],
            }),
          ).rejects.toMatchObject({ code: "FORBIDDEN" });
        }
        const undo = await change(editor, board.id, {
          type: "undo",
          targetOperationId: locked.receipt.operationId,
        });
        expect(undo.board.objects.find((entry) => entry.id === frame.id)!.locked).toBe(false);
        const relocked = await change(editor, board.id, {
          type: "redo",
          targetOperationId: locked.receipt.operationId,
        });
        await change(editor, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: frame.id,
              expectedVersion: relocked.board.objects.find((entry) => entry.id === frame.id)!
                .version,
              patch: { locked: false },
            },
          ],
        });
        const edited = await change(editor, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: child.id,
              expectedVersion: 1,
              patch: { text: "An authorized edit" },
            },
          ],
        });
        expect(edited.board.objects.find((entry) => entry.id === child.id)!.text).toBe(
          "An authorized edit",
        );
      });
      it("fences implicit child and connector cleanup, including affected-object limits", async () => {
        const board = await create(),
          frame = CanvasObjectCreateSchema.parse({ ...note(), type: "frame" }),
          child = CanvasObjectCreateSchema.parse({ ...note(), parentId: frame.id }),
          connector = CanvasObjectCreateSchema.parse({
            ...note(),
            type: "connector",
            from: { objectId: frame.id, x: 10, y: 20 },
            to: { objectId: child.id, x: 30, y: 40 },
          });
        await change(owner, board.id, {
          type: "batch",
          operations: [frame, child, connector].map((object) => ({ type: "create", object })),
        });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "delete", id: frame.id, expectedVersion: 1 }],
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        const removed = await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: frame.id, expectedVersion: 1 }],
          expectedRelated: [child, connector].map((object) => ({
            id: object.id,
            expectedVersion: 1,
          })),
        });
        expect(removed.board.objects).toHaveLength(1);
        expect(removed.board.objects[0]).toMatchObject({
          id: child.id,
          parentId: null,
          version: 2,
        });
        const restored = await change(owner, board.id, {
          type: "undo",
          targetOperationId: removed.receipt.operationId,
        });
        expect(restored.board.objects).toHaveLength(3);
        const large = await create(),
          parent = CanvasObjectCreateSchema.parse({ ...note(), type: "frame" });
        const children = Array.from({ length: 50 }, () =>
          CanvasObjectCreateSchema.parse({ ...note(), parentId: parent.id }),
        );
        await change(owner, large.id, {
          type: "batch",
          operations: [parent, ...children.slice(0, 49)].map((object) => ({
            type: "create",
            object,
          })),
        });
        await change(owner, large.id, {
          type: "batch",
          operations: [{ type: "create", object: children[49]! }],
        });
        const before = await canvases.get(owner, large.id);
        await expect(
          change(owner, large.id, {
            type: "batch",
            operations: [{ type: "delete", id: parent.id, expectedVersion: 1 }],
            expectedRelated: children.map((object) => ({ id: object.id, expectedVersion: 1 })),
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        expect(await canvases.get(owner, large.id)).toEqual(before);
      });
      it.each(["object", "ancestor"] as const)(
        "rejects same-batch unlock and implicit deletion using original %s locks",
        async (lock) => {
          const board = await create();
          await share(board.id);
          const frame = CanvasObjectCreateSchema.parse({
              ...note(),
              type: "frame",
            }),
            endpoint = note("An unlocked endpoint"),
            connector = CanvasObjectCreateSchema.parse({
              ...note(),
              type: "connector",
              locked: lock === "object",
              parentId: lock === "ancestor" ? frame.id : null,
              from: { objectId: endpoint.id, x: 10, y: 20 },
              to: { objectId: null, x: 100, y: 100 },
            });
          await change(owner, board.id, {
            type: "batch",
            operations: [frame, endpoint, connector].map((object) => ({ type: "create", object })),
          });
          if (lock === "ancestor")
            await change(owner, board.id, {
              type: "batch",
              operations: [
                { type: "update", id: frame.id, expectedVersion: 1, patch: { locked: true } },
              ],
            });
          const lockId = lock === "object" ? connector.id : frame.id;
          const lockVersion = lock === "object" ? 1 : 2;
          const before = await canvases.get(owner, board.id),
            events = await canvases.listOutbox(0, 500);
          for (const actor of [owner, editor]) {
            await expect(
              change(actor, board.id, {
                type: "batch",
                operations: [
                  { type: "delete", id: endpoint.id, expectedVersion: 1 },
                  {
                    type: "update",
                    id: lockId,
                    expectedVersion: lockVersion,
                    patch: { locked: false },
                  },
                ],
                expectedRelated:
                  lock === "ancestor" ? [{ id: connector.id, expectedVersion: 1 }] : undefined,
              }),
            ).rejects.toMatchObject({ code: "FORBIDDEN" });
            expect(await canvases.get(owner, board.id)).toEqual(before);
            expect(await canvases.listOutbox(events.cursor, 500)).toEqual({
              cursor: events.cursor,
              events: [],
            });
          }
          const unlocked = await change(editor, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: lockId,
                expectedVersion: lockVersion,
                patch: { locked: false },
              },
            ],
          });
          const removed = await change(editor, board.id, {
            type: "batch",
            operations: [{ type: "delete", id: endpoint.id, expectedVersion: 1 }],
            expectedRelated: [
              {
                id: connector.id,
                expectedVersion: unlocked.board.objects.find(
                  (object) => object.id === connector.id,
                )!.version,
              },
            ],
          });
          expect(removed.board.objects.map((object) => object.id)).toEqual([frame.id]);
        },
      );
      it("keeps freehand transforms bounded and tied to their world-coordinate points", async () => {
        const board = await create(),
          pen = CanvasObjectCreateSchema.parse({
            ...note(),
            type: "pen",
            x: 10,
            y: 20,
            width: 100,
            height: 80,
            points: [
              [10, 20],
              [50, 60],
              [110, 100],
            ],
          });
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "create", object: pen }],
        });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "update", id: pen.id, expectedVersion: 1, patch: { x: 20 } }],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        const moved = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: pen.id,
              expectedVersion: 1,
              patch: {
                x: 20,
                y: 30,
                points: [
                  [20, 30],
                  [60, 70],
                  [120, 110],
                ],
              },
            },
          ],
        });
        expect(moved.board.objects[0]).toMatchObject({ x: 20, y: 30, version: 2 });
        const resized = await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: pen.id,
              expectedVersion: 2,
              patch: {
                width: 200,
                height: 160,
                points: [
                  [20, 30],
                  [100, 110],
                  [220, 190],
                ],
              },
            },
          ],
        });
        expect(resized.board.objects[0]).toMatchObject({ width: 200, height: 160 });
      });
      it("retains clean board-owned images across undo and rejects workspace/content laundering", async () => {
        const board = await create();
        await share(board.id);
        expect(await canvases.getUploadContext(editor, board.id)).toEqual({ workspaceId });
        const pending = pendingImage();
        await canvases.reserveMedia(editor, board.id, pending);
        const image = CanvasObjectCreateSchema.parse({
          ...note(),
          type: "image",
          mediaId: pending.id,
          altText: pending.altText,
        });
        await expect(
          change(editor, board.id, {
            type: "batch",
            operations: [{ type: "create", object: image }],
          }),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        const token = randomUUID();
        await repository.claimMediaAssetFinalization(workspaceId, pending.id, token);
        await repository.updateMediaAsset(workspaceId, pending.id, {
          scanStatus: "clean",
          objectKey: `media/${workspaceId}/${pending.id}/${token}.png`,
          finalizationToken: token,
          finalizedAt: new Date(),
        });
        expect(await canvases.isCanvasMedia(pending.id)).toBe(true);
        if (repository instanceof PostgresRepository) {
          expect(
            (
              await repository.pool.query(
                "SELECT media_id FROM canvas_board_uploads WHERE media_id=$1",
                [pending.id],
              )
            ).rows,
          ).toEqual([]);
          expect(
            (
              await repository.pool.query(
                "SELECT current_setting('app.canvas_media_probe',true) AS probe",
              )
            ).rows[0].probe,
          ).not.toBe("on");
        }
        const placed = await change(editor, board.id, {
          type: "batch",
          operations: [{ type: "create", object: image }],
        });
        expect(await canvases.authorizeMedia(editor, board.id, pending.id)).toMatchObject({
          workspaceId,
          sourceBoardId: null,
        });
        const other = await create();
        await expect(
          change(owner, other.id, {
            type: "batch",
            operations: [{ type: "create", object: { ...image, id: randomUUID() } }],
          }),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(
          repository.replaceMediaReferences(workspaceId, "quiz_draft", randomUUID(), [pending.id]),
        ).rejects.toThrow();
        await change(editor, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: image.id, expectedVersion: 1 }],
        });
        const later = new Date(Date.now() + 20 * 60_000);
        await repository.purgeExpired(later);
        expect(
          (await repository.listUnattachedMedia(later)).map((asset) => asset.id),
        ).not.toContain(pending.id);
        expect(await repository.claimMediaAssetDeletion(workspaceId, pending.id)).toBeNull();
        const latest = await canvases.get(editor, board.id);
        const undone = await change(editor, board.id, {
          type: "undo",
          targetOperationId: latest.undoOperationId!,
        });
        expect(undone.board.objects[0]).toMatchObject({ type: "image", mediaId: pending.id });
        expect(
          JSON.stringify((await repository.exportAccount(owner.userId)).canvasBoards),
        ).toContain(pending.id);
        await canvases.revokeGrant(owner, board.id, editor.userId);
        await expect(canvases.getUpload(editor, board.id, pending.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await canvases.delete(owner, board.id);
        expect((await repository.getMediaAsset(workspaceId, pending.id))!.scanStatus).toBe(
          "deleting",
        );
        expect(await repository.listMediaReferences(workspaceId, pending.id)).toEqual([]);
        expect(placed.board.objects[0]!.type).toBe("image");
      });
      it("releases abandoned reservations without resetting lifetime upload quotas", async () => {
        const board = await create(),
          pending = pendingImage();
        await canvases.reserveMedia(owner, board.id, pending);
        expect(await repository.listMediaReferences(workspaceId, pending.id)).toHaveLength(1);
        const later = new Date(Date.now() + 20 * 60_000);
        await repository.purgeExpired(later);
        expect((await repository.listUnattachedMedia(later)).map((asset) => asset.id)).toContain(
          pending.id,
        );
        await expect(canvases.getUpload(owner, board.id, pending.id, later)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await expect(
          canvases.reserveMedia(owner, board.id, {
            ...pendingImage(),
            workspaceId: editor.workspaceId,
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await expect(
          canvases.reserveMedia(owner, board.id, {
            ...pendingImage(),
            sizeBytes: 10 * 1024 * 1024 + 1,
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      });
      it("enforces durable image count and byte budgets after reservation references expire", async () => {
        const board = await create();
        for (let index = 0; index < 100; index++)
          await canvases.reserveMedia(owner, board.id, pendingImage());
        const before = await canvases.get(owner, board.id);
        await expect(canvases.reserveMedia(owner, board.id, pendingImage())).rejects.toMatchObject({
          code: "ENTITLEMENT_LIMIT",
        });
        await repository.purgeExpired(new Date(Date.now() + 20 * 60_000));
        await expect(canvases.reserveMedia(owner, board.id, pendingImage())).rejects.toMatchObject({
          code: "ENTITLEMENT_LIMIT",
        });
        expect(await canvases.get(owner, board.id)).toEqual(before);
        const large = await create();
        for (let index = 0; index < 20; index++)
          await canvases.reserveMedia(owner, large.id, {
            ...pendingImage(),
            sizeBytes: 10 * 1024 * 1024,
          });
        await expect(canvases.reserveMedia(owner, large.id, pendingImage())).rejects.toMatchObject({
          code: "ENTITLEMENT_LIMIT",
        });
      }, 20000);
      it("allows terminal moderation to remove locked guest refs and more than 50 dependent connectors", async () => {
        const ideas = createIdeaBoardRepository(repository),
          now = new Date();
        const source = await ideas.create(
          workspaceId,
          randomUUID(),
          IdeaBoardCreateSchema.parse({
            title: "Terminal removal",
            moderationEnabled: false,
            ideasVisible: true,
          }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(now.getTime() + 86400000).toISOString(),
            expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
          },
          now,
        );
        await ideas.hostCommand(workspaceId, source.id, { type: "collect" }, 0, randomUUID(), now);
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(source.id, token, null, now);
        const submitted = await ideas.submitIdea(
          source.id,
          token,
          "Terminal private content",
          randomUUID(),
          now,
        );
        const board = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            schemaVersion: 2,
            workspaceId,
            title: "Terminal scene",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
        );
        const ref = board.objects.find((object) => object.type === "idea_ref")!;
        const connectors = Array.from({ length: 51 }, () =>
          CanvasObjectCreateSchema.parse({
            ...note(),
            type: "connector",
            from: { objectId: ref.id, x: 10, y: 20 },
            to: { objectId: null, x: 100, y: 100 },
          }),
        );
        await change(owner, board.id, {
          type: "batch",
          operations: connectors.slice(0, 50).map((object) => ({ type: "create", object })),
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [
            { type: "create", object: connectors[50]! },
            { type: "update", id: ref.id, expectedVersion: 1, patch: { locked: true } },
          ],
        });
        const removed = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: submitted.board.revision,
          command: { type: "moderate", ideaId: ref.id, status: "removed" },
        });
        expect(removed.board.objects).toEqual([]);
        expect(JSON.stringify(removed.board)).not.toContain("Terminal private content");
        expect((await canvases.getGuest(source.id, token))!.objects).toEqual([]);
      });
      it("flattens private frame IDs for published images, fences nested protected refs and freezes uploads", async () => {
        const ideas = createIdeaBoardRepository(repository),
          now = new Date();
        const source = await ideas.create(
          workspaceId,
          randomUUID(),
          IdeaBoardCreateSchema.parse({
            title: "Image workshop",
            moderationEnabled: false,
            ideasVisible: false,
          }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(now.getTime() + 86400000).toISOString(),
            expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
          },
          now,
        );
        await ideas.hostCommand(workspaceId, source.id, { type: "collect" }, 0, randomUUID(), now);
        const board = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            schemaVersion: 2,
            workspaceId,
            title: "Image scene",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
        );
        await share(board.id);
        const media = await cleanImage(board.id);
        const frame = CanvasObjectCreateSchema.parse({ ...note(), type: "frame" }),
          nested = CanvasObjectCreateSchema.parse({ ...note(), type: "frame", parentId: frame.id }),
          image = CanvasObjectCreateSchema.parse({
            ...note(),
            type: "image",
            mediaId: media.id,
            altText: media.altText,
            parentId: frame.id,
            visibility: "published",
          }),
          instruction = CanvasObjectCreateSchema.parse({
            ...note("Published workshop instruction"),
            type: "text",
            parentId: nested.id,
            visibility: "published",
          }),
          publicFrame = CanvasObjectCreateSchema.parse({
            ...note("Published region"),
            type: "frame",
            visibility: "published",
          }),
          privateChild = CanvasObjectCreateSchema.parse({
            ...note("Never publish this private child"),
            parentId: publicFrame.id,
          });
        await change(owner, board.id, {
          type: "batch",
          operations: [frame, nested, image, instruction, publicFrame, privateChild].map(
            (object) => ({ type: "create", object }),
          ),
        });
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(source.id, token, null, now);
        const guest = await canvases.getGuest(source.id, token);
        expect(guest!.objects).toHaveLength(3);
        expect(guest!.objects.find((object) => object.id === image.id)).toMatchObject({
          id: image.id,
          parentId: null,
        });
        expect(JSON.stringify(guest)).toContain("Published workshop instruction");
        expect(JSON.stringify(guest)).not.toContain("Never publish this private child");
        expect(JSON.stringify(guest)).not.toContain(frame.id);
        expect(await canvases.authorizeGuestMedia(source.id, token, media.id)).toEqual({
          workspaceId,
          boardId: board.id,
        });
        await expect(
          canvases.authorizeGuestMedia(
            source.id,
            createHash("sha256").update("unjoined").digest("hex"),
            media.id,
          ),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        const submitted = await ideas.submitIdea(
          source.id,
          token,
          "A protected guest idea",
          randomUUID(),
          now,
        );
        const ref = (await canvases.get(owner, board.id)).objects.find(
          (object) => object.type === "idea_ref",
        )!;
        await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: ref.id,
              expectedVersion: ref.version,
              patch: { parentId: nested.id },
            },
          ],
        });
        await expect(
          change(editor, board.id, {
            type: "batch",
            operations: [
              {
                type: "update",
                id: frame.id,
                expectedVersion: 1,
                patch: { text: "Change protected ancestor" },
              },
            ],
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "update", id: ref.id, expectedVersion: 2, patch: { locked: true } }],
        });
        const hidden = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: submitted.board.revision,
          command: { type: "visibility", visible: false },
        });
        expect(await canvases.authorizeGuestMedia(source.id, token, media.id)).toMatchObject({
          workspaceId,
        });
        const collecting = await canvases.getGuest(source.id, token);
        expect(JSON.stringify(collecting)).not.toContain("A protected guest idea");
        expect(JSON.stringify(collecting)).not.toContain(ref.id);
        expect(collecting!.objects.map((object) => object.id).sort()).toEqual(
          [image.id, instruction.id, publicFrame.id].sort(),
        );
        const frozen = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: hidden.board.sourceBoard!.revision,
          command: { type: "start_voting" },
        });
        expect(frozen.board.status).toBe("frozen");
        await expect(canvases.getUpload(owner, board.id, media.id)).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        await expect(canvases.reserveMedia(owner, board.id, pendingImage())).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        expect(await canvases.authorizeGuestMedia(source.id, token, media.id)).toMatchObject({
          workspaceId,
        });
        await ideas.delete(workspaceId, source.id);
        expect((await repository.getMediaAsset(workspaceId, media.id))!.scanStatus).toBe(
          "deleting",
        );
      });
      it("fences anchored discussion, ownership, exact retries and collaborator removal", async () => {
        const board = await create(),
          object = note(),
          threadId = randomUUID(),
          messageId = randomUUID(),
          operationId = randomUUID();
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        await share(board.id);
        const command = {
          type: "comment_thread_create" as const,
          threadId,
          messageId,
          objectId: object.id,
          text: "Owner's original discussion",
        };
        const created = await facilitate(owner, board.id, command, operationId);
        expect(created.facilitation.threads[0]).toMatchObject({
          version: 1,
          messages: [{ authorId: owner.userId, text: command.text }],
        });
        const replyId = randomUUID();
        await facilitate(editor, board.id, {
          type: "comment_reply",
          threadId,
          expectedVersion: 1,
          messageId: replyId,
          text: "An editor reply",
        });
        await expect(
          facilitate(editor, board.id, {
            type: "comment_edit",
            threadId,
            expectedVersion: 2,
            messageId,
            text: "Not my message",
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(
          facilitate(owner, board.id, {
            type: "comment_resolve",
            threadId,
            expectedVersion: 1,
            resolved: true,
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        const deleted = await facilitate(owner, board.id, {
          type: "comment_delete",
          threadId,
          expectedVersion: 2,
          messageId: replyId,
        });
        expect(deleted.facilitation.threads[0]!.messages[1]).toMatchObject({
          text: "",
          deleted: true,
        });
        const cursor = await lastOutboxCursor();
        const replay = await facilitate(owner, board.id, command, operationId);
        expect(replay.receipt).toEqual(created.receipt);
        expect(replay.facilitation.threads[0]!.version).toBe(3);
        expect((await canvases.listOutbox(cursor)).events).toEqual([]);
        await expect(
          facilitate(owner, board.id, { ...command, text: "Different retry" }, operationId),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        const results = await Promise.allSettled(
          [owner, editor].map((actor) =>
            facilitate(actor, board.id, {
              type: "comment_reply",
              threadId,
              expectedVersion: 3,
              messageId: randomUUID(),
              text: "Version-fenced reply",
            }),
          ),
        );
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        expect(results.find((result) => result.status === "rejected")).toMatchObject({
          reason: { code: "STALE_DRAFT" },
        });
        await change(owner, board.id, { type: "grant", userId: editor.userId, role: "viewer" });
        expect((await canvases.getFacilitation(editor, board.id)).capabilities.comment).toBe(false);
        await expect(
          facilitate(editor, board.id, {
            type: "comment_reply",
            threadId,
            expectedVersion: 4,
            messageId: randomUUID(),
            text: "Viewer write",
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(canvases.getFacilitation(outsider, board.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await canvases.revokeGrant(owner, board.id, editor.userId);
        await expect(canvases.getFacilitation(editor, board.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: object.id, expectedVersion: 1 }],
        });
        expect((await canvases.getFacilitation(owner, board.id)).threads).toEqual([]);
      });
      it("keeps a server timer revision-fenced without writing on elapsed time", async () => {
        const board = await create();
        await share(board.id);
        let milliseconds = Date.now();
        const clock = () => new Date(milliseconds);
        const operationId = randomUUID(),
          command = { type: "timer_start" as const, expectedRevision: 0, durationSeconds: 5 };
        await expect(facilitate(editor, board.id, command)).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        const started = await facilitate(owner, board.id, command, operationId, clock);
        milliseconds += 1500;
        expect((await canvases.getFacilitation(owner, board.id, clock)).timer).toMatchObject({
          status: "running",
          remainingMs: 3500,
          revision: 1,
        });
        const paused = await facilitate(
          owner,
          board.id,
          { type: "timer_pause", expectedRevision: 1 },
          randomUUID(),
          clock,
        );
        milliseconds += 30_000;
        expect((await canvases.getFacilitation(owner, board.id, clock)).timer).toMatchObject({
          status: "paused",
          remainingMs: 3500,
        });
        await expect(
          facilitate(
            owner,
            board.id,
            { type: "timer_resume", expectedRevision: 1 },
            randomUUID(),
            clock,
          ),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        const resumed = await facilitate(
          owner,
          board.id,
          { type: "timer_resume", expectedRevision: 2 },
          randomUUID(),
          clock,
        );
        milliseconds += 4000;
        const finished = await canvases.getFacilitation(owner, board.id, clock);
        expect(finished.timer).toMatchObject({ status: "finished", remainingMs: 0, revision: 3 });
        expect(finished.canvasSeq).toBe(resumed.facilitation.canvasSeq);
        expect((await facilitate(owner, board.id, command, operationId, clock)).receipt).toEqual(
          started.receipt,
        );
        expect(paused.facilitation.timer.deadlineAt).toBeNull();
        await facilitate(
          owner,
          board.id,
          { type: "timer_reset", expectedRevision: 3 },
          randomUUID(),
          clock,
        );
        expect((await canvases.getFacilitation(owner, board.id, clock)).timer).toMatchObject({
          status: "idle",
          revision: 4,
        });
      });
      it("bounds manual history and rechecks current reader and checkpoint-deletion permissions", async () => {
        const board = await create(),
          object = note("Saved authored text");
        await share(board.id);
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        const firstId = randomUUID(),
          operationId = randomUUID();
        const first = await facilitate(
          editor,
          board.id,
          { type: "version_create", versionId: firstId, name: "First named checkpoint" },
          operationId,
        );
        await change(owner, board.id, {
          type: "batch",
          operations: [
            {
              type: "update",
              id: object.id,
              expectedVersion: 1,
              patch: { x: 200, text: "Current text" },
            },
          ],
        });
        const preview = await canvases.getVersion(editor, board.id, firstId);
        expect(preview.objects[0]).toMatchObject({ x: 10, text: "Saved authored text" });
        for (let index = 1; index < 10; index++)
          await facilitate(owner, board.id, {
            type: "version_create",
            versionId: randomUUID(),
            name: `Checkpoint ${index + 1}`,
          });
        await expect(
          facilitate(owner, board.id, {
            type: "version_create",
            versionId: randomUUID(),
            name: "Too many",
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        expect(
          (
            await facilitate(
              editor,
              board.id,
              { type: "version_create", versionId: firstId, name: "First named checkpoint" },
              operationId,
            )
          ).receipt,
        ).toEqual(first.receipt);
        await expect(
          facilitate(editor, board.id, {
            type: "version_delete",
            versionId: firstId,
            expectedVersion: 1,
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(
          facilitate(owner, board.id, {
            type: "version_delete",
            versionId: firstId,
            expectedVersion: 0,
          }),
        ).rejects.toMatchObject({ code: "STALE_DRAFT" });
        await facilitate(editor, board.id, {
          type: "comment_thread_create",
          threadId: randomUUID(),
          messageId: randomUUID(),
          objectId: object.id,
          text: "Delete my account discussion",
        });
        await repository.deleteAccount(editor.userId);
        expect((await canvases.getFacilitation(owner, board.id)).threads).toEqual([]);
        expect(
          (await canvases.getFacilitation(owner, board.id)).versions.find(
            (version) => version.id === firstId,
          )!.createdBy,
        ).toBeNull();
        await facilitate(owner, board.id, {
          type: "version_delete",
          versionId: firstId,
          expectedVersion: 1,
        });
        await expect(canvases.getVersion(owner, board.id, firstId)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await expect(
          facilitate(owner, board.id, {
            type: "version_create",
            versionId: firstId,
            name: "Reusing a retired ID",
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await expect(canvases.getVersion(outsider, board.id, firstId)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
      });
      it("retains checkpoint-only native images and releases them when history is deleted", async () => {
        const board = await create(),
          asset = await cleanImage(board.id);
        const object = CanvasObjectCreateSchema.parse({
          ...note(),
          type: "image",
          mediaId: asset.id,
          altText: "Retained checkpoint diagram",
        });
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        const versionId = randomUUID();
        await facilitate(owner, board.id, {
          type: "version_create",
          versionId,
          name: "Diagram checkpoint",
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "delete", id: object.id, expectedVersion: 1 }],
        });
        // Model already-pruned inverse history so only the saved checkpoint retains this asset.
        if (repository instanceof MemoryRepository) {
          const state = repository
            .getOrCreateLifecycleExtension(
              "canvasBoards",
              () => new MemoryCanvasBoards(repository as MemoryRepository),
            )
            .rows.get(board.id)!;
          for (const receipt of state.receipts) {
            receipt.before = [];
            receipt.after = [];
            receipt.undoable = false;
          }
        } else {
          const client = await (repository as PostgresRepository).pool.connect();
          try {
            await client.query("BEGIN");
            await client.query(
              "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true)",
              [workspaceId, board.id],
            );
            await client.query(
              'UPDATE canvas_board_receipts SET data=data||\'{"before":[],"after":[],"undoable":false}\'::jsonb WHERE board_id=$1',
              [board.id],
            );
            await client.query("COMMIT");
          } finally {
            client.release();
          }
        }
        const later = new Date(Date.now() + 20 * 60_000);
        await repository.purgeExpired(later);
        expect(await repository.claimMediaAssetDeletion(workspaceId, asset.id)).toBeNull();
        expect(
          (await repository.listUnattachedMedia(later)).map((entry) => entry.id),
        ).not.toContain(asset.id);
        expect(await canvases.authorizeVersionMedia(owner, board.id, versionId, asset.id)).toEqual({
          workspaceId,
        });
        await expect(canvases.authorizeMedia(owner, board.id, asset.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
        await expect(
          canvases.authorizeVersionMedia(outsider, board.id, versionId, asset.id),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        await facilitate(owner, board.id, {
          type: "version_delete",
          versionId,
          expectedVersion: 1,
        });
        await repository.purgeExpired(later);
        expect(await repository.listMediaReferences(workspaceId, asset.id)).toEqual([]);
        expect(await repository.claimMediaAssetDeletion(workspaceId, asset.id)).not.toBeNull();
        await expect(
          canvases.authorizeVersionMedia(owner, board.id, versionId, asset.id),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
      });
      it("bounds message counts, multibyte discussion bytes and aggregate checkpoint bytes atomically", async () => {
        const board = await create(),
          object = note(),
          threadId = randomUUID();
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        await facilitate(owner, board.id, {
          type: "comment_thread_create",
          threadId,
          messageId: randomUUID(),
          objectId: object.id,
          text: "Message 1",
        });
        for (let index = 1; index < 20; index++)
          await facilitate(owner, board.id, {
            type: "comment_reply",
            threadId,
            expectedVersion: index,
            messageId: randomUUID(),
            text: `Message ${index + 1}`,
          });
        const fullThread = await canvases.getFacilitation(owner, board.id);
        await expect(
          facilitate(owner, board.id, {
            type: "comment_reply",
            threadId,
            expectedVersion: 20,
            messageId: randomUUID(),
            text: "Too many messages",
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        expect({
          ...(await canvases.getFacilitation(owner, board.id)),
          serverNow: fullThread.serverNow,
        }).toEqual(fullThread);
        let hitCommentBytes = false;
        for (let index = 0; index < 100; index++) {
          try {
            await facilitate(owner, board.id, {
              type: "comment_thread_create",
              threadId: randomUUID(),
              messageId: randomUUID(),
              objectId: object.id,
              text: "木".repeat(2000),
            });
          } catch (error) {
            expect(error).toMatchObject({ code: "VALIDATION_ERROR" });
            hitCommentBytes = true;
            break;
          }
        }
        const bounded = await canvases.getFacilitation(owner, board.id);
        expect(hitCommentBytes).toBe(true);
        expect(bounded.threads.length).toBeLessThan(100);
        expect(Buffer.byteLength(JSON.stringify(bounded.threads))).toBeLessThanOrEqual(512 * 1024);
        const history = await create();
        for (let index = 0; index < 16; index++)
          await change(owner, history.id, {
            type: "batch",
            operations: Array.from({ length: 20 }, () => ({
              type: "create" as const,
              object: note("x".repeat(2000)),
            })),
          });
        let saved = 0;
        for (let index = 0; index < 10; index++) {
          try {
            await facilitate(owner, history.id, {
              type: "version_create",
              versionId: randomUUID(),
              name: `Large checkpoint ${index}`,
            });
            saved++;
          } catch (error) {
            expect(error).toMatchObject({ code: "VALIDATION_ERROR" });
            break;
          }
        }
        expect(saved).toBeGreaterThan(1);
        expect(saved).toBeLessThan(10);
        expect((await canvases.getFacilitation(owner, history.id)).versions).toHaveLength(saved);
      }, 30000);
      it("rolls back facilitation state, receipt, sequence and outbox when retention expires during storage", async () => {
        const board = await create(),
          before = await canvases.getFacilitation(owner, board.id),
          cursor = await lastOutboxCursor();
        let milliseconds = Date.now();
        const store =
          repository instanceof MemoryRepository
            ? repository.getOrCreateLifecycleExtension(
                "canvasBoards",
                () => new MemoryCanvasBoards(repository as MemoryRepository),
              )
            : (repository as PostgresRepository);
        const run = store instanceof MemoryCanvasBoards ? store.run : postgresCanvasRun(store);
        const late = new CanvasBoardRepository(
          (actor, scope, work) =>
            run(actor, scope, (tx) =>
              work({
                ...tx,
                put: async (state, insert) => {
                  await tx.put(state, insert);
                  milliseconds = Date.parse(board.expiresAt);
                },
              }),
            ),
          store,
        );
        await expect(
          late.facilitate(
            owner,
            board.id,
            {
              schemaVersion: 1,
              operationId: randomUUID(),
              command: { type: "timer_start", expectedRevision: 0, durationSeconds: 60 },
            },
            () => new Date(milliseconds),
          ),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        const after = await canvases.getFacilitation(owner, board.id);
        expect({ ...after, serverNow: before.serverNow }).toEqual(before);
        expect((await canvases.listOutbox(cursor)).events).toEqual([]);
      });
      it("forces normalized facilitation RLS and rejects checkpoint guest bodies", async () => {
        if (!(repository instanceof PostgresRepository)) return;
        const board = await create(),
          object = note(),
          versionId = randomUUID();
        await change(owner, board.id, { type: "batch", operations: [{ type: "create", object }] });
        await facilitate(owner, board.id, {
          type: "comment_thread_create",
          threadId: randomUUID(),
          messageId: randomUUID(),
          objectId: object.id,
          text: "Scoped discussion",
        });
        await facilitate(owner, board.id, {
          type: "version_create",
          versionId,
          name: "Scoped history",
        });
        const tables = [
          "canvas_board_comment_threads",
          "canvas_board_comment_messages",
          "canvas_board_timers",
          "canvas_board_versions",
        ];
        for (const table of tables)
          expect((await repository.pool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
        const forced = await repository.pool.query(
          "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1::text[])",
          [tables],
        );
        expect(forced.rows).toHaveLength(4);
        expect(forced.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(
          true,
        );
        const client = await repository.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true)",
            [workspaceId, board.id],
          );
          expect(
            (
              await client.query(
                "SELECT data FROM canvas_board_comment_messages WHERE board_id=$1",
                [board.id],
              )
            ).rows,
          ).toHaveLength(1);
          await expect(
            client.query(
              "UPDATE canvas_board_versions SET objects=jsonb_set(objects,'{0,idea}','{\"body\":\"DO NOT RETAIN A GUEST BODY\"}') WHERE board_id=$1 AND id=$2",
              [board.id, versionId],
            ),
          ).rejects.toMatchObject({ code: "23514" });
          await client.query("ROLLBACK");
          await client.query("BEGIN");
          await client.query(
            "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true)",
            [editor.workspaceId, board.id],
          );
          for (const table of tables)
            expect((await client.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
        expect(
          (
            await repository.pool.query(
              "SELECT current_setting('app.canvas_lifecycle',true) AS lifecycle",
            )
          ).rows[0].lifecycle,
        ).not.toBe("on");
      });
      it("reprojects historical guest references, purges removed-anchor discussions and exposes only a guest timer", async () => {
        const ideas = createIdeaBoardRepository(repository),
          now = new Date();
        const source = await ideas.create(
          workspaceId,
          randomUUID(),
          IdeaBoardCreateSchema.parse({
            title: "Facilitation privacy",
            ideasVisible: true,
            moderationEnabled: false,
          }),
          randomUUID(),
          {
            participantLimit: 10,
            closesAt: new Date(now.getTime() + 86400000).toISOString(),
            expiresAt: new Date(now.getTime() + 2 * 86400000).toISOString(),
          },
          now,
        );
        await ideas.hostCommand(workspaceId, source.id, { type: "collect" }, 0, randomUUID(), now);
        const token = createHash("sha256").update(randomUUID()).digest("hex");
        await ideas.join(source.id, token, null, now);
        const submitted = await ideas.submitIdea(
          source.id,
          token,
          "REMOVE HISTORICAL GUEST BODY",
          randomUUID(),
          now,
        );
        const refId = submitted.ownIdeas[0]!.id;
        const board = await canvases.create(
          owner,
          CanvasBoardCreateSchema.parse({
            workspaceId,
            title: "Facilitation workshop",
            boardType: "workshop",
            sourceBoardId: source.id,
            operationId: randomUUID(),
          }),
        );
        const threadId = randomUUID(),
          versionId = randomUUID(),
          anchorOperationId = randomUUID(),
          anchorMessageId = randomUUID();
        const connector = CanvasObjectCreateSchema.parse({
          ...note(),
          type: "connector",
          from: { objectId: refId, x: 0, y: 0 },
          to: { objectId: null, x: 200, y: 200 },
        });
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "create", object: connector }],
        });
        await facilitate(
          owner,
          board.id,
          {
            type: "comment_thread_create",
            threadId,
            messageId: anchorMessageId,
            objectId: refId,
            text: "REMOVE ANCHORED COMMENT",
          },
          anchorOperationId,
        );
        await facilitate(owner, board.id, {
          type: "comment_thread_create",
          threadId: randomUUID(),
          messageId: randomUUID(),
          objectId: connector.id,
          text: "REMOVE DANGLING CONNECTOR DISCUSSION",
        });
        await facilitate(owner, board.id, {
          type: "version_create",
          versionId,
          name: "Guest layout",
        });
        expect(JSON.stringify(await canvases.getVersion(owner, board.id, versionId))).toContain(
          "REMOVE HISTORICAL GUEST BODY",
        );
        await facilitate(owner, board.id, {
          type: "timer_start",
          expectedRevision: 0,
          durationSeconds: 60,
        });
        const guest = await canvases.getGuestFacilitation(source.id, token);
        expect(guest!.timer.status).toBe("running");
        for (const field of ["threads", "versions", "actorId", "authorId", "REMOVE HISTORICAL"])
          expect(JSON.stringify(guest)).not.toContain(field);
        await expect(
          canvases.getGuestFacilitation(source.id, "f".repeat(64)),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        const current = await ideas.getModerator(workspaceId, source.id);
        await ideas.hostCommand(
          workspaceId,
          source.id,
          { type: "moderate", ideaId: refId, status: "removed" },
          current.revision,
          randomUUID(),
          now,
        );
        expect((await canvases.getFacilitation(owner, board.id)).threads).toEqual([]);
        expect(
          (
            await facilitate(
              owner,
              board.id,
              {
                type: "comment_thread_create",
                threadId,
                messageId: anchorMessageId,
                objectId: refId,
                text: "REMOVE ANCHORED COMMENT",
              },
              anchorOperationId,
            )
          ).facilitation.threads,
        ).toEqual([]);
        const history = await canvases.getVersion(owner, board.id, versionId);
        expect(history.objects).toEqual([]);
        expect(JSON.stringify(history)).not.toContain("REMOVE HISTORICAL GUEST BODY");
        if (repository instanceof PostgresRepository) {
          const client = await repository.pool.connect();
          try {
            await client.query("BEGIN");
            await client.query(
              "SELECT set_config('app.workspace_id',$1,true),set_config('app.canvas_board_id',$2,true)",
              [workspaceId, board.id],
            );
            expect(
              (
                await client.query(
                  "SELECT data FROM canvas_board_comment_messages WHERE board_id=$1",
                  [board.id],
                )
              ).rows,
            ).toEqual([]);
            expect(
              JSON.stringify(
                (
                  await client.query(
                    "SELECT objects FROM canvas_board_versions WHERE board_id=$1",
                    [board.id],
                  )
                ).rows,
              ),
            ).not.toContain("REMOVE HISTORICAL GUEST BODY");
          } finally {
            await client.query("ROLLBACK");
            client.release();
          }
        } else if (repository instanceof MemoryRepository) {
          const state = repository
            .getOrCreateLifecycleExtension(
              "canvasBoards",
              () => new MemoryCanvasBoards(repository as MemoryRepository),
            )
            .rows.get(board.id)!;
          expect(state.facilitation!.threads).toEqual([]);
        }
        const independent = note("Independent surviving note");
        await change(owner, board.id, {
          type: "batch",
          operations: [{ type: "create", object: independent }],
        });
        await expect(
          facilitate(owner, board.id, {
            type: "comment_thread_create",
            threadId,
            messageId: randomUUID(),
            objectId: independent.id,
            text: "Retired discussion ID",
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        await ideas.submitIdea(
          source.id,
          token,
          "Visible surviving source idea",
          randomUUID(),
          now,
        );
        expect((await canvases.getVersion(owner, board.id, versionId)).objects).toEqual([]);
        const latest = await ideas.getModerator(workspaceId, source.id);
        const frozen = await change(owner, board.id, {
          type: "workshop",
          expectedRevision: latest.revision,
          command: { type: "start_voting" },
        });
        expect((await canvases.getFacilitation(owner, board.id)).capabilities).toMatchObject({
          comment: false,
          saveVersion: false,
          controlTimer: true,
        });
        await facilitate(owner, board.id, { type: "timer_pause", expectedRevision: 1 });
        await expect(
          facilitate(owner, board.id, {
            type: "version_create",
            versionId: randomUUID(),
            name: "Frozen",
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await change(owner, board.id, {
          type: "workshop",
          expectedRevision: frozen.board.sourceBoard!.revision,
          command: { type: "close" },
        });
        await expect(
          facilitate(owner, board.id, { type: "timer_resume", expectedRevision: 2 }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await facilitate(owner, board.id, {
          type: "version_delete",
          versionId,
          expectedVersion: 1,
        });
        await ideas.delete(workspaceId, source.id);
        await expect(canvases.getFacilitation(owner, board.id)).rejects.toMatchObject({
          code: "NOT_FOUND",
        });
      });
      it("hard-bounds retained documents and typed objects in serialized transactions", async () => {
        const board = await create();
        for (let index = 0; index < 10; index++)
          await change(owner, board.id, {
            type: "batch",
            operations: Array.from({ length: 50 }, () => ({ type: "create", object: note() })),
          });
        await expect(
          change(owner, board.id, {
            type: "batch",
            operations: [{ type: "create", object: note() }],
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
        expect((await canvases.get(owner, board.id)).objects).toHaveLength(500);
        for (let index = 0; index < 99; index++) await create();
        const outcomes = await Promise.allSettled([create(), create()]);
        expect(
          outcomes.every(
            (result) => result.status === "rejected" && result.reason.code === "ENTITLEMENT_LIMIT",
          ),
        ).toBe(true);
      }, 20000);
    },
  );
