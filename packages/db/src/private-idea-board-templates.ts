import { createHash } from "node:crypto";
import type {
  PrivateIdeaBoardTemplateDraft,
  PrivateIdeaBoardTemplateSettings,
} from "@openround/contracts";
import type { PoolClient } from "pg";
import { stablePlatformJson } from "./platform-service.js";

export function privateIdeaBoardTemplateSettingsDigest(settings: PrivateIdeaBoardTemplateSettings) {
  return createHash("sha256")
    .update(stablePlatformJson(["private-idea-board-template-settings-v1", settings]))
    .digest("hex");
}

export interface PrivateIdeaBoardTemplateScope {
  workspaceId: string;
  actorId: string;
}

export interface PrivateIdeaBoardTemplateSummary {
  id: string;
  title: string;
  description: string;
  createdAt: Date;
}

export interface PrivateIdeaBoardTemplateRecord extends PrivateIdeaBoardTemplateSummary {
  draft: PrivateIdeaBoardTemplateDraft;
}

export interface SavePrivateIdeaBoardTemplateInput extends PrivateIdeaBoardTemplateScope {
  id: string;
  sourceId: string;
  sourceRevision: number;
}

export interface UsePrivateIdeaBoardTemplateInput extends PrivateIdeaBoardTemplateScope {
  id: string;
  requestId: string;
  title: string;
  description: string;
  auditRequestId?: string;
}

const messages = {
  FORBIDDEN: "Your workspace role does not allow this action",
  AUTHORING_UNAVAILABLE: "Idea Board template authoring is unavailable for this workspace",
  POLICY_CHANGED: "Idea Board authoring settings changed. Try again.",
  SOURCE_UNAVAILABLE: "The source Idea Board is unavailable",
  SOURCE_CHANGED: "The source Idea Board changed. Preview current setup before saving.",
  TEMPLATE_UNAVAILABLE: "The private Idea Board template is unavailable",
  TEMPLATE_LIMIT: "Remove a private Idea Board template before saving another",
  IDEMPOTENCY_CONFLICT: "This request was already used for a different template operation",
  IMPORT_TARGET_UNAVAILABLE: "The Idea Board created from this template is unavailable",
};

export class PrivateIdeaBoardTemplateError extends Error {
  constructor(
    readonly code: keyof typeof messages,
    message = messages[code],
  ) {
    super(message);
    this.name = "PrivateIdeaBoardTemplateError";
  }
}

interface TemplateRow {
  id: string;
  draft: PrivateIdeaBoardTemplateDraft | null;
  requestHash: string;
  createdAt: Date;
}

type ActiveTemplateRow = TemplateRow & { draft: PrivateIdeaBoardTemplateDraft };

interface UseReceipt {
  boardId: string;
  requestHash: string;
}

export interface PrivateIdeaBoardTemplateStore {
  list(limit: number): Promise<PrivateIdeaBoardTemplateSummary[]>;
  get(id: string): Promise<TemplateRow | null>;
  insert(row: ActiveTemplateRow): Promise<void>;
  remove(id: string): Promise<boolean>;
  getUse(requestId: string): Promise<UseReceipt | null>;
  recordUse(requestId: string, receipt: UseReceipt): Promise<void>;
}

function templateSummary(
  id: string,
  draft: PrivateIdeaBoardTemplateDraft,
  createdAt: Date,
): PrivateIdeaBoardTemplateSummary {
  return { id, title: draft.title, description: draft.description, createdAt: new Date(createdAt) };
}

export function privateIdeaBoardTemplateRecord(
  id: string,
  draft: PrivateIdeaBoardTemplateDraft,
  createdAt: Date,
): PrivateIdeaBoardTemplateRecord {
  return { ...templateSummary(id, draft, createdAt), draft: structuredClone(draft) };
}

export class MemoryPrivateIdeaBoardTemplates {
  private readonly templates = new Map<string, TemplateRow>();
  private readonly uses = new Map<string, UseReceipt>();

  stage({ workspaceId, actorId }: PrivateIdeaBoardTemplateScope) {
    const prefix = `${workspaceId}:${actorId}:`;
    const changes: Array<() => void> = [];
    const store: PrivateIdeaBoardTemplateStore = {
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

export function postgresPrivateIdeaBoardTemplates(
  client: PoolClient,
  { workspaceId, actorId }: PrivateIdeaBoardTemplateScope,
): PrivateIdeaBoardTemplateStore {
  return {
    list: async (limit) =>
      (
        await client.query<PrivateIdeaBoardTemplateSummary>(
          `SELECT id, draft->>'title' AS title, draft->>'description' AS description, created_at AS "createdAt"
         FROM private_idea_board_templates WHERE workspace_id = $1 AND actor_id = $2 AND draft IS NOT NULL
         ORDER BY created_at DESC, id DESC LIMIT $3`,
          [workspaceId, actorId, limit],
        )
      ).rows,
    get: async (id) =>
      (
        await client.query<TemplateRow>(
          `SELECT id, request_hash AS "requestHash", draft, created_at AS "createdAt"
         FROM private_idea_board_templates WHERE workspace_id = $1 AND actor_id = $2 AND id = $3`,
          [workspaceId, actorId, id],
        )
      ).rows[0] ?? null,
    insert: async (row) => {
      await client.query(
        `INSERT INTO private_idea_board_templates (workspace_id, actor_id, id, request_hash, draft, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [workspaceId, actorId, row.id, row.requestHash, row.draft, row.createdAt],
      );
    },
    remove: async (id) =>
      (
        await client.query(
          `UPDATE private_idea_board_templates SET draft = NULL
         WHERE workspace_id = $1 AND actor_id = $2 AND id = $3 AND draft IS NOT NULL`,
          [workspaceId, actorId, id],
        )
      ).rowCount === 1,
    getUse: async (requestId) =>
      (
        await client.query<UseReceipt>(
          `SELECT board_id AS "boardId", request_hash AS "requestHash" FROM private_idea_board_template_uses
         WHERE workspace_id = $1 AND actor_id = $2 AND request_id = $3`,
          [workspaceId, actorId, requestId],
        )
      ).rows[0] ?? null,
    recordUse: async (requestId, receipt) => {
      await client.query(
        `INSERT INTO private_idea_board_template_uses (workspace_id, actor_id, request_id, request_hash, board_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [workspaceId, actorId, requestId, receipt.requestHash, receipt.boardId],
      );
    },
  };
}
