import { ApiClientError } from "./api";

export { AI_AUTHORING_UNAVAILABLE_MESSAGE } from "./i18n/authoring-ai-copy";

export function isAiAuthoringUnavailable(error: unknown) {
  return (
    error instanceof ApiClientError && error.status === 503 && error.code === "AUTHORING_DISABLED"
  );
}
