import type { RoundBrief } from "@openround/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReviewedBriefIdeaBoard } from "./reviewed-brief-idea-board";

vi.mock("../../../components/locale-provider", async () => {
  const { default: messages } = await import("../../../lib/i18n/domains/idea-boards/en-CA");
  return { useLocale: () => ({ t: (key: keyof typeof messages) => messages[key] }) };
});

const brief: RoundBrief = {
  title: "Community garden",
  objective: "Plan a resident workshop.",
  language: "en-CA",
  audience: "Residents",
  durationMinutes: 30,
  style: "Facilitated workshop",
  assumptions: ["Private planning assumption"],
};

function renderReview(ids: string[]) {
  return renderToStaticMarkup(
    <ReviewedBriefIdeaBoard
      locale="en-CA"
      review={{
        available: true,
        brief,
        canSave: ids.length > 0,
        closeReview: vi.fn(),
        draftHref: null,
        error: null,
        retrying: false,
        save: vi.fn(),
        saving: false,
        select: vi.fn(),
        selectTemplate: vi.fn(),
        selected: new Set(ids),
        source: "citations",
        template: {
          choice: null,
          templates: [],
          projection: undefined,
          reload: vi.fn(),
          select: vi.fn(),
          retryProjection: vi.fn(),
          rejectProjection: vi.fn(),
        },
        suggestions: [
          { id: "0", kind: "starter", text: "Send a volunteer survey" },
          { id: "1", kind: "group", text: "Garden access" },
          { id: "2", kind: "prompt", text: "How could the shared garden be easier to use?" },
          { id: "3", kind: "group", text: "Volunteer schedules" },
          { id: "4", kind: "agenda", text: "Discuss scheduling first" },
          { id: "5", kind: "starter", text: "Offer weekend shifts" },
        ],
      }}
    />,
  );
}

function view(markup: string, headingId: string) {
  const opening = new RegExp(`<section[^>]*aria-labelledby="${headingId}"[^>]*>`);
  return markup.split(opening)[1]?.split("</section>")[0] ?? "";
}

describe("reviewed Idea Board workshop preview", () => {
  it("shows the approved description and draft state to participants and keeps notes private", () => {
    const markup = renderReview(["5", "4", "3", "2", "1"]);
    const participant = view(markup, "idea-board-participant-preview-heading");
    const facilitator = view(markup, "idea-board-facilitator-preview-heading");

    expect(participant).toContain("Participant starting view");
    expect(participant).toContain(brief.title);
    expect(participant).toContain("How could the shared garden be easier to use?");
    expect(participant).toContain("The facilitator has not opened collection yet.");
    expect(participant).not.toMatch(
      /Garden access|Volunteer schedules|Discuss scheduling first|Offer weekend shifts/,
    );

    expect(facilitator).toContain("Facilitator setup");
    expect(facilitator).toContain("Discuss scheduling first");
    expect(facilitator).toMatch(/Garden access.*Volunteer schedules/);
    expect(facilitator).toContain("Offer weekend shifts");
    expect(facilitator).not.toContain("Send a volunteer survey");
  });

  it("keeps unapproved fields clear, including when only a private note is approved", () => {
    const empty = renderReview([]);
    expect(view(empty, "idea-board-facilitator-preview-heading")).toContain(
      "No private notes selected.",
    );

    const privateOnly = renderReview(["4"]);
    const participant = view(privateOnly, "idea-board-participant-preview-heading");
    expect(participant).toContain(brief.title);
    expect(participant).toContain("No contribution prompt selected.");
    expect(participant).not.toContain("How could the shared garden be easier to use?");
    expect(view(privateOnly, "idea-board-facilitator-preview-heading")).toContain(
      "Discuss scheduling first",
    );
  });
});
