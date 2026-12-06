import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { ScopedQnaCommand } from "../../packages/contracts/src/index.ts";
import { createE01Deck, e01ApiUrl, e01Slide } from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

for (const suffix of ["", " @mobile"]) {
  test(`a finished Presentation has a private, paginated Q&A transcript and full CSV${suffix}`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    await signInBeta(page);
    const deck = await createE01Deck(page, [e01Slide("Workshop questions")]);
    const published = await page.request.post(`${e01ApiUrl}/v1/presentations/${deck.id}/publish`, {
      data: { expectedDraftRevision: deck.draftRevision },
    });
    expect(published.status()).toBe(200);
    const launched = await page.request.post(`${e01ApiUrl}/v1/presentation-sessions`, {
      data: { presentationId: deck.id },
    });
    expect(launched.status()).toBe(201);
    const { snapshot, controlToken } = await launched.json();
    const sessionId = snapshot.sessionId as string;
    const code = snapshot.code as string;
    const sessionApi = `${e01ApiUrl}/v1/presentation-sessions/${sessionId}`;
    const transcriptPath = `/v1/presentation-sessions/${sessionId}/qna-transcript`;
    const transcriptApi = `${e01ApiUrl}${transcriptPath}`;
    const activation = await page.request.post(`${e01ApiUrl}/v1/audience-scopes`, {
      headers: { authorization: `Bearer ${controlToken}` },
      data: { kind: "presentation", sessionId, idempotencyKey: randomUUID() },
    });
    expect(activation.status()).toBe(201);
    const sendQna = async (token: string, command: ScopedQnaCommand) => {
      const response = await page.request.post(
        `${e01ApiUrl}/v1/audience-scopes/${sessionId}/qna/commands`,
        { headers: { authorization: `Bearer ${token}` }, data: { kind: "presentation", command } },
      );
      expect(response.status(), await response.text()).toBe(200);
      return (await response.json()).receipt as { resourceId: string; audienceSeq: number };
    };
    const { scope } = await activation.json();
    await sendQna(controlToken, {
      type: "settings.update",
      expectedAudienceSeq: scope.audienceSeq,
      idempotencyKey: randomUUID(),
      settings: {
        enabled: true,
        displayMode: "alias_public",
        moderationMode: "pre",
        participantReplies: false,
      },
    });

    const oldest = '=1+1, "Evidence to review"';
    const newest = "Public question 31";
    const pending = "Private pending question";
    const removed = "Private removed question";
    const dismissed = "Private dismissed question";
    const authorPrefix = "Private transcript author";
    const bodies = [
      oldest,
      ...Array.from({ length: 30 }, (_, index) => `Public question ${index + 2}`),
      pending,
      removed,
      dismissed,
    ];
    const guests: string[] = [];
    for (let index = 0; index < Math.ceil(bodies.length / 5); index++) {
      const joined = await page.request.post(`${e01ApiUrl}/v1/presentation-sessions/join`, {
        data: { code, nickname: `${authorPrefix} ${index + 1}` },
      });
      expect(joined.status()).toBe(201);
      guests.push((await joined.json()).participantToken);
    }
    for (const [index, body] of bodies.entries()) {
      const receipt = await sendQna(guests[Math.floor(index / 5)]!, {
        type: "question.create",
        idempotencyKey: randomUUID(),
        body,
      });
      if (body === pending) continue;
      await sendQna(controlToken, {
        type: "question.moderate",
        idempotencyKey: randomUUID(),
        questionId: receipt.resourceId,
        expectedAudienceSeq: receipt.audienceSeq,
        status:
          body === removed
            ? "removed"
            : body === dismissed
              ? "dismissed"
              : body === newest
                ? "answered"
                : "published",
        label: "Private moderation label",
        banAuthor: false,
      });
      if (body === newest)
        await sendQna(guests[0]!, {
          type: "vote.set",
          idempotencyKey: randomUUID(),
          questionId: receipt.resourceId,
          voted: true,
        });
    }

    await page.evaluate(
      ({ sessionId, controlToken }) =>
        sessionStorage.setItem(`openround:presentation-host:${sessionId}`, controlToken),
      { sessionId, controlToken },
    );
    await page.goto(`/presentation-session/${sessionId}/host`);
    await page.getByRole("button", { name: "Start Presentation", exact: true }).click();
    await page.getByRole("button", { name: "Finish Presentation", exact: true }).click();
    await expect
      .poll(
        async () => (await (await page.request.get(`${sessionApi}/report`)).json()).reportStatus,
      )
      .toBe("ready");

    const guestContext = await browser.newContext();
    try {
      for (const url of [transcriptApi, `${transcriptApi}.csv`]) {
        const denied = await guestContext.request.get(url, {
          headers: { authorization: `Bearer ${guests[0]}` },
        });
        expect(denied.status()).toBe(401);
      }
    } finally {
      await guestContext.close();
    }

    let reads = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === transcriptPath) reads += 1;
    });
    await page.goto(`/presentation-session/${sessionId}/report`);
    const transcript = page.getByRole("region", { name: "Q&A transcript", exact: true });
    const open = transcript.getByRole("button", { name: "View Q&A transcript", exact: true });
    await expect(open).toBeVisible();
    expect(reads).toBe(0);
    await open.focus();
    await open.press("Enter");
    const questions = transcript.getByRole("listitem");
    await expect(questions).toHaveCount(30);
    await expect(questions.first()).toContainText(newest);
    await expect(questions.first()).toContainText("Answered");
    await expect(transcript.getByText(oldest, { exact: true })).toHaveCount(0);
    const loadMore = transcript.getByRole("button", { name: "Load more questions" });
    await loadMore.focus();
    await loadMore.press("Enter");
    await expect(questions).toHaveCount(31);
    await expect(questions.last()).toContainText(oldest);
    await expect(questions.last()).toBeFocused();
    const exclusions = [authorPrefix, pending, removed, dismissed, "Private moderation label"];
    for (const text of exclusions) await expect(transcript).not.toContainText(text);
    const headingId = await transcript.getAttribute("aria-labelledby");
    expect(
      (await new AxeBuilder({ page }).include(`[aria-labelledby="${headingId}"]`).analyze())
        .violations,
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    const download = page.waitForEvent("download");
    await transcript.getByRole("button", { name: "Download transcript CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toContain(".csv");
    const csv = await readFile(await file.path(), "utf8");
    expect(csv).toContain(newest);
    expect(csv).toContain(`"'${oldest.replaceAll('"', '""')}"`);
    expect(csv.trimEnd().split(/\r?\n/)).toHaveLength(32);
    for (const text of exclusions) expect(csv).not.toContain(text);

    const reportPath = `/presentation-session/${sessionId}/report`;
    const reportEvidence = page.getByRole("heading", { name: "Workshop questions", exact: true });
    await expect(reportEvidence).toBeVisible();
    const expiredResponse = {
      status: 401,
      headers: {
        "access-control-allow-origin": new URL(page.url()).origin,
        "access-control-allow-credentials": "true",
      },
      json: { error: { code: "SESSION_EXPIRED", message: "Creator session expired." } },
    };
    let expired = false;
    let releaseVerification!: () => void;
    const verification = new Promise<void>((resolve) => {
      releaseVerification = resolve;
    });
    await page.route(`${e01ApiUrl}/v1/auth/session`, async (route) => {
      if (!expired) return route.continue();
      await verification;
      await route.fulfill(expiredResponse);
    });
    await page.route(`${transcriptApi}.csv`, (route) => {
      expired = true;
      return route.fulfill(expiredResponse);
    });
    try {
      await transcript.getByRole("button", { name: "Download transcript CSV" }).click();
      await expect(page.getByTestId("idle-session-gate")).toBeVisible({ timeout: 5_000 });
      await expect(reportEvidence).toBeHidden();
    } finally {
      releaseVerification();
    }
    await expect(page).toHaveURL(
      (url) => url.pathname === "/signin" && url.searchParams.get("returnTo") === reportPath,
    );
  });
}
