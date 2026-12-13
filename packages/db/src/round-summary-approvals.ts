import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  memoryAuthoringProviderApproved,
  type AuthoringAiDeployment,
} from "./authoring-ai-registry.js";
import { authoringPausedSql, memoryAuthoringPaused } from "./authoring-worker-control.js";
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
import {
  copyDraftReviewInput,
  readPostgresDraftReview,
  replayedDraftReview,
  scopePostgresDraftReview,
  validDraftReview,
  writePostgresDraftReview,
  type RoundSummaryDraftReview,
  type RoundSummaryDraftReviewInput,
  type RoundSummaryDraftReviewRecord,
  type SaveRoundSummaryDraftReviewResult,
} from "./round-summary-draft-reviews.js";
import type { Repository } from "./types.js";

export type {
  RoundSummaryDraftReview,
  RoundSummaryDraftReviewInput,
  RoundSummaryDraftReviewRecord,
  SaveRoundSummaryDraftReviewResult,
} from "./round-summary-draft-reviews.js";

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

type RoundSummaryGenerationDispatchScope = RoundSummaryApprovalScope & {
  creatorSessionId: string;
  provider: AuthoringAiDeployment;
};

type RoundSummaryGenerationDispatch =
  | { status: "ready"; approval: RoundSummaryApprovalRecord }
  | { status: "paused" | "provider_unavailable" | "unavailable" };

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

type RoundSummaryDraftDiscovery = {
  disclosureRevision: number;
  matchesEvidence: (approval: RoundSummaryApprovalRecord) => boolean;
};

type ApprovalBoundResult = RoundSummaryApprovalRecord | { approval: RoundSummaryApprovalRecord };

function resultExpiry(result: ApprovalBoundResult) {
  return "approval" in result ? result.approval.expiresAt : result.expiresAt;
}

export interface RoundSummaryApprovalRepository {
  saveApproval(input: SaveRoundSummaryApprovalInput): Promise<RoundSummaryApprovalRecord | null>;
  getApproval(scope: RoundSummaryApprovalScope): Promise<RoundSummaryApprovalRecord | null>;
  getGenerationDispatch(
    scope: RoundSummaryGenerationDispatchScope,
  ): Promise<RoundSummaryGenerationDispatch>;
  saveDraft(
    scope: RoundSummaryApprovalScope,
    selection: RoundSummaryDraftSelection,
  ): Promise<RoundSummaryDraftResult | null>;
  draftReviewStorageAvailable(): Promise<boolean>;
  getDraftReview(scope: RoundSummaryApprovalScope): Promise<RoundSummaryDraftReview | null>;
  findLatestDraftReview(
    scope: RoundSummarySessionScope,
    discovery: RoundSummaryDraftDiscovery,
  ): Promise<RoundSummaryDraftReview | null>;
  saveDraftReview(
    scope: RoundSummaryApprovalScope,
    input: RoundSummaryDraftReviewInput,
  ): Promise<SaveRoundSummaryDraftReviewResult | null>;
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

function approvalIsCurrent(
  approval: RoundSummaryApprovalRecord,
  scope: RoundSummarySessionScope,
  source: RoundSummaryReportSource,
  now: Date,
) {
  return (
    approval.workspaceId === scope.workspaceId &&
    approval.actorId === scope.actorId &&
    approval.sessionId === scope.sessionId &&
    approval.expiresAt > now &&
    approval.expiresAt <= source.retentionExpiresAt &&
    matchesReport(approval, source)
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
  private readonly reviews = new Map<string, RoundSummaryDraftReviewRecord>();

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
    return approval && approvalIsCurrent(approval, scope, source, now) ? approval : null;
  }

  hasRoundSummaryAuthoringApproval(workspaceId: string, approvalId: string, now: Date) {
    const approval = this.approvals.get(approvalId);
    if (approval?.workspaceId !== workspaceId || approval.draft || approval.expiresAt <= now)
      return false;
    const source = this.repository.getRoundSummaryApprovalSource(
      workspaceId,
      approval.sessionId,
      now,
    );
    return (
      !!source && approval.expiresAt <= source.retentionExpiresAt && matchesReport(approval, source)
    );
  }

  getApproval(scope: RoundSummaryApprovalScope, communityMode: boolean) {
    const snapshot = structuredClone(scope);
    return this.withSource(snapshot, communityMode, (source, now) => {
      const approval = this.activeApproval(snapshot, source, now);
      return approval ? structuredClone(approval) : null;
    });
  }

  async getGenerationDispatch(
    scope: RoundSummaryGenerationDispatchScope,
    communityMode: boolean,
  ): Promise<RoundSummaryGenerationDispatch> {
    const snapshot = structuredClone(scope);
    const { memoryStore } = getMemoryPlatformRepository(this.repository);
    const result = await this.withSource<RoundSummaryGenerationDispatch | null>(
      snapshot,
      communityMode,
      (source, now) => {
        const approval = this.activeApproval(snapshot, source, now);
        const creator = this.repository.getCreatorBySessionId(snapshot.creatorSessionId, now);
        if (
          !approval ||
          creator?.userId !== snapshot.actorId ||
          creator.workspaceId !== snapshot.workspaceId ||
          (creator.role !== "owner" && creator.role !== "editor")
        )
          return null;
        if (memoryAuthoringPaused(memoryStore)) return { status: "paused" };
        if (
          this.repository.workspaces
            .get(snapshot.workspaceId)
            ?.authoringAiDisabledOperations?.has("round_summary") ||
          !memoryAuthoringProviderApproved(memoryStore, snapshot.provider, "round_summary")
        )
          return { status: "provider_unavailable" };
        return { status: "ready", approval: structuredClone(approval) };
      },
    );
    return result ?? { status: "unavailable" };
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

  getDraftReview(scope: RoundSummaryApprovalScope, communityMode: boolean) {
    const snapshot = structuredClone(scope);
    return this.withSource(snapshot, communityMode, (source, now) => {
      const approval = this.activeApproval(snapshot, source, now);
      if (!approval?.draft) return null;
      return structuredClone({ approval, review: this.reviews.get(approval.id) ?? null });
    });
  }

  findLatestDraftReview(
    scope: RoundSummarySessionScope,
    { disclosureRevision, matchesEvidence }: RoundSummaryDraftDiscovery,
    communityMode: boolean,
  ) {
    const snapshot = structuredClone(scope);
    return this.withSource(snapshot, communityMode, (source, now) => {
      let latest: RoundSummaryApprovalRecord | null = null;
      for (const approval of this.approvals.values()) {
        if (
          !approval.draft ||
          approval.disclosureRevision !== disclosureRevision ||
          !approvalIsCurrent(approval, snapshot, source, now)
        )
          continue;
        const savedAt = approval.draft.savedAt.getTime();
        const latestSavedAt = latest?.draft?.savedAt.getTime() ?? -Infinity;
        if (
          (!latest ||
            savedAt > latestSavedAt ||
            (savedAt === latestSavedAt && approval.id > latest.id)) &&
          matchesEvidence(structuredClone(approval))
        ) {
          latest = approval;
        }
      }
      return latest
        ? structuredClone({ approval: latest, review: this.reviews.get(latest.id) ?? null })
        : null;
    });
  }

  saveDraftReview(
    scope: RoundSummaryApprovalScope,
    input: RoundSummaryDraftReviewInput,
    communityMode: boolean,
  ): Promise<SaveRoundSummaryDraftReviewResult | null> {
    const snapshot = structuredClone(scope);
    const proposed = copyDraftReviewInput(input);
    return this.withSource(snapshot, communityMode, (source, now) => {
      const approval = this.activeApproval(snapshot, source, now);
      if (!approval?.draft || !validDraftReview(proposed, approval)) return null;
      const current = this.reviews.get(approval.id);
      if (current && replayedDraftReview(proposed, current)) {
        return { status: "saved", ...structuredClone({ approval, review: current }) };
      }
      if ((current?.revision ?? 0) !== proposed.expectedRevision || current?.state === "approved")
        return { status: "conflict" };
      const { expectedRevision, ...selection } = proposed;
      const review = {
        ...selection,
        revision: expectedRevision + 1,
        updatedAt: new Date(
          Math.max(
            now.getTime(),
            approval.draft.savedAt.getTime(),
            current?.updatedAt.getTime() ?? 0,
          ),
        ),
      };
      this.reviews.set(approval.id, review);
      return { status: "saved", ...structuredClone({ approval, review }) };
    });
  }

  private deleteApprovals(matches: (approval: RoundSummaryApprovalRecord) => boolean) {
    const removed: RoundSummaryDraftReview[] = [];
    for (const [id, approval] of this.approvals) {
      if (!matches(approval)) continue;
      removed.push({ approval, review: this.reviews.get(id) ?? null });
      this.approvals.delete(id);
      this.reviews.delete(id);
    }
    return removed;
  }

  deleteSessionSummarySource(workspaceId: string, kind: string, sessionId: string) {
    if (kind === "round")
      this.deleteApprovals((a) => a.workspaceId === workspaceId && a.sessionId === sessionId);
  }

  deleteRoundSummaryApprovalsForMember(workspaceId: string, actorId: string) {
    const removed = this.deleteApprovals(
      (approval) => approval.workspaceId === workspaceId && approval.actorId === actorId,
    );
    return () => {
      for (const { approval, review } of removed) {
        this.approvals.set(approval.id, approval);
        if (review) this.reviews.set(approval.id, review);
      }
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

  private withSource<T extends ApprovalBoundResult>(
    scope: RoundSummarySessionScope,
    work: (client: PoolClient, source: RoundSummaryReportSource, now: Date) => Promise<T | null>,
    table: "round_summary_approvals" | "round_summary_draft_reviews" = "round_summary_approvals",
  ): Promise<T | null> {
    return this.withLockedSource(scope, table, async (client, source, now) => {
      const result = await work(client, source, now);
      if (result) {
        // An UPDATE or unique-index conflict can wait after the statement has checked expiry.
        // Roll back a write or withhold a replay if its deadline passed during the wait.
        const current = await this.wallTime(client, scope.now);
        if (
          resultExpiry(result) <= current ||
          !(await this.hasWriterLicense(client, source, scope, current))
        ) {
          return null;
        }
      }
      return { result };
    });
  }

  private async withLockedSource<T>(
    scope: RoundSummarySessionScope,
    table: "round_summary_approvals" | "round_summary_draft_reviews",
    work: (
      client: PoolClient,
      source: RoundSummaryReportSource & { requiresWriterLicense: boolean },
      now: Date,
    ) => Promise<{ result: T | null } | null>,
  ): Promise<T | null> {
    if (!Number.isFinite(scope.now.getTime())) return null;
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const scoped = await client.query<{ relation: string | null }>(
        `SELECT to_regclass($3) AS relation,
                set_config('app.workspace_id', $1, true),
                set_config('app.round_summary_actor_id', $2, true)`,
        [scope.workspaceId, scope.actorId, `public.${table}`],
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
      const completed = await work(client, source, now);
      await client.query(completed ? "COMMIT" : "ROLLBACK");
      return completed?.result ?? null;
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

  async getGenerationDispatch(
    scope: RoundSummaryGenerationDispatchScope,
  ): Promise<RoundSummaryGenerationDispatch> {
    const snapshot = structuredClone(scope);
    const { workspaceId, actorId, sessionId, approvalId, creatorSessionId, provider } = snapshot;
    const result = await this.withLockedSource<RoundSummaryGenerationDispatch>(
      snapshot,
      "round_summary_approvals",
      async (client, source, now) => {
        // Creator sessions and global worker controls require system RLS. This read still
        // binds the approval and creator session to the already-locked actor and workspace.
        await client.query("SELECT set_config('app.system_access', 'on', true)");
        const {
          rows: [row],
        } = await client.query<
          ApprovalRow & { checked_at: Date; paused: boolean; provider_allowed: boolean }
        >(
          `WITH dispatch_clock AS MATERIALIZED (
             SELECT greatest($6::timestamptz, clock_timestamp()) AS checked_at
           )
           SELECT approval.*, dispatch_clock.checked_at, ${authoringPausedSql} AS paused,
             (NOT ('round_summary'=ANY(workspace.authoring_ai_disabled_operations))
               AND EXISTS (
                 SELECT 1 FROM authoring_ai_provider_registry provider
                 WHERE provider.id=$7 AND provider.revision=$8 AND provider.fingerprint=$9
                   AND provider.status='approved' AND 'round_summary'=ANY(provider.operations)
               )) AS provider_allowed
           FROM round_summary_approvals approval
           JOIN workspaces workspace ON workspace.id=approval.workspace_id
           JOIN creator_sessions creator ON creator.user_id=approval.actor_id
                                        AND creator.active_workspace_id=approval.workspace_id
           CROSS JOIN dispatch_clock
           WHERE approval.workspace_id=$1 AND approval.actor_id=$2 AND approval.session_id=$3
             AND approval.id=$4 AND creator.id=$5 AND creator.revoked_at IS NULL
             AND creator.expires_at>dispatch_clock.checked_at
             AND creator.idle_expires_at>dispatch_clock.checked_at`,
          [
            workspaceId,
            actorId,
            sessionId,
            approvalId,
            creatorSessionId,
            now,
            provider.id,
            provider.revision,
            provider.fingerprint,
          ],
        );
        if (!row) return null;
        const approval = mapApproval(row);
        if (!approvalIsCurrent(approval, snapshot, source, row.checked_at)) return null;
        if (row.paused) return { result: { status: "paused" } };
        if (!row.provider_allowed) return { result: { status: "provider_unavailable" } };
        return { result: { status: "ready", approval } };
      },
    );
    return result ?? { status: "unavailable" };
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

  private async getReview(client: PoolClient, approval: RoundSummaryApprovalRecord | null) {
    if (!approval?.draft) return null;
    await scopePostgresDraftReview(client, approval);
    return { approval, review: await readPostgresDraftReview(client, approval.id) };
  }

  async draftReviewStorageAvailable() {
    const result = await this.repository.pool.query<{ available: boolean }>(
      "SELECT to_regclass('public.round_summary_draft_reviews') IS NOT NULL AS available",
    );
    return result.rows[0]?.available === true;
  }

  getDraftReview(scope: RoundSummaryApprovalScope) {
    const snapshot = structuredClone(scope);
    return this.withSource(
      snapshot,
      async (client, source, now) => {
        return this.getReview(client, await this.activeApproval(client, snapshot, source, now));
      },
      "round_summary_draft_reviews",
    );
  }

  findLatestDraftReview(
    scope: RoundSummarySessionScope,
    { disclosureRevision, matchesEvidence }: RoundSummaryDraftDiscovery,
  ) {
    const snapshot = structuredClone(scope);
    return this.withSource(
      snapshot,
      async (client, source, now) => {
        const { workspaceId, actorId, sessionId } = snapshot;
        const { quizVersionId, reportId, reportRevision, retentionExpiresAt } = source;
        const pageSize = 32;
        let before: { draft_saved_at_cursor: string; id: string } | undefined;
        // Recompute evidence bindings against the frozen projection in the caller. Read a page
        // at a time so a run of stale drafts cannot force an unbounded query result.
        while (true) {
          const result = await client.query<ApprovalRow & { draft_saved_at_cursor: string }>(
            `SELECT *, draft_saved_at::text AS draft_saved_at_cursor FROM round_summary_approvals
             WHERE workspace_id=$1 AND actor_id=$2 AND session_id=$3
               AND quiz_version_id=$4 AND report_id=$5 AND report_revision=$6
               AND draft_saved_at IS NOT NULL AND disclosure_revision=$9
               AND expires_at>greatest($7::timestamptz, clock_timestamp()) AND expires_at<=$8
               AND ($10::timestamptz IS NULL OR (draft_saved_at, id) < ($10::timestamptz, $11::uuid))
             ORDER BY draft_saved_at DESC, id DESC LIMIT $12`,
            [
              workspaceId,
              actorId,
              sessionId,
              quizVersionId,
              reportId,
              reportRevision,
              now,
              retentionExpiresAt,
              disclosureRevision,
              before?.draft_saved_at_cursor ?? null,
              before?.id ?? null,
              pageSize,
            ],
          );
          for (const row of result.rows) {
            const candidate = mapApproval(row);
            if (matchesEvidence(candidate)) return this.getReview(client, candidate);
          }
          if (result.rows.length < pageSize) return null;
          before = result.rows.at(-1);
        }
      },
      "round_summary_draft_reviews",
    );
  }

  async saveDraftReview(
    scope: RoundSummaryApprovalScope,
    input: RoundSummaryDraftReviewInput,
  ): Promise<SaveRoundSummaryDraftReviewResult | null> {
    const snapshot = structuredClone(scope);
    const proposed = copyDraftReviewInput(input);
    try {
      const result = await this.withSource(
        snapshot,
        async (client, source, now) => {
          const approval = await this.activeApproval(client, snapshot, source, now);
          if (!approval?.draft || !validDraftReview(proposed, approval)) return null;
          await scopePostgresDraftReview(client, approval);
          const updatedAt = new Date(Math.max(now.getTime(), approval.draft.savedAt.getTime()));
          const saved = await writePostgresDraftReview(client, approval, proposed, updatedAt);
          if (saved) return { status: "saved", approval, review: saved } as const;

          // A write can wait for a competing revision. Classify the committed winner from a fresh read.
          const current = await readPostgresDraftReview(client, approval.id);
          if (current && replayedDraftReview(proposed, current)) {
            return { status: "saved", approval, review: current } as const;
          }
          return current || (await this.activeApproval(client, snapshot, source, now))
            ? ({ status: "conflict", approval } as const)
            : null;
        },
        "round_summary_draft_reviews",
      );
      return result?.status === "conflict" ? { status: "conflict" } : result;
    } catch (error) {
      // A retention purge may remove the approval while the review insert waits on its FK.
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23503" &&
        "constraint" in error &&
        error.constraint === "round_summary_draft_reviews_approval_id_fkey"
      )
        return null;
      throw error;
    }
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
      getGenerationDispatch: (scope) => approvals.getGenerationDispatch(scope, communityMode),
      saveDraft: (scope, selection) => approvals.saveDraft(scope, selection, communityMode),
      draftReviewStorageAvailable: async () => true,
      getDraftReview: (scope) => approvals.getDraftReview(scope, communityMode),
      findLatestDraftReview: (scope, discovery) =>
        approvals.findLatestDraftReview(scope, discovery, communityMode),
      saveDraftReview: (scope, input) => approvals.saveDraftReview(scope, input, communityMode),
    };
  }
  if (repository instanceof PostgresRepository)
    return new PostgresRoundSummaryApprovals(repository, communityMode);
  throw new Error("Round summary approvals require the canonical repository");
}
