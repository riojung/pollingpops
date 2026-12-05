import { expect, test, type Page } from "@playwright/test";
import type { RoundBrief, RoundBriefGeneration } from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const generationPath = "/v1/authoring/round-brief/generation";
const brief: RoundBrief = {
  title: "Inspecting urban trees",
  audience: "Park volunteers",
  durationMinutes: 12,
  language: "en-CA",
  style: "Guided observation",
  objective: "Recognize signs of drought stress.",
  assumptions: ["Volunteers can compare the example trees."],
};

async function stubGeneration(page: Page, result: RoundBriefGeneration, failFirst = false) {
  const posts: { body: unknown; query: Record<string, string> }[] = [];
  await page.route(
    (url) => url.pathname === generationPath,
    async (route) => {
      const request = route.request();
      const headers = {
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-origin": new URL(page.url()).origin,
      };
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers });
      } else if (request.method() === "GET") {
        await route.fulfill({ headers, json: { enabled: true } });
      } else {
        posts.push({
          body: request.postDataJSON(),
          query: Object.fromEntries(new URL(request.url()).searchParams),
        });
        if (failFirst && posts.length === 1) {
          await route.fulfill({
            status: 502,
            headers,
            json: { error: { code: "ROUND_BRIEF_GENERATION_FAILED" } },
          });
        } else {
          await route.fulfill({ headers, json: result });
        }
      }
    },
  );
  return posts;
}

test("an author can review the turn without AbortSignal.any or AbortSignal.timeout", async ({
  page,
}) => {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await stubGeneration(page, { brief, summary: [] });
  await page.addInitScript(() => {
    Reflect.deleteProperty(AbortSignal, "any");
    Reflect.deleteProperty(AbortSignal, "timeout");
  });

  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe your Round", exact: true })
    .fill("Plan a Round on caring for urban trees.");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Approve and generate", exact: true }),
  ).toBeVisible();
});

test("an author can preview locally when the availability check times out", async ({ page }) => {
  const prompt = "Plan a Round on caring for urban trees.";
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  let availabilityRequested = false;
  await page.route(
    (url) => url.pathname === generationPath,
    () => {
      availabilityRequested = true;
      // Leave the availability request pending until the authoring page cancels it.
    },
  );
  await page.clock.install();

  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(prompt);
  await expect.poll(() => availabilityRequested).toBe(true);
  await expect(
    page.getByRole("button", { name: "Checking current inputs…", exact: true }),
  ).toBeDisabled();
  await page.clock.fastForward(8_000);

  await page.getByRole("button", { name: "Preview Round brief", exact: true }).click({
    timeout: 3_000,
  });
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    prompt,
  );
});

test("an author approves only selected document excerpts and sees the exact citation @mobile", async ({
  page,
}) => {
  const prompt = "Plan a Round for volunteers inspecting urban trees.";
  const sourceName = "Tree inspection notes.pdf";
  const omittedText = "A different handout covers tool maintenance.";
  const selectedText = "Wilting leaves can indicate drought stress in young trees.";
  const quote = "Wilting leaves can indicate drought stress";
  const summaryText = "Volunteers can look for wilting leaves during an inspection.";
  const posts = await stubGeneration(page, {
    brief,
    summary: [{ text: summaryText, citations: [{ sourceId: "page-2", quote }] }],
  });
  await page.route("**/v1/authoring/round-brief/document", async (route) => {
    const headers = {
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-origin": new URL(page.url()).origin,
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    await route.fulfill({
      headers,
      json: {
        sourceType: "pdf",
        sourceName,
        sections: [
          { id: "page-1", locator: "page 1", text: omittedText, truncated: false },
          { id: "page-2", locator: "page 2", text: selectedText, truncated: true },
        ],
        truncated: true,
      },
    });
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  const apiOrigin = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
  const account = await page.request.get(`${apiOrigin}/v1/auth/me`);
  expect(account.ok()).toBe(true);
  const { creator } = (await account.json()) as {
    creator: { userId: string; workspaceId: string };
  };
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(prompt);
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Document", exact: true }).click();
  await page.getByLabel("Choose document", { exact: true }).setInputFiles({
    name: sourceName,
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\nSynthetic test document.\n%%EOF"),
  });
  await page.getByRole("button", { name: "Scan and inspect document", exact: true }).click();
  await page.getByRole("checkbox", { name: "page 2", exact: true }).check();
  const reviewButton = page.getByRole("button", { name: "Review turn inputs", exact: true });
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const approve = page.getByRole("button", { name: "Approve and generate", exact: true });
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await reviewButton.click();
  await expect(review.getByText(/local Ollama model/)).toBeVisible();
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await expect(review.getByText("English (Canada)", { exact: true })).toBeVisible();
  await expect(review.getByText(selectedText, { exact: true })).toBeVisible();
  await expect(review.getByText(omittedText, { exact: true })).toBeHidden();
  await expect(title).toBeHidden();
  expect(posts).toEqual([]);
  await page.getByRole("button", { name: "Back to inputs", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "page 2", exact: true })).toBeChecked();
  await reviewButton.click();
  expect(posts).toEqual([]);

  await approve.click();
  await expect(title).toHaveValue(brief.title);
  await expect(title).toBeEditable();
  await expect(page.getByRole("heading", { name: "Round brief", exact: true })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    brief.objective,
  );
  const summary = page.getByRole("region", { name: "Source summary", exact: true });
  await expect(summary.getByText(/AI-generated summary/)).toBeVisible();
  await expect(summary.getByText(summaryText, { exact: true })).toBeVisible();
  await expect(summary.getByText("page 2", { exact: true })).toBeVisible();
  await expect(summary.getByText(quote, { exact: true })).toBeVisible();
  expect(posts).toEqual([
    {
      body: {
        prompt,
        language: "en-CA",
        excerpts: [{ id: "page-2", locator: "page 2", text: selectedText }],
      },
      query: { expectedActorId: creator.userId, expectedWorkspaceId: creator.workspaceId },
    },
  ]);
});

test("an author reviews a French prompt before generation and explicitly retries a failure", async ({
  page,
}) => {
  const prompt = "Préparer un Round sur les arbres en ville.";
  const title = "Observer les arbres urbains";
  const posts = await stubGeneration(
    page,
    { brief: { ...brief, title, language: "fr-FR" }, summary: [] },
    true,
  );
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "fr-FR");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Décrivez votre Round", exact: true }).fill(prompt);
  const reviewButton = page.getByRole("button", {
    name: "Vérifier les données de cet échange",
    exact: true,
  });
  await expect(reviewButton).toBeEnabled();
  await reviewButton.click();
  const review = page.getByRole("region", { name: "Vérifier les données de cet échange" });
  const titleField = page.getByRole("textbox", { name: "Titre", exact: true });
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await expect(review.getByText("Français", { exact: true })).toBeVisible();
  expect(posts).toEqual([]);
  await review.getByRole("button", { name: "Approuver et générer", exact: true }).click();
  const failure = page.getByText("Impossible de générer le plan du Round. Réessayez.", {
    exact: true,
  });
  await expect(failure).toBeVisible();
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await expect(titleField).toBeHidden();
  expect(posts).toHaveLength(1);
  await review.getByRole("button", { name: "Réessayer la génération", exact: true }).click();
  await expect(titleField).toHaveValue(title);
  await expect(failure).toBeHidden();
  await expect(page.getByRole("region", { name: "Résumé des sources", exact: true })).toBeHidden();
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt, language: "fr-FR", excerpts: [] },
    { prompt, language: "fr-FR", excerpts: [] },
  ]);
});

test("an author can choose a browser preview after a generation failure", async ({ page }) => {
  const prompt = "Plan a Round on caring for urban trees.";
  const posts = await stubGeneration(page, { brief, summary: [] }, true);
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(prompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const browserPreview = review.getByRole("button", {
    name: "Preview in this browser",
    exact: true,
  });
  await expect(browserPreview).toBeHidden();
  await review.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(browserPreview).toBeVisible();
  await browserPreview.click();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    prompt,
  );
  await expect(page.getByRole("region", { name: "Source summary", exact: true })).toBeHidden();
  expect(posts).toHaveLength(1);
});

test("a built-in starter still uses only the browser preview when generation is available", async ({
  page,
}) => {
  const posts = await stubGeneration(page, { brief, summary: [] });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe your Round", exact: true })
    .fill("Plan an exit ticket on caring for urban trees.");
  await page.getByRole("button", { name: "Add sources", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Built-in starter", exact: true })
    .selectOption("exit-ticket");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  await expect(review.getByText(/browser alone builds this fixture preview/)).toBeVisible();
  await review.getByRole("button", { name: "Approve and preview", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeEditable();
  await expect(
    page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }),
  ).toHaveValue("8");
  expect(posts).toEqual([]);
});
