import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { RoundBriefInputsSchema } from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
const inputsPath = "/v1/authoring/round-brief/inputs";
const promptText = "Create a Round about choosing books for the school library.";
const starterId = "exit-ticket";
const starterTitle = "Exit ticket";
const starterDescription = "Close with a key-idea check and linked transfer question.";
const sourceQuestion = "Which detail belongs only in the underlying Round?";

async function prepareSource(page: Page) {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  const account = await page.request.get(`${api}/v1/auth/me`);
  expect(account.ok()).toBe(true);
  const { creator } = (await account.json()) as {
    creator: { userId: string; workspaceId: string };
  };
  const title = `Reading workshop ${randomUUID().slice(0, 8)}`;
  const description = "Discuss what makes a book a good fit for a class.";
  const created = await page.request.post(`${api}/v1/quizzes`, { data: { title, description } });
  expect(created.status()).toBe(201);
  const { quiz } = (await created.json()) as { quiz: { id: string; draftRevision: number } };
  const draft = {
    title,
    description,
    questions: [
      {
        id: randomUUID(),
        type: "single_select",
        prompt: sourceQuestion,
        choices: [
          { id: randomUUID(), label: "An example answer choice", isCorrect: true },
          { id: randomUUID(), label: "Another example", isCorrect: false },
        ],
        timeLimitSeconds: 30,
        basePoints: 100,
        explanation: "",
        mediaId: null,
        mediaAlt: null,
      },
    ],
  };
  async function update(description: string, expectedDraftRevision: number) {
    const response = await page.request.patch(`${api}/v1/quizzes/${quiz.id}`, {
      data: { draft: { ...draft, description }, expectedDraftRevision },
    });
    expect(response.ok()).toBe(true);
    const { quiz: updated } = (await response.json()) as { quiz: { draftRevision: number } };
    expect(updated.draftRevision).toBeGreaterThan(expectedDraftRevision);
    return updated.draftRevision;
  }
  const revision = await update(description, quiz.draftRevision);
  return {
    id: quiz.id,
    actorId: creator.userId,
    workspaceId: creator.workspaceId,
    title,
    description,
    revision,
    update: (description: string) => update(description, revision),
  };
}

function observePreviewRequests(page: Page) {
  const reviewRequests: unknown[] = [];
  const unexpectedRequests: string[] = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    const method = request.method();
    if (method === "POST" && pathname === inputsPath) {
      reviewRequests.push(request.postDataJSON());
    } else if (
      /^\/v1\/authoring\/jobs(?:\/|$)/.test(pathname) ||
      (/^(POST|PUT|PATCH|DELETE)$/.test(method) &&
        /^\/v1\/(?:quizzes|sessions|starters|authoring|library)(?:\/|$)/.test(pathname))
    ) {
      unexpectedRequests.push(`${method} ${pathname}`);
    }
    if (
      [pathname, ...searchParams.values(), request.postData()].some((data) =>
        data?.includes(promptText),
      )
    ) {
      unexpectedRequests.push(`${method} ${pathname} sent the original prompt`);
    }
  });
  return { reviewRequests, unexpectedRequests };
}

async function openComposer(page: Page, roundId: string) {
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(promptText);
  const addSources = page.getByRole("button", { name: "Add sources", exact: true });
  await expect(addSources).toBeVisible();
  await addSources.click();
  await page.getByRole("combobox", { name: "Library Round", exact: true }).selectOption(roundId);
}

function inputReviewControls(page: Page) {
  return {
    reviewButton: page.getByRole("button", { name: "Review turn inputs", exact: true }),
    approveButton: page.getByRole("button", { name: "Approve and preview", exact: true }),
    review: page.getByRole("region", { name: "Review turn inputs", exact: true }),
    briefTitle: page.getByRole("textbox", { name: "Title", exact: true }),
  };
}

function nextInputsResponse(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === inputsPath,
  );
}

test("a creator reviews and approves pinned Round and starter inputs @mobile", async ({ page }) => {
  const source = await prepareSource(page);
  const { reviewRequests, unexpectedRequests } = observePreviewRequests(page);
  await openComposer(page, source.id);
  await page
    .getByRole("combobox", { name: "Built-in starter", exact: true })
    .selectOption(starterId);
  const { reviewButton, approveButton, review, briefTitle } = inputReviewControls(page);
  const [resolved] = await Promise.all([nextInputsResponse(page), reviewButton.press("Enter")]);
  expect(resolved.status()).toBe(200);
  const { round, starter } = RoundBriefInputsSchema.parse(await resolved.json());
  expect(round?.ref).toMatchObject({ id: source.id, revision: source.revision });
  expect(starter?.ref).toMatchObject({ id: starterId, locale: "en-CA" });
  expect(starter).toMatchObject({ audience: expect.any(String), durationMinutes: 8 });

  await expect(review.getByRole("heading", { name: "Review turn inputs" })).toBeFocused();
  await expect(review.getByText(promptText, { exact: true })).toBeVisible();
  await expect(review.getByText(source.title, { exact: true })).toBeVisible();
  await expect(review.getByText(source.description, { exact: true })).toBeVisible();
  await expect(review.getByText(`Revision ${source.revision}`)).toBeVisible();
  await expect(review.getByText(sourceQuestion, { exact: true })).toBeHidden();
  await expect(review.getByText(starterTitle, { exact: true })).toBeVisible();
  await expect(review.getByText(starterDescription, { exact: true })).toBeVisible();
  await expect(review.getByText(`Revision ${starter?.ref.contentVersion} · en-CA`)).toBeVisible();
  await expect(review.getByText(starter?.audience ?? "")).toBeVisible();
  await expect(review.getByText("Duration (minutes) · 8", { exact: true })).toBeVisible();
  await expect(briefTitle).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    )
    .toBe(true);

  const [confirmed] = await Promise.all([nextInputsResponse(page), approveButton.press("Enter")]);
  expect(confirmed.status()).toBe(200);
  await expect(briefTitle).toBeEditable();
  await expect(page.getByRole("textbox", { name: "Audience", exact: true })).toHaveValue(
    starter?.audience ?? "",
  );
  await expect(
    page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }),
  ).toHaveValue("8");
  await expect(page.getByRole("heading", { name: "Creation brief", exact: true })).toBeFocused();
  await expect(review.getByText(source.description, { exact: true })).toBeVisible();
  expect(reviewRequests).toEqual([
    {
      mode: "resolve",
      actorId: source.actorId,
      workspaceId: source.workspaceId,
      roundId: source.id,
      starter: { id: starterId, locale: "en-CA" },
    },
    {
      mode: "verify",
      actorId: source.actorId,
      workspaceId: source.workspaceId,
      round: round?.ref,
      starter: starter?.ref,
    },
  ]);
  expect(unexpectedRequests).toEqual([]);
});

test("editing a reviewed Round requires a fresh review before preview", async ({ page }) => {
  const source = await prepareSource(page);
  const { reviewRequests, unexpectedRequests } = observePreviewRequests(page);
  await openComposer(page, source.id);
  const { reviewButton, approveButton, review, briefTitle } = inputReviewControls(page);
  const [resolved] = await Promise.all([nextInputsResponse(page), reviewButton.click()]);
  expect(resolved.status()).toBe(200);
  const { round } = RoundBriefInputsSchema.parse(await resolved.json());
  await expect(review.getByText(source.description, { exact: true })).toBeVisible();

  const updatedDescription = "Compare how genre and reading level affect book choices.";
  const updatedRevision = await source.update(updatedDescription);
  const [rejected] = await Promise.all([nextInputsResponse(page), approveButton.click()]);
  expect(rejected.status()).toBe(409);
  await expect(
    page.getByText("Turn inputs changed or are unavailable. Review the current selection again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(briefTitle).toBeHidden();
  await expect(approveButton).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: "Describe what you want to create", exact: true }),
  ).toHaveValue(promptText);

  const [refreshed] = await Promise.all([nextInputsResponse(page), reviewButton.click()]);
  expect(refreshed.status()).toBe(200);
  const { round: updated } = RoundBriefInputsSchema.parse(await refreshed.json());
  expect(updated?.ref).toMatchObject({ id: source.id, revision: updatedRevision });
  expect(updated?.ref.digest).not.toBe(round?.ref.digest);
  await expect(review.getByText(source.description, { exact: true })).toBeHidden();
  await expect(review.getByText(updatedDescription, { exact: true })).toBeVisible();
  const [confirmed] = await Promise.all([nextInputsResponse(page), approveButton.click()]);
  expect(confirmed.status()).toBe(200);
  await expect(briefTitle).toBeEditable();

  const scope = { actorId: source.actorId, workspaceId: source.workspaceId };
  expect(reviewRequests).toEqual([
    { mode: "resolve", ...scope, roundId: source.id },
    { mode: "verify", ...scope, round: round?.ref },
    { mode: "resolve", ...scope, roundId: source.id },
    { mode: "verify", ...scope, round: updated?.ref },
  ]);
  expect(unexpectedRequests).toEqual([]);
});
