import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  PrivateIdeaBoardTemplateSettingsResponseSchema,
  type PrivateIdeaBoardTemplateSettingsRef,
  type RoundBrief,
} from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const apiPort = Number(process.env.BETA_E2E_API_PORT ?? 4200);
const api = `http://127.0.0.1:${apiPort}`;
const modelPort = Number(process.env.BETA_E2E_AUTHORING_PORT ?? apiPort + 2);
const generationPath = "/v1/authoring/round-brief/generation";
const accept = "application/json;profile=pollingpops-source-idea-board-brief-v1";
const draftPath = "/v1/idea-boards/source-brief-drafts";
const quote = "on Saturday mornings";
const approved = `The shared garden opens to volunteers ${quote}.`;
const omitted = "The office keeps a list of unused equipment in a locked cabinet.";
const suggestions = [
  { kind: "prompt", text: "What changes would make weekend volunteering easier?" },
  { kind: "agenda", text: "Reflect individually, share ideas, and discuss priorities." },
  { kind: "group", text: "Volunteer scheduling" },
  { kind: "starter", text: "Try offering a shorter weekend shift." },
];
const delivered: {
  boardBrief: RoundBrief;
  excerpts: { id: string; locator: string; text: string }[];
}[] = [];
let model: Server | undefined;

test.skip(
  process.env.BETA_E2E_IDEA_BOARD_SOURCE !== "true",
  "Source Idea Board fixture requires BETA_E2E_IDEA_BOARD_SOURCE=true.",
);

test.beforeAll(async () => {
  model = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/api/chat") {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const { messages } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        messages: { role: string; content: string }[];
      };
      delivered.push(JSON.parse(messages.find(({ role }) => role === "user")!.content));
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          done: true,
          message: {
            content: JSON.stringify({
              suggestions: suggestions.map((item) => ({
                ...item,
                citations: [{ sourceId: "paragraph-1", quote }],
              })),
            }),
          },
          prompt_eval_count: 80,
          eval_count: 60,
        }),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    model!.once("error", reject);
    model!.listen(modelPort, "127.0.0.1", resolve);
  });
});

test.afterAll(async () => {
  model?.closeIdleConnections();
  if (model)
    await new Promise<void>((resolve, reject) =>
      model!.close((error) => (error ? reject(error) : resolve())),
    );
});

test("cited Idea Board review applies only selected setup and recovers the same save @mobile", ({
  browser,
  page,
}) => reviewAndSaveBoard(browser, page, false));
test("cited Idea Board review applies private template settings and recovers after removal @mobile", ({
  browser,
  page,
}) => reviewAndSaveBoard(browser, page, true));

async function reviewAndSaveBoard(browser: Browser, page: Page, reuseTemplate: boolean) {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 740 });
  const title = `Weekend volunteering ${randomUUID().slice(0, 8)}`;
  const objective = "Help volunteers suggest more flexible shared garden shifts.";
  const generations: { requestId: string; boardBrief: RoundBrief; excerpts: unknown }[] = [];
  const saves: string[] = [];
  const boardIds: string[] = [];
  const deliveredBefore = delivered.length;

  await page.route(`**${generationPath}?*`, async (route) => {
    const request = route.request();
    const header = request.headers().accept;
    if (request.method() === "POST") {
      expect(header).toBe(accept);
      generations.push(request.postDataJSON());
    }
    if (request.method() !== "GET" || header === accept) return route.continue();
    // Use the browser brief so the cited Board is the only model turn.
    const response = await route.fetch();
    await route.fulfill({ response, json: { enabled: false } });
  });
  await page.route(`**${draftPath}`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    saves.push(route.request().postData()!);
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.ok(), await response.text()).toBe(true);
    boardIds.push((await response.json()).board.id);
    if (saves.length === 1) return route.abort("failed");
    return route.fulfill({ response });
  });

  await signInBeta(page, undefined, { returnTo: "/create/ai" });
  await specialistLocale(page, "en-CA");
  await page.reload();
  const templateTitle = `Private workshop setup ${randomUUID().slice(0, 8)}`;
  const templatePrompt = "Which private garden project should we start?";
  const templateId = randomUUID();
  let templateSettings: PrivateIdeaBoardTemplateSettingsRef | undefined;
  let templateSettingsUrl: string | undefined;
  if (reuseTemplate) {
    const account = await page.request.get(`${api}/v1/auth/me`);
    expect(account.ok()).toBe(true);
    const { creator } = await account.json();
    const source = await page.request.post(`${api}/v1/idea-boards`, {
      data: {
        idempotencyKey: randomUUID(),
        setupContext: { userId: creator.userId, workspaceId: creator.workspaceId },
        title: templateTitle,
        description: templatePrompt,
        identityMode: "alias",
        moderationEnabled: false,
        voteBudget: 6,
      },
    });
    expect(source.status(), await source.text()).toBe(201);
    const { board } = await source.json();
    const scope = new URLSearchParams({
      expectedActorId: creator.userId,
      expectedWorkspaceId: creator.workspaceId,
    });
    const endpoint = `${api}/v1/idea-board-templates`;
    const saved = await page.request.post(`${endpoint}?${scope}`, {
      data: { id: templateId, sourceId: board.id, sourceRevision: board.revision },
    });
    expect(saved.status(), await saved.text()).toBe(201);
    templateSettingsUrl = `${endpoint}/${templateId}?${scope}`;
    const projection = await page.request.get(`${endpoint}/${templateId}/settings?${scope}`);
    expect(projection.status(), await projection.text()).toBe(200);
    templateSettings = PrivateIdeaBoardTemplateSettingsResponseSchema.parse(await projection.json())
      .settings.ref;
  }
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(objective);
  await page.getByRole("button", { name: "Add sources", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Built-in starter", exact: true })
    .selectOption("exit-ticket");
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Pasted text", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Paste source text", exact: true })
    .fill(`${approved}\n\n${omitted}`);
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: /^paragraph 1$/iu }).check();
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and preview", exact: true }).click();

  const titleInput = page.getByRole("textbox", { name: "Title", exact: true });
  const audienceInput = page.getByRole("textbox", { name: "Audience", exact: true });
  const audience = "Weekend volunteers and garden coordinators";
  const open = page.getByRole("button", { name: "Review Idea Board inputs", exact: true });
  const inputs = page.getByRole("region", { name: "Review Idea Board inputs", exact: true });
  await audienceInput.fill(audience);
  for (const invalidTitle of ["Garden\u007f planning", `${"q".repeat(159)}\u0344`]) {
    await titleInput.fill(invalidTitle);
    await expect(titleInput).toHaveValue(invalidTitle);
    await expect(titleInput).toHaveAttribute("aria-invalid", "true");
    await expect(titleInput).toHaveAccessibleDescription(
      /Use 1 to 160 characters of plain text for the Idea Board title/u,
    );
    await expect(open).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Create Round draft", exact: true }),
    ).toBeEnabled();
    await expect(audienceInput).toHaveValue(audience);
    expect(generations).toHaveLength(0);
  }
  await titleInput.fill(title);
  await expect(titleInput).not.toHaveAttribute("aria-invalid", "true");
  await expect(open).toBeEnabled();
  await open.press("Enter");
  await expect(inputs.getByRole("heading", { name: "Review Idea Board inputs" })).toBeFocused();
  await expect(inputs.getByText(title, { exact: true })).toBeVisible();
  await expect(inputs.getByText(approved, { exact: true })).toBeVisible();
  await expect(inputs.getByText(omitted, { exact: true })).toHaveCount(0);
  await expect(inputs.getByText("Built-in starter title", { exact: true })).toBeVisible();
  expect(generations).toHaveLength(0);
  expect(delivered).toHaveLength(deliveredBefore);
  expect(saves).toHaveLength(0);
  await inputs.getByRole("button", { name: "Back to brief", exact: true }).click();
  await expect(open).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
  await open.press("Enter");
  await inputs.getByRole("button", { name: "Generate Idea Board setup", exact: true }).click();

  const review = page.getByRole("region", { name: "Review Idea Board setup", exact: true });
  await expect(review.getByRole("heading", { name: "Review Idea Board setup" })).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .include('section[aria-labelledby="reviewed-idea-board-heading"]')
    .analyze();
  expect(accessibility.violations).toEqual([]);
  expect(generations).toHaveLength(1);
  const generation = generations[0]!;
  expect(generation.boardBrief).toMatchObject({ title, audience, objective, language: "en-CA" });
  expect(generation.excerpts).toEqual([
    { id: "paragraph-1", locator: "paragraph 1", text: approved },
  ]);
  expect(delivered).toHaveLength(deliveredBefore + 1);
  expect(delivered.at(-1)).toMatchObject({
    boardBrief: generation.boardBrief,
    excerpts: expect.arrayContaining([
      { id: "paragraph-1", locator: "paragraph 1", text: approved },
      { id: "catalog:starter:title", locator: "Built-in starter title", text: expect.any(String) },
    ]),
  });
  expect(JSON.stringify(delivered.at(-1))).not.toContain(omitted);
  expect(JSON.stringify(delivered.at(-1))).not.toContain(templateTitle);
  expect(JSON.stringify(delivered.at(-1))).not.toContain(templatePrompt);

  const create = review.getByRole("button", { name: "Create Idea Board draft", exact: true });
  const checks = review.getByRole("checkbox");
  const preview = review.getByRole("region", { name: "Workshop preview", exact: true });
  const participantPreview = preview.getByRole("region", {
    name: "Participant starting view",
    exact: true,
  });
  const facilitatorPreview = preview.getByRole("region", {
    name: "Facilitator setup",
    exact: true,
  });
  await expect(checks).toHaveCount(suggestions.length);
  await expect(create).toBeDisabled();
  for (const [index, suggestion] of suggestions.entries()) {
    await expect(checks.nth(index)).not.toBeChecked();
    await expect(checks.nth(index)).toHaveAccessibleDescription(suggestion.text);
    const card = review.getByRole("listitem").filter({ hasText: suggestion.text });
    await expect(card.getByText(quote, { exact: true })).toBeVisible();
  }
  // Select out of order to verify that the write keeps the original suggestion order.
  await review.getByRole("checkbox", { name: "Include starter idea", exact: true }).check();
  await expect(facilitatorPreview.getByText(suggestions[3]!.text, { exact: true })).toBeVisible();
  await expect(participantPreview.getByText(suggestions[3]!.text, { exact: true })).toHaveCount(0);
  await expect(participantPreview.getByText(suggestions[0]!.text, { exact: true })).toHaveCount(0);
  await review.getByRole("checkbox", { name: "Include contribution prompt", exact: true }).check();
  await expect(participantPreview.getByText(suggestions[0]!.text, { exact: true })).toBeVisible();
  await expect(facilitatorPreview.getByText(suggestions[1]!.text, { exact: true })).toHaveCount(0);
  await expect(facilitatorPreview.getByText(suggestions[2]!.text, { exact: true })).toHaveCount(0);
  await expect(participantPreview.getByText(quote, { exact: true })).toHaveCount(0);
  const picker = review.getByRole("combobox", { name: "Private Idea Board template", exact: true });
  if (reuseTemplate) {
    await picker.selectOption({ label: templateTitle });
    await expect(review.getByText("Board nickname", { exact: true })).toBeVisible();
    await expect(review.getByText("Disabled", { exact: true })).toBeVisible();
    await expect(review.getByText("6", { exact: true })).toBeVisible();
    await expect(review.getByText(templatePrompt, { exact: true })).toHaveCount(0);
    const settingsAccessibility = await new AxeBuilder({ page })
      .include('section[aria-labelledby="reviewed-idea-board-heading"]')
      .analyze();
    expect(settingsAccessibility.violations).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  expect(saves).toHaveLength(0);
  await create.click();
  const retry = review.getByRole("button", { name: "Retry draft creation", exact: true });
  await expect(retry).toBeFocused();
  await expect(checks.first()).toBeDisabled();
  await expect(review.getByRole("button", { name: "Back to brief", exact: true })).toBeDisabled();
  if (templateSettingsUrl) {
    await expect(picker).toBeDisabled();
    expect((await page.request.delete(templateSettingsUrl)).status()).toBe(204);
  }
  await retry.click();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}$/u);
  expect(saves).toEqual([saves[0], saves[0]]);
  expect(JSON.parse(saves[0]!)).toEqual({
    idempotencyKey: expect.any(String),
    setupContext: { userId: expect.any(String), workspaceId: expect.any(String) },
    jobId: generation.requestId,
    proposalRevision: expect.any(String),
    selection: [0, 3],
    ...(templateSettings ? { templateSettings } : {}),
  });
  const boardId = new URL(page.url()).pathname.split("/").at(-1)!;
  expect(boardIds).toEqual([boardId, boardId]);
  const boardUrl = `${api}/v1/idea-boards/${boardId}`;
  const host = await page.request.get(boardUrl);
  expect(host.ok()).toBe(true);
  const hostRead = await host.json();
  expect(hostRead.board).toMatchObject({
    title,
    description: suggestions[0]!.text,
    status: "draft",
    ideas: [],
    groups: [],
    totalIdeas: 0,
    identityMode: reuseTemplate ? "alias" : "anonymous",
    moderationEnabled: !reuseTemplate,
    voteBudget: reuseTemplate ? 6 : 3,
    facilitatorSetup: {
      agenda: "",
      suggestedGroups: [],
      starterIdeas: [suggestions[3]!.text],
    },
  });
  expect(JSON.stringify(hostRead)).not.toContain(quote);
  expect(JSON.stringify(hostRead)).not.toContain(templatePrompt);

  const guest = await browser.newContext();
  try {
    const publicRead = await guest.request.get(`${boardUrl}/public`);
    expect(publicRead.ok()).toBe(true);
    const state = await publicRead.json();
    expect(state.board).toMatchObject({ description: suggestions[0]!.text, status: "draft" });
    expect(state.board).not.toHaveProperty("facilitatorSetup");
    expect(JSON.stringify(state)).not.toContain(suggestions[3]!.text);
    expect(JSON.stringify(state)).not.toContain(quote);
  } finally {
    await guest.close();
  }
}
