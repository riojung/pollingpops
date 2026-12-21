import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  IdeaBoardFacilitatorSetupSchema,
  IdeaBoardStoredSchema,
  PrivateIdeaBoardTemplateSaveSchema,
  PrivateIdeaBoardTemplateSettingsResponseSchema,
  PrivateIdeaBoardTemplateUseSchema,
  privateIdeaBoardTemplateDraft,
  privateIdeaBoardTemplateSettings,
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

it("projects only workshop settings from a private template during AI review", () => {
  const settings = { identityMode: "alias", moderationEnabled: false, voteBudget: 5 } as const;
  const template = {
    ...settings,
    title: "Private planning workshop",
    description: "Private contribution prompt",
    facilitatorNotes: {
      agenda: "Private workshop agenda",
      suggestedGroups: ["Private group"],
      starterIdeas: ["Private starter"],
    },
  };
  expect(privateIdeaBoardTemplateSettings(template)).toEqual(settings);
});

it("validates the settings response without accepting extra template content", () => {
  const settings = {
    identityMode: "anonymous",
    moderationEnabled: true,
    voteBudget: 10,
    ref: { id: randomUUID(), digest: "a".repeat(64) },
  };
  expect(PrivateIdeaBoardTemplateSettingsResponseSchema.parse({ settings })).toEqual({ settings });
  for (const invalid of [
    { ...settings, identityMode: "named" },
    { ...settings, moderationEnabled: "true" },
    { ...settings, voteBudget: 0 },
    { ...settings, voteBudget: 1.5 },
    { ...settings, voteBudget: 11 },
    { ...settings, description: "Private contribution prompt" },
  ]) {
    expect(
      PrivateIdeaBoardTemplateSettingsResponseSchema.safeParse({ settings: invalid }).success,
    ).toBe(false);
  }
});
