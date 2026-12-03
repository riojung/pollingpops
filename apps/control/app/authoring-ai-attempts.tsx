import type { AuthoringAiAttemptSummary } from "@openround/control-plane";

const operationNames: Record<AuthoringAiAttemptSummary["operation"], string> = {
  round_source: "Round source drafting",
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
        </>
      ) : (
        <p className="empty">No authoring AI activity summary is available.</p>
      )}
    </section>
  );
}
