import type { PresentationSessionPhase } from "@openround/contracts";
import type { LiveSoundCue } from "./sound";

type CueSnapshot = {
  sessionId: string;
  seq: number;
  revision: number;
  phase: PresentationSessionPhase;
  currentBlock: { id: string } | null;
};

export function presentationLiveCueFor(
  previous: CueSnapshot | null,
  next: CueSnapshot,
): LiveSoundCue | undefined {
  if (
    !previous ||
    previous.sessionId !== next.sessionId ||
    next.seq <= previous.seq ||
    next.revision < previous.revision
  )
    return;

  if (next.phase === "finished" && previous.phase !== "finished") return "finish";
  if (!next.currentBlock) return;

  const changedBlock = next.currentBlock.id !== previous.currentBlock?.id;
  if (next.phase === "question_open" && (changedBlock || previous.phase === "content"))
    return "open";
  if (next.phase === "question_reveal" && !changedBlock && previous.phase === "question_open")
    return "reveal";
  if (next.phase === "content" && changedBlock) return "advance";
}
