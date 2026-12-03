import { randomUUID } from "node:crypto";
import type { AuthoringAiOperation } from "@openround/contracts";
import {
  createAuthoringAiAttemptRepository,
  type AuthoringAiAttemptOutcome,
  type AuthoringAiAttemptRoute,
  type Repository,
} from "@openround/db";
import { AUTHORING_AI_PAUSE_RETRY_MS } from "./authoring-ai-policy.js";
import {
  authoringAiTransportLimits,
  classifyAuthoringAiProviderFailure,
} from "./authoring-ai-transport.js";
import type { AppConfig } from "./config.js";

type Claim = {
  workspaceId: string;
  jobId: string;
  operation: AuthoringAiOperation;
  expiresAt: Date;
};

export const AUTHORING_AI_BUDGET_RETRY_MS = 60_000;

export function createAuthoringAiExecutionBudget(repository: Repository, config: AppConfig) {
  return {
    attempts: createAuthoringAiAttemptRepository(repository),
    monthlyLimit: config.AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT,
    concurrentLimit: config.AUTHORING_AI_CONCURRENT_ATTEMPT_LIMIT,
    primaryRoute: config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL
      ? ("primary" as const)
      : ("legacy" as const),
  };
}

export type AuthoringAiExecutionBudget = ReturnType<typeof createAuthoringAiExecutionBudget>;

type ExecutionResult<Proposal, Blocked> =
  | { kind: "blocked"; result: Blocked }
  | { kind: "provider_error"; error: unknown }
  | { kind: "invalid_response"; error: unknown }
  | { kind: "proposal"; proposal: Proposal };

export async function executeAuthoringAiAttempt<Proposal, Blocked extends string>({
  budget,
  claim,
  currentTime,
  beforeSend,
  defer,
  route,
  send,
  validate,
}: {
  budget?: AuthoringAiExecutionBudget;
  claim: Claim;
  currentTime: () => Date;
  beforeSend?: () => Promise<Blocked | null | undefined>;
  defer: (availableAt: Date) => Promise<Blocked>;
  route: () => AuthoringAiAttemptRoute;
  send: () => Promise<unknown>;
  validate: (raw: unknown) => Proposal;
}): Promise<ExecutionResult<Proposal, Blocked>> {
  const attemptId = budget && randomUUID();
  const timeoutMs = authoringAiTransportLimits[claim.operation].timeoutMs;
  const leaseHasTime = () => currentTime().getTime() + timeoutMs < claim.expiresAt.getTime();
  const deferred = async (delay = AUTHORING_AI_PAUSE_RETRY_MS) => ({
    kind: "blocked" as const,
    result: await defer(new Date(currentTime().getTime() + delay)),
  });
  if (budget && attemptId) {
    if (!leaseHasTime()) return deferred();
    const reservation = await budget.attempts
      .reserve({
        ...claim,
        attemptId,
        now: currentTime(),
        monthlyLimit: budget.monthlyLimit,
        concurrentLimit: budget.concurrentLimit,
      })
      .catch(() => "unavailable" as const);
    if (reservation !== "reserved")
      return deferred(
        reservation === "budget" ? AUTHORING_AI_BUDGET_RETRY_MS : AUTHORING_AI_PAUSE_RETRY_MS,
      );
  }

  let attemptRoute: AuthoringAiAttemptRoute | undefined;
  let outcome: AuthoringAiAttemptOutcome = "canceled";
  try {
    const blocked = await beforeSend?.();
    if (blocked != null) return { kind: "blocked", result: blocked };
    // The original claim must cover the full outbound deadline, even after waiting for policy.
    if (budget && !leaseHasTime()) return deferred();
    attemptRoute = route();

    let raw: unknown;
    try {
      raw = await send();
    } catch (error) {
      outcome = classifyAuthoringAiProviderFailure(error);
      return { kind: "provider_error", error };
    }

    try {
      const proposal = validate(raw);
      outcome = "succeeded";
      return { kind: "proposal", proposal };
    } catch (error) {
      outcome = "invalid_response";
      return { kind: "invalid_response", error };
    }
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
        })
        .catch(() => undefined);
    }
  }
}
