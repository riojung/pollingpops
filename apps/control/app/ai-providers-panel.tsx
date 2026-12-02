import type { AuthoringAiRegistryView } from "@openround/control-plane";
import type { AuthoringAiProbeResult, AuthoringAiRegistryProfile } from "@openround/db";

type RegisteredProfile = AuthoringAiRegistryView["profiles"][number];
type ProfileReference = Pick<AuthoringAiRegistryProfile, "id" | "revision">;
type AiProviderCommand = ProfileReference &
  (
    | { action: "ai-providers.register" }
    | {
        action: "ai-providers.test" | "ai-providers.approve" | "ai-providers.revoke";
        expectedVersion: number;
      }
  );

const statusLabels = {
  registered: "Registered",
  tested: "Tested",
  approved: "Approved",
  revoked: "Revoked",
} satisfies Record<RegisteredProfile["status"], string>;

const probeLabels = {
  passed: "Passed",
  http_error: "Provider HTTP error",
  invalid_response: "Invalid response",
  unreachable: "Provider unreachable",
  timed_out: "Timed out",
} satisfies Record<AuthoringAiProbeResult, string>;

function ProfileDetails({ profile }: { profile: AuthoringAiRegistryProfile }) {
  const fields = [
    ["Profile ID", profile.id],
    ["Revision", profile.revision],
    ["Provider", profile.provider],
    ["Model", profile.model],
    ["Model version", profile.modelVersion],
    ["Processing region", profile.processingRegion],
    ["Storage region", profile.storageRegion],
    ["Structured output", profile.structuredOutput ? "Enabled" : "Disabled"],
    ["Operations", profile.operations.join(", ")],
  ];
  return (
    <dl className="ai-profile-details">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ActorDetails({ record }: { record: NonNullable<RegisteredProfile["approved"]> }) {
  return (
    <>
      <time dateTime={record.at}>{record.at}</time> · Operator {record.actorId}
    </>
  );
}

export default function AiProvidersPanel({
  data: { current, profiles, requireApproval },
  operatorId,
  canTest,
  canApprove,
  busy,
  onReview,
}: {
  data: AuthoringAiRegistryView;
  operatorId: string;
  canTest: boolean;
  canApprove: boolean;
  busy: boolean;
  onReview: (command: AiProviderCommand) => void;
}) {
  const configured = current?.registration === "registered" ? current.profile : null;
  const matchesConfigured = ({ id, revision }: ProfileReference) =>
    id === configured?.id && revision === configured.revision;
  const hasApproval = profiles.some(
    ({ profile, status }) => status === "approved" && matchesConfigured(profile),
  );

  return (
    <>
      <section aria-labelledby="ai-provider-configured">
        <div className="section-heading">
          <h2 id="ai-provider-configured">Configured profile</h2>
          <div className="ai-provider-badges">
            <span className={`status-pill${requireApproval ? " warning" : ""}`}>
              {requireApproval ? "Approval required" : "Approval optional"}
            </span>
            {current && (
              <span
                className={`status-pill ${current.state === "paused" ? "warning" : "positive"}`}
              >
                {current.state === "paused" ? "Deployment paused" : "Deployment active"}
              </span>
            )}
          </div>
        </div>
        {requireApproval && (
          <p className="note">
            The product API and authoring workers enforce this setting after they restart with the
            approval requirement enabled.
          </p>
        )}
        {current ? (
          <>
            {current.state === "paused" && (
              <p className="notice">The deployment is paused for creator-source requests.</p>
            )}
            {requireApproval && !hasApproval && (
              <p className="notice">
                This exact profile revision needs approval before it can handle creator-source
                requests.
              </p>
            )}
            {current.registration === "conflict" && (
              <p className="notice">
                This ID and revision are already registered with different settings. Configure a new
                revision to register this profile.
              </p>
            )}
            <ProfileDetails profile={current.profile} />
            {current.registration === "unregistered" && (
              <div className="ai-provider-actions">
                <span className="status-pill warning">Unregistered</span>
                {canTest && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onReview({
                        action: "ai-providers.register",
                        id: current.profile.id,
                        revision: current.profile.revision,
                      })
                    }
                  >
                    Register configured revision
                  </button>
                )}
              </div>
            )}
            {current.registration !== "conflict" && !current.probeAvailable && (
              <p className="note">A synthetic probe is unavailable for the configured profile.</p>
            )}
          </>
        ) : (
          <p className="empty">No AI provider profile is configured in this deployment.</p>
        )}
      </section>
      <section aria-labelledby="ai-provider-revisions">
        <div className="section-heading">
          <div>
            <h2 id="ai-provider-revisions">Registered revisions</h2>
            <p>Approval requires a passing synthetic probe from another operator.</p>
          </div>
        </div>
        {profiles.length === 0 && <p className="empty">No revisions have been registered.</p>}
        {profiles.map(({ profile, version, status, test, approved }) => {
          const { id, revision } = profile;
          const revisionLabel = `${id}, revision ${revision}`;
          const isConfigured = matchesConfigured(profile);
          const canProbeRevision = isConfigured && current?.probeAvailable === true;
          const readyForApproval =
            canApprove && canProbeRevision && status === "tested" && test?.result === "passed";
          const testedByOperator = test?.actorId === operatorId;
          return (
            <article className="ai-provider-revision" key={`${id}:${revision}`}>
              <div className="ai-provider-revision-heading">
                <h3>
                  {id} <span>Revision {revision}</span>
                </h3>
                <div className="ai-provider-badges">
                  {isConfigured && <span className="status-pill">Configured revision</span>}
                  <span
                    className={`status-pill${status === "approved" ? " positive" : status === "revoked" ? " warning" : ""}`}
                  >
                    {statusLabels[status]}
                  </span>
                </div>
              </div>
              {test ? (
                <p>
                  Latest synthetic probe · <strong>{probeLabels[test.result]}</strong> ·{" "}
                  <ActorDetails record={test} />
                </p>
              ) : (
                <p>No synthetic probe recorded.</p>
              )}
              {approved && (
                <p>
                  Last approval · <ActorDetails record={approved} />
                </p>
              )}
              {!isConfigured && (
                <details>
                  <summary>
                    Profile details<span className="sr-only"> for {revisionLabel}</span>
                  </summary>
                  <ProfileDetails profile={profile} />
                </details>
              )}
              {readyForApproval && testedByOperator && (
                <p className="note">
                  Another operator must approve this revision because you ran its latest probe.
                </p>
              )}
              <div className="ai-provider-actions">
                {canTest && canProbeRevision && status !== "approved" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onReview({
                        action: "ai-providers.test",
                        id,
                        revision,
                        expectedVersion: version,
                      })
                    }
                  >
                    Run synthetic probe<span className="sr-only"> for {revisionLabel}</span>
                  </button>
                )}
                {readyForApproval && !testedByOperator && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onReview({
                        action: "ai-providers.approve",
                        id,
                        revision,
                        expectedVersion: version,
                      })
                    }
                  >
                    Approve revision<span className="sr-only"> for {revisionLabel}</span>
                  </button>
                )}
                {canApprove && status === "approved" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onReview({
                        action: "ai-providers.revoke",
                        id,
                        revision,
                        expectedVersion: version,
                      })
                    }
                  >
                    Revoke approval<span className="sr-only"> for {revisionLabel}</span>
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>
    </>
  );
}
