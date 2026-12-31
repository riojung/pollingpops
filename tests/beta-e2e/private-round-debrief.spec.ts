import { expect, test, type Page, type Route } from "@playwright/test";

const reportId = "00000000-0000-4000-8000-000000000081";
const sessionId = "00000000-0000-4000-8000-000000000082";
const summaryPath = `**/v1/session-summaries/round/${sessionId}`;
const question = {
  id: "question-1",
  kind: "question_accuracy",
  numerator: 3,
  denominator: 5,
  percent: 60,
};
const recovery = {
  id: "recovery-1",
  kind: "linked_recovery",
  numerator: 4,
  denominator: 6,
  percent: 66.7,
};
const initial = { ...question, id: "initial-accuracy", kind: "initial_accuracy" };
const questionFinding = {
  evidence: question,
  reportPointer: "/questions/0",
  sourceLabel: "How does a baseline help?",
};
const recoveryFinding = {
  evidence: recovery,
  reportPointer: "/recovery/1",
  sourceLabel: "Choose the stronger comparison",
};
const binding = {
  sourceKind: "round_report",
  sourceId: reportId,
  sourceRevision: "report-revision",
  disclosureRevision: 0,
  evidenceRevision: "evidence-revision",
};
const current = {
  ...recoveryFinding,
  binding,
  revision: 1,
  updatedAt: "2026-11-03T12:00:00.000Z",
  observation: "The worked example helped.",
  nextAction: "Start the next Round with a new example.",
};

function fulfillJson(route: Route, json: object, status = 200) {
  return route.fulfill({
    status,
    json,
    headers: {
      "access-control-allow-origin": new URL(route.request().frame().url()).origin,
      "access-control-allow-credentials": "true",
    },
  });
}

async function mockReport(page: Page) {
  let role = "editor";
  const workspaceId = "00000000-0000-4000-8000-000000000083";
  await page.route(/^http:\/\/127\.0\.0\.1:\d+\/v1\/auth\/session(?:\/activity)?$/, (route) => {
    const now = Date.now();
    return fulfillJson(route, {
      session: {
        sessionId: "00000000-0000-4000-8000-000000000084",
        workspaceId,
        serverNow: new Date(now).toISOString(),
        lastActivityAt: new Date(now).toISOString(),
        warningAt: new Date(now + 240_000).toISOString(),
        expiresAt: new Date(now + 300_000).toISOString(),
        absoluteExpiresAt: new Date(now + 600_000).toISOString(),
        policy: { idleTimeoutMinutes: 5, warningDurationSeconds: 60 },
      },
    });
  });
  await page.route("**/v1/auth/me", (route) =>
    fulfillJson(route, {
      creator: { role, workspaceId },
      productFeatures: { uxBeta: false, workspaceShell: false },
    }),
  );
  await page.route("**/v1/session-summaries/features?**", (route) =>
    fulfillJson(route, { enabled: false }),
  );
  await page.route(`**/v1/reports/${reportId}`, (route) =>
    fulfillJson(route, {
      report: {
        id: reportId,
        sessionId,
        schemaVersion: 1,
        status: "ready",
        generatedAt: "2026-11-03T12:00:00.000Z",
        expiresAt: "2099-11-03T12:00:00.000Z",
        metrics: {
          participantCount: 11,
          completedCount: 11,
          answerCount: 11,
          accuracyPercent: 60,
        },
        questions: [],
        participants: [],
      },
      entitlements: null,
      followup: null,
    }),
  );
  await page.route(`${summaryPath}/debrief-availability`, (route) =>
    fulfillJson(
      route,
      role === "editor" ? { enabled: true, reportId } : { enabled: false, reportId: null },
    ),
  );
  return async () => {
    role = "viewer";
    await page.evaluate(() => window.dispatchEvent(new Event("pollingpops:auth-change")));
  };
}

test("reviews one measured finding, saves privately, and reloads after a revision conflict", async ({
  page,
}) => {
  await page.setViewportSize({ width: 350, height: 610 });
  await mockReport(page);
  let debrief: typeof current | null = null;
  let writeCount = 0;
  let reads = 0;
  const selections: string[][] = [];
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith(`/v1/session-summaries/round/${sessionId}/`)) {
      privateRequests.push(pathname.split("/").pop()!);
    }
  });
  await page.route(`${summaryPath}/evidence-review`, (route) => {
    const { evidenceIds } = route.request().postDataJSON();
    selections.push(evidenceIds);
    return fulfillJson(route, {
      reportId,
      expiresAt: "2099-11-03T12:00:00.000Z",
      eligibleEvidence: [initial, question, recovery],
      initialAccuracyRequires: [question.id],
      selectedEvidence: evidenceIds.includes(recovery.id) ? [recovery] : [],
      ineligibleEvidenceIds: [],
      binding: evidenceIds.length > 0 ? binding : null,
    });
  });
  await page.route(`${summaryPath}/debrief`, async (route) => {
    if (route.request().method() === "GET") {
      reads++;
      return fulfillJson(
        route,
        debrief
          ? { current: debrief, findings: [] }
          : {
              current: null,
              findings: [questionFinding, recoveryFinding],
              reportId,
              sourceRevision: binding.sourceRevision,
            },
      );
    }
    expect(route.request().method()).toBe("PUT");
    const request = route.request().postDataJSON();
    writeCount++;
    if (writeCount <= 2) {
      expect(request).toEqual({
        expectedRevision: 0,
        evidenceId: recovery.id,
        expectedBinding: binding,
        observation: current.observation,
        nextAction: current.nextAction,
      });
      debrief = current;
      if (writeCount === 1) return route.abort("failed");
      return fulfillJson(route, { current: debrief });
    }
    expect(request).toEqual({
      expectedRevision: 1,
      evidenceId: recovery.id,
      expectedBinding: binding,
      observation: "Unsaved edits",
      nextAction: current.nextAction,
    });
    debrief = { ...current, revision: 2, observation: "Updated in another tab." };
    return fulfillJson(
      route,
      { error: { code: "DEBRIEF_CHANGED", message: "Revision changed" } },
      409,
    );
  });
  await page.goto(`/report/${reportId}`);
  const entry = page.getByRole("button", { name: "Private debrief", exact: true });
  await expect(entry).toBeVisible();
  expect(reads).toBe(0);
  expect(new Set(privateRequests)).toEqual(new Set(["debrief-availability"]));
  await entry.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Private Round debrief" });
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  const picker = dialog.getByRole("combobox", { name: "Choose a report finding" });
  await expect(picker.getByRole("option", { name: "Round initial accuracy" })).toHaveCount(0);
  await expect(
    picker.getByRole("option", { name: "Question 1 · How does a baseline help?" }),
  ).toHaveCount(1);
  const recoveryLabel = "Linked recheck (recovery row 2) for “Choose the stronger comparison”";
  await expect(picker.getByRole("option", { name: recoveryLabel })).toHaveCount(1);
  await expect(picker.getByRole("option", { name: /^Linked recheck 1/ })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  await picker.selectOption(recovery.id);
  const finding = dialog.getByRole("region", { name: "Measured evidence" });
  const save = dialog.getByRole("button", { name: "Save private debrief" });
  const observation = dialog.getByRole("textbox", { name: "Observation", exact: true });
  const nextAction = dialog.getByRole("textbox", { name: "Next action", exact: true });
  await expect(observation).toHaveAttribute("maxlength", "1000");
  await expect(nextAction).toHaveAttribute("maxlength", "400");
  await observation.fill(current.observation);
  await nextAction.fill(current.nextAction);
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Review finding" }).click();
  await expect(finding.getByRole("strong")).toHaveText(recoveryLabel);
  await expect(finding).toContainText(
    "4 of the 6 participants who answered the original question incorrectly and also answered the linked recheck",
  );
  await expect(finding).toContainText("66.7%");
  expect(selections).toEqual([[recovery.id]]);
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("The save could not be confirmed.");
  await expect(observation).toHaveValue(current.observation);
  await dialog.getByRole("button", { name: "Retry private save" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Private debrief saved.");
  await expect(picker).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await expect(page.getByText(current.observation)).toHaveCount(0);

  await entry.click();
  await expect(observation).toHaveValue(current.observation);
  await expect(nextAction).toHaveValue(current.nextAction);
  await expect(finding.getByRole("strong")).toHaveText(recoveryLabel);
  await expect(finding).toContainText("4 of the 6 participants");
  await observation.fill("Unsaved edits");
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("Reload the latest version");
  await expect(observation).toHaveValue("Unsaved edits");
  await expect(save).toBeDisabled();
  const readsBeforeReload = reads;
  await dialog.getByRole("button", { name: "Reload debrief" }).click();
  await expect(observation).toHaveValue("Updated in another tab.");
  expect(reads).toBe(readsBeforeReload + 1);
  expect(writeCount).toBe(3);
  expect(new Set(privateRequests)).toEqual(
    new Set(["debrief-availability", "debrief", "evidence-review"]),
  );
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test("clears private fields when access is denied and fences an in-flight read on authority change", async ({
  page,
}) => {
  const becomeViewer = await mockReport(page);
  let delayRead = false;
  let releaseRead!: () => void;
  let signalRead!: () => void;
  const readStarted = new Promise<void>((resolve) => {
    signalRead = resolve;
  });
  const readReleased = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  await page.route(`${summaryPath}/debrief`, async (route) => {
    if (route.request().method() === "PUT") {
      await fulfillJson(route, { error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
      return;
    }
    if (delayRead) {
      signalRead();
      await readReleased;
    }
    try {
      await fulfillJson(route, { current, findings: [] });
    } catch (error) {
      // The response can lose a race with the client's abort.
      if (!delayRead) throw error;
    }
  });
  await page.goto(`/report/${reportId}`);
  const entry = page.getByRole("button", { name: "Private debrief", exact: true });
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "Private Round debrief" });
  const observation = dialog.getByRole("textbox", { name: "Observation", exact: true });
  await expect(observation).toHaveValue(current.observation);
  await observation.fill("A private change");
  await dialog.getByRole("button", { name: "Save private debrief" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Private debrief is unavailable for this Round.",
  );
  await expect(observation).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  delayRead = true;
  await entry.click();
  await readStarted;
  await becomeViewer();
  releaseRead();
  await expect(dialog).toHaveCount(0);
  await expect(entry).toHaveCount(0);
  await expect(page.getByText(current.observation)).toHaveCount(0);
});

test("withholds a finding whose report changed after selection even when its counts match", async ({
  page,
}) => {
  await mockReport(page);
  let available = true;
  await page.route(`${summaryPath}/debrief`, (route) => {
    expect(route.request().method()).toBe("GET");
    return fulfillJson(route, {
      current: null,
      findings: available ? [questionFinding] : [],
      reportId,
      sourceRevision: binding.sourceRevision,
    });
  });
  await page.route(`${summaryPath}/evidence-review`, (route) => {
    const { evidenceIds } = route.request().postDataJSON();
    return fulfillJson(route, {
      reportId,
      expiresAt: "2099-11-03T12:00:00.000Z",
      eligibleEvidence: [question],
      initialAccuracyRequires: [question.id],
      selectedEvidence: evidenceIds.includes(question.id) ? [question] : [],
      ineligibleEvidenceIds: [],
      binding: { ...binding, sourceRevision: "changed-source" },
    });
  });
  await page.goto(`/report/${reportId}`);
  await page.getByRole("button", { name: "Private debrief", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Private Round debrief" });
  const finding = dialog.getByRole("region", { name: "Measured evidence" });
  const observation = dialog.getByRole("textbox", { name: "Observation", exact: true });
  await finding.getByRole("combobox").selectOption(question.id);
  await observation.fill("My own observation.");
  available = false;
  await finding.getByRole("button", { name: "Review finding" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The report finding changed");
  await expect(observation).toHaveValue("My own observation.");
  await expect(finding).not.toContainText("3 of 5");
  await expect(finding).not.toContainText("60%");
  await expect(dialog.getByRole("button", { name: "Save private debrief" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Reload debrief" }).click();
  await expect(dialog).toContainText("This Round has no eligible findings for a private debrief.");
  await expect(observation).toHaveCount(0);
});

test("requires debrief availability for the exact report and retries a failed check", async ({
  page,
}) => {
  await mockReport(page);
  let availability: object = { enabled: false, reportId: null };
  let status = 200;
  const debriefReads: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`/round/${sessionId}/debrief`)) debriefReads.push(request.url());
  });
  await page.route(`${summaryPath}/debrief-availability`, (route) =>
    fulfillJson(route, availability, status),
  );
  const waitForAvailability = () => page.waitForResponse(`${summaryPath}/debrief-availability`);

  await Promise.all([waitForAvailability(), page.goto(`/report/${reportId}`)]);
  const entry = page.getByRole("button", { name: "Private debrief", exact: true });
  await expect(entry).toHaveCount(0);
  availability = { enabled: true, reportId: sessionId };
  await Promise.all([
    waitForAvailability(),
    page.evaluate(() => window.dispatchEvent(new Event("polling-pops:workspace-updated"))),
  ]);
  await expect(entry).toHaveCount(0);
  availability = { error: { message: "Temporary failure" } };
  status = 503;
  await page.evaluate(() => window.dispatchEvent(new Event("pollingpops:auth-change")));
  const retry = page.getByRole("button", { name: "Retry private debrief check" });
  await expect(retry).toBeVisible();
  await expect(entry).toHaveCount(0);
  availability = { enabled: true, reportId };
  status = 200;
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(entry).toBeFocused();
  expect(debriefReads).toEqual([]);
});
