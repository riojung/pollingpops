import { z } from "zod";
import {
  authoredPresentationSlideTransition,
  ExperiencePresetRefSchema,
  PresentationDraftSchema,
  PresentationSectionSchema,
  PresentationSlideTransitionSchema,
  questionConfidence,
  questionDelivery,
  questionPurpose,
  type InteractiveQuestionBlockDraft,
  type PresentationDraft,
} from "./index";
import {
  PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_STYLED_SCENE_SCHEMA_VERSION,
  PresentationSceneDesignSchema,
  PresentationSceneFrameSchema,
  type PresentationSceneDraft,
  type PresentationSceneFrame,
} from "./presentation-scene";
import type { ContentSlideDraft } from "./presentation-content";
import { sourceBriefTextIsSafe } from "./source-brief-citations";

export const privatePresentationTemplateLimit = 100;

const title = z.string().trim().min(1).max(160).refine(sourceBriefTextIsSafe);
const description = z.string().trim().max(1_000).refine(sourceBriefTextIsSafe);
const id = z.uuid().toLowerCase();
const sourceRevision = z.number().int().nonnegative();
const draftSchema = z.lazy(() => PresentationDraftSchema);
const summarySchema = z.object({
  id,
  title,
  description,
  blockCount: z.number().int().min(1).max(200),
  createdAt: z.iso.datetime(),
});

export const PrivatePresentationTemplateListResponseSchema = z.object({
  templates: z.array(summarySchema).max(privatePresentationTemplateLimit),
});
export const PrivatePresentationTemplateSourceResponseSchema = z.object({
  sourceRevision,
  draft: draftSchema,
});
export const PrivatePresentationTemplateDetailResponseSchema = z.object({
  template: summarySchema.extend({ draft: draftSchema }),
});
export const PrivatePresentationTemplateSaveResponseSchema = z.object({
  template: summarySchema,
});
export const PrivatePresentationTemplateSaveSchema = z.strictObject({
  id,
  sourceId: id,
  sourceRevision,
});
export const PrivatePresentationTemplateUseSchema = z.strictObject({
  requestId: id,
  title,
  description,
});
export const PrivatePresentationTemplateUseResponseSchema = z.object({
  presentation: z.object({ id }),
});

const templateRefSchema = z.strictObject({
  id,
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
});
export const PrivatePresentationTemplateStyleRefSchema = templateRefSchema;
export type PrivatePresentationTemplateStyleRef = z.infer<
  typeof PrivatePresentationTemplateStyleRefSchema
>;
const templateChartStructureFormat = z.literal("chart");
export const PrivatePresentationTemplateStructureRefSchema = templateRefSchema.extend({
  format: templateChartStructureFormat.optional(),
});
export type PrivatePresentationTemplateStructureRef = z.infer<
  typeof PrivatePresentationTemplateStructureRefSchema
>;
export const PrivatePresentationTemplateSectionsRefSchema = templateRefSchema;
export type PrivatePresentationTemplateSectionsRef = z.infer<
  typeof PrivatePresentationTemplateSectionsRefSchema
>;
export const PrivatePresentationTemplatePollsRefSchema = templateRefSchema;
export type PrivatePresentationTemplatePollsRef = z.infer<
  typeof PrivatePresentationTemplatePollsRefSchema
>;

const maxTemplateContentSlots = 3;

function templateFramesAreDisjoint(a: PresentationSceneFrame, b: PresentationSceneFrame) {
  return (
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
  );
}

const PrivatePresentationTemplateStructureSlotSchema = z
  .strictObject({
    title: PresentationSceneFrameSchema,
    body: PresentationSceneFrameSchema,
    chart: PresentationSceneFrameSchema.optional(),
  })
  .refine(
    ({ title, body }) => templateFramesAreDisjoint(title, body),
    "Template title and body frames must not overlap",
  )
  .refine(
    ({ title, body, chart }) =>
      !chart || (templateFramesAreDisjoint(title, chart) && templateFramesAreDisjoint(body, chart)),
    { path: ["chart"], message: "The template chart frame must not overlap text frames" },
  );
export type PrivatePresentationTemplateStructureSlot = z.infer<
  typeof PrivatePresentationTemplateStructureSlotSchema
>;
export const PrivatePresentationTemplateStructureSchema = z.strictObject({
  slots: z
    .array(PrivatePresentationTemplateStructureSlotSchema.nullable())
    .min(1)
    .max(maxTemplateContentSlots)
    .refine((slots) => slots.some((slot) => slot !== null), "Include a reusable template layout"),
});
export type PrivatePresentationTemplateStructure = z.infer<
  typeof PrivatePresentationTemplateStructureSchema
>;

export const PrivatePresentationTemplateSectionsSchema = z.strictObject({
  slots: z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(maxTemplateContentSlots - 1)
        .nullable(),
    )
    .min(1)
    .max(maxTemplateContentSlots)
    .refine((slots) => {
      let next = 0;
      for (const slot of slots) {
        if (slot === null || slot < next) continue;
        if (slot !== next) return false;
        next += 1;
      }
      return next > 0;
    }, "Include reusable section membership numbered in slide order"),
});
export type PrivatePresentationTemplateSections = z.infer<
  typeof PrivatePresentationTemplateSectionsSchema
>;

const PrivatePresentationTemplatePollSlotSchema = z.strictObject({
  choiceCount: z.number().int().min(2).max(4),
  timeLimitSeconds: z.number().int().min(5).max(300),
});
export const PrivatePresentationTemplatePollsSchema = z.strictObject({
  slots: z
    .array(PrivatePresentationTemplatePollSlotSchema.nullable())
    .min(1)
    .max(maxTemplateContentSlots)
    .refine((slots) => slots.some((slot) => slot !== null), "Include reusable poll settings"),
});
export type PrivatePresentationTemplatePolls = z.infer<
  typeof PrivatePresentationTemplatePollsSchema
>;

export const PrivatePresentationTemplateStyleSchema = z.strictObject({
  experiencePreset: z.lazy(() => ExperiencePresetRefSchema),
  slideTransition: z.lazy(() => PresentationSlideTransitionSchema).optional(),
  sceneDesign: PresentationSceneDesignSchema.omit({ motionBackground: true }).optional(),
});
export type PrivatePresentationTemplateStyle = z.infer<
  typeof PrivatePresentationTemplateStyleSchema
>;
export const PrivatePresentationTemplateStyleResponseSchema = z.object({
  style: PrivatePresentationTemplateStyleSchema.extend({
    ref: PrivatePresentationTemplateStyleRefSchema,
  }),
  structure: PrivatePresentationTemplateStructureSchema.extend({ ref: templateRefSchema })
    .refine(({ slots }) => slots.every((slot) => slot === null || !("chart" in slot)), {
      path: ["slots"],
      message: "Use text layouts for this template structure",
    })
    .optional(),
  chartStructure: PrivatePresentationTemplateStructureSchema.extend({
    ref: templateRefSchema.extend({ format: templateChartStructureFormat }),
  })
    .refine(({ slots }) => slots.some((slot) => slot?.chart !== undefined), {
      path: ["slots"],
      message: "Include a reusable chart layout",
    })
    .optional(),
  sections: PrivatePresentationTemplateSectionsSchema.extend({
    ref: PrivatePresentationTemplateSectionsRefSchema,
  }).optional(),
  polls: PrivatePresentationTemplatePollsSchema.extend({
    ref: PrivatePresentationTemplatePollsRefSchema,
  }).optional(),
});

function privatePresentationTemplateStructureSlot(
  block: ContentSlideDraft,
  format: PrivatePresentationTemplateStructureRef["format"],
): PrivatePresentationTemplateStructureSlot | null {
  const { scene } = block;
  if (
    !scene ||
    (scene.nodes.length !== 2 && !(format === "chart" && scene.nodes.length === 3)) ||
    scene.groups?.length ||
    block.mediaId !== null ||
    block.mediaAlt !== null ||
    block.textElements.length
  )
    return null;

  const textNodes = scene.nodes.filter((node) => node.type === "text");
  const [first, second] = textNodes;
  if (textNodes.length !== 2 || !first || !second) return null;
  const [title, body] = first.role === "title" ? [first, second] : [second, first];
  if (
    title.role !== "title" ||
    body.role !== "body" ||
    (title.rotation ?? 0) !== 0 ||
    (body.rotation ?? 0) !== 0
  )
    return null;

  const chart = scene.nodes.find((node) => node.type === "chart");
  if (scene.nodes.length === 3 && (chart?.chartType !== "bar" || (chart.rotation ?? 0) !== 0))
    return null;

  const frames = { title: title.frame, body: body.frame };
  const slot = PrivatePresentationTemplateStructureSlotSchema.safeParse(
    chart ? { ...frames, chart: chart.frame } : frames,
  );
  return slot.success ? slot.data : null;
}

function privatePresentationTemplateContentSlides(draft: PresentationDraft) {
  const slides: { block: ContentSlideDraft; index: number }[] = [];
  for (const [index, block] of draft.blocks.entries()) {
    if (block.kind !== "content" || block.hidden) continue;
    slides.push({ block, index });
    if (slides.length === maxTemplateContentSlots) break;
  }
  return slides;
}

/** Extract frame geometry in visible content order, keeping gaps for unsupported slides. */
export function privatePresentationTemplateStructure(
  draft: PresentationDraft,
  format?: PrivatePresentationTemplateStructureRef["format"],
): PrivatePresentationTemplateStructure | null {
  const slots = privatePresentationTemplateContentSlides(draft).map(({ block }) =>
    privatePresentationTemplateStructureSlot(block, format),
  );
  if (format === "chart" && !slots.some((slot) => slot?.chart)) return null;
  return slots.some((slot) => slot !== null) ? { slots } : null;
}

export function privatePresentationTemplateStructureSlotMatches(
  slot: PrivatePresentationTemplateStructureSlot | null | undefined,
  visual?: "chart" | "diagram",
) {
  return !!slot && (slot.chart === undefined ? visual === undefined : visual === "chart");
}

/** Project section membership as anonymous positions in visible content order. */
export function privatePresentationTemplateSections(
  draft: PresentationDraft,
): PrivatePresentationTemplateSections | null {
  if (!draft.sections?.length) return null;
  const sectionsByBlockId = new Map<string, string>();
  for (const section of draft.sections) {
    for (const blockId of section.blockIds)
      sectionsByBlockId.set(blockId.toLowerCase(), section.id);
  }
  const slotsBySection = new Map<string, number>();
  const slots = privatePresentationTemplateContentSlides(draft).map(({ block: { id } }) => {
    const sectionId = sectionsByBlockId.get(id.toLowerCase());
    if (!sectionId) return null;
    const slot = slotsBySection.get(sectionId) ?? slotsBySection.size;
    slotsBySection.set(sectionId, slot);
    return slot;
  });
  return slots.some((slot) => slot !== null) ? { slots } : null;
}

function standalonePollSettings({ question, branches }: InteractiveQuestionBlockDraft) {
  if (
    question.type !== "poll" ||
    (question.maxSelections ?? 1) !== 1 ||
    questionPurpose(question) !== "opinion" ||
    questionConfidence(question) !== "off" ||
    questionDelivery(question) !== "main" ||
    question.linkedRecheckQuestionId ||
    branches?.length ||
    question.basePoints !== 0 ||
    question.explanation !== "" ||
    question.mediaId !== null ||
    question.mediaAlt !== null ||
    question.conceptKeys?.length ||
    question.choices.some(
      (choice) => choice.isCorrect || choice.feedback || choice.misconceptionKey,
    )
  )
    return null;

  const slot = PrivatePresentationTemplatePollSlotSchema.safeParse({
    choiceCount: question.choices.length,
    timeLimitSeconds: question.timeLimitSeconds,
  });
  return slot.success ? slot.data : null;
}

/** Project the settings of standalone polls that immediately follow visible content. */
export function privatePresentationTemplatePolls(
  draft: PresentationDraft,
): PrivatePresentationTemplatePolls | null {
  const branchTargets = new Set<string>();
  for (const block of draft.blocks) {
    if (block.kind !== "question") continue;
    for (const branch of block.branches ?? []) {
      if (branch.targetBlockId) branchTargets.add(branch.targetBlockId.toLowerCase());
    }
  }
  const slots = privatePresentationTemplateContentSlides(draft).map(({ index }) => {
    const poll = draft.blocks[index + 1];
    if (
      poll?.kind !== "question" ||
      draft.blocks[index + 2]?.kind === "question" ||
      branchTargets.has(poll.id.toLowerCase())
    )
      return null;
    return standalonePollSettings(poll);
  });
  return slots.some((slot) => slot !== null) ? { slots } : null;
}

export function privatePresentationTemplatePollSlot(
  polls: PrivatePresentationTemplatePolls | null | undefined,
  index: number,
  choiceCount: number,
) {
  const slot = polls?.slots[index];
  return slot && slot.choiceCount === choiceCount ? slot : null;
}

/** Derive native sections for the approved subset in proposal order. */
export function reviewPrivatePresentationTemplateSections(
  grouping: PrivatePresentationTemplateSections | null | undefined,
  slides: readonly { title: string }[],
  selectedSlideIndices: readonly number[],
): { title: string; slideIndices: number[] }[] {
  if (!grouping) return [];
  const selectedSlides = new Set(selectedSlideIndices);
  const sections = new Map<number, { title: string; slideIndices: number[] }>();
  grouping.slots.forEach((slot, index) => {
    const slide = slides[index];
    if (slot === null || !slide || !selectedSlides.has(index)) return;
    const section = sections.get(slot);
    if (section) {
      section.slideIndices.push(index);
      return;
    }
    const title = slide.title
      .replace(/[\p{Cc}\p{Cs}]+/gu, " ")
      .trim()
      .slice(0, PresentationSectionSchema.shape.title.maxLength ?? undefined)
      .replace(/\p{Cs}$/u, "")
      .trimEnd();
    sections.set(slot, { title: title || String(index + 1), slideIndices: [index] });
  });
  return [...sections.values()];
}

/** Extract only versioned design tokens from the first visible slide with a native design. */
export function privatePresentationTemplateStyle(
  draft: PresentationDraft,
): PrivatePresentationTemplateStyle {
  const firstStyledSlide = draft.blocks.find(
    (block) => block.kind === "content" && !block.hidden && block.scene?.design,
  );
  const design = firstStyledSlide?.kind === "content" ? firstStyledSlide.scene?.design : undefined;
  const sceneDesign = design && {
    theme: design.theme,
    ...(design.palette !== undefined ? { palette: design.palette } : {}),
    font: design.font,
    spacing: design.spacing,
  };
  return PrivatePresentationTemplateStyleSchema.parse({
    experiencePreset: draft.experiencePreset,
    slideTransition: authoredPresentationSlideTransition(draft),
    sceneDesign,
  });
}

/** Share the style transformation between approved brief previews and generated draft writes. */
export function applyPrivatePresentationTemplateSceneStyle(
  scene: PresentationSceneDraft,
  style: PrivatePresentationTemplateStyle | undefined,
): PresentationSceneDraft {
  const design = style?.sceneDesign;
  if (!design) return scene;
  return {
    ...scene,
    design,
    schemaVersion: design.palette ? PRESENTATION_STYLED_SCENE_SCHEMA_VERSION : scene.schemaVersion,
  };
}

export function applyPrivatePresentationTemplateStyle(
  draft: PresentationDraft,
  style: PrivatePresentationTemplateStyle,
): PresentationDraft {
  const { experiencePreset, sceneDesign, slideTransition } = style;
  return PresentationDraftSchema.parse({
    ...draft,
    experiencePreset,
    ...(slideTransition && {
      slideTransition: slideTransition === "slide" ? undefined : slideTransition,
      slideTransitionEffect: slideTransition === "slide" ? "slide" : undefined,
    }),
    schemaVersion: sceneDesign?.palette
      ? PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION
      : draft.schemaVersion,
    blocks: draft.blocks.map((block) =>
      block.kind === "content" && block.scene
        ? { ...block, scene: applyPrivatePresentationTemplateSceneStyle(block.scene, style) }
        : block,
    ),
  });
}

function storageSafe(value: unknown): boolean {
  if (typeof value === "string") return sourceBriefTextIsSafe(value);
  if (value === null || typeof value !== "object") return true;
  return Object.values(value).every(storageSafe);
}

function hasPlacedMedia(block: PresentationDraft["blocks"][number]) {
  return block.kind === "question"
    ? Boolean(block.question.mediaId)
    : Boolean(block.mediaId || block.scene?.nodes.some(({ type }) => type === "image"));
}

/** Keep authored design and interactions. Source evidence and asset ownership stay on the deck. */
export function privatePresentationTemplateDraft(
  draft: PresentationDraft,
): PresentationDraft | null {
  const {
    title,
    description,
    schemaVersion,
    experiencePreset,
    sections,
    spatial,
    slideTransition,
    slideTransitionEffect,
    blocks,
  } = draft;
  if (!title.trim() || !blocks.length || blocks.some(hasPlacedMedia)) return null;

  const sanitized = PresentationDraftSchema.safeParse({
    title,
    description,
    schemaVersion,
    experiencePreset,
    sections,
    spatial,
    slideTransition,
    slideTransitionEffect,
    blocks: blocks.map((block) => {
      if (block.kind === "content") {
        const { id, kind, layout, textElements, scene, hidden } = block;
        return {
          id,
          kind,
          layout,
          textElements,
          scene,
          hidden,
          mediaId: null,
          mediaAlt: null,
          speakerNotes: "",
        };
      }
      const { id, kind, branches, question } = block;
      const design = { ...question, mediaAlt: null };
      delete design.sourceCitations;
      delete design.recoveryPackSource;
      return { id, kind, branches, question: design };
    }),
  });
  return sanitized.success && storageSafe(sanitized.data) ? sanitized.data : null;
}
