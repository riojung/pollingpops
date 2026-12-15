import { expect, test } from "@playwright/test";
import { signInBeta } from "./sign-in";

test("a creator can review, edit, discard, and retry a Round brief @mobile", async ({ page }) => {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await expect(page).toHaveURL(/\/create$/);

  const description = "Create a Round about identifying phishing messages.";
  const revisedTitle = "Spot the phishing message";
  const excerptNotice =
    "The objective uses an excerpt from your prompt. Review the full prompt for details to include.";
  const unexpectedRequests: string[] = [];
  page.on("request", (request) => {
    const method = request.method();
    const url = new URL(request.url());
    const writesRoundData =
      /^(POST|PUT|PATCH|DELETE)$/.test(method) &&
      /^\/v1\/(quizzes|sessions|authoring)(\/|$)/.test(url.pathname);
    const sendsBrief = /phishing/i.test(`${url.href} ${request.postData() ?? ""}`);
    if (writesRoundData || sendsBrief) {
      unexpectedRequests.push(`${method} ${url.pathname}`);
    }
  });

  const createWithAi = page.getByRole("link", { name: "Create with AI", exact: true });
  await expect(createWithAi).toBeVisible();
  await createWithAi.click();
  await expect(page).toHaveURL(/\/create\/ai$/);
  await expect(page.getByText("Beta", { exact: true })).toBeVisible();

  const prompt = page.getByRole("textbox", {
    name: "Describe what you want to create",
    exact: true,
  });
  await expect(prompt).toHaveAttribute("spellcheck", "false");
  await prompt.fill(description);
  const preview = page.getByRole("button", { name: "Preview brief", exact: true });
  await preview.press("Enter");

  await expect(page.getByRole("heading", { name: "Creation brief", exact: true })).toBeFocused();
  const assumptions = page.getByRole("heading", { name: "Assumptions to verify", exact: true });
  await expect(assumptions).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    )
    .toBe(true);

  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toHaveValue(/phishing/i);
  const proposedTitle = await title.inputValue();
  for (const name of ["Title", "Audience", "Style", "Learning objective"]) {
    const field = page.getByRole("textbox", { name, exact: true });
    await expect(field).toBeEditable();
    await expect(field).toHaveAttribute("spellcheck", "false");
  }
  const objective = page.getByRole("textbox", { name: "Learning objective", exact: true });
  await expect(objective).toHaveAccessibleDescription("");
  await expect(page.getByText(excerptNotice, { exact: true })).toBeHidden();
  await title.fill(revisedTitle);
  const duration = page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true });
  await expect(duration).toHaveValue("15");
  await duration.fill("20");
  const language = page.getByRole("combobox", { name: "Language", exact: true });
  await expect(language).toHaveValue("en-CA");
  await language.selectOption("fr-FR");
  await expect(title).toHaveValue(revisedTitle);
  await expect(duration).toHaveValue("20");
  await expect(language).toHaveValue("fr-FR");

  const discard = page.getByRole("button", { name: "Discard brief", exact: true });
  await discard.press("Enter");
  await expect(title).toBeHidden();
  await expect(assumptions).toBeHidden();
  await expect(prompt).toHaveValue(description);
  await expect(prompt).toBeFocused();

  await preview.press("Enter");
  await expect(assumptions).toBeVisible();
  await expect(title).toHaveValue(proposedTitle);
  await expect(duration).toHaveValue("15");
  await expect(language).toHaveValue("en-CA");

  await discard.press("Enter");
  const ending = "Finish by asking learners to report the message.";
  const longDescription = `${description} ${"Include realistic examples and explain what to look for. ".repeat(8)}${ending}`;
  await prompt.fill(longDescription);
  await preview.press("Enter");

  await expect(objective).not.toHaveValue(/Finish by asking learners/);
  await expect(objective).toHaveAccessibleDescription(excerptNotice);
  await expect(page.getByText(excerptNotice, { exact: true })).toBeVisible();
  const chat = page.getByRole("region", { name: "Plan your content", exact: true });
  await expect(chat.getByText(ending)).toBeVisible();
  expect(unexpectedRequests).toEqual([]);
});
