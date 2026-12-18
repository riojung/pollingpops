import { createHash } from "node:crypto";
import {
  privateRoundTemplateDraft,
  RoundTemplateSeedStructureSchema,
  roundQuestionProposalLimits,
  type QuizDraft,
  type RoundBriefInputs,
  type RoundTemplateSeedMode,
} from "@openround/contracts";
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

function privateRoundTemplateSeedStructure(questions: QuizDraft["questions"]) {
  if (!questions.length || questions.length > roundQuestionProposalLimits.questions) return null;
  if (new Set(questions.map(({ id }) => id)).size !== questions.length) return null;

  const standalone = questions.every(
    ({ delivery, linkedRecheckQuestionId }) =>
      (delivery ?? "main") === "main" && linkedRecheckQuestionId == null,
  );
  const recheckIndex = standalone ? -1 : questions.length - 1;
  const diagnosticIndex = standalone ? -1 : recheckIndex - 1;
  const recheckId = questions[recheckIndex]?.id;
  const { minChoices, maxChoices, defaultChoices } = roundQuestionProposalLimits;
  const entries = [];
  for (const [index, question] of questions.entries()) {
    if (question.type !== "single_select") return null;
    const { timeLimitSeconds, basePoints, confidence, purpose, choices } = question;
    if (
      choices.length < minChoices ||
      choices.length > maxChoices ||
      (question.delivery ?? "main") !== (index === recheckIndex ? "recheck" : "main") ||
      (question.linkedRecheckQuestionId ?? null) !== (index === diagnosticIndex ? recheckId : null)
    )
      return null;

    entries.push({
      timeLimitSeconds,
      basePoints,
      confidence: confidence ?? "off",
      purpose: purpose ?? (standalone ? "diagnostic" : "practice"),
      ...(standalone && { delivery: "main" }),
      ...(choices.length !== defaultChoices && { choiceCount: choices.length }),
    });
  }
  const structure = RoundTemplateSeedStructureSchema.safeParse(entries);
  return structure.success ? structure.data : null;
}

export function projectPrivateRoundTemplateSeed(
  { workspaceId, actorId }: PrivateRoundTemplateScope,
  { id, mode }: { id: string; mode: RoundTemplateSeedMode },
  draft: QuizDraft,
): NonNullable<RoundBriefInputs["privateTemplate"]> | null {
  const structure =
    mode === "style" ? undefined : privateRoundTemplateSeedStructure(draft.questions);
  if (structure === null) return null;
  const { id: presetId, version: presetVersion } =
    draft.experiencePreset ??
    ({
      id: "focus",
      version: 1,
    } as const);
  const experiencePreset =
    mode === "structure" ? undefined : { id: presetId, version: presetVersion };
  const projection = {
    title: draft.title,
    ...(structure && { structure }),
    ...(experiencePreset && { experiencePreset }),
  };
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "private-round-template-seed-v1",
        workspaceId,
        actorId,
        id,
        mode,
        projection,
      ]),
    )
    .digest("hex");
  return { ref: { id, mode, digest }, ...projection };
}
