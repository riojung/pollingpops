import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasBoardViewSchema,
  CanvasObjectCreateSchema,
  type CanvasBoardCommand,
  type CanvasBoardView,
  type ProductFeatureRules,
} from "@openround/contracts";
import { createPlatformRepository, MemoryRepository } from "@openround/db";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { mediaFinalizationObjectKey } from "../src/storage.js";
import { signInFromVerificationResponse } from "./support/email-auth.js";

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  vi.restoreAllMocks();
});
const features: ProductFeatureRules = {
  ideaBoards: { enabled: true, plans: ["free", "pro", "team"] },
  canvasBoards: { enabled: true, plans: ["free", "pro", "team"] },
  canvasBoardSharing: { enabled: true, plans: ["free", "pro", "team"] },
  canvasBoardRealtime: { enabled: true, plans: ["free", "pro", "team"] },
};

async function signIn(app: FastifyInstance, email: string) {
  const registration = await app.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "workplace", acceptPolicies: true },
  });
  const signedIn = await signInFromVerificationResponse(app, registration, email);
  const cookie = String(signedIn.headers["set-cookie"]).split(";")[0]!;
  const me = await app.inject({ url: "/v1/auth/me", headers: { cookie } });
  expect(me.statusCode, me.body).toBe(200);
  const { creator } = me.json<{ creator: { userId: string; workspaceId: string } }>();
  return { email, ...creator, headers: { cookie } };
}

async function fixture(mediaEnabled = false) {
  const repository = new MemoryRepository();
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    BUSINESS_PLATFORM_ENABLED: "true",
    LOG_LEVEL: "silent",
    FEATURE_MEDIA_UPLOADS: String(mediaEnabled),
    ...(mediaEnabled
      ? {
          S3_ENDPOINT: "http://127.0.0.1:9000",
          S3_ACCESS_KEY_ID: "test-access",
          S3_SECRET_ACCESS_KEY: "test-secret",
        }
      : {}),
  });
  const built = await buildApp(config, {
    repository,
    cache: new MemorySessionCache(),
    scanner: mediaEnabled ? { scan: async () => ({ clean: true, signature: null }) } : null,
    mailer: {
      sendAccountVerification: async () => {},
      sendSignInPin: async () => {},
      sendWorkspaceInvitation: async () => {},
    },
  });
  apps.push(built.app);
  const { app } = built;
  const owner = await signIn(app, "canvas-owner@example.com");
  const editor = await signIn(app, "canvas-editor@example.com");
  const billing = await signIn(app, "canvas-billing@example.com");
  const outsider = await signIn(app, "canvas-outsider@example.com");
  const platform = createPlatformRepository(repository);
  await platform.saveFeaturePolicy({ expectedRevision: 0, features: structuredClone(features) });
  const organization = await platform.createOrganization({
    name: "Canvas team",
    actorId: owner.userId,
    accountType: "organization",
    licenseUnit: "user",
  });
  await platform.applySubscriptionSnapshot({
    organizationId: organization.id,
    customerId: null,
    subscriptionId: null,
    status: "active",
    licenseQuantity: 2,
    licenseUnit: "user",
    offerId: null,
    paidThrough: null,
    graceUntil: null,
    legacyPlan: "team",
  });
  await platform.setOrganizationMember({
    organizationId: organization.id,
    actorId: owner.userId,
    userId: editor.userId,
    role: "member",
  });
  await platform.assignOrganizationUserLicense(organization.id, owner.userId, editor.userId, true);
  await platform.setOrganizationMember({
    organizationId: organization.id,
    actorId: owner.userId,
    userId: billing.userId,
    role: "billing",
  });
  const assignments = (await platform.getOrganizationUserLicenses(organization.id, owner.userId))
    .assignments;
  const workspaceId = assignments.find(
    (assignment) => assignment.userId === owner.userId,
  )!.workspaceId;
  return { ...built, platform, owner, editor, billing, outsider, organization, workspaceId };
}

async function create(f: Awaited<ReturnType<typeof fixture>>, extra: Record<string, unknown> = {}) {
  const response = await f.app.inject({
    method: "POST",
    url: "/v1/canvas-boards",
    headers: f.owner.headers,
    payload: {
      schemaVersion: 1,
      workspaceId: f.workspaceId,
      title: "Shared priorities",
      boardType: "team",
      operationId: randomUUID(),
      ...extra,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return CanvasBoardViewSchema.parse(response.json().board);
}
async function invite(
  f: Awaited<ReturnType<typeof fixture>>,
  board: CanvasBoardView,
  email: string,
  role: "editor" | "viewer" | "facilitator",
) {
  const response = await f.app.inject({
    method: "POST",
    url: `/v1/canvas-boards/${board.id}/invitations`,
    headers: f.owner.headers,
    payload: { email, role, operationId: randomUUID() },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().invitation as { id: string };
}
async function accept(
  f: Awaited<ReturnType<typeof fixture>>,
  invitationId: string,
  headers: { cookie: string },
) {
  return f.app.inject({
    method: "POST",
    url: `/v1/canvas-boards/invitations/${invitationId}/accept`,
    headers,
    payload: {},
  });
}
async function command(
  f: Awaited<ReturnType<typeof fixture>>,
  board: CanvasBoardView,
  value: CanvasBoardCommand,
  headers = f.owner.headers,
  operationId = randomUUID(),
) {
  return f.app.inject({
    method: "POST",
    url: `/v1/canvas-boards/${board.id}/commands`,
    headers,
    payload: { schemaVersion: CANVAS_SCHEMA_VERSION, operationId, command: value },
  });
}

describe("board-scoped canvas HTTP boundaries", () => {
  it("binds recovered canvas setup to its original actor without changing the canonical creation key", async () => {
    const f = await fixture();
    const payload = {
      schemaVersion: 2,
      workspaceId: f.workspaceId,
      boardType: "team",
      title: "Bound setup",
      operationId: randomUUID(),
    };
    for (const setupContext of [
      { userId: f.editor.userId, workspaceId: f.workspaceId },
      { userId: f.owner.userId, workspaceId: f.owner.workspaceId },
    ]) {
      const denied = await f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload: { ...payload, setupContext },
      });
      expect(denied.statusCode, denied.body).toBe(409);
      expect(denied.json().error.code).toBe("SETUP_CONTEXT_CHANGED");
    }
    const empty = await f.app.inject({ url: "/v1/canvas-boards", headers: f.owner.headers });
    expect(empty.json().boards).toEqual([]);
    const accepted = await f.app.inject({
      method: "POST",
      url: "/v1/canvas-boards",
      headers: f.owner.headers,
      payload: { ...payload, setupContext: { userId: f.owner.userId, workspaceId: f.workspaceId } },
    });
    expect(accepted.statusCode, accepted.body).toBe(201);
    const replayed = await f.app.inject({
      method: "POST",
      url: "/v1/canvas-boards",
      headers: f.owner.headers,
      payload,
    });
    expect(replayed.statusCode, replayed.body).toBe(201);
    expect(replayed.json().board.id).toBe(accepted.json().board.id);
  });

  it("reserves and scans board-native images for a shared editor without granting workspace access", async () => {
    const f = await fixture(true);
    const board = await create(f, { schemaVersion: 2 });
    const grant = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, grant.id, f.editor.headers)).statusCode).toBe(200);
    vi.spyOn(f.storage, "finalize").mockImplementation(async (asset, token) => ({
      scanStatus: "clean",
      objectKey: mediaFinalizationObjectKey(asset, token),
    }));
    vi.spyOn(f.storage, "commitFinalizationCandidate").mockResolvedValue();
    vi.spyOn(f.storage, "cleanupFinalization").mockResolvedValue();
    vi.spyOn(f.storage, "readImage").mockResolvedValue(Buffer.from("scanned canvas image"));
    const requested = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/media`,
      headers: f.editor.headers,
      payload: {
        fileName: "diagram.png",
        mimeType: "image/png",
        sizeBytes: 128,
        altText: "<b>A process</b>",
      },
    });
    expect(requested.statusCode, requested.body).toBe(201);
    const mediaId = requested.json().mediaId as string;
    expect(await f.repository.getMediaAsset(f.workspaceId, mediaId)).not.toBeNull();
    expect(await f.repository.getMediaAsset(f.editor.workspaceId, mediaId)).toBeNull();
    const completed = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/media/${mediaId}/complete`,
      headers: f.editor.headers,
      payload: {},
    });
    expect(completed.statusCode, completed.body).toBe(200);
    expect(completed.json().media).toMatchObject({
      id: mediaId,
      scanStatus: "clean",
      altText: "A process",
    });
    expect(completed.body).not.toContain("downloadUrl");
    const added = await command(
      f,
      board,
      {
        type: "batch",
        operations: [
          {
            type: "create",
            object: CanvasObjectCreateSchema.parse({
              type: "image",
              id: randomUUID(),
              mediaId,
              altText: "A process",
              x: 10,
              y: 20,
              width: 240,
              height: 180,
            }),
          },
        ],
      },
      f.editor.headers,
    );
    expect(added.statusCode, added.body).toBe(200);
    const bytes = await f.app.inject({
      url: `/v1/canvas-boards/${board.id}/media/${mediaId}`,
      headers: f.editor.headers,
    });
    expect(bytes.statusCode, bytes.body).toBe(200);
    expect(bytes.body).toBe("scanned canvas image");
    expect(bytes.headers["cache-control"]).toBe("private, no-store");
    await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    for (const method of ["GET", "POST"] as const) {
      const generic = await f.app.inject({
        method,
        url: `/v1/media/${mediaId}${method === "POST" ? "/complete" : ""}`,
        headers: f.owner.headers,
      });
      expect(generic.statusCode, generic.body).toBe(404);
    }
    const unrelated = await create(f, { schemaVersion: 2 });
    const reused = await command(f, unrelated, {
      type: "batch",
      operations: [
        {
          type: "create",
          object: CanvasObjectCreateSchema.parse({
            type: "image",
            id: randomUUID(),
            mediaId,
            altText: "A process",
            x: 0,
            y: 0,
            width: 240,
            height: 180,
          }),
        },
      ],
    });
    expect(reused.statusCode).not.toBe(200);
    const viewer = await invite(f, board, f.billing.email, "viewer");
    expect((await accept(f, viewer.id, f.billing.headers)).statusCode).toBe(200);
    const refused = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/media`,
      headers: f.billing.headers,
      payload: {
        fileName: "other.png",
        mimeType: "image/png",
        sizeBytes: 128,
        altText: "Another diagram",
      },
    });
    expect(refused.statusCode).toBe(403);
  });

  it("keeps native guest images private until their image object is deliberately published", async () => {
    const f = await fixture(true);
    await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    const source = await f.app.inject({
      method: "POST",
      url: "/v1/idea-boards",
      headers: f.owner.headers,
      payload: {
        title: "Published image workshop",
        ideasVisible: false,
        idempotencyKey: randomUUID(),
      },
    });
    expect(source.statusCode, source.body).toBe(201);
    const sourceId = source.json().board.id as string;
    const board = await create(f, {
      schemaVersion: 2,
      boardType: "workshop",
      sourceBoardId: sourceId,
    });
    const opening = await command(f, board, {
      type: "workshop",
      expectedRevision: source.json().board.revision,
      command: { type: "collect" },
    });
    expect(opening.statusCode, opening.body).toBe(200);
    const guest = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/idea-boards/${sourceId}/join`,
          headers: guest,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    vi.spyOn(f.storage, "finalize").mockImplementation(async (asset, token) => ({
      scanStatus: "clean",
      objectKey: mediaFinalizationObjectKey(asset, token),
    }));
    vi.spyOn(f.storage, "commitFinalizationCandidate").mockResolvedValue();
    vi.spyOn(f.storage, "cleanupFinalization").mockResolvedValue();
    vi.spyOn(f.storage, "readImage").mockResolvedValue(Buffer.from("published scanned image"));
    const requested = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/media`,
      headers: f.owner.headers,
      payload: {
        fileName: "instructions.png",
        mimeType: "image/png",
        sizeBytes: 128,
        altText: "Workshop instructions",
      },
    });
    expect(requested.statusCode, requested.body).toBe(201);
    const mediaId = requested.json().mediaId as string;
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/canvas-boards/${board.id}/media/${mediaId}/complete`,
          headers: f.owner.headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    const imageId = randomUUID();
    const inserted = await command(f, board, {
      type: "batch",
      operations: [
        {
          type: "create",
          object: CanvasObjectCreateSchema.parse({
            id: imageId,
            type: "image",
            mediaId,
            altText: "Workshop instructions",
            x: 0,
            y: 0,
            width: 240,
            height: 180,
          }),
        },
      ],
    });
    expect(inserted.statusCode, inserted.body).toBe(200);
    const path = `/v1/canvas-boards/workshop/${sourceId}/guest/media/${mediaId}`;
    expect(
      (await f.app.inject({ url: path, headers: { ...guest, ...f.owner.headers } })).statusCode,
    ).toBe(404);
    const image = inserted
      .json()
      .board.objects.find((object: { id: string }) => object.id === imageId);
    const published = await command(f, board, {
      type: "batch",
      operations: [
        {
          type: "update",
          id: imageId,
          expectedVersion: image.version,
          patch: { visibility: "published" },
        },
      ],
    });
    expect(published.statusCode, published.body).toBe(200);
    const bytes = await f.app.inject({ url: path, headers: { ...guest, ...f.owner.headers } });
    expect(bytes.statusCode, bytes.body).toBe(200);
    expect(bytes.body).toBe("published scanned image");
    expect((await f.app.inject({ url: path, headers: f.owner.headers })).statusCode).toBe(401);
  });

  it("does not acknowledge an image finalization after its uploader loses board access", async () => {
    const f = await fixture(true);
    const board = await create(f, { schemaVersion: 2 });
    const grant = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, grant.id, f.editor.headers)).statusCode).toBe(200);
    vi.spyOn(f.storage, "commitFinalizationCandidate").mockResolvedValue();
    vi.spyOn(f.storage, "cleanupFinalization").mockResolvedValue();
    vi.spyOn(f.storage, "finalize").mockImplementation(async (asset, token) => {
      const revoked = await f.app.inject({
        method: "DELETE",
        url: `/v1/canvas-boards/${board.id}/grants/${f.editor.userId}`,
        headers: f.owner.headers,
      });
      expect(revoked.statusCode, revoked.body).toBe(204);
      return { scanStatus: "clean", objectKey: mediaFinalizationObjectKey(asset, token) };
    });
    const requested = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/media`,
      headers: f.editor.headers,
      payload: {
        fileName: "draft.png",
        mimeType: "image/png",
        sizeBytes: 128,
        altText: "Draft diagram",
      },
    });
    expect(requested.statusCode, requested.body).toBe(201);
    const completed = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/media/${requested.json().mediaId}/complete`,
      headers: f.editor.headers,
      payload: {},
    });
    expect(completed.statusCode).not.toBe(200);
    expect(completed.body).not.toContain('"scanStatus":"clean"');
  });

  it.each(["canvas-policy", "session-creation"] as const)(
    "replays an accepted creation after a %s pause while rejecting new or changed requests",
    async (pause) => {
      const f = await fixture();
      const payload = {
        schemaVersion: 1,
        workspaceId: f.workspaceId,
        title: "Accepted canvas",
        boardType: "team",
        operationId: randomUUID(),
      };
      const first = await f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload,
      });
      expect(first.statusCode, first.body).toBe(201);
      if (pause === "canvas-policy")
        await f.platform.saveFeaturePolicy({
          expectedRevision: 1,
          features: {
            ...structuredClone(features),
            canvasBoards: { enabled: false, plans: ["free", "pro", "team"] },
          },
        });
      else await f.repository.updateOperationalFeatures({ sessionCreation: false }, randomUUID());
      const retry = await f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload,
      });
      expect(retry.statusCode, retry.body).toBe(201);
      expect(retry.json().board).toEqual(first.json().board);
      const mismatch = await f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload: { ...payload, title: "Changed fingerprint" },
      });
      expect(mismatch.statusCode, mismatch.body).toBe(409);
      const fresh = await f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload: { ...payload, operationId: randomUUID() },
      });
      expect(fresh.statusCode).toBe(pause === "canvas-policy" ? 404 : 403);
      expect(fresh.json().error).not.toHaveProperty("details");
      const listed = await f.app.inject({
        url: "/v1/canvas-boards?scope=owned",
        headers: f.owner.headers,
      });
      expect(listed.json().boards).toHaveLength(1);
      await f.platform.assignOrganizationUserLicense(
        f.organization.id,
        f.owner.userId,
        f.owner.userId,
        false,
      );
      const unlicensed = await f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload,
      });
      expect(unlicensed.statusCode).toBeGreaterThanOrEqual(400);
    },
  );

  it("cannot recreate a canvas deleted between an accepted-receipt lookup and its current projection", async () => {
    const f = await fixture();
    const payload = {
      schemaVersion: 1,
      workspaceId: f.workspaceId,
      title: "Deleted accepted canvas",
      boardType: "team",
      operationId: randomUUID(),
    };
    const first = await f.app.inject({
      method: "POST",
      url: "/v1/canvas-boards",
      headers: f.owner.headers,
      payload,
    });
    expect(first.statusCode, first.body).toBe(201);
    await f.repository.updateOperationalFeatures({ sessionCreation: false }, randomUUID());
    const getCreation = f.canvasBoards.getCreation.bind(f.canvasBoards);
    vi.spyOn(f.canvasBoards, "getCreation").mockImplementationOnce(async (...args) => {
      const previous = await getCreation(...args);
      if (previous) await f.canvasBoards.delete(f.owner, previous.id);
      return previous;
    });
    const retry = await f.app.inject({
      method: "POST",
      url: "/v1/canvas-boards",
      headers: f.owner.headers,
      payload,
    });
    expect(retry.statusCode, retry.body).toBe(404);
    expect(
      (
        await f.app.inject({ url: "/v1/canvas-boards?scope=owned", headers: f.owner.headers })
      ).json().boards,
    ).toEqual([]);
  });

  it("limits Canvas creation launch reasons to an authorized active workspace", async () => {
    const f = await fixture();
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    const retained = await create(f);
    const attempt = (headers: { cookie: string }, workspaceId = f.workspaceId) =>
      f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers,
        payload: {
          schemaVersion: 1,
          workspaceId,
          title: "Fresh canvas",
          boardType: "team",
          operationId: randomUUID(),
        },
      });
    await f.repository.updateOperationalFeatures({ sessionCreation: false }, randomUUID());
    const paused = await attempt(f.owner.headers);
    expect(paused.statusCode).toBe(403);
    expect(paused.json().error).toMatchObject({
      code: "FORBIDDEN",
      details: { boardLaunchUnavailableReason: "operational_pause" },
    });
    for (const foreign of [
      await attempt(f.outsider.headers),
      await attempt(f.owner.headers, f.outsider.workspaceId),
    ]) {
      expect(foreign.statusCode).toBe(403);
      expect(foreign.json().error).not.toHaveProperty("details");
    }
    expect(
      (await f.app.inject({ url: `/v1/canvas-boards/${retained.id}`, headers: f.owner.headers }))
        .statusCode,
    ).toBe(200);

    await f.repository.updateOperationalFeatures({ sessionCreation: true }, randomUUID());
    await f.platform.updateWorkspaceStatus(f.workspaceId, "suspended");
    const restricted = await attempt(f.owner.headers);
    expect(restricted.statusCode).toBe(404);
    expect(restricted.json().error).toMatchObject({
      code: "NOT_FOUND",
      details: { boardLaunchUnavailableReason: "organization_restricted" },
    });
    const foreignRestricted = await attempt(f.outsider.headers);
    expect(foreignRestricted.statusCode).toBe(404);
    expect(foreignRestricted.json().error).not.toHaveProperty("details");
    const readRestricted = await f.app.inject({
      url: `/v1/canvas-boards/${retained.id}`,
      headers: f.owner.headers,
    });
    expect(readRestricted.statusCode).toBe(404);
    expect(readRestricted.json().error).not.toHaveProperty("details");
  });

  it("distinguishes a competing workshop attachment from creation and exact retries", async () => {
    const f = await fixture();
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    const source = await f.app.inject({
      method: "POST",
      url: "/v1/idea-boards",
      headers: f.owner.headers,
      payload: { title: "Shared workshop", idempotencyKey: randomUUID() },
    });
    expect(source.statusCode, source.body).toBe(201);
    const blank = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      workspaceId: f.workspaceId,
      title: "Shared workshop",
      boardType: "workshop",
      sourceBoardId: source.json().board.id as string,
      operationId: randomUUID(),
    };
    const attach = (payload: typeof blank & { templateId?: string }) =>
      f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload,
      });
    const first = await attach(blank);
    expect(first.statusCode, first.body).toBe(201);
    const board = first.json().board;
    expect(first.json().outcome).toBe("created");

    const alternate = { ...blank, operationId: randomUUID(), templateId: "project-kickoff" };
    for (const input of [alternate, alternate]) {
      const existing = await attach(input);
      expect(existing.statusCode, existing.body).toBe(201);
      expect(existing.json()).toMatchObject({
        outcome: "existing",
        board: { id: board.id, objects: [] },
      });
    }
    const replay = await attach(blank);
    expect(replay.statusCode, replay.body).toBe(201);
    expect(replay.json()).toMatchObject({ outcome: "replayed", board: { id: board.id } });
  });

  it("reviews and reuses a pinned workshop layout without copying authored wording", async () => {
    const f = await fixture();
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    async function workshop(title: string) {
      const response = await f.app.inject({
        method: "POST",
        url: "/v1/idea-boards",
        headers: f.owner.headers,
        payload: { title, idempotencyKey: randomUUID() },
      });
      expect(response.statusCode, response.body).toBe(201);
      return response.json().board.id as string;
    }
    const original = await create(f, {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      boardType: "workshop",
      sourceBoardId: await workshop("Workshop with an authored layout"),
    });
    const ownedFrame = CanvasObjectCreateSchema.parse({
      id: randomUUID(),
      type: "frame",
      x: -300,
      y: 40,
      width: 360,
      height: 240,
      color: "blue",
      text: "Private planning notes",
      visibility: "published",
    });
    const nestedFrame = CanvasObjectCreateSchema.parse({
      id: randomUUID(),
      type: "frame",
      parentId: ownedFrame.id,
      x: -270,
      y: 80,
      width: 200,
      height: 160,
      zIndex: 1,
      color: "purple",
      text: "Private inner frame",
    });
    const addFrame = await command(f, original, {
      type: "batch",
      operations: [ownedFrame, nestedFrame].map((object) => ({ type: "create", object })),
    });
    expect(addFrame.statusCode, addFrame.body).toBe(200);

    const query = new URLSearchParams({
      expectedActorId: f.owner.userId,
      expectedWorkspaceId: f.workspaceId,
    });
    const previewUrl = `/v1/canvas-boards/${original.id}/workshop-layout?${query}`;
    const wrongActor = await f.app.inject({ url: previewUrl, headers: f.editor.headers });
    expect(wrongActor.statusCode, wrongActor.body).toBe(409);
    expect(wrongActor.json().error.code).toBe("SETUP_CONTEXT_CHANGED");
    const reviewed = await f.app.inject({ url: previewUrl, headers: f.owner.headers });
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    expect(reviewed.headers["cache-control"]).toBe("private, no-store");
    const { layout } = reviewed.json();
    expect(layout).toEqual({
      ref: { canvasId: original.id, canvasSeq: addFrame.json().board.canvasSeq },
      objects: [{ type: "frame", x: 0, y: 0, width: 360, height: 240, color: "blue" }],
    });

    const getCreator = f.repository.getCreatorBySession.bind(f.repository);
    const advanceDuringLastAuthorization = vi
      .spyOn(f.repository, "getCreatorBySession")
      .mockImplementationOnce(getCreator)
      .mockImplementationOnce(async (...args) => {
        const creator = await getCreator(...args);
        vi.setSystemTime(new Date(original.expiresAt));
        return creator;
      });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const expiredPreview = await f.app.inject({ url: previewUrl, headers: f.owner.headers });
      expect(expiredPreview.statusCode, expiredPreview.body).toBe(409);
      expect(expiredPreview.json().error.code).toBe("WORKSHOP_LAYOUT_UNAVAILABLE");
      expect(expiredPreview.json()).not.toHaveProperty("layout");
    } finally {
      vi.useRealTimers();
      advanceDuringLastAuthorization.mockRestore();
    }

    const input = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      workspaceId: f.workspaceId,
      title: "Another workshop",
      boardType: "workshop",
      sourceBoardId: await workshop("Another workshop"),
      operationId: randomUUID(),
      workshopLayout: layout.ref,
    };
    const second = await create(f, {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      boardType: "workshop",
      sourceBoardId: await workshop("Second layout candidate"),
    });
    await create(f, { title: "A team canvas that should never consume a layout slot" });
    const catalogUrl = `/v1/canvas-boards/workshop-layouts?${query}&targetBoardId=${input.sourceBoardId}&limit=1`;
    const candidates = [original, second]
      .map(({ id, title }) => ({ id, title }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const firstPage = await f.app.inject({ url: catalogUrl, headers: f.owner.headers });
    expect(firstPage.statusCode, firstPage.body).toBe(200);
    expect(firstPage.headers["cache-control"]).toBe("private, no-store");
    expect(firstPage.json()).toEqual({ canvases: [candidates[0]], nextCursor: candidates[0]?.id });
    const lastPage = await f.app.inject({
      url: `${catalogUrl}&cursor=${candidates[0]?.id}`,
      headers: f.owner.headers,
    });
    expect(lastPage.statusCode, lastPage.body).toBe(200);
    expect(lastPage.json()).toEqual({ canvases: [candidates[1]], nextCursor: null });

    const attach = (payload: object) =>
      f.app.inject({
        method: "POST",
        url: "/v1/canvas-boards",
        headers: f.owner.headers,
        payload,
      });
    const wrongWorkspace = await attach({ ...input, workspaceId: randomUUID() });
    expect(wrongWorkspace.statusCode, wrongWorkspace.body).toBe(409);
    expect(wrongWorkspace.json().error.code).toBe("SETUP_CONTEXT_CHANGED");
    const consume = f.cache.consumeIdempotentRateLimit.bind(f.cache);
    const switchDuringAdmission = vi
      .spyOn(f.cache, "consumeIdempotentRateLimit")
      .mockImplementationOnce(async (...args) => {
        const switched = await f.app.inject({
          method: "POST",
          url: `/v1/workspaces/${f.owner.workspaceId}/select`,
          headers: f.owner.headers,
        });
        expect(switched.statusCode, switched.body).toBe(200);
        return consume(...args);
      });
    const switched = await attach(input);
    switchDuringAdmission.mockRestore();
    expect(switched.statusCode, switched.body).toBe(409);
    expect(switched.json().error.code).toBe("SETUP_CONTEXT_CHANGED");
    const noAttachment = await f.app.inject({
      url: `/v1/canvas-boards/workshop/${input.sourceBoardId}`,
      headers: f.owner.headers,
    });
    expect(noAttachment.statusCode).toBe(404);
    const restored = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    expect(restored.statusCode, restored.body).toBe(200);
    const stale = await attach({
      ...input,
      workshopLayout: { ...layout.ref, canvasSeq: layout.ref.canvasSeq + 1 },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("WORKSHOP_LAYOUT_UNAVAILABLE");
    const copied = await attach(input);
    expect(copied.statusCode, copied.body).toBe(201);
    const { board } = copied.json();
    expect(copied.json().outcome).toBe("created");
    expect(board.objects).toMatchObject([
      { type: "frame", width: 360, height: 240, color: "blue", text: "", visibility: "team" },
    ]);
    expect(board.objects[0].id).not.toBe(ownedFrame.id);
    expect(board.id).not.toBe(original.id);
    const replay = await attach(input);
    expect(replay.statusCode, replay.body).toBe(201);
    expect(replay.json()).toMatchObject({ outcome: "replayed", board: { id: board.id } });

    const structured = await f.app.inject({
      url: `${previewUrl}&format=structured`,
      headers: f.owner.headers,
    });
    expect(structured.statusCode, structured.body).toBe(200);
    expect(structured.headers["cache-control"]).toBe("private, no-store");
    expect(structured.json()).toEqual({
      layout: {
        ref: { ...layout.ref, format: "structured" },
        objects: [
          ...layout.objects,
          { type: "frame", x: 30, y: 40, width: 200, height: 160, color: "purple", parentIndex: 0 },
        ],
      },
    });
    const structuredCopy = await attach({
      ...input,
      sourceBoardId: await workshop("Workshop with nested frames"),
      operationId: randomUUID(),
      workshopLayout: structured.json().layout.ref,
    });
    expect(structuredCopy.statusCode, structuredCopy.body).toBe(201);
    const [outer, inner] = structuredCopy.json().board.objects;
    expect(inner).toMatchObject({
      color: "purple",
      parentId: outer.id,
      text: "",
      visibility: "team",
    });
    expect(inner.id).not.toBe(nestedFrame.id);

    const expanded = await command(f, original, {
      type: "batch",
      operations: Array.from({ length: 23 }, () => ({
        type: "create",
        object: { ...nestedFrame, id: randomUUID() },
      })),
    });
    expect(expanded.statusCode, expanded.body).toBe(200);
    const limited = await f.app.inject({
      url: `${previewUrl}&format=structured`,
      headers: f.owner.headers,
    });
    expect(limited.statusCode, limited.body).toBe(200);
    const limitedRef = { ...layout.ref, canvasSeq: expanded.json().board.canvasSeq };
    expect(limited.json()).toEqual({ layout: { ref: limitedRef, objects: layout.objects } });
    const limitedInput = {
      ...input,
      sourceBoardId: await workshop("Workshop with a flat layout"),
      operationId: randomUUID(),
    };
    const unavailable = await attach({
      ...limitedInput,
      workshopLayout: { ...limitedRef, format: "structured" },
    });
    expect(unavailable.statusCode, unavailable.body).toBe(409);
    expect(unavailable.json().error.code).toBe("WORKSHOP_LAYOUT_UNAVAILABLE");
    const limitedCopy = await attach({ ...limitedInput, workshopLayout: limitedRef });
    expect(limitedCopy.statusCode, limitedCopy.body).toBe(201);
    expect(limitedCopy.json().board.objects).toMatchObject([
      { type: "frame", width: 360, height: 240, parentId: null, text: "" },
    ]);
  });

  it("explains a fresh Canvas collection pause to facilitators and replays accepted launches", async () => {
    const f = await fixture();
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    const source = await f.app.inject({
      method: "POST",
      url: "/v1/idea-boards",
      headers: f.owner.headers,
      payload: { title: "Canvas workshop", idempotencyKey: randomUUID() },
    });
    expect(source.statusCode, source.body).toBe(201);
    const { id: sourceBoardId, revision } = source.json().board;
    const board = await create(f, { boardType: "workshop", sourceBoardId });
    const invitation = await invite(f, board, f.billing.email, "viewer");
    expect((await accept(f, invitation.id, f.billing.headers)).statusCode).toBe(200);
    const setSessionCreation = (sessionCreation: boolean) =>
      f.repository.updateOperationalFeatures({ sessionCreation }, randomUUID());
    const collect: CanvasBoardCommand = {
      type: "workshop",
      expectedRevision: revision,
      command: { type: "collect" },
    };
    const collectId = randomUUID();
    await setSessionCreation(false);
    const paused = await command(f, board, collect, f.owner.headers, collectId);
    expect(paused.statusCode).toBe(403);
    expect(paused.json().error).toMatchObject({
      code: "FORBIDDEN",
      details: { boardLaunchUnavailableReason: "operational_pause" },
    });
    const viewer = await command(f, board, collect, f.billing.headers);
    expect(viewer.statusCode).toBe(403);
    expect(viewer.json().error).not.toHaveProperty("details");
    const outsider = await command(f, board, collect, f.outsider.headers);
    expect(outsider.statusCode).toBe(404);
    expect(outsider.json().error).not.toHaveProperty("details");

    await setSessionCreation(true);
    const opened = await command(f, board, collect, f.owner.headers, collectId);
    expect(opened.statusCode, opened.body).toBe(200);
    await setSessionCreation(false);
    const collectRetry = await command(f, board, collect, f.owner.headers, collectId);
    expect(collectRetry.statusCode, collectRetry.body).toBe(200);
    expect(collectRetry.json().receipt).toEqual(opened.json().receipt);

    const closed = await command(f, board, {
      type: "workshop",
      expectedRevision: opened.json().board.sourceBoard.revision,
      command: { type: "close" },
    });
    expect(closed.statusCode, closed.body).toBe(200);
    const reopen: CanvasBoardCommand = {
      type: "workshop",
      expectedRevision: closed.json().board.sourceBoard.revision,
      command: { type: "reopen", roundNumber: 1 },
    };
    const reopenId = randomUUID();
    const reopenPaused = await command(f, board, reopen, f.owner.headers, reopenId);
    expect(reopenPaused.statusCode).toBe(403);
    expect(reopenPaused.json().error.details).toEqual({
      boardLaunchUnavailableReason: "operational_pause",
    });
    await setSessionCreation(true);
    const reopened = await command(f, board, reopen, f.owner.headers, reopenId);
    expect(reopened.statusCode, reopened.body).toBe(200);
    await setSessionCreation(false);
    const reopenRetry = await command(f, board, reopen, f.owner.headers, reopenId);
    expect(reopenRetry.statusCode, reopenRetry.body).toBe(200);
    expect(reopenRetry.json().receipt).toEqual(reopened.json().receipt);
  });

  it("shares with a verified licensed colleague without granting workspace access, supports billing viewers and revokes grants", async () => {
    const f = await fixture(),
      board = await create(f);
    expect(
      (await f.app.inject({ url: `/v1/canvas-boards/${board.id}`, headers: f.editor.headers }))
        .statusCode,
    ).toBeGreaterThanOrEqual(403);
    const invitation = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, invitation.id, f.outsider.headers)).statusCode).toBeGreaterThanOrEqual(
      403,
    );
    const accepted = await accept(f, invitation.id, f.editor.headers);
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json().board).toMatchObject({
      workspaceId: f.workspaceId,
      role: "editor",
      capabilities: { edit: true, share: false, facilitate: false },
    });
    expect(
      (await f.app.inject({ url: "/v1/auth/me", headers: f.editor.headers })).json().creator
        .workspaceId,
    ).toBe(f.editor.workspaceId);
    const shared = await f.app.inject({
      url: "/v1/canvas-boards?scope=shared",
      headers: f.editor.headers,
    });
    expect(shared.json().boards.map((item: { id: string }) => item.id)).toContain(board.id);
    const unrelated = await f.app.inject({
      url: `/v1/idea-boards/${randomUUID()}`,
      headers: f.editor.headers,
    });
    expect(unrelated.statusCode).toBe(404);
    const billingInvite = await invite(f, board, f.billing.email, "viewer");
    const billingAccepted = await accept(f, billingInvite.id, f.billing.headers);
    expect(billingAccepted.statusCode, billingAccepted.body).toBe(200);
    expect(billingAccepted.json().board.capabilities.edit).toBe(false);
    expect(
      (await command(f, board, { type: "archive" }, f.billing.headers)).statusCode,
    ).toBeGreaterThanOrEqual(403);
    const crossOrg = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/invitations`,
      headers: f.owner.headers,
      payload: { email: f.outsider.email, role: "viewer", operationId: randomUUID() },
    });
    expect(crossOrg.statusCode).toBeGreaterThanOrEqual(400);
    const revoked = await f.app.inject({
      method: "DELETE",
      url: `/v1/canvas-boards/${board.id}/grants/${f.editor.userId}`,
      headers: f.owner.headers,
    });
    expect(revoked.statusCode, revoked.body).toBe(204);
    expect(
      (await f.app.inject({ url: `/v1/canvas-boards/${board.id}`, headers: f.editor.headers }))
        .statusCode,
    ).toBeGreaterThanOrEqual(403);
  });

  it("returns 204 for a lost-response grant deletion retry while preserving board authorization", async () => {
    const f = await fixture(),
      board = await create(f);
    const invitation = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, invitation.id, f.editor.headers)).statusCode).toBe(200);
    const remove = (target: string, headers = f.owner.headers, id = board.id) =>
      f.app.inject({
        method: "DELETE",
        url: `/v1/canvas-boards/${id}/grants/${target}`,
        headers,
      });
    expect((await remove(f.billing.userId, f.editor.headers)).statusCode).toBe(403);
    expect((await remove(f.editor.userId, f.outsider.headers)).statusCode).toBe(404);
    expect((await remove(f.owner.userId)).statusCode).toBe(422);
    expect((await remove(f.editor.userId, f.owner.headers, randomUUID())).statusCode).toBe(404);
    // The first deletion commits even if its response never reaches the client.
    const first = await remove(f.editor.userId);
    expect(first.statusCode, first.body).toBe(204);
    const committed = await f.app.inject({
      url: `/v1/canvas-boards/${board.id}`,
      headers: f.owner.headers,
    });
    expect(committed.statusCode, committed.body).toBe(200);
    await f.platform.saveFeaturePolicy({
      expectedRevision: 1,
      features: {
        ...structuredClone(features),
        canvasBoards: { enabled: false, plans: ["free", "pro", "team"] },
        canvasBoardSharing: { enabled: false, plans: ["free", "pro", "team"] },
      },
    });
    const retry = await remove(f.editor.userId);
    expect(retry.statusCode, retry.body).toBe(204);
    expect(
      (
        await f.app.inject({ url: `/v1/canvas-boards/${board.id}`, headers: f.owner.headers })
      ).json(),
    ).toEqual(committed.json());
    expect(
      (await f.app.inject({ url: `/v1/canvas-boards/${board.id}`, headers: f.editor.headers }))
        .statusCode,
    ).toBe(404);
    await f.platform.assignOrganizationUserLicense(
      f.organization.id,
      f.owner.userId,
      f.owner.userId,
      false,
    );
    expect((await remove(f.editor.userId)).statusCode).toBe(404);
    await f.platform.assignOrganizationUserLicense(
      f.organization.id,
      f.owner.userId,
      f.owner.userId,
      true,
    );
    const deleted = await f.app.inject({
      method: "DELETE",
      url: `/v1/canvas-boards/${board.id}`,
      headers: f.owner.headers,
    });
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect((await remove(f.editor.userId)).statusCode).toBe(404);
  });

  it("durably acknowledges exact retries and rejects stale same-object changes and somebody else's undo", async () => {
    const f = await fixture(),
      board = await create(f);
    const invitation = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, invitation.id, f.editor.headers)).statusCode).toBe(200);
    const objectId = randomUUID(),
      operationId = randomUUID();
    const mutation: CanvasBoardCommand = {
      type: "batch",
      operations: [
        {
          type: "create",
          object: CanvasObjectCreateSchema.parse({
            id: objectId,
            type: "sticky",
            x: 10,
            y: 20,
            width: 220,
            height: 160,
            text: "Original proposal",
            rotation: 0,
            zIndex: 0,
            color: "yellow",
            visibility: "team",
            locked: false,
            parentId: null,
            geometricGroupId: null,
          }),
        },
      ],
    };
    const first = await command(f, board, mutation, f.editor.headers, operationId);
    expect(first.statusCode, first.body).toBe(200);
    const retry = await command(f, board, mutation, f.editor.headers, operationId);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().receipt).toEqual(first.json().receipt);
    const update: CanvasBoardCommand = {
      type: "batch",
      operations: [
        { type: "update", id: objectId, expectedVersion: 1, patch: { text: "Owner revision" } },
      ],
    };
    const updated = await command(f, board, update);
    expect(updated.statusCode, updated.body).toBe(200);
    const stale = await command(f, board, update, f.editor.headers);
    expect(stale.statusCode, stale.body).toBe(409);
    const foreignUndo = await command(f, board, { type: "undo", targetOperationId: operationId });
    expect(foreignUndo.statusCode).toBeGreaterThanOrEqual(400);
    const malformed = await f.app.inject({
      method: "POST",
      url: `/v1/canvas-boards/${board.id}/commands`,
      headers: f.owner.headers,
      payload: {
        schemaVersion: 1,
        operationId: randomUUID(),
        command: {
          type: "batch",
          operations: [
            {
              type: "create",
              object: {
                id: randomUUID(),
                type: "html",
                html: "<iframe src='https://example.com'>",
              },
            },
          ],
        },
      },
    });
    expect(malformed.statusCode, malformed.body).toBe(400);
    const current = await f.app.inject({
      url: `/v1/canvas-boards/${board.id}`,
      headers: f.editor.headers,
    });
    expect(current.json().board.objects).toHaveLength(1);
    expect(current.json().board.objects[0].text).toBe("Owner revision");
    const telemetry = await f.metrics.render();
    expect(telemetry).toContain(
      'openround_canvas_operations_total{action="batch",outcome="conflict"} 1',
    );
    expect(telemetry).not.toContain("Original proposal");
    expect(telemetry).not.toContain("Owner revision");
  });

  it("invalidates a released creator seat and excludes removed members from ephemeral presence", async () => {
    const f = await fixture(),
      board = await create(f);
    const invitation = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, invitation.id, f.editor.headers)).statusCode).toBe(200);
    const sent = await f.app.inject({
      method: "PUT",
      url: `/v1/canvas-boards/${board.id}/presence`,
      headers: f.editor.headers,
      payload: { cursor: { x: 2, y: 3 } },
    });
    expect(sent.statusCode, sent.body).toBe(204);
    expect(
      (
        await f.app.inject({
          url: `/v1/canvas-boards/${board.id}/presence`,
          headers: f.owner.headers,
        })
      ).json().members,
    ).toHaveLength(1);
    await f.platform.assignOrganizationUserLicense(
      f.organization.id,
      f.owner.userId,
      f.editor.userId,
      false,
    );
    expect(
      (
        await command(
          f,
          board,
          { type: "batch", operations: [{ type: "delete", id: randomUUID(), expectedVersion: 1 }] },
          f.editor.headers,
        )
      ).statusCode,
    ).toBeGreaterThanOrEqual(400);
    await f.platform.removeOrganizationMember(f.organization.id, f.owner.userId, f.editor.userId);
    expect(
      (
        await f.app.inject({
          url: `/v1/canvas-boards/${board.id}/presence`,
          headers: f.owner.headers,
        })
      ).json().members,
    ).toEqual([]);
  });

  it("pauses new creates without losing authorized reads, revoke or delete", async () => {
    const f = await fixture(),
      board = await create(f);
    await f.platform.saveFeaturePolicy({
      expectedRevision: 1,
      features: {
        ...structuredClone(features),
        canvasBoards: { enabled: false, plans: ["free", "pro", "team"] },
      },
    });
    expect(
      (await f.app.inject({ url: `/v1/canvas-boards/${board.id}`, headers: f.owner.headers }))
        .statusCode,
    ).toBe(200);
    const paused = await f.app.inject({
      method: "POST",
      url: "/v1/canvas-boards",
      headers: f.owner.headers,
      payload: {
        workspaceId: f.workspaceId,
        title: "Paused",
        boardType: "team",
        operationId: randomUUID(),
      },
    });
    expect(paused.statusCode, paused.body).toBe(404);
    const deleted = await f.app.inject({
      method: "DELETE",
      url: `/v1/canvas-boards/${board.id}`,
      headers: f.owner.headers,
    });
    expect(deleted.statusCode, deleted.body).toBe(204);
  });

  it("keeps guided guest reads Bearer-scoped even when an owner cookie is supplied", async () => {
    const f = await fixture();
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: f.owner.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    const source = await f.app.inject({
      method: "POST",
      url: "/v1/idea-boards",
      headers: f.owner.headers,
      payload: { title: "Guest workshop", idempotencyKey: randomUUID() },
    });
    expect(source.statusCode, source.body).toBe(201);
    const sourceId = source.json().board.id;
    const board = await create(f, { boardType: "workshop", sourceBoardId: sourceId });
    const opened = await command(f, board, {
      type: "workshop",
      expectedRevision: source.json().board.revision,
      command: { type: "collect" },
    });
    expect(opened.statusCode, opened.body).toBe(200);
    const guest = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/idea-boards/${sourceId}/join`,
          headers: guest,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    const submitted = await f.app.inject({
      method: "POST",
      url: `/v1/idea-boards/${sourceId}/ideas`,
      headers: guest,
      payload: { body: "Private pending workshop proposal", idempotencyKey: randomUUID() },
    });
    expect(submitted.statusCode, submitted.body).toBe(200);
    const other = {
      authorization: `Bearer ${randomBytes(32).toString("hex")}`,
      ...f.owner.headers,
    };
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/idea-boards/${sourceId}/join`,
          headers: other,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    const projected = await f.app.inject({
      url: `/v1/canvas-boards/workshop/${sourceId}/guest`,
      headers: other,
    });
    expect(projected.statusCode, projected.body).toBe(200);
    expect(projected.body).not.toContain("Private pending workshop proposal");
    expect(
      (
        await f.app.inject({
          url: `/v1/canvas-boards/workshop/${sourceId}/guest`,
          headers: f.owner.headers,
        })
      ).statusCode,
    ).toBe(401);
  });

  it("honors a sharing pause before acceptance while retaining revoke controls", async () => {
    const f = await fixture(),
      board = await create(f);
    const editorInvite = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, editorInvite.id, f.editor.headers)).statusCode).toBe(200);
    const pending = await invite(f, board, f.billing.email, "viewer");
    await f.platform.saveFeaturePolicy({
      expectedRevision: 1,
      features: {
        ...structuredClone(features),
        canvasBoardSharing: { enabled: false, plans: ["free", "pro", "team"] },
      },
    });
    expect((await accept(f, pending.id, f.billing.headers)).statusCode).toBe(404);
    expect(
      (await f.app.inject({ url: `/v1/canvas-boards/${board.id}`, headers: f.billing.headers }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await f.app.inject({
          method: "DELETE",
          url: `/v1/canvas-boards/${board.id}/invitations/${pending.id}`,
          headers: f.owner.headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await f.app.inject({
          method: "DELETE",
          url: `/v1/canvas-boards/${board.id}/grants/${f.editor.userId}`,
          headers: f.owner.headers,
        })
      ).statusCode,
    ).toBe(204);
  });

  it("clears ephemeral presence immediately when a grant or its canvas is deleted", async () => {
    const f = await fixture(),
      board = await create(f);
    const invitation = await invite(f, board, f.editor.email, "editor");
    expect((await accept(f, invitation.id, f.editor.headers)).statusCode).toBe(200);
    for (const actor of [f.owner, f.editor])
      expect(
        (
          await f.app.inject({
            method: "PUT",
            url: `/v1/canvas-boards/${board.id}/presence`,
            headers: actor.headers,
            payload: { cursor: null },
          })
        ).statusCode,
      ).toBe(204);
    expect(await f.cache.listCanvasPresence?.(board.id)).toHaveLength(2);
    expect(
      (
        await f.app.inject({
          method: "DELETE",
          url: `/v1/canvas-boards/${board.id}/grants/${f.editor.userId}`,
          headers: f.owner.headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(await f.cache.listCanvasPresence?.(board.id)).toHaveLength(1);
    expect(
      (
        await f.app.inject({
          method: "DELETE",
          url: `/v1/canvas-boards/${board.id}`,
          headers: f.owner.headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(await f.cache.listCanvasPresence?.(board.id)).toEqual([]);
  });

  it("rechecks shared facilitator media access after an asynchronous storage read", async () => {
    const f = await fixture(true);
    vi.spyOn(f.storage, "finalize").mockImplementation(async (asset, token) => ({
      scanStatus: "clean",
      objectKey: mediaFinalizationObjectKey(asset, token),
    }));
    vi.spyOn(f.storage, "commitFinalizationCandidate").mockResolvedValue();
    vi.spyOn(f.storage, "cleanupFinalization").mockResolvedValue();
    const read = vi
      .spyOn(f.storage, "readImage")
      .mockResolvedValue(Buffer.from("protected image bytes"));
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/workspaces/${f.workspaceId}/select`,
          headers: f.owner.headers,
        })
      ).statusCode,
    ).toBe(200);
    const source = await f.app.inject({
      method: "POST",
      url: "/v1/idea-boards",
      headers: f.owner.headers,
      payload: { title: "Image workshop", idempotencyKey: randomUUID() },
    });
    const sourceId = source.json().board.id;
    const board = await create(f, { boardType: "workshop", sourceBoardId: sourceId });
    const opening = await command(f, board, {
      type: "workshop",
      expectedRevision: source.json().board.revision,
      command: { type: "collect" },
    });
    expect(opening.statusCode, opening.body).toBe(200);
    const invitation = await invite(f, board, f.editor.email, "facilitator");
    expect((await accept(f, invitation.id, f.editor.headers)).statusCode).toBe(200);
    const guest = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/idea-boards/${sourceId}/join`,
          headers: guest,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    const ticket = await f.app.inject({
      method: "POST",
      url: `/v1/idea-boards/${sourceId}/media`,
      headers: guest,
      payload: {
        fileName: "drawing.png",
        mimeType: "image/png",
        sizeBytes: 8,
        altText: "A drawing",
      },
    });
    expect(ticket.statusCode, ticket.body).toBe(201);
    const mediaId = ticket.json().mediaId;
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `/v1/idea-boards/${sourceId}/media/${mediaId}/complete`,
          headers: guest,
        })
      ).statusCode,
    ).toBe(200);
    const submission = await f.app.inject({
      method: "POST",
      url: `/v1/idea-boards/${sourceId}/ideas`,
      headers: guest,
      payload: {
        body: "Image evidence",
        attachments: [{ mediaId, alt: "A drawing" }],
        idempotencyKey: randomUUID(),
      },
    });
    expect(submission.statusCode, submission.body).toBe(200);
    const url = `/v1/canvas-boards/${board.id}/media/${mediaId}`;
    const permitted = await f.app.inject({ url, headers: f.editor.headers });
    expect(permitted.statusCode, permitted.body).toBe(200);
    expect(permitted.headers).toMatchObject({
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    let entered!: () => void, release!: (bytes: Buffer<ArrayBuffer>) => void;
    const reading = new Promise<void>((resolve) => {
      entered = resolve;
    });
    read.mockImplementationOnce(async () => {
      entered();
      return new Promise<Buffer<ArrayBuffer>>((resolve) => {
        release = resolve;
      });
    });
    const pendingRead = f.app.inject({ url, headers: f.editor.headers });
    await reading;
    const revoke = await f.app.inject({
      method: "DELETE",
      url: `/v1/canvas-boards/${board.id}/grants/${f.editor.userId}`,
      headers: f.owner.headers,
    });
    expect(revoke.statusCode, revoke.body).toBe(204);
    release(Buffer.from("protected image bytes"));
    const denied = await pendingRead;
    expect(denied.statusCode, denied.body).toBe(404);
    expect(denied.body).not.toContain("protected image bytes");
  });
});
