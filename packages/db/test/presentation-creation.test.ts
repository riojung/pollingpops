import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryRepository } from "../src/index.js";
import {
  expectPresentationCreationRecovery,
  expectPresentationCreationAuthority,
  expectPresentationCreationDeletion,
  expectReviewedBriefPresentationCreation,
  expectExtendedPresentationBriefCreation,
  expectSourcePresentationBriefChartApproval,
  expectSourcePresentationBriefCreation,
  expectSourcePresentationBriefDiagramApproval,
  expectSourcePresentationBriefInsertion,
  expectSourcePresentationBriefInteractionApproval,
  expectSourcePresentationBriefTemplateChartStructure,
  expectSourcePresentationBriefTemplateDiagramStructure,
  expectSourcePresentationBriefTemplateFills,
  expectSourcePresentationBriefTemplatePolls,
  expectSourcePresentationBriefTemplateSections,
  expectSourcePresentationBriefTemplateStructure,
  expectSourcePresentationBriefTemplateStyle,
  presentationCreationFixture,
  sourcePresentationBriefFixture,
} from "./support/presentation-creation-conformance.js";
import {
  expectExtendedPresentationBriefTemplateReuse,
  expectSourcePresentationBriefTemplateImages,
  expectSourcePresentationBriefTemplateImagesAndFills,
} from "./support/presentation-template-images-conformance.js";
describe("Presentation creation persistence", () => {
  it("projects the first visible slide without notes and keeps previews workspace scoped", async () => {
    const fixture = await presentationCreationFixture(new MemoryRepository());
    const record = fixture.record();
    const hidden = record.draft.blocks[0]!;
    hidden.hidden = true;
    const visible = structuredClone(hidden);
    visible.id = "00000000-0000-4000-8000-000000000011";
    delete visible.hidden;
    if (visible.kind === "content") visible.speakerNotes = "Private facilitator notes";
    record.draft.blocks.push(visible);
    await fixture.presentations.createPresentation(record);
    const [summary] = await fixture.presentations.listPresentations(fixture.actor.workspaceId);
    expect(summary?.previewBlock?.id).toBe(visible.id);
    expect(JSON.stringify(summary)).not.toContain("Private facilitator notes");
    expect(summary).not.toHaveProperty("draft");
    expect(
      await fixture.presentations.listPresentations("00000000-0000-4000-8000-000000000099"),
    ).toEqual([]);
  });
  it("deduplicates concurrent intent and returns the current edited publication without charging allowance", async () => {
    await expectPresentationCreationRecovery(new MemoryRepository());
  });
  it("binds reviewed brief content in a separate creation intent", async () => {
    await expectReviewedBriefPresentationCreation(new MemoryRepository());
  });
  it("binds a source-backed creation to a live reviewed job and recovers exact saves", async () => {
    await expectSourcePresentationBriefCreation(new MemoryRepository());
  });
  it("rejects a missing pinned template style without creating a draft", async () => {
    const f = await sourcePresentationBriefFixture(new MemoryRepository());
    await f.complete();
    await expect(
      f.presentations.createPresentationFromBriefProposal({
        ...f.intent,
        templateStyle: { id: randomUUID(), digest: "a".repeat(64) },
      }),
    ).rejects.toMatchObject({ code: "TEMPLATE_STYLE_UNAVAILABLE" });
    expect(await f.presentations.listPresentations(f.actor.workspaceId)).toEqual([]);
  });
  it("creates and inserts the approved sixth slide and its poll on exact retry", async () => {
    await expectExtendedPresentationBriefCreation(new MemoryRepository());
  });
  it("applies a current owned template style and recovers the save after template removal", async () => {
    await expectSourcePresentationBriefTemplateStyle(new MemoryRepository());
  });
  it("reuses approved template frames in their original slots and recovers the save after removal", async () => {
    await expectSourcePresentationBriefTemplateStructure(new MemoryRepository());
  });
  it("reuses owned template chart layouts for approved charts and recovers the exact save", async () => {
    await expectSourcePresentationBriefTemplateChartStructure(new MemoryRepository());
  });
  it("reuses owned template sequence layouts for approved diagrams and recovers the exact save", async () => {
    await expectSourcePresentationBriefTemplateDiagramStructure(new MemoryRepository());
  });
  it("saves author fills only in eligible pinned template slots and recovers exact saves", async () => {
    await expectSourcePresentationBriefTemplateFills(new MemoryRepository());
  });
  it("reuses owned template section membership for approved slides and polls and recovers after removal", async () => {
    await expectSourcePresentationBriefTemplateSections(new MemoryRepository());
  });
  it("reuses compatible approved poll timers from an owned template and recovers after removal", async () => {
    await expectSourcePresentationBriefTemplatePolls(new MemoryRepository());
  });
  it("retains only approved template images and recovers the save after revocation", async () => {
    const repository = new MemoryRepository();
    await expectSourcePresentationBriefTemplateImages(repository, (mediaId) => {
      repository.mediaAssets.get(mediaId)!.scanStatus = "rejected";
    });
  });
  it("applies approved template images and fills by original position and recovers after removal", async () => {
    await expectSourcePresentationBriefTemplateImagesAndFills(new MemoryRepository());
  });
  it("applies reviewed template slots through slide six and limits legacy pins to their original slots", async () => {
    const repository = new MemoryRepository();
    await expectExtendedPresentationBriefTemplateReuse(repository, (mediaId) => {
      repository.mediaAssets.get(mediaId)!.scanStatus = "rejected";
    });
  });
  it("inserts reviewed source slides into the specified draft revision and recovers exact saves", async () => {
    await expectSourcePresentationBriefInsertion(new MemoryRepository());
  });
  it("saves only approved source polls alongside their slides", async () => {
    await expectSourcePresentationBriefInteractionApproval(new MemoryRepository());
  });
  it("saves a chart only after explicit approval and recovers exact saves", async () => {
    await expectSourcePresentationBriefChartApproval(new MemoryRepository());
  });
  it("saves an editable sequence only after explicit approval and recovers exact saves", async () => {
    await expectSourcePresentationBriefDiagramApproval(new MemoryRepository());
  });
  it("binds account/workspace and current editor authority before creation or recovery", async () => {
    await expectPresentationCreationAuthority(new MemoryRepository());
  });
  it("retains compact creation identity after target deletion", async () => {
    await expectPresentationCreationDeletion(new MemoryRepository());
  });
});
