import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "./api";
import {
  finalizeQuestionImage,
  QuestionImageRejectedError,
  uploadQuestionImage,
} from "./question-image-upload";

vi.mock("./api", () => ({ apiFetch: vi.fn() }));

const mediaId = "00000000-0000-4000-8000-000000000003";
const uploadUrl = "https://storage.example/upload?token=private";
const downloadUrl = "https://storage.example/download?token=private";
const file = new File(["image bytes"], "question.png", { type: "image/png" });

beforeEach(() => vi.mocked(apiFetch).mockReset());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("question image upload", () => {
  it("scopes private upload requests and attaches the image after successful scanning", async () => {
    const scopedApi = vi.mocked(apiFetch);
    const put = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", put);
    scopedApi
      .mockResolvedValueOnce({ mediaId, uploadUrl })
      .mockResolvedValueOnce({ media: { id: mediaId, scanStatus: "clean" }, downloadUrl });

    const expectedIdentity = {
      actorId: "00000000-0000-4000-8000-000000000001",
      workspaceId: "00000000-0000-4000-8000-000000000002",
    };
    const { signal } = new AbortController();
    const onScanning = vi.fn(() => {
      expect(put).toHaveBeenCalledOnce();
      expect(scopedApi).toHaveBeenCalledOnce();
    });
    await expect(
      uploadQuestionImage(file, "A diagram of two towers", {
        expectedIdentity,
        signal,
        onScanning,
      }),
    ).resolves.toEqual({ mediaId, downloadUrl });

    const query = `?expectedActorId=${expectedIdentity.actorId}&expectedWorkspaceId=${expectedIdentity.workspaceId}`;
    expect(scopedApi.mock.calls).toEqual([
      [
        `/v1/media${query}`,
        {
          method: "POST",
          signal,
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            altText: "A diagram of two towers",
          }),
        },
      ],
      [`/v1/media/${mediaId}/complete${query}`, { method: "POST", body: "{}", signal }],
    ]);
    expect(put).toHaveBeenCalledWith(uploadUrl, {
      method: "PUT",
      credentials: "omit",
      headers: { "content-type": file.type },
      body: file,
      signal,
    });
    expect(onScanning).toHaveBeenCalledExactlyOnceWith(mediaId);
  });

  it("gives the file transfer its ticket lifetime and starts a fresh scan timeout", async () => {
    const ticket = new AbortController();
    const transfer = new AbortController();
    const scan = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(ticket.signal)
      .mockReturnValueOnce(transfer.signal)
      .mockReturnValueOnce(scan.signal);
    const review = new AbortController();
    const scopedApi = vi.mocked(apiFetch);
    const put = vi.fn(async (_url, init: RequestInit) => {
      ticket.abort();
      expect(scopedApi.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(init.signal?.aborted).toBe(false);
      expect(timeout.mock.calls).toEqual([[60_000], [600_000]]);
      return { ok: true };
    });
    vi.stubGlobal("fetch", put);
    scopedApi
      .mockResolvedValueOnce({ mediaId, uploadUrl, expiresInSeconds: 600 })
      .mockImplementationOnce(async (_path, init) => {
        transfer.abort();
        expect(put.mock.calls[0]?.[1].signal?.aborted).toBe(true);
        expect(init?.signal?.aborted).toBe(false);
        return { media: { id: mediaId, scanStatus: "clean" }, downloadUrl };
      });

    await expect(
      uploadQuestionImage(file, "A diagram", { signal: review.signal, requestTimeoutMs: 60_000 }),
    ).resolves.toEqual({ mediaId, downloadUrl });
    expect(timeout.mock.calls).toEqual([[60_000], [600_000], [60_000]]);
    scan.abort();
    expect(scopedApi.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });

  it("can retry scanning the same media without re-uploading the file", async () => {
    const scopedApi = vi.mocked(apiFetch);
    const put = vi.fn();
    vi.stubGlobal("fetch", put);
    scopedApi
      .mockRejectedValueOnce(new Error("Scanner busy"))
      .mockResolvedValueOnce({ media: { id: mediaId, scanStatus: "clean" }, downloadUrl });

    await expect(finalizeQuestionImage(mediaId)).rejects.toThrow("Scanner busy");
    await expect(finalizeQuestionImage(mediaId)).resolves.toEqual({ mediaId, downloadUrl });
    expect(scopedApi).toHaveBeenCalledTimes(2);
    for (const [path] of scopedApi.mock.calls) {
      expect(path).toBe(`/v1/media/${mediaId}/complete`);
    }
    expect(put).not.toHaveBeenCalled();
  });

  it("reports a terminal scan rejection even if a preview URL was returned", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      media: { id: mediaId, scanStatus: "rejected" },
      downloadUrl,
    });
    await expect(finalizeQuestionImage(mediaId)).rejects.toBeInstanceOf(QuestionImageRejectedError);
  });

  it("stops after an unsuccessful upload and never starts scanning", async () => {
    const scopedApi = vi.mocked(apiFetch);
    const onScanning = vi.fn();
    scopedApi.mockResolvedValue({ mediaId, uploadUrl });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    await expect(uploadQuestionImage(file, "A diagram", { onScanning })).rejects.toThrow(
      "Image upload failed (503)",
    );
    expect(scopedApi).toHaveBeenCalledOnce();
    expect(onScanning).not.toHaveBeenCalled();
  });

  it("does not upload the file when the review is aborted after ticket creation", async () => {
    const controller = new AbortController();
    vi.mocked(apiFetch).mockImplementationOnce(async () => {
      controller.abort();
      return { mediaId, uploadUrl };
    });
    const put = vi.fn();
    vi.stubGlobal("fetch", put);

    await expect(
      uploadQuestionImage(file, "A diagram", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(put).not.toHaveBeenCalled();
    expect(apiFetch).toHaveBeenCalledOnce();
  });
});
