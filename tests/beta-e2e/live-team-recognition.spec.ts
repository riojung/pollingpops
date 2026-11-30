import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { PresentationStagePassResponse } from "../../packages/contracts/src/index.ts";
import { currentRoundClientCapabilities } from "../../packages/contracts/src/round-protocol";
import { clickHostCommand } from "./host-controls";
import { observeLiveEffects } from "./live-effects-observer";
import { expectVisibleKeyboardFocus, tabTo } from "./option-b-accessibility-support";
import { createE01Deck, e01ApiUrl as apiUrl, e01Slide } from "./presentation-e01-support";
import { joinBetaRound } from "./round-join";
import { signInBeta } from "./sign-in";

const roundPrompt = "Which step helps everyone contribute?";
const roundTeam = "Maple Workshop";
const stageTeam = "Prairie Makers";
const anotherTeam = "River Studio";
const reasons = [
  "Working together",
  "Explaining their thinking",
  "Sticking with a challenge",
  "Helping others participate",
];

test.use({ reducedMotion: "reduce" });

function launcher(surface: Page, includeHidden = false) {
  return surface.getByRole("button", { name: "Recognize a team", exact: true, includeHidden });
}

function recognition(surface: Page) {
  return surface.getByRole("dialog", { name: "Team recognition", exact: true });
}

async function createRound(page: Page) {
  const title = "Round team recognition";
  const created = await page.request.post(`${apiUrl}/v1/quizzes`, { data: { title } });
  expect(created.status()).toBe(201);
  const quizId = (await created.json()).quiz.id as string;
  const drafted = await page.request.patch(`${apiUrl}/v1/quizzes/${quizId}`, {
    data: {
      title,
      experiencePreset: { id: "spark", version: 1 },
      questions: [
        {
          id: randomUUID(),
          type: "single_select",
          prompt: roundPrompt,
          choices: [
            { id: randomUUID(), label: "Share the floor", isCorrect: true },
            { id: randomUUID(), label: "Pick one speaker", isCorrect: false },
          ],
          timeLimitSeconds: 120,
          basePoints: 100,
          explanation: "Sharing the floor makes room for more voices.",
          mediaId: null,
          mediaAlt: null,
        },
      ],
    },
  });
  expect(drafted.ok()).toBe(true);
  const published = await page.request.post(`${apiUrl}/v1/quizzes/${quizId}/publish`, { data: {} });
  expect(published.ok()).toBe(true);
  const hosted = await page.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId,
      clientCapabilities: currentRoundClientCapabilities(),
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "private",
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
  await page.evaluate(({ id, token }) => sessionStorage.setItem(`openround:host:${id}`, token), {
    id: sessionId,
    token: hostToken,
  });
  await page.goto(`/host/${sessionId}`);
  return { sessionId, code };
}

async function openEmbedRoute(page: Page, presenter: Page, sessionId: string) {
  const credential = await presenter.evaluate(
    (id) => sessionStorage.getItem(`openround:presenter:${id}`),
    sessionId,
  );
  expect(credential).toBeTruthy();
  // An embed URL opened directly in a tab stays excluded from local finale controls.
  await page.goto(
    `/embed/present/${sessionId}/recognition_fixture_policy#credential=${encodeURIComponent(credential!)}`,
  );
}

test("only the dedicated Round Presenter can recognize a team after the Round finishes", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await signInBeta(page);
  const { sessionId, code } = await createRound(page);
  const host = page.getByTestId("host-session");
  await expect(host).toHaveAttribute("data-phase", "lobby");

  const guestContext = await browser.newContext({ baseURL });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(`/join?code=${code}`);
    await joinBetaRound(guest);
    await expect(guest.getByText("You are in", { exact: true })).toBeVisible();

    const staffUrl = `${apiUrl}/v1/sessions/${sessionId}/staff`;
    const staffCreation = page.waitForResponse(
      (response) => response.url() === staffUrl && response.request().method() === "POST",
    );
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Presenter view", exact: true }).click();
    const presenter = await popup;
    const created = await staffCreation;
    expect(created.status()).toBe(201);
    const { credential } = (await created.json()) as { credential: { id: string } };
    await expect(presenter.getByRole("heading", { name: "1 ready", exact: true })).toBeVisible();
    const effects = await observeLiveEffects(presenter);
    await presenter.emulateMedia({ reducedMotion: "no-preference" });
    await presenter.reload();
    await expect(presenter.getByRole("heading", { name: "1 ready", exact: true })).toBeVisible();
    await expect(launcher(presenter, true)).toHaveCount(0);

    await clickHostCommand(page, "Start round");
    await expect(presenter.getByRole("heading", { name: roundPrompt, exact: true })).toBeVisible();
    await expect(launcher(presenter, true)).toHaveCount(0);
    await clickHostCommand(page, "Lock answers");
    await expect(host).toHaveAttribute("data-phase", "question_locked");
    await clickHostCommand(page, "Reveal answer");
    await expect(presenter.locator('main > p[aria-live="polite"]')).toContainText(
      "question reveal",
    );
    await expect(launcher(presenter, true)).toHaveCount(0);
    await clickHostCommand(page, "Finish round");
    await expect(host).toHaveAttribute("data-phase", "finished");
    await expect(guest.getByRole("heading", { name: "Thanks for taking part." })).toBeVisible();

    const launch = launcher(presenter);
    const dialog = recognition(presenter);
    const closePresenter = presenter.getByRole("button", { name: "Close presenter", exact: true });
    await expect(launch).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(await effects.animations("team-recognition")).toBe(0);
    await expect(launcher(page, true)).toHaveCount(0);
    await expect(launcher(guest, true)).toHaveCount(0);

    const preferences = presenter.getByText("Display & sound", { exact: true });
    const highContrast = presenter.getByRole("checkbox", { name: "High contrast", exact: true });
    await presenter.bringToFront();
    await tabTo(presenter, launch);
    await expectVisibleKeyboardFocus(launch);
    await preferences.click();
    await highContrast.check();
    await expect(presenter.locator("html")).toHaveAttribute("data-openround-contrast", "high");
    await preferences.click();
    await closePresenter.focus();
    await tabTo(presenter, launch);
    await expectVisibleKeyboardFocus(launch);
    await preferences.click();
    await highContrast.uncheck();
    await preferences.click();

    await launch.click();
    const name = dialog.getByRole("textbox", { name: "Team name", exact: true });
    const reason = dialog.getByRole("combobox", { name: "Recognize them for", exact: true });
    for (const label of reasons)
      await expect(reason.getByRole("option", { name: label, exact: true })).toHaveCount(1);
    await name.fill(`  ${roundTeam}  `);
    await reason.selectOption({ label: "Working together" });
    await dialog.getByRole("button", { name: "Show recognition", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: roundTeam, exact: true })).toBeVisible();
    await expect(dialog.getByText("Working together", { exact: true })).toBeVisible();
    await expect.poll(() => effects.animations("team-recognition")).toBe(1);

    const embed = await page.context().newPage();
    await openEmbedRoute(embed, presenter, sessionId);
    await expect(embed.getByText("The live round is complete.", { exact: true })).toBeAttached();
    await expect(launcher(embed, true)).toHaveCount(0);
    await expect(embed.getByText(roundTeam, { exact: true })).toHaveCount(0);
    await expect(page.getByText(roundTeam, { exact: true })).toHaveCount(0);
    await guest.reload();
    await expect(guest.getByRole("heading", { name: "Thanks for taking part." })).toBeVisible();
    await expect(guest.getByText(roundTeam, { exact: true })).toHaveCount(0);

    await dialog.getByRole("button", { name: "Close recognition", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(launch).toBeFocused();

    await presenter.bringToFront();
    await launch.click();
    await expect(name).toBeFocused();
    const revoked = await page.request.delete(`${staffUrl}/${credential.id}`);
    expect(revoked.status()).toBe(204);
    await expect(launcher(presenter, true)).toHaveCount(0);
    await expect(dialog).toBeHidden();
    await expect(closePresenter).toBeFocused();
  } finally {
    await guestContext.close();
  }
});

test("Presentation Stage recognition stays local and Escape preserves slide-only view", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await signInBeta(page);
  const firstSlide = "Decide what to try next";
  const deck = await createE01Deck(page, [e01Slide(firstSlide)]);
  const published = await page.request.post(`${apiUrl}/v1/presentations/${deck.id}/publish`, {
    data: { expectedDraftRevision: deck.draftRevision },
  });
  expect(published.status()).toBe(200);
  const created = await page.request.post(`${apiUrl}/v1/presentation-sessions`, {
    data: { presentationId: deck.id },
  });
  expect(created.status()).toBe(201);
  const { snapshot, controlToken } = await created.json();
  const path = `/presentation-session/${snapshot.sessionId}`;
  await page.evaluate(
    ({ id, token }) => sessionStorage.setItem(`openround:presentation-host:${id}`, token),
    { id: snapshot.sessionId, token: controlToken },
  );
  await page.goto(`${path}/host`);
  const passResponse = await page.request.post(
    `${apiUrl}/v1/presentation-sessions/${snapshot.sessionId}/stage-pass`,
  );
  expect(passResponse.status()).toBe(201);
  const { stageToken } = (await passResponse.json()) as PresentationStagePassResponse;

  const audience = await browser.newContext({ baseURL, reducedMotion: "reduce" });
  try {
    const guest = await audience.newPage();
    await guest.goto(`/join?code=${snapshot.code}`);
    await guest.getByLabel("Nickname", { exact: true }).fill("Presentation guest");
    await guest.getByRole("button", { name: "Join presentation", exact: true }).click();
    await expect(guest.getByText("You’re in", { exact: true })).toBeVisible();

    const stage = await audience.newPage();
    const effects = await observeLiveEffects(stage);
    const writes: string[] = [];
    stage.on("request", (request) => {
      if (
        new URL(request.url()).pathname.startsWith(
          `/v1/presentation-sessions/${snapshot.sessionId}`,
        ) &&
        !["GET", "HEAD", "OPTIONS"].includes(request.method())
      ) {
        writes.push(request.method());
      }
    });
    await stage.goto(`${path}/stage#pass=${encodeURIComponent(stageToken)}`);
    await expect(stage.getByRole("region", { name: "Join this Presentation" })).toBeVisible();
    await expect(launcher(stage, true)).toHaveCount(0);
    await stage.getByRole("button", { name: "Slide-only view", exact: true }).click();
    const screen = stage.locator("[data-audience-stage]");
    await expect(screen).toHaveAttribute("data-stage-focus", "true");

    await page.getByRole("button", { name: "Start Presentation", exact: true }).click();
    await expect(stage.getByText(firstSlide, { exact: true })).toBeVisible();
    await expect(launcher(stage, true)).toHaveCount(0);
    await page.getByRole("button", { name: "Finish Presentation", exact: true }).click();
    await expect(stage.getByRole("heading", { name: "Presentation complete" })).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Thanks for participating" })).toBeVisible();
    await expect(launcher(page, true)).toHaveCount(0);
    await expect(launcher(guest, true)).toHaveCount(0);

    const launch = launcher(stage);
    const dialog = recognition(stage);
    const name = dialog.getByRole("textbox", { name: "Team name", exact: true });
    const reason = dialog.getByRole("combobox", { name: "Recognize them for", exact: true });
    const show = dialog.getByRole("button", { name: "Show recognition", exact: true });
    await expect(dialog).toBeHidden();
    await launch.click();
    await expect(name).toBeFocused();
    await stage.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(screen).toHaveAttribute("data-stage-focus", "true");
    await expect(launch).toBeFocused();

    await launch.click();
    await name.fill(stageTeam);
    await reason.selectOption({ label: "Helping others participate" });
    await show.click();
    const team = dialog.getByRole("heading", { name: stageTeam, exact: true });
    await expect(team).toBeFocused();
    await expect(dialog.getByText("Helping others participate", { exact: true })).toBeVisible();
    expect(await effects.animations("team-recognition")).toBe(0);
    await stage.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(screen).toHaveAttribute("data-stage-focus", "true");
    await expect(launch).toBeFocused();

    await launch.click();
    await name.fill(stageTeam);
    await reason.selectOption({ label: "Helping others participate" });
    await show.click();
    await dialog.getByRole("button", { name: "Recognize another team", exact: true }).click();
    await expect(name).toBeFocused();
    await expect(name).toBeEmpty();
    await name.fill(anotherTeam);
    await reason.selectOption({ label: "Sticking with a challenge" });
    await show.click();
    await expect(dialog.getByRole("heading", { name: anotherTeam, exact: true })).toBeVisible();
    await expect(dialog.getByText("Sticking with a challenge", { exact: true })).toBeVisible();
    expect(await effects.animations("team-recognition")).toBe(0);
    await expect(team).toHaveCount(0);
    await expect(guest.getByText(anotherTeam, { exact: true })).toHaveCount(0);

    const otherStage = await audience.newPage();
    await otherStage.goto(`${path}/stage#pass=${encodeURIComponent(stageToken)}`);
    await expect(launcher(otherStage)).toBeVisible();
    await expect(recognition(otherStage)).toBeHidden();
    await expect(otherStage.getByText(anotherTeam, { exact: true })).toHaveCount(0);

    await stage.reload();
    await expect(launch).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(stage.getByText(anotherTeam, { exact: true })).toHaveCount(0);
    await launch.click();
    await expect(name).toBeEmpty();
    expect(writes).toEqual([]);
  } finally {
    await audience.close();
  }
});
