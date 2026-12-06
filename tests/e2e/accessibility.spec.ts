import { signInCreator } from "../support/creator-auth";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { testEmail } from "./test-email";

async function expectAccessible(page: Page) {
  // Next can stream document metadata after the route heading is visible.
  await expect(page).toHaveTitle(/\S/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

for (const path of ["/join", "/signin", "/pricing"]) {
  test(`${path} has no automatically detectable accessibility violations`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.headers()["content-security-policy"]).toMatch(
      /script-src[^;]*'nonce-[^']+'[^;]*'strict-dynamic'/,
    );
    await expect(page.locator("body")).toBeVisible();
    await expectAccessible(page);
  });
}

test("authenticated creator surfaces have no automatically detectable accessibility violations", async ({
  page,
}, testInfo) => {
  await signInCreator(page, testEmail("accessibility", testInfo), { returnTo: "/dashboard" });
  await page.waitForURL(/\/dashboard/, { waitUntil: "load" });
  await expect(page.getByRole("heading", { name: "Your checkpoint sets", level: 1 })).toBeVisible();

  await expectAccessible(page);

  await page.getByLabel("Checkpoint set title").fill("Accessible authoring check");
  await page.getByRole("button", { name: "Create checkpoint set" }).click();
  await page.waitForURL(/\/quiz\//, { waitUntil: "load" });
  await expect(
    page.getByRole("heading", { name: "Accessible authoring check", level: 1 }),
  ).toBeVisible();
  await expectAccessible(page);
});
