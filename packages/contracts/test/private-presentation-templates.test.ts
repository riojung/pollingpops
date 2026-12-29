import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  applyPrivatePresentationTemplateStyle,
  CreateSourcePresentationBriefDraftSchema,
  createReviewedBriefPresentationScene,
  createSourcePresentationBriefSlideScene,
  InsertSourcePresentationBriefSlidesSchema,
  PresentationDraftSchema,
  PresentationSceneSchema,
  PresentationSectionSchema,
  PrivatePresentationTemplateFillTextSchema,
  PrivatePresentationTemplatePollsRefSchema,
  PrivatePresentationTemplateSaveSchema,
  PrivatePresentationTemplateSectionsSchema,
  PrivatePresentationTemplateStructureRefSchema,
  PrivatePresentationTemplateStructureSchema,
  PrivatePresentationTemplateStyleResponseSchema,
  PrivatePresentationTemplateUseSchema,
  QuestionDraftSchema,
  privatePresentationTemplateDraft,
  privatePresentationTemplatePollSlot,
  privatePresentationTemplatePolls,
  privatePresentationTemplateSections,
  privatePresentationTemplateStructure,
  privatePresentationTemplateStructureSlotMatches,
  privatePresentationTemplateStyle,
  reviewPrivatePresentationTemplateSections,
  type PresentationSceneDraft,
  type PrivatePresentationTemplateStructureSlot,
} from "../src/index.js";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const disclosure = {
  sourceName: "Private meeting notes",
  sourceDigest: "a".repeat(64),
  provider: "synthetic",
  model: "synthetic-baseline",
};
const citations = [{ locator: "Page 1", excerpt: "Only the source deck retains this excerpt." }];
const slide = {
  id: id(1),
  kind: "content" as const,
  layout: "title_body" as const,
  textElements: [],
  mediaId: null,
  mediaAlt: null,
  speakerNotes: "Private speaking notes",
  scene: createReviewedBriefPresentationScene(
    { title: "A workshop agenda", body: "Try the first exercise." },
    id(2),
    id(3),
    "en-CA",
  ),
  citations,
  sourceDisclosure: disclosure,
};
const interaction = {
  id: id(4),
  kind: "question" as const,
  question: {
    id: id(5),
    type: "poll" as const,
    purpose: "opinion" as const,
    basePoints: 0,
    prompt: "Which exercise should we try?",
    explanation: "",
    timeLimitSeconds: 30,
    mediaId: null,
    mediaAlt: null,
    choices: [
      { id: id(6), label: "Warm-up", isCorrect: false },
      { id: id(7), label: "Reflection", isCorrect: false },
    ],
    sourceCitations: [
      {
        sourceName: disclosure.sourceName,
        sourceDigest: disclosure.sourceDigest,
        ...citations[0]!,
      },
    ],
  },
  provenance: { sourceQuizVersionId: id(9), sourceQuestionId: id(10) },
  citations,
  sourceDisclosure: disclosure,
};
const draft = PresentationDraftSchema.parse({
  title: "Workshop agenda",
  description: "A repeatable workshop",
  schemaVersion: 16,
  experiencePreset: { id: "pops", version: 1 },
  slideTransitionEffect: "slide",
  blocks: [slide, interaction],
  sourceDisclosure: disclosure,
});
const templateFrames = {
  title: { x: 10, y: 5, width: 75, height: 25 },
  body: { x: 24, y: 30, width: 70, height: 60 },
};
const chartFrames = {
  title: templateFrames.title,
  body: { x: 7, y: 33, width: 32, height: 57 },
  chart: { x: 44, y: 36, width: 50, height: 59 },
};

const chartScene = createReviewedBriefPresentationScene(
  { title: "Synthetic comparison", body: "Review two categories." },
  id(101),
  id(102),
  "en-CA",
  {
    chart: {
      sourceId: "chart-source",
      locator: "Page 2",
      quote: "Item | Sample value\nFirst group | 42\nSecond group | 16",
    },
    chartId: id(103),
  },
);
const chartSlide = {
  ...slide,
  id: id(100),
  scene: {
    ...chartScene,
    schemaVersion: 9 as const,
    design: { theme: "midnight", font: "serif", spacing: "compact" } as const,
    nodes: chartScene.nodes
      .map((node) => {
        if (node.type === "chart") return { ...node, frame: chartFrames.chart, rotation: 0 };
        if (node.type === "text") return { ...node, frame: chartFrames[node.role], rotation: 0 };
        return node;
      })
      .reverse(),
  },
};

const diagramFrames = {
  title: templateFrames.title,
  body: { x: 7, y: 32, width: 86, height: 24 },
  diagram: {
    steps: [
      { x: 7, y: 63, width: 24, height: 20 },
      { x: 37, y: 65, width: 25, height: 24 },
      { x: 70, y: 72, width: 22, height: 20 },
    ],
    connectors: [
      { from: "right", to: "left" },
      { from: "top", to: "bottom" },
    ],
  },
} satisfies PrivatePresentationTemplateStructureSlot;
let diagramId = 121;
const diagramScene = createReviewedBriefPresentationScene(
  { title: "Private diagram title", body: "Private diagram body" },
  id(119),
  id(120),
  "en-CA",
  {
    diagram: {
      sourceId: "private-source",
      locator: "Private locator",
      quote: "1. Private start\n2. Private middle\n3. Private end",
    },
    diagramId: () => id(diagramId++),
  },
);
let diagramStep = 0;
let diagramConnector = 0;
const diagramSlide = {
  ...slide,
  id: id(118),
  scene: {
    ...diagramScene,
    schemaVersion: 9 as const,
    nodes: diagramScene.nodes
      .map((node) => {
        if (node.type === "text") return { ...node, frame: diagramFrames[node.role], rotation: 0 };
        if (node.type === "shape")
          return {
            ...node,
            shape: diagramStep === 0 ? ("rectangle" as const) : node.shape,
            frame: diagramFrames.diagram.steps[diagramStep++]!,
            rotation: 0,
            appearance: { fill: "muted" as const },
          };
        if (node.type === "connector") {
          const anchors = diagramFrames.diagram.connectors[diagramConnector++]!;
          return {
            ...node,
            label: "Private edge label",
            from: { ...node.from, anchor: anchors.from },
            to: { ...node.to, anchor: anchors.to },
          };
        }
        return node;
      })
      .reverse(),
  },
};

describe("extended private Presentation template slots", () => {
  it("keeps sparse positions through slot six and preserves the default projections", () => {
    const defaultFrames = {
      title: { x: 7, y: 7, width: 86, height: 20 },
      body: { x: 7, y: 33, width: 86, height: 59 },
    };
    const placeholder = {
      label: "Facilitator reminder",
      frame: { x: 10, y: 77, width: 80, height: 14 },
    };
    const placeholderFrames = {
      title: templateFrames.title,
      body: { x: 10, y: 35, width: 80, height: 35 },
      placeholder,
    };
    const marker = {
      id: id(203),
      type: "text",
      role: "body",
      text: "{{Facilitator reminder}}",
      frame: placeholder.frame,
    };
    const source = PresentationDraftSchema.parse({
      ...draft,
      schemaVersion: 18,
      blocks: [
        slide,
        { ...slide, id: id(200), hidden: true },
        {
          ...slide,
          id: id(201),
          scene: undefined,
          textElements: [
            { id: id(210), text: "Legacy copy", role: "title", region: "top_left", order: 0 },
          ],
        },
        { ...slide, id: id(202) },
        chartSlide,
        diagramSlide,
        {
          ...slide,
          id: id(204),
          scene: {
            ...slide.scene,
            nodes: [
              ...slide.scene.nodes.map((node) =>
                node.type === "text" ? { ...node, frame: placeholderFrames[node.role] } : node,
              ),
              marker,
            ],
            readingOrder: [...slide.scene.readingOrder, marker.id],
          },
        },
        interaction,
        { ...slide, id: id(205) },
        {
          ...interaction,
          id: id(206),
          question: {
            ...interaction.question,
            id: id(207),
            choices: interaction.question.choices.map((choice, index) => ({
              ...choice,
              id: id(208 + index),
            })),
          },
        },
      ],
      sections: [
        { id: id(211), title: "Seventh only", blockIds: [id(205)] },
        { id: id(212), title: "Sixth and poll", blockIds: [id(204), interaction.id] },
        { id: id(213), title: "Visible sequence", blockIds: [slide.id, chartSlide.id] },
        { id: id(214), title: "Hidden only", blockIds: [id(200)] },
        { id: id(215), title: "Third", blockIds: [id(202)] },
      ],
    });
    const standardFrames = [defaultFrames, null, defaultFrames];
    const structure = { slots: [...standardFrames, null, null, placeholderFrames] };
    const chartStructure = { slots: [...standardFrames, chartFrames, null, placeholderFrames] };
    const diagramStructure = {
      slots: [...standardFrames, chartFrames, diagramFrames, placeholderFrames],
    };
    const sections = { slots: [0, null, 1, 0, null, 2] };
    const polls = {
      slots: [null, null, null, null, null, { choiceCount: 2, timeLimitSeconds: 30 }],
    };

    expect(privatePresentationTemplateStructure(source)).toEqual({ slots: standardFrames });
    expect(privatePresentationTemplateStructure(source, "chart")).toBeNull();
    expect(privatePresentationTemplateStructure(source, "diagram")).toBeNull();
    expect(privatePresentationTemplateSections(source)).toEqual({ slots: [0, null, 1] });
    expect(privatePresentationTemplatePolls(source)).toBeNull();

    expect(privatePresentationTemplateStructure(source, undefined, "extended")).toEqual(structure);
    expect(privatePresentationTemplateStructure(source, "chart", "extended")).toEqual(
      chartStructure,
    );
    expect(privatePresentationTemplateStructure(source, "diagram", "extended")).toEqual(
      diagramStructure,
    );
    expect(privatePresentationTemplateSections(source, "extended")).toEqual(sections);
    expect(privatePresentationTemplatePolls(source, "extended")).toEqual(polls);

    const ref = { id: id(216), digest: "a".repeat(64) };
    const response = {
      style: { ...privatePresentationTemplateStyle(source), ref },
      structure: { ...structure, ref },
      chartStructure: { ...chartStructure, ref: { ...ref, format: "chart" } },
      diagramStructure: { ...diagramStructure, ref: { ...ref, format: "diagram" } },
      sections: { ...sections, ref },
      polls: { ...polls, ref },
    };
    expect(PrivatePresentationTemplateStyleResponseSchema.parse(response)).toEqual(response);
  });
});

describe("private Presentation template polls", () => {
  it("keeps the first three visible positions and copies only the shape of adjacent polls", () => {
    const followingPoll = {
      ...interaction,
      id: id(80),
      question: {
        ...interaction.question,
        id: id(81),
        purpose: undefined,
        maxSelections: 1,
        timeLimitSeconds: 300,
        choices: [82, 83, 84, 85].map((number) => ({
          id: id(number),
          label: `Private choice ${number}`,
          isCorrect: false,
        })),
      },
    };
    const saved = PresentationDraftSchema.parse({
      ...draft,
      blocks: [
        { ...slide, id: id(86), hidden: true },
        slide,
        interaction,
        { ...slide, id: id(87) },
        { ...slide, id: id(88), hidden: true },
        followingPoll,
        { ...slide, id: id(89) },
        { ...slide, id: id(90) },
      ],
    });
    expect(privatePresentationTemplatePolls(saved)).toEqual({
      slots: [{ choiceCount: 2, timeLimitSeconds: 30 }, null, null],
    });
    expect(privatePresentationTemplatePolls({ ...saved, blocks: [slide, followingPoll] })).toEqual({
      slots: [{ choiceCount: 4, timeLimitSeconds: 300 }],
    });
    expect(
      privatePresentationTemplatePolls({ ...saved, blocks: [slide, interaction, followingPoll] }),
    ).toBeNull();
    expect(
      privatePresentationTemplatePolls({ ...saved, blocks: [followingPoll, slide] }),
    ).toBeNull();
    expect(
      privatePresentationTemplatePolls({
        ...saved,
        blocks: [...saved.blocks.filter(({ kind }) => kind === "content"), followingPoll],
      }),
    ).toBeNull();
  });

  it("skips unsupported poll behavior and branch targets", () => {
    const question = interaction.question;
    for (const update of [
      { maxSelections: 2 },
      { purpose: "diagnostic" },
      { delivery: "recheck" },
      { confidence: "optional" },
      { basePoints: 100 },
      { explanation: "A private explanation" },
      { conceptKeys: ["agenda"] },
      { mediaId: id(91) },
      { mediaAlt: "A private description" },
      { choices: [{ ...question.choices[0]!, isCorrect: true }, question.choices[1]] },
      { choices: [{ ...question.choices[0]!, feedback: "Why" }, question.choices[1]] },
      { choices: [{ ...question.choices[0]!, misconceptionKey: "agenda" }, question.choices[1]] },
      {
        choices: [91, 92, 93, 94, 95].map((number) => ({
          id: id(number),
          label: `Option ${number}`,
          isCorrect: false,
        })),
      },
      { type: "single_select" },
    ] as const) {
      expect(
        privatePresentationTemplatePolls({
          ...draft,
          blocks: [
            slide,
            { ...interaction, question: QuestionDraftSchema.parse({ ...question, ...update }) },
          ],
        }),
      ).toBeNull();
    }
    const branch = {
      id: id(91),
      label: "Alternate path",
      targetBlockId: interaction.id,
      condition: { kind: "choice_share", choiceId: id(93), minPercent: 50, minResponses: 1 },
    };
    const branched = {
      ...interaction,
      id: id(92),
      branches: [branch],
      question: {
        ...question,
        id: id(95),
        choices: question.choices.map((choice, index) => ({ ...choice, id: id(93 + index) })),
      },
    };
    const saved = PresentationDraftSchema.parse({
      ...draft,
      blocks: [slide, branched, { ...slide, id: id(96) }, interaction],
    });
    expect(privatePresentationTemplatePolls(saved)).toBeNull();
  });

  it("validates compact preview and creation references and matches by choice count", () => {
    const style = {
      ...privatePresentationTemplateStyle(draft),
      ref: { id: id(97), digest: "a".repeat(64) },
    };
    const pollSlot = { choiceCount: 3, timeLimitSeconds: 5 };
    const polls = { slots: [null, pollSlot], ref: { id: style.ref.id, digest: "b".repeat(64) } };
    expect(PrivatePresentationTemplateStyleResponseSchema.parse({ style, polls })).toEqual({
      style,
      polls,
    });
    expect(privatePresentationTemplatePollSlot(polls, 1, 3)).toEqual(pollSlot);
    expect(privatePresentationTemplatePollSlot(polls, 1, 2)).toBeNull();
    expect(privatePresentationTemplatePollSlot(polls, 0, 3)).toBeNull();
    expect(privatePresentationTemplatePollSlot(polls, 2, 3)).toBeNull();
    expect(privatePresentationTemplatePollSlot(undefined, 1, 3)).toBeNull();
    for (const slots of [
      [],
      [null],
      [pollSlot, null, null, null, null, null, null],
      [{ ...pollSlot, choiceCount: 1 }],
      [{ ...pollSlot, choiceCount: 5 }],
      [{ ...pollSlot, timeLimitSeconds: 4 }],
      [{ ...pollSlot, timeLimitSeconds: 301 }],
      [{ ...pollSlot, timeLimitSeconds: 7.5 }],
      [{ ...pollSlot, prompt: "Private poll wording" }],
    ]) {
      expect(
        PrivatePresentationTemplateStyleResponseSchema.safeParse({
          style,
          polls: { ...polls, slots },
        }).success,
      ).toBe(false);
    }
    expect(PrivatePresentationTemplatePollsRefSchema.safeParse(polls).success).toBe(false);

    const review = {
      jobId: id(98),
      creationContext: { actorId: id(99), workspaceId: id(100) },
      proposalRevision: "c".repeat(64),
      slideIndices: [1],
      reviewed: true,
    };
    const creation = { ...review, creationRequestId: id(101), templatePolls: polls.ref };
    expect(CreateSourcePresentationBriefDraftSchema.parse(creation).templatePolls).toEqual(
      polls.ref,
    );
    for (const field of ["templateStyle", "templateStructure", "templateSections"]) {
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({
          ...creation,
          [field]: { ...style.ref, id: id(102) },
        }).success,
      ).toBe(false);
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({ ...creation, [field]: style.ref })
          .success,
      ).toBe(true);
    }
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: id(101),
        expectedRevision: 1,
        afterBlockId: null,
        templatePolls: polls.ref,
      }).success,
    ).toBe(false);
  });
});

describe("private Presentation template sections", () => {
  it("projects sparse canonical membership for the first three visible content slides", () => {
    const opening = {
      ...slide,
      id: id(60),
      scene: undefined,
      textElements: [
        { id: id(61), text: "Legacy copy", role: "title", region: "top_left", order: 0 },
      ],
    };
    const later = "abcdef00-0000-4000-8000-000000000062";
    const sectionMembers = [opening.id, later];
    const saved = PresentationDraftSchema.parse({
      ...draft,
      blocks: [
        { ...slide, id: id(63), hidden: true },
        opening,
        interaction,
        { ...slide, id: id(64) },
        { ...slide, id: later },
        { ...slide, id: id(65) },
      ],
      sections: [
        { id: id(66), title: "Later content only", blockIds: [id(65)] },
        { id: id(67), title: "Hidden and poll only", blockIds: [id(63), interaction.id] },
        { id: id(68), title: "", blockIds: sectionMembers.toReversed() },
        { id: id(69), title: "Empty section", blockIds: [] },
      ],
    });

    expect(privatePresentationTemplateSections(saved)).toEqual({ slots: [0, null, 0] });
    expect(
      privatePresentationTemplateSections({
        ...saved,
        sections: [
          { id: id(70), title: "Second in slide order", blockIds: [later.toUpperCase()] },
          { id: id(71), title: "First in slide order", blockIds: [opening.id] },
        ],
      }),
    ).toEqual({ slots: [0, null, 1] });
    expect(
      privatePresentationTemplateSections({ ...saved, sections: saved.sections?.slice(0, 2) }),
    ).toBeNull();
    expect(privatePresentationTemplateSections(draft)).toBeNull();
  });

  it("validates compact numeric membership and keeps previous preview responses readable", () => {
    const style = {
      ...privatePresentationTemplateStyle(draft),
      ref: { id: id(72), digest: "a".repeat(64) },
    };
    const sections = { slots: [null, 0, 0], ref: { id: style.ref.id, digest: "b".repeat(64) } };
    expect(PrivatePresentationTemplateStyleResponseSchema.parse({ style })).toEqual({ style });
    expect(PrivatePresentationTemplateStyleResponseSchema.parse({ style, sections })).toEqual({
      style,
      sections,
    });
    expect(PrivatePresentationTemplateSectionsSchema.parse({ slots: [0, 1, 2, 3, 4, 5] })).toEqual({
      slots: [0, 1, 2, 3, 4, 5],
    });
    for (const slots of [
      [],
      [null],
      [2],
      [0, 2],
      [1, 0],
      [0, 0.5],
      [0, 1, 2, 3, 4, 6],
      [0, 1, 2, 3, 4, 5, 5],
      [id(72)],
    ]) {
      expect(PrivatePresentationTemplateSectionsSchema.safeParse({ slots }).success).toBe(false);
    }
    expect(
      PrivatePresentationTemplateStyleResponseSchema.safeParse({
        style,
        sections: { ...sections, title: "Private template title" },
      }).success,
    ).toBe(false);
  });

  it("keeps the approved slide order and uses publishable titles derived from reviewed copy", () => {
    const grouping = { slots: [0, 1, 0] };
    const slides = [
      { title: "Unselected title" },
      { title: "Plan\n\tfor the workshop" },
      { title: `${"a".repeat(119)}🪴 later` },
    ];
    const sections = reviewPrivatePresentationTemplateSections(grouping, slides, [2, 1]);
    expect(sections).toEqual([
      { title: "Plan for the workshop", slideIndices: [1] },
      { title: "a".repeat(119), slideIndices: [2] },
    ]);
    for (const { title } of sections)
      expect(PresentationSectionSchema.shape.title.safeParse(title).success).toBe(true);
    expect(reviewPrivatePresentationTemplateSections(grouping, slides, [2, 0])).toEqual([
      { title: "Unselected title", slideIndices: [0, 2] },
    ]);
    expect(reviewPrivatePresentationTemplateSections(grouping, slides, [])).toEqual([]);
    expect(reviewPrivatePresentationTemplateSections({ slots: [0, null, 0] }, slides, [1])).toEqual(
      [],
    );
  });
});

describe("private Presentation template text placeholders", () => {
  const frame = { x: 10, y: 77, width: 80, height: 14 };
  const structure = {
    title: templateFrames.title,
    body: { x: 10, y: 35, width: 80, height: 35 },
    placeholder: { label: "Facilitator reminder", frame },
  };

  it("initializes when the private template module is imported first", () => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        'await import("./src/private-presentation-templates.ts")',
      ],
      { cwd: new URL("..", import.meta.url), encoding: "utf8", timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  }, 15_000);

  it("rejects embedded controls in fill text while retaining ordinary Unicode", () => {
    for (const control of [
      "\f",
      "\v",
      "\u0007",
      "\u007f",
      "\r",
      "\n",
      "\t",
      "\u0085",
      "\u2028",
      "\u2029",
    ]) {
      const text = `Before${control}after`;
      expect(
        PrivatePresentationTemplateFillTextSchema.safeParse(text).success,
        JSON.stringify(text),
      ).toBe(false);
    }
    expect(PrivatePresentationTemplateFillTextSchema.parse("  À bientôt 👋🏽  ")).toBe(
      "À bientôt 👋🏽",
    );
  });

  it("projects one explicitly marked body frame without copying the template content", () => {
    const nodes = slide.scene.nodes.map((node) =>
      node.type === "text" ? { ...node, frame: structure[node.role] } : node,
    );
    const marker = {
      id: id(175),
      type: "text",
      role: "body",
      text: "{{Facilitator reminder}}",
      frame,
    };
    const withMarker = (text: string, placement = frame) =>
      PresentationDraftSchema.parse({
        ...draft,
        blocks: [
          {
            ...slide,
            scene: {
              ...slide.scene,
              nodes: [...nodes, { ...marker, text, frame: placement }],
              readingOrder: [...slide.scene.readingOrder, marker.id],
            },
          },
        ],
      });

    expect(privatePresentationTemplateStructure(withMarker(marker.text))).toEqual({
      slots: [structure],
    });
    expect(privatePresentationTemplateStructure(withMarker("Private old content"))).toBeNull();
    expect(
      privatePresentationTemplateStructure(withMarker(marker.text, structure.body)),
    ).toBeNull();
  });

  it("places only the author’s text in the native preview and leaves generated text intact", () => {
    const reviewed = { title: "Current slide", body: "Current cited body", speakerNotes: "" };
    const options = {
      index: 0,
      slideCount: 1,
      theme: "paper",
      language: "fr-FR",
      structureSlot: structure,
    } as const;
    let sequence = 170;
    const nextId = () => id(sequence++);
    const { scene } = createSourcePresentationBriefSlideScene(
      reviewed,
      { ...options, placeholderText: "Ramassez les cartes." },
      nextId,
    );
    expect(scene.nodes.filter((node) => node.type === "text").map(({ text }) => text)).toEqual([
      reviewed.title,
      reviewed.body,
      "Ramassez les cartes.",
    ]);
    expect(PresentationSceneSchema.parse(scene).nodes[2]).toMatchObject({
      frame,
      role: "body",
      lang: "fr",
    });
    expect(scene.readingOrder[2]).toBe(scene.nodes[2]?.id);
    expect(
      createSourcePresentationBriefSlideScene(reviewed, options, nextId).scene.nodes,
    ).toHaveLength(2);
  });

  it("accepts only one non-blank fill per selected text slide using a pinned template layout", () => {
    const request = {
      jobId: id(171),
      creationContext: { actorId: id(172), workspaceId: id(173) },
      creationRequestId: id(174),
      proposalRevision: "c".repeat(64),
      slideIndices: [0, 1],
      reviewed: true,
      templateStructure: { id: id(175), digest: "d".repeat(64) },
      templateFills: [{ slideIndex: 0, text: "  Use the blue cards.  " }],
    };
    expect(CreateSourcePresentationBriefDraftSchema.parse(request).templateFills).toEqual([
      { slideIndex: 0, text: "Use the blue cards." },
    ]);
    const slideIndices = [0, 1, 2, 3, 4, 5];
    const templateFills = slideIndices.map((slideIndex) => ({
      slideIndex,
      text: "Use blue cards.",
    }));
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({ ...request, slideIndices, templateFills })
        .templateFills,
    ).toEqual(templateFills);
    for (const overrides of [
      { templateStructure: undefined },
      { templateFills: [{ slideIndex: 2, text: "Not selected" }] },
      { templateFills: [{ slideIndex: 6, text: "Outside the extended range" }] },
      { templateFills: [{ slideIndex: 0, text: " " }] },
      { templateFills: [{ slideIndex: 0, text: "Before\fafter" }] },
      { templateFills: [{ slideIndex: 0, text: "x".repeat(161) }] },
      { templateFills: [...request.templateFills, ...request.templateFills] },
      { chartSlideIndex: 0 },
      { diagramSlideIndex: 0 },
    ]) {
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({ ...request, ...overrides }).success,
      ).toBe(false);
    }
  });
});

describe("private Presentation template structure", () => {
  it("projects only title and body geometry in the first three visible content positions", () => {
    const authored = {
      ...slide,
      id: id(30),
      scene: {
        ...slide.scene,
        schemaVersion: 9 as const,
        design: { theme: "midnight", font: "serif", spacing: "compact" },
        nodes: slide.scene.nodes
          .map((node) =>
            node.type === "text" ? { ...node, frame: templateFrames[node.role] } : node,
          )
          .reverse(),
      },
    };
    const legacy = {
      ...slide,
      id: id(31),
      scene: undefined,
      textElements: [
        { id: id(32), text: "Legacy title", role: "title", region: "top_left", order: 0 },
      ],
    };
    const saved = PresentationDraftSchema.parse({
      ...draft,
      schemaVersion: 18,
      blocks: [
        { ...slide, id: id(33), hidden: true },
        interaction,
        legacy,
        authored,
        { ...slide, id: id(34) },
        { ...authored, id: id(35) },
      ],
    });
    const original = structuredClone(saved);

    const structure = privatePresentationTemplateStructure(saved);
    expect(structure).toEqual({
      slots: [
        null,
        templateFrames,
        {
          title: { x: 7, y: 7, width: 86, height: 20 },
          body: { x: 7, y: 33, width: 86, height: 59 },
        },
      ],
    });
    expect(structure?.slots[1]?.title).not.toBe(templateFrames.title);
    expect(saved).toEqual(original);
  });

  it("leaves positional gaps for decorated, grouped, rotated, or overlapping slides", () => {
    const [title, body] = slide.scene.nodes;
    const decoration = {
      id: id(40),
      type: "shape",
      shape: "rectangle",
      color: "blue",
      label: "",
      decorative: true,
      frame: { x: 0, y: 0, width: 5, height: 10 },
    };
    for (const incompatibleScene of [
      {
        nodes: [title, body, decoration],
        readingOrder: [...slide.scene.readingOrder, decoration.id],
      },
      { groups: [{ id: id(41), nodeIds: slide.scene.readingOrder }] },
      { nodes: [{ ...title, rotation: 1 }, body] },
      { nodes: [title, { ...body, frame: templateFrames.title }] },
      { nodes: [title], readingOrder: [title!.id] },
    ]) {
      const unsupported = {
        ...slide,
        scene: { ...slide.scene, schemaVersion: 9, ...incompatibleScene },
      };
      const saved = PresentationDraftSchema.parse({
        ...draft,
        schemaVersion: 18,
        blocks: [unsupported, { ...slide, id: id(42) }],
      });
      expect(privatePresentationTemplateStructure(saved)?.slots[0]).toBeNull();
      expect(
        privatePresentationTemplateStructure({ ...saved, blocks: [saved.blocks[0]!] }),
      ).toBeNull();
    }
  });

  it("rejects malformed geometry and private metadata at the projection boundary", () => {
    for (const slots of [
      [],
      [null, null],
      [templateFrames, null, null, null, null, null, null],
      [{ ...templateFrames, id: id(50) }],
      [{ ...templateFrames, title: { ...templateFrames.title, width: 0 } }],
      [{ ...templateFrames, title: { ...templateFrames.title, x: Number.NaN } }],
      [{ ...templateFrames, title: { ...templateFrames.title, x: 40 } }],
      [{ ...templateFrames, title: { ...templateFrames.title, text: slide.speakerNotes } }],
      [{ ...templateFrames, title: { ...templateFrames.title, y: 7 } }],
    ]) {
      expect(PrivatePresentationTemplateStructureSchema.safeParse({ slots }).success).toBe(false);
    }
    expect(
      PrivatePresentationTemplateStructureSchema.safeParse({
        slots: [templateFrames],
        scene: slide.scene,
      }).success,
    ).toBe(false);

    const malformed = structuredClone(draft);
    const block = malformed.blocks[0]!;
    if (block.kind !== "content") throw new Error("Expected content");
    const title = block.scene?.nodes[0];
    if (title?.type !== "text") throw new Error("Expected text");
    title.frame.x = 100;
    expect(privatePresentationTemplateStructure(malformed)).toBeNull();
    block.mediaId = id(50);
    title.frame.x = 7;
    expect(privatePresentationTemplateStructure(malformed)).toBeNull();
  });

  it("accepts a sibling structure preview and keeps style-only responses readable", () => {
    const style = {
      ...privatePresentationTemplateStyle(draft),
      ref: { id: id(51), digest: "a".repeat(64) },
    };
    const structure = {
      slots: [null, templateFrames],
      ref: { id: id(51), digest: "b".repeat(64) },
    };
    expect(PrivatePresentationTemplateStyleResponseSchema.parse({ style })).toEqual({ style });
    expect(PrivatePresentationTemplateStyleResponseSchema.parse({ style, structure })).toEqual({
      style,
      structure,
    });
    expect(
      PrivatePresentationTemplateStyleResponseSchema.safeParse({
        style,
        structure: { ...structure, title: "Private" },
      }).success,
    ).toBe(false);
  });

  it("projects only the geometry of native bar charts and keeps visible text positions", () => {
    const saved = PresentationDraftSchema.parse({
      ...draft,
      schemaVersion: 18,
      blocks: [
        { ...chartSlide, id: id(104), hidden: true },
        chartSlide,
        interaction,
        slide,
        {
          ...slide,
          id: id(105),
          scene: undefined,
          textElements: [
            { id: id(111), text: "Legacy title", role: "title", region: "top_left", order: 0 },
          ],
        },
        { ...chartSlide, id: id(106) },
      ],
    });
    const original = structuredClone(saved);
    const legacyFrames = {
      title: { x: 7, y: 7, width: 86, height: 20 },
      body: { x: 7, y: 33, width: 86, height: 59 },
    };
    expect(privatePresentationTemplateStructure(saved)).toEqual({
      slots: [null, legacyFrames, null],
    });
    expect(privatePresentationTemplateStructure(saved, "chart")).toEqual({
      slots: [chartFrames, legacyFrames, null],
    });
    expect(saved).toEqual(original);
    expect(
      privatePresentationTemplateStructure({ ...saved, blocks: saved.blocks.slice(2) }, "chart"),
    ).toEqual({ slots: [legacyFrames, null, chartFrames] });
    expect(
      privatePresentationTemplateStructure(
        { ...saved, blocks: saved.blocks.slice(2, -1) },
        "chart",
      ),
    ).toBeNull();
  });

  it("leaves chart slots empty for unsupported scenes and overlapping or invalid frames", () => {
    const [chart, body, title] = chartSlide.scene.nodes;
    const decoration = {
      id: id(107),
      type: "shape",
      shape: "rectangle",
      color: "blue",
      label: "",
      decorative: true,
      frame: { x: 0, y: 0, width: 5, height: 10 },
    };
    for (const incompatibleScene of [
      { nodes: [{ ...chart, chartType: "line" }, body, title] },
      { nodes: [{ ...chart, rotation: 1 }, body, title] },
      { nodes: [chart, { ...body, rotation: 1 }, title] },
      { nodes: [chart, { ...body, frame: chartFrames.chart }, title] },
      { nodes: [{ ...chart, frame: chartFrames.title }, body, title] },
      { groups: [{ id: id(108), nodeIds: [chart!.id, body!.id] }] },
      {
        nodes: [chart, body, title, decoration],
        readingOrder: [...chartSlide.scene.readingOrder, decoration.id],
      },
    ]) {
      const saved = PresentationDraftSchema.parse({
        ...draft,
        schemaVersion: 18,
        blocks: [
          { ...chartSlide, id: id(109), scene: { ...chartSlide.scene, ...incompatibleScene } },
          chartSlide,
        ],
      });
      expect(privatePresentationTemplateStructure(saved, "chart")).toEqual({
        slots: [null, chartFrames],
      });
    }
    const malformed = structuredClone(chartSlide);
    const malformedChart = malformed.scene.nodes[0];
    if (malformedChart?.type !== "chart") throw new Error("Expected a native bar chart");
    malformedChart.frame.x = 100;
    expect(
      privatePresentationTemplateStructure({ ...draft, blocks: [malformed] }, "chart"),
    ).toBeNull();
    expect(
      privatePresentationTemplateStructure(
        { ...draft, blocks: [{ ...chartSlide, mediaId: id(112) }] },
        "chart",
      ),
    ).toBeNull();
  });

  it("requires a chart pin and at least one chart slot in the separate chart preview", () => {
    const ref = { id: id(110), digest: "c".repeat(64) };
    const style = { ...privatePresentationTemplateStyle(draft), ref };
    const structure = { slots: [templateFrames, null], ref };
    const chartStructure = { slots: [null, chartFrames], ref: { ...ref, format: "chart" } };
    expect(PrivatePresentationTemplateStructureRefSchema.parse(chartStructure.ref)).toEqual(
      chartStructure.ref,
    );
    expect(
      PrivatePresentationTemplateStyleResponseSchema.parse({ style, structure, chartStructure }),
    ).toEqual({ style, structure, chartStructure });
    for (const invalid of [
      { structure: { ...structure, ref: chartStructure.ref } },
      { structure: { ...structure, slots: [chartFrames] } },
      { chartStructure: structure },
      { chartStructure: { ...chartStructure, slots: [templateFrames, null] } },
      { chartStructure: { ...chartStructure, ref: { ...ref, format: "text" } } },
      { chartStructure: { ...chartStructure, slots: [{ ...chartFrames, series: [42] }] } },
      {
        chartStructure: {
          ...chartStructure,
          slots: [
            { ...chartFrames, chart: { ...chartFrames.chart, title: "Private chart title" } },
          ],
        },
      },
      {
        chartStructure: { ...chartStructure, slots: [{ ...chartFrames, chart: chartFrames.body }] },
      },
    ]) {
      expect(
        PrivatePresentationTemplateStyleResponseSchema.safeParse({ style, ...invalid }).success,
      ).toBe(false);
    }
  });

  it("matches text and chart slots only to slides with the corresponding approved visual", () => {
    expect(privatePresentationTemplateStructureSlotMatches(templateFrames)).toBe(true);
    expect(privatePresentationTemplateStructureSlotMatches(templateFrames, "chart")).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(chartFrames)).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(chartFrames, "chart")).toBe(true);
    expect(privatePresentationTemplateStructureSlotMatches(templateFrames, "diagram")).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(chartFrames, "diagram")).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(undefined)).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(null, "chart")).toBe(false);
  });
});

describe("private Presentation template sequence diagrams", () => {
  it("projects only ordered frames and anchors alongside eligible text and chart slots", () => {
    const saved = PresentationDraftSchema.parse({
      ...draft,
      schemaVersion: 18,
      blocks: [
        { ...diagramSlide, id: id(130), hidden: true },
        slide,
        interaction,
        diagramSlide,
        chartSlide,
        { ...diagramSlide, id: id(131) },
      ],
    });
    const original = structuredClone(saved);
    const legacy = {
      title: { x: 7, y: 7, width: 86, height: 20 },
      body: { x: 7, y: 33, width: 86, height: 59 },
    };
    expect(privatePresentationTemplateStructure(saved)).toEqual({ slots: [legacy, null, null] });
    expect(privatePresentationTemplateStructure(saved, "chart")).toEqual({
      slots: [legacy, null, chartFrames],
    });
    expect(privatePresentationTemplateStructure(saved, "diagram")).toEqual({
      slots: [legacy, diagramFrames, chartFrames],
    });
    expect(saved).toEqual(original);
    expect(
      privatePresentationTemplateStructure(
        { ...saved, blocks: [slide, chartSlide, { ...slide, id: id(132) }, diagramSlide] },
        "diagram",
      ),
    ).toBeNull();

    const readingOrder = diagramSlide.scene.readingOrder.slice(0, -2);
    const twoStepSlide = {
      ...diagramSlide,
      scene: {
        ...diagramSlide.scene,
        readingOrder,
        nodes: diagramSlide.scene.nodes.filter(({ id }) => readingOrder.includes(id)),
      },
    };
    expect(
      privatePresentationTemplateStructure({ ...saved, blocks: [twoStepSlide] }, "diagram"),
    ).toEqual({
      slots: [
        {
          ...diagramFrames,
          diagram: {
            steps: diagramFrames.diagram.steps.slice(0, 2),
            connectors: diagramFrames.diagram.connectors.slice(0, 1),
          },
        },
      ],
    });
  });

  it("skips diagrams with unsupported nodes, connections, or geometry", () => {
    const scene = diagramSlide.scene;
    const nodes = scene.nodes;
    const [firstStep, secondStep, thirdStep] = scene.readingOrder
      .map((nodeId) => nodes.find((node) => node.id === nodeId)!)
      .filter((node) => node.type === "shape");
    const [firstEdge, secondEdge] = nodes.filter((node) => node.type === "connector").reverse();
    if (!firstStep || !secondStep || !thirdStep || !firstEdge || !secondEdge)
      throw new Error("Expected a complete sequence");
    const withNode = (replacement: PresentationSceneDraft["nodes"][number]) => ({
      ...scene,
      nodes: nodes.map((node) => (node.id === replacement.id ? replacement : node)),
    });
    const extraShape = { ...firstStep, id: id(133), frame: { x: 94, y: 94, width: 4, height: 4 } };
    const extraEdge = { ...firstEdge, id: id(134) };
    const scenes: PresentationSceneDraft[] = [
      withNode({ ...firstStep, rotation: 1 }),
      withNode({ ...firstStep, shape: "ellipse" }),
      withNode({ ...secondStep, frame: firstStep.frame }),
      withNode({ ...firstStep, frame: diagramFrames.body }),
      withNode({ ...firstEdge, from: firstEdge.to, to: firstEdge.from }),
      withNode({ ...firstEdge, from: { ...firstEdge.from, anchor: "center" } }),
      withNode({ ...firstEdge, from: { ...firstEdge.from, nodeId: id(120) } }),
      withNode({ ...firstEdge, to: { ...firstEdge.to, nodeId: thirdStep.id } }),
      withNode({ ...secondEdge, from: firstEdge.from, to: firstEdge.to }),
      {
        ...scene,
        nodes: nodes.filter(({ id: nodeId }) => nodeId !== firstEdge.id),
        readingOrder: scene.readingOrder.filter((nodeId) => nodeId !== firstEdge.id),
      },
      {
        ...scene,
        nodes: [...nodes, extraShape],
        readingOrder: [...scene.readingOrder, extraShape.id],
      },
      {
        ...scene,
        nodes: [...nodes, extraEdge],
        readingOrder: [...scene.readingOrder, extraEdge.id],
      },
      {
        ...scene,
        readingOrder: scene.readingOrder.map((nodeId) =>
          nodeId === firstStep.id
            ? secondStep.id
            : nodeId === secondStep.id
              ? firstStep.id
              : nodeId,
        ),
      },
      { ...scene, groups: [{ id: id(135), nodeIds: [firstStep.id, thirdStep.id] }] },
    ];
    for (const invalid of scenes) {
      const saved = PresentationDraftSchema.parse({
        ...draft,
        schemaVersion: 18,
        blocks: [{ ...diagramSlide, scene: invalid, id: id(136) }, diagramSlide, slide],
      });
      expect(privatePresentationTemplateStructure(saved, "diagram")?.slots.slice(0, 2)).toEqual([
        null,
        diagramFrames,
      ]);
    }
    for (const invalid of [
      { ...diagramSlide, mediaId: id(137) },
      { ...diagramSlide, scene: withNode({ ...firstStep, frame: { ...firstStep.frame, x: 100 } }) },
    ]) {
      expect(privatePresentationTemplateStructure({ ...draft, blocks: [invalid] }, "diagram")).toBe(
        null,
      );
    }
  });

  it("requires a diagram pin and rejects private fields and invalid sequence frames", () => {
    const ref = { id: id(138), digest: "d".repeat(64) };
    const style = { ...privatePresentationTemplateStyle(draft), ref };
    const structure = { slots: [templateFrames], ref };
    const chartStructure = { slots: [chartFrames], ref: { ...ref, format: "chart" } };
    const diagramStructure = {
      slots: [templateFrames, chartFrames, diagramFrames],
      ref: { ...ref, format: "diagram" },
    };
    const response = { style, structure, chartStructure, diagramStructure };
    expect(PrivatePresentationTemplateStructureRefSchema.parse(diagramStructure.ref)).toEqual(
      diagramStructure.ref,
    );
    expect(PrivatePresentationTemplateStyleResponseSchema.parse(response)).toEqual(response);
    for (const invalid of [
      { structure: { ...structure, slots: [diagramFrames] } },
      { chartStructure: { ...chartStructure, slots: [chartFrames, diagramFrames] } },
      { diagramStructure: { ...diagramStructure, ref } },
      { diagramStructure: { ...diagramStructure, ref: chartStructure.ref } },
      { diagramStructure: { ...diagramStructure, slots: [templateFrames, chartFrames, null] } },
      {
        diagramStructure: {
          ...diagramStructure,
          slots: [{ ...diagramFrames, chart: chartFrames.chart }],
        },
      },
    ]) {
      expect(
        PrivatePresentationTemplateStyleResponseSchema.safeParse({ ...response, ...invalid })
          .success,
      ).toBe(false);
    }
    const { steps, connectors } = diagramFrames.diagram;
    for (const invalid of [
      { steps: [] },
      { steps: [steps[0]!] },
      { steps: [steps[0]!, ...steps] },
      { steps: [steps[0]!, { ...steps[1]!, x: 100 }, steps[2]!] },
      { steps: [steps[0]!, { ...steps[1]!, label: "Private label" }, steps[2]!] },
      { steps: [steps[0]!, diagramFrames.title, steps[2]!] },
      { steps: [...steps, steps[0]!, steps[1]!] },
      { connectors: [connectors[0]!] },
      { connectors: [connectors[0]!, { ...connectors[1]!, from: "center" }] },
      { connectors: [connectors[0]!, { ...connectors[1]!, nodeId: id(139) }] },
    ]) {
      const slot = { ...diagramFrames, diagram: { steps, connectors, ...invalid } };
      expect(PrivatePresentationTemplateStructureSchema.safeParse({ slots: [slot] }).success).toBe(
        false,
      );
    }
  });

  it("matches an approved diagram only when its step count matches the template", () => {
    expect(privatePresentationTemplateStructureSlotMatches(diagramFrames, "diagram", 3)).toBe(true);
    expect(privatePresentationTemplateStructureSlotMatches(diagramFrames, "diagram", 2)).toBe(
      false,
    );
    expect(privatePresentationTemplateStructureSlotMatches(diagramFrames, "diagram")).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(diagramFrames, "chart", 3)).toBe(false);
    expect(privatePresentationTemplateStructureSlotMatches(diagramFrames)).toBe(false);
  });
});

describe("private Presentation templates", () => {
  it("projects the first visible styled slide and omits private content and motion", () => {
    const styled = {
      ...slide,
      scene: {
        ...slide.scene,
        schemaVersion: 9 as const,
        design: {
          theme: "midnight" as const,
          palette: "ink" as const,
          font: "serif" as const,
          spacing: "compact" as const,
          motionBackground: "aurora" as const,
        },
      },
    };
    const saved = PresentationDraftSchema.parse({
      ...draft,
      schemaVersion: 18,
      blocks: [{ ...slide, hidden: true, id: id(20) }, styled, interaction],
      experiencePreset: { id: "studio", version: 1 },
    });
    expect(privatePresentationTemplateStyle(saved)).toEqual({
      experiencePreset: { id: "studio", version: 1 },
      slideTransition: "slide",
      sceneDesign: { theme: "midnight", palette: "ink", font: "serif", spacing: "compact" },
    });
  });

  it("applies reviewed style while preserving generated content and provenance", () => {
    const style = {
      experiencePreset: { id: "studio", version: 1 },
      slideTransition: "fade",
      sceneDesign: { theme: "midnight", palette: "ink", font: "serif", spacing: "compact" },
    } as const;
    const styled = applyPrivatePresentationTemplateStyle(draft, style);
    expect(styled).toMatchObject({
      schemaVersion: 18,
      sourceDisclosure: draft.sourceDisclosure,
      experiencePreset: style.experiencePreset,
      slideTransition: "fade",
      blocks: [
        {
          speakerNotes: slide.speakerNotes,
          citations,
          scene: { schemaVersion: 9, design: style.sceneDesign, nodes: slide.scene.nodes },
        },
        { id: interaction.id, question: { prompt: interaction.question.prompt } },
      ],
    });
    expect(styled.slideTransitionEffect).toBeUndefined();
    expect(draft.blocks[0]).toMatchObject({ scene: { schemaVersion: 7 } });
  });

  it("allows only pinned template reuse on approved new-draft creation", () => {
    const templateStyle = { id: id(21), digest: "f".repeat(64) };
    const templateStructure = { id: templateStyle.id, digest: "b".repeat(64) };
    const templateChartStructure = { ...templateStructure, format: "chart" };
    const templateDiagramStructure = { ...templateStructure, format: "diagram" };
    const templateSections = { id: templateStyle.id, digest: "c".repeat(64) };
    const review = {
      jobId: id(22),
      proposalRevision: "d".repeat(64),
      creationContext: { actorId: id(23), workspaceId: id(24) },
      reviewed: true,
      slideIndices: [0],
    };
    const create = { ...review, creationRequestId: id(25), templateStyle };
    expect(CreateSourcePresentationBriefDraftSchema.parse(create).templateStyle).toEqual(
      templateStyle,
    );
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({ ...create, templateStructure })
        .templateStructure,
    ).toEqual(templateStructure);
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...create,
        chartSlideIndex: 0,
        templateStructure: templateChartStructure,
      }).templateStructure,
    ).toEqual(templateChartStructure);
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...create,
        diagramSlideIndex: 0,
        templateStructure: templateDiagramStructure,
      }).templateStructure,
    ).toEqual(templateDiagramStructure);
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...create,
        templateStructure,
        templateSections,
      }).templateSections,
    ).toEqual(templateSections);
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...create,
        templateStyle: undefined,
        templateSections,
      }).templateSections,
    ).toEqual(templateSections);
    for (const input of [
      { ...create, templateSections: { ...templateSections, id: id(28) } },
      {
        ...create,
        templateStyle: undefined,
        templateStructure,
        templateSections: { ...templateSections, id: id(28) },
      },
      { ...create, templateSections: { ...templateSections, slots: [0] } },
      { ...create, templateSections: { ...templateSections, digest: "invalid" } },
    ]) {
      expect(CreateSourcePresentationBriefDraftSchema.safeParse(input).success).toBe(false);
    }
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: id(25),
        expectedRevision: 1,
        afterBlockId: id(26),
        templateSections,
      }).success,
    ).toBe(false);
    expect(
      CreateSourcePresentationBriefDraftSchema.parse({
        ...create,
        templateStyle: undefined,
        templateStructure,
      }).templateStructure,
    ).toEqual(templateStructure);
    expect(
      CreateSourcePresentationBriefDraftSchema.safeParse({
        ...create,
        templateStyle: { ...templateStyle, title: "Arbitrary client metadata" },
      }).success,
    ).toBe(false);
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: id(25),
        expectedRevision: 1,
        afterBlockId: id(26),
        templateStyle,
      }).success,
    ).toBe(false);
    for (const pin of [
      { ...templateStructure, slots: [templateFrames] },
      { ...templateChartStructure, slots: [chartFrames] },
      { ...templateDiagramStructure, slots: [diagramFrames] },
      { ...templateStructure, digest: "wrong" },
      { ...templateStructure, id: id(29) },
      { ...templateStructure, format: "text" },
    ]) {
      expect(
        CreateSourcePresentationBriefDraftSchema.safeParse({ ...create, templateStructure: pin })
          .success,
      ).toBe(false);
    }
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: id(25),
        expectedRevision: 1,
        afterBlockId: id(26),
        templateStructure: templateChartStructure,
      }).success,
    ).toBe(false);
    expect(
      InsertSourcePresentationBriefSlidesSchema.safeParse({
        ...review,
        mutationId: id(25),
        expectedRevision: 1,
        diagramSlideIndex: 0,
        afterBlockId: id(26),
        templateStructure: templateDiagramStructure,
      }).success,
    ).toBe(false);
  });

  it("keeps editable content and delivery design while removing private metadata", () => {
    const original = structuredClone(draft);
    const snapshot = privatePresentationTemplateDraft(draft);
    expect(snapshot).toMatchObject({
      title: draft.title,
      description: draft.description,
      experiencePreset: draft.experiencePreset,
      slideTransitionEffect: "slide",
      blocks: [
        { id: slide.id, scene: slide.scene, speakerNotes: "" },
        { id: interaction.id, question: { choices: interaction.question.choices } },
      ],
    });
    const serialized = JSON.stringify(snapshot);
    for (const excluded of [
      "Private speaking notes",
      "Private meeting notes",
      "Only the source deck retains this excerpt.",
      '"provenance"',
      '"sourceCitations"',
      '"sourceDisclosure"',
    ]) {
      expect(serialized).not.toContain(excluded);
    }
    expect(draft).toEqual(original);
  });

  it("declines incomplete decks", () => {
    expect(privatePresentationTemplateDraft({ ...draft, title: "" })).toBeNull();
    expect(privatePresentationTemplateDraft({ ...draft, blocks: [] })).toBeNull();
  });

  it("preserves editable legacy, native, and activity image placements", () => {
    const image = {
      id: id(8),
      type: "image" as const,
      mediaId: id(14),
      altText: "Workshop agenda diagram",
      frame: { x: 62, y: 52, width: 24, height: 25 },
      fit: "cover" as const,
      focalPoint: { x: 20, y: 40 },
    };
    const withMedia = PresentationDraftSchema.parse({
      ...draft,
      blocks: [
        {
          ...slide,
          id: id(15),
          scene: undefined,
          textElements: [
            { id: id(18), role: "title", text: "Workshop", region: "middle_center", order: 0 },
          ],
          mediaId: id(16),
          mediaAlt: "Whiteboard",
        },
        {
          ...slide,
          scene: {
            ...slide.scene,
            nodes: [...slide.scene.nodes, image],
            readingOrder: [...slide.scene.readingOrder, image.id],
          },
        },
        {
          ...interaction,
          question: { ...interaction.question, mediaId: id(17), mediaAlt: "Card sorting" },
        },
      ],
    });
    const snapshot = privatePresentationTemplateDraft(withMedia);
    expect(snapshot?.blocks).toMatchObject([
      { mediaId: id(16), mediaAlt: "Whiteboard", speakerNotes: "" },
      {
        scene: { nodes: [...slide.scene.nodes, image] },
        mediaId: null,
        mediaAlt: null,
        speakerNotes: "",
      },
      { question: { mediaId: id(17), mediaAlt: "Card sorting" } },
    ]);
    expect(JSON.stringify(snapshot)).not.toContain("Only the source deck retains this excerpt.");
  });

  it("accepts only scoped revision and intent fields and rejects unsafe draft titles", () => {
    const intent = { id: id(11), sourceId: id(12), sourceRevision: 2 };
    expect(PrivatePresentationTemplateSaveSchema.parse(intent)).toEqual(intent);
    expect(PrivatePresentationTemplateSaveSchema.safeParse({ ...intent, draft }).success).toBe(
      false,
    );
    const use = { requestId: id(13), title: "  New workshop  ", description: "" };
    expect(PrivatePresentationTemplateUseSchema.parse(use).title).toBe("New workshop");
    expect(
      PrivatePresentationTemplateUseSchema.safeParse({ ...use, title: "Unsafe\u0000" }).success,
    ).toBe(false);
  });
});
