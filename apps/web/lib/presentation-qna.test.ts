import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { ApiClientError } from "./api";
import { createPresentationQnaClient } from "./presentation-qna";

const fixtures = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  apiFetch: fixtures.fetch,
}));
const page = {
  schemaVersion: 1,
  audienceSeq: 1,
  lifecycle: "open",
  questions: [],
  nextCursor: null,
  settings: {
    enabled: true,
    displayMode: "anonymous_public",
    moderationMode: "pre",
    participantReplies: false,
  },
};
beforeEach(() => fixtures.fetch.mockReset());

describe("Presentation Q&A native-pass client", () => {
  it("omits creator cookies and credentials from URLs and encodes pagination", async () => {
    const client = createPresentationQnaClient(randomUUID(), "native-room-pass");
    fixtures.fetch.mockResolvedValueOnce({
      schemaVersion: 1,
      available: true,
      activated: false,
      canActivate: false,
    });
    await client.availability();
    fixtures.fetch.mockResolvedValueOnce(page);
    await client.page({ cursor: "opaque+=cursor" });
    for (const [url, init] of fixtures.fetch.mock.calls) {
      expect(init.credentials).toBe("omit");
      expect(init.headers.authorization).toBe("Bearer native-room-pass");
      expect(url).not.toContain("native-room-pass");
    }
    expect(fixtures.fetch.mock.calls[1]![0]).toContain("cursor=opaque%2B%3Dcursor");
    expect(fixtures.fetch.mock.calls[1]![0]).not.toContain("spotlight");
  });

  it("requests spotlight state explicitly and sends compare-and-set writes with the native pass", async () => {
    const sessionId = randomUUID();
    const questionId = randomUUID();
    const client = createPresentationQnaClient(sessionId, "native-room-pass");
    fixtures.fetch.mockResolvedValueOnce({ ...page, spotlightQuestionId: null });
    await expect(client.page({ includeSpotlight: true })).resolves.toMatchObject({
      spotlightQuestionId: null,
    });
    expect(fixtures.fetch.mock.calls[0]![0]).toBe(
      `/v1/audience-scopes/${sessionId}/qna/questions?kind=presentation&limit=30&spotlight=1`,
    );
    const show = { questionId, expectedQuestionId: null };
    const hide = { questionId: null, expectedQuestionId: questionId };
    for (const command of [show, hide]) {
      const response = { spotlightQuestionId: command.questionId };
      fixtures.fetch.mockResolvedValueOnce(response);
      await expect(client.setSpotlight(command)).resolves.toEqual(response);
      expect(fixtures.fetch).toHaveBeenLastCalledWith(
        `/v1/audience-scopes/${sessionId}/qna/spotlight?kind=presentation`,
        expect.objectContaining({
          method: "PATCH",
          credentials: "omit",
          headers: { authorization: "Bearer native-room-pass" },
          body: JSON.stringify(command),
        }),
      );
    }
  });

  it("retries the same page without the opt-in when an older server rejects that query key", async () => {
    const sessionId = randomUUID();
    const client = createPresentationQnaClient(sessionId, "native-room-pass");
    fixtures.fetch
      .mockRejectedValueOnce(
        new ApiClientError('Request: Unrecognized key: "spotlight"', "VALIDATION_ERROR", 400),
      )
      .mockResolvedValueOnce(page);
    await expect(client.page({ includeSpotlight: true, cursor: "keep-me" })).resolves.toEqual(page);
    const path = `/v1/audience-scopes/${sessionId}/qna/questions?kind=presentation&limit=30&cursor=keep-me`;
    expect(fixtures.fetch.mock.calls).toEqual([
      [
        `${path}&spotlight=1`,
        { credentials: "omit", headers: { authorization: "Bearer native-room-pass" } },
      ],
      [path, { credentials: "omit", headers: { authorization: "Bearer native-room-pass" } }],
    ]);
  });

  it.each([
    new ApiClientError("Cursor: Invalid value", "VALIDATION_ERROR", 400),
    new ApiClientError('Request: Unrecognized key: "limit"', "VALIDATION_ERROR", 400),
    new ApiClientError("Authorization required", "UNAUTHORIZED", 401),
    new ApiClientError("Service unavailable", "INTERNAL_ERROR", 503),
  ])("surfaces %s without dropping the spotlight opt-in", async (error) => {
    const client = createPresentationQnaClient(randomUUID(), "native-room-pass");
    fixtures.fetch.mockRejectedValueOnce(error);
    await expect(client.page({ includeSpotlight: true })).rejects.toBe(error);
    expect(fixtures.fetch).toHaveBeenCalledTimes(1);
  });

  it("reuses the exact command after uncertain delivery", async () => {
    const client = createPresentationQnaClient(randomUUID(), "native-room-pass");
    const command = {
      type: "question.create" as const,
      body: "How does this work?",
      idempotencyKey: randomUUID(),
    };
    fixtures.fetch.mockRejectedValueOnce(new TypeError("Network request failed"));
    await expect(client.command(command)).rejects.toThrow("Network request failed");
    fixtures.fetch.mockResolvedValueOnce({
      receipt: {
        schemaVersion: 1,
        idempotencyKey: command.idempotencyKey,
        resourceId: randomUUID(),
        audienceSeq: 2,
      },
      duplicate: true,
    });
    expect((await client.command(command)).duplicate).toBe(true);
    expect(fixtures.fetch.mock.calls[0]).toEqual(fixtures.fetch.mock.calls[1]);
  });

  it("rejects unsupported readers and invalid commands", async () => {
    const client = createPresentationQnaClient(randomUUID(), "native-room-pass");
    fixtures.fetch.mockResolvedValueOnce({ schemaVersion: 2 });
    await expect(client.availability()).rejects.toThrow();
    fixtures.fetch.mockResolvedValueOnce({ ...page, schemaVersion: 2 });
    await expect(client.page()).rejects.toThrow();
    fixtures.fetch.mockClear();
    await expect(
      client.command({ type: "question.create", body: "", idempotencyKey: randomUUID() }),
    ).rejects.toThrow();
    expect(fixtures.fetch).not.toHaveBeenCalled();
    fixtures.fetch.mockResolvedValueOnce({ receipt: { schemaVersion: 2 }, duplicate: false });
    await expect(
      client.command({ type: "question.create", body: "Valid", idempotencyKey: randomUUID() }),
    ).rejects.toThrow();
  });
});
