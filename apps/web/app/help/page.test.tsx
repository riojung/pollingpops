import { supportedLocales, type WorkspaceCapabilityUnavailableReason } from "@openround/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../components/locale-provider";
import type * as ContextualHelp from "../../lib/contextual-help";
import { loadMessages, localeDomainsForPath } from "../../lib/i18n/catalog";
import { workspacePageEnglishMessages } from "../../lib/i18n/domains/workspace-pages";
import { withEnglishLocale } from "../../test-utils/english-locale";

const fixtures = vi.hoisted(() => ({
  query: "",
  evidenceMissing: false,
  workspace: {
    canEdit: true,
    loading: false,
    error: "",
    creator: { role: "owner" as "owner" | "editor" | "viewer" },
    workspace: { permissions: { manageWorkspace: true, managePeople: true, manageBilling: true } },
    entitlements: { csvExport: true },
    csvExportUnavailableReason: undefined as WorkspaceCapabilityUnavailableReason | undefined,
    productFeatures: {
      roundExperiences: true,
      audiencePulse: true,
      roomChat: true,
      uxBeta: true,
      recoveryRehearsal: true,
      practiceAssignments: true,
      workspaceShell: true,
      builderV2: true,
      presentations: true,
      presentationRealtime: true,
      liveFlexMode: true,
      questionHealth: false,
      groups: true,
      discover: true,
    },
  },
}));

vi.mock("../../components/workspace/workspace-shell", () => ({
  WorkspacePage: ({
    children,
    requireBeta,
    title,
  }: {
    children: ReactNode;
    requireBeta?: boolean;
    title: string;
  }) => (
    <main>
      <h1>{title}</h1>
      <span data-require-beta={String(requireBeta)} />
      {children}
    </main>
  ),
}));

vi.mock("../../components/workspace/workspace-provider", () => ({
  useWorkspace: () => fixtures.workspace,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/help",
  useSearchParams: () => new URLSearchParams(fixtures.query),
}));

vi.mock("../../lib/contextual-help", async (importOriginal) => {
  const original = await importOriginal<typeof ContextualHelp>();
  return {
    ...original,
    contextualHelpEvidence: (...args: Parameters<typeof original.contextualHelpEvidence>) =>
      fixtures.evidenceMissing ? null : original.contextualHelpEvidence(...args),
  };
});

import HelpPage from "./page";

function contextualHelpMarkup(node = withEnglishLocale(<HelpPage />)) {
  const markup = renderToStaticMarkup(node);
  return markup.match(/<section[^>]*id="contextual-help"[\s\S]*?<\/section>/)?.[0] ?? "";
}

describe("Help centre video guides", () => {
  beforeEach(() => {
    fixtures.query = "";
    fixtures.evidenceMissing = false;
    fixtures.workspace.canEdit = true;
    fixtures.workspace.loading = false;
    fixtures.workspace.error = "";
    fixtures.workspace.creator.role = "owner";
    fixtures.workspace.workspace.permissions.manageWorkspace = true;
    fixtures.workspace.workspace.permissions.managePeople = true;
    fixtures.workspace.workspace.permissions.manageBilling = true;
    fixtures.workspace.entitlements.csvExport = true;
    fixtures.workspace.csvExportUnavailableReason = undefined;
    for (const feature of [
      "uxBeta",
      "practiceAssignments",
      "workspaceShell",
      "builderV2",
      "presentations",
      "presentationRealtime",
      "groups",
      "discover",
      "roundExperiences",
      "audiencePulse",
      "roomChat",
    ] as const) {
      fixtures.workspace.productFeatures[feature] = true;
    }
  });

  it("offers nine tasks alongside the existing Help sections", () => {
    const markup = contextualHelpMarkup();

    expect(markup).toContain("Help with a task");
    expect(markup).toContain("What do you want to do?");
    expect(markup.match(/<option /g)).toHaveLength(10);
    expect(markup).toContain('href="#feature-guides"');
    expect(markup).not.toContain("<ol");
  });

  it("opens a selected task with English guide steps, a dated source, and a workspace action", () => {
    fixtures.query = "topic=results";
    const markup = contextualHelpMarkup();

    expect(markup).toContain('<option value="results" selected="">');
    expect(markup).toContain('lang="en-CA"');
    expect(markup).toContain("Open the report");
    expect(markup).toContain("Read recovery with its denominator");
    expect(markup).toContain('href="/resources/guides/reports#steps"');
    expect(markup).toContain("Read results and recovery evidence");
    expect(markup).toMatch(/<time dateTime="\d{4}-\d{2}-\d{2}">Reviewed /);
    expect(markup).toContain("Available in this workspace");
    expect(markup).toContain('href="/results"');
  });

  it.each(["topic=__proto__", "topic=setup&topic=results", "topic=", "topic=results"])(
    "falls back to full guides when %s cannot be verified",
    (query) => {
      fixtures.query = query;
      fixtures.evidenceMissing = query === "topic=results";
      const markup = contextualHelpMarkup();

      expect(markup).toContain("There are no verified steps for this task.");
      expect(markup).toContain('href="#feature-guides"');
      expect(markup).not.toContain("<ol");
      expect(markup).not.toContain("Available in this workspace");
      expect(markup).not.toContain("__proto__");
    },
  );

  it("shows documented export steps with the current workspace reason and no action", () => {
    fixtures.query = "topic=export";
    fixtures.workspace.entitlements.csvExport = false;
    fixtures.workspace.csvExportUnavailableReason = "operator_policy";
    const markup = contextualHelpMarkup();

    expect(markup).toContain("CSV export is disabled by a deployment policy for this workspace.");
    expect(markup).toContain("Export access for a saved session may differ.");
    expect(markup).toContain('href="/resources/guides/reports#steps"');
    expect(markup).not.toContain('href="/results"');
  });

  it("keeps read-only setup guidance informational", () => {
    fixtures.query = "topic=setup";
    fixtures.workspace.creator.role = "viewer";
    const markup = contextualHelpMarkup();

    expect(markup).toContain("This action requires an owner or editor role.");
    expect(markup).toContain('href="/resources/guides/first-round#steps"');
    expect(markup).not.toContain('href="/create"');
  });

  it("shows only the classic setup path when the professional builder is disabled", () => {
    fixtures.query = "topic=setup";
    fixtures.workspace.productFeatures.builderV2 = false;
    const markup = contextualHelpMarkup();

    expect(markup).toContain('href="/dashboard"');
    expect(markup).toContain("Create a checkpoint set in Dashboard");
    expect(markup).not.toContain("Check understanding");
    expect(markup).not.toContain('href="/create"');
  });

  it("offers Preview to viewers and explains the publishing restriction", () => {
    fixtures.query = "topic=editor";
    fixtures.workspace.creator.role = "viewer";
    const markup = contextualHelpMarkup();

    expect(markup).toContain(
      "You can preview a Round. Publishing requires an owner or editor role.",
    );
    expect(markup).toContain("Preview the participant view");
    expect(markup).not.toContain("Publish explicitly");
    expect(markup).toContain('href="/library"');
  });

  it("scopes each administration step to its matching permission", () => {
    fixtures.query = "topic=workspace";
    fixtures.workspace.workspace.permissions.managePeople = false;
    fixtures.workspace.workspace.permissions.manageBilling = false;
    const markup = contextualHelpMarkup();
    const steps = markup.match(/<li>.*?<\/li>/g) ?? [];

    expect(steps.find((step) => step.includes("Rename your workspace"))).toContain(
      "Your account has permission for this action.",
    );
    for (const title of ["Invite with the right role", "Manage billing"]) {
      expect(steps.find((step) => step.includes(title))).toContain("This task is unavailable");
    }
    expect(markup).toContain('href="/account"');
  });

  it.each([true, false])("reflects the workspace management permission (%s)", (manageWorkspace) => {
    fixtures.query = "topic=workspace";
    fixtures.workspace.creator.role = "viewer";
    fixtures.workspace.workspace.permissions.manageWorkspace = manageWorkspace;
    fixtures.workspace.workspace.permissions.managePeople = false;
    fixtures.workspace.workspace.permissions.manageBilling = false;
    const markup = contextualHelpMarkup();

    expect(markup).toContain(
      manageWorkspace
        ? "Your account has permission for this action."
        : "This task is unavailable with your current workspace access.",
    );
    expect(markup.includes('href="/account"')).toBe(manageWorkspace);
  });

  it.each(["loading", "error"] as const)(
    "withholds an earlier workspace action when the snapshot is %s",
    (state) => {
      fixtures.query = "topic=results";
      if (state === "loading") fixtures.workspace.loading = true;
      else fixtures.workspace.error = "Account unavailable";
      const markup = contextualHelpMarkup();

      expect(markup).toContain("Workspace availability could not be confirmed.");
      expect(markup).toContain('href="/resources/guides/reports#steps"');
      expect(markup).not.toContain('href="/results"');
    },
  );

  it("renders both captioned guides, transcripts, and direct next steps", () => {
    const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));

    expect(markup).toContain('data-require-beta="false"');
    expect(markup).toContain('id="quick-start"');
    expect(markup).toContain('id="round-builder-guide"');
    expect(markup).toContain('src="/guides/polling-pops-quick-start.mp4"');
    expect(markup).toContain('src="/guides/polling-pops-user-guide.mp4"');
    expect(markup).toContain('src="/guides/polling-pops-quick-start.vtt"');
    expect(markup).toContain('src="/guides/polling-pops-user-guide.vtt"');
    expect(markup.match(/kind="captions"/g)).toHaveLength(2);
    expect(markup.match(/controls=""/g)).toHaveLength(2);
    expect(markup.match(/preload="none"/g)).toHaveLength(2);
    expect(markup.match(/Read transcript for/g)).toHaveLength(2);
    expect(markup).toContain("Quick start: create your first Round");
    expect(markup).toContain("User guide: interact, recover, and follow up");
    expect(markup).toContain("make your first Polling Pops Round together.");
    expect(markup).toContain("Chat starts off.");
    expect(markup).not.toContain("recorded before the Polling Pops rebrand");
    expect(markup).toContain('href="/help/first-round"');
    expect(markup).toContain('href="/create?type=custom&amp;start=blank"');
  });

  it("shows accurate classic guidance without beta-only media or links", () => {
    fixtures.workspace.productFeatures.uxBeta = false;
    fixtures.workspace.productFeatures.practiceAssignments = false;
    fixtures.workspace.productFeatures.workspaceShell = false;
    fixtures.workspace.productFeatures.builderV2 = false;
    fixtures.workspace.productFeatures.presentations = false;
    fixtures.workspace.productFeatures.groups = false;
    fixtures.workspace.productFeatures.discover = false;

    const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));

    expect(markup).toContain("Use the classic Round workflow");
    expect(markup).toContain("Each availability label applies to the main feature in that guide");
    expect(markup).toContain("Open the dashboard, name a checkpoint set");
    expect(markup).toContain('href="/dashboard"');
    expect(markup).not.toContain("polling-pops-quick-start.mp4");
    expect(markup).not.toContain('href="/create?type=custom&amp;start=starters"');
    expect(markup).not.toContain("Presentations have their own grounded starting methods");
    expect(markup).not.toContain("Groups lets facilitator teams");
  });

  it("keeps quick start available when an advanced capability is unavailable", () => {
    fixtures.workspace.productFeatures.presentations = false;

    const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));

    expect(markup).toContain("The full user-guide video is hidden");
    expect(markup).toContain('href="/help/first-round"');
    expect(markup).toContain("polling-pops-quick-start.mp4");
    expect(markup).not.toContain("polling-pops-user-guide.mp4");
    expect(markup).toContain('href="/create?type=custom&amp;start=blank"');
  });

  it.each(supportedLocales)(
    "explains guide availability labels in %s alongside readable optional guides",
    async (locale) => {
      fixtures.workspace.productFeatures.builderV2 = false;
      fixtures.workspace.productFeatures.presentations = false;
      const domains = localeDomainsForPath("/help");
      const messages = await loadMessages(locale, domains);
      const key = "pages.help.guides.currentDescription";
      const description = messages[key];
      const markup = renderToStaticMarkup(
        <LocaleProvider initialDomains={domains} initialLocale={locale} initialMessages={messages}>
          <HelpPage />
        </LocaleProvider>,
      );

      expect(description).toBeTruthy();
      if (locale !== "en-CA") expect(description).not.toBe(workspacePageEnglishMessages[key]);
      expect(markup).toContain(description);
      expect(markup).toContain('href="/help/presentations"');
      expect(markup).toContain("Presentation authoring unavailable");
      expect(markup).not.toContain('href="/create/presentation"');
    },
  );

  it.each(supportedLocales)(
    "localizes the task picker and export availability in %s",
    async (locale) => {
      fixtures.query = "topic=export";
      fixtures.workspace.entitlements.csvExport = false;
      fixtures.workspace.csvExportUnavailableReason = "plan_limit";
      const domains = localeDomainsForPath("/help");
      const messages = await loadMessages(locale, domains);
      const markup = contextualHelpMarkup(
        <LocaleProvider initialDomains={domains} initialLocale={locale} initialMessages={messages}>
          <HelpPage />
        </LocaleProvider>,
      );

      expect(markup).toContain(`lang="${locale}"`);
      expect(markup).toMatch(/<ol[^>]*lang="en-CA"/);
      expect(markup).toContain("Download report data");
      for (const key of ["contextualHelp.task", "contextualHelp.plan_limit"] as const) {
        expect(messages[key]).toBeTruthy();
        expect(markup).toContain(messages[key]);
      }
      if (locale !== "en-CA") {
        expect(markup).not.toContain("What do you want to do?");
        expect(markup).not.toContain("The current workspace plan does not include CSV export.");
      }
    },
  );

  it("labels Presentation authoring as enabled when the workspace cannot launch live Presentations", () => {
    fixtures.workspace.productFeatures.presentationRealtime = false;
    const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));

    expect(markup).toContain("Presentation authoring enabled");
    expect(markup).not.toContain("Live Presentations enabled");
  });

  it("sends read-only members to Library instead of a creation route", () => {
    fixtures.workspace.canEdit = false;

    const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));

    expect(markup.match(/href="\/library"/g)?.length).toBeGreaterThan(1);
    expect(markup).toContain("Open Library");
    expect(markup).not.toContain('href="/create?type=custom&amp;start=blank"');
    expect(markup).not.toContain("Start a blank Round");
  });

  it.each(["roundExperiences", "audiencePulse", "roomChat"] as const)(
    "hides advanced guidance when %s is disabled",
    (feature) => {
      fixtures.workspace.productFeatures[feature] = false;
      const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));
      expect(markup).toContain("polling-pops-quick-start.mp4");
      expect(markup).not.toContain("polling-pops-user-guide.mp4");
    },
  );

  it("covers each feature with an illustrated searchable written guide", () => {
    const markup = renderToStaticMarkup(withEnglishLocale(<HelpPage />));
    expect(markup).toContain('id="feature-guides"');
    expect(markup).toContain("Written feature guides");
    expect(markup).toContain('type="search"');
    expect(markup).toContain("currently written in English");
    for (const id of [
      "audience-pulse",
      "room-chat",
      "q-and-a",
      "reports",
      "groups",
      "recovery-packs",
      "privacy-and-deletion",
    ])
      expect(markup).toContain(`href="/help/${id}"`);
    expect(markup).toContain('href="#video-guides"');
    expect(markup).toContain("Not enabled here");
  });
});
