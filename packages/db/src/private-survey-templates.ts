import { createHash } from "node:crypto";
import type { PrivateSurveyTemplateStructure, SurveyDraft } from "@openround/contracts/surveys";
import type { PoolClient } from "pg";
import { stablePlatformJson } from "./platform-service.js";

export function privateSurveyTemplateStructureDigest(structure: PrivateSurveyTemplateStructure) {
  return createHash("sha256")
    .update(stablePlatformJson(["private-survey-template-structure-v1", structure]))
    .digest("hex");
}

export interface PrivateSurveyTemplateScope {
  workspaceId: string;
  actorId: string;
}

export interface PrivateSurveyTemplateSummary {
  id: string;
  title: string;
  description: string;
  questionCount: number;
  createdAt: Date;
}

export interface PrivateSurveyTemplateRecord extends PrivateSurveyTemplateSummary {
  draft: SurveyDraft;
}

export interface SavePrivateSurveyTemplateInput extends PrivateSurveyTemplateScope {
  id: string;
  sourceId: string;
  sourceRevision: number;
}

export interface UsePrivateSurveyTemplateInput extends PrivateSurveyTemplateScope {
  id: string;
  requestId: string;
  title: string;
  description: string;
  auditRequestId?: string;
}

const messages = {
  FORBIDDEN: "Your workspace role does not allow this action",
  AUTHORING_UNAVAILABLE: "Survey template authoring is unavailable for this workspace",
  POLICY_CHANGED: "Survey authoring settings changed. Try again.",
  SOURCE_UNAVAILABLE: "The source Survey is unavailable",
  SOURCE_CHANGED: "The source Survey changed. Preview the current draft before saving.",
  TEMPLATE_UNAVAILABLE: "The private Survey template is unavailable",
  TEMPLATE_LIMIT: "Remove a private Survey template before saving another",
  IDEMPOTENCY_CONFLICT: "This request was already used for a different template operation",
  IMPORT_TARGET_UNAVAILABLE: "The Survey created from this template is unavailable",
};

export class PrivateSurveyTemplateError extends Error {
  constructor(
    readonly code: keyof typeof messages,
    message = messages[code],
  ) {
    super(message);
    this.name = "PrivateSurveyTemplateError";
  }
}

interface TemplateRow {
  id: string;
  draft: SurveyDraft | null;
  requestHash: string;
  createdAt: Date;
}

type ActiveTemplateRow = TemplateRow & { draft: SurveyDraft };

interface UseReceipt {
  surveyId: string;
  requestHash: string;
}

export interface PrivateSurveyTemplateStore {
  list(limit: number): Promise<PrivateSurveyTemplateSummary[]>;
  get(id: string): Promise<TemplateRow | null>;
  insert(row: ActiveTemplateRow): Promise<void>;
  remove(id: string): Promise<boolean>;
  getUse(requestId: string): Promise<UseReceipt | null>;
  recordUse(requestId: string, receipt: UseReceipt): Promise<void>;
}

export function privateSurveyTemplateRecord(
  id: string,
  draft: SurveyDraft,
  createdAt: Date,
): PrivateSurveyTemplateRecord {
  return { ...templateSummary(id, draft, createdAt), draft: structuredClone(draft) };
}

function templateSummary(
  id: string,
  draft: SurveyDraft,
  createdAt: Date,
): PrivateSurveyTemplateSummary {
  return {
    id,
    title: draft.title,
    description: draft.description,
    questionCount: draft.items.length,
    createdAt: new Date(createdAt),
  };
}

export class MemoryPrivateSurveyTemplates {
  private templates = new Map<string, TemplateRow>();
  private uses = new Map<string, UseReceipt>();

  stage({ workspaceId, actorId }: PrivateSurveyTemplateScope) {
    const prefix = `${workspaceId}:${actorId}:`;
    const changes: Array<() => void> = [];
    const store: PrivateSurveyTemplateStore = {
      list: async (limit) =>
        [...this.templates.entries()]
          .flatMap(([key, row]) =>
            key.startsWith(prefix) && row.draft
              ? [templateSummary(row.id, row.draft, row.createdAt)]
              : [],
          )
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime() ||
              right.id.localeCompare(left.id),
          )
          .slice(0, limit),
      get: async (id) => this.templates.get(prefix + id) ?? null,
      insert: async (row) => {
        changes.push(() => this.templates.set(prefix + row.id, row));
      },
      remove: async (id) => {
        const row = this.templates.get(prefix + id);
        if (!row?.draft) return false;
        changes.push(() => this.templates.set(prefix + id, { ...row, draft: null }));
        return true;
      },
      getUse: async (requestId) => this.uses.get(prefix + requestId) ?? null,
      recordUse: async (requestId, receipt) => {
        changes.push(() => this.uses.set(prefix + requestId, receipt));
      },
    };
    return { store, commit: () => changes.forEach((change) => change()) };
  }

  erase(userId: string, ownedWorkspaceIds: ReadonlySet<string>) {
    for (const rows of [this.templates, this.uses]) {
      for (const key of rows.keys()) {
        const [workspaceId, actorId] = key.split(":");
        if (actorId === userId || ownedWorkspaceIds.has(workspaceId!)) rows.delete(key);
      }
    }
  }
}

export function postgresPrivateSurveyTemplates(
  client: PoolClient,
  { workspaceId, actorId }: PrivateSurveyTemplateScope,
): PrivateSurveyTemplateStore {
  return {
    list: async (limit) =>
      (
        await client.query<PrivateSurveyTemplateSummary>(
          `SELECT id, draft->>'title' AS title, draft->>'description' AS description,
           jsonb_array_length(draft->'items') AS "questionCount", created_at AS "createdAt"
         FROM private_survey_templates WHERE workspace_id = $1 AND actor_id = $2 AND draft IS NOT NULL
         ORDER BY created_at DESC, id DESC LIMIT $3`,
          [workspaceId, actorId, limit],
        )
      ).rows,
    get: async (id) =>
      (
        await client.query<TemplateRow>(
          `SELECT id, request_hash AS "requestHash", draft, created_at AS "createdAt"
         FROM private_survey_templates WHERE workspace_id = $1 AND actor_id = $2 AND id = $3`,
          [workspaceId, actorId, id],
        )
      ).rows[0] ?? null,
    insert: async (row) => {
      await client.query(
        `INSERT INTO private_survey_templates (workspace_id, actor_id, id, request_hash, draft, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [workspaceId, actorId, row.id, row.requestHash, row.draft, row.createdAt],
      );
    },
    remove: async (id) =>
      (
        await client.query(
          `UPDATE private_survey_templates SET draft = NULL
         WHERE workspace_id = $1 AND actor_id = $2 AND id = $3 AND draft IS NOT NULL`,
          [workspaceId, actorId, id],
        )
      ).rowCount === 1,
    getUse: async (requestId) =>
      (
        await client.query<UseReceipt>(
          `SELECT survey_id AS "surveyId", request_hash AS "requestHash" FROM private_survey_template_uses
         WHERE workspace_id = $1 AND actor_id = $2 AND request_id = $3`,
          [workspaceId, actorId, requestId],
        )
      ).rows[0] ?? null,
    recordUse: async (requestId, receipt) => {
      await client.query(
        `INSERT INTO private_survey_template_uses (workspace_id, actor_id, request_id, request_hash, survey_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [workspaceId, actorId, requestId, receipt.requestHash, receipt.surveyId],
      );
    },
  };
}
