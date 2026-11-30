import type { ExperienceThemeSnapshot } from "@openround/contracts";

const cueNotes = {
  advance: [440],
  open: [523.25, 659.25],
  lock: [392],
  reveal: [587.33, 783.99],
  finish: [523.25, 659.25, 783.99],
} as const;

export type LiveSoundCue = keyof typeof cueNotes;

let sharedContext: AudioContext | null = null;
const soundCuesListeners = new Set<() => void>();

export function getSoundCuesStatus() {
  if (typeof window === "undefined" || !window.AudioContext) return "unavailable";
  return sharedContext?.state === "running" ? "ready" : "needs-activation";
}

export function subscribeSoundCues(listener: () => void) {
  soundCuesListeners.add(listener);
  return () => {
    soundCuesListeners.delete(listener);
  };
}

function notifySoundCuesStatus() {
  for (const listener of soundCuesListeners) listener();
}

export async function unlockSoundCues() {
  if (typeof window === "undefined" || !window.AudioContext) return;
  try {
    if (!sharedContext || sharedContext.state === "closed") {
      sharedContext?.removeEventListener("statechange", notifySoundCuesStatus);
      sharedContext = new window.AudioContext();
      sharedContext.addEventListener("statechange", notifySoundCuesStatus);
    }
    if (sharedContext.state !== "running") await sharedContext.resume();
  } catch {
    // Sound is optional and the browser may decline to start it.
  } finally {
    notifySoundCuesStatus();
  }
}

export function playPresenterCue(
  theme: ExperienceThemeSnapshot | null | undefined,
  cue: LiveSoundCue,
) {
  if (!theme?.soundEnabled || theme.soundCue === "none") return;
  const context = getLiveAudioContext();
  if (context) playPresenterMotif(context, theme, cue);
}

export async function playPresenterCueSample(
  theme: ExperienceThemeSnapshot,
  cue: LiveSoundCue,
  signal: AbortSignal,
): Promise<boolean> {
  if (theme.soundCue === "none") return false;
  return playCueSample(signal, (context, close) => playPresenterMotif(context, theme, cue, close));
}

export function playPresentationCueSample(
  cue: LiveSoundCue,
  signal: AbortSignal,
): Promise<boolean> {
  return playCueSample(signal, (context, close) => playPresentationMotif(context, cue, close));
}

async function playCueSample(
  signal: AbortSignal,
  playMotif: (context: AudioContext, onEnded: () => void) => boolean,
): Promise<boolean> {
  if (typeof window === "undefined" || !window.AudioContext || document.hidden || signal.aborted) {
    return false;
  }

  let context: AudioContext;
  try {
    context = new window.AudioContext();
  } catch {
    return false;
  }

  return new Promise<boolean>((resolve) => {
    let closed = false;
    // A browser that blocks audio startup can leave resume() pending.
    const activationTimeout = setTimeout(close, 2000);

    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(activationTimeout);
      signal.removeEventListener("abort", close);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      context.removeEventListener("statechange", onStateChange);
      if (context.state !== "closed") void context.close().catch(() => {});
      resolve(false);
    }

    function onVisibilityChange() {
      if (document.hidden) close();
    }

    function onStateChange() {
      if (context.state !== "running") close();
    }

    function play() {
      if (closed) return;
      if (context.state !== "running" || document.hidden || signal.aborted) {
        close();
        return;
      }
      clearTimeout(activationTimeout);
      context.addEventListener("statechange", onStateChange);
      if (playMotif(context, close)) resolve(true);
      else close();
    }

    signal.addEventListener("abort", close, { once: true });
    document.addEventListener("visibilitychange", onVisibilityChange);

    try {
      if (context.state === "running") play();
      else void context.resume().then(play).catch(close);
    } catch {
      close();
    }
  });
}

function playPresenterMotif(
  context: AudioContext,
  theme: ExperienceThemeSnapshot,
  cue: LiveSoundCue,
  onEnded?: () => void,
) {
  const lively = theme.soundCue === "celebration";
  return playCue(context, cue, lively, lively ? 0.055 : 0.027, onEnded);
}

export function playRoundParticipantCue(
  theme: ExperienceThemeSnapshot | null | undefined,
  cue: LiveSoundCue,
) {
  if (!theme || theme.soundCue === "none") return;
  const context = getLiveAudioContext();
  if (context) playCue(context, cue, theme.soundCue === "celebration", 0.027);
}

export function playPresentationCue(cue: LiveSoundCue) {
  const context = getLiveAudioContext();
  if (context) playPresentationMotif(context, cue);
}

function playPresentationMotif(context: AudioContext, cue: LiveSoundCue, onEnded?: () => void) {
  return playCue(context, cue, false, 0.032, onEnded);
}

function getLiveAudioContext() {
  const context = sharedContext;
  if (
    context?.state === "running" &&
    !document.hidden &&
    document.documentElement.dataset.openroundMuted === "false"
  ) {
    return context;
  }
  return null;
}

function playCue(
  context: AudioContext,
  cue: LiveSoundCue,
  lively: boolean,
  volume: number,
  onEnded?: () => void,
) {
  const now = context.currentTime;
  const notes = cueNotes[cue];
  try {
    for (const [index, frequency] of notes.entries()) {
      const start = now + index * 0.075;
      const end = start + (cue === "lock" ? 0.09 : 0.14);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = lively ? "triangle" : "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
        if (index === notes.length - 1) onEnded?.();
      };
      oscillator.start(start);
      oscillator.stop(end);
    }
    return true;
  } catch {
    // Losing the audio device mid-cue must not interrupt the live display.
    return false;
  }
}
