import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
const draftsPath = "/v1/authoring/round-brief/drafts";
const prompt = "Create a Round about identifying which materials belong in a recycling bin.";

async function prepareComposer(page: Page) {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  const account = await page.request.get(`${api}/v1/auth/me`);
  expect(account.ok()).toBe(true);
  const { creator } = (await account.json()) as {
    creator: { userId: string; workspaceId: string };
  };

  const writes: { path: string; query: Record<string, string>; body: unknown }[] = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (request.method() === "POST" && (pathname === draftsPath || pathname === "/v1/quizzes")) {
      writes.push({
        path: pathname,
        query: Object.fromEntries(searchParams),
        body: request.postDataJSON(),
      });
    }
  });
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(prompt);
  return {
    creator,
    writes,
    preview: page.getByRole("button", { name: "Preview brief", exact: true }),
    title: page.getByRole("textbox", { name: "Title", exact: true }),
    objective: page.getByRole("textbox", { name: "Learning objective", exact: true }),
    create: page.getByRole("button", { name: "Create Round draft", exact: true }),
    discard: page.getByRole("button", { name: "Discard brief", exact: true }),
  };
}

function draftResponse(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === draftsPath,
  );
}

async function expectLibraryDraft(page: Page, title: string, description: string, id: string) {
  await page.goto(`/library?${new URLSearchParams({ kind: "round", q: title })}`);
  await expect(page.getByRole("link", { name: "My workspace", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const card = page
    .locator("[data-library-collection]")
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", { name: title, exact: true }),
    });
  await expect(card).toHaveCount(1);
  await expect(card.getByText("Draft", { exact: true })).toBeVisible();
  await expect(card.getByText(description, { exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: "Edit", exact: true })).toHaveAttribute(
    "href",
    `/quiz/${id}`,
  );
}

for (const tag of ["", " @mobile"]) {
  test(`an approved Round brief makes an editable Library draft only on explicit creation${tag}`, async ({
    page,
  }) => {
    const { creator, writes, preview, title, objective, create, discard } =
      await prepareComposer(page);
    await expect(create).toBeHidden();
    await preview.click();
    await expect(title).toBeEditable();
    expect(writes).toEqual([]);
    await discard.click();
    await expect(create).toBeHidden();
    expect(writes).toEqual([]);

    const approvedTitle = `Recycling choices ${randomUUID().slice(0, 8)}`;
    const approvedObjective = "Sort classroom materials using the local recycling guide.";
    const excerpt = "Review copy for staff only. Our next collection route is still provisional.";
    await page.getByRole("button", { name: "Add text or document", exact: true }).click();
    await page.getByRole("button", { name: "Pasted text", exact: true }).click();
    await page.getByRole("textbox", { name: "Paste source text", exact: true }).fill(excerpt);
    await page.getByRole("button", { name: "Inspect text", exact: true }).click();
    await page.getByRole("checkbox", { name: /^paragraph 1$/i }).check();
    await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Review turn inputs", exact: true }),
    ).toContainText(excerpt);
    await expect(create).toBeHidden();
    expect(writes).toEqual([]);
    await page.getByRole("button", { name: "Approve and preview", exact: true }).click();
    await title.fill(approvedTitle);
    await objective.fill(approvedObjective);
    await page.getByRole("textbox", { name: "Audience", exact: true }).fill("Grade 5 learners");
    await page.getByRole("textbox", { name: "Style", exact: true }).fill("Paired observation");
    await page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }).fill("20");
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("fr-FR");
    expect(writes).toEqual([]);

    await expect(create).toBeEnabled();
    const [created] = await Promise.all([draftResponse(page), create.click()]);
    expect(created.status()).toBe(201);
    const { quiz } = (await created.json()) as { quiz: { id: string } };
    expect(writes).toEqual([
      {
        path: draftsPath,
        query: { expectedActorId: creator.userId, expectedWorkspaceId: creator.workspaceId },
        body: {
          requestId: expect.stringMatching(
            /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i,
          ),
          title: approvedTitle,
          description: approvedObjective,
        },
      },
    ]);
    await expect(page).toHaveURL(new RegExp(`/quiz/${quiz.id}$`));
    const editorTitle = page.getByRole("textbox", {
      name: "Round title (optional for now)",
      exact: true,
    });
    await expect(editorTitle).toHaveValue(approvedTitle);
    await expect(editorTitle).toBeEditable();
    const saved = await page.request.get(`${api}/v1/quizzes/${quiz.id}`);
    expect(saved.ok()).toBe(true);
    expect(await saved.json()).toMatchObject({
      quiz: {
        status: "draft",
        draft: { title: approvedTitle, description: approvedObjective, questions: [] },
      },
      currentVersion: null,
    });
    await expectLibraryDraft(page, approvedTitle, approvedObjective, quiz.id);
  });
}

test("retrying a committed Round brief with a lost response opens the same single draft", async ({
  page,
}) => {
  const { writes, preview, title, objective, create, discard } = await prepareComposer(page);
  const approvedTitle = `Round draft retry ${randomUUID().slice(0, 8)}`;
  const approvedObjective = "Recognize the local recycling symbols.";
  let committedId = "";
  await page.route(
    (url) => url.pathname === draftsPath,
    async (route) => {
      if (route.request().method() !== "POST" || committedId) return route.continue();
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      const { quiz } = (await committed.json()) as { quiz: { id: string } };
      committedId = quiz.id;
      await route.abort("failed");
    },
  );

  await preview.click();
  await title.fill(approvedTitle);
  await objective.fill(approvedObjective);
  await expect(create).toBeEnabled();
  await create.click();
  const retry = page.getByRole("button", { name: "Retry draft creation", exact: true });
  await expect(retry).toBeEnabled();
  await expect(title).not.toBeEditable();
  await expect(objective).not.toBeEditable();
  await expect(discard).toBeDisabled();
  expect(writes).toHaveLength(1);
  expect(committedId).toBeTruthy();

  const [recovered] = await Promise.all([draftResponse(page), retry.click()]);
  expect(recovered.status()).toBe(200);
  expect(await recovered.json()).toMatchObject({ quiz: { id: committedId } });
  expect(writes).toEqual([writes[0], writes[0]]);
  await expect(page).toHaveURL(new RegExp(`/quiz/${committedId}$`));
  await expect(page.getByRole("heading", { name: approvedTitle, exact: true })).toBeVisible();
  await expectLibraryDraft(page, approvedTitle, approvedObjective, committedId);
});
