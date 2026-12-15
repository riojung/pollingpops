import type { MediaUploadTicket } from "@openround/contracts";
import { apiFetch } from "./api";

type QuestionImageRequestOptions = {
  signal?: AbortSignal;
  /** Bound each API request separately and let the file transfer use the ticket lifetime. */
  requestTimeoutMs?: number;
  expectedIdentity?: { actorId: string; workspaceId: string };
};

function identityQuery(identity: QuestionImageRequestOptions["expectedIdentity"]) {
  if (!identity) return "";
  return `?${new URLSearchParams({
    expectedActorId: identity.actorId,
    expectedWorkspaceId: identity.workspaceId,
  })}`;
}

function stageSignal(signal: AbortSignal | undefined, timeoutMs?: number) {
  if (timeoutMs === undefined) return signal;
  const deadline = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

export class QuestionImageRejectedError extends Error {
  constructor() {
    super("The image did not pass security validation.");
  }
}

export async function finalizeQuestionImage(
  mediaId: string,
  { expectedIdentity, signal, requestTimeoutMs }: QuestionImageRequestOptions = {},
) {
  signal?.throwIfAborted();
  const scanSignal = stageSignal(signal, requestTimeoutMs);
  const { media, downloadUrl } = await apiFetch<{
    media: { id: string; scanStatus: "clean" | "rejected" };
    downloadUrl?: string;
  }>(`/v1/media/${mediaId}/complete${identityQuery(expectedIdentity)}`, {
    method: "POST",
    body: "{}",
    signal: scanSignal,
  });
  scanSignal?.throwIfAborted();
  if (media.scanStatus === "rejected") throw new QuestionImageRejectedError();
  if (media.id !== mediaId || media.scanStatus !== "clean" || !downloadUrl) {
    throw new Error("The image did not pass security validation.");
  }
  return { mediaId, downloadUrl };
}

export async function uploadQuestionImage(
  file: File,
  altText: string,
  {
    expectedIdentity,
    signal,
    requestTimeoutMs,
    onScanning,
  }: QuestionImageRequestOptions & { onScanning?: (mediaId: string) => void } = {},
) {
  signal?.throwIfAborted();
  const ticketSignal = stageSignal(signal, requestTimeoutMs);
  const { mediaId, uploadUrl, expiresInSeconds } = await apiFetch<MediaUploadTicket>(
    `/v1/media${identityQuery(expectedIdentity)}`,
    {
      method: "POST",
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        altText,
      }),
      signal: ticketSignal,
    },
  );
  ticketSignal?.throwIfAborted();
  const uploadSignal = stageSignal(
    signal,
    requestTimeoutMs === undefined ? undefined : expiresInSeconds * 1_000,
  );
  const uploaded = await fetch(uploadUrl, {
    method: "PUT",
    credentials: "omit",
    headers: { "content-type": file.type },
    body: file,
    signal: uploadSignal,
  });
  signal?.throwIfAborted();
  if (!uploaded.ok) throw new Error(`Image upload failed (${uploaded.status})`);
  onScanning?.(mediaId);
  return finalizeQuestionImage(mediaId, { expectedIdentity, signal, requestTimeoutMs });
}
