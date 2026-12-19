import type { AuthoringAiAttemptSummary } from "@openround/control-plane";

const operationNames: Record<AuthoringAiAttemptSummary["operation"], string> = {
  round_source: "Round source drafting",
  round_brief: "Round briefs and question proposals",
  round_summary: "Round summaries",
  presentation_outline: "Presentation outline",
  presentation_text: "Presentation text",
  presentation_questions: "Presentation questions",
};
const routeNames: Record<keyof AuthoringAiAttemptSummary["routes"], string> = {
  primary: "Primary",
  fallback: "Fallback",
  legacy: "Legacy",
};
const outcomeNames: Record<keyof AuthoringAiAttemptSummary["outcomes"], string> = {
  succeeded: "Succeeded",
  canceled: "Canceled",
  rate_limited: "Rate limited",
  timed_out: "Timed out",
  provider_unavailable: "Provider unavailable",
  invalid_response: "Invalid response",
};
type Usage = NonNullable<AuthoringAiAttemptSummary["usage"]>;
const usageNames = {
  reported: "Reported",
  pending: "Pending",
  missing: "Missing",
  unmetered: "Unmetered",
  unpriced: "Unpriced",
  overLimit: "Above per-call ceiling",
  budgetExceeded: "Budget exceeded",
} satisfies Partial<Record<keyof Usage, string>>;
const amountFormatter = new Intl.NumberFormat("en-US");

function formatUsdMicros(value: string | bigint) {
  const micros = BigInt(value);
  const dollars = amountFormatter.format(micros / 1_000_000n);
  const fraction = String(micros % 1_000_000n)
    .padStart(6, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");
  return `$${dollars}.${fraction}`;
}

export function AuthoringAiUsageWidget({ attempts }: { attempts?: AuthoringAiAttemptSummary[] }) {
  let count = 0;
  let tokens = 0n;
  let cost = 0n;
  let hasTokens = false;
  let hasCost = false;

  for (const { attempts: operationAttempts, usage } of attempts ?? []) {
    count += operationAttempts;
    if (!usage) continue;
    const estimated = BigInt(usage.estimatedUsdMicros);
    tokens += BigInt(usage.inputTokens) + BigInt(usage.outputTokens);
    cost += estimated + BigInt(usage.billedUsdMicros);
    hasTokens ||= usage.reported > 0;
    hasCost ||= usage.reconciled > 0 || estimated > 0n || usage.reported > usage.unpriced;
  }

  return (
    <section className="ai-usage" aria-labelledby="ai-settings-usage">
      <div className="section-heading">
        <div>
          <h2 id="ai-settings-usage">AI usage</h2>
          <p>Across all workspaces this UTC month</p>
        </div>
      </div>
      {attempts ? (
        <>
          <dl className="ai-usage-metrics">
            <div>
              <dt>Attempts</dt>
              <dd>{amountFormatter.format(count)}</dd>
            </div>
            <div>
              <dt>Reported tokens</dt>
              <dd>{hasTokens || count === 0 ? amountFormatter.format(tokens) : "—"}</dd>
            </div>
            <div>
              <dt>Billed and estimated cost</dt>
              <dd>{hasCost || count === 0 ? formatUsdMicros(cost) : "—"}</dd>
            </div>
          </dl>
          <details className="ai-usage-breakdown">
            <summary>View usage breakdown</summary>
            <AuthoringAiAttempts attempts={attempts} />
          </details>
        </>
      ) : (
        <p className="empty">Usage data is unavailable.</p>
      )}
    </section>
  );
}

function formatCounts<Key extends string>(
  counts: Partial<Record<Key, number>>,
  names: Record<Key, string>,
) {
  const keys = Object.keys(names) as Key[];
  return (
    keys
      .filter((key) => counts[key])
      .map((key) => `${names[key]} ${counts[key]}`)
      .join(" · ") || "—"
  );
}

function MonthlyUsage({ attempts }: { attempts: AuthoringAiAttemptSummary[] }) {
  const rows = attempts.flatMap(({ operation, usage }) => (usage ? [{ operation, usage }] : []));
  if (!rows.length) return null;

  return (
    <>
      <h3 id="authoring-ai-provider-usage">Provider usage this UTC month</h3>
      <p className="note">
        Estimated cost covers reported usage awaiting billing. Held budgets include reservations
        with pending or missing usage. Billed totals cover reconciled attempts.
      </p>
      <div className="table-scroll">
        <table aria-labelledby="authoring-ai-provider-usage">
          <thead>
            <tr>
              <th scope="col">Operation</th>
              <th scope="col">Observed input tokens</th>
              <th scope="col">Observed output tokens</th>
              <th scope="col">Estimated cost (USD)</th>
              <th scope="col">Held tokens</th>
              <th scope="col">Held cost (USD)</th>
              <th scope="col">Billed cost (USD)</th>
              <th scope="col">Reconciled attempts</th>
              <th scope="col">Usage and exceptions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ operation, usage }) => (
              <tr key={operation}>
                <th scope="row">{operationNames[operation]}</th>
                <td>{usage.reported ? amountFormatter.format(BigInt(usage.inputTokens)) : "—"}</td>
                <td>{usage.reported ? amountFormatter.format(BigInt(usage.outputTokens)) : "—"}</td>
                <td>{formatUsdMicros(usage.estimatedUsdMicros)}</td>
                <td>{amountFormatter.format(BigInt(usage.reservedTokens))}</td>
                <td>{formatUsdMicros(usage.reservedUsdMicros)}</td>
                <td>{usage.reconciled ? formatUsdMicros(usage.billedUsdMicros) : "—"}</td>
                <td>{amountFormatter.format(usage.reconciled)}</td>
                <td>{formatCounts<keyof typeof usageNames>(usage, usageNames)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function AuthoringAiAttempts({
  attempts,
}: {
  attempts?: AuthoringAiAttemptSummary[];
}) {
  return (
    <section aria-labelledby="authoring-ai-activity">
      <h2 id="authoring-ai-activity">Authoring AI activity</h2>
      {attempts?.length ? (
        <>
          <p className="note">
            Attempt, route, and outcome counts cover the current UTC month. Active reservations and
            expired reservations with unknown outcomes count against workspace budgets for the month
            they were created.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Operation</th>
                  <th>Queued</th>
                  <th>Oldest queued (s)</th>
                  <th>Active reservations</th>
                  <th>Attempts against budget</th>
                  <th>Expired with unknown outcome</th>
                  <th>Routes</th>
                  <th>Outcomes</th>
                </tr>
              </thead>
              <tbody>
                {attempts.map((row) => (
                  <tr key={row.operation}>
                    <td>{operationNames[row.operation]}</td>
                    <td>{row.queued}</td>
                    <td>{row.oldestQueuedAgeSeconds ?? "—"}</td>
                    <td>{row.active}</td>
                    <td>{row.attempts}</td>
                    <td>{row.uncertain}</td>
                    <td>{formatCounts(row.routes, routeNames)}</td>
                    <td>{formatCounts(row.outcomes, outcomeNames)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MonthlyUsage attempts={attempts} />
        </>
      ) : (
        <p className="empty">
          {attempts
            ? "No authoring AI attempts have been recorded this UTC month."
            : "No authoring AI activity summary is available."}
        </p>
      )}
    </section>
  );
}
