import { AuthoringAiOperationSchema, authoringAiOperations } from "@openround/contracts";
import { z } from "zod";

export const legacyCredentialRef = "AUTHORING_AI_API_KEY";
export const credentialSlotSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u);
export const credentialVersionSchema = z.string().regex(/^[!-~]{1,120}$/u);

export function isHttpsEndpoint(endpoint: string) {
  return URL.canParse(endpoint) && new URL(endpoint).protocol === "https:";
}

/** Operator-owned description of a deployment's approved data and operations. */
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
    credentialRef: z.union([z.literal(legacyCredentialRef), credentialSlotSchema]).optional(),
    credentialVersion: credentialVersionSchema.optional(),
    dataClass: z.enum(["creator_source", "approved_report_aggregates"]),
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
  .strict()
  .superRefine((profile, context) => {
    if (profile.dataClass === "approved_report_aggregates") {
      if (profile.operations.length !== 1 || profile.operations[0] !== "round_summary") {
        context.addIssue({
          code: "custom",
          path: ["operations"],
          message:
            "Approved report aggregate profiles require round_summary as their only operation",
        });
      }
    } else if (profile.operations.includes("round_summary")) {
      context.addIssue({
        code: "custom",
        path: ["operations"],
        message: "Round summaries require an approved_report_aggregates profile",
      });
    }
    const usesNamedSlot =
      profile.credentialRef !== undefined && profile.credentialRef !== legacyCredentialRef;
    if (usesNamedSlot !== (profile.credentialVersion !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["credentialVersion"],
        message: usesNamedSlot
          ? "Required for a named credential slot"
          : "Only named credential slots can specify a version",
      });
    }
    if (usesNamedSlot && !isHttpsEndpoint(profile.endpoint)) {
      context.addIssue({
        code: "custom",
        path: ["endpoint"],
        message: "Named credential slots require an HTTPS endpoint",
      });
    }
  });

export type AuthoringAiProviderProfile = z.infer<typeof AuthoringAiProviderProfileSchema>;
