import type { AuthoringAiExecutionBudget } from "./authoring-ai-execution.js";
import type { AuthoringAiUsageProfile } from "./authoring-ai-usage-config.js";

export type ManagedRoundBriefBudget = {
  monthlyAttemptLimit: number | null;
  monthlyTokenLimit: number | null;
  monthlyUsdMicrosLimit: number | null;
  profile: AuthoringAiUsageProfile;
};

function tighterLimit(left: number | null, right: number | null): number | null {
  return left === null ? right : right === null ? left : Math.min(left, right);
}

export function applyManagedRoundBriefBudget(
  deployment: AuthoringAiExecutionBudget,
  managed: ManagedRoundBriefBudget,
): AuthoringAiExecutionBudget {
  return {
    ...deployment,
    monthlyLimit: Math.min(
      deployment.monthlyLimit,
      managed.monthlyAttemptLimit ?? deployment.monthlyLimit,
    ),
    primaryRoute: "primary",
    usage: {
      primary: managed.profile,
      fallback: undefined,
      monthlyTokenLimit: tighterLimit(
        deployment.usage?.monthlyTokenLimit ?? null,
        managed.monthlyTokenLimit,
      ),
      monthlyUsdMicrosLimit: tighterLimit(
        deployment.usage?.monthlyUsdMicrosLimit ?? null,
        managed.monthlyUsdMicrosLimit,
      ),
    },
  };
}
