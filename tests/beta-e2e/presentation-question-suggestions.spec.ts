import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { closeSpecialistInspector } from "./option-b-specialist-support";
import {
  selectE01Object,
  openSlideIdeas,
  createE01Deck,
  e01ApiUrl,
  e01Slide,
  enterE01Editor,
  readE01Record,
} from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const enabled = process.env.BETA_E2E_AUTHORING === "true";
const providerPort = Number(process.env.BETA_E2E_AUTHORING_PORT ?? 4202);
const title = "Préparer le lancement";
const points = ["Clarifier le périmètre", "Choisir une équipe", "Fixer une date"];
const discussion = `What should the team consider before “${points[0]}”?`;
const reflection = `How would “${points[2]}” affect the way you plan the launch?`;
const privateMarker = "PRIVATE_DISCUSSION_CONTEXT";
const closedMarker = "CLOSED_DISCUSSION_DETAIL";
const sectionId = "10000000-0000-4000-8000-000000000011";
let provider: Server | undefined;
let invalid = false;
const calls: Array<{ raw: string; input: unknown; maxTokens: number }> = [];
test.skip(!enabled, "Question suggestions require the owned loopback authoring fixture.");
test.use({ actionTimeout: 30_000 });
test.beforeAll(async () => {
  provider = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/chat/completions") {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = JSON.parse(raw) as {
          max_tokens: number;
          messages: Array<{ role: string; content: string }>;
        };
        const input = JSON.parse(body.messages.find((entry) => entry.role === "user")!.content);
        calls.push({ raw, input, maxTokens: body.max_tokens });
        response.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    suggestions: [
                      {
                        kind: "discussion",
                        prompt: discussion,
                        citations: [
                          {
                            locator: "body 1 paragraph 1",
                            excerpt: invalid ? "UNSUPPORTED_EXCERPT" : points[0],
                          },
                        ],
                      },
                      {
                        kind: "reflection",
                        prompt: reflection,
                        citations: [{ locator: "body 1 paragraph 3", excerpt: points[2] }],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        );
      } catch {
        response.writeHead(400).end();
      }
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
  provider = undefined;
});
test.beforeEach(() => {
  invalid = false;
  calls.length = 0;
});

async function fixture(page: Page) {
  const block = e01Slide(title, true);
  block.id = block.id.toUpperCase();
  block.speakerNotes = privateMarker;
  block.citations = [{ locator: "Earlier private import", excerpt: privateMarker }];
  block.sourceDisclosure = {
    sourceName: privateMarker,
    sourceDigest: "a".repeat(64),
    provider: "Earlier private provider",
    model: "earlier-import",
  };
  const scene = block.scene!;
  scene.schemaVersion = 7;
  const heading = scene.nodes[0]!,
    body = scene.nodes[1]!;
  if (heading.type !== "text" || body.type !== "text")
    throw new Error("Expected native source text");
  heading.lang = "fr";
  body.id = "Body:ExactDiscussionSource";
  body.lang = "fr";
  body.text = points.join("\n");
  body.richText = {
    paragraphs: points.map((text) => ({ kind: "bullet" as const, runs: [{ text, bold: true }] })),
  };
  scene.readingOrder[1] = body.id;
  scene.nodes.push({
    id: "closed-detail",
    type: "dialog",
    scope: "local",
    label: "More detail",
    detailTitle: "Private context",
    body: closedMarker,
    frame: { x: 8, y: 80, width: 84, height: 12 },
  });
  scene.readingOrder.push("closed-detail");
  const created = await createE01Deck(page, [block], 16);
  const saved = await page.request.put(`${e01ApiUrl}/v1/presentations/${created.id}/draft`, {
    data: {
      schemaVersion: 2,
      expectedRevision: created.draftRevision,
      mutationId: randomUUID(),
      draft: {
        ...created.draft,
        sections: [{ id: sectionId, title: "Launch decision", blockIds: [block.id] }],
        spatial: {
          schemaVersion: 1,
          frames: [{ blockId: block.id, x: 100, y: 80, width: 1280, height: 720 }],
        },
      },
    },
  });
  expect(saved.status()).toBe(200);
  return readE01Record(page, created.id);
}
async function closeDrawers(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) > 920) return;
  await expect(page.locator('summary[aria-label="More options"]')).toBeVisible();
  for (const name of ["Hide inspector", "Collapse map"]) {
    const button = page.getByRole("button", { name, exact: true });
    if (await button.isVisible()) await button.click();
  }
}
async function openSuggestions(page: Page, resume = false) {
  await closeDrawers(page);
  if (!resume) {
    await openSlideIdeas(page);
  }
  await page
    .getByRole("button", {
      name: resume ? "Resume discussion suggestions" : "Suggest discussion questions",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", { name: "Review discussion suggestions", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}
const confirmation = (page: Page) =>
  page.getByRole("checkbox", {
    name: "I reviewed both complete questions, their settings and exact source excerpts, including unsupported framing or claims.",
    exact: true,
  });
async function review(page: Page) {
  await expect(
    page.getByRole("region", { name: "Review both suggested questions", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await confirmation(page).check();
}
async function status(page: Page, id: string) {
  const response = await page.request.get(
    `${e01ApiUrl}/v1/presentation-question-suggestions/status?presentationId=${id}`,
  );
  expect(response.status()).toBe(200);
  return (await response.json()).status as { used: number; enabled: boolean };
}
async function recovery(page: Page) {
  const values = await page.evaluate(() =>
    Object.entries(sessionStorage)
      .filter(([key]) => key.startsWith("presentation-question-suggestions:"))
      .map(([, value]) => value),
  );
  for (const value of values) {
    for (const text of [title, ...points, discussion, reflection, privateMarker, closedMarker])
      expect(value).not.toContain(text);
  }
  return values;
}

test("canceling a reviewed AI question proposal clears it without changing the deck", async ({
  page,
}) => {
  await signInBeta(page);
  const original = await fixture(page);
  await enterE01Editor(page, original.id, false);
  const dialog = await openSuggestions(page);
  await dialog
    .getByRole("button", { name: "Generate discussion suggestions", exact: true })
    .click();
  await review(page);
  const acknowledgment = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/cancel"),
  );
  await dialog.getByRole("button", { name: "Cancel proposal", exact: true }).click();
  const canceled = await acknowledgment;
  expect(canceled.status()).toBe(200);
  expect((await canceled.json()).job).toMatchObject({
    canceledAt: expect.any(String),
    proposal: null,
  });
  await expect(dialog.getByText("Proposal canceled.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Discussion question", exact: true })).toHaveCount(
    0,
  );
  expect(calls).toHaveLength(1);
  expect((await readE01Record(page, original.id)).draftRevision).toBe(original.draftRevision);
});

test("French discussion generation keeps the source and action reachable at 320×256 @mobile", async ({
  page,
}) => {
  await signInBeta(page);
  const original = await fixture(page);
  const baseline = await status(page, original.id);
  const localeUrl = `${e01ApiUrl}/v1/account/locale`;
  const origin = new URL(page.url()).origin;
  const jobs: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/v1/presentation-question-suggestions/jobs"
    ) {
      jobs.push(request.url());
    }
  });

  try {
    expect((await page.request.put(localeUrl, { data: { locale: "fr-FR" } })).status()).toBe(200);
    await page
      .context()
      .addCookies([{ name: "openround-locale", value: "fr-FR", url: origin, sameSite: "Lax" }]);
    await page.goto(`/presentation/${original.id}`);
    await closeSpecialistInspector(page);
    const map = page.locator('button[aria-controls="presentation-slide-navigator"]');
    if ((await map.getAttribute("aria-expanded")) === "true") await map.click();

    const ideas = page.locator(
      'summary[aria-label="Idées de diapositives et activités du public"]',
    );
    if ((await ideas.locator("xpath=ancestor::details[1]").getAttribute("open")) === null)
      await ideas.click();
    await page
      .getByRole("button", { name: "Suggérer des questions de discussion", exact: true })
      .click();

    const dialog = page.getByRole("dialog", {
      name: "Vérifier les suggestions de discussion",
      exact: true,
    });
    await expect(dialog).toHaveAttribute("lang", "fr-FR");
    const source = dialog.getByRole("region", { name: "Contexte source privé", exact: true });
    const authoredTitle = source.getByText(title, { exact: true });
    const authoredBody = source.getByText(points.join("\n"), { exact: true });
    const generate = dialog.getByRole("button", {
      name: "Générer des suggestions de discussion",
      exact: true,
    });

    await page.setViewportSize({ width: 320, height: 256 });
    await expect(generate).toBeEnabled();
    await authoredTitle.scrollIntoViewIfNeeded({ timeout: 5_000 });
    await expect(authoredTitle).toBeInViewport({ ratio: 0.99 });
    await authoredBody.scrollIntoViewIfNeeded({ timeout: 5_000 });
    await expect(authoredBody).toBeInViewport();
    await generate.click({ trial: true, timeout: 5_000 });
    await expect(generate).toBeInViewport();
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
      true,
    );
    expect(jobs).toEqual([]);
    expect(calls).toEqual([]);
    expect((await status(page, original.id)).used).toBe(baseline.used);
  } finally {
    expect((await page.request.put(localeUrl, { data: { locale: "en-CA" } })).status()).toBe(200);
  }
});

for (const suffix of ["", " @mobile"]) {
  test(`AI discussion suggestions require review, preserve the source and insert one undoable opinion${suffix}`, async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    await signInBeta(page);
    const original = await fixture(page);
    const baseline = await status(page, original.id);
    const published = await page.request.post(
      `${e01ApiUrl}/v1/presentations/${original.id}/publish`,
      { data: { expectedDraftRevision: original.draftRevision } },
    );
    expect(published.status()).toBe(200);
    const originalVersion = (await published.json()).version.id;
    await enterE01Editor(page, original.id, (info.project.use.viewport?.width ?? 1280) <= 700);
    const dialog = await openSuggestions(page);
    const body = dialog.locator("[data-question-suggestions-body]");
    const actions = dialog.locator("[data-question-suggestions-actions]");
    const close = actions.getByRole("button", { name: "Close review", exact: true });
    const generate = actions.getByRole("button", {
      name: "Generate discussion suggestions",
      exact: true,
    });
    const insert = actions.getByRole("button", { name: "Insert reviewed question", exact: true });
    await expect(dialog).toContainText("One generation uses one AI job");
    const context = body.getByRole("region", { name: "Private source context", exact: true });
    await expect(context).toContainText(points[0]!);
    await expect(context.getByText(title, { exact: true })).toHaveAttribute("lang", "fr");
    await expect(dialog).not.toContainText(privateMarker);
    await expect(dialog).not.toContainText(closedMarker);
    expect(calls).toEqual([]);
    await expect(generate).toBeInViewport({ ratio: 0.99 });
    await expect(close).toBeInViewport({ ratio: 0.99 });
    await close.click();
    await expect(dialog).toBeHidden();
    expect((await readE01Record(page, original.id)).draftRevision).toBe(original.draftRevision);
    await openSuggestions(page);
    await generate.click();
    const proposal = body.getByRole("region", {
      name: "Review both suggested questions",
      exact: true,
    });
    await expect(proposal).toBeVisible({ timeout: 60_000 });
    await expect(insert).toBeDisabled();
    expect((await readE01Record(page, original.id)).draft).toEqual(original.draft);
    expect((await status(page, original.id)).used).toBe(baseline.used + 1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.maxTokens).toBe(2048);
    expect(calls[0]!.input).toEqual({
      title,
      sections: points.map((text, index) => ({ locator: `body 1 paragraph ${index + 1}`, text })),
      outputLanguage: "en",
    });
    expect(calls[0]!.raw).not.toMatch(
      /PRIVATE_DISCUSSION_CONTEXT|CLOSED_DISCUSSION_DETAIL|Body:ExactDiscussionSource|sourceDigest|speakerNotes/,
    );
    await expect(proposal.getByRole("radio")).toHaveCount(2);
    for (const [name, prompt, excerpt] of [
      ["Discussion question", discussion, points[0]!],
      ["Reflection question", reflection, points[2]!],
    ] as const) {
      const card = proposal.getByRole("article").filter({
        has: page.getByRole("radio", { name, exact: true }),
      });
      await expect(card.getByText(prompt, { exact: true })).toHaveAttribute("lang", "en");
      const citedText = card.locator("blockquote");
      await expect(citedText).toBeVisible();
      await expect(citedText).toHaveText(excerpt);
      await expect(citedText).toHaveAttribute("lang", "fr");
    }
    await expect(proposal).toContainText("Opinion · 0 points · confidence off · no correct answer");
    const source = body.locator("details[data-question-suggestions-source-disclosure]");
    const provenance = body.locator("details[data-question-suggestions-provenance]");
    await expect(source).toHaveJSProperty("open", false);
    await expect(provenance).toHaveJSProperty("open", false);
    await expect(provenance.locator("time")).toBeHidden();
    await expect(context).toBeHidden();
    expect((await recovery(page)).length).toBeGreaterThan(0);
    await body.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({ path: info.outputPath("discussion-review.png"), fullPage: true });
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(proposal.getByText(discussion, { exact: true })).toBeInViewport();
    await expect(insert).toBeInViewport({ ratio: 0.99 });
    await expect(close).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({ path: info.outputPath("discussion-review-320.png"), fullPage: true });
    await source.locator("summary").click();
    await expect(context).toBeVisible();
    await expect(context.getByText(points[1]!, { exact: false })).toBeVisible();
    await source.locator("summary").click();
    await expect(context).toBeHidden();
    await provenance.locator("summary").click();
    await expect(provenance).toHaveJSProperty("open", true);
    await expect(provenance).toContainText("synthetic-source-fixture");
    await expect(provenance.locator("time")).toBeVisible();
    await provenance.locator("summary").click();
    await expect(provenance).toHaveJSProperty("open", false);
    await proposal.getByRole("radio", { name: "Reflection question", exact: true }).check();
    await expect(insert).toBeDisabled();
    await confirmation(page).check();
    await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(insert).toBeEnabled();
    await expect(insert).toBeInViewport({ ratio: 0.99 });
    await expect(close).toBeInViewport({ ratio: 0.99 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({
      path: info.outputPath("discussion-review-320-confirmed.png"),
      fullPage: true,
    });
    await insert.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Question prompt", exact: true })).toBeFocused();
    await expect
      .poll(async () => (await readE01Record(page, original.id)).draft.blocks.length)
      .toBe(2);
    const inserted = await readE01Record(page, original.id);
    expect(inserted.draft.blocks[0]).toEqual(original.draft.blocks[0]);
    const block = inserted.draft.blocks[1];
    if (block?.kind !== "question") throw new Error("Expected inserted question");
    expect(block.question).toMatchObject({
      type: "open_text",
      prompt: reflection,
      purpose: "opinion",
      confidence: "off",
      basePoints: 0,
      linkedRecheckQuestionId: null,
    });
    expect(block.sourceDisclosure).toMatchObject({
      provider: "beta-fixture",
      model: "synthetic-source-fixture",
    });
    expect(inserted.draft.sections![0]!.blockIds).toEqual([original.draft.blocks[0]!.id, block.id]);
    expect(inserted.draft.spatial!.frames[0]).toEqual(original.draft.spatial!.frames[0]);
    expect(inserted.draft.spatial!.frames).toHaveLength(2);
    await closeDrawers(page);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect
      .poll(async () => (await readE01Record(page, original.id)).draft)
      .toEqual(original.draft);
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect
      .poll(async () => (await readE01Record(page, original.id)).draft)
      .toEqual(inserted.draft);
    await page.reload();
    await closeDrawers(page);
    expect((await readE01Record(page, original.id)).draft).toEqual(inserted.draft);
    expect((await status(page, original.id)).used).toBe(baseline.used + 1);
    const record = await page.request.get(`${e01ApiUrl}/v1/presentations/${original.id}`);
    expect((await record.json()).presentation.currentVersionId).toBe(originalVersion);
    const ready = await readE01Record(page, original.id);
    expect(
      (
        await page.request.post(`${e01ApiUrl}/v1/presentations/${original.id}/publish`, {
          data: { expectedDraftRevision: ready.draftRevision },
        })
      ).status(),
    ).toBe(200);
    const created = await page.request.post(`${e01ApiUrl}/v1/presentation-sessions`, {
      data: { presentationId: original.id, timeMode: "flex" },
    });
    expect(created.status()).toBe(201);
    const { snapshot, controlToken } = await created.json();
    await page.evaluate(
      ({ id, token }) => sessionStorage.setItem(`openround:presentation-host:${id}`, token),
      { id: snapshot.sessionId, token: controlToken },
    );
    const { viewport, isMobile, hasTouch, userAgent, deviceScaleFactor } = info.project.use;
    const guestContext = await browser.newContext({
      baseURL: new URL(page.url()).origin,
      viewport,
      isMobile,
      hasTouch,
      userAgent,
      deviceScaleFactor,
    });
    try {
      const guest = await guestContext.newPage();
      await guest.goto(`/join?code=${snapshot.code}`);
      await guest.getByLabel("Nickname", { exact: true }).fill("Discussion attendee");
      await guest.getByRole("button", { name: "Join presentation", exact: true }).click();
      await page.goto(`/presentation-session/${snapshot.sessionId}/host`);
      await page.getByRole("button", { name: "Start Presentation", exact: true }).click();
      await page.getByRole("button", { name: "Next block", exact: true }).click();
      await expect(guest.getByText(reflection, { exact: true })).toBeVisible();
      expect(await guest.locator("body").innerText()).not.toMatch(
        /PRIVATE_DISCUSSION_CONTEXT|beta-fixture|sourceDigest|body 1 paragraph/,
      );
      await guest
        .getByLabel("Your response", { exact: true })
        .fill("I would clarify responsibilities before setting the date.");
      await guest.getByRole("button", { name: "Submit response", exact: true }).click();
      await expect(
        guest.getByText("Response saved and waiting for facilitator review.", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Reveal and close question", exact: true }).click();
      await page.getByRole("button", { name: "Finish Presentation", exact: true }).click();
      const reported = await page.request.get(
        `${e01ApiUrl}/v1/presentation-sessions/${snapshot.sessionId}/report?includeSessionContext=true&includeQuickChecks=true&includeOpinionResults=true&includeTextResults=true&includeNavigation=true&includeInteractions=true`,
      );
      expect(reported.status()).toBe(200);
      const evidence = (await reported.json()).report.evidence.find(
        (entry: { kind: string; blockId: string }) =>
          entry.kind === "question" && entry.blockId === block.id,
      );
      expect(evidence).toMatchObject({ correct: null, accuracyPercent: null, totalScore: 0 });
    } finally {
      await guestContext.close();
    }
  });

  test(`discussion requests recover lost creation and insertion replies without duplicating questions${suffix}`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    await signInBeta(page);
    const original = await fixture(page);
    const baseline = await status(page, original.id);
    await enterE01Editor(page, original.id, (info.project.use.viewport?.width ?? 1280) <= 700);
    let lostCreate = false;
    const createBodies: string[] = [];
    await page.route("**/v1/presentation-question-suggestions/jobs", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      createBodies.push(route.request().postData()!);
      const result = await route.fetch();
      if (!lostCreate) {
        lostCreate = true;
        await route.abort();
      } else await route.fulfill({ response: result });
    });
    let dialog = await openSuggestions(page);
    await dialog
      .getByRole("button", { name: "Generate discussion suggestions", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Recover saved request", exact: true }),
    ).toBeEnabled();
    await page.reload();
    dialog = await openSuggestions(page, true);
    await dialog.getByRole("button", { name: "Recover saved request", exact: true }).click();
    await expect(
      dialog.getByRole("region", { name: "Review both suggested questions", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await dialog.getByRole("button", { name: "Reload exact source", exact: true }).click();
    await dialog.getByRole("radio", { name: "Discussion question", exact: true }).check();
    await confirmation(page).check();
    expect(calls).toHaveLength(1);
    expect((await status(page, original.id)).used).toBe(baseline.used + 1);
    expect(createBodies).toHaveLength(1);
    const insertBodies: string[] = [];
    let lostInsert = false;
    await page.route(
      `**/v1/presentations/${original.id}/question-suggestions/insert`,
      async (route) => {
        insertBodies.push(route.request().postData()!);
        const result = await route.fetch();
        if (!lostInsert) {
          lostInsert = true;
          await route.abort();
        } else await route.fulfill({ response: result });
      },
    );
    await dialog.getByRole("button", { name: "Insert reviewed question", exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: "Retry exact insertion", exact: true }),
    ).toBeEnabled();
    await expect
      .poll(async () => (await readE01Record(page, original.id)).draft.blocks.length)
      .toBe(2);
    await recovery(page);
    await page.reload();
    dialog = await openSuggestions(page, true);
    await dialog.getByRole("button", { name: "Retry exact insertion", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(insertBodies).toHaveLength(2);
    expect(insertBodies[1]).toBe(insertBodies[0]);
    const final = await readE01Record(page, original.id);
    expect(final.draft.blocks).toHaveLength(2);
    expect(final.draftRevision).toBe(original.draftRevision + 1);
    expect(final.draft.blocks[0]).toEqual(original.draft.blocks[0]);
    expect(calls).toHaveLength(1);
    expect(await recovery(page)).toEqual([]);
  });

  test(`invalid cited output leaves the deck intact and manual authoring available${suffix}`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    invalid = true;
    await signInBeta(page);
    const original = await fixture(page);
    await enterE01Editor(page, original.id, (info.project.use.viewport?.width ?? 1280) <= 700);
    const dialog = await openSuggestions(page);
    await dialog
      .getByRole("button", { name: "Generate discussion suggestions", exact: true })
      .click();
    await expect(dialog).toContainText("The generated questions could not be validated", {
      timeout: 60_000,
    });
    expect(calls).toHaveLength(1);
    expect((await readE01Record(page, original.id)).draft).toEqual(original.draft);
    await dialog.getByRole("button", { name: "Discard proposal", exact: true }).click();
    await expect(dialog).toBeHidden();
    await openSlideIdeas(page);
    await page.getByRole("button", { name: "Question starters", exact: true }).click();
    const local = page.getByRole("dialog", { name: "Review question starters", exact: true });
    await expect(local).toBeVisible();
    await local.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(calls).toHaveLength(1);
    expect((await readE01Record(page, original.id)).draftRevision).toBe(original.draftRevision);
  });

  test(`resuming a proposal saves intervening manual edits and rejects the changed source${suffix}`, async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    await signInBeta(page);
    const original = await fixture(page);
    await enterE01Editor(page, original.id, (info.project.use.viewport?.width ?? 1280) <= 700);
    let dialog = await openSuggestions(page);
    await dialog
      .getByRole("button", { name: "Generate discussion suggestions", exact: true })
      .click();
    await review(page);
    await dialog.getByRole("button", { name: "Close review", exact: true }).last().click();
    await expect(dialog).toBeHidden();
    const saves: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**/v1/presentations/${original.id}/draft`, async (route) => {
      saves.push(route.request().postData()!);
      await gate;
      const result = await route.fetch();
      await route.fulfill({ response: result });
    });
    try {
      await selectE01Object(page, /^1\./);
      await page
        .getByLabel("Native slide title", { exact: true })
        .fill("A manually revised launch plan");
      await closeDrawers(page);
      await page
        .getByRole("button", { name: "Resume discussion suggestions", exact: true })
        .click();
      await expect.poll(() => saves.length).toBe(1);
      await expect(dialog).toBeHidden();
      release();
      dialog = page.getByRole("dialog", { name: "Review discussion suggestions", exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("The source changed. Discard this proposal");
      await expect(
        dialog.getByRole("button", { name: "Insert reviewed question", exact: true }),
      ).toBeDisabled();
      const current = await readE01Record(page, original.id);
      expect(current.draftRevision).toBe(original.draftRevision + 1);
      expect(current.draft.blocks).toHaveLength(1);
      const block = current.draft.blocks[0];
      if (block?.kind !== "content") throw new Error("Expected preserved source");
      expect(block.scene?.nodes[0]).toMatchObject({
        text: "A manually revised launch plan",
        lang: "fr",
      });
      expect(calls).toHaveLength(1);
      await dialog.getByRole("button", { name: "Discard proposal", exact: true }).click();
      await expect(dialog).toBeHidden();
    } finally {
      release();
    }
  });
}
