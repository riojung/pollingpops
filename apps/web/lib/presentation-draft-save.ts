import {
  PresentationDraftMutationSchema,
  PresentationDraftSchema,
  type PresentationDraft,
  type PresentationDraftMutation,
} from "@openround/contracts";
import { ApiClientError, apiFetch } from "./api";

export const presentationDraftVersionUnavailable = "PRESENTATION_DRAFT_VERSION_UNAVAILABLE";

export function createPresentationDraftMutation(
  draft: PresentationDraft,
  expectedRevision: number,
  mutationId: string,
): PresentationDraftMutation {
  // Older APIs only accept version 2 and otherwise strip unknown draft fields.
  return {
    draft,
    expectedRevision,
    mutationId,
    schemaVersion: draft.slideTransitionEffect ? 3 : 2,
  };
}

export async function putPresentationDraft<T>(
  presentationId: string,
  pending: PresentationDraftMutation,
) {
  try {
    return await apiFetch<T>(`/v1/presentations/${presentationId}/draft`, {
      method: "PUT",
      body: JSON.stringify(pending),
    });
  } catch (error) {
    if (
      pending.schemaVersion === 3 &&
      error instanceof ApiClientError &&
      error.status === 400 &&
      error.code === "VALIDATION_ERROR" &&
      error.message === "Schema version: Invalid input: expected 2"
    ) {
      throw new ApiClientError(
        "This server cannot save Slide in yet. Your draft is still on this device. Retry when the server is updated.",
        presentationDraftVersionUnavailable,
        error.status,
      );
    }
    throw error;
  }
}

export interface PresentationSaveOperations<T> {
  revision: () => number;
  savedJson: () => string;
  mutationId: () => string;
  beforeNewAttempt?: () => void;
  persist: (pending: PresentationDraftMutation | null) => Promise<void>;
  send: (pending: PresentationDraftMutation) => Promise<T>;
  accepted: (response: T, pending: PresentationDraftMutation) => void;
  definitiveFailure?: (error: unknown) => boolean;
}

function matchesSaved(candidate: PresentationDraft, savedJson: string) {
  if (JSON.stringify(candidate) === savedJson) return true;
  try {
    return (
      JSON.stringify(PresentationDraftSchema.parse(candidate)) ===
      JSON.stringify(PresentationDraftSchema.parse(JSON.parse(savedJson)))
    );
  } catch {
    return false;
  }
}

/** A transport failure keeps its exact immutable request until the receipt is recovered. */
export class RetainedPresentationSave {
  private attempt: PresentationDraftMutation | null = null;

  get pending(): PresentationDraftMutation | null {
    return this.attempt;
  }

  restore(value: unknown) {
    PresentationDraftMutationSchema.parse(value);
    // Validate without reordering the already attempted envelope's serialized fields.
    this.attempt = structuredClone(value as PresentationDraftMutation);
  }

  clear() {
    this.attempt = null;
  }

  async save<T>(candidate: PresentationDraft, operations: PresentationSaveOperations<T>) {
    if (this.attempt) await this.settle(operations);
    if (matchesSaved(candidate, operations.savedJson())) return;
    operations.beforeNewAttempt?.();
    this.attempt = structuredClone(
      createPresentationDraftMutation(candidate, operations.revision(), operations.mutationId()),
    );
    await this.settle(operations);
  }

  private async settle<T>(operations: PresentationSaveOperations<T>) {
    const pending = this.attempt!;
    await operations.persist(pending);
    let response: T;
    try {
      response = await operations.send(pending);
    } catch (error) {
      if (operations.definitiveFailure?.(error)) {
        this.attempt = null;
        await operations.persist(null).catch(() => undefined);
      }
      throw error;
    }
    // Keep autosave aware of the attempt until its receipt updates the saved revision/JSON.
    // No asynchronous gap may expose an idle coordinator with the previous saved state.
    await operations.persist(null).catch(() => undefined);
    this.attempt = null;
    operations.accepted(response, pending);
  }
}
