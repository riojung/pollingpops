import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type {
  PresentationDraft,
  PresentationRestV1HostSnapshot,
  PresentationStagePassResponse,
} from "../../packages/contracts/src/index";
import { createE01Deck, e01ApiUrl } from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const checkpoint: Extract<PresentationDraft["blocks"][number], { kind: "question" }> = {
  kind: "question",
  id: randomUUID(),
  question: {
    id: randomUUID(),
    type: "single_select",
    purpose: "diagnostic",
    confidence: "off",
    prompt: "Which action helps a poll capture every voice?",
    choices: [
      { id: randomUUID(), label: "Give everyone time to respond", isCorrect: true },
      { id: randomUUID(), label: "Ask only the first person", isCorrect: false },
    ],
    timeLimitSeconds: 300,
    basePoints: 100,
    explanation: "Give participants time to think before revealing the answer.",
    mediaId: null,
    mediaAlt: null,
  },
};

test.use({ reducedMotion: "reduce" });

for (const suffix of ["", " @mobile"]) {
  test(`Presentation stage reveals top scores only when opted in and manually shown${suffix}`, async ({
    page: host,
  }) => {
    test.setTimeout(120_000);
    await signInBeta(host);
    const deck = await createE01Deck(host, [checkpoint]);
    const published = await host.request.post(`${e01ApiUrl}/v1/presentations/${deck.id}/publish`, {
      data: { expectedDraftRevision: deck.draftRevision },
    });
    expect(published.ok()).toBe(true);

    await host.goto(`/presentation/${deck.id}/host`);
    const sharing = host.getByRole("checkbox", {
      name: "Allow top scores on the audience stage",
      exact: true,
    });
    await expect(sharing).toBeEnabled();
    await expect(sharing).not.toBeChecked();
    await sharing.check();
    await host.getByRole("combobox", { name: "Response timing" }).selectOption("flex");

    const create = host.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/presentation-sessions",
    );
    await host.getByRole("button", { name: "Start live session", exact: true }).click();
    const created = await create;
    expect(created.status()).toBe(201);
    expect(created.request().postDataJSON()).toMatchObject({ showStageFinalStandings: true });
    let { snapshot } = (await created.json()) as { snapshot: PresentationRestV1HostSnapshot };
    expect(snapshot.settings).not.toHaveProperty("showStageFinalStandings");
    const sessionUrl = `${e01ApiUrl}/v1/presentation-sessions/${snapshot.sessionId}`;
    await expect(host).toHaveURL(`/presentation-session/${snapshot.sessionId}/host`);
    const passResponse = await host.request.post(`${sessionUrl}/stage-pass`);
    expect(passResponse.status()).toBe(201);
    const { stageToken } = (await passResponse.json()) as PresentationStagePassResponse;
    const stage = await host.context().newPage();
    await stage.goto(
      `/presentation-session/${snapshot.sessionId}/stage#pass=${encodeURIComponent(stageToken)}`,
    );
    const reveal = stage.getByRole("button", { name: "Reveal final standings", exact: true });
    const finalHeading = stage.getByRole("heading", { name: "Final standings", exact: true });
    await expect(stage.getByText("Join on your device while you wait.")).toBeVisible();
    await expect(reveal).toHaveCount(0);

    const tokens = [];
    for (let index = 0; index < 5; index++) {
      const joined = await host.request.post(`${e01ApiUrl}/v1/presentation-sessions/join`, {
        data: { code: snapshot.code, nickname: `Private attendee ${index + 1}` },
      });
      expect(joined.status()).toBe(201);
      const { participantToken } = (await joined.json()) as { participantToken: string };
      tokens.push(participantToken);
    }

    const advance = async (phase: PresentationRestV1HostSnapshot["phase"]) => {
      const response = await host.request.post(`${sessionUrl}/advance`, {
        data: { expectedRevision: snapshot.revision },
      });
      expect(response.ok()).toBe(true);
      ({ snapshot } = (await response.json()) as { snapshot: PresentationRestV1HostSnapshot });
      expect(snapshot.phase).toBe(phase);
    };
    await advance("question_open");
    for (const [index, participantToken] of tokens.entries()) {
      const saved = await host.request.post(`${sessionUrl}/responses`, {
        data: {
          participantToken,
          blockId: checkpoint.id,
          expectedRevision: snapshot.revision,
          idempotencyKey: randomUUID(),
          response: {
            choiceIds: [checkpoint.question.choices[index < 2 ? 0 : 1]!.id],
            confidence: null,
          },
        },
      });
      expect(saved.status()).toBe(202);
    }
    await advance("question_reveal");
    await expect(stage.getByText(checkpoint.question.explanation!, { exact: true })).toBeVisible();
    await expect(reveal).toHaveCount(0);
    await advance("finished");

    await expect(stage.getByRole("heading", { name: "Presentation complete" })).toBeVisible();
    await expect(reveal).toBeVisible();
    await expect(finalHeading).toHaveCount(0);

    const headers = { authorization: `Bearer ${stageToken}` };
    const legacy = await host.request.get(`${sessionUrl}/stage`, { headers });
    expect(legacy.ok()).toBe(true);
    expect((await legacy.json()).snapshot).not.toHaveProperty("finalStandings");
    const capable = await host.request.get(`${sessionUrl}/stage?finalStandings=1`, { headers });
    expect(capable.ok()).toBe(true);
    const { snapshot: finalStage } = await capable.json();
    expect(finalStage.finalStandings).toEqual({ entries: [{ rank: 1, score: 100, tied: true }] });
    expect(JSON.stringify(finalStage)).not.toContain("Private attendee");

    await reveal.click();
    await expect(finalHeading).toBeFocused();
    const podium = stage.locator("[data-presentation-final-standings]");
    await expect(podium).toContainText("100");
    await expect(stage.getByText(/Private attendee/)).toHaveCount(0);
    await stage.getByRole("button", { name: "Hide final standings", exact: true }).click();
    await expect(reveal).toBeFocused();
    await expect(finalHeading).toHaveCount(0);
    await reveal.click();
    await expect(finalHeading).toBeVisible();
    await stage.reload();
    await expect(reveal).toBeVisible();
    await expect(finalHeading).toHaveCount(0);
  });
}
