import { randomUUID } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import type { InteractiveQuestionBlockDraft } from "../../packages/contracts/src/index.ts";
import {
  clickEditorAction,
  createE01Deck,
  e01ApiUrl,
  e01Slide,
  readE01Record,
} from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const templatePath = "/v1/presentation-templates";

function interactiveSlides() {
  const opening = e01Slide("Facilitator workshop");
  const destination = e01Slide("Follow-up plan");
  const checkpoint: InteractiveQuestionBlockDraft = {
    id: randomUUID(),
    kind: "question",
    question: {
      id: randomUUID(),
      type: "single_select",
      prompt: "What should the facilitators do next?",
      choices: [
        { id: randomUUID(), label: "Review the plan", isCorrect: true },
        { id: randomUUID(), label: "Skip the review", isCorrect: false },
      ],
      purpose: "diagnostic",
      confidence: "off",
      delivery: "main",
      conceptKeys: [],
      linkedRecheckQuestionId: null,
      timeLimitSeconds: 20,
      basePoints: 100,
      explanation: "",
      mediaId: null,
      mediaAlt: null,
    },
    branches: [
      {
        id: randomUUID(),
        label: "Review the follow-up",
        targetBlockId: destination.id,
        condition: { kind: "correct_share", minResponses: 1, minPercent: 50 },
      },
    ],
  };
  const scene = opening.scene!;
  const navigationId = randomUUID();
  opening.scene = {
    ...scene,
    schemaVersion: 6,
    nodes: [
      ...scene.nodes,
      {
        id: navigationId,
        type: "navigation",
        label: "Open checkpoint",
        targetBlockId: checkpoint.id,
        frame: { x: 8, y: 79, width: 48, height: 16 },
      },
    ],
    readingOrder: [...scene.readingOrder, navigationId],
  };
  return { opening, checkpoint, destination };
}

async function reviewInteractions(dialog: Locator) {
  const link = dialog.getByRole("button", { name: "Open checkpoint Go to slide" });
  await expect(link).toBeEnabled();
  await link.press("Enter");
  const checkpoint = dialog.getByRole("region", { name: "Slide 2 of 3" });
  await expect(checkpoint).toBeFocused();
  await expect(checkpoint.getByText("What should the facilitators do next?")).toBeVisible();
  await checkpoint
    .getByRole("button", { name: /Review the follow-up.*Follow-up plan/ })
    .press("Enter");
  const destination = dialog.getByRole("region", { name: "Slide 3 of 3" });
  await expect(destination).toBeFocused();
  await expect(destination.getByRole("heading", { name: "Follow-up plan" })).toBeVisible();
}

test("reviews a private Presentation template and recovers a draft after a lost confirmation", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signInBeta(page, undefined, { returnTo: "/templates?type=presentations&scope=private" });
  const { opening, checkpoint, destination } = interactiveSlides();
  const source = await createE01Deck(page, [opening, checkpoint, destination], 13);
  await page.goto(`/presentation/${source.id}`);
  await clickEditorAction(page, "Save as private template");

  const save = page.getByRole("dialog", { name: "Review private Presentation template" });
  await expect(save.getByText("Facilitator workshop", { exact: true }).first()).toBeVisible();
  await expect(save).not.toContainText(opening.speakerNotes);
  await reviewInteractions(save);

  let templateId = "";
  await page.route(
    (url) => url.origin === e01ApiUrl && url.pathname === templatePath,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      templateId = (await response.json()).template.id;
      await route.abort("failed");
    },
    { times: 1 },
  );
  await save.getByRole("button", { name: "Save private template", exact: true }).click();
  await expect(save.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
  expect(templateId).toBeTruthy();
  const accountPath = `${e01ApiUrl}/v1/auth/me`;
  await page.route(accountPath, async (route) => {
    const response = await route.fetch();
    const account = await response.json();
    await route.fulfill({
      response,
      json: {
        ...account,
        productFeatures: { ...account.productFeatures, presentations: false },
      },
    });
  });
  await page.reload();
  await clickEditorAction(page, "Retry save");
  await save.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(save.getByRole("status")).toContainText("Private template saved.");
  await page.unroute(accountPath);
  await save.getByRole("link", { name: "My Presentation templates", exact: true }).click();

  await expect(page).toHaveURL(/\/templates\?type=presentations&scope=private$/);
  await page.setViewportSize({ width: 390, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  const card = page.getByRole("article").filter({ hasText: source.draft.title });
  const previewButton = card.getByRole("button", { name: "Preview", exact: true });
  await previewButton.click();
  const preview = page.getByRole("dialog");
  await expect(preview.getByText("Facilitator workshop", { exact: true }).first()).toBeVisible();
  await reviewInteractions(preview);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);

  let draftId = "";
  await page.route(
    `**${templatePath}/${templateId}/use?*`,
    async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      draftId = (await response.json()).presentation.id;
      await route.abort("failed");
    },
    { times: 1 },
  );
  const title = preview.getByRole("textbox", { name: "New Presentation title", exact: true });
  await title.fill("Next facilitator workshop");
  await preview.getByRole("button", { name: "Create Presentation draft", exact: true }).click();
  const retry = preview.getByRole("button", { name: "Retry creating draft", exact: true });
  await expect(retry).toBeVisible();
  expect(draftId).toBeTruthy();
  await page.reload();
  await previewButton.click();
  await expect(title).toHaveValue("Next facilitator workshop");
  await retry.click();
  await expect(page).toHaveURL(new RegExp(`/presentation/${draftId}$`));

  expect(draftId).not.toBe(source.id);
  const copied = await readE01Record(page, draftId);
  expect(copied.draft.title).toBe("Next facilitator workshop");
  expect(copied.draft.blocks).toEqual(
    source.draft.blocks.map((block) =>
      block.kind === "content" ? { ...block, speakerNotes: "" } : block,
    ),
  );
  expect((await readE01Record(page, source.id)).draft.blocks).toEqual(source.draft.blocks);
});
