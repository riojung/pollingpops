import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  RoundQuestionProposalSchema,
  type RoundBrief,
  type RoundBriefInputs,
} from "@openround/contracts";
import { LocaleProvider } from "../../../components/locale-provider";
import { loadMessages, localeDomainsForPath } from "../../../lib/i18n/catalog";
import { RoundBriefInputReview } from "./round-brief-input-review";
import { RoundTemplateSeedSummary } from "./round-template-seed";

vi.mock("next/navigation", () => ({ usePathname: () => "/create/ai" }));

const brief: RoundBrief = {
  title: "Review safe handoffs",
  audience: "Shift leads",
  durationMinutes: 8,
  language: "en-CA",
  style: "Practical",
  objective: "Practice a clear handoff",
  assumptions: [],
};

const structure = [
  { timeLimitSeconds: 45, basePoints: 200, confidence: "required", purpose: "diagnostic" },
  { timeLimitSeconds: 20, basePoints: 120, confidence: "off", purpose: "practice" },
] satisfies NonNullable<RoundBriefInputs["privateTemplate"]>["structure"];
const privateTemplate: NonNullable<RoundBriefInputs["privateTemplate"]> = {
  ref: {
    id: "47f8186e-0ccc-4f99-bd6d-34f453fec492",
    digest: "a".repeat(64),
    mode: "both",
  },
  title: "Source <template>",
  structure,
  experiencePreset: { id: "pops", version: 1 },
};

function review(inputs: RoundBriefInputs) {
  return render(
    <RoundBriefInputReview
      approved={false}
      briefLocale="en-CA"
      excerpts={null}
      generate
      inputs={inputs}
      locale="en-CA"
      prompt={brief.objective}
      questionBrief={brief}
      revision={false}
    />,
  );
}

async function render(element: ReactNode) {
  const domains = localeDomainsForPath("/create/ai");
  return renderToStaticMarkup(
    <LocaleProvider
      initialDomains={domains}
      initialLocale="en-CA"
      initialMessages={await loadMessages("en-CA", domains)}
    >
      {element}
    </LocaleProvider>,
  );
}

describe("private template question input review", () => {
  it("shows the selected layout, exact generation settings, and preset without exposing its pin", async () => {
    const markup = await review({ privateTemplate });
    expect(markup).toContain("Source &lt;template&gt;");
    expect(markup).toContain("Structure and visual style");
    expect(markup).toContain("Diagnostic question");
    expect(markup).toContain("Linked recheck");
    expect(markup).toContain("Time limit: 45 seconds");
    expect(markup).toContain("Points: 200");
    expect(markup).toContain("Required");
    expect(markup).toContain("Candy Pop");
    expect(markup).not.toContain(privateTemplate.ref.digest);
  });

  it("shows only the selected visual style when structure was not chosen", async () => {
    const markup = await review({
      privateTemplate: {
        ...privateTemplate,
        ref: { ...privateTemplate.ref, mode: "style" },
        structure: undefined,
      },
    });
    expect(markup).toContain("Visual style");
    expect(markup).toContain("Candy Pop");
    expect(markup).not.toContain("Points: 200");
    expect(markup).not.toContain("Linked recheck");
  });

  it("reports the proposed settings and current preset in the generated review", async () => {
    const recheckId = randomUUID();
    const questions = structure.map((settings, index) => ({
      ...settings,
      type: "single_select",
      id: index === 0 ? randomUUID() : recheckId,
      delivery: index === 0 ? "main" : "recheck",
      linkedRecheckQuestionId: index === 0 ? recheckId : null,
      conceptKeys: ["handoff"],
      prompt: `A generated handoff prompt for situation ${index + 1}`,
      explanation: "A generated explanation",
      choices: ["Current issue", "Prior shift", "Unrelated incident"].map((label, choiceIndex) => ({
        id: randomUUID(),
        label,
        isCorrect: choiceIndex === 0,
        feedback: "A generated explanation",
      })),
      mediaAlt: null,
      mediaId: null,
      timeLimitSeconds: 30,
    }));
    const proposal = RoundQuestionProposalSchema.parse({
      draft: {
        title: brief.title,
        description: brief.objective,
        questions,
        experiencePreset: { id: "pops", version: 1 },
      },
      templateStructure: true,
      intervention: { title: "Check", body: "Use an example" },
      citations: [],
    });
    const markup = await render(
      <RoundTemplateSeedSummary
        experiencePresetId="focus"
        locale="en-CA"
        proposal={proposal}
        seed={privateTemplate}
      />,
    );
    expect(markup).toContain("Template used");
    expect(markup).toContain("Time limit: 30 seconds");
    expect(markup).toContain("Focus");
    expect(markup).not.toContain("Time limit: 45 seconds");
    expect(markup).not.toContain("Candy Pop");
  });
});
