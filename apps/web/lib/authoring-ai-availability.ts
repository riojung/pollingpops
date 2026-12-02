import { ApiClientError } from "./api";

export const AI_AUTHORING_UNAVAILABLE_MESSAGE =
  "AI generation is unavailable for this request. Ask your workspace owner to check AI authoring settings, or ask your service operator about rollout, pauses, or provider setup.";

export function isAiAuthoringUnavailable(error: unknown) {
  return (
    error instanceof ApiClientError && error.status === 503 && error.code === "AUTHORING_DISABLED"
  );
}
