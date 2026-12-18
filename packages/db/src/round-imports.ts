import { createHash } from "node:crypto";
import type { AuditInput } from "./types.js";

/** The source and preview stay in the caller; durable receipts retain only compact digests. */
export interface RoundImportIdentity {
  workspaceId: string;
  actorId: string;
  idempotencyKey: string;
  requestHash: string;
}

export interface RoundBriefProposalImport {
  jobId: string;
  sessionId: string;
  proposalRevision: string;
  featurePolicyRevision?: number;
}

export interface RoundImportOptions {
  requireActiveOrganization?: boolean;
  audit?: AuditInput;
  roundBriefProposal?: RoundBriefProposalImport;
  privateRoundTemplateId?: string;
}

const roundImportErrorMessages = {
  UNAUTHORIZED: "Your workspace role does not allow this action",
  IDEMPOTENCY_CONFLICT: "This import request key was already used with different content",
  IMPORT_TARGET_UNAVAILABLE:
    "The imported Round was archived or deleted. Start a new import to create another draft.",
  ROUND_CREATION_UNAVAILABLE: "Round draft creation is unavailable for this workspace",
  ROUND_PROPOSAL_UNAVAILABLE: "The reviewed Round question proposal is no longer available",
  ROUND_PROPOSAL_PAUSED: "Round question proposal Apply is paused",
  ROUND_PROPOSAL_ACCESS_DENIED:
    "The reviewed Round question proposal is unavailable for this workspace",
  ROUND_EXPERIENCE_UNAVAILABLE: "Round Experiences are unavailable for this workspace",
  ROUND_QUESTION_IMAGE_UNAVAILABLE:
    "A question image is unavailable. Remove it or upload a replacement.",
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
