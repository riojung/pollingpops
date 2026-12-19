import type { AuthoringAiRegistryView } from "@openround/control-plane";
import { useState, type FormEvent } from "react";
import {
  customProviderOperationLabels,
  prepareProviderConfiguration,
  providerRoutes,
  type ProviderRoute,
} from "./ai-provider-config";

const budgetSettings = [
  ["Monthly attempts", "AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT"],
  ["Concurrent attempts", "AUTHORING_AI_CONCURRENT_ATTEMPT_LIMIT"],
  ["Monthly tokens", "AUTHORING_AI_MONTHLY_TOKEN_LIMIT"],
  ["Monthly cost (micro-USD)", "AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT"],
];

function ProviderProfileBuilder() {
  const [route, setRoute] = useState<ProviderRoute>("primary");
  const [result, setResult] = useState<ReturnType<typeof prepareProviderConfiguration>>();
  const isSummary = route === "round-summary";

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    setResult(
      prepareProviderConfiguration({
        route,
        id: value("id"),
        revision: Number(value("revision")),
        provider: value("provider"),
        endpoint: value("endpoint"),
        model: value("model"),
        modelVersion: value("modelVersion"),
        processingRegion: value("processingRegion"),
        storageRegion: value("storageRegion"),
        credentialRef: value("credentialRef"),
        credentialVersion: value("credentialVersion"),
        operations: form.getAll("operations").map(String),
      }),
    );
  }

  return (
    <details className="ai-provider-setup-details">
      <summary>Prepare an OpenAI-compatible profile</summary>
      <p>
        Use the approved endpoint, model release, and processing and storage regions. The draft
        starts paused so you can qualify it before activation.
      </p>
      <form
        method="post"
        autoComplete="off"
        onSubmit={prepare}
        onChange={() => setResult(undefined)}
      >
        <div className="ai-provider-fields">
          <label>
            Route
            <select
              value={route}
              onChange={(event) => setRoute(event.target.value as ProviderRoute)}
            >
              {Object.entries(providerRoutes).map(([value, { label }]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Profile ID
            <input name="id" required pattern="[a-z][a-z0-9_\-]{0,63}" />
          </label>
          <label>
            Revision
            <input
              name="revision"
              type="number"
              min={1}
              max={2_147_483_647}
              defaultValue={1}
              required
            />
          </label>
          <label>
            Provider name
            <input name="provider" required maxLength={80} />
          </label>
          <label className="ai-provider-endpoint">
            HTTPS chat completions endpoint
            <input name="endpoint" type="url" required maxLength={2048} spellCheck={false} />
          </label>
          <label>
            Model
            <input name="model" required maxLength={120} />
          </label>
          <label>
            Model version
            <input name="modelVersion" required maxLength={120} />
          </label>
          <label>
            Processing region
            <input name="processingRegion" required maxLength={120} />
          </label>
          <label>
            Storage region
            <input name="storageRegion" required maxLength={120} />
          </label>
          <label>
            Credential slot
            <input
              name="credentialRef"
              pattern="[a-z][a-z0-9_\-]{0,63}"
              required={isSummary}
              aria-describedby="ai-provider-credential-help"
              spellCheck={false}
            />
          </label>
          <label>
            Credential version
            <input
              name="credentialVersion"
              maxLength={120}
              required={isSummary}
              aria-describedby="ai-provider-credential-help"
              spellCheck={false}
            />
          </label>
        </div>
        <p id="ai-provider-credential-help" className="note">
          Enter the slot and version labels from your deployment secrets. Keep API keys in the
          secret configuration for each service.
        </p>
        {isSummary ? (
          <p className="note">Round summaries receive approved report aggregates only.</p>
        ) : (
          <fieldset className="ai-provider-operation-fieldset">
            <legend>Allowed operations</legend>
            {Object.entries(customProviderOperationLabels).map(([operation, label]) => (
              <label key={operation} className="check">
                <input type="checkbox" name="operations" value={operation} />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit">Prepare profile</button>
      </form>
      {result?.ok === false && (
        <ul className="notice" role="alert">
          {result.errors.map((error, index) => (
            <li key={index}>{error}</li>
          ))}
        </ul>
      )}
      {result?.ok && (
        <div className="ai-provider-draft">
          <p role="status">
            Draft ready. Set the profile value in API, jobs, and Control, then restart those
            services and register the revision below.
          </p>
          <label htmlFor="ai-provider-draft-value">{result.variable}</label>
          <textarea
            id="ai-provider-draft-value"
            readOnly
            value={JSON.stringify(result.profile)}
            onFocus={(event) => event.currentTarget.select()}
          />
          <p>
            Set <code>AUTHORING_AI_MODE=openai_compatible</code> in{" "}
            {isSummary ? "API" : "API and jobs"}. For creator-source routes, set{" "}
            <code>AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL=true</code> in all three services.
            {result.alignPrimary && (
              <>
                {" "}
                Match <code>AUTHORING_AI_ENDPOINT</code>, <code>AUTHORING_AI_PROVIDER_NAME</code>,
                and <code>AUTHORING_AI_MODEL</code> to the primary profile in API and jobs.
              </>
            )}
          </p>
          {route === "fallback" && (
            <p>
              Use a different ID or revision and match the primary profile’s processing and storage
              regions.
            </p>
          )}
          <p>
            Once a different operator approves the revision, set its status to <code>active</code>{" "}
            in the deployment when ready.
          </p>
        </div>
      )}
    </details>
  );
}

export default function AiProviderSetup({
  canTest,
  localGemini,
}: {
  canTest: boolean;
  localGemini?: AuthoringAiRegistryView["localGemini"];
}) {
  return (
    <section aria-labelledby="ai-provider-setup">
      <div className="section-heading">
        <div>
          <h2 id="ai-provider-setup">Provider setup</h2>
          <p>Set up a deployment profile, then register, test, and approve its exact revision.</p>
        </div>
      </div>
      <article className="ai-provider-revision">
        <div className="ai-provider-revision-heading">
          <h3>Local Gemini preset</h3>
          {localGemini && (
            <span className={`status-pill${localGemini.selected ? " positive" : ""}`}>
              {localGemini.selected ? "Selected in Control" : "Unselected in Control"}
            </span>
          )}
        </div>
        {localGemini && (
          <p>
            Model <code>{localGemini.model}</code>
          </p>
        )}
        <p>
          Use the hosted Google Gemini API for Round briefs in a development deployment. Set{" "}
          <code>AUTHORING_AI_MODE=local_gemini_default</code> and{" "}
          <code>LOCAL_GEMINI_ENABLED=true</code> for API, jobs, and Control. Load the generation and
          probe keys in the <code>gemini-local</code> slot and qualify the revision before sending
          creator content.
        </p>
      </article>
      <article className="ai-provider-revision">
        <h3>OpenAI-compatible provider</h3>
        {canTest && <ProviderProfileBuilder />}
        <details className="ai-provider-setup-details">
          <summary>Credentials and rotation</summary>
          <p>
            Set <code>AUTHORING_AI_CREDENTIALS</code> in API and jobs and{" "}
            <code>AUTHORING_AI_PROBE_CREDENTIALS</code> in Control through deployment secrets. Use a
            separate credential for probes with the same slot and version labels.
          </p>
          <p>
            For a custom provider, qualify a new revision using a new slot and version before
            switching routes. For the local Gemini preset, increment{" "}
            <code>LOCAL_GEMINI_PROFILE_REVISION</code> and use that number as the new credential
            version. Revoke the old approval and retire the old credentials after switching.
          </p>
        </details>
        <details className="ai-provider-setup-details">
          <summary>Execution budgets</summary>
          <p>Set these limits in the API and jobs deployment. Limits apply per workspace.</p>
          <dl className="ai-profile-details">
            {budgetSettings.map(([label, variable]) => (
              <div key={variable}>
                <dt>{label}</dt>
                <dd>
                  <code>{variable}</code>
                </dd>
              </div>
            ))}
          </dl>
          <p>Token and cost limits require usage profiles matching the configured routes.</p>
        </details>
      </article>
    </section>
  );
}
