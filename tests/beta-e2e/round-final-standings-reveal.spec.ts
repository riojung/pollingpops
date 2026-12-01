import { randomUUID } from "node:crypto";
import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { currentRoundClientCapabilities } from "../../packages/contracts/src/round-protocol";
import { clickHostCommand } from "./host-controls";
import { tabTo } from "./option-b-accessibility-support";
import { e01ApiUrl as apiUrl } from "./presentation-e01-support";
import { joinBetaRound } from "./round-join";
import { signInBeta } from "./sign-in";

const title = "Round final standings reveal";
const prompt = "Which example shows a renewable resource?";
const correctAnswer = "Sunlight";
const incorrectAnswer = "Coal";
const winner = "Prairie Learner";
const runnerUp = "River Learner";

test.use({ reducedMotion: "reduce" });

async function createRound(host: Page) {
  await signInBeta(host);
  const created = await host.request.post(`${apiUrl}/v1/quizzes`, { data: { title } });
  expect(created.status()).toBe(201);
  const quizId = (await created.json()).quiz.id as string;
  const drafted = await host.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: {
      title,
      experiencePreset: { id: "spark", version: 1 },
      questions: [
        {
          id: randomUUID(),
          type: "single_select",
          purpose: "diagnostic",
          confidence: "off",
          prompt,
          choices: [
            { id: randomUUID(), label: correctAnswer, isCorrect: true },
            { id: randomUUID(), label: incorrectAnswer, isCorrect: false },
          ],
          timeLimitSeconds: 120,
          basePoints: 1_000,
          explanation: "Sunlight is naturally replenished.",
          mediaId: null,
          mediaAlt: null,
        },
      ],
    },
  });
  expect(drafted.ok()).toBe(true);
  const published = await host.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, { data: {} });
  expect(published.ok()).toBe(true);
  const hosted = await host.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      clientCapabilities: currentRoundClientCapabilities(),
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "leaderboard",
        allowLateJoin: true,
        nicknamePolicy: "custom",
      },
    },
  });
  expect(hosted.status()).toBe(201);
  const { sessionId, code, hostToken } = (await hosted.json()) as {
    sessionId: string;
    code: string;
    hostToken: string;
  };
  await host.evaluate(
    ({ sessionId, hostToken }) => {
      sessionStorage.setItem(`openround:host:${sessionId}`, hostToken);
    },
    { sessionId, hostToken },
  );
  await host.goto(`/host/${sessionId}`);
  await expect(host.getByTestId("host-session")).toHaveAttribute("data-phase", "lobby");
  return { sessionId, code };
}

function displayPreferences(presenter: Page) {
  return presenter.getByText("Display & sound", { exact: true });
}

function holdStandings(presenter: Page) {
  return presenter.getByRole("checkbox", { name: "Hold final standings", exact: true });
}

async function expectFinalPodium(presenter: Page) {
  const dashboard = presenter.getByTestId("competition-dashboard");
  await expect(
    dashboard.getByRole("heading", { name: "Final standings", exact: true }),
  ).toBeVisible();
  const podium = dashboard.getByTestId("competition-podium");
  await expect(podium).toBeVisible();
  await expect(podium.locator('[data-rank="1"]')).toContainText(winner);
  await expect(podium.locator('[data-rank="1"]')).toContainText("1,000");
  await expect(podium.locator('[data-rank="2"]')).toContainText(runnerUp);
}

for (const suffix of ["", " @mobile"]) {
  test(`Round Presenter can hold final standings through reload and reveal while disconnected${suffix}`, async ({
    page: host,
    browser,
    baseURL,
  }) => {
    // Sequential joins can wait for the shared beta fixture's join rate window.
    test.setTimeout(150_000);
    const { sessionId, code } = await createRound(host);
    const audience = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    try {
      const first = await audience.newPage();
      const second = await audience.newPage();
      for (const [participant, nickname] of [
        [first, winner],
        [second, runnerUp],
      ] as const) {
        await participant.goto(`/join?code=${code}`);
        await participant.getByRole("textbox", { name: /^Nickname/ }).fill(nickname);
        await joinBetaRound(participant);
        await expect(participant.getByText("You are in", { exact: true })).toBeVisible();
      }

      const popup = host.waitForEvent("popup");
      await host.getByRole("button", { name: "Presenter view", exact: true }).click();
      const held = await popup;
      await expect(held.getByRole("heading", { name: "2 ready", exact: true })).toBeVisible();
      await displayPreferences(held).click();
      await expect(holdStandings(held)).toBeVisible();
      await expect(holdStandings(held)).not.toBeChecked();
      await holdStandings(held).check();
      await displayPreferences(held).click();

      // Open a separate tab with the same presenter credential and browser context.
      const credential = await held.evaluate(
        (id) => sessionStorage.getItem(`openround:presenter:${id}`),
        sessionId,
      );
      expect(credential).toBeTruthy();
      const automatic = await host.context().newPage();
      await automatic.goto(`/present/${sessionId}#credential=${encodeURIComponent(credential!)}`);
      await expect(automatic.getByRole("heading", { name: "2 ready", exact: true })).toBeVisible();
      await displayPreferences(automatic).click();
      await expect(holdStandings(automatic)).toBeVisible();
      await expect(holdStandings(automatic)).not.toBeChecked();
      await displayPreferences(automatic).click();

      await clickHostCommand(host, "Start round");
      for (const [participant, answer] of [
        [first, correctAnswer],
        [second, incorrectAnswer],
      ] as const) {
        await participant
          .getByTestId("participant-task")
          .getByRole("button", { name: answer, exact: true })
          .click();
        await expect(
          participant.getByText("Answer received and saved.", { exact: true }),
        ).toBeVisible();
      }
      await clickHostCommand(host, "Lock answers");
      await expect(host.getByTestId("host-session")).toHaveAttribute(
        "data-phase",
        "question_locked",
      );
      await clickHostCommand(host, "Reveal answer");
      await expect(held.getByTestId("competition-dashboard")).toHaveAttribute(
        "data-status",
        "live",
      );
      await displayPreferences(held).click();
      await expect(holdStandings(held)).toBeChecked();
      await displayPreferences(held).click();
      await clickHostCommand(host, "Finish round");
      await expect(host.getByTestId("host-session")).toHaveAttribute("data-phase", "finished");

      const main = held.getByRole("main");
      const reveal = main.getByRole("button", { name: "Reveal final standings", exact: true });
      const finalHeading = main.getByRole("heading", { name: "Final standings", exact: true });
      async function expectHeldStandings() {
        await expect(reveal).toBeVisible();
        await expect(
          main.getByRole("heading", { name: "Round complete", exact: true }),
        ).toBeVisible();
        await expect(main.getByTestId("competition-dashboard")).toHaveCount(0);
        await expect(main.getByText(winner, { exact: true })).toHaveCount(0);
        await expect(main.getByText(runnerUp, { exact: true })).toHaveCount(0);
      }

      await expectHeldStandings();
      await expectFinalPodium(automatic);
      await expect(first.getByText("Your final score is 1,000.", { exact: true })).toBeVisible();

      let presenterSocket: WebSocketRoute | undefined;
      let blockPresenterReconnect = false;
      await held.routeWebSocket(/\/socket\.io\//, async (socket) => {
        if (blockPresenterReconnect) {
          await socket.close();
          return;
        }
        presenterSocket = socket;
        socket.connectToServer();
      });
      await held.reload();
      await expectHeldStandings();
      const recognizeTeam = held.getByRole("button", { name: "Recognize a team", exact: true });
      await expect(recognizeTeam).toBeVisible();
      if (!presenterSocket) throw new Error("The held Presenter did not open a routed WebSocket.");
      blockPresenterReconnect = true;
      await presenterSocket.close();
      await expect(recognizeTeam).toHaveCount(0);
      await expectHeldStandings();

      await held.bringToFront();
      await tabTo(held, reveal);
      await held.keyboard.press("Enter");
      await expectFinalPodium(held);
      await expect(finalHeading).toBeFocused();
      await expect(main.getByTestId("competition-dashboard")).toHaveAttribute("data-motion", "off");
      await expect(main.getByTestId("competition-celebration")).toHaveCount(0);

      blockPresenterReconnect = false;
      await expect(recognizeTeam).toBeVisible();
      await expectFinalPodium(held);

      await held.reload();
      await expectFinalPodium(held);
      await expect(reveal).toHaveCount(0);
    } finally {
      await audience.close();
    }
  });
}
