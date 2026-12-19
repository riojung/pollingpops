import { z } from "zod";
import { sourceBriefTextIsSafe } from "./source-brief-citations";
import type { SurveyReadableDraft } from "./survey-branching";
import { SurveyDraftSchema, type SurveyDraft } from "./surveys";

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
