import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { startRoomAudio } from "./room-audio";

type RoomAudioStatus = "off" | "starting" | "playing" | "unavailable";

export type RoomAudioControls = {
  status: RoomAudioStatus;
  toggle: () => void;
};

function abortPlayback(playback: RefObject<AbortController | null>) {
  const current = playback.current;
  playback.current = null;
  current?.abort();
}

export function useRoomAudio(available: boolean): RoomAudioControls | undefined {
  const playback = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<RoomAudioStatus>("off");
  const [offline, setOffline] = useState(false);

  useLayoutEffect(() => {
    if (!available) {
      setStatus("off");
      return;
    }
    function goOffline() {
      abortPlayback(playback);
      setStatus("off");
      setOffline(true);
    }
    function goOnline() {
      setOffline(false);
    }
    setOffline(window.navigator.onLine === false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
      abortPlayback(playback);
    };
  }, [available]);

  if (!available || offline) return undefined;

  return {
    status,
    toggle() {
      if (playback.current) {
        abortPlayback(playback);
        setStatus("off");
        return;
      }
      if (window.navigator.onLine === false) return;
      const request = new AbortController();
      playback.current = request;
      setStatus("starting");
      void startRoomAudio(request.signal, () => {
        if (playback.current !== request) return;
        playback.current = null;
        setStatus("off");
      }).then((result) => {
        if (playback.current !== request) return;
        if (result === "started") {
          setStatus("playing");
        } else {
          playback.current = null;
          setStatus(result === "cancelled" ? "off" : "unavailable");
        }
      });
    },
  };
}
