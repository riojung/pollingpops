import { describe, expect, it } from "vitest";
import {
  applyManagedRoundBriefBudget,
  type ManagedRoundBriefBudget,
} from "../src/managed-round-brief-budget.js";
import type { AuthoringAiExecutionBudget } from "../src/authoring-ai-execution.js";

const base = {
  attempts: {} as AuthoringAiExecutionBudget["attempts"],
  concurrentLimit: 1,
  monthlyLimit: 300,
  primaryRoute: "legacy" as const,
  usage: {
    primary: undefined,
    fallback: undefined,
    monthlyTokenLimit: 90_000,
    monthlyUsdMicrosLimit: 2_000_000,
  },
};

const managed = {
  monthlyAttemptLimit: 400,
  monthlyTokenLimit: 30_000,
  monthlyUsdMicrosLimit: null,
  profile: {
    endpoint: "https://api.openai.com/v1/chat/completions",
    provider: "OpenAI",
    model: "gpt-fixed",
    billingAccount: "managed-cloud",
    inputTokenLimit: 12_000,
    pricing: { inputUsdMicrosPerMillion: 1_000_000, outputUsdMicrosPerMillion: 5_000_000 },
  },
} satisfies ManagedRoundBriefBudget;

describe("managed Create with AI budgets", () => {
  it("prefers the stricter admin or deployment limit and meters the selected model", () => {
    expect(applyManagedRoundBriefBudget(base, managed)).toMatchObject({
      primaryRoute: "primary",
      monthlyLimit: 300,
      concurrentLimit: 1,
      usage: {
        monthlyTokenLimit: 30_000,
        monthlyUsdMicrosLimit: 2_000_000,
        primary: managed.profile,
        fallback: undefined,
      },
    });
  });

  it("retains a zero attempt limit and keeps pricing with optional usage caps", () => {
    expect(
      applyManagedRoundBriefBudget(
        { ...base, usage: undefined },
        {
          ...managed,
          monthlyAttemptLimit: 0,
          monthlyTokenLimit: null,
          monthlyUsdMicrosLimit: null,
        },
      ),
    ).toMatchObject({
      monthlyLimit: 0,
      usage: {
        monthlyTokenLimit: null,
        monthlyUsdMicrosLimit: null,
        primary: managed.profile,
      },
    });
  });
});
