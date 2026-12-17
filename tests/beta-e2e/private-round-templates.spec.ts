import { expect, test } from "@playwright/test";
import type { QuizDraft } from "@openround/contracts";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;

test("reviews a private Round template and recovers lost save and remix responses after reload", async ({
  page,
}) => {
  await signInBeta(page);
  const seed = await page.request.post(`${api}/v1/starters/source-evaluation/use`, {
    data: { locale: "en-CA" },
  });
  expect(seed.status()).toBe(201);
  const { quiz: original } = (await seed.json()) as { quiz: { id: string; draft: QuizDraft } };
  const { creator } = await (await page.request.get(`${api}/v1/auth/me`)).json();
  const query = new URLSearchParams({
    expectedActorId: creator.userId,
    expectedWorkspaceId: creator.workspaceId,
  });
  async function templates() {
    const response = await page.request.get(`${api}/v1/round-templates?${query}`);
    expect(response.ok()).toBe(true);
    return (await response.json()).templates;
  }
  const before = await templates();
  await page.goto(`/quiz/${original.id}`);
  await page.getByRole("button", { name: "Save as private template", exact: true }).click();
  const save = page.getByRole("dialog");
  await expect(save).toContainText(original.draft.questions[0]!.prompt);
  expect(await templates()).toEqual(before);
  let savedId = "";
  await page.route(
    (url) => url.origin === api && url.pathname === "/v1/round-templates",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      savedId = (await response.json()).template.id;
      await route.abort("failed");
    },
    { times: 1 },
  );
  await save.getByRole("button", { name: "Save private template", exact: true }).click();
  const retrySave = save.getByRole("button", { name: "Retry save", exact: true });
  await expect(retrySave).toBeVisible();
  expect(savedId).toBeTruthy();
  await page.reload();
  await page.getByRole("button", { name: "Save as private template", exact: true }).click();
  await retrySave.click();
  await expect(save).toContainText("Private template saved.");
  const saved = await templates();
  expect(saved).toHaveLength(before.length + 1);
  expect(saved[0].id).toBe(savedId);

  await page.setViewportSize({ width: 390, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/create/ai");
  await page.getByRole("link", { name: "Use a saved Round template", exact: true }).click();
  await expect(page).toHaveURL(/\/templates\?type=rounds&scope=private$/);
  const card = page.getByRole("article").filter({ hasText: original.draft.title }).first();
  await card.getByRole("button", { name: "Preview questions", exact: true }).click();
  const preview = page.getByRole("dialog");
  await expect(preview).toContainText(original.draft.questions[0]!.prompt);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  const usePath = `**/v1/round-templates/${savedId}/use?*`;
  let committedId = "";
  await page.route(
    usePath,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      committedId = (await response.json()).quiz.id;
      await route.abort("failed");
    },
    { times: 1 },
  );
  await preview
    .getByRole("textbox", { name: "New Round title", exact: true })
    .fill("Evidence & follow-up");
  await preview.getByRole("button", { name: "Create Round draft", exact: true }).click();
  const retry = preview.getByRole("button", { name: "Retry creating draft", exact: true });
  await expect(retry).toBeVisible();
  expect(committedId).toBeTruthy();
  await page.reload();
  await card.getByRole("button", { name: "Preview questions", exact: true }).click();
  await expect(preview.getByRole("textbox", { name: "New Round title", exact: true })).toHaveValue(
    "Evidence & follow-up",
  );
  await retry.click();
  await expect(page).toHaveURL(new RegExp(`/quiz/${committedId}$`));
  expect(committedId).not.toBe(original.id);
  const { quiz, currentVersion } = await (
    await page.request.get(`${api}/v1/quizzes/${committedId}`)
  ).json();
  expect(currentVersion).toBeNull();
  expect(quiz.draft.title).toBe("Evidence & follow-up");
  expect(quiz.draft.questions).toEqual(original.draft.questions);
});
