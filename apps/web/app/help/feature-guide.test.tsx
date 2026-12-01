import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findHelpGuide } from "../../lib/help-feature-guides";

const fixtures = vi.hoisted(() => ({
  canEdit: true,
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
    questionHealth: true,
    recoveryPacks: true,
    groups: true,
    discover: true,
  },
}));
vi.mock("../../components/workspace/workspace-provider", () => ({ useWorkspace: () => fixtures }));
import { FeatureGuideContent } from "./feature-guide";

describe("feature guide reading page", () => {
  beforeEach(() => {
    fixtures.canEdit = true;
    for (const feature of Object.keys(
      fixtures.productFeatures,
    ) as (keyof typeof fixtures.productFeatures)[])
      fixtures.productFeatures[feature] = true;
  });

  it("renders steps, prerequisites, success, troubleshooting, and a matching video chapter", () => {
    const markup = renderToStaticMarkup(
      <FeatureGuideContent guide={findHelpGuide("hosting-and-qr")!} />,
    );
    expect(markup).toContain('lang="en-CA"');
    for (const id of [
      "before-you-start",
      "steps",
      "success-check",
      "good-to-know",
      "troubleshooting",
    ])
      expect(markup).toContain(`id="${id}"`);
    expect(markup).toContain("A phone cannot reach the host computer through localhost");
    expect(markup).toContain("At least two separate devices");
    expect(markup).toContain("watch=quick-start&amp;chapter=4#quick-start");
    expect(markup).toContain('href="/library"');
    expect(markup).toContain('href="/help#feature-guides"');
  });

  it("lets readers learn unavailable features without a live feature action", () => {
    fixtures.productFeatures.roomChat = false;
    const markup = renderToStaticMarkup(
      <FeatureGuideContent guide={findHelpGuide("room-chat")!} />,
    );
    expect(markup).toContain("not enabled in this workspace");
    expect(markup).toContain("Step-by-step guide");
    expect(markup).not.toContain("Open session history");
    expect(markup).not.toContain("Watch related chapter");
  });

  it("does not send a viewer into a content-creation workflow", () => {
    fixtures.canEdit = false;
    const markup = renderToStaticMarkup(
      <FeatureGuideContent guide={findHelpGuide("first-round")!} />,
    );
    expect(markup).toContain("Your workspace role is read-only");
    expect(markup).not.toContain('href="/create?type=custom&amp;start=blank"');
    expect(markup).toContain("Watch related chapter");
  });

  it("explains the two Round standings timing options and their audience rules", () => {
    const markup = renderToStaticMarkup(
      <FeatureGuideContent guide={findHelpGuide("timing-and-scoring")!} />,
    );
    expect(markup).toContain("For a scored Round with Leaderboard results");
    expect(markup).toContain("Automatic shows updated scores and ranks");
    expect(markup).toContain("On demand keeps scores and ranks hidden");
    expect(markup).toContain("Show standings after revealing a main checkpoint");
    expect(markup).toContain("Standings hide again when you advance");
    expect(markup).toContain(
      "participants see eligible final standings at the finish in either mode",
    );
    expect(markup).toContain("Display &amp; sound on the dedicated Presenter tab");
    expect(markup).toContain("select Hold final standings");
    expect(markup).toContain(
      "the tab shows Round complete until you select Reveal final standings",
    );
    expect(markup).toContain(
      "This setting affects only that tab and works with either Intermediate standings mode",
    );
  });

  it("describes default live Round clouds, opt-in moderation and the report threshold", () => {
    const markup = renderToStaticMarkup(
      <FeatureGuideContent guide={findHelpGuide("question-types")!} />,
    );
    expect(markup).toContain("Build cloud live is selected by default");
    expect(markup).toContain("The audience sees phrases as soon as they are saved");
    expect(markup).toContain("Review before showing at Round launch");
    expect(markup).toContain(
      "require reveal and at least five approved respondents to show results in reports",
    );
    expect(markup).toContain(
      "Live Presentations also support single- and multiple-selection polls",
    );
    expect(markup).toContain(
      "Ranking is unscored in both live Rounds and eligible live Presentations",
    );
  });

  it("keeps Presentation authoring and offline export distinct from the live rollout", () => {
    fixtures.productFeatures.presentationRealtime = false;
    const markup = renderToStaticMarkup(
      <FeatureGuideContent guide={findHelpGuide("presentations")!} />,
    );
    expect(markup).toContain('href="/create/presentation"');
    expect(markup).toContain("Hosting a new session also requires Live Presentations");
    expect(markup).toContain(
      "Live Presentations and additional Round question formats are enabled independently",
    );
    expect(markup).toContain("Maximum selections to one for single selection or a higher limit");
    expect(markup).toContain("Choices to rank for a full order or a shorter list of priorities");
    expect(markup).toContain("Both formats are unscored");
    expect(markup).toContain("Presentation Open text and Word cloud collect one unscored response");
    expect(markup).toContain(
      "Reveal and close question to show results once there are at least five approved respondents",
    );
    expect(markup).toContain("More options → Export, choose Offline interactive HTML");
    expect(markup).toContain("navigate pages and open detail panels without internet access");
    expect(markup).toContain("Questions are for reading only");
  });

  it("keeps the offline copy instructions readable without a restricted Presentation action", () => {
    const guide = findHelpGuide("presentations")!;
    fixtures.productFeatures.presentations = false;
    const unavailableMarkup = renderToStaticMarkup(<FeatureGuideContent guide={guide} />);
    expect(unavailableMarkup).toContain("not enabled in this workspace");
    expect(unavailableMarkup).toContain("Offline interactive HTML");
    expect(unavailableMarkup).not.toContain('href="/create/presentation"');

    fixtures.productFeatures.presentations = true;
    fixtures.canEdit = false;
    const viewerMarkup = renderToStaticMarkup(<FeatureGuideContent guide={guide} />);
    expect(viewerMarkup).toContain("Your workspace role is read-only");
    expect(viewerMarkup).toContain("Owners and editors can export the published version");
    expect(viewerMarkup).not.toContain('href="/create/presentation"');
  });

  it("uses the dashboard for classic report guidance", () => {
    fixtures.productFeatures.uxBeta = false;
    fixtures.productFeatures.workspaceShell = false;
    const markup = renderToStaticMarkup(<FeatureGuideContent guide={findHelpGuide("reports")!} />);
    expect(markup).toContain('href="/dashboard"');
    expect(markup).not.toContain('href="/results"');
    expect(markup).toContain("not proof of long-term learning");
  });
});
