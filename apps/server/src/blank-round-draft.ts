import { randomUUID } from "node:crypto";
import type { CreatorContext, QuizRecord } from "@openround/db";
import { cleanPlainText } from "./security.js";

export function blankRoundDraft(
  creator: CreatorContext,
  { title, description }: { title: string; description: string },
): QuizRecord {
  const now = new Date();
  return {
    id: randomUUID(),
    workspaceId: creator.workspaceId,
    title: cleanPlainText(title, 160),
    description: cleanPlainText(description, 1_000),
    status: "draft",
    draft: {
      title,
      description,
      questions: [],
      category: "general",
      experiencePreset: { id: "pops", version: 1 },
    },
    draftSchemaVersion: 1,
    lastEditedBy: creator.userId,
    currentVersionId: null,
    folderId: null,
    tags: [],
    createdAt: now,
    updatedAt: now,
  };
}
