import { z } from "zod";

export const ROUND_DEBRIEF_OBSERVATION_MAX = 1000;
export const ROUND_DEBRIEF_NEXT_ACTION_MAX = 400;

const privateNote = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !/[\uD800-\uDFFF]/u.test(text) && !text.includes("\u0000"));

export const RoundDebriefNotesSchema = z.strictObject({
  observation: privateNote(ROUND_DEBRIEF_OBSERVATION_MAX),
  nextAction: privateNote(ROUND_DEBRIEF_NEXT_ACTION_MAX),
});
