import {
  RoundBriefPromptSchema,
  RoundBriefSchema,
  roundBriefLimits,
  type RoundBrief,
  type WorkspaceProductFeatures,
} from "@openround/contracts";

export function canPreviewRoundBrief(canEdit: boolean, features: WorkspaceProductFeatures | null) {
  return canEdit && features?.uxBeta === true && features.builderV2;
}

export function roundBriefTextExcerpt(text: string, limit: number) {
  // Drop any unmatched high surrogate at the end of a UTF-16 slice.
  return text
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
}

type BriefDefaults = Pick<RoundBrief, "audience" | "language" | "style"> & {
  assumptions: readonly string[];
  durationMinutes?: number;
};

/** Build the beta preview in the browser from the prompt and visible defaults. */
export function previewRoundBrief(prompt: string, defaults: BriefDefaults): RoundBrief | null {
  const parsed = RoundBriefPromptSchema.safeParse(prompt);
  if (!parsed.success) return null;
  return RoundBriefSchema.parse({
    ...defaults,
    title: roundBriefTextExcerpt(parsed.data.split(/\r?\n/u, 1)[0]!.trim(), roundBriefLimits.title),
    durationMinutes: defaults.durationMinutes ?? 15,
    objective: roundBriefTextExcerpt(parsed.data, roundBriefLimits.objective),
  });
}
