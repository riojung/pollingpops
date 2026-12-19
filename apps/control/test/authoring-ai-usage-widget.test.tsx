import type { AuthoringAiAttemptSummary } from "@openround/control-plane";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuthoringAiUsageWidget } from "../app/authoring-ai-attempts";

type Usage = NonNullable<AuthoringAiAttemptSummary["usage"]>;

const usage: Usage = {
  reported: 1,
  pending: 1,
  missing: 0,
  unmetered: 0,
  unpriced: 0,
  overLimit: 0,
  budgetExceeded: 0,
  reconciled: 1,
  inputTokens: "9007199254741000",
  outputTokens: "1000",
  reservedTokens: "6000",
  estimatedUsdMicros: "16000",
  reservedUsdMicros: "65000",
  billedUsdMicros: "81000",
};

function attempt(overrides: Partial<AuthoringAiAttemptSummary> = {}): AuthoringAiAttemptSummary {
  return {
    operation: "round_brief",
    queued: 0,
    oldestQueuedAgeSeconds: null,
    active: 1,
    attempts: 3,
    uncertain: 0,
    outcomes: { succeeded: 2 },
    routes: { primary: 3 },
    usage,
    ...overrides,
  };
}

describe("AI usage in settings", () => {
  it("totals current month records and opens the existing detailed breakdown", () => {
    const markup = renderToStaticMarkup(
      <AuthoringAiUsageWidget
        attempts={[
          attempt(),
          attempt({
            operation: "presentation_outline",
            attempts: 2,
            usage: { ...usage, inputTokens: "100", outputTokens: "0" },
          }),
        ]}
      />,
    );
    expect(markup).toContain("AI usage");
    expect(markup).toContain("<dt>Attempts</dt><dd>5</dd>");
    expect(markup).toContain("<dt>Reported tokens</dt><dd>9,007,199,254,742,100</dd>");
    expect(markup).toContain("<dt>Billed and estimated cost</dt><dd>$0.194</dd>");
    expect(markup).toContain("<summary>View usage breakdown</summary>");
    expect(markup).toContain("Round briefs and question proposals");
    expect(markup).toContain("Held cost (USD)");
  });

  it("distinguishes no attempts from missing measurements", () => {
    const empty = renderToStaticMarkup(<AuthoringAiUsageWidget attempts={[]} />);
    expect(empty).toContain("<dt>Attempts</dt><dd>0</dd>");
    expect(empty).toContain("<dt>Reported tokens</dt><dd>0</dd>");
    expect(empty).toContain("<dt>Billed and estimated cost</dt><dd>$0.00</dd>");

    const unmetered = renderToStaticMarkup(
      <AuthoringAiUsageWidget attempts={[attempt({ usage: undefined })]} />,
    );
    expect(unmetered).toContain("<dt>Attempts</dt><dd>3</dd>");
    expect(unmetered).toContain("<dt>Reported tokens</dt><dd>—</dd>");
    expect(unmetered).toContain("<dt>Billed and estimated cost</dt><dd>—</dd>");
    expect(renderToStaticMarkup(<AuthoringAiUsageWidget />)).toContain(
      "Usage data is unavailable.",
    );
  });
});
