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

function renderRegistry({
  data = { requireApproval: true, current, profiles: [tested, approved] },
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
    />,
  );
}

describe("AI provider registry presentation", () => {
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
        profiles: [],
      },
    });
    expect(unregistered).toContain("Register configured revision");
    expect(unregistered).toContain("No revisions have been registered");

    const conflict = renderRegistry({
      data: {
        requireApproval: true,
        current: { ...current, registration: "conflict" },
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
        profiles: [tested],
      },
    });
    expect(unavailable).toContain("A synthetic probe is unavailable");
    expect(unavailable).not.toMatch(/Run synthetic probe|Approve revision/);
  });
});
