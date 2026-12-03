import type { AuthoringApplyReceiptV1 } from "@openround/contracts";
import type { PresentationRecord } from "@openround/db";

export function presentationAuthoringApplyResult(
  presentation: PresentationRecord,
  input: { jobId: string; mutationId: string },
) {
  const receipt = {
    schemaVersion: 1,
    mutationId: input.mutationId,
    jobId: input.jobId,
    destination: "presentation",
    artifactId: presentation.id,
    draftRevision: presentation.draftRevision,
  } satisfies AuthoringApplyReceiptV1;
  return {
    presentation: {
      ...presentation,
      hasUnpublishedChanges:
        presentation.currentVersionId === null ||
        presentation.publishedDraftRevision !== presentation.draftRevision,
    },
    receipt,
  };
}
