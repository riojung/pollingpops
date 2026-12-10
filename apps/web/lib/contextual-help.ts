import { presentationSourceFingerprintDigest } from "@openround/contracts";
import { findHelpGuide, type HelpFeatureGuide } from "./help-feature-guides";

export const contextualHelpTopics = [
  "setup",
  "editor",
  "library",
  "sessions",
  "live",
  "results",
  "export",
  "sharing",
  "workspace",
] as const;

export type ContextualHelpTopic = (typeof contextualHelpTopics)[number];
export type ContextualHelpEvidenceMode = "classic-setup" | "preview-only";

export function contextualHelpTopic(value: unknown): ContextualHelpTopic | undefined {
  return contextualHelpTopics.find((topic) => topic === value);
}

interface HelpEvidenceSelection {
  guideId: string;
  reviewedOn: string;
  reviewedDigest: string;
  stepTitles: readonly string[];
}

type WorkspaceHelpStepPermission = "manageWorkspace" | "managePeople" | "manageBilling";

export const workspaceHelpStepPermissions: ReadonlyMap<string, WorkspaceHelpStepPermission> =
  new Map([
    ["Rename your workspace", "manageWorkspace"],
    ["Invite with the right role", "managePeople"],
    ["Manage billing", "manageBilling"],
  ]);

// Update the date and digest together after reviewing the guide title and selected steps.
const selections = {
  setup: {
    guideId: "first-round",
    reviewedOn: "2026-12-10",
    reviewedDigest: "fab7c682b90ad85f607ab3a761bd764d8551b2abef7623c71a2acf507d108e9f",
    stepTitles: ["Choose a starting point", "Write one question", "Save and check"],
  },
  "classic-setup": {
    guideId: "first-round",
    reviewedOn: "2026-12-10",
    reviewedDigest: "1ab2111a103bde8055880b7cecabf60008d72a0799c363ef225ab23c79ff1c20",
    stepTitles: ["Create a checkpoint set in Dashboard", "Write one question", "Save and check"],
  },
  editor: {
    guideId: "preview-and-publish",
    reviewedOn: "2026-12-10",
    reviewedDigest: "b025e38cd63e9cb3f096dafcdc65af57e941eb13c4cf295a1c2a94a1d8e9444d",
    stepTitles: ["Wait for Saved", "Preview the participant view", "Publish explicitly"],
  },
  "preview-only": {
    guideId: "preview-and-publish",
    reviewedOn: "2026-12-10",
    reviewedDigest: "c0941cf449fcd6167304dcc4c8f21b52e522a0f523dc1a4586670695d04ff3ea",
    stepTitles: ["Preview the participant view"],
  },
  library: {
    guideId: "library",
    reviewedOn: "2026-12-10",
    reviewedDigest: "c830254ba5b6a70dc5af4ccf0c2a8b6c54fbc8ec8d77aedcf0d559e591d14032",
    stepTitles: [
      "Find your content",
      "Keep reusable content organized",
      "Archive instead of deleting",
    ],
  },
  sessions: {
    guideId: "session-history",
    reviewedOn: "2026-12-10",
    reviewedDigest: "21cf8dbe65e27287f0ff488372446e4bedc439642ccce50076270bfc5ede5834",
    stepTitles: ["Choose the content type", "Narrow the list", "Open the right action"],
  },
  live: {
    guideId: "hosting-and-qr",
    reviewedOn: "2026-12-10",
    reviewedDigest: "b88d42904d48b345ac9ee9247cffe96acbc95bbf90766b56e657b7adbd7e209e",
    stepTitles: ["Review host setup", "Share the room", "Start and finish"],
  },
  results: {
    guideId: "reports",
    reviewedOn: "2026-12-10",
    reviewedDigest: "bdf5d7e457ea0a9f76273a9650a8fbcbe9eea830c0380f1ec672cbd7cd39f0b0",
    stepTitles: [
      "Open the report",
      "Inspect the starting evidence",
      "Read recovery with its denominator",
    ],
  },
  export: {
    guideId: "reports",
    reviewedOn: "2026-12-10",
    reviewedDigest: "bb75e40d50e1498b284ad765c9243fe5b2346c707b3ccbe3412369c62a3c8a6e",
    stepTitles: ["Open the report", "Download report data"],
  },
  sharing: {
    guideId: "session-summary-sharing",
    reviewedOn: "2026-12-10",
    reviewedDigest: "d59c83b75ec9527fdb1a8e674ea5bad88228dca9564703818a622f01cdbee5fc",
    stepTitles: [
      "Preview the aggregate summary",
      "Create an expiring link",
      "Copy or revoke the link",
    ],
  },
  workspace: {
    guideId: "workspace-settings",
    reviewedOn: "2026-12-10",
    reviewedDigest: "7ef4ada41133c37c383e523be77a44c4e374ec787eec65a7dc7f7e75389bf045",
    stepTitles: [...workspaceHelpStepPermissions.keys()],
  },
} as const satisfies Record<
  ContextualHelpTopic | ContextualHelpEvidenceMode,
  HelpEvidenceSelection
>;

export const contextualHelpGuideIds: readonly string[] = [
  ...new Set(Object.values(selections).map((selection) => selection.guideId)),
];

interface ContextualHelpEvidence {
  guideTitle: string;
  href: string;
  reviewedOn: string;
  steps: HelpFeatureGuide["steps"];
}

export function contextualHelpEvidence(
  topic: ContextualHelpTopic,
  mode?: ContextualHelpEvidenceMode,
): ContextualHelpEvidence | null {
  let selectionKey: ContextualHelpTopic | ContextualHelpEvidenceMode = topic;
  if (topic === "setup" && mode === "classic-setup") selectionKey = mode;
  if (topic === "editor" && mode === "preview-only") selectionKey = mode;
  const { guideId, reviewedDigest, reviewedOn, stepTitles } = selections[selectionKey];
  const guide = findHelpGuide(guideId);
  if (!guide) return null;

  const steps: Array<HelpFeatureGuide["steps"][number]> = [];
  for (const title of stepTitles) {
    const step = guide.steps.find((item) => item.title === title);
    if (!step) return null;
    steps.push(step);
  }
  const digest = presentationSourceFingerprintDigest(
    JSON.stringify([guide.id, guide.title, steps.map(({ title, body }) => [title, body])]),
  );
  if (digest !== reviewedDigest) return null;

  return {
    guideTitle: guide.title,
    href: `/resources/guides/${guide.id}#steps`,
    reviewedOn,
    steps,
  };
}
