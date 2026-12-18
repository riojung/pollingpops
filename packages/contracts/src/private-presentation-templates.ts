import { z } from "zod";
import { PresentationDraftSchema, type PresentationDraft } from "./index";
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
