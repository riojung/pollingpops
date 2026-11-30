import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { SessionSnapshot } from "../../packages/contracts/src/index";
import { currentRoundClientCapabilities } from "../../packages/contracts/src/round-protocol";
import { clickHostCommand } from "./host-controls";
import {
  expectDocumentReflow,
  expectVisibleKeyboardFocus,
  tabTo,
} from "./option-b-accessibility-support";
import { joinBetaParticipant } from "./round-join";
import { signInBeta } from "./sign-in";

const apiUrl = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
const title = "Round result chart views";
const clientCapabilities = currentRoundClientCapabilities();

type ChartView = "bars" | "donut" | "table";
type ResultRows = ReadonlyArray<readonly [choice: string, count: number, share: string]>;

function distribution(page: Page) {
  return page.getByRole("region", { name: "Post-lock response distribution", exact: true });
}

function chartView(page: Page) {
  return page.getByRole("combobox", { name: "Chart view", exact: true });
}

async function expectDistribution(page: Page, view: ChartView, rows: ResultRows) {
  const results = distribution(page);
  await expect(chartView(page)).toHaveValue(view);
  await expect(results.getByText("5 respondents", { exact: true })).toBeVisible();
  const counts = results.getByRole("table", { name: "Response counts and shares", exact: true });
  await expect(counts).toBeVisible();
  await expect(counts.getByRole("columnheader")).toHaveText([
    "Choice",
    "Responses",
    "Share of responses",
  ]);
  await expect(counts.getByRole("rowheader")).toHaveText(rows.map(([label]) => label));
  await expect(counts.getByRole("cell")).toHaveText(
    rows.flatMap(([, count, share]) => [String(count), share]),
  );
  await expect(results.locator(".distribution-track")).toHaveCount(view === "bars" ? 3 : 0);
  const donut = results.locator('[data-result-chart="donut"]');
  if (view === "donut") {
    await expect(donut).toBeVisible();
    await expect(donut).toHaveAttribute("aria-hidden", "true");
  } else {
    await expect(donut).toHaveCount(0);
  }
}

async function expectNoDistribution(page: Page) {
  await expect(distribution(page)).toHaveCount(0);
  await expect(chartView(page)).toHaveCount(0);
}

test.use({ reducedMotion: "reduce" });

test("Round host and presenter switch eligible single-choice charts independently", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  await signInBeta(page);
  const items = [
    {
      type: "single_select",
      prompt: "Which answer describes the next step?",
      labels: ["Try it", "Ask for help", "Read the full explanation before practising"],
    },
    {
      type: "poll",
      prompt: "Which activity should we do next?",
      labels: ["Review", "Practise", "Discuss how the examples differ from each other"],
    },
    {
      type: "poll",
      prompt: "Which topic would you revisit?",
      labels: ["Habits", "Priorities", "Ideas"],
    },
  ] as const;
  const questions = items.map(({ type, prompt, labels }) => ({
    id: randomUUID(),
    type,
    prompt,
    choices: labels.map((label, index) => ({
      id: randomUUID(),
      label,
      isCorrect: type === "single_select" && index === 0,
    })),
    ...(type === "single_select"
      ? { purpose: "diagnostic", basePoints: 100 }
      : { purpose: "opinion", basePoints: 0, maxSelections: 1 }),
    confidence: "off",
    timeLimitSeconds: 300,
    explanation: "",
    mediaId: null,
    mediaAlt: null,
  }));
  const created = await page.request.post(`${apiUrl}/v1/quizzes`, { data: { title } });
  expect(created.status()).toBe(201);
  const quizId = (await created.json()).quiz.id as string;
  const edited = await page.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: { title, description: "", questions },
  });
  expect(edited.ok()).toBe(true);
  const published = await page.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, { data: {} });
  expect(published.ok()).toBe(true);

  const launched = await page.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      clientCapabilities,
      settings: {
        audienceLimit: 20,
        timeMode: "flex",
        scoringMode: "accuracy",
        resultVisibility: "private",
        allowLateJoin: true,
        nicknamePolicy: "custom",
      },
    },
  });
  expect(launched.status()).toBe(201);
  const { sessionId, code, hostToken } = (await launched.json()) as {
    sessionId: string;
    code: string;
    hostToken: string;
  };
  const sessionUrl = `${apiUrl}/v1/sessions/${sessionId}`;
  await page.evaluate(
    ({ sessionId, hostToken }) => {
      sessionStorage.setItem(`openround:host:${sessionId}`, hostToken);
    },
    { sessionId, hostToken },
  );
  await page.goto(`/host/${sessionId}`);
  const host = page.getByTestId("host-session");
  await expect(host).toHaveAttribute("data-phase", "lobby");

  const participantTokens: string[] = [];
  for (let index = 0; index < 5; index++) {
    const response = await joinBetaParticipant(request, apiUrl, {
      code,
      nickname: `Chart guest ${index + 1}`,
      clientCapabilities,
    });
    expect(response.status()).toBe(201);
    participantTokens.push((await response.json()).participantToken);
  }

  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Presenter view", exact: true }).click();
  const presenter = await popup;
  const presenterStatus = presenter.locator('main > p[aria-live="polite"]');
  await expect(presenter.getByRole("heading", { name: "5 ready", exact: true })).toBeVisible();
  await expectNoDistribution(page);
  await expectNoDistribution(presenter);

  const openCheckpoint = async (command: "Start round" | "Next question", index: number) => {
    const question = questions[index]!;
    await clickHostCommand(page, command);
    await expect(host).toHaveAttribute("data-phase", "question_open");
    await expect(
      presenter.getByRole("heading", { name: question.prompt, exact: true }),
    ).toBeVisible();
    return question;
  };
  const submitResponses = async (question: (typeof questions)[number], selections: number[]) => {
    const response = await page.request.get(`${sessionUrl}/snapshot?role=host`, {
      headers: { authorization: `Bearer ${hostToken}` },
    });
    expect(response.ok()).toBe(true);
    const { snapshot } = (await response.json()) as { snapshot: SessionSnapshot };
    expect(snapshot.question?.prompt).toBe(question.prompt);
    expect(snapshot.phase).toBe("question_open");
    expect(snapshot.roundId).toBeTruthy();
    for (const [index, selection] of selections.entries()) {
      const answer = await request.post(`${sessionUrl}/answers`, {
        headers: { authorization: `Bearer ${participantTokens[index]}` },
        data: {
          roundId: snapshot.roundId,
          response: {
            kind: question.type === "poll" ? "poll" : "choice",
            choiceIds: [question.choices[selection]!.id],
          },
          idempotencyKey: randomUUID(),
          clientCapabilities,
        },
      });
      expect(answer.ok()).toBe(true);
      expect(await answer.json()).toMatchObject({ accepted: true });
    }
    const room = page.getByRole("region", { name: "Room readiness", exact: true });
    const answered = room.getByText("answered", { exact: true }).locator("..");
    await expect(answered.getByText(String(selections.length), { exact: true })).toBeVisible();
  };
  const lock = async () => {
    await clickHostCommand(page, "Lock answers");
    await expect(host).toHaveAttribute("data-phase", "question_locked");
    await expect(presenterStatus).toHaveText("Round status: question locked");
  };

  const first = await openCheckpoint("Start round", 0);
  await submitResponses(first, [0, 0, 0, 1, 1]);
  await expectNoDistribution(page);
  await expectNoDistribution(presenter);
  await lock();
  const firstRows = [
    [items[0].labels[0], 3, "60%"],
    [items[0].labels[1], 2, "40%"],
    [items[0].labels[2], 0, "0%"],
  ] as const;
  await expectDistribution(page, "bars", firstRows);
  await expectDistribution(presenter, "bars", firstRows);

  await page.bringToFront();
  const hostView = chartView(page);
  await tabTo(page, hostView);
  await expectVisibleKeyboardFocus(hostView);
  await hostView.selectOption("donut");
  await expectDistribution(page, "donut", firstRows);
  await expect(hostView).toBeFocused();
  await expectDistribution(presenter, "bars", firstRows);

  await presenter.emulateMedia({ forcedColors: "active" });
  const results = distribution(presenter);
  const track = results.locator(".distribution-track").first();
  const fill = track.locator("span");
  await expect(track).toHaveCSS("forced-color-adjust", "none");
  await expect(fill).toBeVisible();
  const trackColor = await track.evaluate((node) => getComputedStyle(node).backgroundColor);
  await expect(fill).not.toHaveCSS("background-color", trackColor);
  await chartView(presenter).selectOption("donut");
  await expectDistribution(presenter, "donut", firstRows);
  const donut = results.locator('[data-result-chart="donut"]');
  await expect(donut).toHaveCSS("forced-color-adjust", "none");
  await expect(donut.locator("[data-choice-index]")).toHaveCount(2);
  const stripedArc = donut.locator('[data-choice-index="2"]');
  await expect(stripedArc).toHaveCSS("mask-image", /conic-gradient/);
  await expect(stripedArc).toHaveCSS("background-image", /repeating-linear-gradient/);
  const pattern = await stripedArc.evaluate((node) => getComputedStyle(node).backgroundImage);
  const swatch = results.getByRole("table").locator('[data-choice-index="2"]');
  await expect(swatch).toHaveCSS("background-image", pattern);
  await chartView(presenter).selectOption("table");
  await expectDistribution(presenter, "table", firstRows);
  await presenter.emulateMedia({ forcedColors: "none" });

  await hostView.selectOption("table");
  await expectDistribution(page, "table", firstRows);
  await chartView(presenter).selectOption("donut");
  await expectDistribution(presenter, "donut", firstRows);
  await expectDistribution(page, "table", firstRows);

  await clickHostCommand(page, "Reveal answer");
  const second = await openCheckpoint("Next question", 1);
  await submitResponses(second, [0, 1, 1, 1, 1]);
  await expectNoDistribution(page);
  await expectNoDistribution(presenter);
  await lock();
  const secondRows = [
    [items[1].labels[0], 1, "20%"],
    [items[1].labels[1], 4, "80%"],
    [items[1].labels[2], 0, "0%"],
  ] as const;
  await expectDistribution(page, "table", secondRows);
  await expectDistribution(presenter, "donut", secondRows);
  for (const surface of [page, presenter]) {
    await surface.setViewportSize({ width: 390, height: 844 });
    await surface.emulateMedia({ colorScheme: "dark" });
    await expect(surface.locator("html")).toHaveAttribute("data-color-mode", "dark");
    await expectDocumentReflow(surface);
  }

  await clickHostCommand(page, "Reveal answer");
  const third = await openCheckpoint("Next question", 2);
  await submitResponses(third, [0, 0, 1, 1]);
  await lock();
  await expectNoDistribution(page);
  await expectNoDistribution(presenter);
  await clickHostCommand(page, "Reveal answer");
  await clickHostCommand(page, "Finish round");
  await expect(host).toHaveAttribute("data-phase", "finished");
});
