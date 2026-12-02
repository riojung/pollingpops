import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { PresentationStagePassResponseSchema } from "../../packages/contracts/src/index.ts";
import { createE01Deck, e01ApiUrl, e01Slide } from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

for (const project of ["desktop", "@mobile"]) {
  test(`Presentation host controls a separate audience Q&A spotlight ${project}`, async ({
    page: host,
    browser,
  }, info) => {
    test.setTimeout(120_000);
    await signInBeta(host);
    const opening = "Review our next decision";
    const closing = "Record the decision and owner";
    const openingSlide = e01Slide(opening);
    const revealBody = "The audience opened this evidence note.";
    const scene = openingSlide.scene!;
    scene.schemaVersion = 6;
    scene.nodes.push(
      {
        id: "evidence-note",
        type: "reveal",
        scope: "local",
        label: "Evidence note",
        body: revealBody,
        frame: { x: 8, y: 76, width: 37, height: 22 },
      },
      {
        id: "decision-details",
        type: "dialog",
        scope: "local",
        label: "Decision details",
        detailTitle: "Decision details",
        body: "Additional evidence for the current decision.",
        frame: { x: 53, y: 76, width: 37, height: 22 },
      },
    );
    scene.readingOrder = scene.nodes.map((node) => node.id);
    const deck = await createE01Deck(host, [openingSlide, e01Slide(closing)], 13);
    const published = await host.request.post(`${e01ApiUrl}/v1/presentations/${deck.id}/publish`, {
      data: { expectedDraftRevision: deck.draftRevision },
    });
    expect(published.ok(), await published.text()).toBe(true);
    const started = await host.request.post(`${e01ApiUrl}/v1/presentation-sessions`, {
      data: { presentationId: deck.id },
    });
    expect(started.status(), await started.text()).toBe(201);
    const { snapshot, controlToken } = (await started.json()) as {
      snapshot: { sessionId: string; code: string };
      controlToken: string;
    };
    const { sessionId, code } = snapshot;
    const sessionApi = `${e01ApiUrl}/v1/presentation-sessions/${sessionId}`;
    const stagePass = await host.request.post(`${sessionApi}/stage-pass`);
    expect(stagePass.status(), await stagePass.text()).toBe(201);
    const { stageToken } = PresentationStagePassResponseSchema.parse(await stagePass.json());
    await host.evaluate(
      ({ sessionId, controlToken }) =>
        sessionStorage.setItem(`openround:presentation-host:${sessionId}`, controlToken),
      { sessionId, controlToken },
    );
    await host.goto(`/presentation-session/${sessionId}/host`);
    await host.getByRole("button", { name: "Activate audience Q&A", exact: true }).click();
    const moderation = host.getByRole("combobox", { name: /^Moderation/ });
    await expect(moderation).toBeVisible();
    if ((await moderation.inputValue()) !== "pre") {
      await moderation.selectOption("pre");
      await expect(moderation).toHaveValue("pre");
    }

    const baseURL = new URL(host.url()).origin;
    const { viewport, isMobile, hasTouch, userAgent, deviceScaleFactor } = info.project.use;
    const guestContext = await browser.newContext({
      baseURL,
      viewport,
      isMobile,
      hasTouch,
      userAgent,
      deviceScaleFactor,
      reducedMotion: "reduce",
    });
    const stageContext = await browser.newContext({
      baseURL,
      viewport: { width: 1440, height: 900 },
    });
    const otherHost = await host.context().newPage();
    try {
      const guest = await guestContext.newPage();
      const stage = await stageContext.newPage();
      const alias = "Private spotlight guest alias";
      const questionsApi = `${e01ApiUrl}/v1/audience-scopes/${sessionId}/qna/questions?kind=presentation`;
      const hostPath = `/presentation-session/${sessionId}/host`;
      await guest.goto(`/join?code=${code}`);
      await guest.getByLabel("Nickname", { exact: true }).fill(alias);
      await guest.getByRole("button", { name: "Join presentation", exact: true }).click();
      await expect(guest).toHaveURL(`/presentation-session/${sessionId}/play`);
      const participantToken = await guest.evaluate(
        (id) => sessionStorage.getItem(`openround:presentation-participant:${id}`),
        sessionId,
      );
      expect(participantToken).toBeTruthy();
      await stage.goto(
        `/presentation-session/${sessionId}/stage#${new URLSearchParams({ pass: stageToken })}`,
      );
      const stageSlide = stage.locator("[data-stage-slide]");
      const spotlight = stage.getByTestId("qna-projector-spotlight");
      await host.getByRole("button", { name: "Start Presentation", exact: true }).click();
      await expect(stageSlide.getByText(opening, { exact: true })).toBeVisible();
      const reveal = stage.getByRole("button", { name: /^Evidence note/ });
      await reveal.click();
      await expect(stage.getByText(revealBody, { exact: true })).toBeVisible();
      await stage.getByRole("button", { name: /^Decision details/ }).click();
      const dialog = stage.getByRole("dialog", { name: "Decision details", exact: true });
      await expect(dialog).toBeVisible();
      const guestQna = guest.getByRole("button", { name: "Questions and answers", exact: true });
      if ((await guestQna.getAttribute("aria-expanded")) === "false") await guestQna.click();

      const question = "Which owner should the group ask next?";
      const longQuestion =
        "What evidence would make this decision easier? " +
        "The facilitator reviewed two proposals and asked how their follow-up would affect the outcome. "
          .repeat(12)
          .slice(0, 950)
          .trimEnd();
      const questions = [question, longQuestion];
      const show = { name: "Show on projector", exact: true };
      for (const body of questions) {
        const asked = await guest.request.post(
          `${e01ApiUrl}/v1/audience-scopes/${sessionId}/qna/commands`,
          {
            headers: { authorization: `Bearer ${participantToken}` },
            data: {
              kind: "presentation",
              command: { type: "question.create", body, idempotencyKey: randomUUID() },
            },
          },
        );
        expect(asked.ok(), await asked.text()).toBe(true);
        const row = host.locator(".qna-question", { hasText: body });
        await expect(row.getByRole("button", show)).toHaveCount(0);
        await row.getByRole("button", { name: "Publish", exact: true }).click();
        await expect(row.getByRole("button", show)).toBeEnabled();
        await expect(guest.locator(".qna-question", { hasText: body })).toContainText("Open");
      }
      const readGuestSequence = async () => {
        const response = await guest.request.get(questionsApi, {
          headers: { authorization: `Bearer ${participantToken}` },
        });
        expect(response.ok()).toBe(true);
        return (await response.json()).audienceSeq as number;
      };
      const sequenceBeforeSpotlight = await readGuestSequence();
      await otherHost.addInitScript(
        ({ sessionId, controlToken }) =>
          sessionStorage.setItem(`openround:presentation-host:${sessionId}`, controlToken),
        { sessionId, controlToken },
      );
      await otherHost.goto(hostPath);
      await otherHost.locator('[data-presentation-role="host"] summary').click();
      await expect(otherHost.getByText("No question on projector", { exact: true })).toBeVisible();
      const first = host.locator(".qna-question", { hasText: question });
      const second = host.locator(".qna-question", { hasText: longQuestion });
      const showFirst = first.getByRole("button", show);
      await showFirst.focus();
      await showFirst.press("Enter");
      await expect(first.getByText("On projector", { exact: true })).toBeFocused();
      await expect(spotlight.getByRole("heading", { name: question, exact: true })).toBeVisible();
      await expect(stageSlide.getByText(opening, { exact: true })).toBeHidden();
      await expect(reveal).toBeHidden();
      await expect(dialog).toBeHidden();
      await expect(stage.getByText(alias)).toHaveCount(0);
      await expect(guest.getByRole("button", show)).toHaveCount(0);
      await expect(guest.getByTestId("qna-projector-spotlight")).toHaveCount(0);

      const otherHostHide = otherHost.getByRole("button", { name: "Hide spotlight", exact: true });
      await expect(otherHostHide).toBeVisible();
      await otherHostHide.click();
      await expect(spotlight).toHaveCount(0);
      await expect(stage.getByText(revealBody, { exact: true })).toBeVisible();
      await expect(reveal).toHaveAttribute("aria-expanded", "true");
      await expect(dialog).toBeHidden();
      await expect(host.getByText("No question on projector", { exact: true })).toBeVisible();
      await showFirst.click();
      await expect(spotlight.getByRole("heading", { name: question, exact: true })).toBeVisible();
      await stage.reload();
      await expect(spotlight.getByRole("heading", { name: question, exact: true })).toBeVisible();
      await stage.getByRole("button", { name: "Slide-only view", exact: true }).click();
      await expect(stage.locator("[data-audience-stage]")).toHaveAttribute(
        "data-stage-focus",
        "true",
      );
      await second.getByRole("button", show).click();
      const longHeading = spotlight.getByRole("heading", { name: longQuestion, exact: true });
      await expect(longHeading).toBeInViewport({ ratio: 1 });
      expect(
        (await new AxeBuilder({ page: stage }).include('[data-kind="qna-spotlight"]').analyze())
          .violations,
      ).toEqual([]);

      await host.getByRole("button", { name: "Next block", exact: true }).click();
      const hide = host.getByRole("button", { name: "Hide spotlight", exact: true });
      await hide.focus();
      await hide.press("Enter");
      await expect(spotlight).toHaveCount(0);
      await expect(stageSlide.getByText(closing, { exact: true })).toBeVisible();
      await expect(host.getByText("No question on projector", { exact: true })).toBeFocused();
      expect(await readGuestSequence()).toBe(sequenceBeforeSpotlight);

      await second.getByRole("button", show).click();
      await expect(longHeading).toBeVisible();
      await second.getByRole("button", { name: "Mark answered", exact: true }).click();
      await expect(spotlight).toHaveCount(0);
      await expect(stageSlide.getByText(closing, { exact: true })).toBeVisible();
      await showFirst.click();
      await expect(spotlight.getByRole("heading", { name: question, exact: true })).toBeVisible();
      await host.getByRole("button", { name: "Finish Presentation", exact: true }).click();
      await expect(spotlight).toHaveCount(0);
      await expect(stageSlide).toHaveAttribute("data-kind", "finished");
    } finally {
      await otherHost.close();
      await guestContext.close();
      await stageContext.close();
    }
  });
}
