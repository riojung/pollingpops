import { afterEach, describe, expect, it, vi } from "vitest";
import { startRoomAudio } from "./room-audio";

function audioBrowser() {
  const source = {
    buffer: null as AudioBuffer | null,
    loop: false,
    onended: null as (() => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const context = Object.assign(new EventTarget(), {
    state: "suspended" as AudioContextState,
    sampleRate: 8000,
    destination: {},
    createBuffer: vi.fn((_channels: number, length: number) => {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    }),
    createBufferSource: vi.fn(() => source),
    resume: vi.fn(async () => {
      context.state = "running";
    }),
    close: vi.fn(async () => {
      context.state = "closed";
    }),
  });
  const AudioContext = vi.fn(function () {
    return context;
  });
  const page = Object.assign(new EventTarget(), { AudioContext });
  const document = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", document);
  return { AudioContext, context, document, page, source };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("lobby room audio", () => {
  it("skips unsupported audio, hidden documents, and cancelled requests", async () => {
    const controller = new AbortController();
    const onStopped = vi.fn();
    vi.stubGlobal("window", {});
    await expect(startRoomAudio(controller.signal, onStopped)).resolves.toBe("unavailable");

    const { AudioContext, document } = audioBrowser();
    document.hidden = true;
    await expect(startRoomAudio(controller.signal, onStopped)).resolves.toBe("cancelled");
    document.hidden = false;
    controller.abort();
    await expect(startRoomAudio(controller.signal, onStopped)).resolves.toBe("cancelled");

    expect(AudioContext).not.toHaveBeenCalled();
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("starts a quiet continuous loop and releases it immediately on abort", async () => {
    vi.useFakeTimers();
    const { context, page, source } = audioBrowser();
    const controller = new AbortController();
    const onStopped = vi.fn();

    const starting = startRoomAudio(controller.signal, onStopped);
    expect(context.resume).toHaveBeenCalledTimes(1);
    await expect(starting).resolves.toBe("started");
    expect(context.createBufferSource).toHaveBeenCalledTimes(1);
    expect(source.loop).toBe(true);
    expect(source.start).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    const samples = source.buffer!.getChannelData(0);
    const peak = samples.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample)), 0);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(0.05);
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(0);

    controller.abort();
    page.dispatchEvent(new Event("pagehide"));
    expect(source.disconnect).toHaveBeenCalledTimes(1);
    expect(source.stop).toHaveBeenCalledTimes(1);
    expect(source.onended).toBeNull();
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it.each(["visibilitychange", "pagehide"] as const)(
    "stops on %s and stays silent after returning to the page",
    async (event) => {
      const { context, document, page, source } = audioBrowser();
      const controller = new AbortController();
      const onStopped = vi.fn();

      await expect(startRoomAudio(controller.signal, onStopped)).resolves.toBe("started");
      if (event === "visibilitychange") {
        document.dispatchEvent(new Event(event));
        expect(source.disconnect).not.toHaveBeenCalled();
        document.hidden = true;
        document.dispatchEvent(new Event(event));
      } else {
        page.dispatchEvent(new Event(event));
      }
      expect(source.disconnect).toHaveBeenCalledTimes(1);
      expect(context.close).toHaveBeenCalledTimes(1);

      document.hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      page.dispatchEvent(new Event("pageshow"));
      controller.abort();
      expect(source.start).toHaveBeenCalledTimes(1);
      expect(onStopped).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["suspended", "interrupted", "closed"] as const)(
    "releases playback when the audio context becomes %s",
    async (state) => {
      const { context, source } = audioBrowser();
      const onStopped = vi.fn();
      await expect(startRoomAudio(new AbortController().signal, onStopped)).resolves.toBe(
        "started",
      );

      context.state = state;
      context.dispatchEvent(new Event("statechange"));
      expect(source.disconnect).toHaveBeenCalledTimes(1);
      expect(context.close).toHaveBeenCalledTimes(state === "closed" ? 0 : 1);
      expect(onStopped).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["timeout", "abort", "visibilitychange", "pagehide"] as const)(
    "ignores any late audio activation after %s",
    async (stopReason) => {
      vi.useFakeTimers();
      const { context, document, page, source } = audioBrowser();
      const controller = new AbortController();
      const onStopped = vi.fn();
      let completeResume!: () => void;
      context.resume.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          completeResume = resolve;
        }),
      );

      const starting = startRoomAudio(controller.signal, onStopped);
      if (stopReason === "timeout") {
        await vi.advanceTimersByTimeAsync(2000);
      } else if (stopReason === "abort") {
        controller.abort();
      } else if (stopReason === "visibilitychange") {
        document.hidden = true;
        document.dispatchEvent(new Event("visibilitychange"));
      } else {
        page.dispatchEvent(new Event("pagehide"));
      }
      await expect(starting).resolves.toBe(stopReason === "timeout" ? "unavailable" : "cancelled");
      expect(context.close).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);

      document.hidden = false;
      context.state = "running";
      completeResume();
      await Promise.resolve();
      expect(source.start).not.toHaveBeenCalled();
      expect(onStopped).not.toHaveBeenCalled();
    },
  );

  it("releases the context when the browser denies audio activation", async () => {
    const { context, source } = audioBrowser();
    context.resume.mockRejectedValueOnce(new Error("Audio permission denied"));
    const onStopped = vi.fn();

    await expect(startRoomAudio(new AbortController().signal, onStopped)).resolves.toBe(
      "unavailable",
    );
    expect(source.start).not.toHaveBeenCalled();
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("disconnects the audio graph when the source fails to start", async () => {
    const { context, source } = audioBrowser();
    source.start.mockImplementationOnce(() => {
      throw new Error("Playback failed");
    });
    const onStopped = vi.fn();

    await expect(startRoomAudio(new AbortController().signal, onStopped)).resolves.toBe(
      "unavailable",
    );
    expect(source.disconnect).toHaveBeenCalledTimes(1);
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("notifies the controller if the looping source ends unexpectedly", async () => {
    const { context, source } = audioBrowser();
    context.state = "running";
    const onStopped = vi.fn();
    await expect(startRoomAudio(new AbortController().signal, onStopped)).resolves.toBe("started");
    expect(context.resume).not.toHaveBeenCalled();

    source.onended?.();
    expect(source.disconnect).toHaveBeenCalledTimes(1);
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenCalledTimes(1);
  });
});
