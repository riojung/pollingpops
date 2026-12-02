import {
  AudienceScopeSnapshotSchema,
  PresentationAudienceAvailabilitySchema,
  PresentationQnaSpotlightCommandSchema,
  PresentationQnaSpotlightResponseSchema,
  ScopedQnaCommandSchema,
  ScopedQnaAcknowledgementSchema,
  ScopedQnaPageSchema,
  type PresentationQnaSpotlightCommand,
  type ScopedQnaCommand,
} from "@openround/contracts";
import { apiFetch, ApiClientError } from "./api";

/** Use only the native room pass, never a creator cookie or a credential-bearing URL. */
export function createPresentationQnaClient(sessionId: string, token: string) {
  const request = (path: string, init: RequestInit = {}) =>
    apiFetch<unknown>(path, {
      ...init,
      credentials: "omit",
      headers: { authorization: `Bearer ${token}` },
    });
  const base = `/v1/audience-scopes/${sessionId}`;
  return {
    async availability() {
      return PresentationAudienceAvailabilitySchema.parse(
        await request(`${base}/availability?kind=presentation`),
      );
    },
    async activate(idempotencyKey: string) {
      const response = await request("/v1/audience-scopes", {
        method: "POST",
        body: JSON.stringify({ kind: "presentation", sessionId, idempotencyKey }),
      });
      return AudienceScopeSnapshotSchema.parse((response as { scope?: unknown } | null)?.scope);
    },
    async page({
      cursor,
      includeSpotlight = false,
      limit = 30,
      signal,
    }: { cursor?: string; includeSpotlight?: boolean; limit?: number; signal?: AbortSignal } = {}) {
      const query = new URLSearchParams({ kind: "presentation", limit: String(limit) });
      const init = signal ? { signal } : {};
      if (cursor) query.set("cursor", cursor);
      if (includeSpotlight) {
        query.set("spotlight", "1");
        try {
          return ScopedQnaPageSchema.parse(await request(`${base}/qna/questions?${query}`, init));
        } catch (error) {
          // Older servers reject the unrecognized opt-in on their strict query schema.
          if (
            !(error instanceof ApiClientError) ||
            error.status !== 400 ||
            error.code !== "VALIDATION_ERROR" ||
            error.message !== 'Request: Unrecognized key: "spotlight"'
          ) {
            throw error;
          }
          query.delete("spotlight");
        }
      }
      return ScopedQnaPageSchema.parse(await request(`${base}/qna/questions?${query}`, init));
    },
    async setSpotlight(command: PresentationQnaSpotlightCommand) {
      return PresentationQnaSpotlightResponseSchema.parse(
        await request(`${base}/qna/spotlight?kind=presentation`, {
          method: "PATCH",
          body: JSON.stringify(PresentationQnaSpotlightCommandSchema.parse(command)),
          signal: AbortSignal.timeout(8_000),
        }),
      );
    },
    async command(command: ScopedQnaCommand) {
      return ScopedQnaAcknowledgementSchema.parse(
        await request(`${base}/qna/commands`, {
          method: "POST",
          body: JSON.stringify({
            kind: "presentation",
            command: ScopedQnaCommandSchema.parse(command),
          }),
        }),
      );
    },
  };
}
