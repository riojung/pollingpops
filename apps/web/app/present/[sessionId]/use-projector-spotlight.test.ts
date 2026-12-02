import { EventEmitter } from "node:events";
import type { QnaSpotlightResponse } from "@openround/contracts";
import type { EffectCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectorSpotlight } from "./use-projector-spotlight";

const fixtures = vi.hoisted(() => ({
  effect: null as EffectCallback | null,
  fetch: vi.fn(),
  setRead: vi.fn(),
}));

vi.mock("react", () => ({
  useEffect: (effect: EffectCallback) => {
    fixtures.effect = effect;
  },
  useMemo: (render: () => unknown) => render(),
  useState: () => [null, fixtures.setRead],
}));
vi.mock("../../../lib/api", () => ({ apiFetch: fixtures.fetch }));

const sessionId = "round";
const credential = "presenter-pass";
const spotlight = { questionId: "current-id", body: "Still on the projector?" };
let cleanup: ReturnType<EffectCallback>;

function mount() {
  const socket = Object.assign(new EventEmitter(), { connected: true });
  useProjectorSpotlight(
    socket as unknown as Parameters<typeof useProjectorSpotlight>[0],
    sessionId,
    credential,
  );
  cleanup = fixtures.effect?.();
  return socket;
}

beforeEach(() => {
  fixtures.fetch.mockReset();
  fixtures.setRead.mockReset();
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
});

afterEach(() => {
  cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Round projector spotlight freshness", () => {
  it("aborts stale reads on invalidation or disconnect and ignores late completions", async () => {
    let resolveStale!: (response: QnaSpotlightResponse) => void;
    const stale = new Promise<QnaSpotlightResponse>((resolve) => {
      resolveStale = resolve;
    });
    fixtures.fetch.mockReturnValueOnce(stale).mockResolvedValueOnce({ spotlight });
    const socket = mount();
    expect(fixtures.fetch).toHaveBeenCalledWith("/v1/sessions/round/qna/spotlight", {
      cache: "no-store",
      credentials: "omit",
      headers: { authorization: "Bearer presenter-pass" },
      signal: expect.any(AbortSignal),
    });

    const event = { sessionId, type: "qna.spotlight.updated" };
    socket.emit("audience.event", event);
    socket.emit("qna.spotlight.updated", event);
    expect(fixtures.fetch.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(fixtures.setRead).toHaveBeenLastCalledWith(null);

    await vi.advanceTimersByTimeAsync(50);
    expect(fixtures.fetch).toHaveBeenCalledTimes(2);
    expect(fixtures.setRead).toHaveBeenLastCalledWith(expect.objectContaining({ spotlight }));
    resolveStale({ spotlight: { questionId: "old-id", body: "An outdated question" } });
    await stale;
    expect(fixtures.setRead).toHaveBeenLastCalledWith(expect.objectContaining({ spotlight }));

    socket.connected = false;
    socket.emit("disconnect");
    expect(fixtures.setRead).toHaveBeenLastCalledWith(null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fixtures.fetch).toHaveBeenCalledTimes(2);
  });

  it("clears spotlight when a fallback read loses access without a realtime event", async () => {
    fixtures.fetch
      .mockResolvedValueOnce({ spotlight })
      .mockRejectedValueOnce(new Error("Revoked presenter pass"));
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(fixtures.setRead).toHaveBeenLastCalledWith(expect.objectContaining({ spotlight }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fixtures.setRead).toHaveBeenLastCalledWith(null);
  });

  it.each(["qna.reply.created", "audience.event"])(
    "clears an answered spotlight on the %s channel before the fallback poll",
    async (channel) => {
      fixtures.fetch
        .mockResolvedValueOnce({ spotlight })
        .mockResolvedValueOnce({ spotlight: null });
      const socket = mount();
      await vi.advanceTimersByTimeAsync(0);
      expect(fixtures.setRead).toHaveBeenLastCalledWith(expect.objectContaining({ spotlight }));

      socket.emit(channel, { sessionId, type: "qna.reply.created" });
      expect(fixtures.setRead).toHaveBeenLastCalledWith(null);
      await vi.advanceTimersByTimeAsync(50);
      expect(fixtures.fetch).toHaveBeenCalledTimes(2);
      expect(fixtures.setRead).toHaveBeenLastCalledWith(null);
    },
  );
});
