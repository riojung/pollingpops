export const localOllamaPreset = {
  AUTHORING_AI_MODE: "openai_compatible",
  AUTHORING_AI_ENDPOINT: "http://host.docker.internal:11434/v1/chat/completions",
  AUTHORING_AI_MODEL: "qwen3:8b",
  AUTHORING_AI_PROVIDER_NAME: "ollama",
} as const;

const bridgeUrls = [
  localOllamaPreset.AUTHORING_AI_ENDPOINT,
  "http://host.lima.internal:11434/v1/chat/completions",
];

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
    url === "http://127.0.0.1:11434/v1/chat/completions" ||
    url === "http://localhost:11434/v1/chat/completions"
  ) {
    // Keep the structured draft within the local model's generation deadline.
    return { reasoning_effort: "none" as const };
  }
  return {};
}
