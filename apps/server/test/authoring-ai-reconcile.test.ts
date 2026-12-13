import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  parseReconciliationCommand,
  readProviderRequestId,
  readReconciliationBillingKey,
  runReconciliationCommand,
} from "../src/authoring-ai-reconcile.js";
import { authoringAiUsageBillingKey } from "../src/authoring-ai-usage-config.js";

const now = new Date("2026-12-03T01:23:45Z");
const month = new Date("2026-11-01T00:00:00Z");
const billingKey = "a".repeat(64);
const attemptId = "a0d494fd-6dc6-42a4-9c47-f17a9194da43";
const common = ["--month", "2026-11", "--billing-key", billingKey];
const apply = ["apply", ...common, "--attempt-id", attemptId, "--billed-usd-micros", "500"];
const confirmation = `2026-11:${attemptId}:500`;

describe("authoring AI usage reconciliation command", () => {
  it("derives keys from the selected route's usage profile without a database or provider", () => {
    const primary = {
      endpoint: "https://primary.example.invalid/v1",
      provider: "primary",
      model: "example-1",
      billingAccount: "billing-a",
      inputTokenLimit: 1000,
    };
    const fallback = { ...primary, billingAccount: "billing-b" };
    const environment = {
      AUTHORING_AI_PRIMARY_USAGE_PROFILE: JSON.stringify(primary),
      AUTHORING_AI_FALLBACK_USAGE_PROFILE: JSON.stringify(fallback),
    };
    expect(readReconciliationBillingKey(["--route", "primary"], environment)).toBe(
      authoringAiUsageBillingKey(primary),
    );
    expect(readReconciliationBillingKey(["--route", "fallback"], environment)).toBe(
      authoringAiUsageBillingKey(fallback),
    );
    expect(() => readReconciliationBillingKey(["--route", "fallback"], {})).toThrow(
      "AUTHORING_AI_FALLBACK_USAGE_PROFILE",
    );
  });

  it("derives the dedicated Round summary key in a summary-only installation", () => {
    const profile = {
      endpoint: "https://round-summary.example.invalid/v1/chat/completions",
      provider: "qualified-report-provider",
      model: "report-model-2026",
      billingAccount: "report-pilot-2026",
      inputTokenLimit: 16384,
      pricing: { inputUsdMicrosPerMillion: 10, outputUsdMicrosPerMillion: 20 },
    };
    const environment = {
      AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: JSON.stringify(profile),
    };
    const expectedDigest = createHash("sha256")
      .update(
        '["report-pilot-2026","https://round-summary.example.invalid/v1/chat/completions","qualified-report-provider","report-model-2026"]',
      )
      .digest("hex");
    expect(authoringAiUsageBillingKey(profile)).toBe(expectedDigest);
    expect(readReconciliationBillingKey(["--route", "round-summary"], environment)).toBe(
      expectedDigest,
    );
    const authoringProfile = JSON.stringify({ ...profile, billingAccount: "authoring" });
    const allRoutes = {
      ...environment,
      AUTHORING_AI_PRIMARY_USAGE_PROFILE: authoringProfile,
      AUTHORING_AI_FALLBACK_USAGE_PROFILE: authoringProfile,
    };
    expect(readReconciliationBillingKey(["--route", "round-summary"], allRoutes)).toBe(
      expectedDigest,
    );
    const embeddedCredential = JSON.stringify({
      ...profile,
      endpoint: "https://user@round-summary.example.invalid/v1/chat/completions",
    });
    for (const invalid of [undefined, "", "{", embeddedCredential]) {
      expect(() =>
        readReconciliationBillingKey(["--route", "round-summary"], {
          ...allRoutes,
          AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: invalid,
        }),
      ).toThrow("Supply a valid AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE.");
    }
    expect(() => readReconciliationBillingKey(["--route", "constructor"], allRoutes)).toThrow(
      "Choose --route",
    );
  });

  it("requires an explicit apply command and matching month, attempt, and amount confirmation", () => {
    expect(() => parseReconciliationCommand(apply, now)).toThrow("--confirm");
    expect(() =>
      parseReconciliationCommand([...apply, "--confirm", `${confirmation}0`], now),
    ).toThrow("--confirm");
    expect(() => parseReconciliationCommand(["list", ...apply.slice(1)], now)).toThrow("Usage");
    expect(() =>
      parseReconciliationCommand(["list", ...common, "--month", "2026-12"], now),
    ).toThrow("Usage");
    expect(() => parseReconciliationCommand(["list", ...common, "--limit", "501"], now)).toThrow(
      "--limit",
    );
    expect(() =>
      parseReconciliationCommand(["list", "--month", "2027-01", "--billing-key", billingKey], now),
    ).toThrow("current or previous UTC month");
  });

  it("returns a bounded list page with only reconciliation metadata", async () => {
    const command = parseReconciliationCommand(["list", ...common, "--limit", "1"], now)!;
    const metadata = {
      attemptId,
      providerRequestId: "req_provider",
      operation: "presentation_outline" as const,
      route: "fallback" as const,
      reservedAt: new Date("2026-11-05T19:01:00Z"),
      expiresAt: new Date("2026-11-05T19:02:00Z"),
      outcome: "succeeded" as const,
      inputTokens: 500,
      outputTokens: 200,
      estimatedUsdMicros: "440",
      reservedUsdMicros: "5600",
      billedUsdMicros: null,
      reconciledAt: null,
    };
    const repository = {
      listUsageForReconciliation: vi.fn().mockResolvedValue([
        {
          ...metadata,
          billingKey,
          workspaceId: "workspace-sentinel",
          source: "source-sentinel",
        },
      ]),
      reconcileUsage: vi.fn(),
    };
    await expect(runReconciliationCommand(command, repository)).resolves.toEqual({
      attempts: [metadata],
      nextAfterAttemptId: attemptId,
    });
    expect(repository.listUsageForReconciliation).toHaveBeenCalledWith({
      month,
      billingKey,
      limit: 1,
    });
    expect(repository.reconcileUsage).not.toHaveBeenCalled();
  });

  it("sends the verified request match and exact USD micros only after confirmation", async () => {
    const command = parseReconciliationCommand([...apply, "--confirm", confirmation], now)!;
    const repository = {
      listUsageForReconciliation: vi.fn(),
      reconcileUsage: vi.fn().mockResolvedValue("reconciled"),
    };
    await expect(runReconciliationCommand(command, repository)).rejects.toThrow("standard input");
    expect(repository.reconcileUsage).not.toHaveBeenCalled();
    await expect(runReconciliationCommand(command, repository, "req_provider")).resolves.toEqual({
      status: "reconciled",
    });
    expect(repository.reconcileUsage).toHaveBeenCalledWith({
      month,
      billingKey,
      attemptId,
      billedUsdMicros: 500,
      now,
      providerRequestId: "req_provider",
    });
    repository.reconcileUsage.mockResolvedValueOnce("unchanged");
    await expect(runReconciliationCommand(command, repository, "req_provider")).resolves.toEqual({
      status: "unchanged",
    });
    repository.reconcileUsage.mockResolvedValueOnce("conflict");
    await expect(runReconciliationCommand(command, repository, "req_provider")).rejects.toThrow(
      "conflicts",
    );
  });

  it("reads only one bounded request ID from standard input", async () => {
    await expect(readProviderRequestId(Readable.from(["req_", "provider\r\n"]))).resolves.toBe(
      "req_provider",
    );
    for (const invalid of [
      "req_provider\nreq_other\n",
      "x".repeat(129),
      "req_provider with-text",
    ]) {
      await expect(readProviderRequestId(Readable.from([invalid]))).rejects.toThrow(
        "standard input",
      );
    }
  });
});
