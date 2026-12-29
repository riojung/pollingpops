import { describe, expect, it } from "vitest";
import {
  CreateSourcePresentationBriefDraftSchema,
  InsertSourcePresentationBriefSlidesSchema,
  PresentationDraftSchema,
  PrivatePresentationTemplateImagesRefSchema,
  PrivatePresentationTemplateImagesResponseSchema,
  createReviewedBriefPresentationScene,
  createSourcePresentationBriefDraft,
  createSourcePresentationBriefSlideScene,
  privatePresentationTemplateImages,
  privatePresentationTemplateStructure,
  type ContentSlideDraft,
  type PresentationSceneNode,
  type RoundBrief,
  type SourcePresentationBriefProposal,
} from "../src/index.js";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const privateTitle = "The template’s original title";
const privateBody = "The template’s original body";
const imageSlot = {
  title: { x: 7, y: 5, width: 86, height: 23 },
  body: { x: 7, y: 32, width: 30, height: 59 },
  image: {
    mediaId: id(91),
    altText: "Three timber raised beds",
    frame: { x: 43, y: 30, width: 50, height: 60 },
    fit: "cover" as const,
    focalPoint: { x: 35, y: 64 },
  },
};
function contentSlide(number: number): ContentSlideDraft {
  const scene = createReviewedBriefPresentationScene(
    { title: privateTitle, body: privateBody },
    id(number + 1),
    id(number + 2),
    "en-CA",
  );
  return {
    id: id(number),
    kind: "content",
    layout: "title_body",
    textElements: [],
    mediaId: null,
    mediaAlt: null,
    speakerNotes: "The template’s private notes",
    citations: [{ locator: "Page 5", excerpt: "The template’s private evidence" }],
    scene: {
      ...scene,
      nodes: [
        { type: "image", id: id(number + 3), rotation: 0, ...imageSlot.image },
        ...scene.nodes
          .toReversed()
          .map((node) => (node.type === "text" ? { ...node, frame: imageSlot[node.role] } : node)),
      ],
      readingOrder: [...scene.readingOrder, id(number + 3)],
    },
  };
}

function withNodes(slide: ContentSlideDraft, nodes: PresentationSceneNode[]): ContentSlideDraft {
  return { ...slide, scene: { ...slide.scene!, nodes, readingOrder: nodes.map(({ id }) => id) } };
}

function template(...blocks: ContentSlideDraft[]) {
  return PresentationDraftSchema.parse({
    title: "Garden template",
    description: "Private template description",
    experiencePreset: { id: "pops", version: 1 },
    schemaVersion: 16,
    blocks,
  });
}

const ref = { id: id(92), digest: "a".repeat(64) };
const brief: RoundBrief = {
  title: "Garden induction",
  audience: "Volunteers",
  durationMinutes: 8,
  language: "en-CA",
  style: "Briefing",
  objective: "Plan the first watering rota.",
  assumptions: [],
};
const proposal: SourcePresentationBriefProposal = {
  basis: "reviewed-brief",
  sourceDigest: "a".repeat(64),
  provider: "synthetic",
  model: "synthetic",
  slides: ["Tasks", "Tools", "Roster"].map((title) => ({
    title,
    body: "Check the soil.\n\nUse the right tools.",
    speakerNotes: "Ask for volunteers.",
    citations: [],
  })),
};

describe("private Presentation template image placements", () => {
  it("projects the first three visible positions with gaps and only the approved placement fields", () => {
    const first = contentSlide(10);
    const textOnly = withNodes(
      first,
      first.scene!.nodes.filter(({ type }) => type === "text"),
    );
    const source = template(
      textOnly,
      { ...contentSlide(20), hidden: true },
      contentSlide(30),
      withNodes(
        contentSlide(40),
        contentSlide(40).scene!.nodes.map((node) =>
          node.type === "image" ? { ...node, altText: null } : node,
        ),
      ),
      contentSlide(50),
    );
    expect(privatePresentationTemplateImages(source)).toEqual({ slots: [null, imageSlot, null] });
    expect(
      privatePresentationTemplateImages(template(textOnly, { ...contentSlide(20), hidden: true })),
    ).toBeNull();
    expect(
      privatePresentationTemplateImages(
        template(
          textOnly,
          withNodes(
            contentSlide(20),
            contentSlide(20).scene!.nodes.filter(({ type }) => type === "text"),
          ),
          withNodes(
            contentSlide(30),
            contentSlide(30).scene!.nodes.filter(({ type }) => type === "text"),
          ),
          contentSlide(40),
        ),
      ),
    ).toBeNull();
  });

  it("projects eligible images through slot six and ignores later images", () => {
    const firstFour = [10, 20, 30, 40].map((number) => {
      const slide = contentSlide(number);
      return withNodes(
        slide,
        slide.scene!.nodes.filter(({ type }) => type === "text"),
      );
    });
    const undescribed = contentSlide(60);
    const source = template(
      ...firstFour,
      { ...contentSlide(50), hidden: true },
      withNodes(
        undescribed,
        undescribed.scene!.nodes.map((node) =>
          node.type === "image" ? { ...node, altText: null } : node,
        ),
      ),
      contentSlide(70),
      contentSlide(80),
    );
    const images = { slots: [null, null, null, null, null, imageSlot] };
    expect(privatePresentationTemplateImages(source)).toBeNull();
    expect(privatePresentationTemplateImages(source, "extended")).toEqual(images);
    const response = { images: { ...images, ref } };
    expect(PrivatePresentationTemplateImagesResponseSchema.parse(response)).toEqual(response);
  });

  it("rejects grouped, rotated, overlapping, and incomplete native image placements", () => {
    const first = contentSlide(10);
    const nodes = first.scene!.nodes;
    for (const invalid of [
      { ...first, scene: { ...first.scene!, groups: [{ id: id(14), nodeIds: [id(11), id(13)] }] } },
      withNodes(
        first,
        nodes.map((node) => (node.type === "image" ? { ...node, rotation: 1 } : node)),
      ),
      withNodes(
        first,
        nodes.map((node) =>
          node.type === "text" && node.role === "title" ? { ...node, rotation: 1 } : node,
        ),
      ),
      withNodes(
        first,
        nodes.map((node) => (node.type === "image" ? { ...node, frame: imageSlot.body } : node)),
      ),
      withNodes(
        first,
        nodes.map((node) => (node.type === "image" ? { ...node, altText: "  " } : node)),
      ),
      withNodes(
        first,
        nodes.filter((node) => node.type !== "text" || node.role !== "body"),
      ),
      withNodes(first, [...nodes, { ...nodes[0]!, id: id(14) }]),
    ]) {
      expect(privatePresentationTemplateImages(template(invalid))).toBeNull();
    }
  });

  it("validates the private projection and crop metadata without accepting other template content", () => {
    const response = { images: { slots: [null, imageSlot], ref } };
    expect(PrivatePresentationTemplateImagesResponseSchema.parse(response)).toEqual(response);
    expect(PrivatePresentationTemplateImagesResponseSchema.parse({ images: null })).toEqual({
      images: null,
    });
    for (const slot of [
      { ...imageSlot, speakerNotes: "Private notes" },
      { ...imageSlot, title: { ...imageSlot.title, text: privateTitle } },
      {
        ...imageSlot,
        image: { ...imageSlot.image, frame: { ...imageSlot.image.frame, width: 80 } },
      },
      { ...imageSlot, image: { ...imageSlot.image, fit: "contain" } },
      { ...imageSlot, image: { ...imageSlot.image, mediaId: "https://example.com/image" } },
      { ...imageSlot, image: { ...imageSlot.image, altText: "" } },
      { ...imageSlot, image: { ...imageSlot.image, altText: "Private\u0000data" } },
      { ...imageSlot, image: { ...imageSlot.image, altText: "a".repeat(301) } },
    ]) {
      expect(
        PrivatePresentationTemplateImagesResponseSchema.safeParse({
          images: { slots: [slot], ref },
        }).success,
      ).toBe(false);
    }
    for (const slots of [[], [null], [null, null, null, null, null, null, imageSlot]]) {
      expect(
        PrivatePresentationTemplateImagesResponseSchema.safeParse({ images: { slots, ref } })
          .success,
      ).toBe(false);
    }
  });

  it("only allows pinned and compatible image placements on new-draft creation", () => {
    const review = {
      jobId: id(93),
      proposalRevision: "b".repeat(64),
      creationContext: { actorId: id(94), workspaceId: id(95) },
      reviewed: true,
      slideIndices: [2, 0, 1],
    };
    const input = { ...review, creationRequestId: id(96) };
    const templateImages = { ...ref, slideIndices: [2, 0] };
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...input,
        templateImages,
        templateStyle: ref,
        templateStructure: { ...ref, format: "chart" },
        templateSections: ref,
        templatePolls: ref,
        chartSlideIndex: 1,
        interactionIndices: [2],
      }).templateImages,
    ).toEqual(templateImages);
    const extendedApprovals = { ...ref, slideIndices: [5, 4, 3, 2, 1, 0] };
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...input,
        slideIndices: [0, 1, 2, 3, 4, 5],
        templateImages: extendedApprovals,
      }).templateImages,
    ).toEqual(extendedApprovals);
    expect(
      PrivatePresentationTemplateImagesRefSchema.safeParse({ ...ref, slideIndices: [6] }).success,
    ).toBe(false);
    for (const overrides of [
      { slideIndices: [0, 1] },
      { chartSlideIndex: 0 },
      { diagramSlideIndex: 2 },
      ...["templateStyle", "templateStructure", "templateSections", "templatePolls"].map(
        (field) => ({ [field]: { ...ref, id: id(97) } }),
      ),
      ...[[], [0, 0], [3], [-1], [0.5]].map((slideIndices) => ({
        templateImages: { ...ref, slideIndices },
      })),
      { templateImages: { ...templateImages, slots: [imageSlot] } },
      { templateImages: { ...templateImages, digest: "invalid" } },
    ]) {
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({
          ...input,
          templateImages,
          ...overrides,
        }).success,
      ).toBe(false);
    }
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: id(96),
        expectedRevision: 0,
        afterBlockId: null,
        templateImages,
      }).success,
    ).toBe(false);
  });

  it("shares editable approved image geometry between preview and saved proposal positions", () => {
    const structureSlot = {
      title: { x: 4, y: 5, width: 90, height: 23 },
      body: { x: 4, y: 32, width: 90, height: 59 },
    };
    let nextId = 100;
    const saved = createSourcePresentationBriefDraft(
      brief,
      proposal,
      [2, 1],
      () => id(nextId++),
      [],
      undefined,
      undefined,
      { slots: [null, null, structureSlot] },
      undefined,
      undefined,
      [null, null, imageSlot],
    );
    const [withoutImage, withImage] = saved.blocks;
    if (withoutImage?.kind !== "content" || withImage?.kind !== "content" || !withImage.scene)
      throw new Error("Missing reviewed content slides");
    expect(withoutImage.scene?.nodes.some(({ type }) => type === "image")).toBe(false);
    const ids = withImage.scene.nodes.map(({ id }) => id);
    expect(withImage.scene.nodes).toEqual([
      expect.objectContaining({
        type: "text",
        role: "title",
        text: "Roster",
        frame: imageSlot.title,
      }),
      expect.objectContaining({
        type: "text",
        role: "body",
        text: proposal.slides[2]!.body,
        frame: imageSlot.body,
      }),
      { id: ids[2], type: "image", ...imageSlot.image },
    ]);
    expect(withImage.scene.readingOrder).toEqual(ids);
    expect(withImage.speakerNotes).toBe(proposal.slides[2]!.speakerNotes);
    const previewIds = ids.values();
    expect(
      createSourcePresentationBriefSlideScene(
        proposal.slides[2]!,
        {
          index: 2,
          slideCount: 3,
          theme: "paper",
          language: brief.language,
          structureSlot,
          imageSlot,
        },
        () => previewIds.next().value!,
      ),
    ).toEqual({ scene: withImage.scene, layout: "text" });
  });

  it("applies reviewed placeholder text and images at separate original slide positions", () => {
    const second = contentSlide(30);
    const label = "Private reminder label";
    const frame = imageSlot.image.frame;
    const source = template(
      contentSlide(10),
      { ...contentSlide(20), hidden: true },
      withNodes(second, [
        ...second.scene!.nodes.filter((node) => node.type === "text"),
        { type: "text", id: id(34), role: "body", text: `{{${label}}}`, frame },
      ]),
      contentSlide(40),
    );
    const structure = privatePresentationTemplateStructure(source);
    const images = privatePresentationTemplateImages(source);
    expect(structure).toEqual({
      slots: [
        null,
        { title: imageSlot.title, body: imageSlot.body, placeholder: { label, frame } },
        null,
      ],
    });
    expect(images).toEqual({ slots: [imageSlot, null, imageSlot] });

    const review = CreateSourcePresentationBriefDraftSchema.parse({
      jobId: id(93),
      proposalRevision: "b".repeat(64),
      creationContext: { actorId: id(94), workspaceId: id(95) },
      creationRequestId: id(96),
      reviewed: true,
      slideIndices: [2, 1],
      templateStructure: ref,
      templateFills: [{ slideIndex: 1, text: "  Bring the blue watering can.  " }],
      templateImages: { ...ref, slideIndices: [2] },
    });
    let nextId = 100;
    const saved = createSourcePresentationBriefDraft(
      brief,
      proposal,
      review.slideIndices,
      () => id(nextId++),
      undefined,
      undefined,
      undefined,
      structure ?? undefined,
      undefined,
      undefined,
      images?.slots.map((slot, index) =>
        review.templateImages?.slideIndices.includes(index) ? slot : null,
      ),
      review.templateFills,
    );
    expect(saved.blocks).toMatchObject([
      {
        kind: "content",
        scene: {
          nodes: [
            { type: "text", role: "title", text: "Tools" },
            { type: "text", role: "body", text: proposal.slides[1]!.body },
            { type: "text", role: "body", text: "Bring the blue watering can.", frame, lang: "en" },
          ],
        },
      },
      {
        kind: "content",
        scene: {
          nodes: [
            { type: "text", role: "title", text: "Roster" },
            { type: "text", role: "body", text: proposal.slides[2]!.body },
            { type: "image", ...imageSlot.image },
          ],
        },
      },
    ]);
    const stored = JSON.stringify(saved);
    for (const text of [
      label,
      privateTitle,
      privateBody,
      second.speakerNotes,
      second.citations?.[0]?.excerpt,
    ])
      expect(stored).not.toContain(text);

    expect(
      CreateSourcePresentationBriefDraftSchema.safeParse({
        ...review,
        templateImages: { ...ref, slideIndices: [1] },
      }).success,
    ).toBe(false);
  });
});
