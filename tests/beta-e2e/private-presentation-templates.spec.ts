import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  MediaAccessSchema,
  MediaUploadTicketSchema,
  type ContentSlideDraft,
  type InteractiveQuestionBlockDraft,
} from "../../packages/contracts/src/index.ts";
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

async function uploadImage(page: Page) {
  const data = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAGElEQVR4nGNQjliKFYmWBWNFDKMaBoUGAD21j3EPCkrmAAAAAElFTkSuQmCC",
    "base64",
  );
  const requested = await page.request.post(`${e01ApiUrl}/v1/media`, {
    data: {
      fileName: "private-template-reference.png",
      mimeType: "image/png",
      sizeBytes: data.length,
      altText: "Reference asset",
    },
  });
  expect(requested.status(), await requested.text()).toBe(201);
  const { mediaId, uploadUrl } = MediaUploadTicketSchema.parse(await requested.json());
  const uploaded = await page.request.put(uploadUrl, {
    headers: { "content-type": "image/png" },
    data,
  });
  expect(uploaded.ok()).toBe(true);
  const completed = await page.request.post(`${e01ApiUrl}/v1/media/${mediaId}/complete`);
  expect(completed.status(), await completed.text()).toBe(200);
  const { media, downloadUrl } = MediaAccessSchema.parse(await completed.json());
  expect(media.scanStatus).toBe("clean");
  expect(downloadUrl).toBeTruthy();
  return { mediaId, storageUrl: new URL(downloadUrl!) };
}

test(
  "reviews uploaded images on native slides, legacy slides, and activities before saving and remixing",
  {
    tag: "@mobile",
  },
  async ({ page }) => {
    test.skip(
      process.env.BETA_E2E_VISUAL_IMPORTS !== "true",
      "Requires the existing loopback storage and clean scanner fixture.",
    );
    test.setTimeout(120_000);
    await signInBeta(page, undefined, { returnTo: "/templates?type=presentations&scope=private" });
    const account = await page.request.get(`${e01ApiUrl}/v1/auth/me`);
    expect(account.ok()).toBe(true);
    const { creator } = await account.json();
    const { mediaId, storageUrl } = await uploadImage(page);
    let imageUnavailable = true;
    let failedImageRequests = 0;
    const loadedImageUrls = new Set<string>();
    await page.route(
      (url) => url.origin === storageUrl.origin && url.pathname === storageUrl.pathname,
      async (route) => {
        const request = route.request();
        if (imageUnavailable && request.method() === "GET" && request.resourceType() === "image") {
          failedImageRequests++;
          return route.fulfill({ status: 503, body: "Temporary storage error" });
        }
        if (request.resourceType() === "image") loadedImageUrls.add(request.url());
        return route.continue();
      },
    );
    async function failUncachedImages() {
      imageUnavailable = true;
      // WebKit can reuse the decoded image when the server signs the same URL in one second.
      const scope = new URLSearchParams({
        expectedActorId: creator.userId,
        expectedWorkspaceId: creator.workspaceId,
      });
      await expect
        .poll(async () => {
          const response = await page.request.get(`${e01ApiUrl}/v1/media/${mediaId}?${scope}`);
          const { downloadUrl } = MediaAccessSchema.parse(await response.json());
          return Boolean(downloadUrl && !loadedImageUrls.has(downloadUrl));
        })
        .toBe(true);
    }
    const { opening, checkpoint, destination } = interactiveSlides();
    const imageNodeId = randomUUID();
    opening.scene!.nodes.push({
      id: imageNodeId,
      type: "image",
      mediaId,
      altText: "Native image reference",
      frame: { x: 56, y: 35, width: 37, height: 40 },
      fit: "cover",
      focalPoint: { x: 25, y: 75 },
    });
    opening.scene!.readingOrder.push(imageNodeId);
    checkpoint.question.mediaId = mediaId;
    checkpoint.question.mediaAlt = "Activity image reference";
    const legacy: ContentSlideDraft = {
      id: destination.id,
      kind: "content",
      layout: "media",
      textElements: [
        {
          id: randomUUID(),
          role: "title",
          text: "Follow-up plan",
          region: "top_center",
          order: 0,
        },
      ],
      speakerNotes: "",
      mediaId,
      mediaAlt: "Legacy image reference",
    };
    const source = await createE01Deck(page, [opening, checkpoint, legacy], 13);
    const privateReads: URL[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (
        url.origin === e01ApiUrl &&
        url.pathname === `/v1/media/${mediaId}` &&
        url.searchParams.has("expectedActorId")
      ) {
        privateReads.push(url);
      }
    });

    async function retryFailedImages(dialog: Locator, actionLabel: string) {
      const action = dialog.getByRole("button", { name: actionLabel, exact: true });
      const retry = dialog.getByRole("button", { name: "Retry preview images", exact: true });
      await expect(retry).toBeEnabled();
      await expect(action).toBeDisabled();
      expect(failedImageRequests).toBeGreaterThan(0);
      imageUnavailable = false;
      await retry.press("Enter");
      await expect(dialog.getByRole("img", { name: "Native image reference" })).toHaveJSProperty(
        "naturalWidth",
        16,
      );
      await expect(action).toBeEnabled();
      await expect(retry).toHaveCount(0);
    }

    async function reviewImages(dialog: Locator) {
      for (const [index, name] of [
        "Native image reference",
        "Activity image reference",
        "Legacy image reference",
      ].entries()) {
        if (index > 0) await dialog.getByRole("button", { name: "Next slide" }).click();
        const stage = dialog.getByRole("region", { name: `Slide ${index + 1} of 3` });
        const image = stage.getByRole("img", { name });
        await expect(image).toBeVisible();
        await expect(image).toHaveJSProperty("naturalWidth", 16);
        if (index === 0) {
          // The narrow reading view shows the full image. The draft assertion checks the saved crop.
          await expect(image).toHaveCSS("object-fit", "contain");
          await expect(image).toHaveCSS("object-position", "50% 50%");
        }
      }
    }

    await page.goto(`/presentation/${source.id}`);
    await clickEditorAction(page, "Save as private template");
    const save = page.getByRole("dialog", { name: "Review private Presentation template" });
    await expect(save.getByText(/Images shown in this preview are included/)).toBeVisible();
    await retryFailedImages(save, "Save private template");
    await reviewImages(save);
    await save.getByRole("button", { name: "Save private template", exact: true }).click();
    await save.getByRole("link", { name: "My Presentation templates" }).click();

    const card = page.getByRole("article").filter({ hasText: source.draft.title });
    const open = card.getByRole("button", { name: "Preview", exact: true });
    await failUncachedImages();
    await open.click();
    const preview = page.getByRole("dialog");
    await expect(preview.getByText(/images shown in this preview/)).toBeVisible();
    const title = preview.getByRole("textbox", { name: "New Presentation title", exact: true });
    const description = preview.getByRole("textbox", {
      name: "New Presentation description",
      exact: true,
    });
    await title.fill("Next workshop with images");
    await description.fill("Keep the reference assets in this remix.");
    await retryFailedImages(preview, "Create Presentation draft");
    await expect(title).toHaveValue("Next workshop with images");
    await expect(description).toHaveValue("Keep the reference assets in this remix.");
    await reviewImages(preview);
    expect(privateReads.length).toBeGreaterThanOrEqual(8);
    for (const read of privateReads) {
      expect(read.searchParams.get("expectedActorId")).toBe(creator.userId);
      expect(read.searchParams.get("expectedWorkspaceId")).toBe(creator.workspaceId);
    }

    let draftId = "";
    let exactRequest: string | null = null;
    await page.route(`**${templatePath}/*/use?*`, async (route) => {
      const current = route.request().postData();
      if (draftId) {
        expect(current).toBe(exactRequest);
        return route.continue();
      }
      exactRequest = current;
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      draftId = (await response.json()).presentation.id;
      await route.abort("failed");
    });
    await preview.getByRole("button", { name: "Create Presentation draft", exact: true }).click();
    const retryDraft = preview.getByRole("button", { name: "Retry creating draft", exact: true });
    await expect(retryDraft).toBeVisible();
    expect(draftId).toBeTruthy();
    await failUncachedImages();
    await page.reload();
    await open.click();
    await expect(
      preview.getByRole("button", { name: "Retry preview images", exact: true }),
    ).toBeEnabled();
    await expect(title).toHaveValue("Next workshop with images");
    await expect(description).toHaveValue("Keep the reference assets in this remix.");
    await expect(retryDraft).toBeEnabled();
    await retryDraft.click();
    await expect(page).toHaveURL(new RegExp(`/presentation/${draftId}$`));
    const copied = await readE01Record(page, draftId);
    expect(copied.id).not.toBe(source.id);
    expect(copied.draft.title).toBe("Next workshop with images");
    expect(copied.draft.description).toBe("Keep the reference assets in this remix.");
    expect(copied.draft.blocks).toEqual(
      source.draft.blocks.map((block) =>
        block.kind === "content" ? { ...block, speakerNotes: "" } : block,
      ),
    );
  },
);
