import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { CreateReviewedBriefIdeaBoard } from "@openround/contracts";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasObjectCreateSchema,
} from "../../packages/contracts/src/canvas-boards.ts";
import { account, api, fits, openInspector, organization, saveText, snapshot } from "./support";

async function prepareOrganization(page: Page, testInfo: TestInfo) {
  // Keep authentication's discarded landing-page prefetches outside the board document
  // whose runtime errors are asserted below. Both pages use the same real session.
  const authentication = await page.context().newPage();
  try {
    await organization(authentication, testInfo);
  } finally {
    await authentication.close();
  }
}

function observeCreation(page: Page) {
  let requests = 0;
  const errors: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      request.method() === "POST" &&
      url.origin === api &&
      ["/v1/canvas-boards", "/v1/idea-boards"].includes(url.pathname)
    )
      requests++;
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return () => {
    expect(requests, "Choosing a starter or editing settings must not create a board").toBe(0);
    expect(errors).toEqual([]);
  };
}

async function dialogFits(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Create board", exact: true })).toBeVisible();
  await expect
    .poll(
      () =>
        dialog.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const primary = element.querySelector<HTMLButtonElement>('button[type="submit"]');
          const action = primary?.getBoundingClientRect();
          return Boolean(
            action &&
            bounds.left >= -1 &&
            bounds.top >= -1 &&
            bounds.right <= innerWidth + 1 &&
            bounds.bottom <= innerHeight + 1 &&
            element.scrollWidth <= element.clientWidth + 1 &&
            action.left >= -1 &&
            action.top >= -1 &&
            action.right <= innerWidth + 1 &&
            action.bottom <= innerHeight + 1,
          );
        }),
      { message: "The dialog and primary action fit within the viewport" },
    )
    .toBe(true);
  await expect
    .poll(() =>
      dialog.locator("[data-starter-thumbnail]").evaluateAll((elements) =>
        elements.flatMap((element) => {
          const bounds = element.getBoundingClientRect();
          const thumbnail = element.querySelector("svg")?.getBoundingClientRect();
          return thumbnail &&
            thumbnail.left >= bounds.left - 1 &&
            thumbnail.top >= bounds.top - 1 &&
            thumbnail.right <= bounds.right + 1 &&
            thumbnail.bottom <= bounds.bottom + 1
            ? []
            : [element.getAttribute("data-starter-thumbnail")];
        }),
      ),
    )
    .toEqual([]);
}

async function outerScroll(page: Page) {
  return page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
}

async function accessibleDialog(
  page: Page,
  selector = '[data-testid="board-creation-dialog"][open]',
) {
  // WebKit can paint a system-theme change after the color-mode attribute updates.
  // Require the settled dialog to have no violations; persistent defects still fail.
  await expect
    .poll(
      async () =>
        (
          await new AxeBuilder({ page })
            .include(selector)
            .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
            .analyze()
        ).violations,
    )
    .toEqual([]);
}

async function templateLibraryFits(dialog: Locator) {
  await expect(dialog).toBeVisible();
  const use = dialog.getByRole("button", { name: "Use template", exact: true });
  await expect(use).toBeVisible();
  await expect
    .poll(
      () =>
        dialog.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return (
            bounds.left >= -1 &&
            bounds.top >= -1 &&
            bounds.right <= innerWidth + 1 &&
            bounds.bottom <= innerHeight + 1 &&
            element.scrollWidth <= element.clientWidth + 1
          );
        }),
      { message: "The template library stays within the viewport without horizontal overflow" },
    )
    .toBe(true);
  await expect(use).toBeInViewport({ ratio: 1 });
}

async function editWorkshopSettings(dialog: Locator) {
  const prompt = dialog.getByRole("textbox", { name: "Prompt", exact: true });
  await expect(prompt).not.toHaveValue("");
  await prompt.fill("What should we understand before our next milestone?");
  await dialog
    .locator("summary")
    .filter({ hasText: /^Workshop settings$/ })
    .click();
  const identity = dialog.getByRole("combobox", { name: "Participant identity", exact: true });
  await identity.selectOption("alias");
  await expect(identity).toHaveValue("alias");
  const moderation = dialog.getByRole("checkbox", {
    name: "Review ideas before publishing",
    exact: true,
  });
  await moderation.uncheck();
  await expect(moderation).not.toBeChecked();
  const visible = dialog.getByRole("checkbox", {
    name: "Show approved ideas during collection",
    exact: true,
  });
  await visible.check();
  await expect(visible).toBeChecked();
  const votes = dialog.getByRole("spinbutton", {
    name: "Votes per participant (1–10)",
    exact: true,
  });
  await votes.fill("5");
  await expect(votes).toHaveValue("5");
  const lifetime = dialog.getByRole("spinbutton", {
    name: "Board lifetime in days (1–30)",
    exact: true,
  });
  await lifetime.fill("14");
  await expect(lifetime).toHaveValue("14");
  await expect(prompt).toHaveValue("What should we understand before our next milestone?");
}

test("New board keeps desktop starters, settings and creation actions usable", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareOrganization(page, testInfo);
  const unchanged = observeCreation(page);
  await page.goto("/boards");
  const opener = page.getByRole("button", { name: "New board", exact: true });
  await opener.focus();
  const initialScroll = await outerScroll(page);
  await opener.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New board", exact: true });
  const title = dialog.getByRole("textbox", { name: "Board title", exact: true });
  await expect(title).toBeFocused();
  await expect(dialog.getByRole("heading", { name: "New board", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Team canvas", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await fits(page);
  await dialogFits(dialog);

  await page.setViewportSize({ width: 1440, height: 640 });
  const gallery = dialog.getByTestId("board-starters-scroll");
  const body = dialog.getByTestId("board-creation-body");
  const bodyScroll = await body.evaluate((element) => element.scrollTop);
  expect(await gallery.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
    true,
  );
  await gallery.hover();
  await page.mouse.wheel(0, 1200);
  await expect.poll(() => gallery.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await body.evaluate((element) => element.scrollTop)).toBe(bodyScroll);
  await dialogFits(dialog);
  expect(await outerScroll(page)).toEqual(initialScroll);

  await page.setViewportSize({ width: 1440, height: 900 });
  const project = dialog.getByRole("button", { name: /Project kickoff/ });
  await project.focus();
  await project.press("Enter");
  await expect(project).toHaveAttribute("aria-pressed", "true");
  await expect(project.locator("svg").first()).toBeVisible();
  await expect(title).toHaveValue("Project kickoff");
  await title.fill("Planning our next release");
  await expect(title).toHaveValue("Planning our next release");
  await expect(dialog.getByRole("button", { name: "Create board", exact: true })).toBeEnabled();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveAttribute("data-color-mode", colorScheme);
    await dialogFits(dialog);
    await accessibleDialog(page);
    await gallery.evaluate((element) => element.scrollTo(0, 0));
    await dialog.screenshot({ path: testInfo.outputPath(`creation-desktop-${colorScheme}.png`) });
  }

  const workshop = dialog.getByRole("button", { name: "Guided workshop", exact: true });
  await workshop.click();
  await expect(workshop).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Team canvas", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(title).toHaveValue("Planning our next release");
  await editWorkshopSettings(dialog);
  await dialogFits(dialog);
  await accessibleDialog(page);
  expect(await outerScroll(page)).toEqual(initialScroll);
  unchanged();

  await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  unchanged();
});

test("@mobile New board fits 320 and 390 screens in both themes without creating during setup", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 320, height: 844 });
  await prepareOrganization(page, testInfo);
  const unchanged = observeCreation(page);
  await page.goto("/boards");
  const opener = page.getByRole("button", { name: "New board", exact: true });
  await opener.focus();
  const initialScroll = await outerScroll(page);
  await opener.tap();
  const dialog = page.getByRole("dialog", { name: "New board", exact: true });
  await fits(page);
  await dialogFits(dialog);
  const project = dialog.getByRole("button", { name: /Project kickoff/ });
  await project.tap();
  await expect(project).toHaveAttribute("aria-pressed", "true");
  const title = dialog.getByRole("textbox", { name: "Board title", exact: true });
  await expect(title).toHaveValue("Project kickoff");
  await title.fill("Our mobile project plan");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-color-mode", colorScheme);
      await fits(page);
      await dialogFits(dialog);
      await accessibleDialog(page);
      await dialog.screenshot({
        path: testInfo.outputPath(`creation-mobile-${width}-${colorScheme}.png`),
      });
      expect(await outerScroll(page)).toEqual(initialScroll);
    }
  }

  await dialog.getByRole("button", { name: "Guided workshop", exact: true }).tap();
  await expect(title).toHaveValue("Our mobile project plan");
  await editWorkshopSettings(dialog);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await fits(page);
    await dialogFits(dialog);
    expect(await outerScroll(page)).toEqual(initialScroll);
  }
  await accessibleDialog(page);
  unchanged();
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 320, height: 256 },
  ]) {
    await page.setViewportSize(viewport);
    // Rotation can reflow the inert workspace; dialog scrolling must preserve that position.
    const resizedScroll = await outerScroll(page);
    await title.scrollIntoViewIfNeeded();
    await expect(title).toBeInViewport();
    await expect(title).toHaveValue("Our mobile project plan");
    const create = dialog.getByRole("button", { name: "Create board", exact: true });
    await create.scrollIntoViewIfNeeded();
    await dialogFits(dialog);
    await expect(create).toBeEnabled();
    expect(await outerScroll(page)).toEqual(resizedScroll);
  }
  await dialog.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  unchanged();
});

test("Template library searches and filters before opening a prefilled board setup", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareOrganization(page, testInfo);
  const unchanged = observeCreation(page);
  await page.goto("/boards");
  const strip = page.getByTestId("canvas-template-strip");
  const quickStart = strip.getByRole("button", { name: "Possibility map", exact: true });
  await expect(quickStart).toBeVisible();
  await expect(strip.getByRole("button", { name: "Project kickoff", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("board-library-template-strip.png") });
  const opener = page.getByRole("button", { name: "Explore templates", exact: true });
  await opener.focus();
  const initialScroll = await outerScroll(page);
  await opener.press("Enter");
  const library = page.getByRole("dialog", { name: "Template library", exact: true });
  const creation = page.getByRole("dialog", { name: "New board", exact: true });
  const search = library.getByLabel("Search templates", { exact: true });
  const project = library.getByRole("button", { name: "Project kickoff", exact: true });
  const possibility = library.getByRole("button", { name: "Possibility map", exact: true });
  await expect(search).toHaveAttribute("placeholder", /\S/);
  await expect(project).toBeVisible();
  await expect(creation).toHaveCount(0);

  await search.fill("kickoff");
  await expect(project).toBeVisible();
  await expect(possibility).toHaveCount(0);
  // This term occurs in the description, rather than the title or category.
  await search.fill("unknowns");
  await expect(project).toBeVisible();
  await expect(library.getByRole("button", { name: "Decision paths", exact: true })).toHaveCount(0);
  // Category copy is searchable even when it is absent from the card's title/description.
  await search.fill("Brainstorming");
  await expect(possibility).toBeVisible();
  await expect(project).toHaveCount(0);
  await search.fill("");
  const planning = library.getByRole("button", { name: "Project planning", exact: true });
  await planning.click();
  await expect(planning).toHaveAttribute("aria-pressed", "true");
  await expect(project).toBeVisible();
  await expect(
    library.getByRole("button", { name: "Experience retrospective", exact: true }),
  ).toHaveCount(0);
  // A matching card in another category must not bypass the selected use-case filter.
  await search.fill("challenge");
  await expect(library.getByText("No matching templates", { exact: true })).toBeVisible();
  await library.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(library.getByRole("button", { name: "All templates", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(project).toBeVisible();
  await expect(possibility).toBeVisible();
  await expect(
    library.getByRole("button", { name: "Experience retrospective", exact: true }),
  ).toBeVisible();

  await project.focus();
  await project.press("Enter");
  await expect(project).toHaveAttribute("aria-pressed", "true");
  await expect(library).toBeVisible();
  await expect(creation).toHaveCount(0);
  unchanged();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveAttribute("data-color-mode", colorScheme);
    await fits(page);
    await templateLibraryFits(library);
    await accessibleDialog(page, '[data-testid="canvas-template-browser"][open]');
    await library
      .getByTestId("template-browser-body")
      .evaluate((element) => element.scrollTo(0, 0));
    await library.screenshot({
      path: testInfo.outputPath(`template-library-desktop-${colorScheme}.png`),
    });
    expect(await outerScroll(page)).toEqual(initialScroll);
  }

  await library.getByRole("button", { name: "Use template", exact: true }).press("Enter");
  await expect(library).toHaveCount(0);
  const title = creation.getByRole("textbox", { name: "Board title", exact: true });
  await expect(title).toHaveValue("Project kickoff");
  await creation.getByRole("button", { name: "Guided workshop", exact: true }).click();
  await expect(creation.getByRole("textbox", { name: "Prompt", exact: true })).toHaveValue(
    "What must we understand together to begin this project well?",
  );
  await dialogFits(creation);
  unchanged();
  await creation.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(creation).toHaveCount(0);

  await opener.focus();
  await opener.press("Enter");
  await expect(library).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(library).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.press("Enter");
  await expect(library).toBeVisible();
  await library.getByRole("button", { name: "Close template library", exact: true }).press("Enter");
  await expect(library).toHaveCount(0);
  await expect(opener).toBeFocused();

  await quickStart.focus();
  await quickStart.press("Enter");
  await expect(title).toHaveValue("Possibility map");
  await creation.getByRole("button", { name: "Guided workshop", exact: true }).click();
  await expect(creation.getByRole("textbox", { name: "Prompt", exact: true })).toHaveValue(
    "What could we try to make this challenge easier for the people affected?",
  );
  unchanged();
  await creation.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(creation).toHaveCount(0);
  await expect(quickStart).toBeFocused();
  unchanged();
});

test("@mobile Template library remains usable at narrow widths before explicit creation", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 320, height: 844 });
  await prepareOrganization(page, testInfo);
  const unchanged = observeCreation(page);
  await page.goto("/boards");
  const opener = page.getByRole("button", { name: "Explore templates", exact: true });
  await opener.focus();
  const initialScroll = await outerScroll(page);
  await opener.tap();
  const library = page.getByRole("dialog", { name: "Template library", exact: true });
  const creation = page.getByRole("dialog", { name: "New board", exact: true });
  const search = library.getByLabel("Search templates", { exact: true });
  const project = library.getByRole("button", { name: "Project kickoff", exact: true });
  const body = library.getByTestId("template-browser-body");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-color-mode", colorScheme);
      await fits(page);
      await templateLibraryFits(library);
      await accessibleDialog(page, '[data-testid="canvas-template-browser"][open]');
      await body.evaluate((element) => element.scrollTo(0, 0));
      await library.screenshot({
        path: testInfo.outputPath(`template-library-mobile-${width}-${colorScheme}.png`),
      });
      expect(await outerScroll(page)).toEqual(initialScroll);
    }
  }

  const category = library.getByRole("combobox", { name: "Use cases", exact: true });
  await category.selectOption("project");
  await expect(category).toHaveValue("project");
  await search.fill("unknowns");
  await expect(project).toBeVisible();
  await project.tap();
  await expect(project).toHaveAttribute("aria-pressed", "true");
  await expect(creation).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  const resizedScroll = await outerScroll(page);
  await search.scrollIntoViewIfNeeded();
  await expect(search).toBeInViewport();
  await templateLibraryFits(library);
  expect(await outerScroll(page)).toEqual(resizedScroll);
  unchanged();

  await library.getByRole("button", { name: "Use template", exact: true }).tap();
  await expect(library).toHaveCount(0);
  const title = creation.getByRole("textbox", { name: "Board title", exact: true });
  await expect(title).toHaveValue("Project kickoff");
  await title.fill("A mobile planning session");
  await expect(title).toHaveValue("A mobile planning session");
  await dialogFits(creation);
  unchanged();
  await creation.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(creation).toHaveCount(0);
  await opener.focus();
  await opener.tap();
  await expect(library).toBeVisible();
  await library.getByRole("button", { name: "Close template library", exact: true }).tap();
  await expect(library).toHaveCount(0);
  await expect(opener).toBeFocused();
  unchanged();
});

test("a reviewed Idea Board draft can attach and edit a Canvas template after a lost receipt", async ({
  page,
  browser,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareOrganization(page, testInfo);
  const title = `Shared garden workshop ${randomUUID().slice(0, 8)}`;
  const objective = "Discuss how to improve the shared garden with neighbourhood volunteers.";
  const canvasPath = `${api}/v1/canvas-boards`;
  const attempts: string[] = [];
  const acceptedCanvasIds: string[] = [];

  await page.route(canvasPath, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.push(route.request().postData()!);
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.status(), await response.text()).toBe(201);
    acceptedCanvasIds.push((await response.json()).board.id);
    // Drop the first acknowledgement after the real server has committed the canvas.
    if (attempts.length === 1) return route.abort("failed");
    return route.fulfill({ response });
  });

  await page.goto("/create/ai");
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

  const reviewName = "Review Idea Board setup";
  await page.getByRole("button", { name: reviewName, exact: true }).click();
  const review = page.getByRole("region", { name: reviewName, exact: true });
  await review.getByRole("checkbox", { name: "Include contribution prompt", exact: true }).check();
  await review.getByRole("checkbox", { name: "Include agenda", exact: true }).check();
  await review
    .getByRole("checkbox", { name: "Include suggested group", exact: true })
    .first()
    .check();
  await review.getByRole("checkbox", { name: "Include starter idea", exact: true }).first().check();
  const [draftResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === `${api}/v1/idea-boards/reviewed-brief-drafts` &&
        response.request().method() === "POST",
    ),
    review.getByRole("button", { name: "Create Idea Board draft", exact: true }).click(),
  ]);
  expect(draftResponse.status()).toBe(201);
  const { notes } = draftResponse.request().postDataJSON() as CreateReviewedBriefIdeaBoard;
  expect(notes).toEqual({
    agenda: expect.stringMatching(/\S/u),
    suggestedGroups: [expect.stringMatching(/\S/u)],
    starterIdeas: [expect.stringMatching(/\S/u)],
  });
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}$/u);
  const boardPage = new URL(page.url());
  const sourceBoardId = boardPage.pathname.split("/").at(-1)!;
  const sourcePath = `${api}/v1/idea-boards/${sourceBoardId}`;
  expect((await page.request.get(`${canvasPath}/workshop/${sourceBoardId}`)).status()).toBe(404);

  const blank = page.getByRole("button", { name: "Add canvas view", exact: true });
  const explore = page.getByRole("button", { name: "Explore templates", exact: true });
  const library = page.getByRole("dialog", { name: "Template library", exact: true });
  const kickoff = library.getByRole("button", { name: "Project kickoff", exact: true });
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(blank).toBeEnabled();
  await explore.click();
  await templateLibraryFits(library);
  await library.getByRole("searchbox", { name: "Search templates", exact: true }).fill("kickoff");
  await kickoff.click();
  await expect(kickoff).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(library).toHaveCount(0);
  await expect(explore).toBeFocused();
  expect(attempts).toHaveLength(0);

  await explore.press("Enter");
  await kickoff.click();
  expect(attempts).toHaveLength(0);
  await library.getByRole("button", { name: "Use template", exact: true }).click();
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeEnabled();
  await expect(page).toHaveURL(boardPage.href);
  expect(acceptedCanvasIds).toHaveLength(1);
  const canvasId = acceptedCanvasIds[0]!;
  await retry.click();
  await expect(page).toHaveURL(new URL(`/canvas/${canvasId}`, boardPage).href);
  expect(attempts).toEqual([attempts[0], attempts[0]]);
  expect(JSON.parse(attempts[0]!)).toMatchObject({
    title,
    boardType: "workshop",
    sourceBoardId,
    templateId: "project-kickoff",
  });
  expect(acceptedCanvasIds).toEqual([canvasId, canvasId]);

  await expect(page.getByTestId("canvas-surface")).toBeVisible();
  const canvas = await snapshot(page, canvasId);
  expect(canvas).toMatchObject({ sourceBoardId, title, capabilities: { edit: true } });
  const templateTitle = canvas.objects.find(
    (object) => object.type === "text" && object.text === "Project kickoff",
  );
  expect(templateTitle).toBeDefined();
  await expect(page.locator(`[data-canvas-object="${templateTitle!.id}"]`)).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 900 });
  const frameTitles = ["Purpose", "People and roles", "Unknowns", "First milestone"];
  expect(
    canvas.objects
      .filter((object) => object.type === "frame")
      .map((object) => object.text)
      .sort(),
  ).toEqual([...frameTitles].sort());
  const nativeScene = JSON.stringify(canvas.objects);
  for (const note of [notes.agenda, ...notes.suggestedGroups, ...notes.starterIdeas])
    expect(nativeScene).not.toContain(note);
  const outline = await openInspector(page, "Objects");
  for (const name of frameTitles)
    await expect(outline.getByRole("button", { name, exact: true })).toBeVisible();
  await outline.getByRole("button", { name: "Purpose", exact: true }).click();
  const editedTitle = "Make the garden easier to share";
  await saveText(page, editedTitle);

  await page.goto(boardPage.href);
  const attached = page.getByRole("link", { name: "Open workshop canvas", exact: true });
  await expect(attached).toHaveAttribute("href", `/canvas/${canvasId}`);
  await expect(explore).toHaveCount(0);
  await expect(blank).toHaveCount(0);
  const setup = page.getByRole("region", { name: "Draft setup", exact: true });
  await expect(setup.getByRole("textbox", { name: "Facilitator agenda", exact: true })).toHaveValue(
    notes.agenda,
  );
  const source = await page.request.get(sourcePath);
  expect(source.ok()).toBe(true);
  expect(await source.json()).toMatchObject({
    board: { title, description: objective, status: "draft", facilitatorSetup: notes },
  });

  const guest = await browser.newContext();
  try {
    const publicRead = await guest.request.get(`${sourcePath}/public`);
    expect(publicRead.ok()).toBe(true);
    const publicState = await publicRead.json();
    expect(publicState.board).toMatchObject({ status: "draft", description: objective });
    expect(publicState.board).not.toHaveProperty("facilitatorSetup");
  } finally {
    await guest.close();
  }

  await attached.click();
  await expect(page).toHaveURL(new URL(`/canvas/${canvasId}`, boardPage).href);
  await expect(page.getByTestId("canvas-surface")).toBeVisible();
  const reopened = await snapshot(page, canvasId);
  expect(reopened.objects).toContainEqual(
    expect.objectContaining({ type: "frame", text: editedTitle }),
  );
  const listed = await page.request.get(`${canvasPath}?search=${encodeURIComponent(title)}`);
  expect(listed.ok()).toBe(true);
  expect(await listed.json()).toMatchObject({
    boards: [{ id: canvasId, title, sourceBoardId }],
    nextCursor: null,
  });
  expect(attempts).toHaveLength(2);
});

test("template confirmation explains a canvas attached in another tab", async ({
  page,
}, testInfo) => {
  await prepareOrganization(page, testInfo);
  const { creator } = await account(page);
  const title = `Workshop attachment ${randomUUID().slice(0, 8)}`;
  const source = await page.request.post(`${api}/v1/idea-boards`, {
    data: { title, idempotencyKey: randomUUID() },
  });
  expect(source.status(), await source.text()).toBe(201);
  const { id: sourceBoardId } = (await source.json()).board;
  await page.goto(`/boards/${sourceBoardId}`);
  const boardUrl = page.url();
  await page.getByRole("button", { name: "Explore templates", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Template library", exact: true });
  await library.getByRole("button", { name: "Project kickoff", exact: true }).click();

  const otherTab = await page.context().newPage();
  let canvasId: string;
  try {
    const attached = await otherTab.request.post(`${api}/v1/canvas-boards`, {
      data: {
        workspaceId: creator.workspaceId,
        title,
        boardType: "workshop",
        sourceBoardId,
        operationId: randomUUID(),
      },
    });
    expect(attached.status(), await attached.text()).toBe(201);
    canvasId = (await attached.json()).board.id;
  } finally {
    await otherTab.close();
  }

  await library.getByRole("button", { name: "Use template", exact: true }).click();
  await expect(
    page.getByText("Another action already attached a canvas to this Idea Board.", { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(boardUrl);
  const link = page.getByRole("link", { name: "Open workshop canvas", exact: true });
  await expect(link).toHaveAttribute("href", `/canvas/${canvasId}`);
  await link.click();
  await expect(page).toHaveURL(new URL(`/canvas/${canvasId}`, boardUrl).href);
  expect((await snapshot(page, canvasId)).objects).toEqual([]);
});

test("@mobile reuses an authored workshop layout and recovers an unconfirmed attachment", async ({
  page,
}, testInfo) => {
  await prepareOrganization(page, testInfo);
  const { creator } = await account(page);
  const prefix = randomUUID().slice(0, 8);
  const title = `Prior workshop ${prefix}`;
  async function workshop(name: string) {
    const result = await page.request.post(`${api}/v1/idea-boards`, {
      data: { title: name, idempotencyKey: randomUUID() },
    });
    expect(result.status(), await result.text()).toBe(201);
    return (await result.json()).board.id as string;
  }
  const originalBoardId = await workshop(title);
  const targetBoardId = await workshop(`New workshop ${prefix}`);
  const canvasPath = `${api}/v1/canvas-boards`;
  async function attach(name: string, sourceBoardId: string) {
    const result = await page.request.post(canvasPath, {
      data: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        workspaceId: creator.workspaceId,
        title: name,
        boardType: "workshop",
        sourceBoardId,
        operationId: randomUUID(),
      },
    });
    expect(result.status(), await result.text()).toBe(201);
    return (await result.json()).board.id as string;
  }
  const originalId = await attach(title, originalBoardId);
  const secondTitle = `Second workshop ${prefix}`;
  await attach(secondTitle, await workshop(secondTitle));
  const frameId = randomUUID();
  const nestedId = randomUUID();
  const stickyId = randomUUID();
  const shapeId = randomUUID();
  const connectorId = randomUUID();
  const privateText = "Confidential notes for the original workshop";
  const sourceObjects = [
    {
      id: frameId,
      type: "frame",
      x: -180,
      y: 40,
      width: 420,
      height: 290,
      color: "blue",
      text: privateText,
      visibility: "published",
    },
    {
      id: nestedId,
      type: "frame",
      parentId: frameId,
      x: -154,
      y: 78,
      width: 368,
      height: 190,
      color: "purple",
    },
    {
      id: stickyId,
      type: "sticky",
      parentId: nestedId,
      x: -120,
      y: 110,
      width: 86,
      height: 60,
    },
    {
      id: shapeId,
      type: "diamond",
      parentId: nestedId,
      x: 62,
      y: 150,
      width: 98,
      height: 80,
    },
    {
      id: connectorId,
      type: "connector",
      parentId: nestedId,
      x: -34,
      y: 140,
      width: 96,
      height: 50,
      from: { objectId: stickyId, anchor: "right", x: -34, y: 140 },
      to: { objectId: shapeId, anchor: "left", x: 62, y: 190 },
      routing: "elbow",
      lineStyle: "dashed",
      endMarker: "arrow",
      text: privateText,
    },
  ].map((object) => CanvasObjectCreateSchema.parse(object));
  const edit = await page.request.post(`${canvasPath}/${originalId}/commands`, {
    data: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      operationId: randomUUID(),
      command: {
        type: "batch",
        operations: sourceObjects.map((object) => ({ type: "create", object })),
      },
    },
  });
  expect(edit.status(), await edit.text()).toBe(200);
  const { canvasSeq } = (await edit.json()).board;

  const nextPage = Promise.withResolvers<void>();
  await page.route(`${canvasPath}/workshop-layouts?*`, async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("limit", "1");
    if (url.searchParams.has("cursor")) await nextPage.promise;
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  const attempts: string[] = [];
  const results: { id: string; outcome: string }[] = [];
  await page.route(canvasPath, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.push(route.request().postData()!);
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.status(), await response.text()).toBe(201);
    const { board, outcome } = await response.json();
    results.push({ id: board.id, outcome });
    if (attempts.length === 1) return route.abort("failed");
    return route.fulfill({ response });
  });

  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`/boards/${targetBoardId}`);
  const opener = page.getByRole("button", { name: "Reuse a workshop layout", exact: true });
  const dialog = page.getByRole("dialog", { name: "Reuse a workshop layout", exact: true });
  await opener.click();
  const picker = dialog.getByRole("combobox", { name: "Source workshop canvas", exact: true });
  const more = dialog.getByRole("button", { name: "Load more canvases", exact: true });
  await more.focus();
  await more.press("Enter");
  try {
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute("aria-disabled", "true");
  } finally {
    nextPage.resolve();
  }
  await expect(more).toHaveCount(0);
  await expect(picker).toBeFocused();
  await picker.selectOption({ label: title });
  const apply = dialog.getByRole("button", { name: "Use workshop layout", exact: true });
  await expect(apply).toBeEnabled();
  await expect(dialog.locator("svg [data-canvas-object]")).toHaveCount(sourceObjects.length);
  await expect(dialog.locator('svg path[stroke-dasharray="8 5"][marker-end]')).toBeVisible();
  await expect(dialog.getByText(privateText, { exact: true })).toHaveCount(0);
  await fits(page);
  expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);
  expect(attempts).toHaveLength(0);
  await apply.click();
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeEnabled();
  expect(results).toHaveLength(1);
  expect((await snapshot(page, originalId)).objects.find(({ id }) => id === frameId)?.text).toBe(
    privateText,
  );
  const removed = await page.request.delete(`${canvasPath}/${originalId}`);
  expect(removed.status(), await removed.text()).toBe(204);

  const canvasId = results[0]!.id;
  await retry.click();
  await expect(page).toHaveURL(`/canvas/${canvasId}`);
  expect(attempts).toEqual([attempts[0], attempts[0]]);
  expect(JSON.parse(attempts[0]!)).toMatchObject({
    sourceBoardId: targetBoardId,
    workshopLayout: { canvasId: originalId, canvasSeq, format: "structured" },
  });
  expect(results).toEqual([
    { id: canvasId, outcome: "created" },
    { id: canvasId, outcome: "replayed" },
  ]);
  const saved = await snapshot(page, canvasId);
  expect(saved.sourceBoardId).toBe(targetBoardId);
  const outer = saved.objects.find((object) => object.type === "frame" && object.color === "blue");
  const inner = saved.objects.find(
    (object) => object.type === "frame" && object.color === "purple",
  );
  const sticky = saved.objects.find((object) => object.type === "sticky");
  const shape = saved.objects.find((object) => object.type === "diamond");
  const connector = saved.objects.find((object) => object.type === "connector");
  expect(saved.objects).toHaveLength(sourceObjects.length);
  expect(outer).toMatchObject({ width: 420, height: 290, parentId: null });
  expect(inner).toMatchObject({ parentId: outer?.id, x: outer!.x + 26, y: outer!.y + 38 });
  expect(sticky).toMatchObject({ parentId: inner?.id });
  expect(shape).toMatchObject({ parentId: inner?.id });
  expect(connector).toMatchObject({
    parentId: inner?.id,
    from: { objectId: sticky?.id, anchor: "right" },
    to: { objectId: shape?.id, anchor: "left" },
    routing: "elbow",
    lineStyle: "dashed",
    endMarker: "arrow",
  });
  for (const object of saved.objects) {
    expect([frameId, nestedId, stickyId, shapeId, connectorId]).not.toContain(object.id);
    expect(object).toMatchObject({ text: "", visibility: "team" });
  }
});
