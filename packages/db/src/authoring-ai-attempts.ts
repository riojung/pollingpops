import { authoringAiOperations, type AuthoringAiOperation } from "@openround/contracts";
import type { PoolClient } from "pg";
import type { AuthoringAiQueueSummary } from "./authoring-ai-queue.js";
import { MemoryRepository, type MemoryRepositoryLifecycleContext } from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import type { Repository } from "./types.js";
import {
  activeAttempt,
  addUsage,
  authoringAiAttemptRoutes,
  emptyUsageSummary,
  exceedsQualifiedCeiling,
  finishRequestId,
  hasUsageLimits,
  inUsageMonth,
  monthStart,
  newUsage,
  noCharge,
  reconciliationRow,
  reconciliationStatus,
  reportedUsage,
  reserveExceedsBudget,
  reservedCost,
  usageCharge,
  usageIncreaseExceedsBudget,
  validAttemptId,
  validReconciliation,
  validReconciliationList,
  validUsageBudget,
  type AuthoringAiReportedUsage,
  type AuthoringAiUsageBudget,
  type AuthoringAiUsageCapacity,
  type AuthoringAiUsageReconciliation,
  type AuthoringAiUsageReconciliationRow,
  type AuthoringAiUsageSummary,
  type CheckAuthoringAiUsageCapacity,
  type ListAuthoringAiUsageForReconciliation,
  type ReconcileAuthoringAiUsage,
  type StoredAttempt,
  type StoredUsage,
} from "./authoring-ai-usage.js";

export {
  AUTHORING_AI_RECONCILIATION_MAX_PAGE,
  isAuthoringAiBillingKey,
  isAuthoringAiProviderRequestId,
  type AuthoringAiUsageBasis,
  type AuthoringAiUsageBudget,
  type AuthoringAiUsageCapacity,
  type AuthoringAiReportedUsage,
  type AuthoringAiUsageReconciliation,
  type AuthoringAiUsageReconciliationRow,
  type AuthoringAiUsageSummary,
  type CheckAuthoringAiUsageCapacity,
  type ListAuthoringAiUsageForReconciliation,
  type ReconcileAuthoringAiUsage,
} from "./authoring-ai-usage.js";

const outcomes = [
  "canceled",
  "succeeded",
  "rate_limited",
  "timed_out",
  "provider_unavailable",
  "invalid_response",
] as const;

export type AuthoringAiAttemptOutcome = (typeof outcomes)[number];
export type AuthoringAiAttemptRoute = (typeof authoringAiAttemptRoutes)[number];
export type AuthoringAiAttemptReservation = "reserved" | "concurrency" | "budget" | "unavailable";
export interface ReserveAuthoringAiAttempt {
  attemptId: string;
  workspaceId: string;
  jobId: string;
  operation: AuthoringAiOperation;
  /** Server-only approval binding for a synchronous round summary. Never stored in the ledger. */
  summaryApprovalId?: string;
  now: Date;
  expiresAt: Date;
  monthlyLimit: number;
  concurrentLimit: number;
  usage?: AuthoringAiUsageBudget;
}

export interface FinishAuthoringAiAttempt {
  attemptId: string;
  workspaceId: string;
  now: Date;
  outcome: AuthoringAiAttemptOutcome;
  route?: AuthoringAiAttemptRoute;
  usage?: AuthoringAiReportedUsage;
  providerRequestId?: string;
}

export interface AuthoringAiAttemptSummary extends AuthoringAiQueueSummary {
  operation: AuthoringAiOperation;
  active: number;
  attempts: number;
  uncertain: number;
  outcomes: Partial<Record<AuthoringAiAttemptOutcome, number>>;
  routes: Partial<Record<AuthoringAiAttemptRoute, number>>;
  usage: AuthoringAiUsageSummary;
}

export interface AuthoringAiAttemptRepository {
  getMonthlyAttemptUsage(workspaceId: string, now: Date): Promise<number>;
  reserve(input: ReserveAuthoringAiAttempt): Promise<AuthoringAiAttemptReservation>;
  checkUsageCapacity(input: CheckAuthoringAiUsageCapacity): Promise<AuthoringAiUsageCapacity>;
  finish(input: FinishAuthoringAiAttempt): Promise<boolean>;
  reconcileUsage(input: ReconcileAuthoringAiUsage): Promise<AuthoringAiUsageReconciliation>;
  listUsageForReconciliation(
    input: ListAuthoringAiUsageForReconciliation,
  ): Promise<AuthoringAiUsageReconciliationRow[]>;
  summary(now?: Date): Promise<AuthoringAiAttemptSummary[]>;
}

const queues = {
  round_source: { table: "authoring_jobs", kind: "legacy" },
  round_brief: { table: "round_brief_jobs", kind: "round_brief" },
  presentation_outline: { table: "presentation_assistance_jobs", kind: "presentation" },
  presentation_text: { table: "presentation_text_assistance_jobs", kind: "presentation" },
  presentation_questions: { table: "presentation_question_suggestions_jobs", kind: "presentation" },
} as const;
const maxLeaseMs = 10 * 60 * 1_000;
const monthlyAttemptCountSql = `SELECT count(*) FROM authoring_ai_attempts
  WHERE workspace_id=$1 AND reserved_at >= $2 AND reserved_at < $3
    AND outcome IS DISTINCT FROM 'canceled'`;

function validReservation(input: ReserveAuthoringAiAttempt) {
  const approvalId = input.summaryApprovalId;
  return (
    validAttemptId(input.attemptId) &&
    validAttemptId(input.workspaceId) &&
    validAttemptId(input.jobId) &&
    authoringAiOperations.includes(input.operation) &&
    (input.operation === "round_summary"
      ? validAttemptId(approvalId) &&
        approvalId.toLowerCase() !== input.jobId.toLowerCase() &&
        approvalId.toLowerCase() !== input.attemptId.toLowerCase()
      : approvalId === undefined) &&
    Number.isFinite(input.now.getTime()) &&
    Number.isFinite(input.expiresAt.getTime()) &&
    input.expiresAt > input.now &&
    input.expiresAt.getTime() - input.now.getTime() <= maxLeaseMs &&
    Number.isSafeInteger(input.monthlyLimit) &&
    input.monthlyLimit >= 0 &&
    Number.isSafeInteger(input.concurrentLimit) &&
    input.concurrentLimit >= 0 &&
    (input.usage === undefined || validUsageBudget(input.usage))
  );
}

function validUsageCapacityCheck(input: CheckAuthoringAiUsageCapacity) {
  return (
    validAttemptId(input.workspaceId) &&
    Number.isFinite(input.now.getTime()) &&
    validUsageBudget(input)
  );
}

function validFinish(input: FinishAuthoringAiAttempt) {
  return (
    validAttemptId(input.attemptId) &&
    validAttemptId(input.workspaceId) &&
    Number.isFinite(input.now.getTime()) &&
    outcomes.includes(input.outcome) &&
    (input.route === undefined || authoringAiAttemptRoutes.includes(input.route))
  );
}

function canFinish(attempt: StoredAttempt, input: FinishAuthoringAiAttempt) {
  if (input.outcome !== "canceled") return activeAttempt(attempt, input.now);
  const { usage } = attempt;
  // The caller can release an explicitly unsent attempt even after its lease has expired.
  return (
    attempt.reservedAt <= input.now.getTime() &&
    attempt.outcome === null &&
    input.usage === undefined &&
    input.providerRequestId === undefined &&
    (!usage ||
      (usage.reported === null &&
        usage.providerRequestId === null &&
        usage.billedUsdMicros === null &&
        usage.reconciledAt === null))
  );
}

function emptySummary(operation: AuthoringAiOperation): AuthoringAiAttemptSummary {
  return {
    operation,
    active: 0,
    attempts: 0,
    uncertain: 0,
    outcomes: {},
    routes: {},
    usage: emptyUsageSummary(),
    queued: 0,
    oldestQueuedAgeSeconds: null,
  };
}

function addMonthlyAttempts(
  summary: AuthoringAiAttemptSummary,
  outcome: AuthoringAiAttemptOutcome | null,
  route: AuthoringAiAttemptRoute | null,
  count: number,
) {
  if (!count) return;
  if (outcome !== "canceled") summary.attempts += count;
  if (outcome) summary.outcomes[outcome] = (summary.outcomes[outcome] ?? 0) + count;
  if (route) summary.routes[route] = (summary.routes[route] ?? 0) + count;
}

class MemoryAuthoringAiAttempts implements AuthoringAiAttemptRepository {
  private readonly attempts = new Map<string, StoredAttempt>();

  constructor(private readonly repository: MemoryRepository) {}

  private usage(workspaceId: string, now: Date, operation?: AuthoringAiOperation) {
    const month = monthStart(now).getTime();
    const nextMonth = monthStart(now, 1).getTime();
    const time = now.getTime();
    let active = 0;
    let attempts = 0;
    for (const attempt of this.attempts.values()) {
      if (attempt.workspaceId !== workspaceId) continue;
      if (
        attempt.reservedAt >= month &&
        attempt.reservedAt < nextMonth &&
        attempt.outcome !== "canceled"
      )
        attempts += 1;
      if (attempt.operation === operation && attempt.outcome === null && attempt.expiresAt > time)
        active += 1;
    }
    return { attempts, active };
  }

  private workspaceUsage(workspaceId: string, month: Date, proposed?: StoredUsage) {
    const total = { ...noCharge };
    let unqualified = false;
    for (const attempt of this.attempts.values()) {
      if (
        attempt.workspaceId !== workspaceId ||
        attempt.outcome === "canceled" ||
        !attempt.usage ||
        !inUsageMonth(attempt, month)
      )
        continue;
      const charge = usageCharge(attempt.usage);
      total.tokens += charge.tokens;
      total.usdMicros += charge.usdMicros;
      if (proposed && exceedsQualifiedCeiling(attempt.usage, proposed)) unqualified = true;
    }
    return { total, unqualified };
  }

  private usageExceedsBudget(workspaceId: string, now: Date, usage: StoredUsage) {
    return (
      hasUsageLimits(usage) &&
      reserveExceedsBudget(this.workspaceUsage(workspaceId, now, usage), usage)
    );
  }

  private hasProviderRequest(billingKey: string, providerRequestId: string) {
    return [...this.attempts.values()].some(
      (attempt) =>
        attempt.usage?.basis.billingKey === billingKey &&
        attempt.usage.providerRequestId === providerRequestId,
    );
  }

  private updateUsage(attempt: StoredAttempt, before: StoredUsage, after: StoredUsage) {
    if (hasUsageLimits(before) && !before.budgetExceeded) {
      const { total } = this.workspaceUsage(attempt.workspaceId, new Date(attempt.reservedAt));
      after.budgetExceeded = usageIncreaseExceedsBudget(
        total,
        usageCharge(before),
        usageCharge(after),
        before,
      );
    }
    attempt.usage = after;
  }

  async getMonthlyAttemptUsage(workspaceId: string, now: Date) {
    return this.usage(workspaceId.toLowerCase(), now).attempts;
  }

  async reserve(input: ReserveAuthoringAiAttempt): Promise<AuthoringAiAttemptReservation> {
    if (!validReservation(input)) return "unavailable";
    const attemptId = input.attemptId.toLowerCase();
    const workspaceId = input.workspaceId.toLowerCase();
    const jobId = input.jobId.toLowerCase();
    if (this.attempts.has(attemptId)) return "unavailable";
    if (input.summaryApprovalId) {
      const current = new Date(Math.max(Date.now(), input.now.getTime()));
      if (
        input.expiresAt <= current ||
        this.repository.authoringAdmissions.has(`${workspaceId}:round_summary:${jobId}`) ||
        !this.repository.hasRoundSummaryAuthoringApproval(
          workspaceId,
          input.summaryApprovalId.toLowerCase(),
          current,
        )
      )
        return "unavailable";
    } else if (
      !this.repository.hasAuthoringAiExecutionJob(workspaceId, jobId, input.operation, input.now)
    ) {
      return "unavailable";
    }

    const { attempts, active } = this.usage(workspaceId, input.now, input.operation);
    if (attempts >= input.monthlyLimit) return "budget";
    if (active >= input.concurrentLimit) return "concurrency";
    const usage = input.usage ? newUsage(input.usage) : null;
    if (usage && this.usageExceedsBudget(workspaceId, input.now, usage)) return "budget";

    // The checks and insert run synchronously so memory workers share the same admission fence.
    if (input.operation === "round_summary")
      this.repository.recordAuthoringAdmission("round_summary", workspaceId, jobId, input.now);
    this.attempts.set(attemptId, {
      workspaceId,
      operation: input.operation,
      reservedAt: input.now.getTime(),
      expiresAt: input.expiresAt.getTime(),
      outcome: null,
      route: null,
      usage,
    });
    return "reserved";
  }

  async checkUsageCapacity(
    input: CheckAuthoringAiUsageCapacity,
  ): Promise<AuthoringAiUsageCapacity> {
    if (!validUsageCapacityCheck(input)) return "unavailable";
    const workspaceId = input.workspaceId.toLowerCase();
    if (
      !this.repository.workspaces.has(workspaceId) ||
      this.repository.workspaceMediaDeletionClaims.has(workspaceId)
    )
      return "unavailable";
    return this.usageExceedsBudget(workspaceId, input.now, newUsage(input))
      ? "budget"
      : "available";
  }

  async finish(input: FinishAuthoringAiAttempt) {
    if (!validFinish(input)) return false;
    const attempt = this.attempts.get(input.attemptId.toLowerCase());
    if (
      !attempt ||
      attempt.workspaceId !== input.workspaceId.toLowerCase() ||
      this.repository.workspaceMediaDeletionClaims.has(attempt.workspaceId) ||
      !canFinish(attempt, input)
    )
      return false;
    const usage = attempt.usage;
    const route = input.outcome === "canceled" ? null : (usage?.basis.route ?? input.route ?? null);
    if (usage && input.outcome !== "canceled") {
      if (input.route !== undefined && input.route !== usage.basis.route) return false;
      const providerRequestId = finishRequestId(input);
      this.updateUsage(attempt, usage, {
        ...usage,
        reported: reportedUsage(input.usage),
        providerRequestId:
          providerRequestId && !this.hasProviderRequest(usage.basis.billingKey, providerRequestId)
            ? providerRequestId
            : null,
      });
    }
    attempt.outcome = input.outcome;
    attempt.route = route;
    return true;
  }

  async reconcileUsage(input: ReconcileAuthoringAiUsage): Promise<AuthoringAiUsageReconciliation> {
    if (!validReconciliation(input)) return "unavailable";
    const attempt = this.attempts.get(input.attemptId.toLowerCase());
    if (!attempt?.usage || this.repository.workspaceMediaDeletionClaims.has(attempt.workspaceId))
      return "unavailable";
    const status = reconciliationStatus(attempt, input);
    if (status !== "reconcile") return status;
    const { usage } = attempt;
    if (
      usage.providerRequestId === null &&
      this.hasProviderRequest(input.billingKey, input.providerRequestId)
    )
      return "conflict";
    this.updateUsage(attempt, usage, {
      ...usage,
      providerRequestId: input.providerRequestId,
      billedUsdMicros: BigInt(input.billedUsdMicros),
      reconciledAt: input.now.getTime(),
    });
    return "reconciled";
  }

  async listUsageForReconciliation(input: ListAuthoringAiUsageForReconciliation) {
    if (!validReconciliationList(input)) return [];
    const after = input.afterAttemptId?.toLowerCase() ?? "";
    const results: AuthoringAiUsageReconciliationRow[] = [];
    for (const attemptId of [...this.attempts.keys()].sort()) {
      if (attemptId <= after) continue;
      const attempt = this.attempts.get(attemptId)!;
      if (
        attempt.usage?.basis.billingKey !== input.billingKey ||
        attempt.outcome === "canceled" ||
        !inUsageMonth(attempt, input.month)
      )
        continue;
      results.push(reconciliationRow(attemptId, attempt, attempt.usage));
      if (results.length === input.limit) break;
    }
    return results;
  }

  async summary(now = new Date()) {
    const summaries = new Map(
      authoringAiOperations.map((operation) => [operation, emptySummary(operation)]),
    );
    const month = monthStart(now).getTime();
    for (const attempt of this.attempts.values()) {
      if (attempt.reservedAt > now.getTime()) continue;
      const summary = summaries.get(attempt.operation)!;
      if (attempt.outcome === null && attempt.expiresAt > now.getTime()) summary.active += 1;
      if (attempt.reservedAt < month) continue;
      if (attempt.outcome === null && attempt.expiresAt <= now.getTime()) summary.uncertain += 1;
      addMonthlyAttempts(summary, attempt.outcome, attempt.route, 1);
      addUsage(summary.usage, attempt, now);
    }
    return [...summaries.values()].map((summary) => ({
      ...summary,
      ...this.repository.authoringAiQueueSummary(summary.operation, now),
    }));
  }

  exportAccount() {
    return {};
  }

  deleteAccount({ ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    for (const [id, attempt] of this.attempts)
      if (ownedWorkspaceIds.has(attempt.workspaceId)) this.attempts.delete(id);
  }

  purgeExpired(now: Date) {
    const cutoff = monthStart(now, -1).getTime();
    let purged = 0;
    for (const [id, attempt] of this.attempts) {
      if (attempt.reservedAt >= cutoff || attempt.expiresAt > now.getTime()) continue;
      this.attempts.delete(id);
      purged += 1;
      if (purged === 500) break;
    }
    return [];
  }
}

interface PostgresAttempt {
  attempt_id: string;
  workspace_id: string;
  operation: AuthoringAiOperation;
  reserved_at: Date;
  expires_at: Date;
  outcome: AuthoringAiAttemptOutcome | null;
  route: AuthoringAiAttemptRoute | null;
  usage_route: AuthoringAiAttemptRoute | null;
  usage_billing_key: string | null;
  usage_input_limit: number | null;
  usage_output_limit: number | null;
  usage_input_rate: number | null;
  usage_output_rate: number | null;
  usage_monthly_token_limit: string | null;
  usage_monthly_usd_limit: string | null;
  usage_input_tokens: string | null;
  usage_output_tokens: string | null;
  usage_provider_request_id: string | null;
  usage_billed_usd_micros: string | null;
  usage_reconciled_at: Date | null;
  usage_budget_exceeded: boolean;
}

const postgresAttemptColumns = `
  attempt_id, workspace_id, operation, reserved_at, expires_at, outcome, route,
  usage_route, usage_billing_key, usage_input_limit, usage_output_limit,
  usage_input_rate, usage_output_rate, usage_monthly_token_limit, usage_monthly_usd_limit,
  usage_input_tokens, usage_output_tokens, usage_provider_request_id, usage_billed_usd_micros,
  usage_reconciled_at, usage_budget_exceeded`;

function postgresAttempt(row: PostgresAttempt): StoredAttempt {
  return {
    workspaceId: row.workspace_id,
    operation: row.operation,
    reservedAt: row.reserved_at.getTime(),
    expiresAt: row.expires_at.getTime(),
    outcome: row.outcome,
    route: row.route,
    usage:
      row.usage_billing_key === null
        ? null
        : {
            basis: {
              route: row.usage_route!,
              billingKey: row.usage_billing_key,
              inputTokenLimit: row.usage_input_limit!,
              outputTokenLimit: row.usage_output_limit!,
              inputUsdMicrosPerMillion: row.usage_input_rate,
              outputUsdMicrosPerMillion: row.usage_output_rate,
            },
            monthlyTokenLimit:
              row.usage_monthly_token_limit === null ? null : Number(row.usage_monthly_token_limit),
            monthlyUsdMicrosLimit:
              row.usage_monthly_usd_limit === null ? null : Number(row.usage_monthly_usd_limit),
            reported:
              row.usage_input_tokens === null
                ? null
                : {
                    inputTokens: Number(row.usage_input_tokens),
                    outputTokens: Number(row.usage_output_tokens),
                  },
            providerRequestId: row.usage_provider_request_id,
            billedUsdMicros:
              row.usage_billed_usd_micros === null ? null : BigInt(row.usage_billed_usd_micros),
            reconciledAt: row.usage_reconciled_at?.getTime() ?? null,
            budgetExceeded: row.usage_budget_exceeded,
          },
  };
}

const availableWorkspaceSql = `SELECT 1 FROM workspaces WHERE id=$1 AND deletion_started_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM workspace_media_deletion_jobs WHERE workspace_id=$1)`;

async function lockAvailableWorkspace(client: PoolClient, workspaceId: string) {
  const workspace = await client.query(`${availableWorkspaceSql} FOR NO KEY UPDATE`, [workspaceId]);
  return workspace.rowCount === 1;
}

const currentRoundSummaryApprovalSql = `SELECT 1 FROM round_summary_approvals approval
  JOIN game_sessions session ON session.workspace_id=approval.workspace_id AND session.id=approval.session_id
                            AND session.quiz_version_id=approval.quiz_version_id
  JOIN quiz_versions version ON version.workspace_id=session.workspace_id AND version.id=session.quiz_version_id
  JOIN reports report ON report.workspace_id=approval.workspace_id AND report.session_id=approval.session_id
                     AND report.id=approval.report_id AND coalesce(report.evidence_revision, report.id)=approval.report_revision
  WHERE approval.workspace_id=$1 AND approval.id=$3 AND approval.draft_saved_at IS NULL
    AND session.state='finished' AND session.deleted_at IS NULL
    AND report.status='ready' AND report.generated_at IS NOT NULL
    AND approval.expires_at<=session.retention_expires_at
    AND least(approval.expires_at, $5::timestamptz)>greatest($4::timestamptz, clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM authoring_admission_receipts WHERE workspace_id=$1 AND kind='round_summary' AND job_id=$2)`;

async function loadPostgresAttempt(client: PoolClient, attemptId: string, workspaceId: string) {
  const {
    rows: [row],
  } = await client.query<PostgresAttempt>(
    `SELECT ${postgresAttemptColumns} FROM authoring_ai_attempts WHERE attempt_id=$1 AND workspace_id=$2`,
    [attemptId, workspaceId],
  );
  return row ? postgresAttempt(row) : undefined;
}

async function postgresWorkspaceUsage(
  client: PoolClient,
  workspaceId: string,
  month: Date,
  proposed?: StoredUsage,
) {
  const {
    rows: [row],
  } = await client.query<{ tokens: string; usd_micros: string; unqualified: boolean }>(
    `SELECT
       coalesce(sum(coalesce(usage_input_tokens + usage_output_tokens, usage_input_limit + usage_output_limit)), 0) AS tokens,
       coalesce(sum(coalesce(usage_billed_usd_micros, usage_estimated_usd_micros, usage_reserved_usd_micros)), 0) AS usd_micros,
       coalesce(bool_or(usage_billing_key=$4 AND (
         usage_input_tokens > greatest(usage_input_limit, $5::integer)
         OR usage_output_tokens > greatest(usage_output_limit, $6::integer)
         OR ($7::numeric IS NOT NULL AND usage_billed_usd_micros > usage_reserved_usd_micros
             AND usage_billed_usd_micros > $7)
       )), false) AS unqualified
     FROM authoring_ai_attempts
     WHERE workspace_id=$1 AND reserved_at >= $2 AND reserved_at < $3 AND outcome IS DISTINCT FROM 'canceled'`,
    [
      workspaceId,
      monthStart(month),
      monthStart(month, 1),
      proposed?.basis.billingKey ?? null,
      proposed?.basis.inputTokenLimit ?? null,
      proposed?.basis.outputTokenLimit ?? null,
      proposed && proposed.monthlyUsdMicrosLimit !== null
        ? reservedCost(proposed)?.toString()
        : null,
    ],
  );
  return {
    total: { tokens: BigInt(row!.tokens), usdMicros: BigInt(row!.usd_micros) },
    unqualified: row!.unqualified,
  };
}

async function postgresBudgetExceeded(
  client: PoolClient,
  attempt: StoredAttempt,
  before: StoredUsage,
  after: StoredUsage,
) {
  if (before.budgetExceeded) return true;
  const current = usageCharge(before);
  const next = usageCharge(after);
  if (
    (before.monthlyTokenLimit === null || next.tokens <= current.tokens) &&
    (before.monthlyUsdMicrosLimit === null || next.usdMicros <= current.usdMicros)
  )
    return false;
  const { total } = await postgresWorkspaceUsage(
    client,
    attempt.workspaceId,
    new Date(attempt.reservedAt),
  );
  return usageIncreaseExceedsBudget(total, current, next, before);
}

async function postgresUsageExceedsBudget(
  client: PoolClient,
  workspaceId: string,
  now: Date,
  usage: StoredUsage,
) {
  return (
    hasUsageLimits(usage) &&
    reserveExceedsBudget(await postgresWorkspaceUsage(client, workspaceId, now, usage), usage)
  );
}

function duplicateProviderRequest(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === "authoring_ai_attempts_billing_request"
  );
}

class PostgresAuthoringAiAttempts implements AuthoringAiAttemptRepository {
  constructor(private readonly repository: PostgresRepository) {}

  async getMonthlyAttemptUsage(workspaceId: string, now: Date) {
    const {
      rows: [row],
    } = await this.repository.systemTransaction((client) =>
      client.query<{ attempts: string }>(`SELECT (${monthlyAttemptCountSql}) AS attempts`, [
        workspaceId,
        monthStart(now),
        monthStart(now, 1),
      ]),
    );
    return Number(row!.attempts);
  }

  async reserve(input: ReserveAuthoringAiAttempt): Promise<AuthoringAiAttemptReservation> {
    if (!validReservation(input)) return "unavailable";
    const { attemptId, workspaceId, jobId, operation, now, expiresAt } = input;
    const queue = operation === "round_summary" ? null : queues[operation];
    const approvalId = input.summaryApprovalId?.toLowerCase();
    const summaryAdmission = approvalId ? [workspaceId, jobId, approvalId, now, expiresAt] : null;
    const acceptedSql = queue
      ? `EXISTS (SELECT 1 FROM authoring_admission_receipts receipt
                 JOIN ${queue.table} job ON job.workspace_id=receipt.workspace_id AND job.id=receipt.job_id
                 WHERE receipt.workspace_id=$1 AND receipt.job_id=$7 AND receipt.kind=$8
                   AND job.status IN ('pending', 'processing') AND job.expires_at>$4)`
      : "true";
    const usage = input.usage ? newUsage(input.usage) : null;
    return this.repository.systemTransaction(
      async (client) => {
        // The workspace fence serializes budget and concurrency reads across workers and operations.
        if (!(await lockAvailableWorkspace(client, workspaceId))) return "unavailable";
        if (summaryAdmission) {
          await client.query(
            `SELECT set_config('app.round_summary_admission_workspace_id', $1, true),
                    set_config('app.round_summary_admission_approval_id', $2, true)`,
            [workspaceId.toLowerCase(), approvalId],
          );
          if (!(await client.query(currentRoundSummaryApprovalSql, summaryAdmission)).rowCount)
            return "unavailable";
        }
        const {
          rows: [admission],
        } = await client.query<{
          duplicate: boolean;
          accepted: boolean;
          active: string;
          attempts: string;
        }>(
          `SELECT
           EXISTS (SELECT 1 FROM authoring_ai_attempts WHERE attempt_id=$5) AS duplicate,
           ${acceptedSql} AS accepted,
           (${monthlyAttemptCountSql}) AS attempts,
           (SELECT count(*) FROM authoring_ai_attempts WHERE workspace_id=$1 AND operation=$6
             AND outcome IS NULL AND expires_at>$4) AS active`,
          [
            workspaceId,
            monthStart(now),
            monthStart(now, 1),
            now,
            attemptId,
            operation,
            ...(queue ? [jobId, queue.kind] : []),
          ],
        );
        if (!admission?.accepted || admission.duplicate) return "unavailable";
        if (Number(admission.attempts) >= input.monthlyLimit) return "budget";
        if (Number(admission.active) >= input.concurrentLimit) return "concurrency";
        if (usage && (await postgresUsageExceedsBudget(client, workspaceId, now, usage)))
          return "budget";
        if (summaryAdmission) {
          const receipt = await client.query(
            `INSERT INTO authoring_admission_receipts (workspace_id, kind, job_id, created_at)
             SELECT $1, 'round_summary', $2, $4 WHERE EXISTS (${currentRoundSummaryApprovalSql})
             ON CONFLICT DO NOTHING`,
            summaryAdmission,
          );
          if (receipt.rowCount !== 1) return "unavailable";
        }
        const basis = usage?.basis;
        const result = await client.query(
          `INSERT INTO authoring_ai_attempts (
             attempt_id, workspace_id, job_id, operation, reserved_at, expires_at,
             usage_route, usage_billing_key, usage_input_limit, usage_output_limit,
             usage_input_rate, usage_output_rate, usage_monthly_token_limit, usage_monthly_usd_limit
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           ON CONFLICT (attempt_id) DO NOTHING`,
          [
            attemptId,
            workspaceId,
            jobId,
            operation,
            now,
            expiresAt,
            basis?.route ?? null,
            basis?.billingKey ?? null,
            basis?.inputTokenLimit ?? null,
            basis?.outputTokenLimit ?? null,
            basis?.inputUsdMicrosPerMillion ?? null,
            basis?.outputUsdMicrosPerMillion ?? null,
            usage?.monthlyTokenLimit ?? null,
            usage?.monthlyUsdMicrosLimit ?? null,
          ],
        );
        if (result.rowCount !== 1 && summaryAdmission) {
          await client.query(
            "DELETE FROM authoring_admission_receipts WHERE workspace_id=$1 AND kind='round_summary' AND job_id=$2",
            [workspaceId, jobId],
          );
        }
        return result.rowCount === 1 ? "reserved" : "unavailable";
      },
      { readCommitted: true },
    );
  }

  async checkUsageCapacity(
    input: CheckAuthoringAiUsageCapacity,
  ): Promise<AuthoringAiUsageCapacity> {
    if (!validUsageCapacityCheck(input)) return "unavailable";
    return this.repository.systemTransaction(
      async (client) => {
        const workspace = await client.query(availableWorkspaceSql, [input.workspaceId]);
        if (workspace.rowCount !== 1) return "unavailable";
        return (await postgresUsageExceedsBudget(
          client,
          input.workspaceId,
          input.now,
          newUsage(input),
        ))
          ? "budget"
          : "available";
      },
      { readCommitted: true },
    );
  }

  private finishWithRequestId(input: FinishAuthoringAiAttempt, providerRequestId: string | null) {
    return this.repository.systemTransaction(
      async (client) => {
        if (!(await lockAvailableWorkspace(client, input.workspaceId))) return false;
        const attempt = await loadPostgresAttempt(client, input.attemptId, input.workspaceId);
        if (!attempt || !canFinish(attempt, input)) return false;
        const usage = attempt.usage;
        if (
          usage &&
          input.outcome !== "canceled" &&
          input.route !== undefined &&
          input.route !== usage.basis.route
        )
          return false;
        const route =
          input.outcome === "canceled" ? null : (usage?.basis.route ?? input.route ?? null);
        const settlement = usage &&
          input.outcome !== "canceled" && {
            ...usage,
            reported: reportedUsage(input.usage),
            providerRequestId,
          };
        const budgetExceeded =
          usage && settlement
            ? await postgresBudgetExceeded(client, attempt, usage, settlement)
            : false;
        const result = await client.query(
          `UPDATE authoring_ai_attempts SET outcome=$3, route=$4,
             usage_input_tokens=$5, usage_output_tokens=$6, usage_provider_request_id=$7,
             usage_budget_exceeded=$8
           WHERE attempt_id=$1 AND workspace_id=$2 AND outcome IS NULL`,
          [
            input.attemptId,
            input.workspaceId,
            input.outcome,
            route,
            settlement ? (settlement.reported?.inputTokens ?? null) : null,
            settlement ? (settlement.reported?.outputTokens ?? null) : null,
            settlement ? settlement.providerRequestId : null,
            budgetExceeded,
          ],
        );
        return result.rowCount === 1;
      },
      { readCommitted: true },
    );
  }

  async finish(input: FinishAuthoringAiAttempt) {
    if (!validFinish(input)) return false;
    try {
      return await this.finishWithRequestId(input, finishRequestId(input));
    } catch (error) {
      if (!duplicateProviderRequest(error)) throw error;
      // Preserve the settlement when the provider repeats an ID that belongs to a different attempt.
      return this.finishWithRequestId(input, null);
    }
  }

  async reconcileUsage(input: ReconcileAuthoringAiUsage): Promise<AuthoringAiUsageReconciliation> {
    if (!validReconciliation(input)) return "unavailable";
    try {
      return await this.repository.systemTransaction<AuthoringAiUsageReconciliation>(
        async (client) => {
          const {
            rows: [owner],
          } = await client.query<{ workspace_id: string }>(
            "SELECT workspace_id FROM authoring_ai_attempts WHERE attempt_id=$1 AND usage_billing_key=$2",
            [input.attemptId, input.billingKey],
          );
          if (!owner || !(await lockAvailableWorkspace(client, owner.workspace_id)))
            return "unavailable";
          const attempt = await loadPostgresAttempt(client, input.attemptId, owner.workspace_id);
          if (!attempt?.usage) return "unavailable";
          const status = reconciliationStatus(attempt, input);
          if (status !== "reconcile") return status;
          const { usage } = attempt;
          const budgetExceeded = await postgresBudgetExceeded(client, attempt, usage, {
            ...usage,
            billedUsdMicros: BigInt(input.billedUsdMicros),
          });
          const result = await client.query(
            `UPDATE authoring_ai_attempts
             SET usage_provider_request_id=$2, usage_billed_usd_micros=$3, usage_reconciled_at=$4, usage_budget_exceeded=$5
             WHERE attempt_id=$1 AND usage_billed_usd_micros IS NULL`,
            [
              input.attemptId,
              input.providerRequestId,
              input.billedUsdMicros,
              input.now,
              budgetExceeded,
            ],
          );
          return result.rowCount === 1 ? "reconciled" : "unavailable";
        },
        { readCommitted: true },
      );
    } catch (error) {
      if (!duplicateProviderRequest(error)) throw error;
      return "conflict";
    }
  }

  async listUsageForReconciliation(input: ListAuthoringAiUsageForReconciliation) {
    if (!validReconciliationList(input)) return [];
    return this.repository.systemTransaction(async (client) => {
      const { rows } = await client.query<PostgresAttempt>(
        `SELECT ${postgresAttemptColumns} FROM authoring_ai_attempts
         WHERE usage_billing_key=$1 AND reserved_at >= $2 AND reserved_at < $3
           AND outcome IS DISTINCT FROM 'canceled' AND ($4::uuid IS NULL OR attempt_id>$4)
         ORDER BY attempt_id LIMIT $5`,
        [
          input.billingKey,
          monthStart(input.month),
          monthStart(input.month, 1),
          input.afterAttemptId ?? null,
          input.limit,
        ],
      );
      return rows.map((row) => {
        const attempt = postgresAttempt(row);
        return reconciliationRow(row.attempt_id, attempt, attempt.usage!);
      });
    });
  }

  async summary(now = new Date()) {
    return this.repository.systemTransaction(async (client) => {
      const summaries = new Map(
        authoringAiOperations.map((operation) => [operation, emptySummary(operation)]),
      );
      const attempts = await client.query<{
        operation: AuthoringAiOperation;
        outcome: AuthoringAiAttemptOutcome | null;
        route: AuthoringAiAttemptRoute | null;
        active: string;
        monthly: string;
        uncertain: string;
      }>(
        `SELECT operation, outcome, route,
           count(*) FILTER (WHERE outcome IS NULL AND expires_at>$1) AS active,
           count(*) FILTER (WHERE reserved_at >= $2) AS monthly,
           count(*) FILTER (WHERE reserved_at >= $2 AND outcome IS NULL AND expires_at<=$1) AS uncertain
         FROM authoring_ai_attempts
         WHERE reserved_at <= $1 AND (reserved_at >= $2 OR (outcome IS NULL AND expires_at>$1))
         GROUP BY operation, outcome, route`,
        [now, monthStart(now)],
      );
      for (const row of attempts.rows) {
        const summary = summaries.get(row.operation)!;
        summary.active += Number(row.active);
        summary.uncertain += Number(row.uncertain);
        addMonthlyAttempts(summary, row.outcome, row.route, Number(row.monthly));
      }
      const usage = await client.query<{
        operation: AuthoringAiOperation;
        reported: string;
        pending: string;
        missing: string;
        unmetered: string;
        unpriced: string;
        over_limit: string;
        budget_exceeded: string;
        reconciled: string;
        input_tokens: string;
        output_tokens: string;
        reserved_tokens: string;
        estimated_usd_micros: string;
        reserved_usd_micros: string;
        billed_usd_micros: string;
      }>(
        `SELECT operation,
           count(*) FILTER (WHERE usage_input_tokens IS NOT NULL) AS reported,
           count(*) FILTER (WHERE usage_billing_key IS NOT NULL AND usage_input_tokens IS NULL
             AND outcome IS NULL AND expires_at>$1 AND usage_billed_usd_micros IS NULL) AS pending,
           count(*) FILTER (WHERE usage_billing_key IS NOT NULL AND usage_input_tokens IS NULL
             AND (outcome IS NOT NULL OR expires_at<=$1 OR usage_billed_usd_micros IS NOT NULL)) AS missing,
           count(*) FILTER (WHERE usage_billing_key IS NULL) AS unmetered,
           count(*) FILTER (WHERE usage_billing_key IS NOT NULL AND usage_input_rate IS NULL
             AND usage_billed_usd_micros IS NULL) AS unpriced,
           count(*) FILTER (WHERE usage_input_tokens > usage_input_limit
             OR usage_output_tokens > usage_output_limit OR usage_billed_usd_micros > usage_reserved_usd_micros) AS over_limit,
           count(*) FILTER (WHERE usage_budget_exceeded) AS budget_exceeded,
           count(usage_billed_usd_micros) AS reconciled,
           coalesce(sum(usage_input_tokens), 0) AS input_tokens,
           coalesce(sum(usage_output_tokens), 0) AS output_tokens,
           coalesce(sum(usage_input_limit + usage_output_limit) FILTER (WHERE usage_input_tokens IS NULL), 0) AS reserved_tokens,
           coalesce(sum(usage_estimated_usd_micros) FILTER (WHERE usage_billed_usd_micros IS NULL), 0) AS estimated_usd_micros,
           coalesce(sum(usage_reserved_usd_micros) FILTER (WHERE usage_input_tokens IS NULL
             AND usage_billed_usd_micros IS NULL), 0) AS reserved_usd_micros,
           coalesce(sum(usage_billed_usd_micros), 0) AS billed_usd_micros
         FROM authoring_ai_attempts
         WHERE reserved_at >= $2 AND reserved_at <= $1 AND outcome IS DISTINCT FROM 'canceled'
         GROUP BY operation`,
        [now, monthStart(now)],
      );
      for (const row of usage.rows) {
        summaries.get(row.operation)!.usage = {
          reported: Number(row.reported),
          pending: Number(row.pending),
          missing: Number(row.missing),
          unmetered: Number(row.unmetered),
          unpriced: Number(row.unpriced),
          overLimit: Number(row.over_limit),
          budgetExceeded: Number(row.budget_exceeded),
          reconciled: Number(row.reconciled),
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          reservedTokens: row.reserved_tokens,
          estimatedUsdMicros: row.estimated_usd_micros,
          reservedUsdMicros: row.reserved_usd_micros,
          billedUsdMicros: row.billed_usd_micros,
        };
      }
      const pending = await client.query<{
        operation: AuthoringAiOperation;
        queued: string;
        oldest: Date | null;
      }>(
        authoringAiOperations
          .filter((operation) => operation !== "round_summary")
          .map(
            (operation) =>
              `SELECT '${operation}' AS operation, count(*) AS queued, min(created_at) AS oldest
           FROM ${queues[operation].table} WHERE status='pending' AND expires_at>$1 AND created_at<=$1`,
          )
          .join(" UNION ALL "),
        [now],
      );
      for (const row of pending.rows) {
        const summary = summaries.get(row.operation)!;
        summary.queued = Number(row.queued);
        summary.oldestQueuedAgeSeconds = row.oldest
          ? Math.floor((now.getTime() - row.oldest.getTime()) / 1_000)
          : null;
      }
      return [...summaries.values()];
    });
  }
}

export function createAuthoringAiAttemptRepository(
  repository: Repository,
): AuthoringAiAttemptRepository {
  if (repository instanceof MemoryRepository)
    return repository.getOrCreateLifecycleExtension(
      "authoring-ai-attempts",
      () => new MemoryAuthoringAiAttempts(repository),
    );
  if (repository instanceof PostgresRepository) return new PostgresAuthoringAiAttempts(repository);
  throw new Error("Authoring AI attempts require the canonical repository");
}
