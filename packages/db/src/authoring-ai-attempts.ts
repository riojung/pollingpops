import { authoringAiOperations, type AuthoringAiOperation } from "@openround/contracts";
import type { AuthoringAiQueueSummary } from "./authoring-ai-queue.js";
import { MemoryRepository, type MemoryRepositoryLifecycleContext } from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import type { Repository } from "./types.js";

const outcomes = [
  "canceled",
  "succeeded",
  "rate_limited",
  "timed_out",
  "provider_unavailable",
  "invalid_response",
] as const;
const routes = ["primary", "fallback", "legacy"] as const;

export type AuthoringAiAttemptOutcome = (typeof outcomes)[number];
export type AuthoringAiAttemptRoute = (typeof routes)[number];
export type AuthoringAiAttemptReservation = "reserved" | "concurrency" | "budget" | "unavailable";

export interface ReserveAuthoringAiAttempt {
  attemptId: string;
  workspaceId: string;
  jobId: string;
  operation: AuthoringAiOperation;
  now: Date;
  expiresAt: Date;
  monthlyLimit: number;
  concurrentLimit: number;
}

export interface FinishAuthoringAiAttempt {
  attemptId: string;
  workspaceId: string;
  now: Date;
  outcome: AuthoringAiAttemptOutcome;
  route?: AuthoringAiAttemptRoute;
}

export interface AuthoringAiAttemptSummary extends AuthoringAiQueueSummary {
  operation: AuthoringAiOperation;
  active: number;
  attempts: number;
  uncertain: number;
  outcomes: Partial<Record<AuthoringAiAttemptOutcome, number>>;
  routes: Partial<Record<AuthoringAiAttemptRoute, number>>;
}

export interface AuthoringAiAttemptRepository {
  getMonthlyAttemptUsage(workspaceId: string, now: Date): Promise<number>;
  reserve(input: ReserveAuthoringAiAttempt): Promise<AuthoringAiAttemptReservation>;
  finish(input: FinishAuthoringAiAttempt): Promise<boolean>;
  summary(now?: Date): Promise<AuthoringAiAttemptSummary[]>;
}

const queues = {
  round_source: { table: "authoring_jobs", kind: "legacy" },
  presentation_outline: { table: "presentation_assistance_jobs", kind: "presentation" },
  presentation_text: { table: "presentation_text_assistance_jobs", kind: "presentation" },
  presentation_questions: { table: "presentation_question_suggestions_jobs", kind: "presentation" },
} as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxLeaseMs = 10 * 60 * 1_000;
const monthlyAttemptCountSql = `SELECT count(*) FROM authoring_ai_attempts
  WHERE workspace_id=$1 AND reserved_at >= $2 AND reserved_at < $3
    AND outcome IS DISTINCT FROM 'canceled'`;

function monthStart(now: Date, offset = 0) {
  const start = new Date(now);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() + offset);
  return start;
}

function validReservation(input: ReserveAuthoringAiAttempt) {
  return (
    uuid.test(input.attemptId) &&
    uuid.test(input.workspaceId) &&
    uuid.test(input.jobId) &&
    authoringAiOperations.includes(input.operation) &&
    Number.isFinite(input.now.getTime()) &&
    Number.isFinite(input.expiresAt.getTime()) &&
    input.expiresAt > input.now &&
    input.expiresAt.getTime() - input.now.getTime() <= maxLeaseMs &&
    Number.isSafeInteger(input.monthlyLimit) &&
    input.monthlyLimit >= 0 &&
    Number.isSafeInteger(input.concurrentLimit) &&
    input.concurrentLimit >= 0
  );
}

function validFinish(input: FinishAuthoringAiAttempt) {
  return (
    uuid.test(input.attemptId) &&
    uuid.test(input.workspaceId) &&
    Number.isFinite(input.now.getTime()) &&
    outcomes.includes(input.outcome) &&
    (input.route === undefined || routes.includes(input.route))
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

interface MemoryAttempt {
  workspaceId: string;
  operation: AuthoringAiOperation;
  reservedAt: number;
  expiresAt: number;
  outcome: AuthoringAiAttemptOutcome | null;
  route: AuthoringAiAttemptRoute | null;
}

class MemoryAuthoringAiAttempts implements AuthoringAiAttemptRepository {
  private readonly attempts = new Map<string, MemoryAttempt>();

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

  async getMonthlyAttemptUsage(workspaceId: string, now: Date) {
    return this.usage(workspaceId.toLowerCase(), now).attempts;
  }

  async reserve(input: ReserveAuthoringAiAttempt): Promise<AuthoringAiAttemptReservation> {
    if (!validReservation(input)) return "unavailable";
    const attemptId = input.attemptId.toLowerCase();
    const workspaceId = input.workspaceId.toLowerCase();
    if (
      this.attempts.has(attemptId) ||
      !this.repository.hasAuthoringAiExecutionJob(
        workspaceId,
        input.jobId.toLowerCase(),
        input.operation,
        input.now,
      )
    )
      return "unavailable";

    const { attempts, active } = this.usage(workspaceId, input.now, input.operation);
    if (attempts >= input.monthlyLimit) return "budget";
    if (active >= input.concurrentLimit) return "concurrency";

    // The checks and insert run synchronously so memory workers share the same admission fence.
    this.attempts.set(attemptId, {
      workspaceId,
      operation: input.operation,
      reservedAt: input.now.getTime(),
      expiresAt: input.expiresAt.getTime(),
      outcome: null,
      route: null,
    });
    return "reserved";
  }

  async finish(input: FinishAuthoringAiAttempt) {
    if (!validFinish(input)) return false;
    const attempt = this.attempts.get(input.attemptId.toLowerCase());
    const now = input.now.getTime();
    if (
      !attempt ||
      attempt.workspaceId !== input.workspaceId.toLowerCase() ||
      attempt.outcome !== null ||
      now < attempt.reservedAt ||
      now >= attempt.expiresAt
    )
      return false;
    attempt.outcome = input.outcome;
    attempt.route = input.outcome === "canceled" ? null : (input.route ?? null);
    return true;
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
    const { table, kind } = queues[operation];
    return this.repository.systemTransaction(
      async (client) => {
        // The workspace fence serializes budget and concurrency reads across workers and operations.
        const workspace = await client.query(
          `SELECT 1 FROM workspaces WHERE id=$1 AND deletion_started_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM workspace_media_deletion_jobs WHERE workspace_id=$1)
         FOR NO KEY UPDATE`,
          [workspaceId],
        );
        if (!workspace.rowCount) return "unavailable";
        const {
          rows: [usage],
        } = await client.query<{
          duplicate: boolean;
          accepted: boolean;
          active: string;
          attempts: string;
        }>(
          `SELECT
           EXISTS (SELECT 1 FROM authoring_ai_attempts WHERE attempt_id=$7) AS duplicate,
           EXISTS (SELECT 1 FROM authoring_admission_receipts receipt
                     JOIN ${table} job ON job.workspace_id=receipt.workspace_id AND job.id=receipt.job_id
                     WHERE receipt.workspace_id=$1 AND receipt.job_id=$4 AND receipt.kind=$6
                       AND job.status IN ('pending', 'processing') AND job.expires_at>$5) AS accepted,
           (${monthlyAttemptCountSql}) AS attempts,
           (SELECT count(*) FROM authoring_ai_attempts WHERE workspace_id=$1 AND operation=$8
             AND outcome IS NULL AND expires_at>$5) AS active`,
          [
            workspaceId,
            monthStart(now),
            monthStart(now, 1),
            jobId,
            now,
            kind,
            attemptId,
            operation,
          ],
        );
        if (!usage?.accepted || usage.duplicate) return "unavailable";
        if (Number(usage.attempts) >= input.monthlyLimit) return "budget";
        if (Number(usage.active) >= input.concurrentLimit) return "concurrency";
        const result = await client.query(
          `INSERT INTO authoring_ai_attempts (attempt_id, workspace_id, job_id, operation, reserved_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (attempt_id) DO NOTHING`,
          [attemptId, workspaceId, jobId, operation, now, expiresAt],
        );
        return result.rowCount === 1 ? "reserved" : "unavailable";
      },
      { readCommitted: true },
    );
  }

  async finish(input: FinishAuthoringAiAttempt) {
    if (!validFinish(input)) return false;
    return this.repository.systemTransaction(
      async (client) => {
        const result = await client.query(
          `UPDATE authoring_ai_attempts SET outcome=$3, route=$4
         WHERE attempt_id=$1 AND workspace_id=$2 AND outcome IS NULL
           AND reserved_at <= $5 AND expires_at > $5`,
          [
            input.attemptId,
            input.workspaceId,
            input.outcome,
            input.outcome === "canceled" ? null : (input.route ?? null),
            input.now,
          ],
        );
        return result.rowCount === 1;
      },
      { readCommitted: true },
    );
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
      const pending = await client.query<{
        operation: AuthoringAiOperation;
        queued: string;
        oldest: Date | null;
      }>(
        authoringAiOperations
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
