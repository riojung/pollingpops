import { randomUUID } from "node:crypto";
import type { AuthoringAiOperation } from "@openround/contracts";
import {
  createAuthoringAiAttemptRepository,
  type AuthoringAiAttemptOutcome,
  type AuthoringAiAttemptReservation,
  type AuthoringAiAttemptRoute,
  type AuthoringAiReportedUsage,
  type AuthoringAiUsageBudget,
  type Repository,
} from "@openround/db";
import { AUTHORING_AI_PAUSE_RETRY_MS } from "./authoring-ai-policy.js";
import {
  AuthoringAiProviderError,
  authoringAiTransportLimits,
  classifyAuthoringAiProviderFailure,
  type AuthoringAiUsageContext,
} from "./authoring-ai-transport.js";
import { authoringAiUsageBillingKey } from "./authoring-ai-usage-config.js";
import type { AppConfig } from "./config.js";

type Claim = {
  workspaceId: string;
  jobId: string;
  operation: AuthoringAiOperation;
  summaryApprovalId?: string;
  expiresAt: Date;
};

export const AUTHORING_AI_BUDGET_RETRY_MS = 60_000;

export function createAuthoringAiExecutionBudget(repository: Repository, config: AppConfig) {
  const usage = {
    monthlyTokenLimit: config.AUTHORING_AI_MONTHLY_TOKEN_LIMIT ?? null,
    monthlyUsdMicrosLimit: config.AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT ?? null,
    primary: config.AUTHORING_AI_PRIMARY_USAGE_PROFILE,
    fallback: config.AUTHORING_AI_FALLBACK_USAGE_PROFILE,
  };
  const meteringConfigured =
    usage.primary ||
    usage.fallback ||
    usage.monthlyTokenLimit !== null ||
    usage.monthlyUsdMicrosLimit !== null;
  return {
    attempts: createAuthoringAiAttemptRepository(repository),
    monthlyLimit: config.AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT,
    concurrentLimit: config.AUTHORING_AI_CONCURRENT_ATTEMPT_LIMIT,
    primaryRoute: config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL
      ? ("primary" as const)
      : ("legacy" as const),
    ...(meteringConfigured ? { usage } : {}),
  };
}

export type AuthoringAiExecutionBudget = ReturnType<typeof createAuthoringAiExecutionBudget>;

export function authoringAiUsageForRoute(
  budget: AuthoringAiExecutionBudget,
  operation: AuthoringAiOperation,
  route: AuthoringAiAttemptRoute,
): AuthoringAiUsageBudget | "unavailable" | undefined {
  const usage = budget.usage;
  if (!usage) return undefined;
  const profile = route === "fallback" ? usage.fallback : usage.primary;
  const { monthlyTokenLimit, monthlyUsdMicrosLimit } = usage;
  if (!profile)
    return monthlyTokenLimit !== null || monthlyUsdMicrosLimit !== null ? "unavailable" : undefined;
  return {
    basis: {
      route,
      billingKey: authoringAiUsageBillingKey(profile),
      inputTokenLimit: profile.inputTokenLimit,
      outputTokenLimit: authoringAiTransportLimits[operation].maxOutputTokens,
      inputUsdMicrosPerMillion: profile.pricing?.inputUsdMicrosPerMillion ?? null,
      outputUsdMicrosPerMillion: profile.pricing?.outputUsdMicrosPerMillion ?? null,
    },
    monthlyTokenLimit,
    monthlyUsdMicrosLimit,
  };
}

type ExecutionResult<Proposal, Blocked> =
  | { kind: "blocked"; result: Blocked }
  | { kind: "provider_error"; error: unknown }
  | { kind: "invalid_response"; error: unknown }
  | { kind: "proposal"; proposal: Proposal };

export async function executeAuthoringAiAttempt<Proposal, Blocked extends string, Raw = unknown>({
  budget,
  claim,
  currentTime,
  beforeSend,
  defer,
  route,
  send,
  validate,
  complete,
}: {
  budget?: AuthoringAiExecutionBudget;
  claim: Claim;
  currentTime: () => Date;
  beforeSend?: () => Promise<Blocked | null | undefined>;
  defer: (availableAt: Date, reason?: AuthoringAiAttemptReservation) => Promise<Blocked>;
  route: () => AuthoringAiAttemptRoute;
  send: (usage?: AuthoringAiUsageContext) => Promise<Raw>;
  validate: (raw: Raw) => Proposal;
  complete?: (proposal: Proposal) => Promise<void>;
}): Promise<ExecutionResult<Proposal, Blocked>> {
  const attemptId = budget && randomUUID();
  const { timeoutMs } = authoringAiTransportLimits[claim.operation];
  const leaseHasTime = (now: Date) => now.getTime() + timeoutMs < claim.expiresAt.getTime();
  const deferred = async (
    delay = AUTHORING_AI_PAUSE_RETRY_MS,
    reason?: AuthoringAiAttemptReservation,
  ) => ({
    kind: "blocked" as const,
    result: await defer(new Date(currentTime().getTime() + delay), reason),
  });

  let selectedRoute: AuthoringAiAttemptRoute | undefined;
  let usageBudget: AuthoringAiUsageBudget | undefined;
  if (budget?.usage) {
    if (!leaseHasTime(currentTime())) return deferred();
    const blocked = await beforeSend?.();
    if (blocked != null) return { kind: "blocked", result: blocked };
    selectedRoute = route();
    const usage = authoringAiUsageForRoute(budget, claim.operation, selectedRoute);
    if (usage === "unavailable") return deferred();
    usageBudget = usage;
  }

  const reservedAt = currentTime();
  if (budget && attemptId) {
    if (!leaseHasTime(reservedAt)) return deferred();
    const reservation = await budget.attempts
      .reserve({
        ...claim,
        attemptId,
        now: reservedAt,
        monthlyLimit: budget.monthlyLimit,
        concurrentLimit: budget.concurrentLimit,
        usage: usageBudget,
      })
      .catch(() => "unavailable" as const);
    if (reservation !== "reserved")
      return deferred(
        reservation === "budget" ? AUTHORING_AI_BUDGET_RETRY_MS : AUTHORING_AI_PAUSE_RETRY_MS,
        reservation,
      );
  }

  let attemptRoute: AuthoringAiAttemptRoute | undefined;
  let providerRequestId: string | undefined;
  let reportedUsage: AuthoringAiReportedUsage | undefined;
  let outcome: AuthoringAiAttemptOutcome = "canceled";
  try {
    const blocked = await beforeSend?.();
    if (blocked != null) return { kind: "blocked", result: blocked };
    const dispatchTime = currentTime();
    const dispatchRoute = route();
    // The dispatch must fit the original lease and use the route and month that were budgeted.
    if (budget && !leaseHasTime(dispatchTime)) return deferred();
    if (selectedRoute !== undefined && selectedRoute !== dispatchRoute) return deferred();
    if (
      usageBudget &&
      (dispatchTime.getUTCFullYear() !== reservedAt.getUTCFullYear() ||
        dispatchTime.getUTCMonth() !== reservedAt.getUTCMonth())
    )
      return deferred();
    attemptRoute = dispatchRoute;

    let raw: Raw;
    try {
      raw =
        usageBudget && attemptId
          ? await send({
              clientRequestId: attemptId,
              observeUsage: ({ providerRequestId: requestId, inputTokens, outputTokens }) => {
                providerRequestId ??= requestId;
                if (inputTokens !== undefined && outputTokens !== undefined)
                  reportedUsage = { inputTokens, outputTokens };
              },
            })
          : await send();
    } catch (error) {
      outcome =
        error instanceof AuthoringAiProviderError && !error.sent
          ? "canceled"
          : classifyAuthoringAiProviderFailure(error);
      return { kind: "provider_error", error };
    }

    let proposal: Proposal;
    try {
      proposal = validate(raw);
    } catch (error) {
      outcome = "invalid_response";
      return { kind: "invalid_response", error };
    }
    outcome = "succeeded";
    // Synchronous generation can keep the shared lease through its private draft write.
    if (complete) await complete(proposal);
    return { kind: "proposal", proposal };
  } finally {
    if (budget && attemptId) {
      // The reservation already holds the budget. A lost settlement remains conservatively counted.
      await budget.attempts
        .finish({
          attemptId,
          workspaceId: claim.workspaceId,
          now: currentTime(),
          outcome,
          route: attemptRoute,
          providerRequestId,
          usage: reportedUsage,
        })
        .catch(() => undefined);
    }
  }
}
