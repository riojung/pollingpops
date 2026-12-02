import { useEffect, useMemo, useState } from "react";
import type { EventEnvelope, QnaSpotlightResponse } from "@openround/contracts";
import { apiFetch } from "../../../lib/api";
import { type createRealtimeClient, withRealtimeReceipt } from "../../../lib/realtime";

const invalidationEvents = [
  "qna.spotlight.updated",
  "qna.question.updated",
  "qna.reply.created", // A staff reply marks its question answered.
  "qna.settings.updated",
];
const refreshIntervalMs = 10_000;
const requestTimeoutMs = 4_000;

export function useProjectorSpotlight(
  socket: ReturnType<typeof createRealtimeClient>,
  sessionId: string,
  credential: string,
) {
  const scope = useMemo(() => ({ sessionId, credential }), [sessionId, credential]);
  const [read, setRead] = useState<{
    scope: typeof scope;
    spotlight: NonNullable<QnaSpotlightResponse["spotlight"]>;
  } | null>(null);

  useEffect(() => {
    if (!credential) return;
    let activeRequest: AbortController | undefined;
    let debounceTimer: number | undefined;
    const cancelRead = () => {
      activeRequest?.abort();
      activeRequest = undefined;
    };
    const refresh = async () => {
      if (!socket.connected || activeRequest || debounceTimer !== undefined) return;
      const request = new AbortController();
      activeRequest = request;
      try {
        const { spotlight } = await apiFetch<QnaSpotlightResponse>(
          `/v1/sessions/${sessionId}/qna/spotlight`,
          {
            cache: "no-store",
            credentials: "omit",
            headers: { authorization: `Bearer ${credential}` },
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(requestTimeoutMs)]),
          },
        );
        if (activeRequest === request) setRead(spotlight ? { scope, spotlight } : null);
      } catch {
        if (activeRequest === request) setRead(null);
      } finally {
        if (activeRequest === request) activeRequest = undefined;
      }
    };
    const clear = () => {
      cancelRead();
      setRead(null);
    };
    const invalidate = withRealtimeReceipt((event: Pick<EventEnvelope, "sessionId" | "type">) => {
      if (event.sessionId !== sessionId || !invalidationEvents.includes(event.type)) return;
      clear();
      if (debounceTimer !== undefined) return;
      // The same change can arrive as both an audience event and a named Q&A event.
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        void refresh();
      }, 50);
    });
    for (const event of invalidationEvents) socket.on(event, invalidate);
    socket.on("audience.event", invalidate);
    socket.on("disconnect", clear);
    void refresh();
    const timer = window.setInterval(() => void refresh(), refreshIntervalMs);
    return () => {
      cancelRead();
      window.clearTimeout(debounceTimer);
      window.clearInterval(timer);
      for (const event of invalidationEvents) socket.off(event, invalidate);
      socket.off("audience.event", invalidate);
      socket.off("disconnect", clear);
    };
  }, [credential, scope, sessionId, socket]);

  return credential && read?.scope === scope ? read.spotlight : null;
}
