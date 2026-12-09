import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { QuizDraft, SessionSnapshot } from "@openround/contracts";
import { AuthoringJobSchema, authoringDraftContentHash } from "../../packages/contracts/src/index";
import { currentRoundClientCapabilities } from "../../packages/contracts/src/round-protocol";
import { betaEmail, signInBeta } from "./sign-in";
import { clickHostCommand } from "./host-controls";

const webUrl = `http://127.0.0.1:${Number(process.env.BETA_E2E_WEB_PORT ?? 3200)}`;
const apiUrl = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;

test.afterEach(async ({ page }) => {
  // Redirects can complete while a second mocked account/authoring request is
  // still running. Drain route handlers before fixture teardown disposes responses.
  await page.unrouteAll({ behavior: "wait" });
});

async function signIn(page: Page, email: string) {
  await signInBeta(page, email);
  await expect(page.getByRole("button", { name: "Create", exact: true })).toBeVisible();
}

async function openRoundCreate(page: Page) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const round = page.getByRole("link", { name: /^Round\b/ });
  await expect(round).toBeVisible();
  await expect(round).toHaveAttribute("href", "/create?product=round");
  await round.click();
  await expect(page).toHaveURL(/\/create\?product=round$/);
}

async function joinParticipant(browser: Browser, code: string) {
  const context = await browser.newContext({ baseURL: webUrl, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(`/join?code=${code}`);
  await page.locator('summary[aria-label="Change avatar"]').click();
  await expect(page.getByRole("group", { name: "Choose your avatar" })).toBeVisible();
  // Both participant-choice and explicitly generated-name rooms support a blank-name join.
  await expect(
    page.getByTestId("friendly-alias-notice").or(page.getByRole("textbox", { name: /^Nickname/ })),
  ).toBeVisible();
  const defaultAvatar = page.getByRole("radio", { name: "Comet", exact: true });
  await expect(defaultAvatar).toBeChecked();
  const target = await page.getByTestId("avatar-option-comet").boundingBox();
  expect(target?.width).toBeGreaterThanOrEqual(44);
  expect(target?.height).toBeGreaterThanOrEqual(44);
  await defaultAvatar.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Fox", exact: true })).toBeChecked();
  await page
    .getByTestId("avatar-option-owl")
    .getByText("Owl", { exact: true })
    .click({ timeout: 10_000 });
  await expect(page.getByRole("radio", { name: "Owl", exact: true })).toBeChecked();
  const joinRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/v1/sessions/join",
  );
  await page.getByRole("button", { name: "Join round" }).click();
  expect((await joinRequest).postDataJSON()).toEqual({
    code,
    avatarId: "owl",
    clientCapabilities: currentRoundClientCapabilities(),
  });
  await expect(page).toHaveURL(/\/play\//);
  await expect(page.getByRole("img", { name: "Owl avatar" }).first()).toBeVisible();
  return { context, page };
}

async function submitChoice(page: Page, choice: string) {
  await page.getByRole("button", { name: choice, exact: true }).click();
  await expect(page.getByText("Answer received and saved.")).toHaveCount(0);
  await page.getByRole("button", { name: "Very sure" }).click();
  await page.getByRole("button", { name: "Submit response" }).click();
  await expect(page.getByText("Answer received and saved.")).toBeVisible();
  return Date.now();
}

async function advanceRehearsal(page: Page, from: string, buttonName: string, to: string) {
  const rehearsal = page.getByTestId("rehearsal-step");
  await expect(rehearsal).toHaveAttribute("data-stage", from);
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  await expect(rehearsal).toHaveAttribute("data-stage", to);
}

function waitForCreationEvent(
  page: Page,
  name: "creation_started" | "creation_completed",
  creationPath: "source" | "import",
) {
  return page.waitForResponse((response) => {
    if (
      response.request().method() !== "POST" ||
      new URL(response.url()).pathname !== "/v1/product-events"
    ) {
      return false;
    }
    const body = response.request().postDataJSON() as {
      events?: Array<{ name?: string; dimensions?: { creationPath?: string } }>;
    };
    const event = body.events?.[0];
    return event?.name === name && event.dimensions?.creationPath === creationPath;
  });
}

async function productEventMetricValue(page: Page, name: string) {
  const response = await page.request.get(`${apiUrl}/metrics`);
  expect(response.ok()).toBeTruthy();
  const exposition = await response.text();
  return exposition
    .split("\n")
    .filter(
      (line) =>
        line.startsWith("openround_product_events_total{") && line.includes(`name="${name}"`),
    )
    .reduce((total, line) => total + Number(line.match(/\s([\d.e+-]+)$/)?.[1] ?? 0), 0);
}

test("brand navigation returns a signed-in creator to Home", async ({ page }) => {
  await signIn(page, betaEmail);

  await page.goto("/");
  const publicHeaderBrand = page
    .locator("header")
    .getByRole("link", { name: "Polling Pops", exact: true });
  await expect(publicHeaderBrand).toHaveAttribute("href", "/home");
  await publicHeaderBrand.click();
  await expect(page).toHaveURL(/\/home$/);

  await page.locator("aside").getByRole("link", { name: "Library", exact: true }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  const brand = page.locator("aside").getByRole("link", { name: "Polling Pops", exact: true });
  await expect(brand).toHaveAttribute("href", "/home");
  await brand.click();

  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();

  await page.goto("/lti/link");
  await expect(
    page.getByText("This LTI launch link is missing or has already been completed."),
  ).toBeVisible();
  const ltiHeader = page.locator("header.topbar");
  await expect(ltiHeader.getByRole("link", { name: "Polling Pops" })).toHaveAttribute(
    "href",
    "/home",
  );
  await expect(ltiHeader.getByRole("link", { name: "Home", exact: true })).toHaveAttribute(
    "href",
    "/home",
  );
});

test("creator starts a blank Round with the selected first response type", async ({ page }) => {
  await signIn(page, betaEmail);

  await openRoundCreate(page);
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  await page
    .locator("summary")
    .filter({ hasText: /^More formats$/ })
    .click();
  await page.getByRole("link", { name: /^Custom Round/ }).click();
  await expect(page.getByRole("tab", { name: "Blank", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("heading", { name: "Start a blank Round" })).toBeVisible();
  await page.getByLabel("Round title (optional for now)", { exact: true }).fill("Beta blank Round");
  await page.getByRole("radio", { name: /^Number/ }).check();

  const creation = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === "/v1/quizzes",
  );
  await page.getByRole("button", { name: "Create Round and write question" }).click();
  expect((await creation).status()).toBe(201);
  await expect(page).toHaveURL(/\/quiz\/[0-9a-f-]+$/);
  await expect(page.getByLabel("Title")).toHaveValue("Beta blank Round");
  await expect(page.getByLabel("Question prompt")).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Question 1" }).locator(".status-pill"),
  ).toContainText("Numeric response");
});

test("creator reuses a main question with its linked recheck as independent copies", async ({
  page,
}) => {
  await signIn(page, betaEmail);

  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Question bank source ${suffix}`;
  const targetTitle = `Question bank target ${suffix}`;
  const mainPrompt = `Which release check prevents regressions ${suffix}?`;
  const recheckPrompt = `Apply the release check to a new case ${suffix}.`;
  const sourceMainQuestionId = randomUUID();
  const sourceRecheckQuestionId = randomUUID();
  const sourceMainChoiceIds = [randomUUID(), randomUUID()];
  const sourceRecheckChoiceIds = [randomUUID(), randomUUID()];
  const commonQuestion = {
    type: "single_select" as const,
    purpose: "diagnostic" as const,
    confidence: "required" as const,
    conceptKeys: ["release-safety"],
    timeLimitSeconds: 30,
    explanation: "Use the evidence before choosing the release action.",
    mediaId: null,
    mediaAlt: null,
  };
  const sourceDraft = {
    title: sourceTitle,
    description: "Reusable question pair for browser coverage.",
    category: "business" as const,
    experiencePreset: { id: "focus" as const, version: 1 as const },
    questions: [
      {
        ...commonQuestion,
        id: sourceMainQuestionId,
        prompt: mainPrompt,
        delivery: "main" as const,
        linkedRecheckQuestionId: sourceRecheckQuestionId,
        basePoints: 1_000,
        choices: [
          {
            id: sourceMainChoiceIds[0]!,
            label: "Run the targeted regression suite",
            isCorrect: true,
          },
          {
            id: sourceMainChoiceIds[1]!,
            label: "Skip validation to save time",
            isCorrect: false,
            misconceptionKey: "release-safety.skip-validation",
          },
        ],
      },
      {
        ...commonQuestion,
        id: sourceRecheckQuestionId,
        prompt: recheckPrompt,
        delivery: "recheck" as const,
        linkedRecheckQuestionId: null,
        basePoints: 0,
        choices: [
          {
            id: sourceRecheckChoiceIds[0]!,
            label: "Validate the affected workflow",
            isCorrect: true,
          },
          {
            id: sourceRecheckChoiceIds[1]!,
            label: "Rely on the earlier result",
            isCorrect: false,
          },
        ],
      },
    ],
  };

  const sourceResponse = await page.request.post(`${apiUrl}/v1/quizzes`, {
    data: { title: sourceTitle, description: sourceDraft.description },
  });
  expect(sourceResponse.status()).toBe(201);
  const sourceQuizId = (await sourceResponse.json()).quiz.id as string;
  const sourceUpdate = await page.request.patch(`${apiUrl}/v1/quizzes/${sourceQuizId}`, {
    data: sourceDraft,
  });
  expect(sourceUpdate.ok()).toBeTruthy();

  const targetResponse = await page.request.post(`${apiUrl}/v1/quizzes`, {
    data: { title: targetTitle, description: "Receives independent copies." },
  });
  expect(targetResponse.status()).toBe(201);
  const targetQuizId = (await targetResponse.json()).quiz.id as string;

  await page.goto(`/quiz/${targetQuizId}`);
  const openQuestionBank = page.getByRole("button", { name: "Reuse from your workspace" });
  await expect(openQuestionBank).toBeVisible();
  await openQuestionBank.click();

  const picker = page.getByTestId("question-reuse-picker");
  await expect(picker).toBeVisible();
  await picker.getByLabel("Search workspace questions").fill(sourceTitle);
  await picker.getByRole("checkbox", { name: new RegExp(mainPrompt) }).check();
  await expect(
    picker.getByText(`Includes paired recheck: ${recheckPrompt}`, { exact: false }),
  ).toBeVisible();
  const visiblePickerText = await picker.innerText();
  expect(visiblePickerText).not.toContain(sourceQuizId);
  expect(visiblePickerText).not.toContain(sourceMainQuestionId);
  expect(visiblePickerText).not.toContain(sourceRecheckQuestionId);

  const autosave = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      new URL(response.url()).pathname === `/v1/quizzes/${targetQuizId}/draft`,
  );
  await picker.getByRole("button", { name: "Add 2 questions" }).click();
  expect((await autosave).ok()).toBeTruthy();
  await expect(page.getByLabel("Question prompt")).toHaveValue(mainPrompt);

  const persistedResponse = await page.request.get(`${apiUrl}/v1/quizzes/${targetQuizId}`);
  expect(persistedResponse.ok()).toBeTruthy();
  const persisted = (await persistedResponse.json()) as {
    quiz: {
      draft: {
        questions: Array<{
          id: string;
          prompt: string;
          delivery?: string;
          linkedRecheckQuestionId?: string | null;
          choices?: Array<{ id: string }>;
        }>;
      };
    };
  };
  const copiedMain = persisted.quiz.draft.questions.find(
    (question) => question.prompt === mainPrompt,
  );
  const copiedRecheck = persisted.quiz.draft.questions.find(
    (question) => question.prompt === recheckPrompt,
  );

  expect(copiedMain).toBeDefined();
  expect(copiedRecheck).toBeDefined();
  expect(copiedMain?.id).not.toBe(sourceMainQuestionId);
  expect(copiedRecheck?.id).not.toBe(sourceRecheckQuestionId);
  expect(copiedMain?.linkedRecheckQuestionId).toBe(copiedRecheck?.id);
  expect(copiedRecheck).toMatchObject({ delivery: "recheck", linkedRecheckQuestionId: null });
  expect(copiedMain?.choices?.map((choice) => choice.id)).toHaveLength(2);
  expect(copiedRecheck?.choices?.map((choice) => choice.id)).toHaveLength(2);
  for (const copiedChoice of [...(copiedMain?.choices ?? []), ...(copiedRecheck?.choices ?? [])]) {
    expect([...sourceMainChoiceIds, ...sourceRecheckChoiceIds]).not.toContain(copiedChoice.id);
  }
});

test("direct beta pages fail closed and retry when the account lookup is unavailable", async ({
  page,
}) => {
  await signIn(page, betaEmail);

  const protectedReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (["/v1/sessions", "/v1/sessions/counts", "/v1/quizzes"].includes(path)) {
      protectedReads.push(path);
    }
  });
  let unavailable = true;
  await page.route("**/v1/auth/me", async (route) => {
    if (!unavailable) return route.continue();
    await route.fulfill({
      body: JSON.stringify({ error: { message: "Account lookup unavailable." } }),
      contentType: "application/json",
      status: 503,
    });
  });
  await page.goto("/sessions");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Account lookup unavailable.");
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sessions", level: 1 })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(protectedReads).toEqual([]);
  await expect(page).toHaveURL(/\/sessions$/);
  await expect(page).not.toHaveURL(/\/signin/);
  expect(
    (await page.context().cookies()).some((cookie) => cookie.name === "openround_creator"),
  ).toBe(true);

  unavailable = false;
  const refreshedAccount = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/v1/auth/me",
  );
  const sessions = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/v1/sessions",
  );
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  expect((await refreshedAccount).status()).toBe(200);
  expect((await sessions).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Sessions", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(page).toHaveURL(/\/sessions$/);
});

for (const invalidFeatures of [
  { label: "null", value: null },
  { label: "missing", value: undefined },
  { label: "incomplete", value: { workspaceShell: true } },
]) {
  test(`direct beta pages fail closed and retry when product features are ${invalidFeatures.label}`, async ({
    page,
  }) => {
    await signIn(page, betaEmail);

    const protectedReads: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (["/v1/reports", "/v1/followups", "/v1/quizzes"].includes(path)) {
        protectedReads.push(path);
      }
    });
    let missingFeatures = true;
    await page.route("**/v1/auth/me", async (route) => {
      if (!missingFeatures) return route.continue();
      const response = await route.fetch();
      const account = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: { ...account, productFeatures: invalidFeatures.value },
      });
    });
    await page.goto("/results");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "Workspace access could not be loaded. Try again.",
    );
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Results", level: 1 })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(protectedReads).toEqual([]);
    await expect(page).toHaveURL(/\/results$/);
    await expect(page).not.toHaveURL(/\/signin/);
    expect(
      (await page.context().cookies()).some((cookie) => cookie.name === "openround_creator"),
    ).toBe(true);

    missingFeatures = false;
    const refreshedAccount = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/v1/auth/me",
    );
    const reports = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/v1/reports",
    );
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    expect((await refreshedAccount).status()).toBe(200);
    expect((await reports).status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Results", level: 1 })).toBeVisible();
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await expect(page).toHaveURL(/\/results$/);
  });
}

test("viewer template access remains read-only", async ({ page }) => {
  await signIn(page, betaEmail);
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const account = (await response.json()) as {
      creator: Record<string, unknown>;
      [key: string]: unknown;
    };
    await route.fulfill({
      response,
      json: { ...account, creator: { ...account.creator, role: "viewer" } },
    });
  });

  await page.goto("/templates");
  await expect(page.getByRole("heading", { name: "Templates" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start blank" })).toHaveCount(0);
  await expect(page.getByText("Viewers can browse starters.").first()).toBeVisible();
});

for (const mobile of [false, true]) {
  test(`Home to Exit ticket Recovery rehearsal${mobile ? " @mobile" : ""}`, async ({ page }) => {
    await signInBeta(page, betaEmail, { returnTo: "/home" });
    await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();

    const workspaceWrites: string[] = [];
    page.on("request", (request) => {
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) return;
      const path = new URL(request.url()).pathname;
      if (/^\/v1\/(?:starters|sessions|reports)(?:\/|$)/.test(path)) workspaceWrites.push(path);
    });
    async function readJson<T>(path: string): Promise<T> {
      const response = await page.request.get(`${apiUrl}${path}`);
      expect(response.ok(), path).toBe(true);
      return response.json();
    }
    type StarterPreview = { draft: QuizDraft; guide: unknown; contentVersion: string };
    type EvidenceList = { items: unknown[] };
    function starterContent({ draft, guide, contentVersion }: StarterPreview) {
      return {
        guide,
        contentVersion,
        draft: {
          ...draft,
          questions: draft.questions.map((question) => ({
            ...question,
            id: undefined,
            linkedRecheckQuestionId: draft.questions.findIndex(
              (candidate) => candidate.id === question.linkedRecheckQuestionId,
            ),
            ...("choices" in question && {
              choices: question.choices.map((choice) => ({ ...choice, id: undefined })),
            }),
          })),
        },
      };
    }

    const sourcePath = "/v1/starters/exit-ticket?locale=en-CA";
    const [source, sessions, reports] = await Promise.all([
      readJson<StarterPreview>(sourcePath),
      readJson<EvidenceList>("/v1/sessions"),
      readJson<EvidenceList>("/v1/reports"),
    ]);
    const sourceDraft = source.draft;
    const navigation = page.getByRole("navigation", {
      name: mobile ? "Workspace sections" : "Workspace",
      exact: true,
    });
    if (mobile)
      await navigation
        .locator("summary")
        .filter({ hasText: /^More$/ })
        .click();
    await navigation.getByRole("link", { name: "Templates", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
    await page.getByLabel("Search templates").fill("Exit ticket");
    if (mobile) {
      await expect(
        page.getByRole("combobox", { name: "Choose a template", exact: true }),
      ).toHaveValue("exit-ticket");
    } else {
      await page
        .getByRole("article")
        .filter({ has: page.getByRole("heading", { name: "Exit ticket", exact: true }) })
        .getByRole("button", { name: "Preview questions", exact: true })
        .click();
    }

    const preview = page.locator("#starter-preview-exit-ticket");
    await expect(preview).toContainText(sourceDraft.questions[0]!.prompt);
    await expect(preview).toContainText(sourceDraft.questions[1]!.prompt);
    expect(workspaceWrites).toEqual([]);
    const copy = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/starters/exit-ticket/use",
    );
    await preview.getByRole("button", { name: "Use this starter", exact: true }).click();
    const copyResponse = await copy;
    expect(copyResponse.status()).toBe(201);
    const { quiz } = (await copyResponse.json()) as { quiz: { id: string; draft: QuizDraft } };
    const quizPath = `/quiz/${quiz.id}`;
    await expect(page).toHaveURL(`${webUrl}${quizPath}`);
    const [diagnostic, recheck] = quiz.draft.questions;
    expect(diagnostic?.id).not.toBe(sourceDraft.questions[0]?.id);
    expect(recheck?.id).not.toBe(sourceDraft.questions[1]?.id);
    expect(diagnostic?.linkedRecheckQuestionId).toBe(recheck?.id);

    const openRehearsal = page.getByRole("button", { name: /^Recovery rehearsal$/i });
    await expect(openRehearsal).toBeEnabled();
    if (mobile) {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await openRehearsal.tap();
    } else {
      await openRehearsal.focus();
      await expect(openRehearsal).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(page).toHaveURL(`${webUrl}${quizPath}/rehearse`);
    await expect(
      page.getByText(
        "Read-only Round content. In-memory engine. No session, participant, or answer records.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    const scenario = page.getByTestId("rehearsal-scenario-confident_misconception");
    await expect(scenario).toHaveAttribute("data-eligible", "true");
    await scenario.click();
    await page.getByTestId("rehearsal-start").click();
    await advanceRehearsal(page, "briefing", "Start round", "question_open");
    await advanceRehearsal(page, "question_open", "Collect synthetic responses", "responses");
    await advanceRehearsal(page, "responses", "Lock answers", "diagnosis");
    await advanceRehearsal(page, "diagnosis", "Reveal answer", "revealed");
    await advanceRehearsal(page, "revealed", "Explain or reinforce", "intervention");
    await advanceRehearsal(page, "intervention", "Finish intervention", "verify");
    await advanceRehearsal(page, "verify", "Open linked recheck", "recheck");
    await advanceRehearsal(page, "recheck", "Lock answers", "debrief");

    const debrief = page.getByTestId("rehearsal-debrief");
    await expect(debrief.getByText("3/4", { exact: true })).toBeVisible();
    await expect(
      debrief.getByText(/initially incorrect participants with both responses/),
    ).toBeVisible();
    await expect(debrief.getByText("Target practice", { exact: true })).toBeVisible();
    await expect(debrief.getByText(/Synthetic rehearsal data is never saved/)).toBeVisible();
    if (mobile) {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
    }

    const [sourceAfter, copyAfter, sessionsAfter, reportsAfter] = await Promise.all([
      readJson<StarterPreview>(sourcePath),
      readJson<{ quiz: unknown; currentVersion: unknown }>(`/v1/quizzes/${quiz.id}`),
      readJson<EvidenceList>("/v1/sessions"),
      readJson<EvidenceList>("/v1/reports"),
    ]);
    expect(starterContent(sourceAfter)).toEqual(starterContent(source));
    expect(copyAfter.quiz).toMatchObject({ status: "draft", draft: quiz.draft });
    expect(copyAfter.currentVersion).toBeNull();
    expect(sessionsAfter.items).toEqual(sessions.items);
    expect(reportsAfter.items).toEqual(reports.items);
    expect(workspaceWrites).toEqual(["/v1/starters/exit-ticket/use"]);
  });
}

async function copyExitTicketDraft(page: Page) {
  const copy = await page.request.post(`${apiUrl}/v1/starters/exit-ticket/use`, { data: {} });
  expect(copy.status()).toBe(201);
  const { quiz } = (await copy.json()) as {
    quiz: { id: string; draft: QuizDraft; draftRevision: number };
  };
  return quiz;
}

test("classic editor retains Preview when Recovery rehearsal is unavailable", async ({ page }) => {
  await signIn(page, betaEmail);
  const quiz = await copyExitTicketDraft(page);
  const quizPath = `/quiz/${quiz.id}`;

  let rehearsalEnabled = true;
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const account = await response.json();
    await route.fulfill({
      response,
      json: {
        ...account,
        productFeatures: {
          ...account.productFeatures,
          builderV2: false,
          recoveryRehearsal: rehearsalEnabled,
        },
      },
    });
  });
  await page.goto(quizPath);
  const openRehearsal = page.getByRole("button", { name: /^Recovery rehearsal$/i });
  await expect(page.getByText("Checkpoint set editor", { exact: true })).toBeVisible();
  await openRehearsal.click();
  await expect(page.getByTestId("rehearsal-setup")).toBeVisible();

  rehearsalEnabled = false;
  await page.goto(`${quizPath}/rehearse`);
  const unavailable = page.getByTestId("rehearsal-unavailable");
  await expect(unavailable.getByText("No session or learner record was created.")).toBeVisible();
  await unavailable.getByRole("link", { name: "Back to editor", exact: true }).click();
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  await expect(preview).toBeEnabled();
  await expect(openRehearsal).toHaveCount(0);
  await preview.click();
  await expect(page).toHaveURL(`${webUrl}${quizPath}/preview`);
});

test("Recovery rehearsal becomes available after reverting Round edits", async ({ page }) => {
  await signIn(page, betaEmail);
  const quiz = await copyExitTicketDraft(page);
  const quizApi = `${apiUrl}/v1/quizzes/${quiz.id}`;
  const originalTitle = quiz.draft.title;
  const inFlightTitle = "Round title submitted to autosave";
  const submittedTitles: string[] = [];
  const firstSave = Promise.withResolvers<void>();

  await page.route(`${apiUrl}/v1/auth/me`, async (route) => {
    const response = await route.fetch();
    const account = await response.json();
    await route.fulfill({
      response,
      json: { ...account, productFeatures: { ...account.productFeatures, builderV2: false } },
    });
  });
  await page.route(quizApi, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const { draft } = route.request().postDataJSON() as { draft: QuizDraft };
    submittedTitles.push(draft.title);
    if (submittedTitles.length === 1) await firstSave.promise;
    await route.fulfill({ response: await route.fetch() });
  });

  try {
    await page.goto(`/quiz/${quiz.id}`);
    const rehearsal = page.getByRole("button", { name: "Recovery rehearsal", exact: true });
    const saveStatus = page.locator("header").getByRole("status");
    const title = page.getByLabel("Round title (optional for now)", { exact: true });
    await expect(rehearsal).toBeEnabled();
    await expect(saveStatus).toHaveText("Saved");

    const pauseTime = new Date();
    await page.clock.setFixedTime(pauseTime);
    await page.clock.pauseAt(pauseTime);
    await title.fill("Round title reverted before autosave");
    await expect(saveStatus).toHaveText("Saving…");
    await expect(rehearsal).toBeDisabled();
    await title.fill(originalTitle);
    await expect(saveStatus).toHaveText("Saved");
    await expect(rehearsal).toBeEnabled();
    await page.clock.runFor(1_000);
    expect(submittedTitles).toEqual([]);

    // A reverted title still needs to be saved when the first write is already in flight.
    await title.fill(inFlightTitle);
    await expect(saveStatus).toHaveText("Saving…");
    await page.clock.runFor(1_000);
    await expect.poll(() => submittedTitles).toEqual([inFlightTitle]);
    await title.fill(originalTitle);
    await expect(rehearsal).toBeDisabled();
    firstSave.resolve();
    await page.clock.resume();
    await expect(saveStatus).toHaveText("Saved");
    await expect(rehearsal).toBeEnabled();
    expect(submittedTitles).toEqual([inFlightTitle, originalTitle]);

    const stored = await page.request.get(quizApi);
    expect(stored.ok()).toBeTruthy();
    expect((await stored.json()).quiz).toMatchObject({
      draft: quiz.draft,
      draftRevision: quiz.draftRevision + 2,
    });
  } finally {
    firstSave.resolve();
  }
});

test("Recovery rehearsal waits for a question image and its draft save", async ({ page }) => {
  await signIn(page, betaEmail);
  const quiz = await copyExitTicketDraft(page);
  const quizApi = `${apiUrl}/v1/quizzes/${quiz.id}`;
  const questionId = quiz.draft.questions[0]!.id;
  const altText = "A reference image for the exit ticket";
  const seeded = await page.request.patch(quizApi, {
    data: {
      expectedDraftRevision: quiz.draftRevision,
      draft: {
        ...quiz.draft,
        questions: quiz.draft.questions.map((question) =>
          question.id === questionId ? { ...question, mediaAlt: altText } : question,
        ),
      },
    },
  });
  expect(seeded.ok()).toBeTruthy();
  let { quiz: persistedQuiz } = (await seeded.json()) as { quiz: typeof quiz };

  const mediaId = randomUUID();
  const uploadUrl = `${webUrl}/question-image-upload`;
  const imageUrl = `${webUrl}/question-image.png`;
  const imageBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  const upload = Promise.withResolvers<void>();
  const scan = Promise.withResolvers<void>();
  const save = Promise.withResolvers<void>();
  let submittedDraft: QuizDraft | undefined;
  await page.route(`${apiUrl}/v1/features`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), mediaUploads: true } });
  });
  await page.route(`${apiUrl}/v1/media`, (route) =>
    route.fulfill({ json: { mediaId, uploadUrl, scanStatus: "pending" } }),
  );
  await page.route(uploadUrl, async (route) => {
    await upload.promise;
    await route.fulfill({ status: 204 });
  });
  await page.route(`${apiUrl}/v1/media/${mediaId}/complete`, async (route) => {
    await scan.promise;
    await route.fulfill({
      json: { media: { id: mediaId, scanStatus: "clean", altText }, downloadUrl: imageUrl },
    });
  });
  await page.route(`${apiUrl}/v1/media/${mediaId}`, (route) =>
    route.fulfill({ json: { downloadUrl: imageUrl } }),
  );
  await page.route(imageUrl, (route) =>
    route.fulfill({ contentType: "image/png", body: imageBytes }),
  );
  // Persist the attachment in the fixture so the editor can reload the draft with the mocked media.
  await page.route(quizApi, (route) =>
    route.fulfill({ json: { quiz: persistedQuiz, currentVersion: null } }),
  );
  await page.route(`${quizApi}/draft`, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const { draft } = route.request().postDataJSON() as { draft: QuizDraft };
    submittedDraft = draft;
    await save.promise;
    persistedQuiz = { ...persistedQuiz, draft, draftRevision: persistedQuiz.draftRevision + 1 };
    await route.fulfill({ json: { quiz: persistedQuiz } });
  });

  try {
    await page.goto(`/quiz/${quiz.id}`);
    const rehearsal = page.getByRole("button", { name: "Recovery rehearsal", exact: true });
    await expect(rehearsal).toBeEnabled();
    await page.getByText("Add image", { exact: true }).click();
    const file = page.getByLabel("Choose instructional image", { exact: true });
    await expect(file).toBeEnabled();
    await file.setInputFiles({ name: "reference.png", mimeType: "image/png", buffer: imageBytes });
    await expect(page.getByText("Uploading to quarantine…", { exact: true })).toBeVisible();
    await expect(rehearsal).toBeDisabled();

    upload.resolve();
    await expect(page.getByText("Checking image safety…", { exact: true })).toBeVisible();
    await expect(rehearsal).toBeDisabled();
    expect(submittedDraft).toBeUndefined();

    scan.resolve();
    await expect
      .poll(() => submittedDraft?.questions.find((question) => question.id === questionId))
      .toMatchObject({ mediaId, mediaAlt: altText });
    await expect(rehearsal).toBeDisabled();
    save.resolve();
    await expect(rehearsal).toBeEnabled();

    await page.reload();
    await expect(page.getByRole("img", { name: altText, exact: true })).toHaveAttribute(
      "src",
      imageUrl,
    );
    await expect(rehearsal).toBeEnabled();
  } finally {
    upload.resolve();
    scan.resolve();
    save.resolve();
  }
});

test("starter rehearsal completes privately with bounded telemetry", async ({ page }) => {
  await signIn(page, betaEmail);

  const beforeSessions = await page.request.get(`${apiUrl}/v1/sessions`);
  const beforeReports = await page.request.get(`${apiUrl}/v1/reports`);
  expect(beforeSessions.ok()).toBeTruthy();
  expect(beforeReports.ok()).toBeTruthy();
  const sessionsBeforeRehearsal = (await beforeSessions.json()).items;
  const reportsBeforeRehearsal = (await beforeReports.json()).items;

  await page.goto("/create");
  await page.getByRole("link", { name: /^Check understanding/ }).click();
  await page.getByRole("tab", { name: "Templates", exact: true }).click();
  const starterCard = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Misconception check", exact: true }),
  });
  await expect(starterCard).toBeVisible();
  const starterCreation = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/starters/misconception-check/use",
  );
  await starterCard.getByRole("button", { name: "Use this starter" }).click();
  expect((await starterCreation).status()).toBe(201);
  await expect(page).toHaveURL(/\/quiz\/[0-9a-f-]+$/);
  const quizId = new URL(page.url()).pathname.split("/").at(-1);
  expect(quizId).toBeTruthy();

  await page.goto(`/quiz/${quizId}/rehearse`);
  await expect(page.getByTestId("rehearsal-setup")).toBeVisible();
  const confidentMisconception = page.getByTestId("rehearsal-scenario-confident_misconception");
  await expect(confidentMisconception).toHaveAttribute("data-eligible", "true");
  await confidentMisconception.click();
  await expect(confidentMisconception.getByRole("radio")).toBeChecked();
  await page.getByTestId("rehearsal-start").click();
  await expect(page.getByTestId("rehearsal-step")).toHaveAttribute("data-stage", "briefing");
  await expect(page.getByText(/synthetic learners/i).first()).toBeVisible();

  await advanceRehearsal(page, "briefing", "Start round", "question_open");
  await advanceRehearsal(page, "question_open", "Collect synthetic responses", "responses");
  await advanceRehearsal(page, "responses", "Lock answers", "diagnosis");
  await advanceRehearsal(page, "diagnosis", "Reveal answer", "revealed");
  await advanceRehearsal(page, "revealed", "Explain or reinforce", "intervention");
  await advanceRehearsal(page, "intervention", "Finish intervention", "verify");
  await advanceRehearsal(page, "verify", "Open linked recheck", "recheck");

  const completion = page.waitForResponse((response) => {
    if (
      response.request().method() !== "POST" ||
      new URL(response.url()).pathname !== "/v1/product-events"
    ) {
      return false;
    }
    const body = response.request().postDataJSON() as {
      events?: Array<{ name?: string }>;
    };
    return body.events?.[0]?.name === "rehearsal_completed";
  });
  await advanceRehearsal(page, "recheck", "Lock answers", "debrief");
  const completionResponse = await completion;
  expect(completionResponse.status()).toBe(202);
  expect(completionResponse.request().postDataJSON()).toEqual({
    events: [
      {
        name: "rehearsal_completed",
        occurredAt: expect.any(String),
        dimensions: {
          scenario: "confident_misconception",
          durationBucket: "under_1m",
        },
      },
    ],
  });
  await expect(page.getByTestId("rehearsal-debrief")).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: /3 of 4 initially wrong synthetic learners recovered/i,
    }),
  ).toBeVisible();

  const afterSessions = await page.request.get(`${apiUrl}/v1/sessions`);
  const afterReports = await page.request.get(`${apiUrl}/v1/reports`);
  expect(afterSessions.ok()).toBeTruthy();
  expect(afterReports.ok()).toBeTruthy();
  expect((await afterSessions.json()).items).toEqual(sessionsBeforeRehearsal);
  expect((await afterReports.json()).items).toEqual(reportsBeforeRehearsal);

  const metrics = await page.request.get(`${apiUrl}/metrics`);
  expect(metrics.ok()).toBeTruthy();
  expect(await metrics.text()).toContain(
    'name="rehearsal_completed",creation_path="none",recipe="none",scenario="confident_misconception",segment="education",beta_version="p0-2026",duration_bucket="under_1m",artifact_type="none"',
  );
});

test("creator assigns immutable practice and manages accountless progress", async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page, betaEmail);

  const suffix = randomUUID().slice(0, 8);
  const publishedTitle = `Published assignment source ${suffix}`;
  const draftTitle = `Draft changes after publish ${suffix}`;
  const mainPrompt = "Which action belongs in the published practice?";
  const draftOnlyPrompt = "This draft-only prompt must not enter practice.";
  const recheckPrompt = "This linked recheck must stay conditional.";
  const mainQuestionId = randomUUID();
  const recheckQuestionId = randomUUID();
  const correctChoiceId = randomUUID();
  const baseQuestion = {
    type: "single_select" as const,
    purpose: "diagnostic" as const,
    confidence: "required" as const,
    conceptKeys: ["practice-e2e"],
    timeLimitSeconds: 30,
    explanation: "Use the published source evidence.",
    mediaId: null,
    mediaAlt: null,
  };
  const publishedDraft = {
    title: publishedTitle,
    description: "Browser coverage for standalone practice.",
    category: "education" as const,
    experiencePreset: { id: "focus" as const, version: 1 as const },
    questions: [
      {
        ...baseQuestion,
        id: mainQuestionId,
        prompt: mainPrompt,
        delivery: "main" as const,
        linkedRecheckQuestionId: recheckQuestionId,
        basePoints: 1_000,
        choices: [
          { id: correctChoiceId, label: "Use the published answer", isCorrect: true },
          { id: randomUUID(), label: "Use the draft-only answer", isCorrect: false },
        ],
      },
      {
        ...baseQuestion,
        id: recheckQuestionId,
        prompt: recheckPrompt,
        delivery: "recheck" as const,
        linkedRecheckQuestionId: null,
        basePoints: 0,
        choices: [
          { id: randomUUID(), label: "Recheck correct", isCorrect: true },
          { id: randomUUID(), label: "Recheck incorrect", isCorrect: false },
        ],
      },
    ],
  };

  const quizResponse = await page.request.post(`${apiUrl}/v1/quizzes`, {
    data: { title: publishedTitle, description: publishedDraft.description },
  });
  expect(quizResponse.status()).toBe(201);
  const quizId = (await quizResponse.json()).quiz.id as string;
  const updateResponse = await page.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: publishedDraft,
  });
  expect(updateResponse.ok()).toBeTruthy();
  const publishResponse = await page.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, {
    data: {},
  });
  expect(publishResponse.ok()).toBeTruthy();

  const draftUpdateResponse = await page.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: {
      ...publishedDraft,
      title: draftTitle,
      questions: [
        { ...publishedDraft.questions[0], prompt: draftOnlyPrompt },
        publishedDraft.questions[1],
      ],
    },
  });
  expect(draftUpdateResponse.ok()).toBeTruthy();

  await page.goto("/dashboard");
  const roundCard = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: draftTitle, exact: true }),
  });
  await expect(roundCard).toBeVisible();
  await roundCard.getByRole("link", { name: "Assign practice" }).click();
  await expect(page).toHaveURL(new RegExp(`/quiz/${quizId}/assign$`));
  await expect(page).toHaveTitle("Assign practice · Polling Pops");
  await expect(page.getByRole("heading", { name: publishedTitle, level: 2 })).toBeVisible();
  await expect(page.getByText("Published v1", { exact: true })).toBeVisible();
  await expect(page.getByText("1 main question(s)", { exact: true })).toBeVisible();
  await expect(page.getByText(/newer draft edits/i)).toBeVisible();
  await expect(page.getByText(/Conditional live rechecks are not repeated/i)).toBeVisible();

  await page.locator("summary").filter({ hasText: "Create personal one-attempt links" }).click();
  await page.getByLabel("One label per line").fill("Learner Alpha");
  const createdMetricBefore = await productEventMetricValue(page, "practice_assignment_created");
  const creationResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/v1/quizzes/${quizId}/practice-assignments`,
  );
  await page.getByRole("button", { name: "Create assignment" }).click();
  const creationResponse = await creationResponsePromise;
  expect(creationResponse.status()).toBe(201);
  const creation = (await creationResponse.json()) as {
    followup: { id: string; purpose: string; checkpointCount: number };
    genericUrl: string;
    personalAccess: Array<{ label: string; url: string }>;
  };
  expect(creation.followup).toMatchObject({ purpose: "assignment", checkpointCount: 1 });
  expect(creation.personalAccess).toEqual([
    expect.objectContaining({ label: "Learner Alpha", url: expect.stringContaining("#token=") }),
  ]);
  await expect(
    page.getByRole("heading", { name: "Save your private links", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("textbox", { name: "Generic anonymous practice link", exact: true }),
  ).toHaveValue(creation.genericUrl);
  await expect(page.getByRole("textbox", { name: "Learner Alpha", exact: true })).toHaveValue(
    creation.personalAccess[0]!.url,
  );

  const sharedMetricBefore = await productEventMetricValue(page, "practice_assignment_shared");
  const shareTelemetryPromise = page.waitForResponse((response) => {
    if (
      response.request().method() !== "POST" ||
      new URL(response.url()).pathname !== "/v1/product-events"
    ) {
      return false;
    }
    const body = response.request().postDataJSON() as {
      events?: Array<{ name?: string }>;
    };
    return body.events?.[0]?.name === "practice_assignment_shared";
  });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download links CSV", exact: true }).click();
  const [shareTelemetry, download] = await Promise.all([shareTelemetryPromise, downloadPromise]);
  expect(shareTelemetry.status()).toBe(202);
  expect(shareTelemetry.request().postDataJSON()).toEqual({
    events: [
      {
        name: "practice_assignment_shared",
        occurredAt: expect.any(String),
        dimensions: {},
      },
    ],
  });
  expect(download.suggestedFilename()).toBe(
    `polling-pops-practice-${creation.followup.id}-links.csv`,
  );
  await download.delete();

  const participantContext = await browser.newContext({
    baseURL: webUrl,
    reducedMotion: "reduce",
  });
  try {
    const participant = await participantContext.newPage();
    await participant.goto(creation.genericUrl);
    await expect(participant.getByText("Question 1 of 1", { exact: true })).toBeVisible();
    await expect(participant.getByRole("heading", { name: mainPrompt, level: 1 })).toBeVisible();
    await expect(participant.getByText(recheckPrompt, { exact: true })).toHaveCount(0);
    await participant
      .getByRole("button", { name: "Use the published answer", exact: true })
      .click();
    await participant.getByRole("button", { name: "Very sure", exact: true }).click();
    await participant.getByRole("button", { name: "Submit response" }).click();
    await expect(participant.getByText("Correct", { exact: true })).toBeVisible();
    await participant.getByRole("button", { name: "Finish practice" }).click();
    await expect(participant.getByText("Practice complete", { exact: true })).toBeVisible();
    await expect(participant.getByText(recheckPrompt, { exact: true })).toHaveCount(0);
  } finally {
    await participantContext.close();
  }

  await page.getByRole("link", { name: "Manage practice" }).click();
  await expect(page).toHaveURL(new RegExp(`/practice/${creation.followup.id}$`));
  await expect(page).toHaveTitle("Manage practice · Polling Pops");
  await expect(page.getByRole("heading", { name: publishedTitle, level: 2 })).toBeVisible();
  await expect(page.getByText("Published v1", { exact: true })).toBeVisible();
  const summary = page.getByRole("region", { name: "Open", exact: true });
  await expect(
    summary.getByText("Attempts", { exact: true }).locator("..").getByRole("definition"),
  ).toHaveText("1");
  await expect(
    summary.getByText("Completed", { exact: true }).locator("..").getByRole("definition"),
  ).toHaveText("1");

  const accessTab = page.getByRole("tab", { name: /^Private access\b/ });
  await accessTab.click();
  await page.getByText("Timing accommodation", { exact: true }).click();
  await expect(page.getByText(/already has unlimited response time/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Create accommodation pass" })).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Generic anonymous practice link", exact: true }),
  ).toHaveCount(0);
  const managementInputValues = await page
    .locator("input")
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  expect(managementInputValues).not.toContain(creation.genericUrl);
  expect(managementInputValues).not.toContain(creation.personalAccess[0]!.url);

  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const account = (await response.json()) as {
      entitlements: Record<string, unknown>;
      [key: string]: unknown;
    };
    await route.fulfill({
      response,
      json: {
        ...account,
        entitlements: { ...account.entitlements, followups: false },
      },
    });
  });
  await page.reload();
  await accessTab.click();
  await expect(page.getByRole("heading", { name: "Private access", level: 2 })).toBeVisible();
  await expect(page.getByText(/New personal links require Pro/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Compare plans" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create personal link" })).toHaveCount(0);
  await expect(
    page.getByRole("row").filter({ hasText: "Learner Alpha" }).getByRole("button", {
      name: "Revoke private link: Learner Alpha",
    }),
  ).toBeVisible();
  await page.unroute("**/v1/auth/me");
  await page.reload();
  await accessTab.click();
  await expect(page.getByRole("heading", { name: "Private access", level: 2 })).toBeVisible();

  const personalRow = page.getByRole("row").filter({ hasText: "Learner Alpha" });
  await expect(personalRow).toContainText("Active");
  page.once("dialog", (dialog) => void dialog.accept());
  await personalRow.getByRole("button", { name: "Revoke private link: Learner Alpha" }).click();
  await expect(personalRow).toContainText("Revoked");
  await expect(
    page.getByRole("status").filter({ hasText: "Private link revoked. Learner Alpha" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Private access", level: 2 })).toBeFocused();

  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await page.getByText("Close practice", { exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Close practice for everyone" }).click();
  const closed = page.getByRole("heading", { name: "Closed", exact: true });
  await expect(closed).toBeVisible();
  await expect(
    page.getByText("Practice closed for every participant.", { exact: true }),
  ).toBeVisible();
  await expect(closed).toBeFocused();
  await expect(page.getByRole("button", { name: "Close practice for everyone" })).toHaveCount(0);

  await expect
    .poll(() => productEventMetricValue(page, "practice_assignment_created"))
    .toBeGreaterThan(createdMetricBefore);
  await expect
    .poll(() => productEventMetricValue(page, "practice_assignment_shared"))
    .toBeGreaterThan(sharedMetricBefore);
});

test("signed-in creator replaces one stale host credential and resumes", async ({
  browser,
  page,
}) => {
  await signIn(page, betaEmail);

  const starterResponse = await page.request.post(`${apiUrl}/v1/starters/misconception-check/use`, {
    data: {},
  });
  expect(starterResponse.status()).toBe(201);
  const quizId = (await starterResponse.json()).quiz.id as string;
  const publishResponse = await page.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, {
    data: {},
  });
  expect(publishResponse.ok()).toBeTruthy();
  const sessionResponse = await page.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "private",
        allowLateJoin: true,
        nicknamePolicy: "friendly_only",
      },
    },
  });
  expect(sessionResponse.status()).toBe(201);
  const session = (await sessionResponse.json()) as { sessionId: string; code: string };
  const storageKey = `openround:host:${session.sessionId}`;
  await page.evaluate(({ key }) => sessionStorage.setItem(key, "stale-host-credential"), {
    key: storageKey,
  });

  let controlPassRequests = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === `/v1/sessions/${session.sessionId}/control-pass`
    ) {
      controlPassRequests += 1;
    }
  });
  const controlPassResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/v1/sessions/${session.sessionId}/control-pass`,
  );
  const initialAudienceSync = page.waitForResponse(
    (response) =>
      response.ok() &&
      new URL(response.url()).pathname === `/v1/sessions/${session.sessionId}/interactions/sync`,
  );
  await page.goto(`/host/${session.sessionId}`);
  expect((await controlPassResponse).status()).toBe(201);
  await expect(page.locator(".session-code")).toContainText(session.code);
  expect((await initialAudienceSync).ok()).toBe(true);

  const participants: Array<{ context: BrowserContext; page: Page }> = [];
  try {
    // The hidden drawer already synchronized an empty lobby. New joins must refresh it
    // before the first open, and continue to update while the drawer stays open.
    participants.push(await joinParticipant(browser, session.code));
    const participantRows = page.locator(".audience-drawer .participant-activity-table tbody tr");
    await expect(participantRows).toHaveCount(1);
    await expect(page.getByTestId("host-session")).toHaveAttribute("data-phase", "lobby");
    const audienceTrigger = page.getByRole("button", { name: "Audience", exact: true });
    await page.getByText("More controls", { exact: true }).click();
    await audienceTrigger.click();
    const audienceDialog = page.getByRole("dialog", { name: "Participants and conversation" });
    await expect(audienceDialog).toBeVisible();
    await expect(audienceDialog.locator(".audience-panel-heading .status-pill")).toHaveText(
      "Live · 1 connected",
    );
    participants.push(await joinParticipant(browser, session.code));
    await expect(participantRows).toHaveCount(2);
    await expect(audienceDialog.locator(".audience-panel-heading .status-pill")).toHaveText(
      "Live · 2 connected",
    );
    await expect(page.getByRole("button", { name: "Close audience tools" })).toBeFocused();
    await expect(page.locator("header.live-topbar")).toHaveAttribute("inert", "");
    await expect(page.locator("main#main")).toHaveAttribute("inert", "");

    await page.keyboard.press("Shift+Tab");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.closest("[role=dialog]")?.id ?? null))
      .toBe("host-audience-drawer");
    await page.keyboard.press("Escape");
    await expect(audienceTrigger).toBeFocused();
    await expect(page.locator("header.live-topbar")).not.toHaveAttribute("inert", "");
    await expect(page.locator("main#main")).not.toHaveAttribute("inert", "");

    await expect
      .poll(() => page.evaluate(({ key }) => sessionStorage.getItem(key), { key: storageKey }))
      .not.toBe("stale-host-credential");
    expect(controlPassRequests).toBe(1);
  } finally {
    for (const participant of participants) await participant.context.close();
  }
});

const recoveryDeadlineSeconds = 30;
const recoveryObservationAllowanceMs = 5_000;
const recoveryKitB = {
  diagnostic: {
    prompt:
      "A team paid a nonrefundable deposit for an in-person workshop. Most attendees now need to join remotely. What should guide the team's decision about using the venue?",
    labels: [
      "Compare the remaining costs and benefits of using the venue with the remote alternatives.",
      "Use the venue because the team already paid the deposit.",
      "Keep the original plan regardless of the new information.",
    ],
    explanation:
      "The deposit cannot be recovered. Compare the future costs and benefits of the venue and the remote alternatives.",
  },
  recheck: {
    prompt:
      "A team prepaid for a reporting tool. Its reports are now produced automatically elsewhere. What should guide the decision about doing the extra work to keep using the prepaid tool?",
    labels: [
      "Compare the future value of both approaches and the effort each one takes.",
      "Keep using the prepaid tool so the original payment is worthwhile.",
    ],
    explanation:
      "The past payment is unchanged. Compare the future value of the approaches and the extra effort each one takes.",
  },
};

function withRecoveryPrompt(
  question: Extract<
    QuizDraft["questions"][number],
    { type: "single_select" | "true_false" | "multi_select" | "poll" }
  >,
  content: typeof recoveryKitB.diagnostic,
) {
  expect(question.choices).toHaveLength(content.labels.length);
  return {
    ...question,
    prompt: content.prompt,
    explanation: content.explanation,
    choices: question.choices.map((choice, index) => ({
      ...choice,
      label: content.labels[index]!,
    })),
  };
}

type RecoveryRoom = { sessionId: string; hostToken: string };

async function readRecoveryHostSnapshot(page: Page, room: RecoveryRoom) {
  const response = await page.request.get(
    `${apiUrl}/v1/sessions/${room.sessionId}/snapshot?role=host`,
    { headers: { authorization: `Bearer ${room.hostToken}` } },
  );
  expect(response.ok()).toBeTruthy();
  const { snapshot } = (await response.json()) as { snapshot: SessionSnapshot };
  return snapshot;
}

async function openRecoveryQuestion(
  page: Page,
  room: RecoveryRoom,
  command: string,
  question: { id: string; prompt: string },
) {
  const commandAtMs = Date.now();
  await clickHostCommand(page, command);
  await expect(page.getByTestId("host-session")).toHaveAttribute("data-phase", "question_open");
  await expect(page.getByRole("heading", { name: question.prompt, exact: true })).toBeVisible();
  const snapshot = await readRecoveryHostSnapshot(page, room);
  expect(snapshot.phase).toBe("question_open");
  expect(snapshot.question?.id).toBe(question.id);
  if (!snapshot.roundId || !snapshot.checkpointTiming || !snapshot.deadline)
    throw new Error("The open checkpoint must have a recorded opening and a response deadline");
  expect(snapshot.checkpointTiming.lockedAt).toBeNull();
  const openedAtMs = Date.parse(snapshot.checkpointTiming.openedAt);
  const deadlineAtMs = Date.parse(snapshot.deadline);
  expect(deadlineAtMs - openedAtMs).toBe(recoveryDeadlineSeconds * 1_000);
  return { roundId: snapshot.roundId, commandAtMs, openedAtMs, deadlineAtMs };
}

async function waitForRecoveryDeadline(
  page: Page,
  room: RecoveryRoom,
  checkpoint: Awaited<ReturnType<typeof openRecoveryQuestion>>,
) {
  const observationCutoffMs = checkpoint.deadlineAtMs + recoveryObservationAllowanceMs;
  // Measure the rendered phase transition instead of the next assertion poll.
  const observedAtMs = await page.getByTestId("host-session").evaluate(
    (host, cutoffMs) =>
      new Promise<number | null>((resolve) => {
        if (host.getAttribute("data-phase") === "question_locked") {
          resolve(Date.now());
          return;
        }
        const observer = new MutationObserver(() => {
          if (host.getAttribute("data-phase") !== "question_locked") return;
          clearTimeout(timeout);
          observer.disconnect();
          resolve(Date.now());
        });
        const timeout = window.setTimeout(
          () => {
            observer.disconnect();
            resolve(null);
          },
          Math.max(0, cutoffMs - Date.now()),
        );
        observer.observe(host, { attributes: true, attributeFilter: ["data-phase"] });
      }),
    observationCutoffMs,
  );
  if (observedAtMs === null) throw new Error("The host did not show the lock within 35 seconds");
  expect(observedAtMs).toBeLessThanOrEqual(observationCutoffMs);

  const snapshot = await readRecoveryHostSnapshot(page, room);
  expect(snapshot.phase).toBe("question_locked");
  expect(snapshot.roundId).toBe(checkpoint.roundId);
  if (!snapshot.checkpointTiming?.lockedAt)
    throw new Error("The locked checkpoint must have a recorded lock time");
  expect(Date.parse(snapshot.checkpointTiming.openedAt)).toBe(checkpoint.openedAtMs);
  const lockedAtMs = Date.parse(snapshot.checkpointTiming.lockedAt);
  expect(lockedAtMs).toBeGreaterThanOrEqual(checkpoint.deadlineAtMs);
  expect(observedAtMs).toBeGreaterThanOrEqual(lockedAtMs);
  return {
    lockMilliseconds: lockedAtMs - checkpoint.openedAtMs,
    lockToObservationMilliseconds: observedAtMs - lockedAtMs,
    commandToObservationMilliseconds: observedAtMs - checkpoint.commandAtMs,
  };
}

async function verifyRecoveryKit(browser: Browser, page: Page, kit: "A" | "B") {
  await signIn(page, betaEmail);

  const starterResponse = await page.request.post(`${apiUrl}/v1/starters/misconception-check/use`, {
    data: {},
  });
  expect(starterResponse.status()).toBe(201);
  const quiz = (await starterResponse.json()).quiz as { id: string; draft: QuizDraft };
  const quizId = quiz.id;
  const diagnostic = quiz.draft.questions.find((question) => question.linkedRecheckQuestionId);
  if (!diagnostic || diagnostic.type !== "single_select")
    throw new Error("The Recovery starter needs a diagnostic choice and linked recheck");
  const recheck = quiz.draft.questions.find(
    (question) => question.id === diagnostic.linkedRecheckQuestionId,
  );
  if (!recheck || recheck.type !== "single_select" || recheck.delivery !== "recheck")
    throw new Error("The Recovery starter needs a linked transfer check");

  const [diagnosticQuestion, recheckQuestion] =
    kit === "A"
      ? [diagnostic, recheck]
      : [
          withRecoveryPrompt(diagnostic, recoveryKitB.diagnostic),
          withRecoveryPrompt(recheck, recoveryKitB.recheck),
        ];
  if (kit === "B") {
    const update = await page.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
      data: {
        ...quiz.draft,
        title: "Misconception check: Recovery comparison Kit B",
        questions: [diagnosticQuestion, recheckQuestion],
      },
    });
    expect(update.ok()).toBeTruthy();
  }

  const [, misconception] = diagnosticQuestion.choices;
  const [recovered, notRecovered] = recheckQuestion.choices;
  expect(diagnosticQuestion.choices.map((choice) => choice.isCorrect)).toEqual([
    true,
    false,
    false,
  ]);
  expect(recheckQuestion.choices.map((choice) => choice.isCorrect)).toEqual([true, false]);
  expect(misconception?.misconceptionKey).toBeTruthy();
  if (!misconception || !recovered || !notRecovered)
    throw new Error("The Recovery questions need their authored answer choices");
  expect(diagnosticQuestion.timeLimitSeconds).toBe(recoveryDeadlineSeconds);
  expect(recheckQuestion.timeLimitSeconds).toBe(recoveryDeadlineSeconds);
  expect(diagnosticQuestion.purpose).toBe("diagnostic");
  expect(recheckQuestion.purpose).toBe("practice");
  expect(diagnosticQuestion.confidence).toBe("required");
  expect(recheckQuestion.confidence).toBe("required");
  expect(recheckQuestion.conceptKeys).toEqual(diagnosticQuestion.conceptKeys);
  expect(recheckQuestion.prompt).not.toBe(diagnosticQuestion.prompt);
  const publishResponse = await page.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, {
    data: {},
  });
  expect(publishResponse.ok()).toBeTruthy();
  const sessionResponse = await page.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      settings: {
        audienceLimit: 20,
        timeMode: "timed",
        scoringMode: "accuracy",
        resultVisibility: "private",
        confidenceEnabled: true,
        allowLateJoin: true,
        nicknamePolicy: "friendly_only",
      },
    },
  });
  expect(sessionResponse.status()).toBe(201);
  const session = (await sessionResponse.json()) as {
    sessionId: string;
    code: string;
    hostToken: string;
  };
  await page.evaluate(({ sessionId, hostToken }) => {
    sessionStorage.setItem(`openround:host:${sessionId}`, hostToken);
  }, session);

  const participants: Array<{ context: BrowserContext; page: Page }> = [];
  try {
    await page.goto(`/host/${session.sessionId}`);
    await expect(page.getByRole("button", { name: "Start round" })).toBeVisible();
    for (let index = 0; index < 5; index += 1) {
      participants.push(await joinParticipant(browser, session.code));
    }
    await expect(
      page.getByRole("region", { name: "Room readiness" }).getByText("5", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: "Participant roster" })
        .getByRole("img", { name: "Owl avatar" }),
    ).toHaveCount(5);

    const diagnosticCheckpoint = await openRecoveryQuestion(
      page,
      session,
      "Start round",
      diagnosticQuestion,
    );
    const [diagnosticTiming] = await Promise.all([
      waitForRecoveryDeadline(page, session, diagnosticCheckpoint),
      test.step("Save five high-confidence diagnostic responses and verify the receipt after reload", async () => {
        await Promise.all(
          participants.map(({ page: participant }) =>
            submitChoice(participant, misconception.label),
          ),
        );
        const guest = participants[0]!.page;
        await guest.reload();
        await expect(guest.getByText("Answer received and saved.")).toBeVisible();
        await expect(
          guest.getByRole("button", { name: misconception.label, exact: true }),
        ).toHaveAttribute("aria-pressed", "true");
      }),
    ]);
    const distribution = page.getByRole("region", { name: "Post-lock response distribution" });
    await expect(distribution).toContainText("5 respondents");
    await expect(distribution).toContainText(misconception.label);
    await expect(page.locator("[data-correct=true]")).toHaveCount(0);
    await clickHostCommand(page, "Reveal answer");
    await expect(page.getByText("Address the confident misconception")).toBeVisible();
    await clickHostCommand(page, "Address the misconception");
    await expect(page.getByText(/Active intervention: explain/)).toBeVisible();
    await clickHostCommand(page, "Finish intervention");
    const recheckCheckpoint = await openRecoveryQuestion(
      page,
      session,
      "Open linked recheck",
      recheckQuestion,
    );
    const [recheckTiming, recheckReceiptMilliseconds] = await Promise.all([
      waitForRecoveryDeadline(page, session, recheckCheckpoint),
      test.step("Save all five recheck responses during the 5–15 second window", async () => {
        await wait(Math.max(0, recheckCheckpoint.openedAtMs + 5_000 - Date.now()));
        const receipts = await Promise.all(
          participants.map(({ page: participant }, index) =>
            submitChoice(
              participant,
              index === participants.length - 1 ? notRecovered.label : recovered.label,
            ),
          ),
        );
        return receipts.map((receivedAt) => {
          const elapsed = receivedAt - recheckCheckpoint.openedAtMs;
          expect(elapsed).toBeGreaterThanOrEqual(5_000);
          expect(elapsed).toBeLessThanOrEqual(15_000);
          return elapsed;
        });
      }),
    ]);
    await test.info().attach("synthetic-recovery-timing", {
      body: JSON.stringify(
        {
          kit,
          diagnosticTiming,
          recheckTiming,
          recheckReceiptMilliseconds,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
    await expect(distribution).toContainText("5 respondents");
    const distributionTable = distribution.getByRole("table", {
      name: "Response counts and shares",
    });
    await expect(
      distributionTable
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: recovered.label, exact: true }) })
        .getByRole("cell"),
    ).toHaveText(["4", "80%"]);
    await expect(
      distributionTable
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: notRecovered.label, exact: true }) })
        .getByRole("cell"),
    ).toHaveText(["1", "20%"]);
    const liveRecovery = page.getByRole("region", { name: "Live recovery evidence", exact: true });
    await expect(liveRecovery).toHaveCount(0);
    if (kit === "B") {
      await page.route(/\/live-recovery(?:\?|$)/, (route) => route.fulfill({ status: 503 }), {
        times: 1,
      });
    }
    await clickHostCommand(page, "Reveal answer");
    if (kit === "B") {
      await liveRecovery.getByRole("button", { name: "Try again", exact: true }).click();
    }
    await expect(liveRecovery.getByText("4 of 5 recovered", { exact: true })).toBeVisible();
    await expect(liveRecovery.getByText("80%", { exact: true })).toBeVisible();
    await expect(liveRecovery.getByText("1 still incorrect", { exact: true })).toBeVisible();
    await expect(
      participants[0]!.page.getByRole("region", { name: "Live recovery evidence", exact: true }),
    ).toHaveCount(0);
    const diagnosticDisclosure = liveRecovery.getByText("Review the diagnostic", { exact: true });
    await diagnosticDisclosure.click();
    await expect(liveRecovery.getByText(diagnosticQuestion.prompt, { exact: true })).toBeVisible();
    if (kit === "A") {
      await diagnosticDisclosure.focus();
      const lateJoin = await page.request.post(`${apiUrl}/v1/sessions/join`, {
        data: { code: session.code, clientCapabilities: currentRoundClientCapabilities() },
      });
      expect(lateJoin.status()).toBe(201);
      const { participantId } = (await lateJoin.json()) as { participantId: string };
      const joined = page
        .getByRole("region", { name: "Room readiness", exact: true })
        .locator("div")
        .filter({ has: page.getByText("joined", { exact: true }) })
        .locator("strong");
      await expect(joined).toHaveText("6");
      await expect(diagnosticDisclosure).toBeFocused();
      await expect(
        liveRecovery.getByText(diagnosticQuestion.prompt, { exact: true }),
      ).toBeVisible();
      await expect(liveRecovery.getByText("4 of 5 recovered", { exact: true })).toBeVisible();

      const current = await readRecoveryHostSnapshot(page, session);
      const removeLateJoin = await page.request.post(
        `${apiUrl}/v1/sessions/${session.sessionId}/commands`,
        {
          headers: { authorization: `Bearer ${session.hostToken}` },
          data: {
            action: "kick",
            participantId,
            expectedVersion: current.version,
            commandId: randomUUID(),
            clientCapabilities: currentRoundClientCapabilities(),
          },
        },
      );
      expect(removeLateJoin.ok()).toBeTruthy();
      await expect(joined).toHaveText("5");
      await expect(diagnosticDisclosure).toBeFocused();
      await expect(liveRecovery.getByText("4 of 5 recovered", { exact: true })).toBeVisible();

      await page.reload();
      await expect(liveRecovery.getByText("4 of 5 recovered", { exact: true })).toBeVisible();
    }
    await clickHostCommand(page, "Continue after recheck");
    await expect(liveRecovery).toHaveCount(0);
    await expect(page.getByText("Results are ready.")).toBeVisible();
    await page.getByRole("link", { name: "Open report", exact: true }).click();

    await expect(page.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
      { timeout: 20_000 },
    );
    await expect(page.getByRole("heading", { name: "Self-paced follow-up" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create follow-up and links" })).toBeVisible();
    await page.getByRole("tab", { name: "Evidence", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Recovery evidence" }).last()).toBeVisible({
      timeout: 20_000,
    });
    const recoveryRow = page
      .getByRole("region", { name: "Recovery evidence", exact: true })
      .getByRole("row", { name: /Linked recheck/ });
    await expect(recoveryRow.getByRole("cell")).toHaveText([
      "Linked recheck",
      "4",
      "5",
      "80%",
      "Larger sample",
    ]);
    const conceptRow = page
      .getByRole("region", { name: "Concept follow-up", exact: true })
      .getByRole("row", { name: /topic.core-model/ });
    await expect(conceptRow.getByRole("cell")).toHaveText(["topic.core-model", "5", "4", "1"]);
    const confidenceRow = page
      .getByRole("region", { name: "Confidence and correctness", exact: true })
      .getByRole("row", { name: /Very sure/ });
    await expect(confidenceRow.getByRole("cell")).toHaveText(["Very sure", "0", "5", "5"]);
    await page.getByText("Recovery story and interpretation", { exact: true }).click();
    await expect(
      page
        .getByRole("list", { name: "Intervention timeline" })
        .getByText("explain", { exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Questions" }).click();
    const questionsPanel = page.getByRole("tabpanel", { name: "Questions" });
    const diagnosticRow = questionsPanel.getByRole("row").filter({
      hasText: diagnosticQuestion.prompt,
    });
    await expect(diagnosticRow.getByRole("cell").nth(1)).toHaveText("5");
    await expect(diagnosticRow.getByRole("cell").nth(2)).toHaveText("0");
    await diagnosticRow.getByText("5 respondents").click();
    await expect(diagnosticRow.getByText(`${misconception.label}: 5 (100%`)).toBeVisible();

    await page.getByRole("tab", { name: "Participants" }).click();
    const participantsPanel = page.getByRole("tabpanel", { name: "Participants" });
    await expect(participantsPanel.getByRole("img", { name: "Owl avatar" })).toHaveCount(5);

    await page.getByRole("tab", { name: "Manage data" }).click();
    const managePanel = page.getByRole("tabpanel", { name: "Manage data" });
    await expect(managePanel.getByRole("heading", { name: "Export report data" })).toBeVisible();
    await expect(managePanel.getByRole("link", { name: "Download CSV" })).toBeVisible();
    await expect(managePanel.getByRole("link", { name: "Download JSON" })).toBeVisible();
    await expect(managePanel.getByRole("heading", { name: "Delete session data" })).toBeVisible();
  } finally {
    await Promise.all(participants.map(({ context }) => context.close()));
  }
}

for (const kit of ["A", "B"] as const) {
  test(`creator and participants complete a beta Recovery loop through report (Kit ${kit})`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);
    await verifyRecoveryKit(browser, page, kit);
  });
}

test("every remaining response type requires explicit Submit before it is saved", async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page, betaEmail);

  const commonQuestion = () => ({
    id: randomUUID(),
    purpose: "diagnostic",
    confidence: "off",
    delivery: "main",
    conceptKeys: [],
    linkedRecheckQuestionId: null,
    timeLimitSeconds: 60,
    basePoints: 1_000,
    explanation: "Review the response together.",
    mediaId: null,
    mediaAlt: null,
  });
  const choice = (label: string, isCorrect: boolean) => ({
    id: randomUUID(),
    label,
    isCorrect,
  });
  const draft = {
    title: "Explicit submit response matrix",
    description: "Browser coverage for every remaining response type.",
    category: "education",
    experiencePreset: { id: "focus", version: 1 },
    questions: [
      {
        ...commonQuestion(),
        type: "true_false",
        prompt: "Explicit submit true or false",
        choices: [choice("True", true), choice("False", false)],
      },
      {
        ...commonQuestion(),
        type: "multi_select",
        prompt: "Explicit submit multiple choice",
        choices: [choice("Alpha", true), choice("Beta", true), choice("Gamma", false)],
      },
      {
        ...commonQuestion(),
        type: "numeric",
        prompt: "Explicit submit number",
        correctValue: "42",
        tolerance: "0",
        unit: null,
      },
      {
        ...commonQuestion(),
        type: "rating",
        prompt: "Explicit submit rating",
        purpose: "opinion",
        basePoints: 0,
        min: 1,
        max: 5,
        minLabel: "Low",
        maxLabel: "High",
      },
      {
        ...commonQuestion(),
        type: "poll",
        prompt: "Explicit submit poll",
        purpose: "opinion",
        basePoints: 0,
        choices: [choice("Option A", false), choice("Option B", false)],
      },
    ],
  };

  const quizResponse = await page.request.post(`${apiUrl}/v1/quizzes`, {
    data: { title: draft.title, description: draft.description },
  });
  expect(quizResponse.status()).toBe(201);
  const quizId = (await quizResponse.json()).quiz.id as string;
  const updateResponse = await page.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: draft,
  });
  expect(updateResponse.ok()).toBeTruthy();
  const publishResponse = await page.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, {
    data: {},
  });
  expect(publishResponse.ok()).toBeTruthy();
  const sessionResponse = await page.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "private",
        allowLateJoin: true,
        nicknamePolicy: "friendly_only",
      },
    },
  });
  expect(sessionResponse.status()).toBe(201);
  const session = (await sessionResponse.json()) as {
    sessionId: string;
    code: string;
    hostToken: string;
  };
  await page.evaluate(({ sessionId, hostToken }) => {
    sessionStorage.setItem(`openround:host:${sessionId}`, hostToken);
  }, session);

  const participant = await joinParticipant(browser, session.code);
  try {
    await page.goto(`/host/${session.sessionId}`);
    await expect(page.getByRole("button", { name: "Start round" })).toBeVisible();
    await clickHostCommand(page, "Start round");

    const answeredCount = page
      .getByRole("region", { name: "Room readiness", exact: true })
      .getByText("answered", { exact: true })
      .locator("..")
      .locator("strong");
    const responseCases: Array<{
      prompt: string;
      choose: (participantPage: Page) => Promise<void>;
    }> = [
      {
        prompt: "Explicit submit true or false",
        choose: async (participantPage) => {
          const answer = participantPage.getByRole("button", { name: "True", exact: true });
          await answer.click();
          await expect(answer).toHaveAttribute("aria-pressed", "true");
        },
      },
      {
        prompt: "Explicit submit multiple choice",
        choose: async (participantPage) => {
          const alpha = participantPage.getByRole("button", { name: "Alpha", exact: true });
          const beta = participantPage.getByRole("button", { name: "Beta", exact: true });
          await alpha.click();
          await beta.click();
          await expect(alpha).toHaveAttribute("aria-pressed", "true");
          await expect(beta).toHaveAttribute("aria-pressed", "true");
        },
      },
      {
        prompt: "Explicit submit number",
        choose: async (participantPage) => {
          const input = participantPage.getByLabel(/^Numeric response/);
          await input.fill("42");
          await expect(input).toHaveValue("42");
        },
      },
      {
        prompt: "Explicit submit rating",
        choose: async (participantPage) => {
          const rating = participantPage.getByRole("button", { name: "4", exact: true });
          await rating.click();
          await expect(rating).toHaveAttribute("aria-pressed", "true");
        },
      },
      {
        prompt: "Explicit submit poll",
        choose: async (participantPage) => {
          const option = participantPage.getByRole("button", { name: "Option A", exact: true });
          await option.click();
          await expect(option).toHaveAttribute("aria-pressed", "true");
        },
      },
    ];

    for (const [index, responseCase] of responseCases.entries()) {
      await expect(
        participant.page.getByRole("heading", { name: responseCase.prompt, level: 1 }),
      ).toBeVisible();
      await expect(answeredCount).toHaveText("0");
      await responseCase.choose(participant.page);
      await expect(participant.page.getByText("Answer received and saved.")).toHaveCount(0);
      await expect(answeredCount).toHaveText("0");

      const submit = participant.page.getByRole("button", { name: "Submit response" });
      await expect(submit).toBeEnabled();
      await submit.click();
      await expect(participant.page.getByText("Answer received and saved.")).toBeVisible();
      await expect(answeredCount).toHaveText("1");

      await clickHostCommand(page, "Lock answers");
      await clickHostCommand(page, "Reveal answer");
      await page
        .getByRole("button", {
          name: index === responseCases.length - 1 ? "Finish round" : "Next question",
        })
        .click();
    }
    await expect(page.getByText("Results are ready.")).toBeVisible();
  } finally {
    await participant.context.close();
  }
});

function sourceReviewJob(sourceName: string) {
  const timestamp = "2026-11-05T12:00:00.000Z";
  const questionId = randomUUID();
  return AuthoringJobSchema.parse({
    id: randomUUID(),
    sourceName,
    sourceType: "pasted_text",
    status: "ready",
    attempts: 1,
    error: null,
    appliedQuizId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    output: {
      schemaVersion: 1,
      sourceName,
      sourceDigest: "a".repeat(64),
      checkpointSet: {
        title: "Source review draft",
        questions: [
          {
            id: questionId,
            type: "numeric",
            delivery: "main",
            prompt: "How many locations does the fixture source describe?",
            correctValue: "2",
            tolerance: "0",
            unit: null,
            timeLimitSeconds: 30,
            basePoints: 1000,
            explanation: "The source describes one room and one courtyard.",
            mediaId: null,
            mediaAlt: null,
          },
        ],
      },
      citations: [
        { checkpointId: questionId, locator: "line 1", excerpt: "One room was open." },
        { checkpointId: questionId, locator: "line 2", excerpt: "The courtyard was open." },
      ],
      generatedAt: timestamp,
      provider: "Playwright fixture",
      model: "deterministic",
    },
  });
}

const authoringRequestId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

for (const suffix of ["desktop", "@mobile"]) {
  test(`Source assistance retries availability while saved proposals and entered sources stay available ${suffix}`, async ({
    page,
  }) => {
    await signIn(page, betaEmail);
    const account = await page.request.get(`${apiUrl}/v1/auth/me`);
    expect(account.ok()).toBe(true);
    const { workspaceId } = (await account.json()).creator as { workspaceId: string };

    const statusError = "The fixture could not read authoring status.";
    const providerError =
      "The source-grounded authoring assistant is not configured on this deployment";
    const allowanceError = "This workspace has used its 3-job monthly authoring allowance";
    const scannerError = "The source security scan is temporarily unavailable";
    const availabilityGuidance =
      "New source proposals are unavailable. Ask your workspace owner to check AI authoring settings, or ask your service operator about rollout, pauses, or provider setup.";
    const allowanceGuidance =
      "Your monthly allowance for source proposals is used. You can review existing proposals or try again after it resets.";
    const savedJob = sourceReviewJob("Saved source proposal");
    const requests: string[] = [];
    const sourcePayloads: Record<string, unknown>[] = [];
    const sourceWorkspaces: (string | null)[] = [];
    type AvailabilityRead = "error" | "disabled" | "exhausted" | "ready";
    let availability: AvailabilityRead = "error";
    let readyUsage = 2;
    let refusal = { status: 503, code: "AUTHORING_DISABLED", message: providerError };
    let acceptedSubmission:
      { job: ReturnType<typeof sourceReviewJob>; historyReply: Promise<void> } | undefined;
    let lostResponse = false;

    await page.route("**/v1/authoring/status", async (route) => {
      requests.push(`${route.request().method()} /v1/authoring/status`);
      if (availability === "error") {
        await route.fulfill({ status: 503, json: { error: { message: statusError } } });
        return;
      }
      const enabled = availability !== "disabled";
      const used = availability === "exhausted" ? 3 : readyUsage;
      await route.fulfill({
        json: {
          status: {
            enabled,
            fileUploadAvailable: enabled,
            monthlyLimit: 3,
            used,
            remaining: 3 - used,
          },
        },
      });
    });
    await page.route(
      (url) => url.pathname === "/v1/authoring/jobs",
      async (route) => {
        const request = route.request();
        requests.push(`${request.method()} /v1/authoring/jobs`);
        const accepted = acceptedSubmission;
        if (request.method() === "POST") {
          sourceWorkspaces.push(new URL(request.url()).searchParams.get("expectedWorkspaceId"));
          sourcePayloads.push(request.postDataJSON() as Record<string, unknown>);
          if (accepted) {
            if (!lostResponse) {
              lostResponse = true;
              readyUsage += 1;
              await route.abort();
              return;
            }
            availability = "error";
            await route.fulfill({ status: 202, json: { job: accepted.job } });
            return;
          }
          await route.fulfill({
            status: refusal.status,
            json: { error: { code: refusal.code, message: refusal.message } },
          });
          return;
        }
        await accepted?.historyReply;
        await route.fulfill({ json: { jobs: accepted ? [accepted.job, savedJob] : [savedJob] } });
      },
    );

    await page.goto("/create#source");
    const panel = page.getByRole("tabpanel", { name: "Source assistance", exact: true });
    const alert = panel.getByRole("alert");
    const submit = panel.getByRole("button", { name: "Create review proposal", exact: true });
    const retry = panel.getByRole("button", { name: "Retry availability", exact: true });
    const existingDraft = panel.getByRole("button", {
      name: "Create unpublished review draft",
      exact: true,
    });
    const availabilityNotice = panel.getByRole("status").getByText(availabilityGuidance, {
      exact: true,
    });
    const allowanceNotice = panel.getByText(allowanceGuidance, { exact: true });
    const needsCheck = panel.getByText("Authoring availability needs to be checked.", {
      exact: true,
    });
    const sourceName = panel.getByLabel("Source name", { exact: true });
    const trustedText = panel.getByRole("textbox", { name: "Trusted source text", exact: true });
    const retryAvailability = async (next: Exclude<AvailabilityRead, "error">) => {
      availability = next;
      const beforeRetry = requests.length;
      await retry.click();
      if (next === "disabled") await expect(availabilityNotice).toBeVisible();
      else if (next === "exhausted") await expect(allowanceNotice).toBeVisible();
      else await expect(submit).toBeEnabled();
      expect(requests.slice(beforeRetry)).toEqual(["GET /v1/authoring/status"]);
    };

    await expect(alert.filter({ hasText: statusError })).toBeVisible();
    await expect(needsCheck).toBeVisible();
    await expect(panel.getByText(savedJob.sourceName, { exact: true })).toBeVisible();
    await expect(existingDraft).toBeEnabled();
    await expect(submit).toBeDisabled();

    await retryAvailability("disabled");
    await expect(existingDraft).toBeEnabled();
    await expect(submit).toBeDisabled();
    await retryAvailability("ready");
    await expect(availabilityNotice).toBeHidden();
    await expect(alert.filter({ hasText: statusError })).toBeHidden();
    expect(sourcePayloads).toEqual([]);

    const pastedSource = {
      sourceType: "pasted_text",
      sourceName: "Original notes",
      text: "This fixture has enough trusted source text to submit a new proposal for review.",
    };
    await sourceName.fill(pastedSource.sourceName);
    await trustedText.fill(pastedSource.text);

    await submit.click();
    await expect(needsCheck).toBeVisible();
    await expect(alert.filter({ hasText: availabilityGuidance })).toBeVisible();
    await expect(alert.filter({ hasText: providerError })).toBeHidden();
    await expect(submit).toBeDisabled();
    await expect(existingDraft).toBeEnabled();
    await expect(sourceName).toHaveValue(pastedSource.sourceName);
    await expect(trustedText).toHaveValue(pastedSource.text);
    await retryAvailability("disabled");
    await expect(submit).toBeDisabled();
    await retryAvailability("ready");
    await expect(availabilityNotice).toBeHidden();
    const firstRequest = { ...pastedSource, requestId: sourcePayloads[0]?.requestId };
    expect(firstRequest.requestId).toMatch(authoringRequestId);
    expect(sourcePayloads).toEqual([firstRequest]);

    refusal = { status: 402, code: "AUTHORING_LIMIT", message: allowanceError };
    await submit.click();
    await expect(needsCheck).toBeVisible();
    await expect(alert.filter({ hasText: allowanceError })).toBeVisible();
    await expect(submit).toBeDisabled();
    await expect(existingDraft).toBeEnabled();
    await expect(sourceName).toHaveValue(pastedSource.sourceName);
    await expect(trustedText).toHaveValue(pastedSource.text);
    await retryAvailability("exhausted");
    await expect(submit).toBeDisabled();
    await retryAvailability("ready");
    await expect(allowanceNotice).toBeHidden();
    expect(sourcePayloads).toEqual([firstRequest, firstRequest]);

    refusal = { status: 503, code: "AUTHORING_DISABLED", message: scannerError };
    await panel.getByRole("radio", { name: "Upload a private file", exact: true }).check();
    const file = panel.locator('input[type="file"]');
    await file.setInputFiles({
      name: "fixture.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-synthetic-source"),
    });
    await submit.click();
    await expect(needsCheck).toBeVisible();
    const fileRefusal = alert.filter({ hasText: "This file request was rejected." });
    await expect(fileRefusal).toContainText(
      "If file scanning is unavailable, you can try pasting text",
    );
    await expect(fileRefusal).toContainText(
      "Ask your workspace owner to check AI authoring settings",
    );
    await expect(alert.filter({ hasText: scannerError })).toBeHidden();
    await expect(availabilityNotice).toBeHidden();
    await expect(submit).toBeDisabled();
    await expect(existingDraft).toBeEnabled();
    expect(await file.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe(
      "fixture.pdf",
    );
    await retryAvailability("ready");
    await expect(availabilityNotice).toBeHidden();
    expect(sourcePayloads).toEqual([
      firstRequest,
      firstRequest,
      expect.objectContaining({
        sourceType: "pdf",
        sourceName: "fixture.pdf",
        requestId: expect.stringMatching(authoringRequestId),
      }),
    ]);
    expect(sourcePayloads[2]?.requestId).not.toBe(firstRequest.requestId);
    await panel.getByRole("radio", { name: "Paste text", exact: true }).check();
    await expect(trustedText).toHaveValue(pastedSource.text);

    const acceptedJob = sourceReviewJob(pastedSource.sourceName);
    const acceptedProposal = panel.getByText(acceptedJob.sourceName, { exact: true });
    let releaseHistory!: () => void;
    const historyReply = new Promise<void>((resolve) => {
      releaseHistory = resolve;
    });
    const beforeSubmit = requests.length;
    const beforeAcceptedPayload = sourcePayloads.length;
    try {
      acceptedSubmission = { job: acceptedJob, historyReply };
      await submit.click();
      await expect(alert).toBeVisible();
      await expect(submit).toBeEnabled();
      await retryAvailability("exhausted");
      await expect(submit).toBeEnabled();
      await submit.click();
      await expect(alert.filter({ hasText: statusError })).toBeVisible();
      await expect.poll(() => requests.slice(beforeSubmit)).toContain("GET /v1/authoring/jobs");
      await expect(acceptedProposal).toBeVisible();

      await retryAvailability("exhausted");
      await expect(
        panel.getByText("3 of 3 source-grounded jobs used this month", { exact: true }),
      ).toBeVisible();
      await expect(alert.filter({ hasText: statusError })).toBeHidden();
      await expect(acceptedProposal).toBeVisible();
      const acceptedRequest = sourcePayloads[beforeAcceptedPayload];
      expect(acceptedRequest).toEqual({
        ...pastedSource,
        requestId: expect.stringMatching(authoringRequestId),
      });
      expect(acceptedRequest?.requestId).not.toBe(firstRequest.requestId);
      expect(sourcePayloads.slice(beforeAcceptedPayload)).toEqual([
        acceptedRequest,
        acceptedRequest,
      ]);
      expect(sourceWorkspaces).toEqual(sourcePayloads.map(() => workspaceId));
    } finally {
      releaseHistory();
    }
  });
}

test("source receipts can be retried during a provider pause and edited text stays gated", async ({
  page,
}) => {
  await signIn(page, betaEmail);
  const sourceName = "Provider pause source";
  const job = sourceReviewJob(sourceName);
  const sourcePayloads: Record<string, unknown>[] = [];
  const statusFailure = Promise.withResolvers<void>();
  const statusError = "The fixture could not check authoring availability.";
  let availability: "ready" | "paused" | "error" = "ready";
  let acknowledged = false;
  await page.route("**/v1/authoring/status", async (route) => {
    if (availability === "error") {
      await statusFailure.promise;
      return route.fulfill({ status: 503, json: { error: { message: statusError } } });
    }
    const enabled = availability === "ready";
    return route.fulfill({
      json: {
        status: { enabled, fileUploadAvailable: enabled, monthlyLimit: 3, used: 0, remaining: 3 },
      },
    });
  });
  await page.route(
    (url) => url.pathname === "/v1/authoring/jobs",
    async (route) => {
      if (route.request().method() !== "POST") {
        return route.fulfill({ json: { jobs: acknowledged ? [job] : [] } });
      }
      const payload = route.request().postDataJSON() as Record<string, unknown>;
      const replay = sourcePayloads.some(({ requestId }) => requestId === payload.requestId);
      sourcePayloads.push(payload);
      if (!replay) return route.abort();
      acknowledged = true;
      return route.fulfill({ status: 200, json: { job } });
    },
  );

  await page.goto("/create#source");
  const panel = page.getByRole("tabpanel", { name: "Source assistance", exact: true });
  const submit = panel.getByRole("button", { name: "Create review proposal", exact: true });
  const retry = panel.getByRole("button", { name: "Retry availability", exact: true });
  const trustedText = panel.getByRole("textbox", { name: "Trusted source text", exact: true });
  const paused = panel.getByRole("status").getByText("New source proposals are unavailable.");
  const original = "This trusted source describes the dates used in the classroom review.";
  await expect(submit).toBeEnabled();
  await panel.getByLabel("Source name", { exact: true }).fill(sourceName);
  await trustedText.fill(original);
  await submit.click();
  await expect(panel.getByRole("alert")).toBeVisible();

  availability = "error";
  await retry.click();
  try {
    await expect(panel.getByText("Loading authoring availability…", { exact: true })).toBeVisible();
    await expect(submit).toBeEnabled();
  } finally {
    statusFailure.resolve();
  }
  await expect(panel.getByRole("alert").filter({ hasText: statusError })).toBeVisible();
  await expect(submit).toBeEnabled();

  availability = "paused";
  await retry.click();
  await expect(paused).toBeVisible();
  await submit.click();
  await expect(panel.getByText(sourceName, { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(sourcePayloads).toEqual([
    {
      sourceType: "pasted_text",
      sourceName,
      text: original,
      requestId: expect.stringMatching(authoringRequestId),
    },
    sourcePayloads[0],
  ]);

  availability = "ready";
  await retry.click();
  await expect(submit).toBeEnabled();
  const secondSource =
    "These supplemental notes describe the dates in a separate classroom review.";
  await trustedText.fill(secondSource);
  await submit.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  availability = "paused";
  await retry.click();
  await expect(paused).toBeVisible();
  await expect(submit).toBeEnabled();
  await trustedText.fill(`${secondSource} Verify the dates in the appendix.`);
  await expect(submit).toBeDisabled();
  expect(sourcePayloads).toHaveLength(3);
  expect(sourcePayloads[2]?.requestId).toMatch(authoringRequestId);
  expect(sourcePayloads[2]?.requestId).not.toBe(sourcePayloads[0]?.requestId);
});

test("source file receipts can be retried with the retained file during a scanner outage", async ({
  page,
}) => {
  await signIn(page, betaEmail);
  const job = { ...sourceReviewJob("fixture.pdf"), sourceType: "pdf" };
  const sourcePayloads: Record<string, unknown>[] = [];
  let scannerReady = true;
  await page.route("**/v1/authoring/status", (route) =>
    route.fulfill({
      json: {
        status: {
          enabled: true,
          fileUploadAvailable: scannerReady,
          monthlyLimit: 3,
          used: 0,
          remaining: 3,
        },
      },
    }),
  );
  await page.route(
    (url) => url.pathname === "/v1/authoring/jobs",
    async (route) => {
      if (route.request().method() !== "POST") {
        return route.fulfill({ json: { jobs: sourcePayloads.length > 1 ? [job] : [] } });
      }
      sourcePayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      if (sourcePayloads.length === 1) return route.abort();
      return route.fulfill({ status: 200, json: { job } });
    },
  );

  await page.goto("/create#source");
  const panel = page.getByRole("tabpanel", { name: "Source assistance", exact: true });
  const submit = panel.getByRole("button", { name: "Create review proposal", exact: true });
  const upload = panel.getByRole("radio", { name: "Upload a private file", exact: true });
  await upload.check();
  const file = panel.getByLabel("Private source file");
  const buffer = Buffer.from("%PDF-synthetic-source");
  await file.setInputFiles({ name: job.sourceName, mimeType: "application/pdf", buffer });
  await submit.click();
  await expect(panel.getByRole("alert")).toBeVisible();

  scannerReady = false;
  await panel.getByRole("button", { name: "Retry availability", exact: true }).click();
  await expect(panel.getByRole("status").getByText("File uploads are unavailable")).toBeVisible();
  await expect(upload).toBeDisabled();
  await expect(file).toBeDisabled();
  expect(await file.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe(
    job.sourceName,
  );
  await submit.click();
  await expect(panel.getByText(job.sourceName, { exact: true })).toBeVisible();
  await expect(upload).toBeDisabled();
  await expect(submit).toBeDisabled();
  expect(sourcePayloads).toEqual([
    {
      sourceType: "pdf",
      sourceName: job.sourceName,
      mimeType: "application/pdf",
      encoding: "base64",
      data: buffer.toString("base64"),
      requestId: expect.stringMatching(authoringRequestId),
    },
    sourcePayloads[0],
  ]);
});

test("source Presentation apply retries bind the reviewed proposal and selected blocks", async ({
  page,
}) => {
  await signIn(page, betaEmail);
  const job = sourceReviewJob("Fixture Presentation source");
  const slides = ["Room proposal", "Courtyard proposal"].map((title) => ({
    id: randomUUID(),
    kind: "content" as const,
    layout: "section" as const,
    title,
    body: "",
    citations: [{ locator: "line 1", excerpt: "One room was open." }],
  }));
  const output = { ...job.output!, contentSlideProposals: slides };
  await page.route("**/v1/authoring/status", (route) =>
    route.fulfill({ json: { status: { enabled: true, monthlyLimit: 3, used: 1, remaining: 2 } } }),
  );
  await page.route("**/v1/authoring/jobs", (route) =>
    route.fulfill({ json: { jobs: [{ ...job, output }] } }),
  );
  const payloads: Record<string, unknown>[] = [];
  await page.route(`**/v1/authoring/jobs/${job.id}/apply-presentation`, async (route) => {
    payloads.push(route.request().postDataJSON());
    await route.abort();
  });

  await page.goto("/create/presentation?start=source");
  const proposal = page.getByRole("article").filter({ hasText: job.sourceName });
  const room = proposal.getByRole("checkbox", { name: /Room proposal/ });
  const apply = proposal.getByRole("button", { name: "Create unpublished Presentation" });
  async function applyAndWait(requestCount: number) {
    await apply.click();
    await expect.poll(() => payloads.length).toBe(requestCount);
    await expect(apply).toBeEnabled();
  }

  await applyAndWait(1);
  expect(payloads[0]).toEqual({
    proposalHash: authoringDraftContentHash(output),
    selectedContentSlideIds: slides.map(({ id }) => id).sort(),
    selectedQuestionIds: output.checkpointSet.questions.map(({ id }) => id),
    mutationId: expect.stringMatching(authoringRequestId),
  });
  await room.uncheck();
  await applyAndWait(2);
  expect(payloads[1]).toEqual({
    ...payloads[0],
    selectedContentSlideIds: [slides[1]?.id],
    mutationId: expect.stringMatching(authoringRequestId),
  });
  expect(payloads[1]?.mutationId).not.toBe(payloads[0]?.mutationId);
  await room.check();
  await applyAndWait(3);
  expect(payloads[2]).toEqual(payloads[0]);
});

test("source and import starts reach real review drafts through mocked external gates", async ({
  page,
}) => {
  await signIn(page, betaEmail);

  const createReviewDraft = async (title: string) => {
    const response = await page.request.post(`${apiUrl}/v1/quizzes`, {
      data: { title, description: "Browser creation-start fixture." },
    });
    expect(response.status()).toBe(201);
    return (await response.json()).quiz.id as string;
  };
  const sourceQuizId = await createReviewDraft("Source review draft");
  const importQuizId = await createReviewDraft("Imported review draft");

  const statusError = "Fixture authoring status failed.";
  let statusMode: "legacy" | "error" | "no scanner" = "legacy";
  let releaseStatus!: () => void;
  const pendingStatus = new Promise<void>((resolve) => {
    releaseStatus = resolve;
  });
  await page.route("**/v1/authoring/status", async (route) => {
    await pendingStatus;
    if (statusMode === "error") {
      await route.fulfill({
        json: { error: { message: statusError } },
        status: 503,
      });
      return;
    }
    const fileUploadAvailable = statusMode === "no scanner" ? false : undefined;
    await route.fulfill({
      contentType: "application/json",
      json: {
        status: { enabled: true, monthlyLimit: 3, used: 0, remaining: 3, fileUploadAvailable },
      },
      status: 200,
    });
  });

  const readyJob = sourceReviewJob("Fixture source");
  const jobId = readyJob.id;
  const sourcePayloads: Record<string, unknown>[] = [];
  const applyPayloads: unknown[] = [];
  let pendingHistory: Promise<void> | undefined;
  await page.route(
    (url) => url.pathname === "/v1/authoring/jobs",
    async (route) => {
      if (route.request().method() === "POST") {
        sourcePayloads.push(route.request().postDataJSON() as Record<string, unknown>);
        await route.fulfill({
          contentType: "application/json",
          json: { job: readyJob },
          status: 202,
        });
        return;
      }
      await pendingHistory;
      await route.fulfill({
        contentType: "application/json",
        json: { jobs: sourcePayloads.length ? [readyJob] : [] },
        status: 200,
      });
    },
  );
  await page.route(`**/v1/authoring/jobs/${jobId}/apply`, async (route) => {
    applyPayloads.push(route.request().postDataJSON());
    if (applyPayloads.length === 1) {
      await route.abort();
      return;
    }
    await route.fulfill({
      contentType: "application/json",
      json: { quiz: { id: sourceQuizId, title: "Source review draft" } },
      status: 201,
    });
  });

  const fileUpload = page.getByRole("radio", { name: "Upload a private file", exact: true });
  const fileInput = page
    .getByRole("tabpanel", { name: "Source assistance", exact: true })
    .locator('input[type="file"]');
  try {
    await Promise.all([page.waitForRequest("**/v1/authoring/status"), page.goto("/create#source")]);
    await expect(fileUpload).toBeDisabled();
    await expect(fileInput).toHaveCount(0);
  } finally {
    releaseStatus();
  }
  await expect(page.getByText("0 of 3 source-grounded jobs used this month")).toBeVisible();
  await fileUpload.check();
  await expect(fileInput).toBeVisible();

  statusMode = "error";
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: statusError })).toBeVisible();
  await expect(fileUpload).toBeDisabled();
  await expect(fileInput).toHaveCount(0);

  statusMode = "no scanner";
  let releaseHistory!: () => void;
  pendingHistory = new Promise<void>((resolve) => {
    releaseHistory = resolve;
  });
  try {
    await page.reload();
    await expect(fileUpload).toBeDisabled();
    await expect(fileInput).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "Paste text", exact: true })).toBeChecked();
    await expect(
      page.getByText(
        "File uploads are unavailable because this deployment has no file scanning configured. You can paste text instead.",
        { exact: true },
      ),
    ).toBeVisible();
  } finally {
    releaseHistory();
    pendingHistory = undefined;
  }
  await expect(page.getByLabel("Trusted source text")).toBeVisible();
  await page.getByLabel("Source name").fill("Fixture source");
  await page
    .getByLabel("Trusted source text")
    .fill(
      "This deterministic source contains enough grounded material to propose one question and a review draft.",
    );
  const sourceStarted = waitForCreationEvent(page, "creation_started", "source");
  await page.getByRole("button", { name: "Create review proposal" }).click();
  expect((await sourceStarted).status()).toBe(202);
  const proposal = page.getByRole("article").filter({ hasText: "Fixture source" });
  await expect(proposal.getByText("Ready to review", { exact: true })).toBeVisible();
  expect(sourcePayloads).toEqual([
    {
      sourceType: "pasted_text",
      sourceName: "Fixture source",
      text: "This deterministic source contains enough grounded material to propose one question and a review draft.",
      requestId: expect.stringMatching(authoringRequestId),
    },
  ]);
  const sourceCompleted = waitForCreationEvent(page, "creation_completed", "source");
  const apply = proposal.getByRole("button", { name: "Create unpublished review draft" });
  await apply.click();
  await expect(apply).toBeEnabled();
  await apply.click();
  expect((await sourceCompleted).status()).toBe(202);
  expect(applyPayloads[0]).toEqual({
    proposalHash: authoringDraftContentHash(readyJob.output),
    mutationId: expect.stringMatching(authoringRequestId),
  });
  expect(applyPayloads).toEqual([applyPayloads[0], applyPayloads[0]]);
  await expect(page).toHaveURL(new RegExp(`/quiz/${sourceQuizId}$`));
  await expect(page.getByLabel("Title")).toHaveValue("Source review draft");

  const importAccountResponse = await page.request.get(`${apiUrl}/v1/auth/me`);
  expect(importAccountResponse.status()).toBe(200);
  const importAccount = await importAccountResponse.json();
  const creationContext = {
    actorId: importAccount.creator.userId,
    workspaceId: importAccount.creator.workspaceId,
  };
  const importedRecordResponse = await page.request.get(`${apiUrl}/v1/quizzes/${importQuizId}`);
  expect(importedRecordResponse.status()).toBe(200);
  const importedRecord = await importedRecordResponse.json();
  const previewFingerprint = "a".repeat(64);
  const importValidation = {
    format: "bulk",
    importedCheckpoints: 1,
    errors: [],
    warnings: [],
  };
  const importEvents: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || new URL(request.url()).pathname !== "/v1/product-events")
      return;
    const { events } = request.postDataJSON() as {
      events?: Array<{ name: string; dimensions?: { creationPath?: string } }>;
    };
    for (const event of events ?? [])
      if (event.dimensions?.creationPath === "import") importEvents.push(event.name);
  });
  let importPreviewPayload: Record<string, unknown> | null = null;
  let importPayload: Record<string, unknown> | null = null;
  await page.route("**/v1/quizzes/import/preview", async (route) => {
    importPreviewPayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      contentType: "application/json",
      json: {
        draft: {
          ...importedRecord.quiz.draft,
          questions: [
            {
              id: randomUUID(),
              type: "single_select",
              prompt: "Which action is safest?",
              purpose: "diagnostic",
              confidence: "off",
              delivery: "main",
              conceptKeys: [],
              linkedRecheckQuestionId: null,
              choices: [
                { id: randomUUID(), label: "Follow the complete procedure", isCorrect: true },
                { id: randomUUID(), label: "Take an undocumented shortcut", isCorrect: false },
              ],
              timeLimitSeconds: 20,
              basePoints: 1000,
              explanation: "",
              mediaId: null,
              mediaAlt: null,
            },
          ],
        },
        validation: importValidation,
        sourceDigest: "b".repeat(64),
        previewFingerprint,
        creationContext,
      },
      status: 200,
    });
  });
  await page.route("**/v1/quizzes/import/confirm", async (route) => {
    importPayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      contentType: "application/json",
      json: {
        quiz: { id: importQuizId, title: "Imported review draft" },
        validation: importValidation,
      },
      status: 201,
    });
  });
  await page.goto("/create#import");
  await page.getByLabel("Import format").selectOption("bulk");
  await page.getByLabel("New Round title (optional)").fill("Imported review draft");
  const bulkContent =
    "Which action is safest?\n* Follow the complete procedure\n- Take an undocumented shortcut";
  const importSourcePayload = {
    format: "bulk",
    data: bulkContent,
    encoding: "text",
    title: "Imported review draft",
  };
  await page.getByLabel("Import content").fill(bulkContent);
  await page.getByRole("button", { name: "Preview import", exact: true }).click();
  await expect(
    page.getByText("Preview only. No draft has been created.", { exact: true }),
  ).toBeVisible();
  expect(importPayload).toBeNull();
  expect(importEvents).toEqual([]);
  expect(importPreviewPayload).toEqual(importSourcePayload);
  const importStarted = waitForCreationEvent(page, "creation_started", "import");
  const importCompleted = waitForCreationEvent(page, "creation_completed", "import");
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  expect((await importStarted).status()).toBe(202);
  expect((await importCompleted).status()).toBe(202);
  expect(importPayload).toEqual({
    ...importSourcePayload,
    previewFingerprint,
    creationContext,
    idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  await expect(page).toHaveURL(new RegExp(`/quiz/${importQuizId}$`));
  await expect(page.getByLabel("Title")).toHaveValue("Imported review draft");
});

test("@mobile beta creation remains usable at 390 by 844", async ({ page }) => {
  await signIn(page, betaEmail);
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await page.goto("/create");
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  await page
    .locator("summary")
    .filter({ hasText: /^More formats$/ })
    .click();
  await page.getByRole("link", { name: /^Custom Round/ }).click();
  await expect(page.getByRole("tab", { name: "Blank", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const heading = page.getByRole("heading", { name: "Start a blank Round" });
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toBeInViewport();
  const title = page.getByLabel("Round title (optional for now)", { exact: true });
  await title.scrollIntoViewIfNeeded();
  await expect(title).toBeInViewport();
  const create = page.getByRole("button", { name: "Create Round and write question" });
  await create.scrollIntoViewIfNeeded();
  await expect(create).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
