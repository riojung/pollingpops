import type { AuthoringAiOperation } from "@openround/contracts";
import {
  AuthoringAiProviderProfileSchema,
  isHttpsEndpoint,
  legacyCredentialRef,
  type AuthoringAiProviderProfile,
} from "@openround/control-plane/authoring-ai-provider-profile-schema";

export const customProviderOperationLabels = {
  round_source: "Round source drafts",
  presentation_outline: "Presentation outlines",
  presentation_text: "Presentation text edits",
  presentation_questions: "Presentation question suggestions",
} satisfies Partial<Record<AuthoringAiOperation, string>>;

export const providerRoutes = {
  primary: { label: "Primary", variable: "AUTHORING_AI_PROVIDER_PROFILE" },
  fallback: { label: "Fallback", variable: "AUTHORING_AI_FALLBACK_PROVIDER_PROFILE" },
  "round-summary": {
    label: "Round summary",
    variable: "AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE",
  },
} as const;

export type ProviderRoute = keyof typeof providerRoutes;
export type ProviderDraft = {
  route: ProviderRoute;
  id: string;
  revision: number;
  provider: string;
  endpoint: string;
  model: string;
  modelVersion: string;
  processingRegion: string;
  storageRegion: string;
  credentialRef: string;
  credentialVersion: string;
  operations: string[];
};

type PreparedProvider = {
  ok: true;
  variable: (typeof providerRoutes)[ProviderRoute]["variable"];
  alignPrimary: boolean;
  profile: AuthoringAiProviderProfile;
};

export function prepareProviderConfiguration({
  route,
  endpoint,
  credentialRef,
  credentialVersion,
  operations,
  ...metadata
}: ProviderDraft): PreparedProvider | { ok: false; errors: string[] } {
  const authority = /^https:\/\/([^/]+)(?:\/|$)/iu.exec(endpoint)?.[1];
  if (
    !authority ||
    authority.includes("@") ||
    !isHttpsEndpoint(endpoint) ||
    /[?#\\\s]/u.test(endpoint)
  ) {
    return {
      ok: false,
      errors: ["Use an HTTPS endpoint without credentials, a query, or a fragment."],
    };
  }
  if (credentialRef === legacyCredentialRef) {
    return { ok: false, errors: ["Use a named credential slot for new provider revisions."] };
  }
  const summary = route === "round-summary";
  if (summary && !credentialRef) {
    return { ok: false, errors: ["A hosted Round summary provider requires a credential slot."] };
  }
  if (
    !summary &&
    operations.some((operation) => !Object.hasOwn(customProviderOperationLabels, operation))
  ) {
    return {
      ok: false,
      errors: ["Select only the listed operations for a custom primary or fallback profile."],
    };
  }
  const profile = AuthoringAiProviderProfileSchema.safeParse({
    ...metadata,
    schemaVersion: 1,
    adapter: "openai_compatible",
    endpoint,
    credentialRef: credentialRef || undefined,
    credentialVersion: credentialVersion || undefined,
    operations: summary ? ["round_summary"] : operations,
    dataClass: summary ? "approved_report_aggregates" : "creator_source",
    structuredOutput: true,
    status: "paused",
  });
  if (!profile.success) {
    return {
      ok: false,
      errors: profile.error.issues.map(({ path, message }) =>
        path.length > 0 ? `${String(path[0])} — ${message}` : message,
      ),
    };
  }
  return {
    ok: true,
    variable: providerRoutes[route].variable,
    alignPrimary: route === "primary",
    profile: profile.data,
  };
}
