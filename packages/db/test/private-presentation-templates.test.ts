import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { privatePresentationTemplateLimit } from "@openround/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MemoryRepository,
  PostgresRepository,
  assertRestrictedRuntimeDatabasePrincipal,
  createPlatformRepository,
  createPresentationVisualImportRepository,
  type MediaScanStatus,
  type Repository,
} from "../src/index.js";
import { presentationMediaReferences } from "../src/media-references.js";
import { getMemoryPlatformRepository } from "../src/platform-memory.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import { presentationCreationFixture } from "./support/presentation-creation-conformance.js";
import { recoveryPackDraft } from "./support/recovery-pack-conformance.js";
import { summaryMember } from "./support/session-summary-conformance.js";

async function fixture(repository: Repository, imageStatus?: MediaScanStatus) {
  const f = await presentationCreationFixture(repository);
  const record = f.record();
  const block = record.draft.blocks[0]!;
  if (block.kind !== "content" || !block.scene) throw new Error("Expected a native content slide");
  block.speakerNotes = "Creator-only cue";
  for (const node of block.scene.nodes)
    if (node.type === "text")
      node.text = node.role === "title" ? "Opening slide" : "Topic overview";
  const diagramId = randomUUID();
  const questionImage = randomUUID();
  const questionImageId = `${questionImage.slice(0, 14)}7${questionImage.slice(15)}`;
  const imageIds = imageStatus ? [diagramId, questionImageId] : [];
  if (imageStatus) {
    for (const id of imageIds) {
      await repository.createMediaAsset({
        id,
        workspaceId: f.actor.workspaceId,
        objectKey: `${imageStatus === "pending" ? "quarantine" : "media"}/${f.actor.workspaceId}/${id}.png`,
        mimeType: "image/png",
        sizeBytes: 20,
        scanStatus: imageStatus,
        altText: "Asset description",
        createdAt: new Date(),
      });
    }
    block.scene.nodes.push({
      id: "diagram",
      type: "image",
      mediaId: diagramId,
      altText: "Scene diagram",
      frame: { x: 58, y: 40, width: 34, height: 43 },
      fit: "cover",
      focalPoint: { x: 25, y: 75 },
    });
    block.scene.readingOrder.push("diagram");
    record.draft.blocks.push(
      {
        id: randomUUID(),
        kind: "content",
        layout: "media",
        textElements: [
          { id: "title", role: "title", text: "Diagram", region: "top_left", order: 0 },
        ],
        speakerNotes: "",
        mediaId: diagramId,
        mediaAlt: "Full-slide diagram",
      },
      {
        id: randomUUID(),
        kind: "question",
        question: {
          ...recoveryPackDraft().diagnostic,
          linkedRecheckQuestionId: null,
          mediaId: questionImageId,
          mediaAlt: "Question illustration",
        },
      },
    );
  }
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
  return { ...f, source, scope, save, use, imageIds };
}

async function organizationTemplateFixture(db: Repository) {
  const f = await fixture(db, "clean");
  const { actor, presentations, scope, save, source } = f;
  const platform = createPlatformRepository(db);
  const organization = (await platform.getOrganizationForWorkspace(scope.workspaceId))!;
  const editor = await assistanceIdentity(db);
  await platform.setOrganizationMember({
    organizationId: organization.id,
    actorId: actor.userId,
    userId: editor.userId,
    role: "member",
  });
  await summaryMember(db, actor, editor, "editor");
  const editorSave = { ...save, actorId: editor.userId };
  const saved = await presentations.savePrivatePresentationTemplate(editorSave);
  await presentations.archivePresentation(scope.workspaceId, source.id, true);
  expect(await presentations.deletePresentation(scope.workspaceId, source.id)).toBe("deleted");
  const remove = () =>
    platform.removeOrganizationMember(organization.id, actor.userId, editor.userId);
  return { ...f, editorSave, saved, remove };
}

function conformance(
  repository: () => Repository,
  revokeImage: (db: Repository, mediaId: string) => Promise<void>,
) {
  it("retains each placed image independently of the source deck and of the template's public ID", async () => {
    const db = repository();
    const { actor, presentations, source, scope, save, use, imageIds } = await fixture(db, "clean");
    const peer = await assistanceIdentity(db);
    await summaryMember(db, actor, peer, "editor");
    const peerScope = { ...scope, actorId: peer.userId };
    await expect(
      presentations.privatePresentationTemplateImagesAvailable(scope.workspaceId, source.draft),
    ).resolves.toBe(true);
    await expect(
      presentations.privatePresentationTemplateImagesAvailable(peer.workspaceId, source.draft),
    ).resolves.toBe(false);
    const saved = await presentations.savePrivatePresentationTemplate(save);
    await presentations.savePrivatePresentationTemplate({ ...save, ...peerScope });
    expect(presentationMediaReferences(saved.template.draft).map(({ mediaId }) => mediaId)).toEqual(
      [imageIds[0], imageIds[0], imageIds[1]],
    );
    expect(JSON.stringify(saved.template.draft)).toContain("Scene diagram");
    expect(JSON.stringify(saved.template.draft)).toContain("Full-slide diagram");
    expect(JSON.stringify(saved.template.draft)).toContain("Question illustration");
    const account = await db.exportAccount(scope.actorId);
    const exportedOwnerTypes = new Set(
      (account.mediaReferences as Array<Record<string, unknown>>).map(
        (reference) => reference.ownerType ?? reference.owner_type,
      ),
    );
    expect(exportedOwnerTypes).toEqual(new Set(["presentation_draft", "presentation_history"]));

    await presentations.archivePresentation(scope.workspaceId, source.id, true);
    expect(await presentations.deletePresentation(scope.workspaceId, source.id)).toBe("deleted");
    for (const mediaId of imageIds) {
      const refs = await db.listMediaReferences(scope.workspaceId, mediaId);
      expect(refs.map(({ ownerType }) => ownerType)).toEqual([
        "private_presentation_template",
        "private_presentation_template",
      ]);
      expect(new Set(refs.map(({ ownerId }) => ownerId)).size).toBe(2);
      expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).toBeNull();
    }

    await db.deleteAccount(peer.userId);
    for (const mediaId of imageIds) {
      expect(await db.listMediaReferences(scope.workspaceId, mediaId)).toMatchObject([
        { ownerType: "private_presentation_template" },
      ]);
    }
    const remix = await presentations.usePrivatePresentationTemplate(use);
    const copied = await presentations.getPresentation(scope.workspaceId, remix.presentationId);
    expect(copied?.draft.blocks).toEqual(saved.template.draft.blocks);
    await expect(presentations.deletePrivatePresentationTemplate(scope, save.id)).resolves.toBe(
      true,
    );
    await expect(presentations.usePrivatePresentationTemplate(use, false)).resolves.toEqual({
      status: "duplicate",
      presentationId: remix.presentationId,
    });
    for (const mediaId of imageIds) {
      expect(
        (await db.listMediaReferences(scope.workspaceId, mediaId)).map(
          ({ ownerType }) => ownerType,
        ),
      ).toEqual(["presentation_draft", "presentation_history"]);
      expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).toBeNull();
    }
    await presentations.archivePresentation(scope.workspaceId, remix.presentationId, true);
    expect(await presentations.deletePresentation(scope.workspaceId, remix.presentationId)).toBe(
      "deleted",
    );
    for (const mediaId of imageIds) {
      expect(await db.listMediaReferences(scope.workspaceId, mediaId)).toEqual([]);
      expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).not.toBeNull();
    }
  });

  it.each([false, true])(
    "releases a removed member's template media and preserves the remix receipt (remix retained: %s)",
    async (retainRemix) => {
      const db = repository();
      const { actor, presentations, record, source, scope, save, use, imageIds } = await fixture(
        db,
        "clean",
      );
      const departed = await assistanceIdentity(db);
      const peer = await assistanceIdentity(db);
      await summaryMember(db, actor, departed, "editor");
      await summaryMember(db, actor, peer, "editor");
      const departedScope = { ...scope, actorId: departed.userId };
      const departedSave = { ...save, ...departedScope };
      const departedUse = { ...use, ...departedScope };
      const peerSave = { ...save, actorId: peer.userId };
      await presentations.savePrivatePresentationTemplate(departedSave);
      const peerTemplate = await presentations.savePrivatePresentationTemplate(peerSave);
      const textSource = await presentations.createPresentation(record());
      const textSave = {
        ...departedSave,
        id: randomUUID(),
        sourceId: textSource.id,
      };
      const textTemplate = await presentations.savePrivatePresentationTemplate(textSave);
      const { presentationId } = await presentations.usePrivatePresentationTemplate(departedUse);
      await presentations.archivePresentation(scope.workspaceId, source.id, true);
      expect(await presentations.deletePresentation(scope.workspaceId, source.id)).toBe("deleted");
      if (!retainRemix) {
        await presentations.archivePresentation(scope.workspaceId, presentationId, true);
        expect(await presentations.deletePresentation(scope.workspaceId, presentationId)).toBe(
          "deleted",
        );
      }

      await db.updateWorkspaceMemberRole(scope.workspaceId, departed.userId, "viewer");
      await expect(
        presentations.getPrivatePresentationTemplate(departedScope, save.id),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await db.updateWorkspaceMemberRole(scope.workspaceId, departed.userId, "editor");
      await expect(
        presentations.savePrivatePresentationTemplate(departedSave, false),
      ).resolves.toMatchObject({ status: "duplicate" });

      expect(await db.removeWorkspaceMember(scope.workspaceId, departed.userId)).toBe(true);
      await expect(
        presentations.usePrivatePresentationTemplate(departedUse, false),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      for (const mediaId of imageIds) {
        const refs = await db.listMediaReferences(scope.workspaceId, mediaId);
        expect(
          refs.filter(({ ownerType }) => ownerType === "private_presentation_template"),
        ).toHaveLength(1);
        expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).toBeNull();
      }
      await expect(
        presentations.getPrivatePresentationTemplate(peerSave, peerSave.id),
      ).resolves.toEqual(peerTemplate.template);

      await summaryMember(db, actor, departed, "editor");
      await expect(
        presentations.listPrivatePresentationTemplates(departedScope),
      ).resolves.toMatchObject([{ id: textTemplate.template.id }]);
      await expect(
        presentations.savePrivatePresentationTemplate(departedSave),
      ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
      await expect(
        presentations.usePrivatePresentationTemplate({ ...departedUse, requestId: randomUUID() }),
      ).rejects.toMatchObject({ code: "TEMPLATE_UNAVAILABLE" });
      if (retainRemix) {
        await expect(
          presentations.usePrivatePresentationTemplate(departedUse, false),
        ).resolves.toEqual({ status: "duplicate", presentationId });
      } else {
        await expect(
          presentations.usePrivatePresentationTemplate(departedUse, false),
        ).rejects.toMatchObject({ code: "IMPORT_TARGET_UNAVAILABLE" });
      }

      await presentations.deletePrivatePresentationTemplate(peerSave, peerSave.id);
      for (const mediaId of imageIds) {
        const refs = await db.listMediaReferences(scope.workspaceId, mediaId);
        expect(refs.map(({ ownerType }) => ownerType)).toEqual(
          retainRemix ? ["presentation_draft", "presentation_history"] : [],
        );
        if (retainRemix)
          expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).toBeNull();
        else expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).not.toBeNull();
      }
    },
  );

  it("releases template-only media when organization access is removed", async () => {
    const db = repository();
    const { presentations, scope, imageIds, editorSave, remove } =
      await organizationTemplateFixture(db);
    expect(await remove()).toBe(true);
    await expect(
      presentations.getPrivatePresentationTemplate(editorSave, editorSave.id),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    for (const mediaId of imageIds) {
      expect(await db.listMediaReferences(scope.workspaceId, mediaId)).toEqual([]);
      expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).not.toBeNull();
    }
  });

  it("rejects a save and a new remix when a placed image loses its clean status", async () => {
    const db = repository();
    const { presentations, scope, save, use, imageIds } = await fixture(db, "clean");
    const saved = await presentations.savePrivatePresentationTemplate(save);
    const remix = await presentations.usePrivatePresentationTemplate(use);
    await revokeImage(db, imageIds[1]!);
    await expect(
      presentations.privatePresentationTemplateImagesAvailable(
        scope.workspaceId,
        saved.template.draft,
      ),
    ).resolves.toBe(false);
    await expect(
      presentations.savePrivatePresentationTemplate({ ...save, id: randomUUID() }),
    ).rejects.toMatchObject({ code: "MEDIA_UNAVAILABLE" });
    await expect(
      presentations.usePrivatePresentationTemplate({ ...use, requestId: randomUUID() }),
    ).rejects.toMatchObject({ code: "MEDIA_UNAVAILABLE" });
    await expect(presentations.listPrivatePresentationTemplates(scope)).resolves.toMatchObject([
      { id: saved.template.id },
    ]);
    expect(await presentations.listPresentations(scope.workspaceId)).toHaveLength(2);
    expect(
      (await db.listAuditEvents(scope.workspaceId, null, 30)).filter(
        ({ action }) => action === "presentation.create",
      ),
    ).toMatchObject([{ targetId: remix.presentationId }]);
    await expect(presentations.usePrivatePresentationTemplate(use, false)).resolves.toEqual({
      status: "duplicate",
      presentationId: remix.presentationId,
    });
  });

  it("allows the same save identity once pending media passes scanning", async () => {
    const db = repository();
    const { presentations, scope, save, imageIds } = await fixture(db, "pending");
    await expect(presentations.savePrivatePresentationTemplate(save)).rejects.toMatchObject({
      code: "MEDIA_UNAVAILABLE",
    });
    await expect(presentations.getPrivatePresentationTemplate(scope, save.id)).resolves.toBeNull();
    const now = new Date();
    for (const id of imageIds) {
      const finalizationToken = randomUUID();
      await db.claimMediaAssetFinalization(scope.workspaceId, id, finalizationToken, now);
      await db.updateMediaAsset(scope.workspaceId, id, {
        scanStatus: "clean",
        objectKey: `media/${scope.workspaceId}/${id}/${finalizationToken}.png`,
        finalizationToken,
        finalizedAt: now,
      });
    }
    await expect(presentations.savePrivatePresentationTemplate(save)).resolves.toMatchObject({
      status: "created",
    });
  });

  it("allows a clean converted image already placed in the source deck", async () => {
    const db = repository();
    const { presentations, scope, source, save, use } = await fixture(db);
    const { workspaceId, actorId } = scope;
    const jobs = createPresentationVisualImportRepository(db);
    const now = new Date();
    const bytes = Buffer.from("Imported page");
    const id = randomUUID();
    const sourceDigest = createHash("sha256").update(bytes).digest("hex");
    await jobs.create({
      id,
      workspaceId,
      presentationId: source.id,
      createdBy: actorId,
      requestId: randomUUID(),
      requestHash: "a".repeat(64),
      sourceDigest,
      files: [{ name: "Page.png", mimeType: "image/png", bytes }],
      now,
    });
    const claim = await jobs.claim(now, new Date(now.getTime() + 60_000));
    expect(claim?.id).toBe(id);
    const mediaId = randomUUID();
    const fence = { jobId: id, attempt: claim!.attempt, leaseToken: claim!.leaseToken, now };
    await jobs.reservePageAssets({
      ...fence,
      assets: [
        {
          id: mediaId,
          workspaceId,
          objectKey: `quarantine/${workspaceId}/${mediaId}.png`,
          mimeType: "image/png",
          sizeBytes: 20,
          scanStatus: "pending",
          altText: "Converted diagram",
          createdAt: now,
        },
      ],
    });
    const finalizationToken = randomUUID();
    await db.claimMediaAssetFinalization(workspaceId, mediaId, finalizationToken, now);
    await db.updateMediaAsset(workspaceId, mediaId, {
      scanStatus: "clean",
      objectKey: `media/${workspaceId}/${mediaId}/${finalizationToken}.png`,
      finalizationToken,
      finalizedAt: now,
    });
    await expect(
      jobs.complete({
        ...fence,
        pages: [
          { pageNumber: 1, mediaId, width: 100, height: 100, extractedText: "", warnings: [] },
        ],
        warnings: [],
      }),
    ).resolves.toBe(true);
    const draft = structuredClone(source.draft);
    const block = draft.blocks[0]!;
    if (block.kind !== "content" || !block.scene)
      throw new Error("Expected a native content slide");
    block.sourceDisclosure = {
      sourceName: "Page.png",
      sourceDigest,
      provider: "Polling Pops",
      model: "visual-import-v1",
    };
    block.scene.nodes.push({
      id: "imported-diagram",
      type: "image",
      mediaId,
      altText: "Converted diagram",
      frame: { x: 58, y: 40, width: 34, height: 43 },
    });
    block.scene.readingOrder.push("imported-diagram");
    const updated = await presentations.updatePresentationDraft({
      workspaceId,
      editorId: actorId,
      presentationId: source.id,
      draft,
      expectedRevision: 0,
      mutationId: randomUUID(),
      draftHash: "a".repeat(64),
      visualImportId: id,
    });
    expect(updated?.draftRevision).toBe(1);
    const saved = await presentations.savePrivatePresentationTemplate({
      ...save,
      sourceRevision: 1,
    });
    expect(presentationMediaReferences(saved.template.draft)).toMatchObject([{ mediaId }]);
    expect(saved.template.draft.blocks[0]).not.toHaveProperty("sourceDisclosure");
    const remix = await presentations.usePrivatePresentationTemplate(use);
    expect(await db.listMediaReferences(workspaceId, mediaId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ownerType: "presentation_visual_import", ownerId: id }),
        expect.objectContaining({ ownerType: "private_presentation_template" }),
        expect.objectContaining({ ownerType: "presentation_draft", ownerId: remix.presentationId }),
      ]),
    );
  });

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
  conformance(
    () => new MemoryRepository(),
    async (db, mediaId) => {
      (db as MemoryRepository).mediaAssets.get(mediaId)!.scanStatus = "rejected";
    },
  );

  it("keeps template media retained until organization membership removal commits", async () => {
    const db = new MemoryRepository();
    const { presentations, scope, imageIds, editorSave, saved, remove } =
      await organizationTemplateFixture(db);
    const { memoryStore } = getMemoryPlatformRepository(db);
    await expect(
      memoryStore.transaction("test-organization-removal", async () => {
        expect(await remove()).toBe(true);
        for (const mediaId of imageIds)
          expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).toBeNull();
        throw new Error("Roll back removal");
      }),
    ).rejects.toThrow("Roll back removal");
    await expect(
      presentations.getPrivatePresentationTemplate(editorSave, editorSave.id),
    ).resolves.toEqual(saved.template);
    for (const mediaId of imageIds)
      expect(await db.claimMediaAssetDeletion(scope.workspaceId, mediaId)).toBeNull();
  });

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
  const waitingFor = async (query: string) => {
    const result = await administrator.pool.query(
      `SELECT 1 FROM pg_stat_activity
       WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE $2`,
      [database, query],
    );
    return result.rows.length > 0;
  };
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

  conformance(
    () => repository,
    async (_db, mediaId) => {
      await administrator.pool.query("UPDATE media_assets SET scan_status='rejected' WHERE id=$1", [
        mediaId,
      ]);
    },
  );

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

  it("protects template media edges from raw runtime writes and releases them on workspace erasure", async () => {
    const { presentations, scope, save, imageIds } = await fixture(repository, "clean");
    const foreign = await fixture(repository, "clean");
    const { template } = await presentations.savePrivatePresentationTemplate(save);
    const existingRefs = await repository.listMediaReferences(scope.workspaceId, imageIds[0]);
    const ownership = existingRefs.find(
      ({ ownerType }) => ownerType === "private_presentation_template",
    )!;
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.workspace_id',$1,true), set_config('app.user_id',$2,true)",
        [scope.workspaceId, scope.actorId],
      );
      expect(
        (
          await client.query(
            "DELETE FROM media_references WHERE workspace_id=$1 AND owner_type='private_presentation_template' AND owner_id=$2",
            [scope.workspaceId, ownership.ownerId],
          )
        ).rowCount,
      ).toBe(0);
      await client.query("SAVEPOINT forged_edge");
      await expect(
        client.query(
          "INSERT INTO media_references (workspace_id, media_id, owner_type, owner_id) VALUES ($1,$2,'private_presentation_template',$3)",
          [scope.workspaceId, imageIds[0], randomUUID()],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK TO SAVEPOINT forged_edge");

      await client.query("SAVEPOINT forged_owner");
      await expect(
        client.query(
          `INSERT INTO private_presentation_templates
         (workspace_id, actor_id, id, request_hash, draft, created_at, media_owner_id)
         VALUES ($1,$2,$3,$4,$5,now(),$6)`,
          [
            scope.workspaceId,
            scope.actorId,
            randomUUID(),
            "a".repeat(64),
            JSON.stringify(template.draft),
            ownership.ownerId,
          ],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK TO SAVEPOINT forged_owner");

      const invalidDraft = structuredClone(template.draft);
      const block = invalidDraft.blocks.find(({ kind }) => kind === "question")!;
      if (block.kind !== "question") throw new Error("Expected a question slide");
      block.question.mediaId = foreign.imageIds[0]!;
      await expect(
        client.query(
          `INSERT INTO private_presentation_templates (workspace_id, actor_id, id, request_hash, draft, created_at)
         VALUES ($1,$2,$3,$4,$5,now())`,
          [
            scope.workspaceId,
            scope.actorId,
            randomUUID(),
            "a".repeat(64),
            JSON.stringify(invalidDraft),
          ],
        ),
      ).rejects.toMatchObject({
        code: "23503",
        constraint: "private_presentation_template_media_available",
      });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect(await repository.listMediaReferences(scope.workspaceId, imageIds[0])).toEqual(
      existingRefs,
    );
    await repository.deleteAccount(scope.actorId);
    expect(await repository.listMediaReferences(scope.workspaceId)).toEqual([]);
    for (const mediaId of imageIds) {
      expect(await repository.getMediaAsset(scope.workspaceId, mediaId)).toBeNull();
    }
  });

  it("releases template media when member removal waits for a concurrent save", async () => {
    const { actor, presentations, scope, source, save, imageIds } = await fixture(
      repository,
      "clean",
    );
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, actor, editor, "editor");
    const blocker = await administrator.pool.connect();
    const pending: Promise<unknown>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM presentations WHERE id=$1 FOR UPDATE", [source.id]);
      const saving = presentations.savePrivatePresentationTemplate({
        ...save,
        actorId: editor.userId,
      });
      pending.push(saving);
      await expect
        .poll(() => waitingFor("%FROM presentations%status <> 'archived' FOR SHARE%"))
        .toBe(true);
      const removal = repository.removeWorkspaceMember(scope.workspaceId, editor.userId);
      pending.push(removal);
      await expect.poll(() => waitingFor("%DELETE FROM workspace_members%")).toBe(true);
      await blocker.query("COMMIT");
      await expect(saving).resolves.toMatchObject({ status: "created" });
      await expect(removal).resolves.toBe(true);
      for (const mediaId of imageIds) {
        const refs = await repository.listMediaReferences(scope.workspaceId, mediaId);
        expect(refs.map(({ ownerType }) => ownerType)).toEqual([
          "presentation_draft",
          "presentation_history",
        ]);
      }
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled(pending);
    }
  });

  it.each(["account", "workspace"] as const)(
    "allows concurrent member removal to complete after %s erasure",
    async (erasure) => {
      const { actor, presentations, scope, save } = await fixture(repository, "clean");
      const editor = await assistanceIdentity(repository);
      await summaryMember(repository, actor, editor, "editor");
      await presentations.savePrivatePresentationTemplate({ ...save, actorId: editor.userId });
      const blocker = await administrator.pool.connect();
      const pending: Promise<unknown>[] = [];
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM private_presentation_templates WHERE workspace_id=$1 AND actor_id=$2 FOR UPDATE",
          [scope.workspaceId, editor.userId],
        );
        const erasing = repository.deleteAccount(
          erasure === "account" ? editor.userId : actor.userId,
        );
        pending.push(erasing);
        const erasureQuery =
          erasure === "account"
            ? "DELETE FROM private_presentation_templates WHERE actor_id%"
            : "DELETE FROM workspaces WHERE id%";
        await expect.poll(() => waitingFor(erasureQuery)).toBe(true);
        const removal = repository.removeWorkspaceMember(scope.workspaceId, editor.userId);
        pending.push(removal);
        await expect.poll(() => waitingFor("%DELETE FROM workspace_members%")).toBe(true);

        await blocker.query("COMMIT");
        await expect(erasing).resolves.toBeUndefined();
        await expect(removal).resolves.toBe(false);
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
        await Promise.allSettled(pending);
      }
    },
  );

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
