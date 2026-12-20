import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type {
  IdeaBoardGuestView,
  IdeaBoardHostCommand,
  IdeaBoardHostView,
} from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;

async function readBoard(page: Page, id: string): Promise<IdeaBoardHostView> {
  const response = await page.request.get(`${api}/v1/idea-boards/${id}`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).board;
}

async function runHostCommand(page: Page, id: string, command: IdeaBoardHostCommand) {
  const { revision } = await readBoard(page, id);
  const response = await page.request.post(`${api}/v1/idea-boards/${id}/commands`, {
    data: { expectedRevision: revision, idempotencyKey: randomUUID(), command },
  });
  expect(response.status(), await response.text()).toBe(200);
}

test("saves and remixes a private template from a closed Idea Board", async ({ page, request }) => {
  test.skip(process.env.BETA_E2E_IDEA_BOARDS !== "true", "Opt-in idea board writer journey");
  test.setTimeout(90_000);
  await signInBeta(page, undefined, { returnTo: "/boards" });
  await specialistLocale(page, "en-CA");
  const account = await page.request.get(`${api}/v1/auth/me`);
  expect(account.status()).toBe(200);
  const { creator } = (await account.json()) as {
    creator: { userId: string; workspaceId: string };
  };
  const title = `Garden workshop ${randomUUID().slice(0, 8)}`;
  const prompt = "What would make the shared garden easier to maintain?";
  const notes = {
    agenda: "Review this season before choosing a small experiment.",
    suggestedGroups: ["Tools and supplies"],
    starterIdeas: ["Offer a weekly tool handoff."],
  };
  const created = await page.request.post(`${api}/v1/idea-boards/reviewed-brief-drafts`, {
    data: {
      idempotencyKey: randomUUID(),
      setupContext: { userId: creator.userId, workspaceId: creator.workspaceId },
      title,
      description: prompt,
      language: "en-CA",
      notes,
      reviewed: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { board: original } = (await created.json()) as { board: IdeaBoardHostView };
  await runHostCommand(page, original.id, { type: "collect" });
  const sourceUrl = `${api}/v1/idea-boards/${original.id}`;
  const headers = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
  const joined = await request.post(`${sourceUrl}/join`, { headers, data: {} });
  expect(joined.status(), await joined.text()).toBe(200);
  const contribution = "Set aside two tubs for collecting rainwater.";
  const submitted = await request.post(`${sourceUrl}/ideas`, {
    headers,
    data: { body: contribution, idempotencyKey: randomUUID() },
  });
  expect(submitted.status(), await submitted.text()).toBe(200);
  const { ownIdeas, revision: guestRevision } = (await submitted.json()) as IdeaBoardGuestView;
  const ideaId = ownIdeas[0]!.id;
  const sourceGroup = { id: randomUUID(), name: "Water options" };
  await runHostCommand(page, original.id, { type: "moderate", ideaId, status: "approved" });
  await runHostCommand(page, original.id, { type: "group.create", ...sourceGroup });
  await runHostCommand(page, original.id, { type: "idea.group", ideaId, groupId: sourceGroup.id });
  await runHostCommand(page, original.id, { type: "start_voting" });
  const voted = await request.put(`${sourceUrl}/votes`, {
    headers,
    data: { ideaIds: [ideaId], expectedRevision: guestRevision, idempotencyKey: randomUUID() },
  });
  expect(voted.status(), await voted.text()).toBe(200);
  await runHostCommand(page, original.id, { type: "close" });
  const source = await readBoard(page, original.id);
  expect(source).toMatchObject({
    status: "closed",
    participantCount: 1,
    groups: [sourceGroup],
    ideas: [{ id: ideaId, groupId: sourceGroup.id, body: contribution, voteCount: 1 }],
    facilitatorSetup: { source: "reviewed_brief", ...notes },
  });

  await page.goto(`/boards/${original.id}`);
  await page.getByRole("button", { name: "Save as private template", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Review private Idea Board template" });
  for (const text of [prompt, notes.agenda, ...notes.suggestedGroups, ...notes.starterIdeas]) {
    await expect(review).toContainText(text);
  }
  await expect(review).not.toContainText(contribution);
  await expect(review).not.toContainText(sourceGroup.name);
  await review.getByRole("button", { name: "Save private template", exact: true }).click();
  await expect(review.getByRole("status")).toContainText("Private template saved.");

  await page.goto("/templates");
  await page.getByRole("link", { name: "My Idea Board templates", exact: true }).click();
  const catalogPath = "/templates?type=boards&scope=private";
  await expect(page).toHaveURL(catalogPath);
  const catalog = page.getByRole("region", { name: "My Idea Board templates", exact: true });
  const card = catalog.getByRole("article").filter({
    has: page.getByRole("heading", { name: title, exact: true }),
  });
  const openPreview = card.getByRole("button", { name: "Preview", exact: true });
  await openPreview.click();
  const preview = page.getByRole("dialog", { name: title, exact: true });
  await expect(preview).toContainText(notes.agenda);
  await expect(preview).not.toContainText(contribution);
  const titleField = preview.getByRole("textbox", { name: "New Idea Board title", exact: true });
  const promptField = preview.getByRole("textbox", { name: "New Idea Board prompt", exact: true });
  const newTitle = `${title} follow-up`;
  const newPrompt = "Which of the garden maintenance ideas should we try next?";
  await expect(titleField).toHaveValue(title);
  await expect(promptField).toHaveValue(prompt);
  await titleField.fill(newTitle);
  await promptField.fill(newPrompt);

  const attempts: string[] = [];
  const receivedIds: string[] = [];
  await page.route(/\/v1\/idea-board-templates\/[^/]+\/use\?/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.push(route.request().postData()!);
    const response = await route.fetch();
    expect(response.status(), await response.text()).toBe(attempts.length === 1 ? 201 : 200);
    const { board } = (await response.json()) as { board: { id: string } };
    receivedIds.push(board.id);
    // Simulate losing the acknowledgement after the server has created the new Board.
    if (attempts.length === 1) return route.abort("failed");
    return route.fulfill({ response });
  });
  await preview.getByRole("button", { name: "Create Idea Board draft", exact: true }).click();
  await preview.getByRole("button", { name: "Retry creating draft", exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}$/u);
  const draftId = new URL(page.url()).pathname.split("/").at(-1)!;
  expect(draftId).not.toBe(original.id);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  expect(receivedIds).toEqual([draftId, draftId]);

  const draft = await readBoard(page, draftId);
  expect(draft).toMatchObject({
    title: newTitle,
    description: newPrompt,
    status: "draft",
    revision: 0,
    roundNumber: 1,
    participantCount: 0,
    totalIdeas: 0,
    groups: [],
    ideas: [],
    roundHistory: [],
    facilitatorSetup: { source: "private_template", version: 1, language: "en-CA", ...notes },
  });
  const publicDraft = await request.get(`${api}/v1/idea-boards/${draftId}/public`);
  expect(publicDraft.status(), await publicDraft.text()).toBe(200);
  expect((await publicDraft.json()).board).not.toHaveProperty("facilitatorSetup");
  const setup = page.getByRole("region", { name: "Draft setup", exact: true });
  const agendaField = setup.getByRole("textbox", { name: "Facilitator agenda", exact: true });
  await expect(agendaField).toHaveValue(notes.agenda);
  const editedAgenda = "Invite each group to suggest one next step.";
  await agendaField.fill(editedAgenda);
  await setup.getByRole("button", { name: "Save draft setup", exact: true }).click();
  await expect(setup.getByText("Draft setup saved.", { exact: true })).toBeVisible();
  const editedDraft = await readBoard(page, draftId);
  expect(editedDraft.facilitatorSetup).toMatchObject({
    source: "private_template",
    agenda: editedAgenda,
  });

  await page.goto(catalogPath);
  await openPreview.click();
  await expect(preview).toContainText(notes.agenda);
  await preview.getByRole("button", { name: "Remove template", exact: true }).click();
  await preview.getByRole("button", { name: "Remove saved template", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(await readBoard(page, draftId)).toEqual(editedDraft);
  expect(await readBoard(page, original.id)).toEqual(source);
});
