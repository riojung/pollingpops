import { createHash } from "node:crypto";
import { AuthoringAiOperationSchema, authoringAiOperations } from "@openround/contracts";
import { z } from "zod";
import { ROUND_SUMMARY_PROVIDER_PROBE_REVISION } from "./round-summary-provider-protocol.js";

const legacyCredentialRef = "AUTHORING_AI_API_KEY";
const credentialSlotSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u);
const credentialVersionSchema = z.string().regex(/^[!-~]{1,120}$/u);

function isHttpsEndpoint(endpoint: string) {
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

export const OptionalAuthoringAiProviderProfileSchema = z.preprocess((value) => {
  if (value === "") return undefined;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}, AuthoringAiProviderProfileSchema.optional());

const credentialSchema = z
  .object({
    version: credentialVersionSchema,
    apiKey: z.string().regex(/^[!-~]{1,4096}$/u),
  })
  .strict();

export type AuthoringAiCredentialMap = Record<string, z.infer<typeof credentialSchema>>;

const credentialEntriesSchema = z.array(z.tuple([credentialSlotSchema, credentialSchema])).max(16);

export const AuthoringAiCredentialMapEnvSchema = z
  .string()
  .default("")
  .transform((value, context): AuthoringAiCredentialMap => {
    if (value === "") return {};
    if (Buffer.byteLength(value) <= 65_536) {
      try {
        const credentials = JSON.parse(value) as unknown;
        if (credentials && typeof credentials === "object" && !Array.isArray(credentials)) {
          const result = credentialEntriesSchema.safeParse(Object.entries(credentials));
          if (result.success) return Object.fromEntries(result.data);
        }
      } catch {
        // Parsing errors can contain fragments of the secret-bearing input.
      }
    }
    context.addIssue({
      code: "custom",
      message: "Expected a JSON object of up to 16 named credential slots with versions and keys",
    });
    return z.NEVER;
  });

export function resolveAuthoringAiCredential(
  profile: AuthoringAiProviderProfile,
  credentials: AuthoringAiCredentialMap,
  legacyKey?: string,
): { apiKey?: string } | null {
  const { credentialRef, credentialVersion } = profile;
  if (credentialVersion === undefined) {
    if (credentialRef === undefined) return {};
    return credentialRef === legacyCredentialRef && legacyKey ? { apiKey: legacyKey } : null;
  }
  if (
    credentialRef === undefined ||
    credentialRef === legacyCredentialRef ||
    !Object.hasOwn(credentials, credentialRef)
  )
    return null;
  const credential = credentials[credentialRef];
  return credential?.version === credentialVersion && credential.apiKey
    ? { apiKey: credential.apiKey }
    : null;
}

export function validateAuthoringAiRoutes(
  config: {
    AUTHORING_AI_PROVIDER_PROFILE?: AuthoringAiProviderProfile;
    AUTHORING_AI_FALLBACK_PROVIDER_PROFILE?: AuthoringAiProviderProfile;
    AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE?: AuthoringAiProviderProfile;
    AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: boolean;
  },
  context: z.RefinementCtx,
) {
  const primary = config.AUTHORING_AI_PROVIDER_PROFILE;
  const fallback = config.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE;
  const roundSummary = config.AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE;
  for (const field of [
    "AUTHORING_AI_PROVIDER_PROFILE",
    "AUTHORING_AI_FALLBACK_PROVIDER_PROFILE",
  ] as const) {
    const profile = config[field];
    if (profile && profile.dataClass !== "creator_source") {
      context.addIssue({
        code: "custom",
        path: [field, "dataClass"],
        message: "This route requires a creator_source profile",
      });
    }
  }
  if (roundSummary) {
    const summaryPath = ["AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE"];
    if (roundSummary.dataClass !== "approved_report_aggregates") {
      context.addIssue({
        code: "custom",
        path: [...summaryPath, "dataClass"],
        message: "The Round summary route requires an approved_report_aggregates profile",
      });
    }
    if (
      [primary, fallback].some(
        (profile) => profile?.id === roundSummary.id && profile.revision === roundSummary.revision,
      )
    ) {
      context.addIssue({
        code: "custom",
        path: summaryPath,
        message: "The Round summary route needs a different profile ID or revision",
      });
    }
    if (roundSummary.credentialRef === legacyCredentialRef) {
      context.addIssue({
        code: "custom",
        path: [...summaryPath, "credentialRef"],
        message: "A Round summary credential must use a named slot with a version",
      });
    }
  }
  if ((primary?.credentialVersion || fallback) && !config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL) {
    context.addIssue({
      code: "custom",
      path: ["AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL"],
      message: "Registry approval is required for versioned credentials and fallback routes",
    });
  }
  if (!fallback) return;

  const path = ["AUTHORING_AI_FALLBACK_PROVIDER_PROFILE"];
  if (!primary) {
    context.addIssue({ code: "custom", path, message: "A fallback requires a primary profile" });
  } else {
    if (primary.id === fallback.id && primary.revision === fallback.revision) {
      context.addIssue({
        code: "custom",
        path,
        message: "A fallback needs a different profile ID or revision",
      });
    }
    if (
      primary.processingRegion !== fallback.processingRegion ||
      primary.storageRegion !== fallback.storageRegion
    ) {
      context.addIssue({
        code: "custom",
        path,
        message:
          "A fallback must use the same processing and storage regions as the primary profile",
      });
    }
  }
  if (fallback.credentialRef === legacyCredentialRef) {
    context.addIssue({
      code: "custom",
      path: [...path, "credentialRef"],
      message: "A fallback credential must use a named slot with a version",
    });
  }
  if (!isHttpsEndpoint(fallback.endpoint)) {
    context.addIssue({
      code: "custom",
      path: [...path, "endpoint"],
      message: "A fallback requires an HTTPS endpoint",
    });
  }
}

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
        ...(profile.credentialVersion === undefined ? [] : [profile.credentialVersion]),
        ...(profile.dataClass === "approved_report_aggregates"
          ? [ROUND_SUMMARY_PROVIDER_PROBE_REVISION]
          : []),
      ]),
    )
    .digest("hex");
}
