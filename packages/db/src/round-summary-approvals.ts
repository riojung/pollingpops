import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  MemoryRepository,
  type MemoryRepositoryLifecycleContext,
  type MemoryRepositoryLifecycleExtension,
} from "./memory.js";
import { getMemoryPlatformRepository } from "./platform-memory.js";
import {
  lockPostgresPlatformScope,
  PostgresPlatformStore,
  tryLockPostgresPlatformScopeShared,
} from "./platform-postgres.js";
import { PlatformService } from "./platform-service.js";
import type {
  LicenseUnit,
  OrganizationRecord,
  OrganizationWorkspaceRecord,
} from "./platform-types.js";
import { PostgresRepository } from "./postgres.js";
import type { Repository } from "./types.js";

export type RoundSummaryDraftSelection = {
  observations: string[];
  nextSteps: { evidenceId: string; action: "review_and_recheck" }[];
};

type RoundSummarySessionScope = {
  workspaceId: string;
  actorId: string;
  sessionId: string;
  now: Date;
};

type RoundSummaryReportBinding = {
  quizVersionId: string;
  reportId: string;
  reportRevision: string;
};

type RoundSummaryReportSource = RoundSummaryReportBinding & { retentionExpiresAt: Date };

type RoundSummaryApprovalOptions = { communityMode?: boolean };

export type RoundSummaryApprovalScope = RoundSummarySessionScope & { approvalId: string };

export type SaveRoundSummaryApprovalInput = RoundSummarySessionScope &
  RoundSummaryReportBinding & {
    disclosureRevision: number;
    evidenceRevision: string;
    evidenceIds: string[];
    expiresAt: Date;
  };

export type RoundSummaryApprovalRecord = Omit<SaveRoundSummaryApprovalInput, "now"> & {
  id: string;
  createdAt: Date;
  draft: { selection: RoundSummaryDraftSelection; savedAt: Date } | null;
};

type RoundSummaryDraftResult = {
  status: "saved" | "conflict";
  approval: RoundSummaryApprovalRecord;
};

function resultExpiry(result: RoundSummaryApprovalRecord | RoundSummaryDraftResult) {
  return "approval" in result ? result.approval.expiresAt : result.expiresAt;
}

export interface RoundSummaryApprovalRepository {
  saveApproval(input: SaveRoundSummaryApprovalInput): Promise<RoundSummaryApprovalRecord | null>;
  getApproval(scope: RoundSummaryApprovalScope): Promise<RoundSummaryApprovalRecord | null>;
  saveDraft(
    scope: RoundSummaryApprovalScope,
    selection: RoundSummaryDraftSelection,
  ): Promise<RoundSummaryDraftResult | null>;
}

const evidenceIdPattern = /^(initial-accuracy|(question|recovery)-[1-9][0-9]{0,2})$/;
const evidenceRevisionPattern = /^[0-9a-f]{64}$/;
const reviewAndRecheck = "review_and_recheck" as const;
const approvalExtension = "round-summary-approvals";

function validApprovalInput(input: SaveRoundSummaryApprovalInput) {
  return (
    Number.isFinite(input.now.getTime()) &&
    Number.isFinite(input.expiresAt.getTime()) &&
    input.expiresAt > input.now &&
    Number.isInteger(input.disclosureRevision) &&
    input.disclosureRevision > 0 &&
    input.disclosureRevision <= 2_147_483_647 &&
    evidenceRevisionPattern.test(input.evidenceRevision) &&
    input.evidenceIds.length >= 1 &&
    input.evidenceIds.length <= 12 &&
    input.evidenceIds.every((id) => evidenceIdPattern.test(id)) &&
    new Set(input.evidenceIds).size === input.evidenceIds.length
  );
}

function equalIds(left: string[], right: string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function matchesReport(expected: RoundSummaryReportBinding, current: RoundSummaryReportBinding) {
  return (
    expected.quizVersionId === current.quizVersionId &&
    expected.reportId === current.reportId &&
    expected.reportRevision === current.reportRevision
  );
}

function matchesApproval(
  input: SaveRoundSummaryApprovalInput,
  approval: RoundSummaryApprovalRecord,
  source: RoundSummaryReportSource,
) {
  return (
    matchesReport(input, approval) &&
    approval.expiresAt <= source.retentionExpiresAt &&
    input.disclosureRevision === approval.disclosureRevision &&
    equalIds(input.evidenceIds, approval.evidenceIds)
  );
}

function copySelection(selection: RoundSummaryDraftSelection): RoundSummaryDraftSelection {
  return {
    observations: [...selection.observations],
    nextSteps: selection.nextSteps.map(({ evidenceId, action }) => ({ evidenceId, action })),
  };
}

function validDraftSelection(
  selection: RoundSummaryDraftSelection,
  approval: RoundSummaryApprovalRecord,
) {
  const observed = new Set(selection.observations);
  return (
    selection.observations.length >= 1 &&
    selection.observations.length <= 3 &&
    observed.size === selection.observations.length &&
    selection.observations.every((id) => approval.evidenceIds.includes(id)) &&
    selection.nextSteps.length <= 2 &&
    new Set(selection.nextSteps.map(({ evidenceId }) => evidenceId)).size ===
      selection.nextSteps.length &&
    selection.nextSteps.every(
      ({ evidenceId, action }) => observed.has(evidenceId) && action === reviewAndRecheck,
    )
  );
}

function draftResult(
  approval: RoundSummaryApprovalRecord,
  selection: RoundSummaryDraftSelection,
): RoundSummaryDraftResult | null {
  if (!approval.draft) return null;
  const saved = approval.draft.selection;
  const same =
    equalIds(saved.observations, selection.observations) &&
    saved.nextSteps.length === selection.nextSteps.length &&
    saved.nextSteps.every(
      ({ evidenceId, action }, i) =>
        evidenceId === selection.nextSteps[i]?.evidenceId &&
        action === selection.nextSteps[i]?.action,
    );
  return { status: same ? "saved" : "conflict", approval };
}

class MemoryRoundSummaryApprovals implements MemoryRepositoryLifecycleExtension {
  private readonly approvals = new Map<string, RoundSummaryApprovalRecord>();

  constructor(private readonly repository: MemoryRepository) {}

  private withSource<T>(
    scope: RoundSummarySessionScope,
    communityMode: boolean,
    work: (source: RoundSummaryReportSource, now: Date) => T,
  ) {
    const { workspaceId, actorId, sessionId } = scope;
    const platform = getMemoryPlatformRepository(this.repository);
    const { memoryStore } = platform;
    return memoryStore.read(() => {
      const now = new Date(Math.max(Date.now(), scope.now.getTime()));
      const actor = this.repository.users.get(actorId);
      const member = this.repository.workspaceMembers.get(`${workspaceId}:${actorId}`);
      if (
        !actor ||
        actor.deletedAt ||
        (member?.role !== "owner" && member?.role !== "editor") ||
        this.repository.workspaceMediaDeletionClaims.has(workspaceId) ||
        this.repository.workspaceMediaDeletionJobs.has(workspaceId)
      ) {
        return null;
      }
      const workspace = memoryStore.getSync<OrganizationWorkspaceRecord>("workspace", workspaceId);
      const organization =
        workspace &&
        memoryStore.getSync<OrganizationRecord>("organization", workspace.organizationId);
      if (workspace?.status !== "active" || organization?.status !== "active") return null;
      if (
        !communityMode &&
        organization.licenseUnit === "user" &&
        !platform.workspaceHasLicenseSync(organization, workspaceId, now)
      ) {
        return null;
      }
      const source = this.repository.getRoundSummaryApprovalSource(workspaceId, sessionId, now);
      // Keep the authorized source read and the record mutation in the same synchronous callback.
      return source ? work(source, now) : null;
    });
  }

  async saveApproval(input: SaveRoundSummaryApprovalInput, communityMode: boolean) {
    if (!validApprovalInput(input)) return null;
    const snapshot = structuredClone(input);
    return this.withSource(snapshot, communityMode, (source, now) => {
      if (snapshot.expiresAt <= now || !matchesReport(snapshot, source)) return null;
      const prior = [...this.approvals.values()].find(
        (approval) =>
          approval.workspaceId === snapshot.workspaceId &&
          approval.actorId === snapshot.actorId &&
          approval.sessionId === snapshot.sessionId &&
          approval.evidenceRevision === snapshot.evidenceRevision,
      );
      if (prior)
        return prior.expiresAt > now && matchesApproval(snapshot, prior, source)
          ? structuredClone(prior)
          : null;
      const approval: RoundSummaryApprovalRecord = {
        id: randomUUID(),
        workspaceId: snapshot.workspaceId,
        actorId: snapshot.actorId,
        sessionId: snapshot.sessionId,
        quizVersionId: snapshot.quizVersionId,
        reportId: snapshot.reportId,
        reportRevision: snapshot.reportRevision,
        disclosureRevision: snapshot.disclosureRevision,
        evidenceRevision: snapshot.evidenceRevision,
        evidenceIds: snapshot.evidenceIds,
        createdAt: now,
        expiresAt: new Date(
          Math.min(snapshot.expiresAt.getTime(), source.retentionExpiresAt.getTime()),
        ),
        draft: null,
      };
      this.approvals.set(approval.id, approval);
      return structuredClone(approval);
    });
  }

  private activeApproval(
    scope: RoundSummaryApprovalScope,
    source: RoundSummaryReportSource,
    now: Date,
  ) {
    const approval = this.approvals.get(scope.approvalId);
    return approval &&
      approval.workspaceId === scope.workspaceId &&
      approval.actorId === scope.actorId &&
      approval.sessionId === scope.sessionId &&
      approval.expiresAt > now &&
      approval.expiresAt <= source.retentionExpiresAt &&
      matchesReport(approval, source)
      ? approval
      : null;
  }

  getApproval(scope: RoundSummaryApprovalScope, communityMode: boolean) {
    const snapshot = structuredClone(scope);
    return this.withSource(snapshot, communityMode, (source, now) => {
      const approval = this.activeApproval(snapshot, source, now);
      return approval ? structuredClone(approval) : null;
    });
  }

  saveDraft(
    scope: RoundSummaryApprovalScope,
    selection: RoundSummaryDraftSelection,
    communityMode: boolean,
  ) {
    const snapshot = structuredClone(scope);
    const proposed = copySelection(selection);
    return this.withSource(snapshot, communityMode, (source, now) => {
      const approval = this.activeApproval(snapshot, source, now);
      if (!approval || now < approval.createdAt || !validDraftSelection(proposed, approval))
        return null;
      approval.draft ??= { selection: proposed, savedAt: now };
      return draftResult(structuredClone(approval), proposed);
    });
  }

  private deleteApprovals(matches: (approval: RoundSummaryApprovalRecord) => boolean) {
    for (const [id, approval] of this.approvals) if (matches(approval)) this.approvals.delete(id);
  }

  deleteSessionSummarySource(workspaceId: string, kind: string, sessionId: string) {
    if (kind === "round")
      this.deleteApprovals((a) => a.workspaceId === workspaceId && a.sessionId === sessionId);
  }

  deleteRoundSummaryApprovalsForMember(workspaceId: string, actorId: string) {
    const removed: RoundSummaryApprovalRecord[] = [];
    this.deleteApprovals((approval) => {
      if (approval.workspaceId !== workspaceId || approval.actorId !== actorId) return false;
      removed.push(approval);
      return true;
    });
    return () => {
      for (const approval of removed) this.approvals.set(approval.id, approval);
    };
  }

  exportAccount() {
    return {};
  }

  deleteAccount({ userId, ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    this.deleteApprovals((a) => a.actorId === userId || ownedWorkspaceIds.has(a.workspaceId));
  }

  purgeExpired(now: Date) {
    this.deleteApprovals((a) => a.expiresAt <= now);
    return [];
  }
}

type ApprovalRow = {
  id: string;
  workspace_id: string;
  actor_id: string;
  session_id: string;
  quiz_version_id: string;
  report_id: string;
  report_revision: string;
  disclosure_revision: number;
  evidence_revision: string;
  evidence_ids: string[];
  expires_at: Date;
  created_at: Date;
  draft_observations: string[] | null;
  draft_next_step_ids: string[] | null;
  draft_saved_at: Date | null;
};

function mapApproval(row: ApprovalRow): RoundSummaryApprovalRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    actorId: row.actor_id,
    sessionId: row.session_id,
    quizVersionId: row.quiz_version_id,
    reportId: row.report_id,
    reportRevision: row.report_revision,
    disclosureRevision: row.disclosure_revision,
    evidenceRevision: row.evidence_revision,
    evidenceIds: row.evidence_ids,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    draft:
      row.draft_saved_at && row.draft_observations && row.draft_next_step_ids
        ? {
            selection: {
              observations: row.draft_observations,
              nextSteps: row.draft_next_step_ids.map((evidenceId) => ({
                evidenceId,
                action: reviewAndRecheck,
              })),
            },
            savedAt: row.draft_saved_at,
          }
        : null,
  };
}

class PostgresRoundSummaryApprovals implements RoundSummaryApprovalRepository {
  constructor(
    private readonly repository: PostgresRepository,
    private readonly communityMode: boolean,
  ) {}

  private async withSource<T extends RoundSummaryApprovalRecord | RoundSummaryDraftResult>(
    scope: RoundSummarySessionScope,
    work: (client: PoolClient, source: RoundSummaryReportSource, now: Date) => Promise<T | null>,
  ): Promise<T | null> {
    if (!Number.isFinite(scope.now.getTime())) return null;
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const scoped = await client.query<{ relation: string | null }>(
        `SELECT to_regclass('public.round_summary_approvals') AS relation,
                set_config('app.workspace_id', $1, true),
                set_config('app.round_summary_actor_id', $2, true)`,
        [scope.workspaceId, scope.actorId],
      );
      const source = scoped.rows[0]?.relation ? await this.lockSource(client, scope) : null;
      if (!source) {
        await client.query("ROLLBACK");
        return null;
      }
      const now = await this.wallTime(client, scope.now);
      if (
        source.retentionExpiresAt <= now ||
        !(await this.hasWriterLicense(client, source, scope, now))
      ) {
        await client.query("ROLLBACK");
        return null;
      }
      const result = await work(client, source, now);
      if (result) {
        // An UPDATE or unique-index conflict can wait after the statement has checked expiry.
        // Roll back a write or withhold a replay if its deadline passed during the wait.
        const current = await this.wallTime(client, scope.now);
        if (
          resultExpiry(result) <= current ||
          !(await this.hasWriterLicense(client, source, scope, current))
        ) {
          await client.query("ROLLBACK");
          return null;
        }
      }
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async wallTime(client: PoolClient, requestedAt: Date) {
    const clock = await client.query<{ now: Date }>(
      "SELECT greatest($1::timestamptz, clock_timestamp()) AS now",
      [requestedAt],
    );
    return clock.rows[0]!.now;
  }

  private async hasWriterLicense(
    client: PoolClient,
    source: { requiresWriterLicense: boolean },
    scope: RoundSummarySessionScope,
    now: Date,
  ) {
    return (
      !source.requiresWriterLicense ||
      new PlatformService(new PostgresPlatformStore(null, client)).workspaceHasLicense(
        scope.workspaceId,
        now,
      )
    );
  }

  private async lockSource(
    client: PoolClient,
    { workspaceId, actorId, sessionId, now }: RoundSummarySessionScope,
  ) {
    // Users have system-only RLS. Hold the exact identity row while using ordinary scope elsewhere.
    await client.query("SELECT set_config('app.system_access', 'on', true)");
    const actor = await client.query(
      "SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR SHARE",
      [actorId],
    );
    await client.query("SELECT set_config('app.system_access', '', true)");
    if (!actor.rowCount) return null;
    // Ownership transfer locks workspace scope and then mutates membership before the workspace row.
    await lockPostgresPlatformScope(client, `workspace:${workspaceId}`, "shared");
    const workspace = await client.query<{ organization_id: string }>(
      `SELECT organization_id FROM workspaces
       WHERE id=$1 AND platform_status='active' AND deletion_started_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM workspace_media_deletion_jobs job WHERE job.workspace_id=$1)
       FOR SHARE`,
      [workspaceId],
    );
    if (!workspace.rows[0]) return null;
    const organizationId = workspace.rows[0].organization_id;
    // Organization writers can acquire workspace rows after this advisory lock.
    // Avoid waiting on their advisory or row locks while holding the workspace row.
    if (!(await tryLockPostgresPlatformScopeShared(client, `org:${organizationId}`))) return null;
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    const organization = await client.query<{ license_unit: LicenseUnit }>(
      "SELECT license_unit FROM organizations WHERE id=$1 AND status='active' FOR SHARE",
      [organizationId],
    );
    if (!organization.rows[0]) return null;
    const requiresWriterLicense =
      !this.communityMode && organization.rows[0].license_unit === "user";
    const member = await client.query(
      `SELECT user_id FROM workspace_members
       WHERE workspace_id=$1 AND user_id=$2 AND role IN ('owner', 'editor') FOR SHARE`,
      [workspaceId, actorId],
    );
    if (!member.rowCount) return null;
    const session = await client.query<{ quiz_version_id: string; retention_expires_at: Date }>(
      `SELECT session.quiz_version_id, session.retention_expires_at
       FROM game_sessions session
       JOIN quiz_versions version ON version.id=session.quiz_version_id
                                AND version.workspace_id=session.workspace_id
       WHERE session.workspace_id=$1 AND session.id=$2 AND session.state='finished'
         AND session.deleted_at IS NULL AND session.retention_expires_at>$3
       FOR SHARE OF session, version`,
      [workspaceId, sessionId, now],
    );
    if (!session.rows[0]) return null;
    const report = await client.query<{ id: string; revision: string }>(
      `SELECT id, coalesce(evidence_revision, id) AS revision
       FROM reports WHERE workspace_id=$1 AND session_id=$2 AND status='ready'
         AND generated_at IS NOT NULL FOR SHARE`,
      [workspaceId, sessionId],
    );
    if (!report.rows[0]) return null;
    return {
      quizVersionId: session.rows[0].quiz_version_id,
      reportId: report.rows[0].id,
      reportRevision: report.rows[0].revision,
      retentionExpiresAt: session.rows[0].retention_expires_at,
      requiresWriterLicense,
    };
  }

  async saveApproval(input: SaveRoundSummaryApprovalInput) {
    if (!validApprovalInput(input)) return null;
    const snapshot = structuredClone(input);
    return this.withSource(snapshot, async (client, source, now) => {
      if (snapshot.expiresAt <= now || !matchesReport(snapshot, source)) return null;
      const { workspaceId, actorId, sessionId, evidenceRevision } = snapshot;
      const expiresAt = new Date(
        Math.min(snapshot.expiresAt.getTime(), source.retentionExpiresAt.getTime()),
      );
      const inserted = await client.query<ApprovalRow>(
        `INSERT INTO round_summary_approvals
           (id, workspace_id, actor_id, session_id, quiz_version_id, report_id, report_revision,
            disclosure_revision, evidence_revision, evidence_ids, created_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (workspace_id, actor_id, session_id, evidence_revision) DO NOTHING
         RETURNING *`,
        [
          randomUUID(),
          workspaceId,
          actorId,
          sessionId,
          snapshot.quizVersionId,
          snapshot.reportId,
          snapshot.reportRevision,
          snapshot.disclosureRevision,
          evidenceRevision,
          snapshot.evidenceIds,
          now,
          expiresAt,
        ],
      );
      if (inserted.rows[0]) return mapApproval(inserted.rows[0]);
      // The insert can wait on another transaction. A fresh statement sees the committed winner.
      const existing = await client.query<ApprovalRow>(
        `SELECT * FROM round_summary_approvals
         WHERE workspace_id=$1 AND actor_id=$2 AND session_id=$3 AND evidence_revision=$4
           AND expires_at>greatest($5::timestamptz, clock_timestamp())`,
        [workspaceId, actorId, sessionId, evidenceRevision, now],
      );
      const approval = existing.rows[0] && mapApproval(existing.rows[0]);
      return approval && matchesApproval(snapshot, approval, source) ? approval : null;
    });
  }

  private async activeApproval(
    client: PoolClient,
    scope: RoundSummaryApprovalScope,
    source: RoundSummaryReportSource,
    now: Date,
  ) {
    const { workspaceId, actorId, sessionId, approvalId } = scope;
    const result = await client.query<ApprovalRow>(
      `SELECT * FROM round_summary_approvals
       WHERE workspace_id=$1 AND actor_id=$2 AND session_id=$3 AND id=$4
         AND expires_at>greatest($5::timestamptz, clock_timestamp())`,
      [workspaceId, actorId, sessionId, approvalId, now],
    );
    const approval = result.rows[0] && mapApproval(result.rows[0]);
    return approval &&
      approval.expiresAt <= source.retentionExpiresAt &&
      matchesReport(approval, source)
      ? approval
      : null;
  }

  getApproval(scope: RoundSummaryApprovalScope) {
    const snapshot = structuredClone(scope);
    return this.withSource(snapshot, (client, source, now) =>
      this.activeApproval(client, snapshot, source, now),
    );
  }

  saveDraft(scope: RoundSummaryApprovalScope, selection: RoundSummaryDraftSelection) {
    const snapshot = structuredClone(scope);
    const proposed = copySelection(selection);
    return this.withSource(snapshot, async (client, source, now) => {
      const approval = await this.activeApproval(client, snapshot, source, now);
      if (!approval || now < approval.createdAt || !validDraftSelection(proposed, approval))
        return null;
      if (approval.draft) return draftResult(approval, proposed);
      const updated = await client.query<ApprovalRow>(
        `UPDATE round_summary_approvals
         SET draft_observations=$6, draft_next_step_ids=$7, draft_saved_at=$5
         WHERE workspace_id=$1 AND actor_id=$2 AND session_id=$3 AND id=$4
           AND expires_at>greatest($5::timestamptz, clock_timestamp()) AND draft_saved_at IS NULL
         RETURNING *`,
        [
          snapshot.workspaceId,
          snapshot.actorId,
          snapshot.sessionId,
          snapshot.approvalId,
          now,
          proposed.observations,
          proposed.nextSteps.map(({ evidenceId }) => evidenceId),
        ],
      );
      // A concurrent save may have committed a selection while this update waited.
      const saved = updated.rows[0]
        ? mapApproval(updated.rows[0])
        : await this.activeApproval(client, snapshot, source, now);
      return saved && draftResult(saved, proposed);
    });
  }
}

export function createRoundSummaryApprovalRepository(
  repository: Repository,
  { communityMode = false }: RoundSummaryApprovalOptions = {},
): RoundSummaryApprovalRepository {
  if (repository instanceof MemoryRepository) {
    const approvals = repository.getOrCreateLifecycleExtension(
      approvalExtension,
      () => new MemoryRoundSummaryApprovals(repository),
    );
    return {
      saveApproval: (input) => approvals.saveApproval(input, communityMode),
      getApproval: (scope) => approvals.getApproval(scope, communityMode),
      saveDraft: (scope, selection) => approvals.saveDraft(scope, selection, communityMode),
    };
  }
  if (repository instanceof PostgresRepository)
    return new PostgresRoundSummaryApprovals(repository, communityMode);
  throw new Error("Round summary approvals require the canonical repository");
}
