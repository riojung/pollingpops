import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signInBeta } from "./sign-in";

test("the workspace Help link opens a matching task and its verified guide", async ({ page }) => {
  await signInBeta(page, undefined, { returnTo: "/library" });
  const helpLink = page.getByRole("link", { name: "Help", exact: true });
  await expect(helpLink).toHaveAttribute("href", "/help?topic=library#contextual-help");
  await helpLink.click();

  const help = page.getByRole("region", { name: "Help with a task" });
  await expect(help.getByRole("heading", { level: 2 })).toBeInViewport();
  const picker = help.getByRole("combobox", { name: "What do you want to do?" });
  await expect(picker).toHaveValue("library");
  await expect(help.getByRole("link", { name: "Open Library" })).toHaveAttribute(
    "href",
    "/library",
  );

  await picker.focus();
  await expect(picker).toBeFocused();
  await picker.selectOption("results");
  await expect(help.getByRole("link", { name: "View Results" })).toHaveAttribute(
    "href",
    "/results",
  );
  await expect(help.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
  const source = help.getByRole("link", { name: "Read results and recovery evidence" });
  await source.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/resources\/guides\/reports#steps$/);
  await expect(page.locator("#steps")).toContainText("Read recovery with its denominator");
});

test("Help uses current role and export policy and falls back for an invalid task", async ({
  page,
}) => {
  await signInBeta(page);
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const account = await response.json();
    account.creator.role = "viewer";
    account.entitlements.csvExport = false;
    account.csvExportUnavailableReason = "operator_policy";
    await route.fulfill({ response, json: account });
  });
  await page.goto("/help?topic=setup#contextual-help");

  const help = page.getByRole("region", { name: "Help with a task" });
  const picker = help.getByRole("combobox", { name: "What do you want to do?" });
  await expect(help).toBeFocused();
  await expect(help.getByRole("status")).toContainText(
    "This action requires an owner or editor role.",
  );
  await expect(help.getByRole("link", { name: "Open Create" })).toHaveCount(0);

  await picker.selectOption("editor");
  await expect(help.getByRole("status")).toContainText(
    "You can preview a Round. Publishing requires an owner or editor role.",
  );
  await expect(help.getByRole("link", { name: "Open Library" })).toHaveAttribute(
    "href",
    "/library",
  );
  await expect(help.getByText("Publish explicitly", { exact: true })).toHaveCount(0);

  await picker.selectOption("export");
  await expect(help.getByRole("status")).toContainText(
    "CSV export is disabled by a deployment policy for this workspace.",
  );
  await expect(help.getByRole("status")).toContainText(
    "Export access for a saved session may differ.",
  );
  await expect(help.getByRole("link", { name: "View Results" })).toHaveCount(0);

  await page.goto("/help?topic=__proto__#contextual-help");
  await expect(picker).toHaveValue("");
  await expect(help.getByRole("status")).toHaveText("There are no verified steps for this task.");
  await expect(help.getByRole("list")).toHaveCount(0);
  await help.getByRole("link", { name: "Browse all written guides" }).click();
  await expect(page).toHaveURL(/#feature-guides$/);
  await expect(page.locator("#feature-guides")).toBeInViewport();
});

test("@mobile the task picker and citation work at a narrow viewport", async ({ page }) => {
  await signInBeta(page);
  await page.goto("/help?topic=results#contextual-help");

  const help = page.getByRole("region", { name: "Help with a task" });
  const picker = help.getByRole("combobox", { name: "What do you want to do?" });
  await expect(picker).toHaveValue("results");
  await expect(picker).toBeInViewport();
  await picker.selectOption("sessions");
  await expect(help.getByRole("link", { name: "Open Sessions" })).toHaveAttribute(
    "href",
    "/sessions",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect((await new AxeBuilder({ page }).include("#contextual-help").analyze()).violations).toEqual(
    [],
  );

  const source = help.locator("a[lang='en-CA']");
  await source.focus();
  await expect(source).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/resources\/guides\/session-history#steps$/);
  await expect(page.locator("#steps")).toContainText("Choose the content type");
});
