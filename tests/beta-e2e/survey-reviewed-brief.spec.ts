import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { sourceSurveyBriefProposalReviewAccept } from "../../packages/contracts/src/index.ts";
import type { SurveyDraft } from "../../packages/contracts/src/surveys.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;

async function openBriefPreview(page: Page, sourceSurveyEnabled = false) {
  // The CI browser suite also runs with the optional provider fixture enabled.
  await page.route("**/v1/authoring/round-brief/generation?*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const enabled =
      sourceSurveyEnabled &&
      route.request().headers().accept === sourceSurveyBriefProposalReviewAccept;
    await route.fulfill({ response, json: { enabled } });
  });
  await signInBeta(page, undefined, { returnTo: "/create/ai" });
  await specialistLocale(page, "en-CA");
  await page.reload();
}

async function previewPromptOnlyBrief(page: Page, objective: string) {
  const prompt = page.getByRole("textbox", {
    name: "Describe what you want to create",
    exact: true,
  });
  const preview = page.getByRole("button", { name: "Preview brief", exact: true });
  await expect(async () => {
    await prompt.fill(objective);
    await expect(preview).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await preview.click();
}

test("a source-backed brief shows the exact excerpts before generating Survey questions", async ({
  page,
}) => {
  const excerpt = "The shared garden opens to residents at 9 a.m. on Saturdays.";
  await openBriefPreview(page, true);
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill("Ask residents about using a shared garden.");
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Pasted text", exact: true }).click();
  await page.getByRole("textbox", { name: "Paste source text", exact: true }).fill(excerpt);
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: /^paragraph 1$/iu }).check();
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and preview", exact: true }).click();

  const openReview = page.getByRole("button", { name: "Review Survey inputs", exact: true });
  await openReview.press("Enter");
  const review = page.getByRole("region", { name: "Review Survey inputs", exact: true });
  await expect(review.getByRole("heading", { name: "Review Survey inputs" })).toBeFocused();
  await expect(review.getByText(excerpt, { exact: true })).toBeVisible();
  await review.getByRole("button", { name: "Back to brief", exact: true }).click();
  await expect(openReview).toBeFocused();
});

for (const mobile of [false, true]) {
  test(`a reviewed brief creates only the selected, editable Survey questions${mobile ? " @mobile" : ""}`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    if (mobile) await page.setViewportSize({ width: 320, height: 740 });
    const topic = mobile ? "Jardin partagé" : "Community garden";
    const title = `${topic} ${randomUUID().slice(0, 8)}`;
    const objective = mobile
      ? "Connaître l’avis des résidents sur un jardin partagé."
      : "Learn how residents feel about a shared garden.";
    const language = mobile ? "fr-FR" : "en-CA";
    const writes: string[] = [];
    const creations: string[] = [];
    const statuses: number[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && /^\/v1\/(authoring|surveys|survey-rooms)\b/u.test(path)) {
        writes.push(path);
      }
    });
    await page.route("**/v1/surveys/reviewed-brief-drafts", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      creations.push(route.request().postData()!);
      const response = await route.fetch({ maxRetries: 0 });
      statuses.push(response.status());
      // Lose the first acknowledgement after the real server commits the draft.
      if (creations.length === 1) return route.abort("failed");
      return route.fulfill({ response });
    });
    await openBriefPreview(page);
    await previewPromptOnlyBrief(page, objective);
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    await page.getByRole("textbox", { name: "Learning objective", exact: true }).fill(objective);
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption(language);

    const review = page.getByRole("button", { name: "Review Survey questions", exact: true });
    const heading = page.getByRole("heading", { name: "Review Survey questions", exact: true });
    const back = page.getByRole("button", { name: "Back to brief", exact: true });
    await review.press("Enter");
    await expect(heading).toBeFocused();
    await back.click();
    await expect(review).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
    await review.press("Enter");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual((page.viewportSize()?.width ?? 1_280) + 1);

    const poll = page.getByRole("group", {
      name: mobile ? /en savoir plus/u : /more information/u,
    });
    const rating = page.getByRole("group", { name: mobile ? /importance/u : /important/u });
    await expect(poll).toHaveAttribute("lang", language);
    await expect(rating).toHaveAttribute("lang", language);
    await expect(
      rating.getByText(mobile ? "Pas du tout important" : "Not at all important"),
    ).toBeVisible();
    await expect(
      rating.getByText(mobile ? "Extrêmement important" : "Extremely important"),
    ).toBeVisible();
    const includePoll = poll.getByRole("checkbox", { name: "Include question", exact: true });
    const includeRating = rating.getByRole("checkbox", { name: "Include question", exact: true });
    const create = page.getByRole("button", { name: "Create Survey draft", exact: true });
    await expect(create).toBeDisabled();
    await expect(includePoll).not.toBeChecked();
    await expect(includeRating).not.toBeChecked();
    await includeRating.check();
    if (!mobile) {
      await includePoll.check();
      const pollResponse = poll.getByRole("combobox", { name: "Response", exact: true });
      await expect(pollResponse).toHaveValue("optional");
      await pollResponse.selectOption("required");
      await rating
        .getByRole("combobox", { name: "Response", exact: true })
        .selectOption("optional");
    }
    if (process.env.BETA_E2E_SURVEY_SOURCE !== "true") {
      await expect(rating.getByText("Page 1", { exact: true })).toHaveCount(0);
      await expect(
        rating.getByRole("checkbox", {
          name: "Start a new page before this question",
          exact: true,
        }),
      ).toHaveCount(0);
    }
    await expect(page.getByText("About 1 minute", { exact: true })).toBeVisible();
    const accessibility = await new AxeBuilder({ page })
      .include('section[aria-labelledby="reviewed-survey-heading"]')
      .analyze();
    expect(accessibility.violations).toEqual([]);
    expect(writes).toEqual([]);

    const openRespondentPreview = page.getByRole("button", { name: "Preview Survey", exact: true });
    await openRespondentPreview.press("Enter");
    const respondentPreview = page.getByRole("region", { name: "Survey preview", exact: true });
    await expect(
      respondentPreview.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(
      respondentPreview.getByRole("radio", {
        name: mobile ? "5 — Extrêmement important" : "5 — Extremely important",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(respondentPreview.getByRole("button", { name: "Next", exact: true })).toHaveCount(
      0,
    );
    await expect(respondentPreview.getByRole("group")).toHaveCount(mobile ? 1 : 2);
    await respondentPreview.getByRole("button", { name: "Back to question review" }).press("Enter");
    await expect(openRespondentPreview).toBeFocused();
    expect(writes).toEqual([]);

    await create.click();
    const retry = page.getByRole("button", { name: "Retry draft creation", exact: true });
    await expect(retry).toBeEnabled();
    await expect(includeRating).toBeDisabled();
    await expect(back).toBeDisabled();
    await retry.click();
    await expect(page).toHaveURL(/\/surveys\/[0-9a-f-]+$/u);
    expect(creations).toHaveLength(2);
    expect(creations[1]).toBe(creations[0]);
    expect(statuses).toEqual([201, 200]);
    expect(writes).toEqual(Array.from({ length: 2 }, () => "/v1/surveys/reviewed-brief-drafts"));
    expect(JSON.parse(creations[0]!)).toMatchObject({
      title,
      description: objective,
      language,
      reviewed: true,
    });

    const result = await page.request.get(`${api}/v1${new URL(page.url()).pathname}`);
    expect(result.status()).toBe(200);
    const { survey } = (await result.json()) as {
      survey: { draft: SurveyDraft; status: string; provenance: unknown };
    };
    expect(survey.status).toBe("draft");
    expect(survey.draft.schemaVersion).toBe(2);
    expect(survey.provenance).toMatchObject({ source: "reviewed_brief", language });
    expect(survey.draft.items.map(({ question, required }) => [question.type, required])).toEqual(
      mobile
        ? [["rating", true]]
        : [
            ["poll", true],
            ["rating", false],
          ],
    );
    const lastQuestion = survey.draft.items.at(-1)?.question;
    expect(lastQuestion).toMatchObject({ type: "rating", min: 1, max: 5 });
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(title);
    const ratingPrompt = page
      .getByRole("group", { name: "Rating question", exact: true })
      .getByRole("textbox", { name: "Question", exact: true });
    await expect(ratingPrompt).toHaveValue(lastQuestion!.prompt);
    if (mobile) return;

    const edited = "How important is the garden to you?";
    await ratingPrompt.fill(edited);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Publish Survey", exact: true }).click();
    const shared = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        /\/v1\/surveys\/.+\/rooms$/u.test(new URL(response.url()).pathname),
    );
    await page.getByRole("button", { name: "Create sharing link", exact: true }).click();
    const { room } = await (await shared).json();
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const participant = await context.newPage();
      await participant.goto(`/join?code=${room.code}`);
      const admission = participant.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/v1/survey-rooms/join",
      );
      await participant.getByRole("button", { name: "Open survey", exact: true }).click();
      const { attempt } = await (await admission).json();
      expect(attempt).not.toHaveProperty("provenance");
      expect(attempt.content).not.toHaveProperty("provenance");
      const submit = participant.getByRole("button", { name: "Submit Survey", exact: true });
      await expect(participant.getByText(edited, { exact: true })).toBeVisible();
      await submit.click();
      await expect(participant.getByRole("main").getByRole("alert")).toContainText("Question 1");
      await participant.getByRole("radio", { name: "Not sure", exact: true }).check();
      await submit.click();
      await expect(participant.getByRole("heading", { name: "Thank you" })).toBeVisible();
    } finally {
      await context.close();
    }
  });
}

test("a confirmed Survey page denial unlocks the review and keeps the creation ID", async ({
  page,
}) => {
  test.skip(process.env.BETA_E2E_SURVEY_SOURCE === "true", "Needs the default page grant off");
  // Represent a review that still has its earlier page grant after the server pauses page creation.
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const account = await response.json();
    await route.fulfill({
      response,
      json: { ...account, productFeatures: { ...account.productFeatures, surveyPages: true } },
    });
  });
  const attempts: string[] = [];
  await page.route("**/v1/surveys/reviewed-brief-drafts", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.push(route.request().postData()!);
    if (attempts.length === 1) return route.abort("failed");
    return route.continue();
  });

  await openBriefPreview(page);
  await previewPromptOnlyBrief(page, "Learn how residents feel about a shared garden.");
  await page.getByRole("button", { name: "Review Survey questions", exact: true }).click();
  const review = page.getByRole("region", { name: "Review Survey questions", exact: true });
  const approved = review.getByRole("checkbox", { name: "Include question", exact: true });
  await approved.nth(0).check();
  await approved.nth(1).check();
  const pageBreak = review.getByRole("checkbox", {
    name: "Start a new page before this question",
    exact: true,
  });
  await pageBreak.check();
  const create = review.getByRole("button", { name: "Create Survey draft", exact: true });
  await create.click();
  const retry = review.getByRole("button", { name: "Retry draft creation", exact: true });
  await expect(pageBreak).toBeDisabled();
  const denial = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/surveys/reviewed-brief-drafts",
  );
  await retry.click();
  expect(await (await denial).json()).toMatchObject({
    error: { code: "SURVEY_PAGES_NOT_ENABLED" },
  });
  await expect(review.getByRole("alert")).toContainText("Survey pages are unavailable");
  await expect(review.getByRole("button", { name: "Back to brief", exact: true })).toBeEnabled();
  await expect(pageBreak).toBeChecked();
  await pageBreak.uncheck();
  await expect(approved.nth(0)).toBeChecked();
  await expect(approved.nth(1)).toBeChecked();
  await create.click();
  await expect(page).toHaveURL(/\/surveys\/[0-9a-f-]+$/u);

  expect(attempts).toHaveLength(3);
  expect(attempts[1]).toBe(attempts[0]);
  const grouped = JSON.parse(attempts[0]!);
  expect(grouped.pageBreaks).toEqual([1]);
  const flat = JSON.parse(attempts[2]!);
  expect(flat).toMatchObject({
    creationRequestId: grouped.creationRequestId,
    items: grouped.items,
  });
  expect(flat).not.toHaveProperty("pageBreaks");
  const saved = await page.request.get(`${api}/v1${new URL(page.url()).pathname}`);
  expect(saved.ok()).toBe(true);
  expect(await saved.json()).toMatchObject({ survey: { draft: { schemaVersion: 2 } } });
});

test("Survey review is unavailable for a brief with selected source text or disabled Surveys", async ({
  page,
}) => {
  const prompt = page.getByRole("textbox", {
    name: "Describe what you want to create",
    exact: true,
  });
  const review = page.getByRole("button", { name: "Review Survey questions", exact: true });
  const sourceReview = page.getByRole("button", { name: "Review Survey inputs", exact: true });
  const briefTitle = page.getByRole("textbox", { name: "Title", exact: true });
  await openBriefPreview(page);
  await prompt.fill("Learn what residents think about local events.");
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Pasted text", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Paste source text", exact: true })
    .fill("The events are held in the south lobby on the first Friday of each month.");
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: /^paragraph 1$/iu }).check();
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and preview", exact: true }).click();
  await expect(briefTitle).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(sourceReview).toHaveCount(0);

  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const account = await response.json();
    await route.fulfill({
      response,
      json: { ...account, productFeatures: { ...account.productFeatures, surveys: false } },
    });
  });
  await page.reload();
  await prompt.fill("Ask residents if they would like a community garden.");
  await page.getByRole("button", { name: "Preview brief", exact: true }).click();
  await expect(briefTitle).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(sourceReview).toHaveCount(0);
});
