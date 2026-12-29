import { randomUUID } from "node:crypto";
import {
  privatePresentationTemplateImages,
  privatePresentationTemplateStructure,
  type PresentationDraft,
} from "@openround/contracts";
import { expect } from "vitest";
import {
  privatePresentationTemplateImagesDigest,
  privatePresentationTemplateStructureDigest,
  type PresentationBriefCreation,
  type Repository,
} from "../../src/index.js";
import { presentationMediaReferences } from "../../src/media-references.js";
import { assistanceIdentity } from "./presentation-assistance-conformance.js";
import { sourcePresentationBriefFixture } from "./presentation-creation-conformance.js";
import { summaryMember } from "./session-summary-conformance.js";

const placeholderFrame = { x: 7, y: 76, width: 86, height: 15 };

export async function sourcePresentationBriefTemplateImagesFixture(
  repository: Repository,
  { withPlaceholder = false } = {},
) {
  const f = await sourcePresentationBriefFixture(repository, { withInteractions: true });
  await f.complete();
  const scope = { workspaceId: f.actor.workspaceId, actorId: f.actor.userId };
  const saveTemplate = async ({ workspaceId, actorId }: typeof scope, withImages = true) => {
    const record = f.record({ ...f.actor, workspaceId, userId: actorId });
    const mediaIds: string[] = [];
    if (withImages) {
      record.draft.blocks = [];
      for (const index of [0, 1, 2]) {
        const block = f.record().draft.blocks[0]!;
        if (block.kind !== "content" || !block.scene) throw new Error("Expected a native slide");
        if (withPlaceholder && index === 2) {
          const body = block.scene.nodes.find(
            (node) => node.type === "text" && node.role === "body",
          );
          if (body?.type !== "text") throw new Error("Expected a body frame");
          body.frame.height = 34;
          const id = randomUUID();
          block.scene.nodes.push({
            id,
            type: "text",
            role: "body",
            text: "{{Facilitator reminder}}",
            frame: placeholderFrame,
          });
          block.scene.readingOrder.push(id);
          record.draft.blocks.push(block);
          continue;
        }
        const mediaId = randomUUID();
        mediaIds.push(mediaId);
        await repository.createMediaAsset({
          id: mediaId,
          workspaceId,
          objectKey: `media/${workspaceId}/${mediaId}.png`,
          mimeType: "image/png",
          sizeBytes: 20,
          scanStatus: "clean",
          altText: "Stored asset metadata",
          createdAt: new Date(),
        });
        for (const node of block.scene.nodes) {
          if (node.type !== "text") continue;
          node.text = `Private template ${node.role} ${index}`;
          if (node.role === "body") node.frame.width = 40;
        }
        block.scene.nodes.push({
          id: `template-photo-${index}`,
          type: "image",
          mediaId,
          altText: `Library image ${index}`,
          frame: { x: 54, y: 33, width: 36 + index, height: 56 },
          fit: "cover",
          focalPoint: { x: 25, y: 75 },
        });
        block.scene.readingOrder.push(`template-photo-${index}`);
        record.draft.blocks.push(block);
      }
    }
    const source = await f.presentations.createPresentation(record);
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    const projection = privatePresentationTemplateImages(template.draft);
    return { source, template, projection, mediaIds };
  };
  const owned = await saveTemplate(scope);
  if (!owned.projection) throw new Error("Expected supported template image slots");
  const intent: PresentationBriefCreation & {
    templateImages: NonNullable<PresentationBriefCreation["templateImages"]>;
  } = {
    ...f.intent,
    slideIndices: [2, 1, 0],
    interactionIndices: [2],
    templateImages: {
      id: owned.template.id,
      digest: privatePresentationTemplateImagesDigest(owned.projection),
      slideIndices: withPlaceholder ? [1] : [2, 1],
    },
  };
  return { ...f, scope, saveTemplate, owned, intent };
}

const mediaIds = (draft: PresentationDraft) =>
  presentationMediaReferences(draft).map(({ mediaId }) => mediaId);

export async function expectSourcePresentationBriefTemplateImages(
  repository: Repository,
  revokeImage: (mediaId: string) => Promise<void> | void,
) {
  const f = await sourcePresentationBriefTemplateImagesFixture(repository);
  const { presentations, scope, owned, intent } = f;
  const { workspaceId } = scope;
  const peer = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, peer, "editor");
  await summaryMember(repository, peer, f.actor, "editor");
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  const saveForeign = async (foreignScope: typeof scope) => {
    const { template, projection } = await f.saveTemplate(foreignScope);
    if (!projection) throw new Error("Expected a foreign template projection");
    return {
      ...intent.templateImages,
      id: template.id,
      digest: privatePresentationTemplateImagesDigest(projection),
    };
  };
  const foreignActor = await saveForeign({ workspaceId, actorId: peer.userId });
  const foreignWorkspace = await saveForeign({ ...scope, workspaceId: peer.workspaceId });
  const empty = await f.saveTemplate(scope, false);
  expect(empty.projection).toBeNull();
  const stale = { ...intent.templateImages, digest: "a".repeat(64) };
  for (const templateImages of [
    stale,
    foreignActor,
    foreignWorkspace,
    { ...intent.templateImages, id: empty.template.id },
    { ...intent.templateImages, id: randomUUID() },
  ])
    await expect(save({ templateImages })).rejects.toMatchObject({
      code: "TEMPLATE_IMAGES_UNAVAILABLE",
    });

  const [unapproved, firstImage, lastImage] = owned.mediaIds as [string, string, string];
  await revokeImage(unapproved);
  await expect(
    save({ templateImages: { ...intent.templateImages, slideIndices: [0, 2] } }),
  ).rejects.toMatchObject({ code: "TEMPLATE_IMAGES_UNAVAILABLE" });
  expect(await presentations.listPresentations(workspaceId)).toHaveLength(3);

  const [first, second] = await Promise.all([
    save(),
    save({
      slideIndices: [0, 1, 2],
      templateImages: { ...intent.templateImages, slideIndices: [1, 2] },
    }),
  ]);
  expect([first.status, second.status].sort()).toEqual(["created", "duplicate"]);
  const { presentation } = first;
  expect(second.presentation).toEqual(presentation);
  expect(presentation.draft.blocks).toMatchObject([
    {
      kind: "content",
      scene: {
        nodes: expect.arrayContaining([expect.objectContaining({ text: "Morning entrance" })]),
      },
    },
    {
      kind: "content",
      scene: {
        nodes: expect.arrayContaining([
          expect.objectContaining({ text: "Information desk" }),
          expect.objectContaining({
            type: "image",
            mediaId: firstImage,
            altText: "Library image 1",
            frame: { x: 54, y: 33, width: 37, height: 56 },
          }),
        ]),
      },
    },
    {
      kind: "content",
      scene: {
        nodes: expect.arrayContaining([
          expect.objectContaining({ text: "Notices" }),
          expect.objectContaining({
            type: "image",
            mediaId: lastImage,
            altText: "Library image 2",
            fit: "cover",
            focalPoint: { x: 25, y: 75 },
          }),
        ]),
      },
    },
    { kind: "question", question: { prompt: "Which notices interest you most?" } },
  ]);
  expect(mediaIds(presentation.draft)).toEqual([firstImage, lastImage]);
  const content = JSON.stringify(presentation.draft);
  for (const privateValue of [
    "Private template",
    "template-photo-",
    "Stored asset metadata",
    unapproved,
    intent.templateImages.digest,
    intent.templateImages.id,
  ])
    expect(content).not.toContain(privateValue);
  expect(await presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject([
    { revision: 0, draft: presentation.draft },
  ]);

  const { presentation: plain } = await save({
    creationRequestId: randomUUID(),
    templateImages: undefined,
  });
  expect(mediaIds(plain.draft)).toEqual([]);
  const { presentation: sparse } = await save({
    creationRequestId: randomUUID(),
    slideIndices: [2, 0],
    templateImages: { ...intent.templateImages, slideIndices: [2] },
  });
  expect(mediaIds(sparse.draft)).toEqual([lastImage]);
  await expect(save({ templateImages: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templateImages: stale })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    save({ templateImages: { ...intent.templateImages, slideIndices: [1] } }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await revokeImage(firstImage);
  await expect(save()).resolves.toEqual({ status: "duplicate", presentation });
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_IMAGES_UNAVAILABLE",
  });
  expect(await presentations.deletePrivatePresentationTemplate(scope, owned.template.id)).toBe(
    true,
  );
  await presentations.archivePresentation(workspaceId, owned.source.id, true);
  expect(await presentations.deletePresentation(workspaceId, owned.source.id)).toBe("deleted");
  const refs = await repository.listMediaReferences(workspaceId, firstImage);
  expect(refs.map(({ ownerType }) => ownerType)).toEqual([
    "presentation_draft",
    "presentation_history",
  ]);
  expect(await repository.claimMediaAssetDeletion(workspaceId, firstImage)).toBeNull();
  expect(await repository.listMediaReferences(workspaceId, unapproved)).toEqual([]);
  expect(await repository.claimMediaAssetDeletion(workspaceId, unapproved)).not.toBeNull();

  expect(await f.jobs.cancel(f.job, new Date())).toBeTruthy();
  await expect(save({ allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  expect(
    (await repository.listAuditEvents(workspaceId, null, 30)).filter(
      ({ action, targetId }) => action === "presentation.create" && targetId === presentation.id,
    ),
  ).toHaveLength(1);
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplateImagesAndFills(repository: Repository) {
  const f = await sourcePresentationBriefTemplateImagesFixture(repository, {
    withPlaceholder: true,
  });
  const structure = privatePresentationTemplateStructure(f.owned.template.draft);
  if (!structure) throw new Error("Expected a template with a placeholder");
  const intent = {
    ...f.intent,
    slideIndices: [2, 1],
    templateStructure: {
      id: f.owned.template.id,
      digest: privatePresentationTemplateStructureDigest(structure),
    },
    templateFills: [{ slideIndex: 2, text: "Meet by the main entrance." }],
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  const { presentation, status } = await save();
  expect(status).toBe("created");
  expect(presentation.draft.blocks).toMatchObject([
    {
      kind: "content",
      scene: {
        nodes: [
          { type: "text", text: "Information desk" },
          { type: "text" },
          { type: "image", mediaId: f.owned.mediaIds[1] },
        ],
      },
    },
    {
      kind: "content",
      scene: {
        nodes: [
          { type: "text", text: "Notices" },
          { type: "text" },
          { type: "text", text: intent.templateFills[0]!.text, frame: placeholderFrame },
        ],
      },
    },
    { kind: "question" },
  ]);
  expect(
    await f.presentations.deletePrivatePresentationTemplate(f.scope, f.owned.template.id),
  ).toBe(true);
  await expect(save({ slideIndices: [1, 2], allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  await expect(save({ templateFills: [] })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templateImages: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  expect(await f.presentations.listPresentations(f.scope.workspaceId)).toHaveLength(2);
  return { intent, presentationId: presentation.id };
}
