import { PresentationQnaTranscriptPageSchema } from "@openround/contracts";
import { API_URL, ApiClientError, apiFetch, notifySessionEvent } from "./api";
import { SESSION_EXPIRED_EVENT } from "./idle-session";

const transcriptRequest = {
  credentials: "include",
  cache: "no-store",
  referrerPolicy: "no-referrer",
} as const;

function transcriptPath(sessionId: string) {
  return `/v1/presentation-sessions/${encodeURIComponent(sessionId)}/qna-transcript`;
}

export async function fetchPresentationQnaTranscript(
  sessionId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const query = cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
  signal.throwIfAborted();
  const raw = await apiFetch<unknown>(`${transcriptPath(sessionId)}${query}`, {
    ...transcriptRequest,
    headers: { accept: "application/json" },
    signal,
  });
  signal.throwIfAborted();
  const page = PresentationQnaTranscriptPageSchema.parse(raw);
  if (page.sessionId.toLowerCase() !== sessionId.toLowerCase())
    throw new Error("The Q&A transcript does not match this session.");
  return page;
}

export async function fetchPresentationQnaTranscriptCsv(sessionId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const response = await fetch(`${API_URL}${transcriptPath(sessionId)}.csv`, {
    ...transcriptRequest,
    headers: { accept: "text/csv" },
    signal,
  });
  signal.throwIfAborted();
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { code?: string };
    } | null;
    signal.throwIfAborted();
    const code = body?.error?.code;
    if (response.status === 401 && code === "SESSION_EXPIRED") {
      notifySessionEvent(SESSION_EXPIRED_EVENT);
    }
    throw new ApiClientError("The Q&A transcript CSV is unavailable.", code, response.status);
  }
  if (response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "text/csv") {
    await response.body?.cancel();
    throw new Error("The Q&A transcript response was not CSV.");
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  return blob;
}
