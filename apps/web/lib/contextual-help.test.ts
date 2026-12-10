import { afterEach, describe, expect, it, vi } from "vitest";
import * as guides from "./help-feature-guides";
import {
  contextualHelpEvidence,
  contextualHelpTopic,
  contextualHelpTopics,
  type ContextualHelpTopic,
} from "./contextual-help";

const guideIds = {
  setup: "first-round",
  editor: "preview-and-publish",
  library: "library",
  sessions: "session-history",
  live: "hosting-and-qr",
  results: "reports",
  export: "reports",
  sharing: "session-summary-sharing",
  workspace: "workspace-settings",
} satisfies Record<ContextualHelpTopic, string>;

afterEach(() => vi.restoreAllMocks());

describe("contextual Help topics", () => {
  it("accepts only the supported topic keys", () => {
    expect(contextualHelpTopics).toEqual(Object.keys(guideIds));
    for (const topic of contextualHelpTopics) expect(contextualHelpTopic(topic)).toBe(topic);
    for (const value of [
      undefined,
      null,
      0,
      ["setup"],
      { topic: "setup" },
      "Setup",
      " setup",
      "setup\n",
      "setup/library",
      "__proto__",
      "constructor",
      "prototype",
    ]) {
      expect(contextualHelpTopic(value)).toBeUndefined();
    }
  });
});

describe("contextual Help evidence", () => {
  it("cites dated steps from the matching public guide for every topic", () => {
    for (const [topic, guideId] of Object.entries(guideIds)) {
      const guide = guides.findHelpGuide(guideId);
      const evidence = contextualHelpEvidence(contextualHelpTopic(topic)!);

      expect(guide).toBeDefined();
      expect(evidence).not.toBeNull();
      expect(evidence!.guideTitle).toBe(guide!.title);
      expect(evidence!.href).toBe(`/resources/guides/${guideId}#steps`);
      expect(evidence!.reviewedOn).toBe("2026-12-10");
      expect(evidence!.steps).not.toHaveLength(0);
      expect(evidence!.steps.length).toBeLessThanOrEqual(3);
      expect(new Set(evidence!.steps).size).toBe(evidence!.steps.length);
      for (const step of evidence!.steps) expect(guide!.steps).toContain(step);
    }
  });

  it("abstains when a public guide or a reviewed step is missing", () => {
    const guide = guides.findHelpGuide("preview-and-publish")!;
    const find = vi.spyOn(guides, "findHelpGuide").mockReturnValue(undefined);
    expect(contextualHelpEvidence("editor")).toBeNull();

    find.mockReturnValue({ ...guide, steps: guide.steps.slice(1) });
    expect(contextualHelpEvidence("editor")).toBeNull();
  });

  it("begins live hosting evidence with the setup step before the lobby opens", () => {
    const guide = guides.findHelpGuide("hosting-and-qr")!;
    const setup = guide.steps.find(({ title }) => title === "Review host setup");

    expect(setup).toBeDefined();
    expect(contextualHelpEvidence("live")?.steps[0]).toBe(setup);
  });

  it("cites Dashboard instructions first for classic setup", () => {
    expect(
      contextualHelpEvidence("setup", "classic-setup")?.steps.map((step) => step.title),
    ).toEqual(["Create a checkpoint set in Dashboard", "Write one question", "Save and check"]);
  });

  it("cites only the preview step when editing is unavailable", () => {
    expect(
      contextualHelpEvidence("editor", "preview-only")?.steps.map((step) => step.title),
    ).toEqual(["Preview the participant view"]);
  });

  it("abstains when a reviewed step's text changes under the same title", () => {
    const guide = guides.findHelpGuide("preview-and-publish")!;
    expect(contextualHelpEvidence("editor")).not.toBeNull();

    vi.spyOn(guides, "findHelpGuide").mockReturnValue({
      ...guide,
      steps: guide.steps.map((step) =>
        step.title === "Wait for Saved" ? { ...step, body: `${step.body} Revised.` } : step,
      ),
    });

    expect(contextualHelpEvidence("editor")).toBeNull();
  });

  it("keeps evidence when an uncited guide step changes", () => {
    const guide = guides.findHelpGuide("hosting-and-qr")!;
    const evidence = contextualHelpEvidence("live");
    vi.spyOn(guides, "findHelpGuide").mockReturnValue({
      ...guide,
      steps: guide.steps.map((step) =>
        step.title === "Use a reachable address"
          ? { ...step, body: `${step.body} Revised.` }
          : step,
      ),
    });

    expect(evidence).not.toBeNull();
    expect(contextualHelpEvidence("live")).toEqual(evidence);
  });
});
