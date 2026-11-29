import type { SessionSnapshot } from "@openround/contracts";

export function presenterResponseDistribution(snapshot: SessionSnapshot | null) {
  const question = snapshot?.question;
  if (
    snapshot?.uxBeta === true ||
    question?.type === "ranking" ||
    (question?.type === "poll" && (question.maxSelections ?? 1) > 1)
  ) {
    return snapshot?.responseDistribution;
  }
}
