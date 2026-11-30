import { resolveExperienceTheme } from "@openround/experience";
import { afterEach, describe, expect, it, vi } from "vitest";

const livelyTheme = resolveExperienceTheme({ category: "icebreaker", soundEnabled: true });
const subtleTheme = resolveExperienceTheme({ category: "education", soundEnabled: true });

function fakeAudioContext() {
  const notes: {
    type: string;
    frequency: { value: number };
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }[] = [];
  const createOscillator = vi.fn(() => {
    const note = {
      type: "",
      frequency: { value: 0 },
      start: vi.fn(),
      stop: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      onended: null,
    };
    notes.push(note);
    return note;
  });
  const context = Object.assign(new EventTarget(), {
    state: "suspended",
    currentTime: 2,
    destination: {},
    createOscillator,
    createGain: vi.fn(() => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    resume: vi.fn(async () => {
      context.state = "running";
    }),
    close: vi.fn(async () => {
      context.state = "closed";
    }),
  });
  return { context, notes };
}

function audioBrowser() {
  const first = fakeAudioContext();
  const contexts: ReturnType<typeof fakeAudioContext>[] = [];
  const AudioContext = vi.fn(function () {
    const audio = contexts.length === 0 ? first : fakeAudioContext();
    contexts.push(audio);
    return audio.context;
  });
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { dataset: { openroundMuted: "false", openroundMotion: "reduced" } },
  });
  vi.stubGlobal("window", { AudioContext });
  vi.stubGlobal("document", document);
  return { AudioContext, contexts, document, ...first };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("presenter sound", () => {
  it("reports when the projector needs to activate or resume its browser audio", async () => {
    const { context } = audioBrowser();
    const { getSoundCuesStatus, subscribeSoundCues, unlockSoundCues } = await import("./sound");
    const onChange = vi.fn();
    const unsubscribe = subscribeSoundCues(onChange);
    expect(getSoundCuesStatus()).toBe("needs-activation");
    await unlockSoundCues();
    expect(getSoundCuesStatus()).toBe("ready");
    expect(onChange).toHaveBeenCalledTimes(1);
    context.state = "suspended";
    context.dispatchEvent(new Event("statechange"));
    expect(getSoundCuesStatus()).toBe("needs-activation");
    expect(onChange).toHaveBeenCalledTimes(2);
    unsubscribe();
    context.dispatchEvent(new Event("statechange"));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("waits for sound to be unlocked and honors the room and browser controls", async () => {
    const { AudioContext, context, document, notes } = audioBrowser();
    const { playPresenterCue, unlockSoundCues } = await import("./sound");
    playPresenterCue(livelyTheme, "open");
    expect(AudioContext).not.toHaveBeenCalled();
    await unlockSoundCues();
    playPresenterCue({ ...livelyTheme, soundEnabled: false }, "open");
    playPresenterCue({ ...livelyTheme, soundCue: "none" }, "open");
    document.documentElement.dataset.openroundMuted = "true";
    playPresenterCue(livelyTheme, "lock");
    document.documentElement.dataset.openroundMuted = "false";
    document.hidden = true;
    playPresenterCue(livelyTheme, "reveal");
    document.hidden = false;
    context.state = "suspended";
    playPresenterCue(livelyTheme, "finish");
    expect(notes).toHaveLength(0);
  });

  it("plays short, distinct motifs and keeps reduced motion independent of sound", async () => {
    const { notes } = audioBrowser();
    const { playPresenterCue, unlockSoundCues } = await import("./sound");
    await unlockSoundCues();

    const frequencies = () => notes.splice(0).map((note) => note.frequency.value);
    playPresenterCue(subtleTheme, "open");
    expect(notes.every((note) => note.type === "sine")).toBe(true);
    expect(frequencies()).toEqual([523.25, 659.25]);
    playPresenterCue(livelyTheme, "lock");
    expect(frequencies()).toEqual([392]);
    playPresenterCue(livelyTheme, "reveal");
    expect(frequencies()).toEqual([587.33, 783.99]);
    playPresenterCue(livelyTheme, "finish");
    expect(notes.every((note) => note.type === "triangle")).toBe(true);
    expect(notes[0]?.start).toHaveBeenCalledWith(2);
    expect(notes[2]?.stop.mock.calls[0]?.[0]).toBeLessThan(2.35);
    expect(frequencies()).toEqual([523.25, 659.25, 783.99]);
  });

  it("keeps unsupported or rejected audio silent", async () => {
    const { unlockSoundCues, playPresenterCue } = await import("./sound");
    vi.stubGlobal("window", {});
    await expect(unlockSoundCues()).resolves.toBeUndefined();
    const { context, notes } = audioBrowser();
    context.resume.mockRejectedValueOnce(new Error("Audio permission denied"));
    await expect(unlockSoundCues()).resolves.toBeUndefined();
    playPresenterCue(livelyTheme, "finish");
    expect(notes).toHaveLength(0);
  });

  it("keeps Presentation and Round participant cues under device sound controls", async () => {
    const { notes, document } = audioBrowser();
    const { playPresentationCue, playRoundParticipantCue, unlockSoundCues } =
      await import("./sound");
    const theme = { ...livelyTheme, soundEnabled: false };

    playPresentationCue("advance");
    playRoundParticipantCue(theme, "open");
    expect(notes).toHaveLength(0);
    await unlockSoundCues();
    document.documentElement.dataset.openroundMuted = "true";
    playPresentationCue("reveal");
    playRoundParticipantCue(theme, "open");
    expect(notes).toHaveLength(0);

    document.documentElement.dataset.openroundMuted = "false";
    playRoundParticipantCue({ ...theme, soundCue: "none" }, "finish");
    playPresentationCue("advance");
    playRoundParticipantCue(theme, "open");
    expect(notes.map((note) => [note.type, note.frequency.value])).toEqual([
      ["sine", 440],
      ["triangle", 523.25],
      ["triangle", 659.25],
    ]);
  });

  it("auditions the live Presentation motif with an independent, cancellable context", async () => {
    const { context, contexts, document, notes } = audioBrowser();
    const { getSoundCuesStatus, playPresentationCue, playPresentationCueSample, unlockSoundCues } =
      await import("./sound");
    await unlockSoundCues();
    document.documentElement.dataset.openroundMuted = "true";
    const controller = new AbortController();

    await expect(playPresentationCueSample("reveal", controller.signal)).resolves.toBe(true);
    const sample = contexts[1]!;
    const motif = (audioNotes: typeof notes) =>
      audioNotes.map((note) => [note.type, note.frequency.value]);
    expect(motif(sample.notes)).toEqual([
      ["sine", 587.33],
      ["sine", 783.99],
    ]);
    expect(
      sample.context.createGain.mock.results[0]?.value.gain.exponentialRampToValueAtTime,
    ).toHaveBeenCalledWith(0.032, 2.015);
    playPresentationCue("reveal");
    expect(notes).toHaveLength(0);

    controller.abort();
    expect(sample.context.close).toHaveBeenCalledTimes(1);
    expect(context.close).not.toHaveBeenCalled();
    expect(getSoundCuesStatus()).toBe("ready");
    expect(document.documentElement.dataset.openroundMuted).toBe("true");

    document.documentElement.dataset.openroundMuted = "false";
    playPresentationCue("reveal");
    expect(motif(notes)).toEqual(motif(sample.notes));
    expect(
      context.createGain.mock.results[0]?.value.gain.exponentialRampToValueAtTime,
    ).toHaveBeenCalledWith(0.032, 2.015);
  });

  it("plays an explicit preset sample without opting into live projector sound", async () => {
    const { AudioContext, context, document, notes } = audioBrowser();
    const { getSoundCuesStatus, playPresenterCue, playPresenterCueSample, subscribeSoundCues } =
      await import("./sound");
    const onChange = vi.fn();
    const unsubscribe = subscribeSoundCues(onChange);
    const controller = new AbortController();

    document.documentElement.dataset.openroundMuted = "true";
    await expect(
      playPresenterCueSample({ ...livelyTheme, soundEnabled: false }, "finish", controller.signal),
    ).resolves.toBe(true);
    expect(document.documentElement.dataset.openroundMuted).toBe("true");
    expect(getSoundCuesStatus()).toBe("needs-activation");
    expect(onChange).not.toHaveBeenCalled();

    document.documentElement.dataset.openroundMuted = "false";
    playPresenterCue(livelyTheme, "finish");
    expect(AudioContext).toHaveBeenCalledTimes(1);
    expect(notes.map((note) => [note.type, note.frequency.value])).toEqual([
      ["triangle", 523.25],
      ["triangle", 659.25],
      ["triangle", 783.99],
    ]);
    notes[0]?.onended?.();
    expect(context.close).not.toHaveBeenCalled();
    notes[2]?.onended?.();
    expect(context.close).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(getSoundCuesStatus()).toBe("needs-activation");
    expect(onChange).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("cancels a playing sample without closing or notifying the live audio context", async () => {
    const { context, contexts, notes } = audioBrowser();
    const {
      getSoundCuesStatus,
      playPresenterCue,
      playPresenterCueSample,
      subscribeSoundCues,
      unlockSoundCues,
    } = await import("./sound");
    await unlockSoundCues();
    const onChange = vi.fn();
    const unsubscribe = subscribeSoundCues(onChange);
    const controller = new AbortController();

    await expect(playPresenterCueSample(livelyTheme, "open", controller.signal)).resolves.toBe(
      true,
    );
    const sample = contexts[1];
    expect(sample?.notes).toHaveLength(2);
    expect(notes).toHaveLength(0);
    controller.abort();
    expect(sample?.context.close).toHaveBeenCalledTimes(1);
    expect(context.close).not.toHaveBeenCalled();
    expect(getSoundCuesStatus()).toBe("ready");
    expect(onChange).not.toHaveBeenCalled();

    playPresenterCue(livelyTheme, "open");
    expect(notes).toHaveLength(2);
    unsubscribe();
  });

  it("skips silent presets, already cancelled requests, and hidden documents", async () => {
    const { AudioContext, document } = audioBrowser();
    const { playPresenterCueSample } = await import("./sound");
    const controller = new AbortController();

    await expect(
      playPresenterCueSample({ ...livelyTheme, soundCue: "none" }, "finish", controller.signal),
    ).resolves.toBe(false);
    document.hidden = true;
    await expect(playPresenterCueSample(livelyTheme, "finish", controller.signal)).resolves.toBe(
      false,
    );
    document.hidden = false;
    controller.abort();
    await expect(playPresenterCueSample(livelyTheme, "finish", controller.signal)).resolves.toBe(
      false,
    );
    expect(AudioContext).not.toHaveBeenCalled();
  });

  it("closes the sample context when the browser rejects activation", async () => {
    const { context, notes } = audioBrowser();
    const { playPresenterCueSample } = await import("./sound");
    context.resume.mockRejectedValueOnce(new Error("Audio permission denied"));

    await expect(
      playPresenterCueSample(livelyTheme, "finish", new AbortController().signal),
    ).resolves.toBe(false);
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(notes).toHaveLength(0);
  });

  it("closes the sample context when browser activation stays pending", async () => {
    const { context, notes } = audioBrowser();
    const { playPresenterCueSample } = await import("./sound");
    vi.useFakeTimers();
    context.resume.mockImplementationOnce(() => new Promise(() => {}));

    const sample = playPresenterCueSample(livelyTheme, "finish", new AbortController().signal);
    await vi.runOnlyPendingTimersAsync();
    await expect(sample).resolves.toBe(false);
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(notes).toHaveLength(0);
  });

  it("does not play a pending sample after its request is cancelled", async () => {
    const { context, notes } = audioBrowser();
    const { playPresenterCueSample } = await import("./sound");
    const controller = new AbortController();
    let finishResume!: () => void;
    const resume = new Promise<void>((resolve) => {
      finishResume = resolve;
    });
    context.resume.mockReturnValueOnce(resume);

    const sample = playPresenterCueSample(livelyTheme, "finish", controller.signal);
    controller.abort();
    await expect(sample).resolves.toBe(false);
    expect(context.close).toHaveBeenCalledTimes(1);
    finishResume();
    await resume;
    expect(notes).toHaveLength(0);
  });

  it("closes a playing sample when the document becomes hidden", async () => {
    const { context, document } = audioBrowser();
    const { playPresenterCueSample } = await import("./sound");
    const controller = new AbortController();

    await expect(playPresenterCueSample(livelyTheme, "finish", controller.signal)).resolves.toBe(
      true,
    );
    document.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(context.close).toHaveBeenCalledTimes(1);
  });
});
