import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  IdeaBoardFacilitatorSetupSchema,
  IdeaBoardStoredSchema,
  PrivateIdeaBoardTemplateSaveSchema,
  PrivateIdeaBoardTemplateUseSchema,
  privateIdeaBoardTemplateDraft,
} from "../src/idea-boards";

it("projects reviewed Board setup without moving participant state or authoring provenance", () => {
  const source = IdeaBoardStoredSchema.parse({
    schemaVersion: 1,
    id: randomUUID(),
    title: "Planning workshop",
    description: "Which next steps should we prioritize?",
    identityMode: "alias",
    moderationEnabled: false,
    voteBudget: 5,
    ideasVisible: true,
    status: "closed",
    closesAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    workspaceId: randomUUID(),
    revision: 8,
    participantLimit: 25,
    createdAt: new Date().toISOString(),
    creationKey: randomUUID(),
    creationHash: "a".repeat(64),
    facilitatorSetup: {
      source: "reviewed_brief",
      version: 1,
      language: "en-CA",
      agenda: "Discuss options, then prioritize",
      suggestedGroups: ["Near term"],
      starterIdeas: ["Publish a checklist"],
    },
    groups: [{ id: randomUUID(), name: "Attendee-created theme" }],
    ideas: [],
    guests: [],
    receipts: [],
  });
  expect(privateIdeaBoardTemplateDraft(source)).toEqual({
    title: source.title,
    description: source.description,
    identityMode: "alias",
    moderationEnabled: false,
    voteBudget: 5,
    facilitatorNotes: {
      agenda: "Discuss options, then prioritize",
      suggestedGroups: ["Near term"],
      starterIdeas: ["Publish a checklist"],
      language: "en-CA",
    },
  });
});

it("accepts editable template notes without assigning an inferred language", () => {
  const notes = { agenda: "", suggestedGroups: [], starterIdeas: [], version: 1 };
  expect(
    IdeaBoardFacilitatorSetupSchema.safeParse({ ...notes, source: "private_template" }).success,
  ).toBe(true);
  expect(
    IdeaBoardFacilitatorSetupSchema.safeParse({ ...notes, source: "reviewed_brief" }).success,
  ).toBe(false);
});

it("limits template requests to a pinned source and reviewed creator defaults", () => {
  expect(
    PrivateIdeaBoardTemplateSaveSchema.safeParse({
      id: randomUUID(),
      sourceId: randomUUID(),
      sourceRevision: 3,
      draft: {},
    }).success,
  ).toBe(false);
  const request = { requestId: randomUUID(), title: "Workshop", description: "" };
  expect(PrivateIdeaBoardTemplateUseSchema.parse(request)).toEqual(request);
  expect(
    PrivateIdeaBoardTemplateUseSchema.safeParse({ ...request, ideasVisible: true }).success,
  ).toBe(false);
});
