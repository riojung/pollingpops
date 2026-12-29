import { randomUUID } from "node:crypto";
import {
  createSourcePresentationBriefDraft,
  privatePresentationTemplateImages,
  privatePresentationTemplatePolls,
  privatePresentationTemplateSections,
  privatePresentationTemplateStructure,
  type PresentationDraft,
  type PrivatePresentationTemplateSlotRange,
} from "@openround/contracts";
import { expect } from "vitest";
import {
  privatePresentationTemplateImagesDigest,
  privatePresentationTemplatePollsDigest,
  privatePresentationTemplateSectionsDigest,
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

export async function expectExtendedPresentationBriefTemplateReuse(
  repository: Repository,
  revokeImage: (mediaId: string) => Promise<void> | void,
) {
  const f = await sourcePresentationBriefFixture(repository, {
    extended: true,
    withInteractions: true,
  });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const scope = { workspaceId, actorId };
  const draft = createSourcePresentationBriefDraft(
    f.output.brief,
    f.output.presentationProposal!,
    [0, 1, 2, 3, 4, 5],
    randomUUID,
    [1, 5],
  );
  const content = draft.blocks.filter((block) => block.kind === "content");
  const [earlyPoll, latePoll] = draft.blocks.filter((block) => block.kind === "question");
  earlyPoll!.question.timeLimitSeconds = 35;
  latePoll!.question.timeLimitSeconds = 55;
  draft.sections = [
    {
      id: randomUUID(),
      title: "Private opening",
      blockIds: [content[1]!.id, earlyPoll!.id],
    },
    {
      id: randomUUID(),
      title: "Private closing",
      blockIds: [content[4]!.id, content[5]!.id, latePoll!.id],
    },
  ];
  const titleFrame = { x: 6, y: 8, width: 88, height: 16 };
  const bodyFrame = { x: 7, y: 30, width: 86, height: 38 };
  const imageFrame = { x: 53, y: 30, width: 40, height: 38 };
  const templateMarker = "{{Private facilitator reminder}}";
  for (const [index, block] of content.entries()) {
    const scene = block.scene!;
    for (const node of scene.nodes) {
      if (node.type !== "text") continue;
      node.frame =
        node.role === "title"
          ? titleFrame
          : { ...bodyFrame, width: index === 0 || index === 4 ? 40 : bodyFrame.width };
    }
  }
  const markerId = randomUUID();
  content[3]!.scene!.nodes.push({
    id: markerId,
    type: "text",
    role: "body",
    text: templateMarker,
    frame: placeholderFrame,
  });
  content[3]!.scene!.readingOrder.push(markerId);
  const earlyImage = randomUUID();
  const lateImage = randomUUID();
  for (const [index, mediaId] of [
    [0, earlyImage],
    [4, lateImage],
  ] as const) {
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
    const scene = content[index]!.scene!;
    const nodeId = randomUUID();
    scene.nodes.push({
      id: nodeId,
      type: "image",
      mediaId,
      frame: imageFrame,
      altText: "Library photo",
    });
    scene.readingOrder.push(nodeId);
  }
  const source = await f.presentations.createPresentation({
    ...f.record(),
    title: draft.title,
    description: draft.description,
    draft,
    draftSchemaVersion: draft.schemaVersion,
  });
  const { template } = await f.presentations.savePrivatePresentationTemplate({
    ...scope,
    id: randomUUID(),
    sourceId: source.id,
    sourceRevision: source.draftRevision,
  });
  const pins = (range: PrivatePresentationTemplateSlotRange) => {
    const structure = privatePresentationTemplateStructure(template.draft, undefined, range);
    const sections = privatePresentationTemplateSections(template.draft, range);
    const polls = privatePresentationTemplatePolls(template.draft, range);
    const images = privatePresentationTemplateImages(template.draft, range);
    if (!structure || !sections || !polls || !images) throw new Error("Expected reusable slots");
    return {
      templateStructure: {
        id: template.id,
        digest: privatePresentationTemplateStructureDigest(structure),
      },
      templateSections: {
        id: template.id,
        digest: privatePresentationTemplateSectionsDigest(sections),
      },
      templatePolls: { id: template.id, digest: privatePresentationTemplatePollsDigest(polls) },
      templateImages: { id: template.id, digest: privatePresentationTemplateImagesDigest(images) },
    };
  };
  const extended = pins("extended");
  const standard = pins("standard");
  const fill = { slideIndex: 3, text: "Meet at the information desk." };
  const intent = {
    ...f.intent,
    ...extended,
    slideIndices: [5, 4, 3, 1, 0],
    interactionIndices: [5, 1],
    templateImages: { ...extended.templateImages, slideIndices: [4, 0] },
    templateFills: [fill],
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });

  await expect(save({ templateStructure: standard.templateStructure })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  await expect(
    save({ templateImages: { ...standard.templateImages, slideIndices: [0, 4] } }),
  ).rejects.toMatchObject({ code: "TEMPLATE_IMAGES_UNAVAILABLE" });
  await expect(
    save({
      slideIndices: [5],
      interactionIndices: [5],
      templateStructure: undefined,
      templateSections: standard.templateSections,
      templatePolls: undefined,
      templateImages: undefined,
      templateFills: undefined,
    }),
  ).rejects.toMatchObject({ code: "TEMPLATE_SECTIONS_UNAVAILABLE" });
  await expect(
    save({
      slideIndices: [5],
      interactionIndices: [5],
      templateStructure: undefined,
      templateSections: undefined,
      templatePolls: standard.templatePolls,
      templateImages: undefined,
      templateFills: undefined,
    }),
  ).rejects.toMatchObject({ code: "TEMPLATE_POLLS_UNAVAILABLE" });

  const { status, presentation } = await save();
  expect(status).toBe("created");
  const saved = presentation.draft;
  expect(saved.blocks).toMatchObject([
    {
      kind: "content",
      scene: { nodes: [{ type: "text" }, { type: "text" }, { mediaId: earlyImage }] },
    },
    {
      kind: "content",
      scene: { nodes: [{ text: "Information desk", frame: titleFrame }, { type: "text" }] },
    },
    {
      kind: "question",
      question: { prompt: "Which service would you try first?", timeLimitSeconds: 35 },
    },
    {
      kind: "content",
      scene: {
        nodes: [
          { text: "Arrival route", frame: titleFrame },
          { type: "text" },
          { text: fill.text, frame: placeholderFrame },
        ],
      },
    },
    {
      kind: "content",
      scene: {
        nodes: [
          { text: "Help on arrival" },
          { type: "text" },
          { mediaId: lateImage, frame: imageFrame },
        ],
      },
    },
    {
      kind: "content",
      scene: { nodes: [{ text: "Find the notice board", frame: titleFrame }, { type: "text" }] },
    },
    {
      kind: "question",
      question: { prompt: "Which notice would you read first?", timeLimitSeconds: 55 },
    },
  ]);
  expect(saved.sections).toMatchObject([
    { title: "Information desk", blockIds: saved.blocks.slice(1, 3).map(({ id }) => id) },
    { title: "Help on arrival", blockIds: saved.blocks.slice(4, 7).map(({ id }) => id) },
  ]);
  expect(JSON.stringify(saved)).not.toMatch(/Private (opening|closing|facilitator reminder)/u);

  await revokeImage(lateImage);
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_IMAGES_UNAVAILABLE",
  });
  const availableOnly = await save({
    creationRequestId: randomUUID(),
    templateImages: { ...extended.templateImages, slideIndices: [0] },
  });
  expect(availableOnly.status).toBe("created");
  expect(mediaIds(availableOnly.presentation.draft)).toEqual([earlyImage]);
  const legacy = await save({
    ...standard,
    creationRequestId: randomUUID(),
    templateImages: { ...standard.templateImages, slideIndices: [0] },
    templateFills: undefined,
  });
  expect(legacy.status).toBe("created");
  const legacyDraft = legacy.presentation.draft;
  expect(mediaIds(legacyDraft)).toEqual([earlyImage]);
  expect(legacyDraft.blocks[1]).toMatchObject({ scene: { nodes: [{ frame: titleFrame }, {}] } });
  expect(legacyDraft.blocks[3]).toMatchObject({
    scene: { nodes: [{ type: "text" }, { type: "text" }] },
  });
  expect(legacyDraft.blocks[5]).not.toMatchObject({
    scene: { nodes: [{ frame: titleFrame }, {}] },
  });
  expect(legacyDraft.blocks[6]).toMatchObject({ question: { timeLimitSeconds: 20 } });
  expect(legacyDraft.sections).toMatchObject([
    { title: "Information desk", blockIds: legacyDraft.blocks.slice(1, 3).map(({ id }) => id) },
  ]);

  expect(await f.presentations.deletePrivatePresentationTemplate(scope, template.id)).toBe(true);
  await expect(
    save({
      slideIndices: [0, 1, 3, 4, 5],
      interactionIndices: [1, 5],
      templateImages: { ...intent.templateImages, slideIndices: [0, 4] },
      allowNewCreation: false,
    }),
  ).resolves.toEqual({ status: "duplicate", presentation });
  await expect(save({ templatePolls: standard.templatePolls })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  return { intent, presentationId: presentation.id };
}
