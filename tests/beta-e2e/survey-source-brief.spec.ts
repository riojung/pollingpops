import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
} from "@playwright/test";
import { surveyPagesCopy } from "../../apps/web/lib/i18n/survey-pages-copy";
import {
  sourceSurveyBriefProposalReviewAccept,
  type RoundBrief,
} from "../../packages/contracts/src/index.ts";
import {
  PrivateSurveyTemplateStructureResponseSchema,
  type SurveyDraft,
} from "../../packages/contracts/src/surveys.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const apiPort = Number(process.env.BETA_E2E_API_PORT ?? 4200);
const api = `http://127.0.0.1:${apiPort}`;
const providerPort = Number(process.env.BETA_E2E_AUTHORING_PORT ?? apiPort + 2);
const generationPath = "/v1/authoring/round-brief/generation";
const accept = sourceSurveyBriefProposalReviewAccept;
const approvedText = "The shared garden opens to residents at 9 a.m. on Saturdays.";
const omittedText = "The office keeps an unrelated inventory in the equipment shed.";
const pollPrompt = "Quel horaire vous conviendrait pour accéder au jardin le samedi ?";
const omittedPrompt = "À quelle fréquence souhaiteriez-vous visiter le jardin le samedi ?";
const ratingPrompt = "Dans quelle mesure cet horaire vous convient-il ?";
const providerInputs: { surveyBrief: RoundBrief; excerpts: { id: string; text: string }[] }[] = [];
let provider: Server | undefined;

test.skip(
  process.env.BETA_E2E_SURVEY_SOURCE !== "true",
  "Source Survey fixture requires BETA_E2E_SURVEY_SOURCE=true.",
);

test.beforeAll(async () => {
  provider = createServer((request, response) => {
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
      const input = JSON.parse(messages.find(({ role }) => role === "user")!.content);
      providerInputs.push(input);
      const citations = [{ sourceId: "paragraph-1", quote: "9 a.m. on Saturdays" }];
      const questions = [
        {
          required: false,
          question: {
            type: "poll",
            prompt: pollPrompt,
            choices: ["Avant 9 h", "À 9 h", "Après 9 h"],
          },
          citations,
        },
        {
          required: false,
          question: {
            type: "poll",
            prompt: omittedPrompt,
            choices: ["Jamais", "Parfois", "Souvent"],
          },
          citations,
        },
        {
          required: true,
          question: {
            type: "rating",
            prompt: ratingPrompt,
            minLabel: "Pas du tout pratique",
            maxLabel: "Très pratique",
          },
          citations,
        },
      ];
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          done: true,
          message: { content: JSON.stringify({ questions }) },
          prompt_eval_count: 80,
          eval_count: 60,
        }),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    provider!.once("error", reject);
    provider!.listen(providerPort, "127.0.0.1", resolve);
  });
});

test.afterAll(async () => {
  provider?.closeIdleConnections();
  if (provider)
    await new Promise<void>((resolve, reject) =>
      provider!.close((error) => (error ? reject(error) : resolve())),
    );
});

test("a source-backed Survey groups only approved questions into editable pages @mobile", ({
  browser,
  browserName,
  page,
}) => reviewAndSaveSurvey({ browser, browserName, page }, false));
test("a source-backed Survey reuses private template settings in review and on exact retry @mobile", ({
  browser,
  browserName,
  page,
}) => reviewAndSaveSurvey({ browser, browserName, page }, true));

async function reviewAndSaveSurvey(
  {
    browser,
    browserName,
    page,
  }: Pick<PlaywrightTestArgs & PlaywrightTestOptions, "browser" | "browserName" | "page">,
  reuseTemplate: boolean,
) {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 740 });
  const title = `Jardin partagé ${randomUUID().slice(0, 8)}`;
  const objective = "Connaître les préférences des résidents sur les horaires du jardin.";
  const generationPosts: Array<{ requestId: string; surveyBrief: RoundBrief; excerpts: unknown }> =
    [];
  const generationAccepts: string[] = [];
  const savings: string[] = [];
  const saveStatuses: number[] = [];
  const providerBefore = providerInputs.length;
  const pageCopy = surveyPagesCopy();

  await page.route(`**${generationPath}?*`, async (route) => {
    const request = route.request();
    const header = request.headers().accept;
    if (request.method() === "POST") {
      generationPosts.push(request.postDataJSON());
      generationAccepts.push(header ?? "");
    }
    // Start with the browser brief, so the Survey is the only model turn in this test.
    if (request.method() !== "GET" || header === accept) return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { enabled: false } });
  });
  await page.route("**/v1/surveys/source-brief-drafts", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    savings.push(route.request().postData()!);
    const response = await route.fetch({ maxRetries: 0 });
    saveStatuses.push(response.status());
    if (savings.length === 1) return route.abort("failed");
    return route.fulfill({ response });
  });

  await signInBeta(page, undefined, { returnTo: "/create/ai" });
  await specialistLocale(page, "en-CA");
  await page.reload();
  const account = await page.request.get(`${api}/v1/auth/me`);
  expect(account.ok()).toBe(true);
  const { productFeatures, creator } = await account.json();
  expect(productFeatures.surveyPages).toBe(true);
  const privateTitle = "Private workshop structure";
  const privatePrompt = "Which private handout needs revision?";
  const creationContext = { actorId: creator.userId, workspaceId: creator.workspaceId };
  const templateId = randomUUID();
  const scope = new URLSearchParams({
    expectedActorId: creator.userId,
    expectedWorkspaceId: creator.workspaceId,
  });
  const templatePath = `${api}/v1/survey-templates/${templateId}`;
  let templateStructure: { id: string; digest: string } | undefined;
  if (reuseTemplate) {
    const templateSource = await page.request.post(`${api}/v1/surveys/reviewed-brief-drafts`, {
      data: {
        creationRequestId: randomUUID(),
        creationContext,
        title: privateTitle,
        description: "Private workshop description",
        language: "en-CA",
        reviewed: true,
        pageBreaks: [1, 2],
        items: [
          privatePrompt,
          "Which exercise was too short?",
          "Which topic needs a follow-up?",
        ].map((prompt, index) => ({
          required: index === 0,
          question: { type: "poll", prompt, choices: ["First resource", "Second resource"] },
        })),
      },
    });
    expect(templateSource.status(), await templateSource.text()).toBe(201);
    const { survey } = await templateSource.json();
    const savedTemplate = await page.request.post(`${api}/v1/survey-templates?${scope}`, {
      data: { id: templateId, sourceId: survey.id, sourceRevision: survey.revision },
    });
    expect(savedTemplate.status(), await savedTemplate.text()).toBe(201);
    const projection = await page.request.get(`${templatePath}/structure?${scope}`);
    expect(projection.ok()).toBe(true);
    templateStructure = PrivateSurveyTemplateStructureResponseSchema.parse(await projection.json())
      .structure.ref;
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
    .fill(`${approvedText}\n\n${omittedText}`);
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: /^paragraph 1$/iu }).check();
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and preview", exact: true }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("fr-FR");

  await page.getByRole("button", { name: "Review Survey inputs", exact: true }).press("Enter");
  const inputs = page.getByRole("region", { name: "Review Survey inputs", exact: true });
  await expect(inputs.getByRole("heading", { name: "Review Survey inputs" })).toBeFocused();
  await expect(inputs.getByText(title, { exact: true })).toBeVisible();
  await expect(inputs.getByText(approvedText, { exact: true })).toBeVisible();
  await expect(inputs.getByText(omittedText, { exact: true })).toHaveCount(0);
  await expect(inputs.getByText("Built-in starter title", { exact: true })).toBeVisible();
  await expect(inputs.getByText("catalog:starter:title", { exact: true })).toBeVisible();
  expect(generationPosts).toEqual([]);
  expect(providerInputs).toHaveLength(providerBefore);
  expect(savings).toEqual([]);

  const generate = inputs.getByRole("button", { name: "Generate Survey questions", exact: true });
  await inputs
    .getByRole("heading", { name: "Review Survey inputs" })
    .press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(generate).toBeFocused();
  await generate.press("Enter");
  const review = page.getByRole("region", { name: "Review Survey questions", exact: true });
  await expect(review.getByRole("heading", { name: "Review Survey questions" })).toBeFocused();
  expect(generationAccepts).toEqual([accept]);
  expect(generationPosts).toHaveLength(1);
  const generation = generationPosts[0]!;
  expect(generation.surveyBrief).toMatchObject({ title, objective, language: "fr-FR" });
  expect(generation.excerpts).toEqual([
    { id: "paragraph-1", locator: "paragraph 1", text: approvedText },
  ]);
  expect(providerInputs).toHaveLength(providerBefore + 1);
  const delivered = providerInputs[providerBefore]!;
  expect(delivered.surveyBrief).toEqual(generation.surveyBrief);
  expect(delivered.excerpts).toEqual(
    expect.arrayContaining([
      { id: "paragraph-1", locator: "paragraph 1", text: approvedText },
      { id: "catalog:starter:title", locator: "Built-in starter title", text: expect.any(String) },
    ]),
  );
  expect(JSON.stringify(delivered)).not.toContain(omittedText);
  expect(JSON.stringify(delivered)).not.toContain(privateTitle);
  expect(JSON.stringify(delivered)).not.toContain(privatePrompt);

  const poll = review.getByRole("group", { name: pollPrompt, exact: true });
  const omitted = review.getByRole("group", { name: omittedPrompt, exact: true });
  const rating = review.getByRole("group", { name: ratingPrompt, exact: true });
  const include = { name: "Include question", exact: true };
  const save = review.getByRole("button", { name: "Create Survey draft", exact: true });
  const openPreview = review.getByRole("button", { name: "Preview Survey", exact: true });
  await expect(save).toBeDisabled();
  await expect(openPreview).toBeDisabled();
  for (const question of [poll, omitted, rating]) {
    await expect(question).toHaveAttribute("lang", "fr-FR");
    await expect(question.getByRole("checkbox", include)).not.toBeChecked();
    await expect(question.getByText("9 a.m. on Saturdays", { exact: true })).toBeVisible();
  }
  await expect(rating.getByText("Pas du tout pratique", { exact: true })).toBeVisible();
  await expect(rating.getByText("Très pratique", { exact: true })).toBeVisible();
  await poll.getByRole("checkbox", include).check();
  await rating.getByRole("checkbox", include).check();
  const breakLabel = { name: "Start a new page before this question", exact: true };
  const pageBreak = rating.getByRole("checkbox", breakLabel);
  const picker = review.getByRole("combobox", { name: "Private Survey template", exact: true });
  if (reuseTemplate) {
    await picker.selectOption({ label: privateTitle });
    await expect(poll.getByRole("combobox", { name: "Response", exact: true })).toHaveValue(
      "required",
    );
    await expect(rating.getByRole("combobox", { name: "Response", exact: true })).toHaveValue(
      "optional",
    );
    await expect(review.getByText(privatePrompt, { exact: true })).toHaveCount(0);
  } else {
    await poll.getByRole("combobox", { name: "Response", exact: true }).selectOption("required");
    await rating.getByRole("combobox", { name: "Response", exact: true }).selectOption("optional");
    await expect(poll.getByRole("checkbox", breakLabel)).toHaveCount(0);
    await expect(omitted.getByRole("checkbox", breakLabel)).toHaveCount(0);
    await expect(pageBreak).toBeEnabled();
    await expect(pageBreak).not.toBeChecked();
    await expect(rating.getByText("Page 1", { exact: true })).toBeVisible();
    await pageBreak.press("Space");
    await expect(pageBreak).toBeChecked();
  }
  await expect(poll.getByText("Page 1", { exact: true })).toBeVisible();
  await expect(rating.getByText("Page 2", { exact: true })).toBeVisible();
  await expect(review.getByText("About 1 minute", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  expect(
    (
      await new AxeBuilder({ page })
        .include('section[aria-labelledby="reviewed-survey-heading"]')
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(savings).toEqual([]);

  await openPreview.press("Enter");
  const preview = page.getByRole("region", { name: "Survey preview", exact: true });
  await expect(preview.getByRole("heading", { name: "Survey preview", exact: true })).toBeFocused();
  await expect(preview.getByText(pageCopy.reviewOnly, { exact: true })).toBeVisible();
  await expect(preview.getByRole("heading", { name: "Page 1", exact: true })).toBeVisible();
  await expect(
    preview.getByRole("group", { name: `${pollPrompt} (required)`, exact: true }),
  ).toBeVisible();
  await expect(preview.getByText(pollPrompt, { exact: true })).toHaveAttribute("lang", "fr-FR");
  await expect(preview.getByRole("radio", { name: "Avant 9 h", exact: true })).toBeDisabled();
  await expect(preview.getByText("9 a.m. on Saturdays", { exact: true })).toHaveCount(0);
  await expect(preview.getByText(omittedPrompt, { exact: true })).toHaveCount(0);
  await expect(preview.getByText(ratingPrompt, { exact: true })).toHaveCount(0);
  await preview.getByRole("button", { name: pageCopy.next, exact: true }).click();
  await expect(preview.getByRole("heading", { name: "Page 2", exact: true })).toBeVisible();
  await expect(
    preview.getByRole("group", { name: `${ratingPrompt} (optional)`, exact: true }),
  ).toBeVisible();
  await expect(preview.getByText(pollPrompt, { exact: true })).toHaveCount(0);
  await expect(preview.getByRole("button", { name: pageCopy.submit, exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  await preview
    .getByRole("button", { name: "Back to question review", exact: true })
    .press("Enter");
  await expect(openPreview).toBeFocused();
  if (reuseTemplate) await expect(picker).toHaveValue(templateId);
  else await expect(pageBreak).toBeChecked();
  expect(savings).toEqual([]);
  expect(providerInputs).toHaveLength(providerBefore + 1);

  await save.click();
  const retry = review.getByRole("button", { name: "Retry draft creation", exact: true });
  await expect(retry).toBeEnabled();
  await expect(poll.getByRole("checkbox", include)).toBeDisabled();
  if (reuseTemplate) {
    await expect(picker).toBeDisabled();
    expect((await page.request.delete(`${templatePath}?${scope}`)).status()).toBe(204);
  } else await expect(pageBreak).toBeDisabled();
  await retry.click();
  await expect(page).toHaveURL(/\/surveys\/[0-9a-f-]+$/u);
  expect(savings).toEqual([savings[0], savings[0]]);
  expect(saveStatuses).toEqual([201, 200]);
  expect(JSON.parse(savings[0]!)).toEqual({
    creationRequestId: expect.any(String),
    creationContext: { actorId: expect.any(String), workspaceId: expect.any(String) },
    jobId: generation.requestId,
    proposalRevision: expect.stringMatching(/^[0-9a-f]{64}$/u),
    selection: [
      { index: 0, required: !reuseTemplate },
      { index: 2, required: reuseTemplate },
    ],
    ...(reuseTemplate ? { templateStructure } : { pageBreaks: [1] }),
    reviewed: true,
  });
  expect(providerInputs).toHaveLength(providerBefore + 1);

  const result = await page.request.get(`${api}/v1${new URL(page.url()).pathname}`);
  const { survey } = (await result.json()) as {
    survey: { draft: SurveyDraft; provenance: unknown; status: string };
  };
  expect(result.ok()).toBe(true);
  expect(survey.status).toBe("draft");
  expect(survey.draft.schemaVersion).toBe(3);
  if (survey.draft.schemaVersion !== 3) throw new Error("Expected a paged Survey draft");
  expect(survey.provenance).toMatchObject({ source: "source_brief", language: "fr-FR" });
  expect(survey.draft.items.map(({ question, required }) => [question.prompt, required])).toEqual([
    [pollPrompt, true],
    [ratingPrompt, false],
  ]);
  expect(survey.draft.pages.map(({ questionIds }) => questionIds)).toEqual(
    survey.draft.items.map(({ question }) => [question.id]),
  );
  const updatedRating = "Les horaires actuels vous conviennent-ils ?";
  await page.getByRole("button", { name: "Page 2", exact: true }).click();
  await page
    .getByRole("group", { name: "Rating question", exact: true })
    .getByRole("textbox", { name: "Question", exact: true })
    .fill(updatedRating);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Publish Survey", exact: true }).click();
  const roomCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/v1\/surveys\/.+\/rooms$/u.test(new URL(response.url()).pathname),
  );
  await page.getByRole("button", { name: "Create sharing link", exact: true }).click();
  const { room } = await (await roomCreated).json();
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const participant = await context.newPage();
    await participant.goto(`/join?code=${room.code}`);
    const admission = participant.waitForResponse(
      (response) =>
        response.request().method() === "POST" && response.url().endsWith("/v1/survey-rooms/join"),
    );
    await participant.getByRole("button", { name: "Open survey", exact: true }).click();
    const { attempt } = await (await admission).json();
    expect(attempt.content.schemaVersion).toBe(3);
    expect(JSON.stringify(attempt)).not.toContain("sourceDigest");
    expect(JSON.stringify(attempt)).not.toContain(approvedText);
    expect(JSON.stringify(attempt)).not.toContain("9 a.m. on Saturdays");
    expect(attempt.content).not.toHaveProperty("provenance");
    await expect(participant).toHaveURL(new URL(`/survey/${room.id}`, participant.url()).href, {
      timeout: 30_000,
    });
    await expect(participant.getByRole("heading", { name: "Page 1", exact: true })).toBeFocused();
    await expect(participant.getByText(pollPrompt, { exact: true })).toBeVisible();
    await expect(participant.getByText(updatedRating, { exact: true })).toHaveCount(0);
    const next = participant.getByRole("button", { name: pageCopy.next, exact: true });
    await next.click();
    await expect(participant.getByText(pageCopy.requiredError, { exact: true })).toBeVisible();
    const pollAnswer = participant.getByRole("radio", { name: "Avant 9 h", exact: true });
    await expect(pollAnswer).toBeFocused();
    await pollAnswer.check();
    await next.click();
    await expect(participant.getByRole("heading", { name: "Page 2", exact: true })).toBeFocused();
    await expect(participant.getByText(updatedRating, { exact: true })).toBeVisible();
    await expect(participant.getByText(pollPrompt, { exact: true })).toHaveCount(0);
    await participant.getByRole("button", { name: pageCopy.back, exact: true }).click();
    await expect(pollAnswer).toBeChecked();
    await next.click();
    await participant.getByRole("button", { name: pageCopy.submit, exact: true }).click();
    await expect(participant.getByRole("heading", { name: "Thank you" })).toBeVisible();
  } finally {
    await context.close();
  }
}
