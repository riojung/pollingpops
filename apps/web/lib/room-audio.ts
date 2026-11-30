const secondsPerBeat = 0.6;
const loopBeats = 24;

// Each note specifies its starting beat, MIDI pitch, duration in beats, and amplitude.
const roomNotes = [
  [0, 50, 3.5, 0.012],
  [0, 66, 1.6, 0.01],
  [1.25, 69, 1.4, 0.012],
  [2.5, 76, 1.3, 0.009],
  [4, 47, 3.5, 0.012],
  [4, 74, 1.8, 0.01],
  [5.5, 69, 1.2, 0.009],
  [6.5, 66, 1.2, 0.009],
  [8, 55, 3.5, 0.011],
  [8, 62, 1.4, 0.01],
  [9.25, 69, 1.4, 0.011],
  [10.5, 71, 1.3, 0.009],
  [12, 57, 3.5, 0.011],
  [12, 64, 1.7, 0.01],
  [13.5, 71, 1.25, 0.011],
  [14.5, 73, 1.3, 0.009],
  [16, 52, 3.5, 0.012],
  [16, 67, 1.5, 0.01],
  [17.25, 71, 1.3, 0.011],
  [18.5, 74, 1.3, 0.009],
  [20, 55, 3.5, 0.011],
  [20, 71, 1.6, 0.01],
  [21.5, 69, 1.7, 0.009],
] as const;

function createRoomAudioBuffer(context: AudioContext) {
  const sampleRate = context.sampleRate;
  const framesPerBeat = secondsPerBeat * sampleRate;
  const attackFrames = 0.035 * sampleRate;
  const buffer = context.createBuffer(1, Math.round(loopBeats * framesPerBeat), sampleRate);
  const samples = buffer.getChannelData(0);

  for (const [beat, pitch, duration, volume] of roomNotes) {
    const start = Math.round(beat * framesPerBeat);
    const length = Math.round(duration * framesPerBeat);
    const frequency = 440 * 2 ** ((pitch - 69) / 12);
    const phasePerFrame = (2 * Math.PI * frequency) / sampleRate;

    for (let frame = 0; frame < length; frame++) {
      const envelope = Math.min(frame / attackFrames, 1) * (1 - frame / length) ** 2;
      const phase = frame * phasePerFrame;
      const tone = Math.sin(phase) + 0.12 * Math.sin(2 * phase);
      const index = start + frame;
      samples[index] = (samples[index] ?? 0) + volume * envelope * tone;
    }
  }

  return buffer;
}

type RoomAudioStartResult = "started" | "cancelled" | "unavailable";

export async function startRoomAudio(
  signal: AbortSignal,
  onStopped: () => void,
): Promise<RoomAudioStartResult> {
  if (typeof window === "undefined" || !window.AudioContext) return "unavailable";
  if (document.hidden || signal.aborted) return "cancelled";

  let context: AudioContext;
  try {
    context = new window.AudioContext();
  } catch {
    return "unavailable";
  }

  return new Promise<RoomAudioStartResult>((resolve) => {
    let source: AudioBufferSourceNode | undefined;
    let started = false;
    let stopped = false;
    // A browser that blocks audio startup can leave resume() pending.
    const activationTimeout = setTimeout(fail, 2000);

    function stop(reason: "cancelled" | "unavailable") {
      if (stopped) return;
      stopped = true;
      clearTimeout(activationTimeout);
      signal.removeEventListener("abort", cancel);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", cancel);
      context.removeEventListener("statechange", onStateChange);
      if (source) {
        source.onended = null;
        source.disconnect();
        if (started && context.state !== "closed") source.stop();
      }
      if (context.state !== "closed") void context.close().catch(() => {});
      if (started) onStopped();
      else resolve(reason);
    }

    function cancel() {
      stop("cancelled");
    }

    function fail() {
      stop(signal.aborted || document.hidden ? "cancelled" : "unavailable");
    }

    function onVisibilityChange() {
      if (document.hidden) cancel();
    }

    function onStateChange() {
      const state = context.state;
      if (state === "closed") fail();
      else if (state === "interrupted" || (started && state !== "running")) cancel();
    }

    function play() {
      if (stopped) return;
      if (signal.aborted || document.hidden) {
        cancel();
        return;
      }
      if (context.state !== "running") {
        fail();
        return;
      }

      try {
        const buffer = createRoomAudioBuffer(context);
        source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(context.destination);
        source.onended = cancel;
        source.start();
        started = true;
        clearTimeout(activationTimeout);
        resolve("started");
      } catch {
        fail();
      }
    }

    signal.addEventListener("abort", cancel, { once: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", cancel);
    context.addEventListener("statechange", onStateChange);

    try {
      if (context.state === "running") play();
      else if (context.state === "suspended") void context.resume().then(play, fail);
      else fail();
    } catch {
      fail();
    }
  });
}
