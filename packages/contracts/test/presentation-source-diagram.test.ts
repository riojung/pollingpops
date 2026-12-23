import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreateRoundBriefJobSchema,
  CreateSourcePresentationBriefDraftSchema,
  InsertSourcePresentationBriefSlidesSchema,
  PresentationContentSchema,
  RoundBriefGenerationRequestSchema,
  SourcePresentationBriefChartModelOutputSchema,
  SourcePresentationBriefModelOutputSchema,
  SourcePresentationBriefProposalSchema,
  createSourcePresentationBriefDraft,
  createSourcePresentationBriefSlideScene,
  parseSourcePresentationDiagram,
  preparePresentationPublication,
  presentationBriefProposalRevision,
  privatePresentationTemplateStructure,
  roundBriefGenerationMatchesInput,
  sourcePresentationBriefExcerptsDigest,
  type PrivatePresentationTemplateStructureSlot,
  type RoundBrief,
} from "../src/index.js";

const brief: RoundBrief = {
  title: "Garden induction",
  audience: "Volunteers",
  durationMinutes: 10,
  language: "en-CA",
  style: "Briefing",
  objective: "Explain the signup procedure.",
  assumptions: ["Allow time for questions."],
};
const labels = ["Collect a watering can", "Check the rota", "Water the south bed", "Log the visit"];
const excerpt = {
  id: "procedure",
  locator: "Work day instructions, page 2",
  text: labels.map((label, index) => `${index + 1}. ${label}`).join("\n"),
};
const diagram = { sourceId: excerpt.id, locator: excerpt.locator, quote: excerpt.text };
const input = {
  prompt: brief.objective,
  language: brief.language,
  excerpts: [excerpt],
  presentationBrief: brief,
  presentationDiagramSourceIds: [excerpt.id],
};
const slide = {
  title: "Watering shift",
  body: "Follow the shift instructions.",
  speakerNotes: "Ask if anyone needs equipment.",
  citations: [{ ...diagram, quote: labels[0]! }],
};
const proposal = {
  slides: [{ ...slide, diagram }, slide],
  sourceDigest: sourcePresentationBriefExcerptsDigest(input.excerpts),
  model: "qwen3:8b",
  provider: "ollama",
};
const generation = { brief, summary: [], presentationProposal: proposal };

describe("source-backed Presentation sequence diagram", () => {
  it("extracts exact labels from a complete short numbered sequence", () => {
    expect(parseSourcePresentationDiagram(excerpt.text)).toEqual(labels);
    expect(parseSourcePresentationDiagram("1. 資料を準備\r\n2. Réviser le plan")).toEqual([
      "資料を準備",
      "Réviser le plan",
    ]);
    for (const text of [
      "1. Préparer",
      "1. Préparer\n3. Réviser",
      "2. Préparer\n3. Réviser",
      "1. Préparer\n2. Réviser\n4. Envoyer",
      "1. Préparer\n2. Réviser\n3. Relire\n4. Corriger\n5. Envoyer",
      "Instructions\n1. Préparer\n2. Réviser",
      "1. Préparer\n2. Réviser\nSource note",
      "1. Préparer\n\n2. Réviser",
      "1. Préparer\n 2. Réviser",
      "1. Préparer \n2. Réviser",
      "1.  Préparer\n2. Réviser",
      "1. Préparer\n2. Réviser\n",
      "1. Préparer\n2. Ré\tviser",
      "1. Préparer\n2. Ré\u202eviser",
      "1. Préparer\n2. Ré\u0000viser",
      "1. Préparer\n2. \u200b",
      `1. ${"A".repeat(41)}\n2. Réviser`,
    ]) {
      expect(parseSourcePresentationDiagram(text), JSON.stringify(text)).toBeNull();
    }
  });

  it("accepts only explicitly selected diagram excerpts on a sourced Presentation turn", () => {
    expect(RoundBriefGenerationRequestSchema.safeParse(input).success).toBe(true);
    expect(CreateRoundBriefJobSchema.safeParse({ ...input, requestId: randomUUID() }).success).toBe(
      true,
    );
    for (const invalid of [
      { ...input, presentationBrief: undefined },
      { ...input, presentationBrief: undefined, questionBrief: brief },
      { ...input, presentationBrief: undefined, surveyBrief: brief },
      { ...input, presentationBrief: undefined, boardBrief: brief },
      { ...input, excerpts: [], briefOnly: true },
      { ...input, presentationDiagramSourceIds: [] },
      { ...input, presentationDiagramSourceIds: [excerpt.id, excerpt.id] },
      { ...input, presentationDiagramSourceIds: ["unselected"] },
      { ...input, presentationDiagramSourceIds: ["catalog:starter:duration"] },
      { ...input, excerpts: [{ ...excerpt, text: "Plain text" }] },
    ]) {
      expect(RoundBriefGenerationRequestSchema.safeParse(invalid).success).toBe(false);
      expect(
        CreateRoundBriefJobSchema.safeParse({ ...invalid, requestId: randomUUID() }).success,
      ).toBe(false);
    }
    const modelSlide = { ...slide, citations: [{ sourceId: excerpt.id, quote: labels[0] }] };
    expect(
      SourcePresentationBriefModelOutputSchema.safeParse({ slides: [modelSlide] }).success,
    ).toBe(true);
    expect(
      SourcePresentationBriefModelOutputSchema.safeParse({ slides: [{ ...modelSlide, diagram }] })
        .success,
    ).toBe(false);
    expect(
      SourcePresentationBriefChartModelOutputSchema.safeParse({
        slides: [{ ...modelSlide, chartSourceId: null, diagram }],
      }).success,
    ).toBe(false);
  });

  it("requires the exact opted-in excerpt and an ordinary citation on the diagram slide", () => {
    expect(SourcePresentationBriefProposalSchema.safeParse(proposal).success).toBe(true);
    expect(roundBriefGenerationMatchesInput(generation, input)).toBe(true);
    expect(
      roundBriefGenerationMatchesInput(generation, {
        ...input,
        presentationDiagramSourceIds: undefined,
      }),
    ).toBe(false);
    const omitted = { ...proposal, slides: [slide, slide] };
    expect(
      roundBriefGenerationMatchesInput({ ...generation, presentationProposal: omitted }, input),
    ).toBe(true);
    expect(presentationBriefProposalRevision(proposal)).not.toEqual(
      presentationBriefProposalRevision(omitted),
    );
    for (const change of [
      { sourceId: "unselected" },
      { locator: "Wrong page" },
      { quote: excerpt.text.replace("Log the visit", "Skip the log") },
      { quote: excerpt.text.split("\n").slice(0, 3).join("\n") },
    ]) {
      const tampered = { ...proposal, slides: [{ ...slide, diagram: { ...diagram, ...change } }] };
      expect(
        roundBriefGenerationMatchesInput({ ...generation, presentationProposal: tampered }, input),
      ).toBe(false);
    }
    for (const invalid of [
      {
        ...proposal,
        slides: [
          { ...slide, diagram, citations: [{ ...slide.citations[0]!, sourceId: "another" }] },
        ],
      },
      {
        ...proposal,
        slides: [
          { ...slide, diagram },
          { ...slide, diagram },
        ],
      },
      {
        ...proposal,
        basis: "reviewed-brief" as const,
        slides: [{ ...slide, diagram, citations: [] }],
      },
      {
        ...proposal,
        slides: [{ ...slide, diagram, chart: { ...diagram, quote: "Type | Count\nA | 1\nB | 2" } }],
      },
    ]) {
      expect(SourcePresentationBriefProposalSchema.safeParse(invalid).success).toBe(false);
      expect(
        roundBriefGenerationMatchesInput({ ...generation, presentationProposal: invalid }, input),
      ).toBe(false);
    }
  });

  it("publishes native editable shapes and connectors only after separate approval", () => {
    const review = {
      creationContext: { actorId: randomUUID(), workspaceId: randomUUID() },
      jobId: randomUUID(),
      proposalRevision: presentationBriefProposalRevision(proposal),
      reviewed: true,
      slideIndices: [0],
    };
    for (const diagramSlideIndex of [1, -1, 0.5, 0]) {
      const expected = diagramSlideIndex === 0;
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({
          ...review,
          diagramSlideIndex,
          creationRequestId: randomUUID(),
        }).success,
      ).toBe(expected);
      expect(
        InsertSourcePresentationBriefSlidesSchema.safeParse({
          ...review,
          diagramSlideIndex,
          mutationId: randomUUID(),
          afterBlockId: null,
          expectedRevision: 0,
        }).success,
      ).toBe(expected);
    }
    const omitted = createSourcePresentationBriefDraft(brief, proposal, [0], randomUUID);
    expect(omitted.blocks[0]).toMatchObject({
      scene: { nodes: [{ type: "text" }, { type: "text" }] },
    });
    expect(JSON.stringify(omitted)).not.toContain(JSON.stringify(diagram.quote));
    expect(() =>
      createSourcePresentationBriefDraft(brief, proposal, [1], randomUUID, [], undefined, 1),
    ).toThrow();
    expect(
      CreateSourcePresentationBriefDraftSchema.safeParse({
        ...review,
        chartSlideIndex: 0,
        diagramSlideIndex: 0,
        creationRequestId: randomUUID(),
      }).success,
    ).toBe(false);
    const structureSlot = {
      title: { x: 10, y: 10, width: 80, height: 30 },
      body: { x: 5, y: 50, width: 40, height: 40 },
      chart: { x: 50, y: 50, width: 45, height: 40 },
    };
    const approved = createSourcePresentationBriefDraft(
      brief,
      proposal,
      [0],
      randomUUID,
      [],
      undefined,
      0,
      { slots: [structureSlot] },
      { slots: [0] },
    );
    const [block] = approved.blocks;
    if (block?.kind !== "content" || !block.scene) throw new Error("Missing native content");
    const { nodes, readingOrder } = block.scene;
    expect(nodes[1]).toMatchObject({
      type: "text",
      role: "body",
      frame: { x: 7, y: 31, width: 37, height: 62 },
    });
    expect(block.citations).toEqual([
      { locator: excerpt.locator, excerpt: labels[0] },
      { locator: excerpt.locator, excerpt: excerpt.text },
    ]);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const ordered = readingOrder.map((id) => byId.get(id)!);
    expect(ordered.map(({ type }) => type)).toEqual([
      "text",
      "text",
      "shape",
      "connector",
      "shape",
      "connector",
      "shape",
      "connector",
      "shape",
    ]);
    const shapes = ordered.filter((node) => node.type === "shape");
    expect(shapes.map(({ label }) => label)).toEqual(labels);
    expect(ordered.filter((node) => node.type === "connector")).toMatchObject(
      shapes.slice(1).map((node, index) => ({
        from: { nodeId: shapes[index]!.id, anchor: "bottom" },
        to: { nodeId: node.id, anchor: "top" },
      })),
    );
    const ids = nodes.map(({ id }) => id).values();
    const preview = createSourcePresentationBriefSlideScene(
      slide,
      {
        index: 0,
        slideCount: proposal.slides.length,
        theme: "ocean",
        language: brief.language,
        visual: { diagram },
        structureSlot,
      },
      () => ids.next().value!,
    );
    expect(preview).toEqual({ scene: block.scene, layout: "diagram" });
    const published = PresentationContentSchema.parse(preparePresentationPublication(approved));
    expect(published.sections).toEqual([
      { id: expect.any(String), title: slide.title, blockIds: [block.id] },
    ]);
    const [publishedBlock] = published.blocks;
    if (publishedBlock?.kind !== "content") throw new Error("Missing native content");
    expect(publishedBlock.scene).toEqual(block.scene);
    expect(JSON.stringify(publishedBlock.scene)).not.toContain(excerpt.locator);
    expect(JSON.stringify(publishedBlock.scene)).not.toContain(JSON.stringify(excerpt.text));
  });

  it("reuses frames and anchors only for an approved diagram with the same step count", () => {
    const structureSlot = {
      title: { x: 10, y: 5, width: 80, height: 23 },
      body: { x: 6, y: 32, width: 88, height: 22 },
      diagram: {
        steps: [
          { x: 6, y: 60, width: 19, height: 21 },
          { x: 29, y: 64, width: 19, height: 21 },
          { x: 52, y: 68, width: 19, height: 21 },
          { x: 75, y: 72, width: 19, height: 21 },
        ],
        connectors: [
          { from: "right", to: "left" },
          { from: "top", to: "bottom" },
          { from: "left", to: "right" },
        ],
      },
    } satisfies PrivatePresentationTemplateStructureSlot;
    const { steps, connectors } = structureSlot.diagram;
    const original = structuredClone(structureSlot);
    const options = {
      index: 0,
      slideCount: proposal.slides.length,
      theme: "ocean",
      language: brief.language,
    } as const;
    const create = (
      visual?: { diagram: typeof diagram },
      slot?: PrivatePresentationTemplateStructureSlot,
    ) => {
      let index = 0;
      return createSourcePresentationBriefSlideScene(
        slide,
        { ...options, visual, structureSlot: slot },
        () => `00000000-0000-4000-8000-${String(++index).padStart(12, "0")}`,
      );
    };
    const visual = { diagram };
    const defaults = create(visual);
    const reused = create(visual, structureSlot);
    let stepIndex = 0;
    let connectorIndex = 0;
    expect(reused).toEqual({
      layout: "diagram",
      scene: {
        ...defaults.scene,
        nodes: defaults.scene.nodes.map((node) => {
          if (node.type === "text") return { ...node, frame: structureSlot[node.role] };
          if (node.type === "shape") return { ...node, frame: steps[stepIndex++] };
          if (node.type === "connector") {
            const anchors = connectors[connectorIndex++]!;
            return {
              ...node,
              from: { ...node.from, anchor: anchors.from },
              to: { ...node.to, anchor: anchors.to },
            };
          }
          return node;
        }),
      },
    });
    expect(structureSlot).toEqual(original);
    expect(create(undefined, structureSlot)).toEqual(create());
    const shorter = { diagram: { ...diagram, quote: "1. Collect a can\n2. Log the visit" } };
    expect(create(shorter, structureSlot)).toEqual(create(shorter));

    const draft = createSourcePresentationBriefDraft(
      brief,
      proposal,
      [0],
      randomUUID,
      [],
      undefined,
      0,
      { slots: [structureSlot] },
    );
    expect(draft.blocks[0]).toMatchObject({
      scene: {
        nodes: [
          { type: "text", role: "title", frame: structureSlot.title },
          { type: "text", role: "body", frame: structureSlot.body },
          { type: "shape", label: labels[0], frame: steps[0] },
          { type: "connector", from: { anchor: "right" }, to: { anchor: "left" } },
          { type: "shape", label: labels[1], frame: steps[1] },
          { type: "connector", from: { anchor: "top" }, to: { anchor: "bottom" } },
          { type: "shape", label: labels[2], frame: steps[2] },
          { type: "connector", from: { anchor: "left" }, to: { anchor: "right" } },
          { type: "shape", label: labels[3], frame: steps[3] },
        ],
      },
    });
    expect(privatePresentationTemplateStructure(draft, "diagram")).toEqual({
      slots: [structureSlot],
    });
  });
});
