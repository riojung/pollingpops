import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type {
  InteractiveQuestionBlockDraft,
  PresentationHostSnapshot,
  PresentationStagePassResponse,
  PresentationStageSnapshot,
} from "../../packages/contracts/src/index.ts";
import { expectDocumentReflow } from "./option-b-accessibility-support";
import { createE01Deck, e01ApiUrl, e01Slide } from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const labels = ["Practise", "Review", "Discuss how the two examples differ before deciding"];
const tableName = "Response counts and shares";

function singleChoicePoll(prompt: string, explanation = "") {
  return {
    id: randomUUID(),
    kind: "question",
    question: {
      id: randomUUID(),
      type: "poll",
      prompt,
      choices: labels.map((label) => ({ id: randomUUID(), label, isCorrect: false })),
      purpose: "opinion",
      maxSelections: 1,
      confidence: "off",
      delivery: "main",
      linkedRecheckQuestionId: null,
      timeLimitSeconds: 300,
      basePoints: 0,
      explanation,
      mediaId: null,
      mediaAlt: null,
    },
  } satisfies InteractiveQuestionBlockDraft;
}

test.use({ reducedMotion: "reduce" });

test("Presentation stage offers exact chart views after five single-choice poll responses are revealed", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  await signInBeta(page);
  const small = singleChoicePoll(
    "Which skill are you working on first?",
    "Choose one skill to try at the next practice session.",
  );
  const eligible = singleChoicePoll("Which activity should we do next?");
  const closingTitle = "Agree the next practice date";
  const closing = e01Slide(closingTitle);
  const deck = await createE01Deck(page, [small, eligible, closing]);
  const published = await page.request.post(`${e01ApiUrl}/v1/presentations/${deck.id}/publish`, {
    data: { expectedDraftRevision: deck.draftRevision },
  });
  expect(published.status()).toBe(200);

  const created = await page.request.post(`${e01ApiUrl}/v1/presentation-sessions`, {
    data: { presentationId: deck.id, timeMode: "flex" },
  });
  expect(created.status()).toBe(201);
  const { snapshot: lobby, controlToken } = (await created.json()) as {
    snapshot: PresentationHostSnapshot;
    controlToken: string;
  };
  const sessionUrl = `${e01ApiUrl}/v1/presentation-sessions/${lobby.sessionId}`;
  const stageUrl = `${sessionUrl}/stage`;
  const passResponse = await page.request.post(`${sessionUrl}/stage-pass`);
  expect(passResponse.status()).toBe(201);
  const { stageToken } = (await passResponse.json()) as PresentationStagePassResponse;
  const stageHeaders = { authorization: `Bearer ${stageToken}` };

  const participantTokens: string[] = [];
  for (let index = 0; index < 5; index++) {
    const joined = await request.post(`${e01ApiUrl}/v1/presentation-sessions/join`, {
      data: { code: lobby.code, nickname: `Chart guest ${index + 1}` },
    });
    expect(joined.status()).toBe(201);
    participantTokens.push((await joined.json()).participantToken);
  }
  expect(new Set(participantTokens).size).toBe(5);

  async function readStage(query = "?singleChoicePollResults=1") {
    const response = await request.get(`${stageUrl}${query}`, { headers: stageHeaders });
    expect(response.status()).toBe(200);
    return (await response.json()).snapshot as PresentationStageSnapshot;
  }

  async function submit(poll: typeof eligible, choices: number[]) {
    const response = await page.request.get(sessionUrl);
    expect(response.status()).toBe(200);
    const { snapshot } = (await response.json()) as { snapshot: PresentationHostSnapshot };
    expect(snapshot).toMatchObject({ phase: "question_open", currentBlock: { id: poll.id } });
    for (const [index, choice] of choices.entries()) {
      const receipt = await request.post(`${sessionUrl}/responses`, {
        data: {
          participantToken: participantTokens[index],
          blockId: poll.id,
          expectedRevision: snapshot.revision,
          idempotencyKey: randomUUID(),
          response: { choiceIds: [poll.question.choices[choice]!.id] },
        },
      });
      expect(receipt.status()).toBe(202);
      expect(await receipt.json()).toMatchObject({ accepted: true });
    }
  }

  await page.evaluate(
    ({ sessionId, controlToken }) => {
      sessionStorage.setItem(`openround:presentation-host:${sessionId}`, controlToken);
    },
    { sessionId: lobby.sessionId, controlToken },
  );
  await page.goto(`/presentation-session/${lobby.sessionId}/host`);

  const stage = await browser.newPage({
    baseURL: new URL(page.url()).origin,
    viewport: page.viewportSize(),
    reducedMotion: "reduce",
  });
  try {
    await stage.goto(
      `/presentation-session/${lobby.sessionId}/stage#pass=${encodeURIComponent(stageToken)}`,
    );
    await expect(
      stage.getByRole("region", { name: "Join this Presentation", exact: true }),
    ).toBeVisible();
    const results = stage.getByRole("region", { name: "Poll results", exact: true });
    const view = stage.getByRole("combobox", { name: "Chart view", exact: true });
    const table = results.getByRole("table", { name: tableName, exact: true });
    const barFills = results.locator("[data-result-chart-bar]");
    const donut = results.locator('[data-result-chart="donut"]');
    const reveal = page.getByRole("button", { name: "Reveal and close question", exact: true });
    const next = page.getByRole("button", { name: "Next block", exact: true });

    await page.getByRole("button", { name: "Start Presentation", exact: true }).click();
    await expect(
      stage.getByRole("heading", { name: small.question.prompt, exact: true }),
    ).toBeVisible();
    await submit(small, [0, 0, 1, 1]);
    await reveal.click();
    await expect(stage.getByText(small.question.explanation, { exact: true })).toBeVisible();
    const smallResult = await readStage();
    expect(smallResult).toMatchObject({ phase: "question_reveal", responseCount: 4 });
    expect(smallResult).not.toHaveProperty("singleChoicePollSummary");
    await expect(results).toHaveCount(0);
    await expect(view).toHaveCount(0);

    await next.click();
    await expect(
      stage.getByRole("heading", { name: eligible.question.prompt, exact: true }),
    ).toBeVisible();
    await submit(eligible, [0, 0, 0, 1, 1]);
    const open = await readStage();
    expect(open).toMatchObject({ phase: "question_open", responseCount: 5 });
    expect(open).not.toHaveProperty("singleChoicePollSummary");
    await expect(results).toHaveCount(0);
    await expect(view).toHaveCount(0);

    await reveal.click();
    await expect(results).toBeVisible();
    await expect(results.getByText("5 respondents", { exact: true })).toBeVisible();
    await expect(view).toHaveValue("bars");
    await expect(view.getByRole("option")).toHaveText(["Bars", "Donut", "Table only"]);
    const counts = [3, 2, 0];
    const { singleChoicePollSummary } = await readStage();
    expect(singleChoicePollSummary).toEqual({
      blockId: eligible.id,
      responseCount: 5,
      choiceCounts: eligible.question.choices.map(({ id }, index) => ({
        choiceId: id,
        count: counts[index],
      })),
    });
    const legacy = await readStage("");
    expect(legacy).toMatchObject({ phase: "question_reveal", responseCount: 5 });
    expect(legacy).not.toHaveProperty("singleChoicePollSummary");

    async function expectExactTable() {
      await expect(table).toBeVisible();
      await expect(table.getByRole("columnheader")).toHaveText([
        "Choice",
        "Responses",
        "Share of responses",
      ]);
      await expect(table.getByRole("rowheader")).toHaveText(labels);
      await expect(table.getByRole("cell")).toHaveText(["3", "60%", "2", "40%", "0", "0%"]);
    }

    await expectExactTable();
    await expect(barFills).toHaveCount(3);
    await expect(donut).toHaveCount(0);

    if (browser.browserType().name() === "chromium") {
      await stage.emulateMedia({ forcedColors: "active" });
    }
    await view.selectOption("donut");
    await expectExactTable();
    await expect(barFills).toHaveCount(0);
    await expect(donut).toBeVisible();
    await expect(donut).toHaveAttribute("aria-hidden", "true");
    await expect(donut.locator("[data-choice-index]")).toHaveCount(2);
    if (browser.browserType().name() === "chromium") {
      await expect(donut).toHaveCSS("forced-color-adjust", "none");
      await expect(donut.locator('[data-choice-index="2"]')).toHaveCSS(
        "background-image",
        /repeating-linear-gradient/,
      );
      await stage.emulateMedia({ forcedColors: "none" });
    }

    await stage.setViewportSize({ width: 390, height: 844 });
    await view.selectOption("table");
    await expectExactTable();
    await expect(barFills).toHaveCount(0);
    await expect(donut).toHaveCount(0);
    await expectDocumentReflow(stage);
    await expect(page.getByRole("combobox", { name: "Chart view", exact: true })).toHaveCount(0);

    const stageDisplay = stage.locator("[data-audience-stage]");
    const slideOnly = stage.getByRole("button", { name: "Slide-only view", exact: true });
    await slideOnly.click();
    await expect(stageDisplay).toHaveAttribute("data-stage-focus", "true");
    await expect(stageDisplay).toBeFocused();
    await view.focus();
    await expect(view).toBeFocused();

    await next.click();
    await expect(stage.getByText(closingTitle, { exact: true })).toBeVisible();
    await expect(results).toHaveCount(0);
    await expect(view).toHaveCount(0);
    await expect(stageDisplay).toBeFocused();
    await stage.keyboard.press("Escape");
    await expect(stageDisplay).toHaveAttribute("data-stage-focus", "false");
    await expect(slideOnly).toBeFocused();
    const advanced = await readStage();
    expect(advanced).toMatchObject({ phase: "content", currentBlock: { id: closing.id } });
    expect(advanced).not.toHaveProperty("singleChoicePollSummary");
  } finally {
    await stage.close();
  }
});
