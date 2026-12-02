import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSION_EXPIRED_EVENT } from "./idle-session";
import { fetchPresentationQnaTranscriptCsv } from "./presentation-qna-transcript-client";

const sessionId = "11111111-1111-4111-8111-111111111111";

function watchForSessionExpiry() {
  const browser = new EventTarget();
  const expired = vi.fn();
  browser.addEventListener(SESSION_EXPIRED_EVENT, expired);
  vi.stubGlobal("window", browser);
  return expired;
}

afterEach(() => vi.unstubAllGlobals());

describe("Presentation Q&A transcript CSV session expiry", () => {
  it.each([
    { status: 401, code: "SESSION_EXPIRED", expiryEvents: 1 },
    { status: 401, code: "UNAUTHORIZED", expiryEvents: 0 },
    { status: 403, code: "SESSION_EXPIRED", expiryEvents: 0 },
  ])(
    "reports $status $code and dispatches $expiryEvents expiry events",
    async ({ status, code, expiryEvents }) => {
      const expired = watchForSessionExpiry();
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ error: { code, message: "Server detail" } }, { status })),
      );

      await expect(
        fetchPresentationQnaTranscriptCsv(sessionId, new AbortController().signal),
      ).rejects.toMatchObject({
        message: "The Q&A transcript CSV is unavailable.",
        code,
        status,
      });
      expect(expired).toHaveBeenCalledTimes(expiryEvents);
    },
  );

  it("discards an expiry response if the request is aborted during error body parsing", async () => {
    const expired = watchForSessionExpiry();
    const controller = new AbortController();
    const reason = new DOMException("Transcript request canceled", "AbortError");
    const json = vi.fn(async () => {
      controller.abort(reason);
      return { error: { code: "SESSION_EXPIRED" } };
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 401, json })),
    );

    await expect(fetchPresentationQnaTranscriptCsv(sessionId, controller.signal)).rejects.toBe(
      reason,
    );
    expect(json).toHaveBeenCalledOnce();
    expect(expired).not.toHaveBeenCalled();
  });
});
