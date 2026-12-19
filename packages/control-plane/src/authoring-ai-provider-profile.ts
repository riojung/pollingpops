import { createHash } from "node:crypto";
import { z } from "zod";
import {
  AuthoringAiProviderProfileSchema,
  credentialSlotSchema,
  credentialVersionSchema,
  isHttpsEndpoint,
  legacyCredentialRef,
  type AuthoringAiProviderProfile,
} from "./authoring-ai-provider-profile-schema.js";
import { ROUND_SUMMARY_PROVIDER_PROBE_REVISION } from "./round-summary-provider-protocol.js";

export {
  AuthoringAiProviderProfileSchema,
  type AuthoringAiProviderProfile,
} from "./authoring-ai-provider-profile-schema.js";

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
