import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signInCreator } from "../support/creator-auth";
import { testEmail } from "./test-email";

const apiUrl = "http://127.0.0.1:4100";

test("host spotlights published Q&A across a separate Round projector", async ({
  browser,
  page: host,
}, testInfo) => {
  await signInCreator(host, testEmail("round-spotlight", testInfo), {
    segment: "education",
    returnTo: "/dashboard",
  });
  const title = "Round Q&A spotlight";
  const prompt = "What can we check next?";
  const created = await host.request.post(`${apiUrl}/v1/quizzes`, { data: { title } });
  expect(created.status(), await created.text()).toBe(201);
  const quizId = (await created.json()).quiz.id as string;
  const saved = await host.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: {
      title,
      description: "",
      questions: [
        {
          id: randomUUID(),
          type: "single_select",
          prompt,
          choices: [
            { id: randomUUID(), label: "Try a new example", isCorrect: true },
            { id: randomUUID(), label: "Skip the check", isCorrect: false },
          ],
          timeLimitSeconds: 300,
          basePoints: 1_000,
          explanation: "Try a new example to check understanding.",
          mediaId: null,
          mediaAlt: null,
        },
      ],
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const published = await host.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, {
    data: {},
  });
  expect(published.ok(), await published.text()).toBe(true);
  const hosted = await host.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "private",
        allowLateJoin: true,
        nicknamePolicy: "custom",
      },
    },
  });
  expect(hosted.status(), await hosted.text()).toBe(201);
  const { sessionId, code, hostToken, snapshot } = (await hosted.json()) as {
    sessionId: string;
    code: string;
    hostToken: string;
    snapshot: { uxBeta: boolean };
  };
  const sessionApi = `${apiUrl}/v1/sessions/${sessionId}`;
  const display = await host.request.post(`${sessionApi}/staff`, {
    data: { role: "presenter", label: "Separate projector" },
  });
  expect(display.status(), await display.text()).toBe(201);
  const displayToken = (await display.json()).token as string;
  const joined = await host.request.post(`${apiUrl}/v1/sessions/join`, {
    data: { code, nickname: "Spotlight learner" },
  });
  expect(joined.status(), await joined.text()).toBe(201);
  const participantToken = (await joined.json()).participantToken as string;

  await host.evaluate(
    ({ sessionId, hostToken }) => {
      sessionStorage.setItem(`openround:host:${sessionId}`, hostToken);
    },
    { sessionId, hostToken },
  );
  await host.goto(`/host/${sessionId}`);
  await expect(host.locator(".live-shell")).toHaveAttribute(
    "data-ux-beta",
    String(snapshot.uxBeta),
  );
  await expect(host.getByTestId("host-session")).toHaveAttribute("data-phase", "lobby");

  const baseURL = new URL(host.url()).origin;
  const projectorContext = await browser.newContext({ baseURL, viewport: host.viewportSize()! });
  const participantContext = await browser.newContext({ baseURL });
  try {
    const projector = await projectorContext.newPage();
    const participant = await participantContext.newPage();
    let participantSpotlightEvents = 0;
    let participantAudienceReads = 0;
    participant.on("websocket", (socket) => {
      socket.on("framereceived", ({ payload }) => {
        const frame = payload.toString();
        if (
          frame.includes('["audience.event",') &&
          frame.includes('"type":"qna.spotlight.updated"')
        ) {
          participantSpotlightEvents += 1;
        }
      });
    });
    participant.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        request.method() === "GET" &&
        (path === `/v1/sessions/${sessionId}/qna/questions` ||
          path === `/v1/sessions/${sessionId}/interactions/sync`)
      ) {
        participantAudienceReads += 1;
      }
    });
    await participant.addInitScript(
      ({ sessionId, participantToken }) => {
        sessionStorage.setItem(`openround:participant:${sessionId}`, participantToken);
      },
      { sessionId, participantToken },
    );
    await Promise.all([
      projector.goto(`/present/${sessionId}#${new URLSearchParams({ credential: displayToken })}`),
      participant.goto(`/play/${sessionId}`),
    ]);
    await expect(projector.getByText("Join at this site", { exact: true })).toBeVisible();
    await host.getByRole("button", { name: "Start round", exact: true }).click();
    const projectorPrompt = projector.getByRole("heading", { name: prompt, exact: true });
    await expect(projectorPrompt).toBeVisible();
    await expect(participant.getByRole("heading", { name: prompt, exact: true })).toBeVisible();
    if (snapshot.uxBeta) {
      await host.getByRole("button", { name: "Audience", exact: true }).click();
      await host.getByRole("tab", { name: "Q&A", exact: true }).click();
    }

    const longQuestion =
      "How can I try this later? " +
      "We compared the first two examples and discussed what would change if we tried the same method independently. "
        .repeat(10)
        .slice(0, 970)
        .trimEnd();
    const replyQuestion = "What should I do after trying the example?";
    const questionTexts = ["Can we see another example?", longQuestion, replyQuestion];
    for (const body of questionTexts) {
      const asked = await participant.request.post(`${sessionApi}/qna/questions`, {
        headers: { authorization: `Bearer ${participantToken}` },
        data: { body },
      });
      expect(asked.status(), await asked.text()).toBe(201);
    }
    const [first, second, third] = questionTexts.map((hasText) =>
      host.locator(".qna-question", { hasText }),
    );
    const spotlight = projector.getByTestId("qna-projector-spotlight");
    const show = { name: "Show on projector", exact: true };
    for (const question of [first!, second!, third!]) {
      await expect(question.getByRole("button", { name: "Publish", exact: true })).toBeVisible();
      await expect(question.getByRole("button", show)).toHaveCount(0);
      await question.getByRole("button", { name: "Publish", exact: true }).click();
      await expect(question.getByRole("button", show)).toBeEnabled();
    }
    await expect(spotlight).toHaveCount(0);
    for (const hasText of questionTexts) {
      await expect(participant.locator(".qna-question", { hasText })).toContainText("Open");
    }
    const audienceReadsBeforeSpotlight = participantAudienceReads;

    const firstShow = first!.getByRole("button", show);
    await firstShow.focus();
    await firstShow.press("Enter");
    await expect(spotlight.getByRole("heading", { name: questionTexts[0] })).toBeVisible();
    await expect(first!.getByText("On projector", { exact: true })).toBeFocused();
    await expect(spotlight.getByText("Spotlight learner")).toHaveCount(0);
    await expect(projectorPrompt).toHaveCount(0);
    await expect(participant.getByRole("heading", { name: prompt, exact: true })).toBeVisible();
    await expect(participant.getByTestId("qna-projector-spotlight")).toHaveCount(0);
    expect(
      (await new AxeBuilder({ page: projector }).include(".presenter-spotlight").analyze())
        .violations,
    ).toEqual([]);
    await projector.reload();
    await expect(spotlight.getByRole("heading", { name: questionTexts[0] })).toBeVisible();

    await projector.setViewportSize({ width: 1440, height: 900 });
    await second!.getByRole("button", show).click();
    const longHeading = spotlight.getByRole("heading", { name: longQuestion, exact: true });
    await expect(longHeading).toBeVisible();
    await expect
      .poll(() =>
        longHeading.evaluate((heading) => {
          const bounds = heading.getBoundingClientRect();
          return (
            bounds.top >= 0 &&
            bounds.bottom <= window.innerHeight &&
            document.documentElement.scrollHeight <= window.innerHeight + 1
          );
        }),
      )
      .toBe(true);
    await projector.setViewportSize({ width: 390, height: 360 });
    await expect(longHeading).toHaveText(longQuestion);
    await expect
      .poll(() =>
        longHeading.evaluate(
          (heading) =>
            Number.parseFloat(getComputedStyle(heading).fontSize) >= 24 &&
            document.documentElement.scrollHeight > window.innerHeight,
        ),
      )
      .toBe(true);
    await projector.setViewportSize(host.viewportSize()!);
    await expect(spotlight.getByText(questionTexts[0]!)).toHaveCount(0);
    const hide = host.getByRole("button", { name: "Hide spotlight", exact: true });
    await hide.focus();
    await hide.press("Enter");
    await expect(spotlight).toHaveCount(0);
    await expect(projectorPrompt).toBeVisible();
    await expect(host.getByText("No question on projector", { exact: true })).toBeFocused();
    await expect.poll(() => participantSpotlightEvents).toBeGreaterThanOrEqual(3);
    expect(participantAudienceReads).toBe(audienceReadsBeforeSpotlight);

    await second!.getByRole("button", show).click();
    await expect(spotlight.getByRole("heading", { name: questionTexts[1] })).toBeVisible();
    await second!.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(spotlight).toHaveCount(0);
    await expect(projectorPrompt).toBeVisible();

    await third!.getByRole("button", show).click();
    await expect(
      spotlight.getByRole("heading", { name: replyQuestion, exact: true }),
    ).toBeVisible();
    await third!.getByLabel("Facilitator reply", { exact: true }).fill("Compare both approaches.");
    await third!.getByRole("button", { name: "Reply", exact: true }).click();
    await expect(spotlight).toHaveCount(0, { timeout: 3_000 });
    await expect(projectorPrompt).toBeVisible();

    await first!.getByRole("button", show).click();
    await expect(spotlight.getByRole("heading", { name: questionTexts[0] })).toBeVisible();
    if (snapshot.uxBeta) {
      await host.getByRole("button", { name: "Close audience tools", exact: true }).click();
    }
    for (const name of ["Lock answers", "Reveal answer", "Finish round"]) {
      await host.getByRole("button", { name, exact: true }).click();
    }
    await expect(host.getByTestId("host-session")).toHaveAttribute("data-phase", "finished");
    await expect(spotlight).toHaveCount(0);
    await expect(host.getByRole("button", show)).toHaveCount(0);
  } finally {
    await projectorContext.close();
    await participantContext.close();
  }
});
