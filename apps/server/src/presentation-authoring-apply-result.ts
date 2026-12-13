import type { AuthoringApplyReceiptV1 } from "@openround/contracts";
import {
  PresentationArchivedError,
  PresentationCreationError,
  type PresentationDraftMutationIdentity,
  type PresentationRecord,
  type PresentationRepository,
} from "@openround/db";

export async function recoverPresentationAuthoringApply(
  presentations: PresentationRepository,
  identity: PresentationDraftMutationIdentity & { authoringEditorId: string },
  authorize: () => Promise<unknown>,
) {
  try {
    return await presentations.recoverPresentationDraftMutation(identity);
  } catch (error) {
    if (
      !(error instanceof PresentationArchivedError) &&
      !(error instanceof PresentationCreationError && error.code === "UNAUTHORIZED")
    )
      throw error;
    // Preserve the operation's authorization response when access changes during lookup.
    await authorize();
    return null;
  }
}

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
