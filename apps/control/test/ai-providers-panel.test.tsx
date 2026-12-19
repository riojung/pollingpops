import type { AuthoringAiRegistryView } from "@openround/control-plane";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AiProvidersPanel from "../app/ai-providers-panel";

type RegistryRow = AuthoringAiRegistryView["profiles"][number];

const at = "2026-12-02T18:00:00.000Z";
const profile: RegistryRow["profile"] = {
  id: "authoring-primary",
  revision: 4,
  provider: "Example AI",
  model: "creator-model",
  modelVersion: "2026-11-20",
  processingRegion: "canada-west",
  storageRegion: "canada-central",
  structuredOutput: true,
  operations: ["round_source", "presentation_questions"],
};
const current = {
  profile,
  state: "paused",
  registration: "registered",
  probeAvailable: true,
} as const;
const tested: RegistryRow = {
  profile,
  status: "tested",
  version: 2,
  test: { result: "passed", actorId: "test-operator", at },
  approved: null,
};
const approved: RegistryRow = {
  ...tested,
  profile: { ...profile, revision: 3 },
  status: "approved",
  version: 3,
  approved: { actorId: "approval-operator", at },
};
const cloudSettings = {
  available: true,
  version: 0,
  active: null,
  pending: null,
};

function renderRegistry({
  data = { requireApproval: true, current, fallback: null, profiles: [tested, approved] },
  operatorId = "approval-operator",
  canTest = true,
  canApprove = true,
}: {
  data?: AuthoringAiRegistryView;
  operatorId?: string;
  canTest?: boolean;
  canApprove?: boolean;
} = {}) {
  return renderToStaticMarkup(
    <AiProvidersPanel
      data={data}
      operatorId={operatorId}
      canTest={canTest}
      canApprove={canApprove}
      busy={false}
      onReview={vi.fn()}
      onUpdateSettings={vi.fn()}
    />,
  );
}

describe("AI provider registry presentation", () => {
  it("offers a cloud provider, model, and masked key above advanced settings", () => {
    const data = {
      requireApproval: true,
      current,
      fallback: null,
      profiles: [tested, approved],
      settings: cloudSettings,
    };
    const markup = renderRegistry({ data });
    expect(markup).toContain("Primary provider");
    expect(markup).toContain("AI usage");
    expect(markup).toContain("OpenAI");
    expect(markup).toContain("Claude");
    expect(markup).toContain("Gemini");
    expect(markup).toContain('<option value="gemini" selected="">Google Gemini</option>');
    expect(markup).toContain("Save provider settings");
    expect(markup).toContain('type="password"');
    expect(markup).toContain("Advanced settings");
    expect(markup).toContain("Per-format models");
    expect(markup).toContain("Monthly cost limit (USD)");
    expect(markup).not.toContain("<textarea");
    expect(renderRegistry({ data, canTest: false, canApprove: false })).not.toContain(
      'type="password"',
    );
  });

  it("keeps deployment-managed setup and exact revision details available", () => {
    const markup = renderRegistry();
    expect(markup).toContain("Deployment-managed profiles");
    expect(markup).toContain("Local Gemini preset");
    expect(markup).toContain("OpenAI-compatible");
    expect(markup).toContain("Credential slot");
    expect(markup).toContain("AUTHORING_AI_CREDENTIALS");
    expect(markup).toContain("AUTHORING_AI_PROBE_CREDENTIALS");
    expect(markup).toContain("Execution budgets");
    expect(markup).toContain('value="round_source"');
    expect(markup).not.toContain('value="round_brief"');
    expect(renderRegistry({ canTest: false, canApprove: false })).not.toContain("Prepare profile");
  });

  it("reports the selected local model and a missing probe credential without exposing values", () => {
    const markup = renderRegistry({
      data: {
        requireApproval: true,
        localGemini: { selected: true, model: "gemini-local-model" },
        current: {
          ...current,
          probeAvailable: false,
          probeBlock: "credential_unavailable",
        },
        fallback: null,
        profiles: [tested],
      },
    });
    expect(markup).toContain("Selected in Control");
    expect(markup).toContain("gemini-local-model");
    expect(markup).toContain("matching probe credential");
    expect(markup).not.toContain("Run synthetic probe");
  });

  it("shows the local Gemini Round briefs operation and offers qualification", () => {
    const geminiProfile: RegistryRow["profile"] = {
      ...profile,
      id: "google-gemini-local",
      provider: "Google Gemini",
      operations: ["round_brief"],
    };
    const markup = renderRegistry({
      data: {
        requireApproval: true,
        localGemini: { selected: true, model: geminiProfile.model },
        current: { ...current, state: "active", profile: geminiProfile },
        fallback: null,
        profiles: [{ ...tested, profile: geminiProfile }],
      },
    });
    expect(markup).toContain("<dd>round_brief</dd>");
    expect(markup).toContain('Run synthetic probe<span class="sr-only"> for google-gemini-local');
    expect(markup).toContain('Approve revision<span class="sr-only"> for google-gemini-local');
  });

  it("shows approval and aggregate scope for a Round summary provider independently of creator settings", () => {
    const summaryProfile: RegistryRow["profile"] = {
      ...profile,
      id: "summary-primary",
      operations: ["round_summary"],
    };
    const markup = renderRegistry({
      data: {
        current: null,
        fallback: null,
        requireApproval: false,
        roundSummary: { ...current, state: "active", profile: summaryProfile },
        profiles: [{ ...tested, profile: summaryProfile }],
      },
    });
    expect(markup).toContain("Round summary profile");
    expect(markup).toContain("Approved report aggregates");
    expect(markup).toContain("This exact profile revision needs approval");
    expect(markup).toContain("Approve revision");
    expect(markup).not.toContain("No AI provider profile is configured");
    expect(markup).not.toContain("Approved provider fingerprint");
    const fingerprint = "ab".repeat(32);
    const approvedMarkup = renderRegistry({
      data: {
        current: null,
        fallback: null,
        requireApproval: false,
        roundSummary: {
          ...current,
          state: "active",
          profile: summaryProfile,
          approvedFingerprint: fingerprint,
        },
        profiles: [{ ...approved, profile: summaryProfile }],
      },
    });
    expect(approvedMarkup).toContain("Approved provider fingerprint");
    expect(approvedMarkup).toContain(fingerprint);
  });

  it("shows the exact configured metadata and keeps commands hidden from read-only operators", () => {
    const profileWithPrivateValues = {
      ...profile,
      endpoint: "https://private-provider.example",
      token: "PRIVATE_PROVIDER_TOKEN",
    };
    const markup = renderRegistry({
      canTest: false,
      canApprove: false,
      data: {
        requireApproval: true,
        current: { ...current, profile: profileWithPrivateValues },
        fallback: null,
        profiles: [tested, { ...approved, profile: { ...profileWithPrivateValues, revision: 3 } }],
      },
    });
    for (const value of [
      profile.id,
      profile.provider,
      profile.model,
      profile.modelVersion,
      profile.processingRegion,
      profile.storageRegion,
      "Structured output",
      "round_source, presentation_questions",
      "Deployment paused",
      "Approval required",
      "This exact profile revision needs approval",
      "Latest synthetic probe",
      "Last approval",
      at,
      tested.test?.actorId,
      approved.approved?.actorId,
    ]) {
      expect(markup).toContain(value);
    }
    expect(markup).not.toMatch(/<button|private-provider\.example|PRIVATE_PROVIDER_TOKEN/);
  });

  it("offers current-revision qualification during a deployment pause and allows historical revocation", () => {
    const markup = renderRegistry();
    expect(markup).toContain("Deployment paused");
    expect(markup).toContain(
      'Run synthetic probe<span class="sr-only"> for authoring-primary, revision 4',
    );
    expect(markup).toContain(
      'Approve revision<span class="sr-only"> for authoring-primary, revision 4',
    );
    expect(markup).toContain(
      'Revoke approval<span class="sr-only"> for authoring-primary, revision 3',
    );
    expect(markup).not.toContain(
      'Approve revision<span class="sr-only"> for authoring-primary, revision 3',
    );
  });

  it("requires a different operator to approve and retains a failed probe outcome", () => {
    const selfTested = renderRegistry({ operatorId: "test-operator" });
    expect(selfTested).toContain("Another operator must approve this revision");
    expect(selfTested).not.toContain("Approve revision");
    const failed = renderRegistry({
      data: {
        requireApproval: false,
        current,
        fallback: null,
        profiles: [{ ...tested, test: { result: "timed_out", actorId: "test-operator", at } }],
      },
    });
    expect(failed).toContain("Approval optional");
    expect(failed).toContain("Timed out");
    expect(failed).toContain("Run synthetic probe");
    expect(failed).not.toContain("Approve revision");
  });

  it("offers registration only for an unregistered profile and blocks qualification for a conflict or unavailable probe", () => {
    const unregistered = renderRegistry({
      data: {
        requireApproval: true,
        current: { ...current, registration: "unregistered" },
        fallback: null,
        profiles: [],
      },
    });
    expect(unregistered).toContain("Register configured revision");
    expect(unregistered).toContain("No revisions have been registered");

    const conflict = renderRegistry({
      data: {
        requireApproval: true,
        current: { ...current, registration: "conflict" },
        fallback: null,
        profiles: [tested],
      },
    });
    expect(conflict).toContain("registered with different settings");
    expect(conflict).not.toMatch(
      /Register configured revision|Run synthetic probe|Approve revision/,
    );

    const unavailable = renderRegistry({
      data: {
        requireApproval: true,
        current: { ...current, probeAvailable: false },
        fallback: null,
        profiles: [tested],
      },
    });
    expect(unavailable).toContain("A synthetic probe is unavailable");
    expect(unavailable).not.toMatch(/Run synthetic probe|Approve revision/);
  });

  it("shows fallback credential metadata and qualification commands for the exact configured revisions", () => {
    const fallbackProfile = {
      ...profile,
      revision: 5,
      credentialRef: "standby",
      credentialVersion: "v3",
      endpoint: "https://private-standby.example",
      apiKey: "STANDBY_SECRET",
      fingerprint: "STANDBY_DIGEST",
    };
    const fallback = { ...current, profile: fallbackProfile, state: "active" as const };
    const data = {
      requireApproval: true,
      current,
      fallback,
      profiles: [tested, { ...tested, profile: fallbackProfile }],
    };

    const markup = renderRegistry({ data });
    for (const value of [
      "Primary profile",
      "Fallback profile",
      "Credential reference",
      "Credential version",
      "standby",
      "v3",
      "fallback only while the primary is active",
      'Run synthetic probe<span class="sr-only"> for authoring-primary, revision 5',
      'Approve revision<span class="sr-only"> for authoring-primary, revision 5',
      'Run synthetic probe<span class="sr-only"> for authoring-primary, revision 4',
    ]) {
      expect(markup).toContain(value);
    }
    expect(markup).not.toMatch(/private-standby\.example|STANDBY_SECRET|STANDBY_DIGEST/);

    const unregistered = renderRegistry({
      data: {
        ...data,
        fallback: { ...fallback, registration: "unregistered" },
        profiles: [tested],
      },
    });
    expect(unregistered).toContain(
      'Register configured revision<span class="sr-only"> for authoring-primary, revision 5',
    );
  });
});
