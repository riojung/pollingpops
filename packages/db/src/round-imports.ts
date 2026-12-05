import { createHash } from "node:crypto";

/** The source and preview stay in the caller; durable receipts retain only compact digests. */
export interface RoundImportIdentity {
  workspaceId: string;
  actorId: string;
  idempotencyKey: string;
  requestHash: string;
}

const roundImportErrorMessages = {
  UNAUTHORIZED: "Your workspace role does not allow this action",
  IDEMPOTENCY_CONFLICT: "This import request key was already used with different content",
  IMPORT_TARGET_UNAVAILABLE:
    "The imported Round was archived or deleted. Start a new import to create another draft.",
  ROUND_CREATION_UNAVAILABLE: "Round draft creation is unavailable for this workspace",
};

export class RoundImportError extends Error {
  constructor(public readonly code: keyof typeof roundImportErrorMessages) {
    super(roundImportErrorMessages[code]);
  }
}

export function roundImportActorHash(actorId: string) {
  return createHash("sha256")
    .update(`round-import-actor-v1:${actorId.toLowerCase()}`)
    .digest("hex");
}

export function roundImportKey(input: RoundImportIdentity) {
  return `${input.workspaceId}:${roundImportActorHash(input.actorId)}:${input.idempotencyKey}`;
}
