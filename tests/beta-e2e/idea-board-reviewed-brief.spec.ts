import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
const creationPath = "/v1/idea-boards/reviewed-brief-drafts";
const reviewName = "Review Idea Board setup";
const objective = "Discuss how to improve the shared garden with neighbourhood volunteers.";

async function previewBoardBrief(page: Page, title: string) {
  // Keep the prompt-only preview deterministic even when CI runs a provider fixture.
  await page.route("**/v1/authoring/round-brief/generation?*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { enabled: false } });
  });
  await signInBeta(page, undefined, { returnTo: "/create/ai" });
  await specialistLocale(page, "en-CA");
  await page.reload();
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
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByRole("textbox", { name: "Learning objective", exact: true }).fill(objective);
  await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("en-CA");
}

async function suggestionText(checkbox: Locator) {
  return checkbox.evaluate((element) => {
    const id = element.getAttribute("aria-describedby");
    return id && document.getElementById(id)?.textContent?.trim();
  });
}

for (const mobile of [false, true]) {
  test(`reviewed Idea Board setup applies selected suggestions and recovers a lost acknowledgement${mobile ? " @mobile" : ""}`, async ({
    page,
    browser,
  }) => {
    test.skip(process.env.BETA_E2E_IDEA_BOARDS !== "true", "Opt-in idea board writer journey");
    test.setTimeout(90_000);
    if (mobile) await page.setViewportSize({ width: 320, height: 740 });
    const title = `Shared garden workshop ${randomUUID().slice(0, 8)}`;
    const writes: string[] = [];
    const attempts: string[] = [];
    const acceptedIds: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && /^\/v1\/(authoring|idea-boards)\b/u.test(path)) {
        writes.push(path);
      }
    });
    await page.route(`${api}${creationPath}`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      attempts.push(route.request().postData()!);
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.ok(), await response.text()).toBe(true);
      const { board } = await response.json();
      acceptedIds.push(board.id);
      // Lose the first response after the real server has committed the Board.
      if (attempts.length === 1) return route.abort("failed");
      return route.fulfill({ response });
    });

    await previewBoardBrief(page, title);
    const openReview = page.getByRole("button", { name: reviewName, exact: true });
    const review = page.getByRole("region", { name: reviewName, exact: true });
    const heading = review.getByRole("heading", { name: reviewName, exact: true });
    const back = review.getByRole("button", { name: "Back to brief", exact: true });
    await expect(openReview).toBeVisible();
    await openReview.press("Enter");
    await expect(heading).toBeFocused();
    await back.click();
    await expect(openReview).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
    await openReview.press("Enter");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      .toBe(true);
    if (mobile) {
      const accessibility = await new AxeBuilder({ page })
        .include('section[aria-labelledby="reviewed-idea-board-heading"]')
        .analyze();
      expect(accessibility.violations).toEqual([]);
    }

    const contribution = review.getByRole("checkbox", {
      name: "Include contribution prompt",
      exact: true,
    });
    const agenda = review.getByRole("checkbox", { name: "Include agenda", exact: true });
    const groups = review.getByRole("checkbox", { name: "Include suggested group", exact: true });
    const starters = review.getByRole("checkbox", { name: "Include starter idea", exact: true });
    const create = review.getByRole("button", { name: "Create Idea Board draft", exact: true });
    await expect(create).toBeDisabled();
    await expect(contribution).not.toBeChecked();
    await expect(agenda).not.toBeChecked();
    await expect(groups).toHaveCount(2);
    await expect(starters).toHaveCount(2);
    await expect(groups.nth(0)).not.toBeChecked();
    await expect(groups.nth(1)).not.toBeChecked();
    await expect(starters.nth(0)).not.toBeChecked();
    await expect(starters.nth(1)).not.toBeChecked();
    const selectedAgenda = await suggestionText(agenda);
    const selectedGroup = await suggestionText(groups.nth(1));
    const selectedStarter = await suggestionText(starters.nth(0));
    expect(selectedAgenda).toBeTruthy();
    expect(selectedGroup).toBeTruthy();
    expect(selectedStarter).toBeTruthy();
    await contribution.check();
    await agenda.check();
    await groups.nth(1).check();
    await starters.nth(0).check();
    const preview = review.getByRole("region", { name: "Workshop preview", exact: true });
    const participantPreview = preview.getByRole("region", { name: "Participant starting view" });
    const facilitatorPreview = preview.getByRole("region", { name: "Facilitator setup" });
    await expect(participantPreview.getByText(objective, { exact: true })).toBeVisible();
    for (const note of [selectedAgenda, selectedGroup, selectedStarter]) {
      await expect(facilitatorPreview.getByText(note!, { exact: true })).toBeVisible();
      await expect(participantPreview.getByText(note!, { exact: true })).toHaveCount(0);
    }
    expect(writes).toEqual([]);

    await create.click();
    const retry = review.getByRole("button", { name: "Retry draft creation", exact: true });
    await expect(retry).toBeEnabled();
    await expect(agenda).toBeDisabled();
    await expect(back).toBeDisabled();
    await retry.click();
    await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}$/u);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    const id = new URL(page.url()).pathname.split("/").at(-1)!;
    expect(acceptedIds).toEqual([id, id]);
    expect(writes).toEqual([creationPath, creationPath]);

    const input = JSON.parse(attempts[0]!);
    expect(input).toMatchObject({
      title,
      language: "en-CA",
      reviewed: true,
      description: objective,
      notes: {
        agenda: selectedAgenda,
        suggestedGroups: [selectedGroup],
        starterIdeas: [selectedStarter],
      },
    });
    const boardUrl = `${api}/v1/idea-boards/${id}`;
    const hostRead = await page.request.get(boardUrl);
    expect(hostRead.ok()).toBe(true);
    expect(await hostRead.json()).toMatchObject({
      board: {
        title,
        status: "draft",
        ideas: [],
        groups: [],
        participantCount: 0,
        totalIdeas: 0,
        facilitatorSetup: {
          source: "reviewed_brief",
          version: 1,
          language: "en-CA",
          ...input.notes,
        },
      },
    });

    const setup = page.getByRole("region", { name: "Draft setup", exact: true });
    const starter = setup.getByRole("textbox", { name: "Starter idea 1", exact: true });
    const privateEdit = "Facilitator example to discuss before inviting participants.";
    await expect(starter).toHaveValue(input.notes.starterIdeas[0]);
    await starter.fill(privateEdit);
    await setup.getByRole("button", { name: "Save draft setup", exact: true }).click();
    await expect(setup.getByText("Draft setup saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(starter).toHaveValue(privateEdit);

    const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const publicRead = await context.request.get(`${boardUrl}/public`);
      expect(publicRead.ok()).toBe(true);
      const publicState = await publicRead.json();
      expect(publicState.board).toMatchObject({ description: input.description, status: "draft" });
      expect(publicState.board).not.toHaveProperty("facilitatorSetup");
      expect(JSON.stringify(publicState)).not.toContain(privateEdit);

      await page.getByRole("button", { name: "Open collection", exact: true }).click();
      await expect(page.getByRole("button", { name: "Start voting", exact: true })).toBeDisabled();
      const guest = await context.newPage();
      await guest.goto(`/board/${id}`);
      const joining = guest.waitForResponse(
        (response) =>
          response.url() === `${boardUrl}/join` && response.request().method() === "POST",
      );
      await guest.getByRole("button", { name: "Join board", exact: true }).click();
      const response = await joining;
      expect(response.ok()).toBe(true);
      const state = await response.json();
      expect(state).toMatchObject({
        board: { status: "collecting", ideas: [], totalIdeas: 0 },
        ownIdeas: [],
        votedIdeaIds: [],
      });
      expect(state.board).not.toHaveProperty("facilitatorSetup");
      expect(JSON.stringify(state)).not.toContain(privateEdit);
      await expect(guest.getByLabel("Your idea", { exact: true })).toBeVisible();
      await expect(guest.getByText(privateEdit, { exact: true })).toHaveCount(0);
      if (mobile) return;

      const contribution = "Build a raised bed for the shared garden.";
      await guest.getByLabel("Your idea", { exact: true }).fill(contribution);
      await guest.getByRole("button", { name: "Submit idea", exact: true }).click();
      await expect(guest.getByText(contribution, { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      const pending = page.getByRole("listitem").filter({ hasText: contribution });
      await pending.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Start voting", exact: true }).click();
      const ballot = guest.getByRole("checkbox", { name: contribution, exact: true });
      await expect(ballot).toBeVisible();
      await expect(guest.getByRole("checkbox")).toHaveCount(1);
      await ballot.check();
      await guest.getByRole("button", { name: "Submit votes", exact: true }).click();
      await expect(
        guest.getByText("Your votes are saved. Your ballot cannot be changed."),
      ).toBeVisible();
      await page.getByRole("button", { name: "Close board", exact: true }).click();
      const analytics = page.getByRole("region", { name: "Board analytics", exact: true });
      const results = analytics.getByRole("table", { name: "Voting results", exact: true });
      await expect(results.getByRole("row")).toHaveCount(2);
      await expect(results.getByRole("row").last()).toContainText(contribution);
    } finally {
      await context.close();
    }
  });
}

for (const { feature, loseResponse } of [
  { feature: "ideaBoards", loseResponse: true },
  { feature: "builderV2", loseResponse: true },
  { feature: "builderV2", loseResponse: false },
] as const) {
  test(`reviewed Idea Board ${loseResponse ? "recovers a lost receipt" : "handles an in-flight receipt"} after ${feature} rolls back`, async ({
    page,
  }) => {
    test.skip(process.env.BETA_E2E_IDEA_BOARDS !== "true", "Opt-in idea board writer journey");
    const title = `Garden rollout workshop ${randomUUID().slice(0, 8)}`;
    const attempts: string[] = [];
    const boardIds: string[] = [];
    const releaseFirstResponse = Promise.withResolvers<void>();
    await previewBoardBrief(page, title);
    await page.route(`${api}${creationPath}`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      attempts.push(route.request().postData()!);
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.ok(), await response.text()).toBe(true);
      boardIds.push((await response.json()).board.id);
      if (attempts.length === 1) {
        await releaseFirstResponse.promise;
        if (loseResponse) return route.abort("failed");
      }
      return route.fulfill({ response });
    });

    try {
      await page.getByRole("button", { name: reviewName, exact: true }).click();
      const review = page.getByRole("region", { name: reviewName, exact: true });
      const agenda = review.getByRole("checkbox", { name: "Include agenda", exact: true });
      await agenda.check();
      await review.getByRole("button", { name: "Create Idea Board draft", exact: true }).click();
      await expect.poll(() => boardIds).toHaveLength(1);

      // A visible account update confirms the same-identity capability refresh has rendered.
      const refreshedEmail = "rollout-refresh@example.com";
      await page.route(`${api}/v1/auth/me`, async (route) => {
        const response = await route.fetch();
        const account = await response.json();
        await route.fulfill({
          response,
          json: {
            ...account,
            creator: { ...account.creator, email: refreshedEmail },
            productFeatures: { ...account.productFeatures, [feature]: false },
          },
        });
      });
      await page.evaluate(() => window.dispatchEvent(new Event("polling-pops:workspace-updated")));
      await expect(page.getByText(refreshedEmail, { exact: true }).first()).toBeVisible();
      await expect(
        review.getByRole("button", { name: "Creating draft…", exact: true }),
      ).toBeDisabled();
      releaseFirstResponse.resolve();

      if (loseResponse) {
        const retry = review.getByRole("button", { name: "Retry draft creation", exact: true });
        await expect(retry).toBeEnabled();
        await expect(retry).toBeFocused();
        await expect(agenda).toBeChecked();
        await expect(agenda).toBeDisabled();
        await retry.click();
      }
      await expect(page).toHaveURL(`${new URL(page.url()).origin}/boards/${boardIds[0]}`);
      expect(boardIds).toEqual(loseResponse ? [boardIds[0], boardIds[0]] : [boardIds[0]]);
      expect(attempts).toEqual(loseResponse ? [attempts[0], attempts[0]] : [attempts[0]]);
    } finally {
      releaseFirstResponse.resolve();
    }
  });
}

test("a confirmed launch denial keeps reviewed Idea Board selections editable", async ({
  page,
}) => {
  test.skip(process.env.BETA_E2E_IDEA_BOARDS !== "true", "Opt-in idea board writer journey");
  const title = `Paused garden workshop ${randomUUID().slice(0, 8)}`;
  await previewBoardBrief(page, title);

  let denied = false;
  await page.route(`${api}${creationPath}`, (route) => {
    if (route.request().method() !== "POST" || denied) return route.continue();
    denied = true;
    return route.fulfill({
      status: 409,
      headers: {
        "access-control-allow-origin": new URL(page.url()).origin,
        "access-control-allow-credentials": "true",
      },
      json: {
        error: {
          code: "ROOM_CLOSED",
          message: "New board launches are temporarily paused",
          details: { boardLaunchUnavailableReason: "operational_pause" },
        },
      },
    });
  });
  await page.getByRole("button", { name: reviewName, exact: true }).click();
  const review = page.getByRole("region", { name: reviewName, exact: true });
  const agenda = review.getByRole("checkbox", { name: "Include agenda", exact: true });
  const starter = review
    .getByRole("checkbox", { name: "Include starter idea", exact: true })
    .first();
  const create = review.getByRole("button", { name: "Create Idea Board draft", exact: true });
  await agenda.check();
  await create.click();
  await expect(review.getByRole("alert")).toHaveText("Idea Board creation is temporarily paused.");
  await expect(agenda).toBeChecked();
  await expect(agenda).toBeEnabled();
  await expect(starter).toBeEnabled();
  await expect(review.getByRole("button", { name: "Back to brief", exact: true })).toBeEnabled();
  const listed = await page.request.get(
    `${api}/v1/idea-boards?search=${encodeURIComponent(title)}`,
  );
  expect(listed.ok()).toBe(true);
  expect(await listed.json()).toMatchObject({ boards: [] });
  await starter.check();
  await create.click();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}$/u);
});
