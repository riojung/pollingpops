import { z } from "zod";
import {
  authoredPresentationSlideTransition,
  ExperiencePresetRefSchema,
  PresentationDraftSchema,
  PresentationSlideTransitionSchema,
  type PresentationDraft,
} from "./index";
import {
  PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_STYLED_SCENE_SCHEMA_VERSION,
  PresentationSceneDesignSchema,
  type PresentationSceneDraft,
} from "./presentation-scene";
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

export const PrivatePresentationTemplateStyleRefSchema = z.strictObject({
  id,
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
});
export type PrivatePresentationTemplateStyleRef = z.infer<
  typeof PrivatePresentationTemplateStyleRefSchema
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
});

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
