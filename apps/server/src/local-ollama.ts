import type { AppConfig } from "./config.js";

export const localOllamaPreset = {
  AUTHORING_AI_MODE: "openai_compatible",
  AUTHORING_AI_ENDPOINT: "http://host.docker.internal:11434/v1/chat/completions",
  AUTHORING_AI_MODEL: "qwen3:8b",
  AUTHORING_AI_PROVIDER_NAME: "ollama",
} as const;

export const localOllamaLoopbackEndpoint = "http://127.0.0.1:11434/v1/chat/completions";

const bridgeUrls = [
  localOllamaPreset.AUTHORING_AI_ENDPOINT,
  "http://host.lima.internal:11434/v1/chat/completions",
];

const environmentProxyFlag = /^--use[-_]env[-_]proxy(?:=|$)/u;
const environmentProxyOption = /(?:^|\s|")--use[-_]env[-_]proxy(?:=|\s|"|$)/u;
const proxyEnvironmentKeys = [
  "HTTP_PROXY",
  "http_proxy",
  "HTTPS_PROXY",
  "https_proxy",
  "ALL_PROXY",
  "all_proxy",
];

function environmentProxyEnabled() {
  return (
    process.env.NODE_USE_ENV_PROXY === "1" ||
    process.execArgv.some((argument) => environmentProxyFlag.test(argument)) ||
    environmentProxyOption.test(process.env.NODE_OPTIONS ?? "")
  );
}

export function hasOllamaProxyConfiguration() {
  // A Node startup configuration file can enable proxying without the flag in execArgv.
  return environmentProxyEnabled() || proxyEnvironmentKeys.some((name) => !!process.env[name]);
}

export function localOllamaLoopbackProvider(config: AppConfig) {
  if (
    config.OPENROUND_DEPLOYMENT_ENVIRONMENT !== "development" ||
    config.NODE_ENV === "production" ||
    config.AUTHORING_AI_MODE !== localOllamaPreset.AUTHORING_AI_MODE ||
    config.AUTHORING_AI_ENDPOINT !== localOllamaLoopbackEndpoint ||
    config.AUTHORING_AI_MODEL !== localOllamaPreset.AUTHORING_AI_MODEL ||
    config.AUTHORING_AI_PROVIDER_NAME !== localOllamaPreset.AUTHORING_AI_PROVIDER_NAME ||
    config.AUTHORING_AI_API_KEY ||
    Object.keys(config.AUTHORING_AI_CREDENTIALS).length ||
    config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL ||
    config.AUTHORING_AI_PROVIDER_PROFILE ||
    config.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE ||
    config.AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT !== undefined ||
    config.AUTHORING_AI_FALLBACK_USAGE_PROFILE ||
    environmentProxyEnabled()
  )
    return null;
  return {
    endpoint: localOllamaLoopbackEndpoint,
    apiKey: undefined,
    modelName: localOllamaPreset.AUTHORING_AI_MODEL,
    providerName: localOllamaPreset.AUTHORING_AI_PROVIDER_NAME,
  };
}

export function isLocalOllamaBridgeUrl(value: string) {
  return bridgeUrls.includes(new URL(value).href);
}

export function localOllamaRequestOptions(endpoint: string, model: string, provider: string) {
  if (
    model !== localOllamaPreset.AUTHORING_AI_MODEL ||
    provider !== localOllamaPreset.AUTHORING_AI_PROVIDER_NAME
  )
    return {};
  const url = new URL(endpoint).href;
  if (
    bridgeUrls.includes(url) ||
    url === localOllamaLoopbackEndpoint ||
    url === "http://localhost:11434/v1/chat/completions"
  ) {
    // Keep the structured draft within the local model's generation deadline.
    return { reasoning_effort: "none" as const };
  }
  return {};
}
