import { z } from "zod";
import { AuthoringContentHashSchema } from "./authoring-ai";
import { sourceBriefTextIsSafe } from "./source-brief-citations";
import { maxSourceSurveyBriefQuestions } from "./source-survey-brief";
import type { SurveyReadableDraft } from "./survey-branching";
import {
  SurveyDraftSchema,
  surveyPageViews,
  type CreateSourceSurveyBriefDraft,
  type SurveyDraft,
} from "./surveys";

export const privateSurveyTemplateLimit = 100;

const id = z.uuid().toLowerCase();
const title = z.string().trim().min(1).max(160).refine(sourceBriefTextIsSafe);
const description = z.string().trim().max(1_000).refine(sourceBriefTextIsSafe);
const sourceRevision = z.number().int().nonnegative();
const draft = z.lazy(() => SurveyDraftSchema);
const summary = z.object({
  id,
  title,
  description,
  questionCount: z.number().int().min(1).max(100),
  createdAt: z.iso.datetime(),
});

export const PrivateSurveyTemplateListResponseSchema = z.object({
  templates: z.array(summary).max(privateSurveyTemplateLimit),
});
export const PrivateSurveyTemplateSourceResponseSchema = z.object({ sourceRevision, draft });
export const PrivateSurveyTemplateDetailResponseSchema = z.object({
  template: summary.extend({ draft }),
});
export const PrivateSurveyTemplateSaveResponseSchema = z.object({ template: summary });
export const PrivateSurveyTemplateSaveSchema = z.strictObject({ id, sourceId: id, sourceRevision });
export const PrivateSurveyTemplateUseSchema = z.strictObject({ requestId: id, title, description });
export const PrivateSurveyTemplateUseResponseSchema = z.object({ survey: z.object({ id }) });

export const PrivateSurveyTemplateStructureRefSchema = z.strictObject({
  id,
  digest: AuthoringContentHashSchema,
});
export type PrivateSurveyTemplateStructureRef = z.infer<
  typeof PrivateSurveyTemplateStructureRefSchema
>;

export const PrivateSurveyTemplateStructureSchema = z.strictObject({
  slots: z
    .array(
      z.strictObject({
        required: z.boolean(),
        page: z
          .number()
          .int()
          .min(0)
          .max(maxSourceSurveyBriefQuestions - 1),
      }),
    )
    .min(1)
    .max(maxSourceSurveyBriefQuestions)
    .refine(
      (slots) =>
        slots[0]?.page === 0 &&
        slots.every(({ page }, index) => {
          const previous = slots[index - 1]?.page ?? 0;
          return page === previous || page === previous + 1;
        }),
      "Survey template page positions must be consecutive and in order",
    ),
});
export type PrivateSurveyTemplateStructure = z.infer<typeof PrivateSurveyTemplateStructureSchema>;

export const PrivateSurveyTemplateStructureResponseSchema = z.strictObject({
  structure: PrivateSurveyTemplateStructureSchema.extend({
    ref: PrivateSurveyTemplateStructureRefSchema,
  }),
});

/** Project only response settings and page positions from the template's respondent order. */
export function privateSurveyTemplateStructure(
  draft: SurveyDraft,
): PrivateSurveyTemplateStructure | null {
  const slots = surveyPageViews(draft)
    .filter(({ items }) => items.length > 0)
    .flatMap(({ items }, page) => items.map(({ required }) => ({ page, required })))
    .slice(0, maxSourceSurveyBriefQuestions);
  return slots.length ? { slots } : null;
}

/** Keep original proposal slots when approvals omit questions. Skip pages with no approvals. */
export function applyPrivateSurveyTemplateStructure(
  approvals: Readonly<CreateSourceSurveyBriefDraft["selection"]>,
  structure: PrivateSurveyTemplateStructure,
) {
  if (!approvals.some(({ index }) => structure.slots[index])) return null;
  const pageBreaks: number[] = [];
  let page = 0;
  const selection = approvals
    .toSorted((left, right) => left.index - right.index)
    .map((item, position) => {
      const slot = structure.slots[item.index];
      if (!slot) return item;
      if (position > 0 && slot.page !== page) pageBreaks.push(position);
      page = slot.page;
      return { index: item.index, required: slot.required };
    });
  return { selection, pageBreaks: pageBreaks.length ? pageBreaks : undefined };
}

/** A template contains only the authored Survey design visible in review. */
export function privateSurveyTemplateDraft(input: SurveyReadableDraft): SurveyDraft | null {
  const parsed = SurveyDraftSchema.safeParse(input);
  if (
    !parsed.success ||
    !parsed.data.items.length ||
    !title.safeParse(parsed.data.title).success ||
    !description.safeParse(parsed.data.description).success
  )
    return null;

  const snapshot = parsed.data;
  for (const { question } of snapshot.items) {
    // Surveys have no media or learning feedback. The inherited editor fields stay empty.
    question.explanation = "";
    question.mediaAlt = null;
  }
  return snapshot;
}

/** Re-key questions, choices and page references together without touching the source. */
export function copySurveyDraftWithIds(
  draft: SurveyDraft,
  idFor: (suffix: string) => string,
): SurveyDraft {
  const copy = structuredClone(draft);
  const questionIds = new Map<string, string>();
  for (const [index, { question }] of copy.items.entries()) {
    const id = idFor(`question:${index}`);
    questionIds.set(question.id, id);
    question.id = id;
    if ("choices" in question)
      question.choices.forEach((choice, offset) => {
        choice.id = idFor(`choice:${index}:${offset}`);
      });
  }
  if (copy.schemaVersion === 3)
    copy.pages = copy.pages.map((page, index) => ({
      ...page,
      id: idFor(`page:${index}`),
      questionIds: page.questionIds.map((id) => questionIds.get(id)!),
    }));
  return copy;
}
