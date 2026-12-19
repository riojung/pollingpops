import { z } from "zod";
import type { AuthoringAiProviderProfile } from "./authoring-ai-provider-profile.js";
import { hasAuthoringAiProxyConfiguration } from "./round-summary-provider-protocol.js";

export const localGeminiModel = "gemini-3.5-flash-lite";
export const localGeminiEndpoint =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
export const localGeminiProvider = "Google Gemini";
export const localGeminiProfileId = "google-gemini-local";
const localGeminiMode = "local_gemini_default";

function localGeminiProfile(revision: number): AuthoringAiProviderProfile {
  return {
    schemaVersion: 1,
    id: localGeminiProfileId,
    revision,
    adapter: "openai_compatible",
    endpoint: localGeminiEndpoint,
    provider: localGeminiProvider,
    model: localGeminiModel,
    modelVersion: localGeminiModel,
    processingRegion: "Google Gemini API (no region selected)",
    storageRegion: "Google Gemini API (no region selected)",
    credentialRef: "gemini-local",
    credentialVersion: String(revision),
    dataClass: "creator_source",
    structuredOutput: true,
    operations: ["round_brief"],
    status: "active",
  };
}

export function resolveLocalGeminiEnvironment(input: unknown, context: z.RefinementCtx) {
  if (!input || typeof input !== "object") return input;
  const environment = input as Record<string, unknown>;
  const { OPENROUND_DEPLOYMENT_ENVIRONMENT, AUTHORING_AI_MODE, LOCAL_GEMINI_ENABLED } = environment;
  if (AUTHORING_AI_MODE !== localGeminiMode) {
    return { ...environment, LOCAL_GEMINI_ENABLED: false };
  }
  if (OPENROUND_DEPLOYMENT_ENVIRONMENT !== "development") {
    context.addIssue({
      code: "custom",
      path: ["AUTHORING_AI_MODE"],
      message: "The Gemini preset requires a development deployment",
    });
    return z.NEVER;
  }
  if (LOCAL_GEMINI_ENABLED === undefined || LOCAL_GEMINI_ENABLED === "false") {
    return { ...environment, AUTHORING_AI_MODE: "disabled", LOCAL_GEMINI_ENABLED: false };
  }
  if (LOCAL_GEMINI_ENABLED !== "true") {
    context.addIssue({
      code: "custom",
      path: ["LOCAL_GEMINI_ENABLED"],
      message: "Expected true or false",
    });
    return z.NEVER;
  }
  if (
    environment.AUTHORING_AI_ENDPOINT ||
    environment.AUTHORING_AI_API_KEY ||
    environment.AUTHORING_AI_PROVIDER_PROFILE ||
    environment.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE ||
    (environment.AUTHORING_AI_MODEL && environment.AUTHORING_AI_MODEL !== "operator-configured") ||
    (environment.AUTHORING_AI_PROVIDER_NAME &&
      environment.AUTHORING_AI_PROVIDER_NAME !== "operator")
  ) {
    context.addIssue({
      code: "custom",
      path: ["AUTHORING_AI_MODE"],
      message: "The local Gemini preset cannot be combined with custom creator provider settings",
    });
    return z.NEVER;
  }
  const revision = environment.LOCAL_GEMINI_PROFILE_REVISION || "1";
  if (typeof revision !== "string" || !/^[1-9][0-9]{0,8}$/u.test(revision)) {
    context.addIssue({
      code: "custom",
      path: ["LOCAL_GEMINI_PROFILE_REVISION"],
      message: "Expected a positive profile revision",
    });
    return z.NEVER;
  }
  return {
    ...environment,
    LOCAL_GEMINI_ENABLED: true,
    AUTHORING_AI_MODE: "openai_compatible",
    AUTHORING_AI_ENDPOINT: localGeminiEndpoint,
    AUTHORING_AI_MODEL: localGeminiModel,
    AUTHORING_AI_PROVIDER_NAME: localGeminiProvider,
    AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
    AUTHORING_AI_PROVIDER_PROFILE: localGeminiProfile(Number(revision)),
    ROUND_BRIEF_LOCAL_GENERATION: environment.ROUND_BRIEF_LOCAL_GENERATION || "true",
  };
}

export function hasSafeLocalGeminiTransport(apiKey: string | undefined) {
  return (
    !!apiKey &&
    !hasAuthoringAiProxyConfiguration() &&
    process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0"
  );
}
