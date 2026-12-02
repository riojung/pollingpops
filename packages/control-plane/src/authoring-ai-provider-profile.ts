import { createHash } from "node:crypto";
import { AuthoringAiOperationSchema, authoringAiOperations } from "@openround/contracts";
import { z } from "zod";

/** Operator-owned description of the single deployment allowed to handle creator sources. */
export const AuthoringAiProviderProfileSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
    revision: z.int32().positive(),
    adapter: z.literal("openai_compatible"),
    endpoint: z.url().refine((value) => {
      try {
        const url = new URL(value);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    }, "Use an HTTP or HTTPS endpoint without credentials, a query, or a fragment"),
    provider: z.string().trim().min(1).max(80),
    model: z.string().trim().min(1).max(120),
    modelVersion: z.string().trim().min(1).max(120),
    processingRegion: z.string().trim().min(1).max(120),
    storageRegion: z.string().trim().min(1).max(120),
    credentialRef: z.literal("AUTHORING_AI_API_KEY").optional(),
    dataClass: z.literal("creator_source"),
    structuredOutput: z.boolean(),
    operations: z
      .array(AuthoringAiOperationSchema)
      .min(1)
      .max(authoringAiOperations.length)
      .refine(
        (operations) => new Set(operations).size === operations.length,
        "Use unique operations",
      ),
    status: z.enum(["paused", "active"]),
  })
  .strict();

export type AuthoringAiProviderProfile = z.infer<typeof AuthoringAiProviderProfileSchema>;

export const OptionalAuthoringAiProviderProfileSchema = z.preprocess((value) => {
  if (value === "") return undefined;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}, AuthoringAiProviderProfileSchema.optional());

/** A pause changes availability independently of the deployment that was qualified. */
export function fingerprintAuthoringAiProvider(profile: AuthoringAiProviderProfile) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        profile.schemaVersion,
        profile.id,
        profile.revision,
        profile.adapter,
        profile.endpoint,
        profile.provider,
        profile.model,
        profile.modelVersion,
        profile.processingRegion,
        profile.storageRegion,
        profile.credentialRef ?? null,
        profile.dataClass,
        profile.structuredOutput,
        [...profile.operations].sort(),
      ]),
    )
    .digest("hex");
}
