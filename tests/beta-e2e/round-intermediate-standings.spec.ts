import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { SessionSnapshot } from "../../packages/contracts/src/index";
import { clickHostCommand } from "./host-controls";
import { e01ApiUrl as apiUrl } from "./presentation-e01-support";
import { joinBetaRound } from "./round-join";
import { signInBeta } from "./sign-in";

const title = "Round on-demand intermediate standings";
const leader = "Prairie Learner";
const runnerUp = "River Learner";
const checkpoints = [
  {
    prompt: "Which example shows a renewable resource?",
    correct: "Sunlight",
    incorrect: "Coal",
    explanation: "Sunlight is naturally replenished.",
  },
  {
    prompt: "What can a wind turbine generate?",
    correct: "Electricity",
    incorrect: "Natural gas",
    explanation: "A wind turbine converts wind energy into electricity.",
  },
  {
    prompt: "Which resource can a hydroelectric dam use to generate power?",
    correct: "Flowing water",
    incorrect: "Coal",
    explanation: "Flowing water turns the dam's turbines.",
  },
] as const;

test.use({ reducedMotion: "reduce" });

async function launchRound(host: Page) {
  await signInBeta(host);
  const created = await host.request.post(`${apiUrl}/v1/quizzes`, { data: { title } });
  expect(created.status()).toBe(201);
  const quizId = (await created.json()).quiz.id as string;
  const edited = await host.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: {
      title,
      questions: checkpoints.map(({ prompt, correct, incorrect, explanation }) => ({
        id: randomUUID(),
        type: "single_select",
        purpose: "diagnostic",
        confidence: "off",
        prompt,
        choices: [
          { id: randomUUID(), label: correct, isCorrect: true },
          { id: randomUUID(), label: incorrect, isCorrect: false },
        ],
        timeLimitSeconds: 300,
        basePoints: 1_000,
        explanation,
        mediaId: null,
        mediaAlt: null,
      })),
    },
  });
  expect(edited.ok()).toBe(true);
  const published = await host.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, { data: {} });
  expect(published.ok()).toBe(true);

  await host.goto(`/host/setup/${quizId}`);
  await host.getByText("Review settings", { exact: true }).click();
  const visibility = host.getByRole("combobox", { name: "Results during the round", exact: true });
  const timing = host.getByRole("combobox", { name: "Intermediate standings", exact: true });
  await expect(visibility).toHaveValue("private");
  await expect(timing).toHaveCount(0);
  await visibility.selectOption("leaderboard");
  await expect(timing.locator("option:checked")).toHaveText("Automatic");
  await timing.selectOption({ label: "On demand" });

  const launched = host.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/v1/sessions" && response.request().method() === "POST",
  );
  await host.getByRole("button", { name: "Create live session", exact: true }).click();
  const response = await launched;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({
    settings: { resultVisibility: "leaderboard_on_demand", scoringMode: "accuracy" },
  });
  const { code, snapshot } = (await response.json()) as { code: string; snapshot: SessionSnapshot };
  expect(snapshot.settings).toMatchObject({
    resultVisibility: "leaderboard",
    standingsTiming: "on_demand",
  });
  await expect(host.getByTestId("host-session")).toHaveAttribute("data-phase", "lobby");
  return code;
}

for (const suffix of ["", " @mobile"]) {
  test(`Round host releases intermediate standings for one checkpoint at a time${suffix}`, async ({
    page: host,
    browser,
    baseURL,
  }) => {
    // The shared fixture can require a join-rate window before the live questions.
    test.setTimeout(150_000);
    const code = await launchRound(host);
    const audience = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    try {
      const first = await audience.newPage();
      const second = await audience.newPage();
      for (const [participant, nickname] of [
        [first, leader],
        [second, runnerUp],
      ] as const) {
        await participant.goto(`/join?code=${code}`);
        await participant.getByRole("textbox", { name: /^Nickname/ }).fill(nickname);
        await joinBetaRound(participant);
        await expect(participant.getByText("You are in", { exact: true })).toBeVisible();
      }

      const popup = host.waitForEvent("popup");
      await host.getByRole("button", { name: "Presenter view", exact: true }).click();
      const presenter = await popup;
      await expect(presenter.getByRole("heading", { name: "2 ready", exact: true })).toBeVisible();
      const display = presenter.getByText("Display & sound", { exact: true });
      await display.click();
      await expect(presenter.getByRole("checkbox", { name: "Hold final standings" })).toBeVisible();
      await display.click();

      const hostRound = host.getByTestId("host-session");
      const hostStandings = host.getByTestId("competition-dashboard");
      const presenterStandings = presenter.getByTestId("competition-dashboard");
      const participantStandings = first.getByRole("tab", { name: "Standings", exact: true });
      const qnaTab = first.getByRole("tab", { name: "Q&A", exact: true });
      const qnaComposer = first.getByRole("textbox", { name: "Ask the facilitator", exact: true });
      const participantTask = first.getByTestId("participant-task");
      const showStandings = host
        .getByTestId("host-command-bar")
        .locator(".host-command-primary")
        .getByRole("button", { name: "Show standings", exact: true });

      for (const [index, checkpoint] of checkpoints.entries()) {
        await clickHostCommand(host, index === 0 ? "Start round" : "Next question");
        await expect(hostRound).toHaveAttribute("data-phase", "question_open");
        await expect(
          presenter.getByRole("heading", { name: checkpoint.prompt, exact: true }),
        ).toBeVisible();
        await expect(
          participantTask.getByRole("heading", { name: checkpoint.prompt, exact: true }),
        ).toBeVisible();
        await expect(presenterStandings).toHaveCount(0);
        await expect(participantStandings).toHaveCount(0);
        if (index === 1) await expect(qnaTab).toBeFocused();

        for (const [participant, answer] of [
          [first, checkpoint.correct],
          [second, index === 0 ? checkpoint.incorrect : checkpoint.correct],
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
        await expect(hostRound).toHaveAttribute("data-phase", "question_locked");
        await clickHostCommand(host, "Reveal answer");
        await expect(hostRound).toHaveAttribute("data-phase", "question_reveal");
        await expect(hostStandings).toHaveAttribute("data-status", "live");
        const leaders = hostStandings.getByRole("list", { name: "Current standings", exact: true });
        await expect(leaders.getByRole("listitem").filter({ hasText: leader })).toContainText(
          ((index + 1) * 1_000).toLocaleString("en-US"),
        );

        const explanation = presenter.getByText(checkpoint.explanation, { exact: true });
        await expect(explanation).toBeVisible();
        await expect(participantTask.getByText("Correct", { exact: true })).toBeVisible();
        await expect(presenterStandings).toHaveCount(0);
        await expect(participantStandings).toHaveCount(0);
        await expect(showStandings).toBeEnabled();

        if (index === 0) {
          await presenter.reload();
          await expect(explanation).toBeVisible();
          await expect(presenterStandings).toHaveCount(0);

          const initialDraft = "Is sunlight available everywhere?";
          const initialComposer = second.getByRole("textbox", {
            name: "Ask the facilitator",
            exact: true,
          });
          await initialComposer.fill(initialDraft);
          await showStandings.click();
          await expect(hostRound).toHaveAttribute("data-phase", "leaderboard");
          await expect(
            presenterStandings.getByRole("heading", { name: "Race to the top", exact: true }),
          ).toBeVisible();
          await expect(second.getByRole("tab", { name: "Standings", exact: true })).toBeVisible();
          await expect(initialComposer).toBeFocused();
          await expect(initialComposer).toHaveValue(initialDraft);
          await participantStandings.click();
          const ranking = first.getByRole("tabpanel", { name: "Standings", exact: true });
          await expect(ranking.getByRole("rowheader", { name: runnerUp })).toBeVisible();
          await participantStandings.focus();
        } else if (index === 1) {
          const draft = "How does a turbine convert motion into electricity?";
          await qnaComposer.fill(draft);
          await expect(qnaComposer).toBeFocused();
          await showStandings.click();
          await expect(hostRound).toHaveAttribute("data-phase", "leaderboard");
          await expect(participantStandings).toBeVisible();
          await expect(qnaTab).toHaveAttribute("aria-selected", "true");
          await expect(qnaComposer).toBeVisible();
          await expect(qnaComposer).toBeFocused();
          await expect(qnaComposer).toHaveValue(draft);
        }
      }

      await clickHostCommand(host, "Finish round");
      await expect(hostRound).toHaveAttribute("data-phase", "finished");
      await expect(
        presenterStandings.getByRole("heading", { name: "Final standings", exact: true }),
      ).toBeVisible();
      const podium = presenterStandings.getByTestId("competition-podium");
      await expect(podium.locator('[data-rank="1"]')).toContainText(leader);
      await expect(podium.locator('[data-rank="1"]')).toContainText("3,000");
      await expect(podium.locator('[data-rank="2"]')).toContainText(runnerUp);
      await expect(podium.locator('[data-rank="2"]')).toContainText("2,000");
      await expect(first.getByText("Your final score is 3,000.", { exact: true })).toBeVisible();
    } finally {
      await audience.close();
    }
  });
}
