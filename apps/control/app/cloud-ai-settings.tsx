import type { CloudAiSettingsRevision, CloudAiSettingsView } from "@openround/control-plane";
import {
  cloudAiProviderPreset,
  cloudAiProviderPresets,
} from "@openround/control-plane/cloud-ai-provider-presets";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

const formats = [
  ["round", "Round"],
  ["presentation", "Presentation"],
  ["survey", "Survey"],
  ["board", "Idea Board"],
] as const;

type CloudAiSave = {
  action: "save";
  expectedVersion: number;
  provider: CloudAiSettingsRevision["provider"];
  model: string;
  apiKey?: string;
  models: CloudAiSettingsRevision["models"];
  monthlyAttemptLimit: number | null;
  monthlyTokenLimit: number | null;
  monthlyUsdMicrosLimit: number | null;
};
export type CloudAiSettingsCommand =
  CloudAiSave | { action: "activate" | "disable"; expectedVersion: number };

type ModelOptions = NonNullable<ReturnType<typeof cloudAiProviderPreset>>["models"];

function usdInputValue(micros: number | null | undefined) {
  return micros == null ? "" : (micros / 1_000_000).toFixed(6).replace(/\.?0+$/, "");
}

function usdMicros(input: string) {
  // Decimal text retains the exact amount at one-millionth of a dollar.
  const match = /^(\d*)(?:\.(\d{1,6}))?$/.exec(input);
  if (!match) return undefined;
  return Number(match[1]) * 1_000_000 + Number((match[2] ?? "").padEnd(6, "0"));
}

function ModelChoices({ models }: { models: ModelOptions }) {
  return models.map(({ id, label }) => (
    <option key={id} value={id}>
      {label}
    </option>
  ));
}

function SettingsEditor({
  settings,
  busy,
  submit,
}: {
  settings: CloudAiSettingsView;
  busy: boolean;
  submit: (command: CloudAiSettingsCommand) => void;
}) {
  const base = settings.pending ?? settings.active;
  const defaultProvider = cloudAiProviderPreset("gemini") ?? cloudAiProviderPresets[0];
  const [providerId, setProviderId] = useState(base?.provider ?? defaultProvider.id);
  const provider = cloudAiProviderPreset(providerId) ?? defaultProvider;
  const savedForProvider = [base, settings.active].find((entry) => entry?.provider === provider.id);
  const hasKey = savedForProvider?.credentialConfigured === true;
  const credential = useRef<HTMLInputElement>(null);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!credential.current || busy) return;

    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "");
    const limit = (key: string) => (value(key) === "" ? null : Number(value(key)));
    const models: CloudAiSave["models"] = {};
    for (const [format] of formats) {
      if (value(format)) models[format] = value(format);
    }
    const cost = value("monthlyCostLimit");
    const costLimit = cost ? usdMicros(cost) : null;
    if (costLimit === undefined) {
      const input = event.currentTarget.elements.namedItem("monthlyCostLimit");
      if (input instanceof HTMLInputElement) {
        input.setCustomValidity("Enter a dollar amount with up to six decimal places.");
        input.reportValidity();
      }
      return;
    }

    const apiKey = credential.current.value.trim();
    credential.current.value = "";
    submit({
      action: "save",
      expectedVersion: settings.version,
      provider: provider.id,
      model: value("model"),
      ...(apiKey ? { apiKey } : {}),
      models,
      monthlyAttemptLimit: limit("monthlyAttemptLimit"),
      monthlyTokenLimit: limit("monthlyTokenLimit"),
      monthlyUsdMicrosLimit: costLimit,
    });
  }

  return (
    <form className="ai-cloud-form" method="post" autoComplete="off" onSubmit={save}>
      <fieldset disabled={busy}>
        <div className="ai-provider-fields">
          <label>
            <span id="ai-cloud-provider-label">Provider</span>
            <select
              aria-labelledby="ai-cloud-provider-label"
              value={provider.id}
              onChange={(event) => {
                const choice = cloudAiProviderPreset(event.target.value);
                if (choice) setProviderId(choice.id);
              }}
            >
              {cloudAiProviderPresets.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span id="ai-cloud-model-label">Model</span>
            <select
              key={provider.id}
              aria-labelledby="ai-cloud-model-label"
              name="model"
              defaultValue={savedForProvider?.model}
              required
            >
              <ModelChoices models={provider.models} />
            </select>
          </label>
          <label>
            API key
            <input
              key={provider.id}
              ref={credential}
              type="password"
              autoComplete="new-password"
              autoCapitalize="none"
              maxLength={4096}
              spellCheck={false}
              required={!hasKey}
              placeholder={hasKey ? "Enter a replacement key" : undefined}
              aria-describedby={hasKey ? "ai-cloud-key-status" : undefined}
            />
          </label>
        </div>
        {hasKey && (
          <p id="ai-cloud-key-status" className="note">
            An API key is saved for this provider. Leave this field blank to keep it.
          </p>
        )}
        <button className="primary" type="submit">
          Save provider settings
        </button>
        <details
          className="ai-cloud-advanced"
          onInvalidCapture={(event) => {
            event.currentTarget.open = true;
          }}
        >
          <summary>Advanced settings</summary>
          <fieldset>
            <legend>Per-format models</legend>
            <div className="ai-provider-fields" key={provider.id}>
              {formats.map(([format, label]) => (
                <label key={format}>
                  <span id={`ai-cloud-${format}-label`}>{label}</span>
                  <select
                    aria-labelledby={`ai-cloud-${format}-label`}
                    name={format}
                    defaultValue={savedForProvider?.models[format] ?? ""}
                  >
                    <option value="">Use the primary model</option>
                    <ModelChoices models={provider.models} />
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Workspace budgets</legend>
            <p className="note">
              Limits apply per workspace each UTC month. Leave a limit blank to use the deployment
              default. Before sending a request, Create with AI reserves up to 16,384 tokens and the
              estimated model cost. Requests are blocked when a reservation exceeds the remaining
              budget.
            </p>
            <div className="ai-provider-fields">
              <label>
                Monthly attempt limit
                <input
                  name="monthlyAttemptLimit"
                  type="number"
                  min={0}
                  max={100_000}
                  step={1}
                  defaultValue={base?.monthlyAttemptLimit ?? ""}
                />
              </label>
              <label>
                Monthly token limit
                <input
                  name="monthlyTokenLimit"
                  type="number"
                  min={0}
                  max={1_000_000_000_000}
                  step={1}
                  defaultValue={base?.monthlyTokenLimit ?? ""}
                />
              </label>
              <label>
                Monthly cost limit (USD)
                <input
                  name="monthlyCostLimit"
                  type="number"
                  min={0}
                  max={1_000_000}
                  step={0.000001}
                  defaultValue={usdInputValue(base?.monthlyUsdMicrosLimit)}
                  onInput={(event) => event.currentTarget.setCustomValidity("")}
                />
              </label>
            </div>
          </fieldset>
        </details>
      </fieldset>
    </form>
  );
}

const successMessages = {
  save: "Provider settings saved.",
  activate: "Provider activated.",
  disable: "Managed provider disabled.",
};

export function CloudAiSettings({
  settings,
  canTest,
  canApprove,
  busy,
  pendingModels,
  pendingApproved,
  onUpdate,
}: {
  settings?: CloudAiSettingsView;
  canTest: boolean;
  canApprove: boolean;
  busy: boolean;
  pendingModels: ReactNode;
  pendingApproved: boolean;
  onUpdate: (command: CloudAiSettingsCommand) => Promise<boolean>;
}) {
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const active = settings?.active;
  const pending = settings?.pending;
  const isBusy = busy || saving;

  async function submit(command: CloudAiSettingsCommand) {
    if (isBusy) return;
    setSaving(true);
    setNotice(undefined);
    try {
      if (await onUpdate(command)) setNotice({ message: successMessages[command.action] });
    } catch (error) {
      setNotice({
        message: error instanceof Error ? error.message : "Provider settings could not be updated.",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="ai-cloud-provider">
      <div className="section-heading">
        <div>
          <h2 id="ai-cloud-provider">Primary provider</h2>
          <p>Used by Create with AI for rounds, presentations, surveys, and idea boards.</p>
        </div>
        {active && <span className="status-pill positive">Active</span>}
      </div>
      {active && (
        <p className="ai-cloud-current">
          <strong>{cloudAiProviderPreset(active.provider)?.label ?? active.provider}</strong>
          {" · "}
          {active.model}
          {active.credentialConfigured && <> · API key saved</>}
        </p>
      )}
      {settings?.available && !canTest && !active && !pending && (
        <p className="note">No managed provider is active.</p>
      )}
      {settings?.available ? (
        canTest && (
          <SettingsEditor
            key={settings.version}
            settings={settings}
            busy={isBusy}
            submit={(command) => void submit(command)}
          />
        )
      ) : (
        <p className="note">Saving a managed cloud provider is unavailable in this deployment.</p>
      )}
      {pending && (
        <div className="ai-cloud-pending">
          <div className="ai-provider-revision-heading">
            <h3>Pending activation</h3>
            <span className={`status-pill${pendingApproved ? " positive" : " warning"}`}>
              {pendingApproved ? "Ready to activate" : "Qualification required"}
            </span>
          </div>
          <p className="note">
            {cloudAiProviderPreset(pending.provider)?.label ?? pending.provider} · {pending.model}
            {pending.credentialConfigured && <> · API key saved</>}
          </p>
          {!pendingApproved && (
            <p className="note">
              Run a synthetic probe for each model. A different operator must approve each model
              before activation.
            </p>
          )}
          {pendingModels}
          {settings.available && canApprove && (
            <button
              className="primary"
              type="button"
              disabled={isBusy || !pendingApproved}
              onClick={() => void submit({ action: "activate", expectedVersion: settings.version })}
            >
              Activate provider
            </button>
          )}
        </div>
      )}
      {settings && active && canApprove && (
        <details className="ai-cloud-advanced">
          <summary>Disable managed provider</summary>
          <p className="note">Create with AI will use the deployment settings after this change.</p>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void submit({ action: "disable", expectedVersion: settings.version })}
          >
            Disable provider
          </button>
        </details>
      )}
      {notice && (
        <p className="notice" role={notice.error ? "alert" : "status"}>
          {notice.message}
        </p>
      )}
    </section>
  );
}
