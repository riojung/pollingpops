import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import type { PresentationStagePassResponse } from "../../packages/contracts/src/index.ts";
import { currentRoundClientCapabilities } from "../../packages/contracts/src/round-protocol";
import { createE01Deck, e01ApiUrl as apiUrl, e01Slide } from "./presentation-e01-support";
import { joinBetaRound } from "./round-join";
import { signInBeta } from "./sign-in";

const playing = { state: "running", loopStarts: 1 };
const stopped = { state: "closed", loopStarts: 1 };
const cuesReady = { state: "running", loopStarts: 0 };

type AudioFixtureWindow = Window & {
  readAudioContexts?: () => { state: AudioContextState; loopStarts: number }[];
};

async function observeAudio(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    const fixture = window as AudioFixtureWindow;
    if (fixture.readAudioContexts) return;
    const contexts: ObservedAudioContext[] = [];
    class ObservedAudioContext extends window.AudioContext {
      loopStarts = 0;

      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }

      override createBufferSource() {
        const buffer = super.createBufferSource();
        const start = buffer.start.bind(buffer);
        buffer.start = (...args) => {
          start(...args);
          if (buffer.loop) this.loopStarts++;
        };
        return buffer;
      }
    }
    window.AudioContext = ObservedAudioContext;
    fixture.readAudioContexts = () =>
      contexts.map(({ state, loopStarts }) => ({ state, loopStarts }));
  });
}

function audioContexts(page: Page) {
  return page.evaluate(() => (window as AudioFixtureWindow).readAudioContexts!());
}

function roomAudioButtons(scope: Page | Locator) {
  return scope.getByRole("button", { name: /^(Play|Stop) room audio$/, includeHidden: true });
}

async function openPreferences(page: Page) {
  const disclosure = page.locator("details.experience-preferences");
  await disclosure.getByText("Display & sound", { exact: true }).click();
  return disclosure;
}

async function startFromHost(button: Locator) {
  await expect(button).toBeEnabled();
  // Keep the shared screen visible while the host advances out of the lobby.
  await button.evaluate((element: HTMLButtonElement) => element.click());
}

test("Round Presenter room audio is opt-in and independent of sound cues", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInBeta(page);
  const title = "Round lobby audio";
  const prompt = "What should we review first?";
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
          prompt,
          choices: [
            { id: randomUUID(), label: "Examples", isCorrect: true },
            { id: randomUUID(), label: "Background", isCorrect: false },
          ],
          timeLimitSeconds: 120,
          basePoints: 100,
          explanation: "Examples introduce the topic.",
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
      presenterSoundEnabled: true,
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
  await expect(page.getByTestId("host-session")).toHaveAttribute("data-phase", "lobby");
  await expect(roomAudioButtons(page)).toHaveCount(0);

  const guestContext = await browser.newContext({ baseURL });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(`/join?code=${code}`);
    await joinBetaRound(guest);
    await expect(guest.getByText("You are in", { exact: true })).toBeVisible();
    await expect(roomAudioButtons(guest)).toHaveCount(0);

    await observeAudio(page.context());
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Presenter view", exact: true }).click();
    const presenter = await popup;
    await presenter.bringToFront();
    await presenter.emulateMedia({ colorScheme: "light" });
    await expect(presenter.getByRole("heading", { name: "1 ready", exact: true })).toBeVisible();
    const preferences = await openPreferences(presenter);
    const play = preferences.getByRole("button", { name: "Play room audio", exact: true });
    const stop = preferences.getByRole("button", { name: "Stop room audio", exact: true });
    const mute = preferences.getByRole("checkbox", { name: "Mute sound cues", exact: true });
    await expect(play).toBeVisible();
    const panelContrast = () =>
      new AxeBuilder({ page: presenter })
        .include("details.experience-preferences")
        .withRules(["color-contrast"])
        .analyze();
    expect((await panelContrast()).violations).toEqual([]);
    await expect(mute).toBeChecked();
    expect(await audioContexts(presenter)).toEqual([]);

    await play.click();
    await expect(stop).toBeVisible();
    await expect.poll(() => audioContexts(presenter)).toEqual([playing]);
    expect((await panelContrast()).violations).toEqual([]);
    await expect(mute).toBeChecked();
    await mute.uncheck();
    await expect.poll(() => audioContexts(presenter)).toEqual([playing, cuesReady]);
    await stop.click();
    await expect(play).toBeVisible();
    await expect.poll(() => audioContexts(presenter)).toEqual([stopped, cuesReady]);

    await play.click();
    await expect.poll(() => audioContexts(presenter)).toEqual([stopped, cuesReady, playing]);
    await presenter.reload();
    await expect(presenter.getByRole("heading", { name: "1 ready", exact: true })).toBeVisible();
    await openPreferences(presenter);
    await expect(play).toBeVisible();
    await expect(mute).not.toBeChecked();
    expect(await audioContexts(presenter)).toEqual([]);

    await play.click();
    await expect.poll(() => audioContexts(presenter)).toEqual([playing]);
    await startFromHost(page.getByRole("button", { name: "Start round", exact: true }));
    await expect(presenter.getByRole("heading", { name: prompt, exact: true })).toBeVisible();
    await expect(roomAudioButtons(presenter)).toHaveCount(0);
    await expect.poll(() => audioContexts(presenter)).toEqual([stopped]);
  } finally {
    await guestContext.close();
  }
});

test("Presentation Stage room audio follows the live lobby across display modes", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInBeta(page);
  const firstSlide = "Presentation audio check";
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
  const sessionId = snapshot.sessionId as string;
  const path = `/presentation-session/${sessionId}`;
  await page.evaluate(
    ({ id, token }) => sessionStorage.setItem(`openround:presentation-host:${id}`, token),
    { id: sessionId, token: controlToken },
  );
  await page.goto(`${path}/host`);
  const start = page.getByRole("button", { name: "Start Presentation", exact: true });
  await expect(start).toBeVisible();
  await expect(roomAudioButtons(page)).toHaveCount(0);
  const passResponse = await page.request.post(
    `${apiUrl}/v1/presentation-sessions/${sessionId}/stage-pass`,
  );
  expect(passResponse.status()).toBe(201);
  const { stageToken } = (await passResponse.json()) as PresentationStagePassResponse;

  const audienceContext = await browser.newContext({ baseURL });
  try {
    const guest = await audienceContext.newPage();
    await guest.goto(`/join?code=${snapshot.code}`);
    await guest.getByLabel("Nickname", { exact: true }).fill("Presentation audio guest");
    await guest.getByRole("button", { name: "Join presentation", exact: true }).click();
    await expect(guest.getByText("You’re in", { exact: true })).toBeVisible();
    await expect(roomAudioButtons(guest)).toHaveCount(0);

    const stage = await audienceContext.newPage();
    await observeAudio(stage);
    await stage.goto(`${path}/stage`);
    await expect(
      stage.getByRole("heading", { name: "Audience stage unavailable", exact: true }),
    ).toBeVisible();
    await expect(roomAudioButtons(stage)).toHaveCount(0);
    expect(await audioContexts(stage)).toEqual([]);

    // Load a new document so the Stage reads the pass from its URL fragment on mount.
    await stage.goto("about:blank");
    await stage.goto(`${path}/stage#pass=${encodeURIComponent(stageToken)}`);
    await expect(
      stage.getByRole("region", { name: "Join this Presentation", exact: true }),
    ).toBeVisible();
    await stage.bringToFront();
    const preferences = await openPreferences(stage);
    const play = preferences.getByRole("button", { name: "Play room audio", exact: true });
    const stop = preferences.getByRole("button", { name: "Stop room audio", exact: true });
    await expect(play).toBeVisible();
    expect(await audioContexts(stage)).toEqual([]);
    await play.click();
    await expect.poll(() => audioContexts(stage)).toEqual([playing]);

    await stage.getByRole("button", { name: "Slide-only view", exact: true }).click();
    await openPreferences(stage);
    await expect(stop).toBeVisible();
    expect(await audioContexts(stage)).toEqual([playing]);
    await stop.click();
    await expect(play).toBeVisible();
    await expect.poll(() => audioContexts(stage)).toEqual([stopped]);

    await play.click();
    await expect.poll(() => audioContexts(stage)).toEqual([stopped, playing]);
    const isStagePoll = (url: URL) =>
      url.pathname === `/v1/presentation-sessions/${sessionId}/stage`;
    let releaseStagePoll!: () => void;
    let stagePollHeld = false;
    const holdStagePoll = new Promise<void>((resolve) => (releaseStagePoll = resolve));
    await stage.route(
      isStagePoll,
      async (route) => {
        stagePollHeld = true;
        await holdStagePoll;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      // Keep the network request pending while simulating a short browser outage between polls.
      await stage.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect.poll(() => audioContexts(stage)).toEqual([stopped, stopped]);
      await expect(roomAudioButtons(stage)).toHaveCount(0);
      await stage.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => stagePollHeld).toBe(true);
      await expect(roomAudioButtons(stage)).toHaveCount(0);
    } finally {
      releaseStagePoll();
    }
    await expect(play).toBeVisible();
    expect(await audioContexts(stage)).toEqual([stopped, stopped]);

    await play.click();
    await expect.poll(() => audioContexts(stage)).toEqual([stopped, stopped, playing]);
    await startFromHost(start);
    await expect(stage.getByText(firstSlide, { exact: true })).toBeVisible();
    await expect(roomAudioButtons(stage)).toHaveCount(0);
    await expect.poll(() => audioContexts(stage)).toEqual([stopped, stopped, stopped]);
  } finally {
    await audienceContext.close();
  }
});
