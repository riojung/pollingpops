import { createHash } from "node:crypto";
import { privateRoundTemplateDraft, type QuizDraft } from "@openround/contracts";
import { RoundImportError } from "./round-imports.js";

export interface PrivateRoundTemplateScope {
  workspaceId: string;
  actorId: string;
}

export interface PrivateRoundTemplateSummary {
  id: string;
  title: string;
  description: string;
  questionCount: number;
  createdAt: Date;
}

export interface PrivateRoundTemplateRecord extends PrivateRoundTemplateSummary {
  draft: QuizDraft;
}

export interface SavePrivateRoundTemplateInput extends PrivateRoundTemplateScope {
  id: string;
  sourceRoundId: string;
  sourceDraftRevision: number;
}

export const PRIVATE_ROUND_TEMPLATE_LIMIT = 100;

const templateErrorMessages = {
  UNAUTHORIZED: "Your workspace role does not allow this action",
  ROUND_CREATION_UNAVAILABLE: "Round authoring is unavailable for this workspace",
  SOURCE_UNAVAILABLE: "The source Round is unavailable",
  SOURCE_CHANGED: "The source Round changed. Preview the current draft before saving.",
  IDEMPOTENCY_CONFLICT: "This template save was already used for a different preview",
  TEMPLATE_UNAVAILABLE: "The private Round template is unavailable",
  TEMPLATE_LIMIT: "Remove a private Round template before saving another",
};

export class PrivateRoundTemplateError extends Error {
  constructor(public readonly code: keyof typeof templateErrorMessages) {
    super(templateErrorMessages[code]);
  }
}

export function privateRoundTemplateAuthorityError(caught: unknown): never {
  if (
    caught instanceof RoundImportError &&
    (caught.code === "UNAUTHORIZED" || caught.code === "ROUND_CREATION_UNAVAILABLE")
  ) {
    throw new PrivateRoundTemplateError(caught.code);
  }
  throw caught;
}

export function privateRoundTemplateKey(
  { workspaceId, actorId }: PrivateRoundTemplateScope,
  id: string,
) {
  return `${workspaceId}:${actorId}:${id.toLowerCase()}`;
}

export function privateRoundTemplateSaveHash(input: SavePrivateRoundTemplateInput) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "private-round-template-v1",
        input.sourceRoundId.toLowerCase(),
        input.sourceDraftRevision,
      ]),
    )
    .digest("hex");
}

export function privateRoundTemplateRecord(
  id: string,
  draft: QuizDraft,
  createdAt: Date,
): PrivateRoundTemplateRecord {
  return {
    id,
    title: draft.title,
    description: draft.description,
    questionCount: draft.questions.length,
    createdAt,
    draft,
  };
}

export function privateRoundTemplateSnapshot(draft: QuizDraft) {
  const snapshot = privateRoundTemplateDraft(draft);
  if (!snapshot.title || !snapshot.questions.length)
    throw new PrivateRoundTemplateError("SOURCE_UNAVAILABLE");
  return snapshot;
}
