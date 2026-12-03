import type { AuthoringAiOperation } from "@openround/contracts";
import type {
  AuthoringAiAttemptOutcome,
  AuthoringAiAttemptRoute,
  FinishAuthoringAiAttempt,
} from "./authoring-ai-attempts.js";

export const authoringAiAttemptRoutes = ["primary", "fallback", "legacy"] as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function validAttemptId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && uuid.test(value);
}

export type AuthoringAiUsageCapacity = "available" | "budget" | "unavailable";
export type AuthoringAiUsageReconciliation =
  "reconciled" | "unchanged" | "conflict" | "unavailable";
export const AUTHORING_AI_RECONCILIATION_MAX_PAGE = 500;

export interface AuthoringAiUsageBasis {
  route: AuthoringAiAttemptRoute;
  billingKey: string;
  inputTokenLimit: number;
  outputTokenLimit: number;
  inputUsdMicrosPerMillion: number | null;
  outputUsdMicrosPerMillion: number | null;
}

export interface AuthoringAiReportedUsage {
  inputTokens: number;
  outputTokens: number;
  providerRequestId?: string;
}

interface UsageLimits {
  monthlyTokenLimit: number | null;
  monthlyUsdMicrosLimit: number | null;
}

export interface AuthoringAiUsageBudget extends UsageLimits {
  basis: AuthoringAiUsageBasis;
}

export interface CheckAuthoringAiUsageCapacity extends AuthoringAiUsageBudget {
  workspaceId: string;
  now: Date;
}

export interface ReconcileAuthoringAiUsage {
  attemptId: string;
  billingKey: string;
  providerRequestId: string;
  billedUsdMicros: number;
  now: Date;
  month?: Date;
}

export interface ListAuthoringAiUsageForReconciliation {
  month: Date;
  billingKey: string;
  afterAttemptId?: string;
  limit: number;
}

export interface AuthoringAiUsageReconciliationRow {
  attemptId: string;
  billingKey: string;
  providerRequestId: string | null;
  operation: AuthoringAiOperation;
  route: AuthoringAiAttemptRoute;
  reservedAt: Date;
  expiresAt: Date;
  outcome: AuthoringAiAttemptOutcome | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedUsdMicros: string | null;
  reservedUsdMicros: string | null;
  billedUsdMicros: string | null;
  reconciledAt: Date | null;
}

export interface AuthoringAiUsageSummary {
  reported: number;
  pending: number;
  missing: number;
  unmetered: number;
  unpriced: number;
  overLimit: number;
  budgetExceeded: number;
  reconciled: number;
  // Monthly totals can exceed Number.MAX_SAFE_INTEGER and remain exact across API serialization.
  inputTokens: string;
  outputTokens: string;
  reservedTokens: string;
  estimatedUsdMicros: string;
  reservedUsdMicros: string;
  billedUsdMicros: string;
}

export function monthStart(now: Date, offset = 0) {
  const start = new Date(now);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() + offset);
  return start;
}

function validInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function isAuthoringAiBillingKey(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && /^[a-f0-9]+$/.test(value);
}

export function isAuthoringAiProviderRequestId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    /^[A-Za-z0-9]/.test(value) &&
    !/[^A-Za-z0-9._:-]/.test(value)
  );
}

export function validUsageBudget(input: AuthoringAiUsageBudget) {
  if (!input?.basis) return false;
  const { basis, monthlyTokenLimit, monthlyUsdMicrosLimit } = input;
  return (
    authoringAiAttemptRoutes.includes(basis.route) &&
    isAuthoringAiBillingKey(basis.billingKey) &&
    validInteger(basis.inputTokenLimit, 1, 10_000_000) &&
    validInteger(basis.outputTokenLimit, 1, 10_000_000) &&
    ((basis.inputUsdMicrosPerMillion === null &&
      basis.outputUsdMicrosPerMillion === null &&
      monthlyUsdMicrosLimit === null) ||
      (validInteger(basis.inputUsdMicrosPerMillion, 0, 1_000_000_000) &&
        validInteger(basis.outputUsdMicrosPerMillion, 0, 1_000_000_000))) &&
    (monthlyTokenLimit === null || validInteger(monthlyTokenLimit, 0, 1_000_000_000_000)) &&
    (monthlyUsdMicrosLimit === null || validInteger(monthlyUsdMicrosLimit, 0, 1_000_000_000_000))
  );
}

export function validReconciliation(input: ReconcileAuthoringAiUsage) {
  return (
    validAttemptId(input.attemptId) &&
    isAuthoringAiBillingKey(input.billingKey) &&
    isAuthoringAiProviderRequestId(input.providerRequestId) &&
    validInteger(input.billedUsdMicros, 0) &&
    Number.isFinite(input.now.getTime()) &&
    (input.month === undefined || Number.isFinite(input.month.getTime()))
  );
}

export function validReconciliationList(input: ListAuthoringAiUsageForReconciliation) {
  return (
    isAuthoringAiBillingKey(input.billingKey) &&
    Number.isFinite(input.month.getTime()) &&
    (input.afterAttemptId === undefined || validAttemptId(input.afterAttemptId)) &&
    validInteger(input.limit, 1, AUTHORING_AI_RECONCILIATION_MAX_PAGE)
  );
}

export type StoredUsage = AuthoringAiUsageBudget & {
  reported: Pick<AuthoringAiReportedUsage, "inputTokens" | "outputTokens"> | null;
  providerRequestId: string | null;
  billedUsdMicros: bigint | null;
  reconciledAt: number | null;
  budgetExceeded: boolean;
};

export interface StoredAttempt {
  workspaceId: string;
  operation: AuthoringAiOperation;
  reservedAt: number;
  expiresAt: number;
  outcome: AuthoringAiAttemptOutcome | null;
  route: AuthoringAiAttemptRoute | null;
  usage: StoredUsage | null;
}

export function activeAttempt(attempt: StoredAttempt, now: Date) {
  const time = now.getTime();
  return (
    attempt.outcome === null &&
    (attempt.usage?.billedUsdMicros ?? null) === null &&
    attempt.reservedAt <= time &&
    attempt.expiresAt > time
  );
}

export function inUsageMonth(attempt: StoredAttempt, month: Date) {
  return (
    attempt.reservedAt >= monthStart(month).getTime() &&
    attempt.reservedAt < monthStart(month, 1).getTime()
  );
}

export function newUsage(input: AuthoringAiUsageBudget): StoredUsage {
  return {
    basis: { ...input.basis },
    monthlyTokenLimit: input.monthlyTokenLimit,
    monthlyUsdMicrosLimit: input.monthlyUsdMicrosLimit,
    reported: null,
    providerRequestId: null,
    billedUsdMicros: null,
    reconciledAt: null,
    budgetExceeded: false,
  };
}

export function reportedUsage(usage: FinishAuthoringAiAttempt["usage"]): StoredUsage["reported"] {
  return usage && validInteger(usage.inputTokens, 0) && validInteger(usage.outputTokens, 0)
    ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
    : null;
}

export function finishRequestId(input: FinishAuthoringAiAttempt) {
  const reportedId = input.usage?.providerRequestId;
  const directId = input.providerRequestId;
  if (isAuthoringAiProviderRequestId(directId)) {
    return isAuthoringAiProviderRequestId(reportedId) && reportedId !== directId ? null : directId;
  }
  return isAuthoringAiProviderRequestId(reportedId) ? reportedId : null;
}

function priceUsage(basis: AuthoringAiUsageBasis, inputTokens: number, outputTokens: number) {
  if (basis.inputUsdMicrosPerMillion === null || basis.outputUsdMicrosPerMillion === null)
    return null;
  return (
    (BigInt(inputTokens) * BigInt(basis.inputUsdMicrosPerMillion) +
      BigInt(outputTokens) * BigInt(basis.outputUsdMicrosPerMillion) +
      999_999n) /
    1_000_000n
  );
}

function estimatedCost(usage: StoredUsage) {
  return usage.reported
    ? priceUsage(usage.basis, usage.reported.inputTokens, usage.reported.outputTokens)
    : null;
}

export function reservedCost(usage: StoredUsage) {
  return priceUsage(usage.basis, usage.basis.inputTokenLimit, usage.basis.outputTokenLimit);
}

type UsageCharge = { tokens: bigint; usdMicros: bigint };

export function usageCharge(usage: StoredUsage): UsageCharge {
  return {
    tokens: usage.reported
      ? BigInt(usage.reported.inputTokens) + BigInt(usage.reported.outputTokens)
      : BigInt(usage.basis.inputTokenLimit) + BigInt(usage.basis.outputTokenLimit),
    // A verified USD bill can replace either an estimate or a hold without resolving missing tokens.
    usdMicros: usage.billedUsdMicros ?? estimatedCost(usage) ?? reservedCost(usage) ?? 0n,
  };
}

export function usageIncreaseExceedsBudget(
  total: UsageCharge,
  before: UsageCharge,
  after: UsageCharge,
  limits: UsageLimits,
) {
  return (
    (limits.monthlyTokenLimit !== null &&
      after.tokens > before.tokens &&
      total.tokens - before.tokens + after.tokens > BigInt(limits.monthlyTokenLimit)) ||
    (limits.monthlyUsdMicrosLimit !== null &&
      after.usdMicros > before.usdMicros &&
      total.usdMicros - before.usdMicros + after.usdMicros > BigInt(limits.monthlyUsdMicrosLimit))
  );
}

export const noCharge: UsageCharge = { tokens: 0n, usdMicros: 0n };

export function hasUsageLimits(limits: UsageLimits) {
  return limits.monthlyTokenLimit !== null || limits.monthlyUsdMicrosLimit !== null;
}

export function reserveExceedsBudget(
  { total, unqualified }: { total: UsageCharge; unqualified: boolean },
  usage: StoredUsage,
) {
  const charge = usageCharge(usage);
  return (
    unqualified ||
    (usage.monthlyTokenLimit !== null &&
      total.tokens + charge.tokens > BigInt(usage.monthlyTokenLimit)) ||
    (usage.monthlyUsdMicrosLimit !== null &&
      total.usdMicros + charge.usdMicros > BigInt(usage.monthlyUsdMicrosLimit))
  );
}

export function exceedsQualifiedCeiling(usage: StoredUsage, proposed: StoredUsage) {
  const priorCost = reservedCost(usage);
  const proposedCost = reservedCost(proposed);
  return (
    // A prior overage only challenges the new qualification if the new ceiling cannot cover it.
    usage.basis.billingKey === proposed.basis.billingKey &&
    ((usage.reported !== null &&
      (usage.reported.inputTokens >
        Math.max(proposed.basis.inputTokenLimit, usage.basis.inputTokenLimit) ||
        usage.reported.outputTokens >
          Math.max(proposed.basis.outputTokenLimit, usage.basis.outputTokenLimit))) ||
      (proposed.monthlyUsdMicrosLimit !== null &&
        usage.billedUsdMicros !== null &&
        priorCost !== null &&
        proposedCost !== null &&
        usage.billedUsdMicros > priorCost &&
        usage.billedUsdMicros > proposedCost))
  );
}

export function reconciliationStatus(
  attempt: StoredAttempt | undefined,
  input: ReconcileAuthoringAiUsage,
) {
  const usage = attempt?.usage;
  if (
    !attempt ||
    !usage ||
    usage.basis.billingKey !== input.billingKey ||
    input.now.getTime() < attempt.reservedAt ||
    attempt.outcome === "canceled" ||
    activeAttempt(attempt, input.now) ||
    (input.month && !inUsageMonth(attempt, input.month))
  )
    return "unavailable";
  if (usage.providerRequestId !== null && usage.providerRequestId !== input.providerRequestId)
    return "conflict";
  if (usage.billedUsdMicros !== null)
    return usage.billedUsdMicros === BigInt(input.billedUsdMicros) ? "unchanged" : "conflict";
  return "reconcile";
}

export function reconciliationRow(
  attemptId: string,
  attempt: StoredAttempt,
  usage: StoredUsage,
): AuthoringAiUsageReconciliationRow {
  return {
    attemptId,
    billingKey: usage.basis.billingKey,
    providerRequestId: usage.providerRequestId,
    operation: attempt.operation,
    route: usage.basis.route,
    reservedAt: new Date(attempt.reservedAt),
    expiresAt: new Date(attempt.expiresAt),
    outcome: attempt.outcome,
    inputTokens: usage.reported?.inputTokens ?? null,
    outputTokens: usage.reported?.outputTokens ?? null,
    estimatedUsdMicros: estimatedCost(usage)?.toString() ?? null,
    reservedUsdMicros: reservedCost(usage)?.toString() ?? null,
    billedUsdMicros: usage.billedUsdMicros?.toString() ?? null,
    reconciledAt: usage.reconciledAt === null ? null : new Date(usage.reconciledAt),
  };
}

export function emptyUsageSummary(): AuthoringAiUsageSummary {
  return {
    reported: 0,
    pending: 0,
    missing: 0,
    unmetered: 0,
    unpriced: 0,
    overLimit: 0,
    budgetExceeded: 0,
    reconciled: 0,
    inputTokens: "0",
    outputTokens: "0",
    reservedTokens: "0",
    estimatedUsdMicros: "0",
    reservedUsdMicros: "0",
    billedUsdMicros: "0",
  };
}

export function addUsage(summary: AuthoringAiUsageSummary, attempt: StoredAttempt, now: Date) {
  if (attempt.outcome === "canceled") return;
  const usage = attempt.usage;
  if (!usage) {
    summary.unmetered += 1;
    return;
  }

  const { basis, reported } = usage;
  const upperCost = reservedCost(usage);
  if (
    (reported &&
      (reported.inputTokens > basis.inputTokenLimit ||
        reported.outputTokens > basis.outputTokenLimit)) ||
    (upperCost !== null && usage.billedUsdMicros !== null && usage.billedUsdMicros > upperCost)
  )
    summary.overLimit += 1;
  if (reported) {
    summary.reported += 1;
    summary.inputTokens = (BigInt(summary.inputTokens) + BigInt(reported.inputTokens)).toString();
    summary.outputTokens = (
      BigInt(summary.outputTokens) + BigInt(reported.outputTokens)
    ).toString();
  } else {
    if (activeAttempt(attempt, now)) summary.pending += 1;
    else summary.missing += 1;
    summary.reservedTokens = (
      BigInt(summary.reservedTokens) + usageCharge(usage).tokens
    ).toString();
  }
  if (usage.budgetExceeded) summary.budgetExceeded += 1;
  if (usage.billedUsdMicros !== null) {
    summary.reconciled += 1;
    summary.billedUsdMicros = (BigInt(summary.billedUsdMicros) + usage.billedUsdMicros).toString();
  } else if (basis.inputUsdMicrosPerMillion === null) {
    summary.unpriced += 1;
  } else if (reported) {
    summary.estimatedUsdMicros = (
      BigInt(summary.estimatedUsdMicros) + estimatedCost(usage)!
    ).toString();
  } else {
    summary.reservedUsdMicros = (
      BigInt(summary.reservedUsdMicros) + reservedCost(usage)!
    ).toString();
  }
}
