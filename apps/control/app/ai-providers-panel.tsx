import type { AuthoringAiAttemptSummary, AuthoringAiRegistryView } from "@openround/control-plane";
import type { AuthoringAiProbeResult, AuthoringAiRegistryProfile } from "@openround/db";
import AiProviderSetup from "./ai-provider-setup";
import { AuthoringAiUsageWidget } from "./authoring-ai-attempts";
import { CloudAiSettings, type CloudAiSettingsCommand } from "./cloud-ai-settings";

export type AiSettingsData = AuthoringAiRegistryView & {
  authoringAiAttempts?: AuthoringAiAttemptSummary[];
};

type RegisteredProfile = AuthoringAiRegistryView["profiles"][number];
type ConfiguredProfile = NonNullable<AuthoringAiRegistryView["current"]>;
type ProfileRole = "Primary" | "Fallback" | "Round summary";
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

const probeBlockLabels: Record<NonNullable<ConfiguredProfile["probeBlock"]>, string> = {
  structured_output_disabled: "Enable structured output in a new profile revision to run a probe.",
  credential_unavailable: "Load the matching probe credential in Control and restart it.",
  unsupported_configuration: "Check the profile endpoint and credential configuration.",
};

function ProfileDetails({
  profile,
  approvedFingerprint,
}: {
  profile: AuthoringAiRegistryProfile;
  approvedFingerprint?: string;
}) {
  const dataClass = profile.operations.includes("round_summary")
    ? "Approved report aggregates"
    : "Creator source";
  const fields = [
    ["Profile ID", profile.id],
    ["Revision", profile.revision],
    ["Provider", profile.provider],
    ["Model", profile.model],
    ["Model version", profile.modelVersion],
    ["Processing region", profile.processingRegion],
    ["Storage region", profile.storageRegion],
    ["Structured output", profile.structuredOutput ? "Enabled" : "Disabled"],
    ["Data class", dataClass],
    ["Operations", profile.operations.join(", ")],
  ];
  if (profile.credentialRef && profile.credentialVersion) {
    fields.push(["Credential reference", profile.credentialRef]);
    fields.push(["Credential version", profile.credentialVersion]);
  }
  if (approvedFingerprint) fields.push(["Approved provider fingerprint", approvedFingerprint]);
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

function ConfiguredProfilePanel({
  role,
  configured,
  hasApproval,
  requireApproval,
  canTest,
  busy,
  onReview,
}: {
  role: ProfileRole;
  configured: ConfiguredProfile;
  hasApproval: boolean;
  requireApproval: boolean;
  canTest: boolean;
  busy: boolean;
  onReview: (command: AiProviderCommand) => void;
}) {
  const { profile, state, registration, probeAvailable, probeBlock } = configured;
  const { id, revision } = profile;
  const revisionLabel = `${id}, revision ${revision}`;
  const requests = role === "Round summary" ? "Round summary requests" : "creator-source requests";
  return (
    <article className="ai-provider-revision">
      <div className="ai-provider-revision-heading">
        <h3>{role} profile</h3>
        <div className="ai-provider-badges">
          <span className={`status-pill${state === "paused" ? " warning" : ""}`}>
            {state === "paused" ? "Deployment paused" : "Profile active"}
          </span>
          {hasApproval && <span className="status-pill positive">Revision approved</span>}
        </div>
      </div>
      {state === "paused" && <p className="notice">This profile is paused for {requests}.</p>}
      {requireApproval && !hasApproval && (
        <p className="notice">
          This exact profile revision needs approval before it can handle {requests}.
        </p>
      )}
      {registration === "conflict" && (
        <p className="notice">
          This ID and revision are already registered with different settings. Configure a new
          revision to register this profile.
        </p>
      )}
      <ProfileDetails
        profile={profile}
        approvedFingerprint={
          role === "Round summary" && hasApproval ? configured.approvedFingerprint : undefined
        }
      />
      {registration === "unregistered" && (
        <div className="ai-provider-actions">
          <span className="status-pill warning">Unregistered</span>
          {canTest && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onReview({ action: "ai-providers.register", id, revision })}
            >
              Register configured revision<span className="sr-only"> for {revisionLabel}</span>
            </button>
          )}
        </div>
      )}
      {registration !== "conflict" && !probeAvailable && (
        <p className="note">
          A synthetic probe is unavailable for the configured profile.
          {probeBlock && <> {probeBlockLabels[probeBlock]}</>}
        </p>
      )}
    </article>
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
  data: {
    current,
    fallback,
    localGemini,
    roundSummary,
    profiles,
    requireApproval,
    settings,
    managedProfiles = [],
    authoringAiAttempts,
  },
  operatorId,
  canTest,
  canApprove,
  busy,
  onReview,
  onUpdateSettings,
}: {
  data: AiSettingsData;
  operatorId: string;
  canTest: boolean;
  canApprove: boolean;
  busy: boolean;
  onReview: (command: AiProviderCommand) => void;
  onUpdateSettings: (command: CloudAiSettingsCommand) => Promise<boolean>;
}) {
  const configuredProfiles = [
    { role: "Primary", configured: current },
    { role: "Fallback", configured: fallback },
    { role: "Round summary", configured: roundSummary },
  ] as const;
  const matchesConfigured = (
    configured: ConfiguredProfile | null | undefined,
    { id, revision }: ProfileReference,
  ) =>
    configured?.registration === "registered" &&
    configured.profile.id === id &&
    configured.profile.revision === revision;

  const revisionProfiles = [
    ...configuredProfiles,
    ...managedProfiles.map((configured) => ({ role: "Managed", configured }) as const),
  ];
  const pending = settings?.pending;
  const pendingRevisions = pending
    ? profiles.filter(({ profile }) =>
        managedProfiles.some(
          (configured) =>
            configured.profile.revision === pending.qualificationRevision &&
            matchesConfigured(configured, profile),
        ),
      )
    : [];
  const pendingApproved =
    pending != null &&
    [pending.model, ...Object.values(pending.models)].every((model) =>
      pendingRevisions.some(
        ({ profile, status }) => profile.model === model && status === "approved",
      ),
    );
  const history = profiles.filter(
    (row) =>
      !pendingRevisions.includes(row) ||
      row.profile.revision === settings?.active?.qualificationRevision,
  );

  function renderRevision(
    { profile, version, status, test, approved }: RegisteredProfile,
    showModel = false,
  ) {
    const { id, revision } = profile;
    const revisionLabel = `${id}, revision ${revision}`;
    const selected = revisionProfiles.find(({ configured }) =>
      matchesConfigured(configured, profile),
    );
    const canProbeRevision = selected?.configured?.probeAvailable === true;
    const readyForApproval =
      canApprove && canProbeRevision && status === "tested" && test?.result === "passed";
    const testedByOperator = test?.actorId === operatorId;
    return (
      <article className="ai-provider-revision" key={`${id}:${revision}`}>
        <div className="ai-provider-revision-heading">
          <h3>
            {showModel ? profile.model : id} <span>Revision {revision}</span>
          </h3>
          <div className="ai-provider-badges">
            {selected && <span className="status-pill">{selected.role} revision</span>}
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
        {!selected && (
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
        {showModel && !canProbeRevision && status !== "approved" && (
          <p className="note">A synthetic probe is currently unavailable for this model.</p>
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
          {!showModel && canApprove && status === "approved" && (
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
  }

  return (
    <>
      <AuthoringAiUsageWidget attempts={authoringAiAttempts} />
      <CloudAiSettings
        settings={settings}
        canTest={canTest}
        canApprove={canApprove}
        busy={busy}
        pendingModels={pendingRevisions.map((row) => renderRevision(row, true))}
        pendingApproved={pendingApproved}
        onUpdate={onUpdateSettings}
      />
      <details className="ai-deployment-details">
        <summary>Deployment-managed profiles and revision history</summary>
        <section aria-labelledby="ai-provider-configured">
          <div className="section-heading">
            <div>
              <h2 id="ai-provider-configured">Configured profiles</h2>
              <p>Profile settings loaded by Control. Apply matching settings to API and jobs.</p>
            </div>
            {(current || fallback) && (
              <div className="ai-provider-badges">
                <span className={`status-pill${requireApproval ? " warning" : ""}`}>
                  {roundSummary ? "Creator-source approval" : "Approval"}{" "}
                  {requireApproval ? "required" : "optional"}
                </span>
              </div>
            )}
          </div>
          {requireApproval && (current || fallback) && (
            <p className="note">
              The product API and authoring workers enforce this setting after they restart with the
              approval requirement enabled.
            </p>
          )}
          {fallback && (
            <p className="note">
              The product can select the fallback only while the primary is active and before
              sending creator-source data.
            </p>
          )}
          {configuredProfiles.map(({ role, configured }) =>
            configured ? (
              <ConfiguredProfilePanel
                key={role}
                role={role}
                configured={configured}
                hasApproval={profiles.some(
                  ({ profile, status }) =>
                    status === "approved" && matchesConfigured(configured, profile),
                )}
                requireApproval={role === "Round summary" || requireApproval}
                canTest={canTest}
                busy={busy}
                onReview={onReview}
              />
            ) : null,
          )}
          {!current && !fallback && !roundSummary && (
            <p className="empty">No AI provider profile is configured in this deployment.</p>
          )}
          {current && !fallback && <p className="note">No fallback profile is configured.</p>}
        </section>
        <AiProviderSetup canTest={canTest} localGemini={localGemini} />
        <section aria-labelledby="ai-provider-revisions">
          <div className="section-heading">
            <div>
              <h2 id="ai-provider-revisions">Registered revisions</h2>
              <p>Approval requires a passing synthetic probe from another operator.</p>
            </div>
          </div>
          {history.length === 0 && <p className="empty">No revisions have been registered.</p>}
          {history.map((row) => renderRevision(row))}
        </section>
      </details>
    </>
  );
}
