import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { SurveyRecord } from "../../packages/db/src/surveys.ts";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;

async function readSurvey(page: Page, id: string): Promise<SurveyRecord> {
  const response = await page.request.get(`${api}/v1/surveys/${id}`);
  expect(response.status()).toBe(200);
  return (await response.json()).survey;
}

test("reviews, saves, reuses and removes a private Survey template without moving Survey history", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  await signInBeta(page, undefined, { returnTo: "/templates" });
  const account = await page.request.get(`${api}/v1/auth/me`);
  expect(account.status()).toBe(200);
  const { creator } = await account.json();
  const title = `Workshop feedback ${randomUUID().slice(0, 8)}`;
  const description = "Find out which workshop resources people need.";
  const publishedPrompt = "Which resource would help after the workshop?";
  const editedPrompt = "Which resource would help you practice this week?";
  const ratingPrompt = "How useful was the workshop?";
  const choices = ["Worked examples", "Practice guide"];
  const created = await page.request.post(`${api}/v1/surveys/reviewed-brief-drafts`, {
    data: {
      creationRequestId: randomUUID(),
      creationContext: { actorId: creator.userId, workspaceId: creator.workspaceId },
      title,
      description,
      language: "en-CA",
      reviewed: true,
      items: [
        { required: true, question: { type: "poll", prompt: publishedPrompt, choices } },
        {
          required: false,
          question: {
            type: "rating",
            prompt: ratingPrompt,
            minLabel: "Not useful",
            maxLabel: "Very useful",
          },
        },
      ],
    },
  });
  expect(created.status()).toBe(201);
  const { survey: original }: { survey: SurveyRecord } = await created.json();
  const poll = original.draft.items[0]?.question;
  if (poll?.type !== "poll") throw new Error("Expected the fixture to start with a poll");
  expect(original.provenance).toMatchObject({ source: "reviewed_brief", language: "en-CA" });
  const publication = await page.request.post(`${api}/v1/surveys/${original.id}/publish`, {
    data: { expectedRevision: original.revision, idempotencyKey: randomUUID() },
  });
  expect(publication.status()).toBe(200);
  const { survey: published }: { survey: SurveyRecord } = await publication.json();
  const shared = await page.request.post(`${api}/v1/surveys/${original.id}/rooms`, {
    data: { expectedRevision: published.revision, idempotencyKey: randomUUID(), windowDays: 7 },
  });
  expect(shared.status()).toBe(201);
  const { room } = await shared.json();
  const headers = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
  const admitted = await request.post(`${api}/v1/survey-rooms/join`, {
    headers,
    data: { code: room.code },
  });
  expect(admitted.status()).toBe(200);
  const submitted = await request.post(`${api}/v1/survey-rooms/${room.id}/submit`, {
    headers,
    data: {
      expectedRevision: 0,
      idempotencyKey: randomUUID(),
      responses: { [poll.id]: { kind: "poll", choiceIds: [poll.choices[0]!.id] } },
    },
  });
  expect(submitted.status()).toBe(200);
  const closed = await page.request.post(`${api}/v1/survey-rooms/${room.id}/close`, {
    data: { idempotencyKey: randomUUID() },
  });
  expect(closed.status()).toBe(204);

  const contextQuery = new URLSearchParams({
    expectedActorId: creator.userId,
    expectedWorkspaceId: creator.workspaceId,
  });
  async function savedTemplates() {
    const response = await page.request.get(`${api}/v1/survey-templates?${contextQuery}`);
    expect(response.status()).toBe(200);
    return (await response.json()).templates;
  }
  const initialTemplates = await savedTemplates();
  const editorPrompt = page
    .getByRole("group", { name: "Poll question", exact: true })
    .getByRole("textbox", { name: "Question", exact: true });
  await page.goto(`/surveys/${original.id}`);
  await editorPrompt.fill(editedPrompt);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const savedSource = await readSurvey(page, original.id);
  const sourcePreview = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/v1/survey-templates/source/${original.id}`,
  );
  await page.getByRole("button", { name: "Save as private template", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Review private Survey template" });
  const confirmSave = review.getByRole("button", { name: "Save private template", exact: true });
  await expect(review).toContainText(editedPrompt);
  await expect(review).toContainText(ratingPrompt);
  await expect(review).not.toContainText(publishedPrompt);
  await expect(confirmSave).toBeEnabled();
  expect(await (await sourcePreview).json()).toEqual({
    sourceRevision: savedSource.revision,
    draft: savedSource.draft,
  });
  expect(await savedTemplates()).toEqual(initialTemplates);
  await confirmSave.click();
  await expect(review.getByRole("status")).toContainText("Private template saved.");

  await page.goto("/templates");
  await page.getByRole("tab", { name: "Surveys", exact: true }).click();
  await page.getByRole("link", { name: "My Survey templates", exact: true }).click();
  const catalogPath = "/templates?type=surveys&scope=private";
  await expect(page).toHaveURL(catalogPath);
  const catalog = page.getByRole("region", { name: "My Survey templates", exact: true });
  const card = catalog.getByRole("article").filter({
    has: page.getByRole("heading", { name: title, exact: true }),
  });
  const openPreview = card.getByRole("button", { name: "Preview", exact: true });
  await openPreview.click();
  const preview = page.getByRole("dialog", { name: title, exact: true });
  await expect(preview).toContainText(editedPrompt);
  await expect(preview).toContainText(choices[0]!);
  await expect(preview).toContainText(ratingPrompt);
  const newTitle = "Follow-up workshop feedback";
  const newDescription = "Review what participants practiced.";
  const titleField = preview.getByRole("textbox", { name: "New Survey title", exact: true });
  const descriptionField = preview.getByRole("textbox", {
    name: "New Survey description",
    exact: true,
  });
  await expect(titleField).toHaveValue(title);
  await expect(descriptionField).toHaveValue(description);
  await titleField.fill(newTitle);
  await descriptionField.fill(newDescription);
  await preview.getByRole("button", { name: "Create Survey draft", exact: true }).click();
  await expect(page).toHaveURL(/\/surveys\/[0-9a-f-]+$/u);
  const draftId = new URL(page.url()).pathname.split("/").at(-1)!;
  expect(draftId).not.toBe(original.id);
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(newTitle);
  await expect(page.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
    newDescription,
  );
  await expect(editorPrompt).toHaveValue(editedPrompt);
  await expect(
    page.getByRole("button", { name: "Create sharing link", exact: true }),
  ).toBeDisabled();

  const draft = await readSurvey(page, draftId);
  expect(draft).toMatchObject({ status: "draft", versionId: null, publishedRevision: null });
  expect(draft).not.toHaveProperty("provenance");
  expect(draft.draft.items).toMatchObject([
    {
      required: true,
      question: {
        type: "poll",
        prompt: editedPrompt,
        choices: choices.map((label) => ({ label })),
      },
    },
    {
      required: false,
      question: {
        type: "rating",
        prompt: ratingPrompt,
        min: 1,
        max: 5,
        minLabel: "Not useful",
        maxLabel: "Very useful",
      },
    },
  ]);
  const draftPoll = draft.draft.items[0]?.question;
  if (draftPoll?.type !== "poll") throw new Error("Expected the new draft to start with a poll");
  expect(draftPoll.id).not.toBe(poll.id);
  expect(draftPoll.choices.map(({ id }) => id)).not.toEqual(poll.choices.map(({ id }) => id));
  const draftResults = await page.request.get(`${api}/v1/survey-rooms/results?surveyId=${draftId}`);
  expect(draftResults.status()).toBe(200);
  expect((await draftResults.json()).items).toEqual([]);

  await page.goto(catalogPath);
  await openPreview.click();
  await preview.getByRole("button", { name: "Remove template", exact: true }).click();
  await preview.getByRole("button", { name: "Remove saved template", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(await savedTemplates()).toEqual(initialTemplates);
  expect(await readSurvey(page, draftId)).toEqual(draft);
  expect(await readSurvey(page, original.id)).toEqual(savedSource);
  const sourceResults = await page.request.get(`${api}/v1/survey-rooms/${room.id}/results`);
  expect(sourceResults.status()).toBe(200);
  expect((await sourceResults.json()).results).toMatchObject({
    submittedCount: 1,
    questions: [{ prompt: publishedPrompt }, { prompt: ratingPrompt }],
  });
});
