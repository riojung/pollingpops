import type { PresentationSessionPhase } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import { presentationLiveCueFor } from "./presentation-live-cues";

function snapshot(phase: PresentationSessionPhase, seq: number, blockId?: string) {
  return {
    sessionId: "presentation",
    phase,
    seq,
    revision: seq,
    currentBlock: blockId ? { id: blockId } : null,
  };
}

describe("Presentation sound cues", () => {
  it("plays for changed slides, opened questions, reveals and completion", () => {
    const lobby = snapshot("lobby", 1);
    const slide = snapshot("content", 2, "slide");
    const open = snapshot("question_open", 3, "question");
    const revealed = snapshot("question_reveal", 4, "question");
    expect(presentationLiveCueFor(lobby, slide)).toBe("advance");
    expect(presentationLiveCueFor(slide, open)).toBe("open");
    expect(presentationLiveCueFor(open, revealed)).toBe("reveal");
    expect(presentationLiveCueFor(revealed, snapshot("finished", 5))).toBe("finish");
  });

  it("ignores first paint, duplicate or stale snapshots, and updates within the same phase", () => {
    const open = snapshot("question_open", 3, "question");
    const revealed = snapshot("question_reveal", 4, "question");
    expect(presentationLiveCueFor(null, open)).toBeUndefined();
    expect(presentationLiveCueFor(open, open)).toBeUndefined();
    expect(presentationLiveCueFor(open, snapshot("question_open", 4, "question"))).toBeUndefined();
    expect(presentationLiveCueFor(open, { ...revealed, revision: 2 })).toBeUndefined();
    expect(presentationLiveCueFor(open, { ...revealed, sessionId: "other" })).toBeUndefined();
    expect(
      presentationLiveCueFor(revealed, snapshot("question_reveal", 6, "question")),
    ).toBeUndefined();
  });
});
