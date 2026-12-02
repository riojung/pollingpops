import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import type {
  Followup,
  QuizDraft,
  RecoveryPackContent,
  Report,
  SessionSnapshot,
} from "@openround/contracts";
import { signInBeta } from "./sign-in";

const apiUrl = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
const webUrl = `http://127.0.0.1:${Number(process.env.BETA_E2E_WEB_PORT ?? 3200)}`;

async function createPackRound(page: Page) {
  await signInBeta(page);
  await expect(page.getByRole("heading", { name: "Rounds", exact: true })).toBeVisible();

  const diagnosticId = randomUUID();
  const recheckId = randomUUID();
  const cardId = randomUUID();
  const suffix = randomUUID().slice(0, 8);
  const cardBody = `<script>alert("not executed")</script>\nCompare the two parts with their reference ${suffix}.`;
  const hiddenBody = `Do not deliver this unselected card ${suffix}.`;
  const common = {
    type: "numeric",
    purpose: "diagnostic",
    confidence: "off",
    conceptKeys: ["ratios"],
    timeLimitSeconds: 120,
    basePoints: 100,
    explanation: "Use the reference quantity to form the ratio.",
    mediaId: null,
    mediaAlt: null,
    correctValue: "2",
    tolerance: "0",
    unit: null,
  };
  const created = await page.request.post(`${apiUrl}/v1/recovery-packs`, {
    data: {
      draft: {
        schemaVersion: 1,
        title: `Live cards ${suffix}`,
        description: "Live intervention and recheck coverage",
        diagnostic: {
          ...common,
          id: diagnosticId,
          delivery: "main",
          linkedRecheckQuestionId: recheckId,
          prompt: "Diagnostic: compare 4 parts with 2 reference parts.",
        },
        recheck: {
          ...common,
          id: recheckId,
          delivery: "recheck",
          linkedRecheckQuestionId: null,
          prompt: "Transfer: compare 10 parts with 5 reference parts.",
        },
        interventions: [
          {
            id: cardId,
            title: "Contrast two ratios",
            body: cardBody,
            citations: [
              {
                sourceName: "Facilitator reference",
                sourceDigest: "c".repeat(64),
                locator: "Example 1",
                excerpt: "A ratio compares each quantity with the same reference.",
              },
            ],
          },
          { id: randomUUID(), title: "Alternative explanation", body: hiddenBody },
        ],
        conceptKeys: ["ratios"],
        misconceptionKeys: [],
        citations: [],
        delayedProbe: {
          ...common,
          id: randomUUID(),
          purpose: "practice",
          delivery: "main",
          linkedRecheckQuestionId: null,
          prompt: "A recipe uses 2 scoops per batch. How many scoops make 7 batches?",
          correctValue: "14",
          explanation: "Multiply the amount per batch by the number of batches.",
        },
      },
    },
  });
  expect(created.status()).toBe(201);
  const { pack } = (await created.json()) as { pack: { id: string; draftRevision: number } };
  const published = await page.request.post(`${apiUrl}/v1/recovery-packs/${pack.id}/publish`, {
    data: { expectedDraftRevision: pack.draftRevision },
  });
  expect(published.ok()).toBeTruthy();
  const { version: packVersion } = (await published.json()) as {
    version: { id: string; version: number; contentHash: string; content: RecoveryPackContent };
  };
  const roundCreated = await page.request.post(`${apiUrl}/v1/quizzes`, {
    data: { title: `Live Pack destination ${suffix}` },
  });
  expect(roundCreated.status()).toBe(201);
  const round = (await roundCreated.json()).quiz;
  const inserted = await page.request.post(`${apiUrl}/v1/recovery-packs/insert`, {
    data: {
      quizId: round.id,
      packVersionId: packVersion.id,
      expectedRevision: round.draftRevision,
      mutationId: randomUUID(),
    },
  });
  expect(inserted.ok()).toBeTruthy();
  const { quiz: insertedRound } = (await inserted.json()) as {
    quiz: { draftRevision: number; draft: QuizDraft };
  };
  const [insertion] = insertedRound.draft.recoveryPackInsertions ?? [];
  if (!insertion) throw new Error("The Round must retain the Pack insertion");
  const packSource = {
    packId: pack.id,
    packVersionId: packVersion.id,
    packVersion: packVersion.version,
    contentHash: packVersion.contentHash,
  };
  expect(insertion).toMatchObject(packSource);
  const roundPublished = await page.request.post(`${apiUrl}/v1/quizzes/${round.id}/publish`, {
    data: { expectedDraftRevision: insertedRound.draftRevision },
  });
  expect(roundPublished.ok()).toBeTruthy();
  const sessionCreated = await page.request.post(`${apiUrl}/v1/sessions`, {
    data: {
      quizId: round.id,
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "private",
        allowLateJoin: true,
        nicknamePolicy: "friendly_only",
      },
    },
  });
  expect(sessionCreated.status()).toBe(201);
  const session = (await sessionCreated.json()) as {
    sessionId: string;
    code: string;
    hostToken: string;
  };
  await page.evaluate(
    ({ sessionId, hostToken }) => sessionStorage.setItem(`openround:host:${sessionId}`, hostToken),
    session,
  );
  return { session, cardBody, hiddenBody, cardId, packSource, packVersion, insertion };
}

async function liveCardWorkflow(page: Page, browser: Browser, testInfo: TestInfo) {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  const { session, cardBody, hiddenBody, cardId, packSource, packVersion, insertion } =
    await createPackRound(page);
  const { viewport, isMobile, hasTouch, userAgent, deviceScaleFactor } = testInfo.project.use;
  const participantContext = await browser.newContext({
    baseURL: webUrl,
    reducedMotion: "reduce",
    viewport,
    isMobile,
    hasTouch,
    userAgent,
    deviceScaleFactor,
  });
  const participant = await participantContext.newPage();
  participant.setDefaultTimeout(10_000);
  let presenter: Page | undefined;
  let selectedCardStarted = false;
  let preSelectionCardLeak = false;
  let unselectedCardLeak = false;
  const observeParticipantSafeFrames = (target: Page) =>
    target.on("websocket", (socket) =>
      socket.on("framereceived", ({ payload }) => {
        const text = payload.toString();
        if (!selectedCardStarted && text.includes(cardBody.split("\n")[1]!))
          preSelectionCardLeak = true;
        if (text.includes(hiddenBody)) unselectedCardLeak = true;
      }),
    );
  observeParticipantSafeFrames(participant);
  try {
    await page.goto(`/host/${session.sessionId}`);
    await participant.goto(`/join?code=${session.code}`);
    await expect(participant.getByTestId("friendly-alias-notice")).toBeVisible();
    await participant.getByRole("button", { name: "Join round" }).click();
    await expect(participant).toHaveURL(/\/play\//);
    const presenterCreated = page.context().waitForEvent("page");
    await page.getByRole("button", { name: "Presenter view" }).click();
    presenter = await presenterCreated;
    observeParticipantSafeFrames(presenter);
    await expect(presenter).toHaveURL(/\/present\//);
    await expect(presenter.getByText(session.code, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Start round", exact: true }).click();
    await expect(
      participant.getByRole("heading", {
        name: "Diagnostic: compare 4 parts with 2 reference parts.",
      }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Recovery Pack card actions" })).toHaveCount(0);
    await participant.getByLabel("Numeric response").fill("3");
    await participant.getByRole("button", { name: "Submit response" }).click();
    await expect(participant.getByText("Answer received and saved.")).toBeVisible();
    await page.getByRole("button", { name: "Lock answers", exact: true }).click();
    await expect(page.getByRole("region", { name: "Recovery Pack card actions" })).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal answer", exact: true }).click();

    const picker = page.getByRole("region", { name: "Recovery Pack card actions", exact: true });
    await expect(picker).toBeVisible();
    await expect(
      picker.getByRole("button", { name: "Work an example with selected card" }),
    ).toBeDisabled();
    await picker
      .getByLabel("Recovery Pack card", { exact: true })
      .selectOption({ label: "1. Contrast two ratios · version 1" });
    await expect(
      picker.getByRole("region", { name: "Recovery Pack card preview (host only)" }),
    ).toContainText(cardBody);
    for (const target of [participant, presenter]) {
      await expect(target.getByRole("region", { name: "Active Recovery Pack card" })).toHaveCount(
        0,
      );
      await expect(target.getByText(hiddenBody, { exact: true })).toHaveCount(0);
    }
    selectedCardStarted = true;
    await picker.getByRole("button", { name: "Work an example with selected card" }).click();
    for (const target of [page, participant, presenter]) {
      const active = target.getByRole("region", { name: "Active Recovery Pack card", exact: true });
      await expect(active.getByRole("heading", { name: "Contrast two ratios" })).toBeVisible();
      await expect(active).toContainText(cardBody);
      await expect(active).toContainText("Facilitator reference · Example 1");
      await expect(active.locator("script")).toHaveCount(0);
      await expect(target.getByText(hiddenBody, { exact: true })).toHaveCount(0);
      expect((await new AxeBuilder({ page: target }).analyze()).violations).toEqual([]);
    }
    await participant.reload();
    await presenter.reload();
    for (const target of [participant, presenter]) {
      await expect(target.getByRole("region", { name: "Active Recovery Pack card" })).toContainText(
        cardBody,
      );
    }
    expect(preSelectionCardLeak).toBe(false);
    expect(unselectedCardLeak).toBe(false);

    await page.getByRole("button", { name: "Finish intervention", exact: true }).click();
    for (const target of [page, participant, presenter]) {
      await expect(target.getByRole("region", { name: "Active Recovery Pack card" })).toHaveCount(
        0,
      );
    }
    await page.getByRole("button", { name: "Open linked recheck", exact: true }).click();
    await expect(
      participant.getByRole("heading", {
        name: "Transfer: compare 10 parts with 5 reference parts.",
      }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Recovery Pack card actions" })).toHaveCount(0);
    await participant.getByLabel("Numeric response").fill("2");
    await participant.getByRole("button", { name: "Submit response" }).click();
    await expect(participant.getByText("Answer received and saved.")).toBeVisible();
    await page.getByRole("button", { name: "Lock answers", exact: true }).click();
    await page.getByRole("button", { name: "Reveal answer", exact: true }).click();
    const hostSnapshot = await page.request.get(
      `${apiUrl}/v1/sessions/${session.sessionId}/snapshot?role=host`,
      { headers: { authorization: `Bearer ${session.hostToken}` } },
    );
    expect(hostSnapshot.ok()).toBeTruthy();
    const { snapshot } = (await hostSnapshot.json()) as { snapshot: SessionSnapshot };
    expect(snapshot.roundKind).toBe("linked_recheck");
    const recheckLockedAt = snapshot.checkpointTiming?.lockedAt;
    if (!recheckLockedAt) throw new Error("The linked recheck must have a saved lock time");
    await page.getByRole("button", { name: "Continue after recheck", exact: true }).click();
    await expect(page.getByText("Results are ready.")).toBeVisible();
    await page
      .getByTestId("host-command-bar")
      .getByRole("link", { name: "Open report", exact: true })
      .click();
    await page.getByRole("tab", { name: "Evidence", exact: true }).click();
    await page.getByText("Recovery story and interpretation", { exact: true }).click();
    await expect(page.getByRole("list", { name: "Intervention timeline" })).toContainText(
      `Recovery Pack v1 · card ${cardId}`,
    );
    const reportUrl = `${apiUrl}/v1/sessions/${session.sessionId}/report`;
    const reportResponse = await page.request.get(reportUrl);
    expect(reportResponse.ok()).toBeTruthy();
    const { report } = (await reportResponse.json()) as { report: Report };
    if (!("recovery" in report)) throw new Error("The live report must contain recovery evidence");
    expect(report.status).toBe("ready");
    expect(report.questions).toContainEqual(
      expect.objectContaining({
        questionId: insertion.diagnosticQuestionId,
        prompt: packVersion.content.diagnostic.prompt,
        responses: 1,
        correct: 0,
      }),
    );
    expect(report.recovery).toMatchObject([
      {
        sourceQuestionId: insertion.diagnosticQuestionId,
        recheckQuestionId: insertion.recheckQuestionId,
        recheckRoundId: snapshot.roundId,
        evidenceType: "linked_recheck",
        recovered: 1,
        initiallyIncorrectWithBoth: 1,
        smallSample: true,
      },
    ]);
    expect(report.interventions).toMatchObject([
      {
        type: "example",
        sourceRoundId: report.recovery[0]!.sourceRoundId,
        linkedRecheckRoundId: report.recovery[0]!.recheckRoundId,
        finishedAt: expect.any(String),
        recoveryPackCard: { ...packSource, insertionId: insertion.id, cardId },
      },
    ]);
    expect(unselectedCardLeak).toBe(false);
    return { packSource, packVersion, recheckLockedAt, report, reportUrl };
  } finally {
    if (presenter && !presenter.isClosed()) await presenter.close();
    await participantContext.close();
  }
}

test("Recovery Pack card and live recheck continue into same-version delayed practice", async ({
  page,
  browser,
}, testInfo) => {
  const { packSource, packVersion, recheckLockedAt, report, reportUrl } = await liveCardWorkflow(
    page,
    browser,
    testInfo,
  );
  await test.step("Complete the separately scheduled probe from the frozen live Pack version", async () => {
    const probe = packVersion.content.delayedProbe;
    if (probe?.type !== "numeric") throw new Error("The published Pack needs the numeric probe");
    const practiceGuest = await browser.newContext({ reducedMotion: "reduce" });
    try {
      // A short synthetic schedule exercises the server opening gate without changing its clock.
      const opensAt = new Date(Date.now() + 15_000);
      const closesAt = new Date(opensAt.getTime() + 60 * 60 * 1_000);
      expect(opensAt.getTime()).toBeGreaterThan(Date.parse(recheckLockedAt));
      const created = await page.request.post(
        `${apiUrl}/v1/recovery-packs/${packSource.packId}/practice-assignments`,
        {
          data: {
            sourcePackVersionId: packSource.packVersionId,
            mutationId: randomUUID(),
            accessSeed: randomBytes(32).toString("base64url"),
            timeMode: "flex",
            opensAt: opensAt.toISOString(),
            closesAt: closesAt.toISOString(),
          },
        },
      );
      expect(created.status()).toBe(201);
      const { followup, genericUrl } = (await created.json()) as {
        followup: Followup;
        genericUrl: string;
      };
      const assignmentUrl = `${apiUrl}/v1/followups/${followup.id}`;
      const token = new URLSearchParams(new URL(genericUrl).hash.slice(1)).get("token");
      const early = await practiceGuest.request.post(`${assignmentUrl}/start`, {
        headers: { authorization: `Bearer ${token}` },
        data: { attemptToken: randomBytes(32).toString("base64url") },
      });
      expect(early.status()).toBe(409);
      expect(await early.json()).toMatchObject({ error: { code: "FOLLOWUP_NOT_OPEN" } });
      const scheduled = await page.request.get(assignmentUrl);
      expect(scheduled.ok()).toBeTruthy();
      expect(await scheduled.json()).toMatchObject({ attemptCount: 0, completedAttemptCount: 0 });

      await expect
        .poll(() => Date.now(), { timeout: 20_000 })
        .toBeGreaterThanOrEqual(opensAt.getTime());
      const learner = await practiceGuest.newPage();
      await learner.goto(genericUrl);
      await expect(learner.getByRole("heading", { name: probe.prompt, exact: true })).toBeVisible();
      await learner.getByLabel("Numeric response", { exact: true }).fill(probe.correctValue);
      await learner.getByRole("button", { name: "Submit response", exact: true }).click();
      await expect(learner.getByText("Correct", { exact: true })).toBeVisible();
      await learner.getByRole("button", { name: "Finish practice", exact: true }).click();
      await expect(learner.getByText("Practice complete", { exact: true })).toBeVisible();

      const persisted = await page.request.get(assignmentUrl);
      expect(persisted.ok()).toBeTruthy();
      expect(await persisted.json()).toMatchObject({
        attemptCount: 1,
        completedAttemptCount: 1,
        followup: {
          purpose: "assignment",
          checkpointCount: 1,
          timeMode: "flex",
          opensAt: opensAt.toISOString(),
          closesAt: closesAt.toISOString(),
          sourceSessionId: null,
          sourceReportId: null,
          sourceQuizVersionId: null,
          recoveryPackSource: { ...packSource, sourceItemId: probe.id, role: "delayed_probe" },
        },
      });
      await page.goto(`/practice/${followup.id}`);
      await page.getByRole("tab", { name: "Results", exact: true }).click();
      const results = page.getByRole("tabpanel", { name: "Results", exact: true });
      for (const measure of ["Attempts", "Completed"]) {
        await expect(
          results.getByText(measure, { exact: true }).locator("..").getByRole("definition"),
        ).toHaveText("1");
      }
      await expect(
        results.getByText("Individual completion is not available for these links.", {
          exact: true,
        }),
      ).toBeVisible();
      const liveEvidence = await page.request.get(reportUrl);
      expect(liveEvidence.ok()).toBeTruthy();
      expect(await liveEvidence.json()).toMatchObject({ report });
    } finally {
      await practiceGuest.close();
    }
  });
});

test("Recovery Pack live card and linked recheck workflow @mobile", async ({
  page,
  browser,
}, testInfo) => {
  await liveCardWorkflow(page, browser, testInfo);
});
