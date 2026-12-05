import { expect, test, type Page } from "@playwright/test";
import type {
  RoundBrief,
  RoundBriefGenerationResponse,
} from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { signInBeta } from "./sign-in";

const generationPath = "/v1/authoring/round-brief/generation";
const retentionNotice =
  "Polling Pops stores the approved inputs and generated result in a private job for up to 10 minutes.";
const brief: RoundBrief = {
  title: "Inspecting urban trees",
  audience: "Park volunteers",
  durationMinutes: 12,
  language: "en-CA",
  style: "Guided observation",
  objective: "Recognize signs of drought stress.",
  assumptions: ["Volunteers can compare the example trees."],
};

type GenerationFailure = { status: number; error: { code: string } };
type JobStep =
  | { status: "pending" | "processing" | "expired" | "canceled" }
  | { status: "failed"; errorCode: string }
  | { status: "ready"; result: RoundBriefGenerationResponse };
type GenerationJobFixture = {
  steps: [JobStep, ...JobStep[]];
  admissionResponse?: "lost" | "pending" | GenerationFailure;
  firstStatusError?: GenerationFailure;
};
type GenerationStubResponse =
  RoundBriefGenerationResponse | GenerationFailure | GenerationJobFixture;
const generationFailure: GenerationJobFixture = {
  steps: [{ status: "failed", errorCode: "ROUND_BRIEF_GENERATION_FAILED" }],
};
const serviceUnavailable = {
  status: 503,
  error: { code: "ROUND_BRIEF_GENERATION_UNAVAILABLE" },
};

async function stubGeneration(
  page: Page,
  ...responses: [GenerationStubResponse, ...GenerationStubResponse[]]
) {
  const posts: { body: unknown; query: Record<string, string> }[] = [];
  const requestIds: string[] = [];
  const statusChecks: string[] = [];
  const cancellations: string[] = [];
  const jobs = new Map<string, GenerationJobFixture>();
  const expiresAt = new Date(Date.now() + 300_000).toISOString();
  await page.route(
    (url) => url.pathname === generationPath || url.pathname.startsWith(`${generationPath}/`),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const query = Object.fromEntries(url.searchParams);
      const headers = {
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-origin": new URL(page.url()).origin,
      };
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers });
      } else if (url.pathname === generationPath && request.method() === "GET") {
        await route.fulfill({ headers, json: { enabled: true } });
      } else if (url.pathname === generationPath && request.method() === "POST") {
        const { requestId, ...body } = request.postDataJSON() as { requestId: string };
        expect(requestId).toMatch(
          /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i,
        );
        posts.push({ body, query });
        requestIds.push(requestId);
        if (!jobs.has(requestId)) {
          const result = responses[posts.length - 1] ?? responses.at(-1) ?? responses[0];
          if ("status" in result) {
            await route.fulfill({ status: result.status, headers, json: { error: result.error } });
            return;
          }
          const fixture: GenerationJobFixture =
            "steps" in result
              ? { ...result, steps: [...result.steps] }
              : { steps: [{ status: "ready", result }] };
          jobs.set(requestId, fixture);
          if (fixture.admissionResponse === "lost") {
            await route.abort();
            return;
          }
          if (fixture.admissionResponse === "pending") return;
          if (fixture.admissionResponse) {
            const { status, error } = fixture.admissionResponse;
            await route.fulfill({ status, headers, json: { error } });
            return;
          }
        }
        await route.fulfill({
          status: 202,
          headers,
          json: { id: requestId, status: "pending", expiresAt },
        });
      } else {
        const [id, action] = url.pathname.slice(generationPath.length + 1).split("/");
        const fixture = jobs.get(id);
        if (!fixture) {
          await route.fulfill({ status: 404, headers });
          return;
        }
        expect(query).toEqual(posts[requestIds.indexOf(id)].query);
        if (request.method() === "POST" && action === "cancel") {
          cancellations.push(id);
          fixture.steps = [{ status: "canceled" }];
        } else {
          statusChecks.push(id);
          if (fixture.firstStatusError) {
            const { status, error } = fixture.firstStatusError;
            fixture.firstStatusError = undefined;
            await route.fulfill({ status, headers, json: { error } });
            return;
          }
        }
        const [step, next, ...remaining] = fixture.steps;
        if (next) fixture.steps = [next, ...remaining];
        await route.fulfill({ headers, json: { id, expiresAt, ...step } });
      }
    },
  );
  return { posts, requestIds, statusChecks, cancellations };
}

test("an author can generate through the queue without optional browser APIs", async ({ page }) => {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  const { requestIds, statusChecks } = await stubGeneration(page, {
    steps: [{ status: "processing" }, { status: "ready", result: { brief, summary: [] } }],
  });
  await page.addInitScript(() => {
    Reflect.deleteProperty(AbortSignal, "any");
    Reflect.deleteProperty(AbortSignal, "timeout");
    Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined });
  });

  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe your Round", exact: true })
    .fill("Plan a Round on caring for urban trees.");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  expect(requestIds).toEqual([]);
  expect(statusChecks).toEqual([]);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Round brief queued…" })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Generating the Round brief…" }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
  expect(requestIds).toHaveLength(1);
  expect(statusChecks).toEqual([requestIds[0], requestIds[0]]);
});

test("a lost admission response is recovered with the original request ID", async ({ page }) => {
  const { requestIds, statusChecks } = await stubGeneration(page, {
    steps: [{ status: "ready", result: { brief, summary: [] } }],
    admissionResponse: "lost",
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn’t confirm that generation started." }),
  ).toHaveText("Couldn’t confirm that generation started. Check the status or cancel generation.");
  await expect(page.getByRole("button", { name: "Back to inputs", exact: true })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Preview in this browser", exact: true }),
  ).toBeHidden();
  await expect(page.getByRole("button", { name: "Cancel generation", exact: true })).toBeEnabled();
  expect(requestIds).toHaveLength(1);
  expect(statusChecks).toEqual([]);

  await page.getByRole("button", { name: "Check generation status", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
  expect(requestIds).toHaveLength(1);
  expect(statusChecks).toEqual([requestIds[0]]);
});

test("an author can cancel uncertain admission after a status request returns unavailable", async ({
  page,
}) => {
  const { requestIds, statusChecks, cancellations } = await stubGeneration(page, {
    steps: [{ status: "pending" }],
    admissionResponse: serviceUnavailable,
    firstStatusError: { ...serviceUnavailable, status: 404 },
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await page.getByRole("button", { name: "Check generation status", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn’t confirm the generation status." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to inputs", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel generation", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Generation canceled." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to inputs", exact: true })).toBeEnabled();
  expect(requestIds).toHaveLength(1);
  expect(statusChecks).toEqual([requestIds[0]]);
  expect(cancellations).toEqual([requestIds[0]]);
});

test("an author can recover a paused ready result without another approval", async ({ page }) => {
  const { requestIds, statusChecks } = await stubGeneration(page, {
    steps: [{ status: "ready", result: { brief, summary: [] } }],
    firstStatusError: { status: 503, error: { code: "ROUND_BRIEF_RESULT_PAUSED" } },
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Your Round brief is ready." }),
  ).toHaveText("Your Round brief is ready. Check the status again when AI access resumes.");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Check generation status", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
  expect(requestIds).toHaveLength(1);
  expect(statusChecks).toEqual([requestIds[0], requestIds[0]]);
});

test("a lost status response is recovered with a read and expiration needs a new approval", async ({
  page,
}) => {
  const { requestIds, statusChecks } = await stubGeneration(
    page,
    { steps: [{ status: "expired" }], firstStatusError: serviceUnavailable },
    { brief, summary: [] },
  );
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn’t confirm the generation status." }),
  ).toHaveText("Couldn’t confirm the generation status. Check again or cancel generation.");
  await page.getByRole("button", { name: "Check generation status", exact: true }).click();
  await expect(
    page.getByText("The Round brief request expired. Try again.", { exact: true }),
  ).toBeVisible();
  expect(requestIds).toHaveLength(1);
  expect(statusChecks).toEqual([requestIds[0], requestIds[0]]);

  await page.getByRole("button", { name: "Retry generation", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
  expect(requestIds).toHaveLength(2);
  expect(requestIds[1]).not.toBe(requestIds[0]);
});

test("automatic polling stops after the wait limit and leaves cancellation available", async ({
  page,
}) => {
  const { requestIds, statusChecks, cancellations } = await stubGeneration(page, {
    steps: [{ status: "pending" }],
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.clock.install();
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Round brief queued…" })).toBeVisible();

  await page.clock.fastForward(60_000);
  await expect(
    page.getByRole("button", { name: "Check generation status", exact: true }),
  ).toBeEnabled();
  const readsAfterTimeout = statusChecks.length;
  await page.clock.fastForward(5_000);
  expect(statusChecks).toHaveLength(readsAfterTimeout);
  expect(requestIds).toHaveLength(1);

  await page.getByRole("button", { name: "Cancel generation", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Generation canceled." })).toBeVisible();
  expect(cancellations).toEqual([requestIds[0]]);
});

test("an author retains revision recovery if the approval times out before a response", async ({
  page,
}) => {
  const { requestIds, statusChecks, cancellations } = await stubGeneration(page, firstGeneration, {
    steps: [{ status: "pending" }],
    admissionResponse: "pending",
  });
  await generateBriefWithSource(page);
  await page.clock.install();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const localTitle = "Facilitator's working title";
  await title.fill(localTitle);
  await page.getByRole("button", { name: "Revise brief", exact: true }).click();
  await page.getByRole("textbox", { name: "Revision prompt", exact: true }).fill(revisionPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate revision", exact: true }).click();
  await expect.poll(() => requestIds.length).toBe(2);
  await page.clock.fastForward(60_000);
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn’t confirm that generation started." }),
  ).toHaveText("Couldn’t confirm that generation started. Check the status or cancel generation.");
  await expect(
    page.getByRole("button", { name: "Check generation status", exact: true }),
  ).toBeEnabled();
  const cancelRevision = page.getByRole("button", { name: "Cancel revision", exact: true });
  await expect(cancelRevision).toBeDisabled();
  await page.getByRole("button", { name: "Cancel generation", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Generation canceled." })).toBeVisible();
  await cancelRevision.click();
  await expect(title).toHaveValue(localTitle);
  expect(requestIds).toHaveLength(2);
  expect(statusChecks).toEqual([requestIds[0]]);
  expect(cancellations).toEqual([requestIds[1]]);
});

test("an author can preview locally when the availability check times out", async ({ page }) => {
  const prompt = "Plan a Round on caring for urban trees.";
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  let availabilityRequested = false;
  await page.route(
    (url) => url.pathname === generationPath,
    () => {
      availabilityRequested = true;
      // Leave the availability request pending until the authoring page cancels it.
    },
  );
  await page.clock.install();

  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(prompt);
  await expect.poll(() => availabilityRequested).toBe(true);
  await expect(
    page.getByRole("button", { name: "Checking current inputs…", exact: true }),
  ).toBeDisabled();
  await page.clock.fastForward(8_000);

  await page.getByRole("button", { name: "Preview Round brief", exact: true }).click({
    timeout: 3_000,
  });
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    prompt,
  );
});

test("an author approves only selected document excerpts and sees the exact citation @mobile", async ({
  page,
}) => {
  const prompt = "Plan a Round for volunteers inspecting urban trees.";
  const sourceName = "Tree inspection notes.pdf";
  const omittedText = "A different handout covers tool maintenance.";
  const selectedText = "Wilting leaves can indicate drought stress in young trees.";
  const quote = "Wilting leaves can indicate drought stress";
  const summaryText = "Volunteers can look for wilting leaves during an inspection.";
  const { posts } = await stubGeneration(page, {
    brief,
    summary: [{ text: summaryText, citations: [{ sourceId: "page-2", quote }] }],
  });
  await page.route("**/v1/authoring/round-brief/document", async (route) => {
    const headers = {
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-origin": new URL(page.url()).origin,
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    await route.fulfill({
      headers,
      json: {
        sourceType: "pdf",
        sourceName,
        sections: [
          { id: "page-1", locator: "page 1", text: omittedText, truncated: false },
          { id: "page-2", locator: "page 2", text: selectedText, truncated: true },
        ],
        truncated: true,
      },
    });
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  const apiOrigin = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
  const account = await page.request.get(`${apiOrigin}/v1/auth/me`);
  expect(account.ok()).toBe(true);
  const { creator } = (await account.json()) as {
    creator: { userId: string; workspaceId: string };
  };
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(prompt);
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Document", exact: true }).click();
  await page.getByLabel("Choose document", { exact: true }).setInputFiles({
    name: sourceName,
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\nSynthetic test document.\n%%EOF"),
  });
  await page.getByRole("button", { name: "Scan and inspect document", exact: true }).click();
  await page.getByRole("checkbox", { name: "page 2", exact: true }).check();
  const reviewButton = page.getByRole("button", { name: "Review turn inputs", exact: true });
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const approve = page.getByRole("button", { name: "Approve and generate", exact: true });
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await reviewButton.click();
  await expect(review.getByText(/local Ollama model/)).toBeVisible();
  await expect(review.getByText(retentionNotice, { exact: true })).toBeVisible();
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await expect(review.getByText("English (Canada)", { exact: true })).toBeVisible();
  await expect(review.getByText(selectedText, { exact: true })).toBeVisible();
  await expect(review.getByText(omittedText, { exact: true })).toBeHidden();
  await expect(title).toBeHidden();
  expect(posts).toEqual([]);
  await page.getByRole("button", { name: "Back to inputs", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "page 2", exact: true })).toBeChecked();
  await reviewButton.click();
  expect(posts).toEqual([]);

  await approve.click();
  await expect(title).toHaveValue(brief.title);
  await expect(title).toBeEditable();
  await expect(page.getByRole("heading", { name: "Round brief", exact: true })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    brief.objective,
  );
  const summary = page.getByRole("region", { name: "Source summary", exact: true });
  await expect(summary.getByText(/AI-generated summary/)).toBeVisible();
  await expect(summary.getByText(summaryText, { exact: true })).toBeVisible();
  await expect(summary.getByText("page 2", { exact: true })).toBeVisible();
  await expect(summary.getByText(quote, { exact: true })).toBeVisible();
  expect(posts).toEqual([
    {
      body: {
        prompt,
        language: "en-CA",
        excerpts: [{ id: "page-2", locator: "page 2", text: selectedText }],
      },
      query: { expectedActorId: creator.userId, expectedWorkspaceId: creator.workspaceId },
    },
  ]);
});

test("an author reviews a French prompt before generation and explicitly retries a failure", async ({
  page,
}) => {
  const prompt = "Préparer un Round sur les arbres en ville.";
  const title = "Observer les arbres urbains";
  const { posts, requestIds } = await stubGeneration(page, generationFailure, {
    brief: { ...brief, title, language: "fr-FR" },
    summary: [],
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "fr-FR");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Décrivez votre Round", exact: true }).fill(prompt);
  const reviewButton = page.getByRole("button", {
    name: "Vérifier les données de cet échange",
    exact: true,
  });
  await expect(reviewButton).toBeEnabled();
  await reviewButton.click();
  const review = page.getByRole("region", { name: "Vérifier les données de cet échange" });
  const titleField = page.getByRole("textbox", { name: "Titre", exact: true });
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await expect(review.getByText("Français", { exact: true })).toBeVisible();
  expect(posts).toEqual([]);
  await review.getByRole("button", { name: "Approuver et générer", exact: true }).click();
  const failure = page.getByText("Impossible de générer le plan du Round. Réessayez.", {
    exact: true,
  });
  await expect(failure).toBeVisible();
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await expect(titleField).toBeHidden();
  expect(posts).toHaveLength(1);
  await review.getByRole("button", { name: "Réessayer la génération", exact: true }).click();
  await expect(titleField).toHaveValue(title);
  await expect(failure).toBeHidden();
  await expect(page.getByRole("region", { name: "Résumé des sources", exact: true })).toBeHidden();
  expect(requestIds[1]).not.toBe(requestIds[0]);
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt, language: "fr-FR", excerpts: [] },
    { prompt, language: "fr-FR", excerpts: [] },
  ]);
});

test("an author can choose a browser preview after a generation failure", async ({ page }) => {
  const prompt = "Plan a Round on caring for urban trees.";
  const { posts } = await stubGeneration(page, generationFailure, { brief, summary: [] });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(prompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const browserPreview = review.getByRole("button", {
    name: "Preview in this browser",
    exact: true,
  });
  await expect(browserPreview).toBeHidden();
  await review.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(browserPreview).toBeVisible();
  await browserPreview.click();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    prompt,
  );
  await expect(page.getByRole("region", { name: "Source summary", exact: true })).toBeHidden();
  expect(posts).toHaveLength(1);
});

test("a built-in starter still uses only the browser preview when generation is available", async ({
  page,
}) => {
  const { posts } = await stubGeneration(page, { brief, summary: [] });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe your Round", exact: true })
    .fill("Plan an exit ticket on caring for urban trees.");
  await page.getByRole("button", { name: "Add sources", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Built-in starter", exact: true })
    .selectOption("exit-ticket");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  await expect(review.getByText(/browser alone builds this fixture preview/)).toBeVisible();
  await review.getByRole("button", { name: "Approve and preview", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeEditable();
  await expect(
    page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }),
  ).toHaveValue("8");
  expect(posts).toEqual([]);
});

const firstPrompt = "Plan a Round about recognizing drought stress in urban trees.";
const revisionPrompt = "Make this a short observation exercise for new volunteers.";
const firstQuote = "Wilting leaves can indicate drought stress";
const firstParaphrase = "Young trees may droop when water is scarce.";
const firstExcerpt = {
  id: "paragraph-1",
  locator: "paragraph 1",
  text: `${firstQuote} in young trees.`,
};
const secondExcerpt = {
  id: "paragraph-2",
  locator: "paragraph 2",
  text: "A layer of mulch helps soil retain moisture.",
};
const firstGeneration = {
  brief,
  summary: [
    { text: firstParaphrase, citations: [{ sourceId: firstExcerpt.id, quote: firstQuote }] },
  ],
  historyReceipt: `1796400000000.${"a".repeat(64)}`,
};
const revisedBrief = {
  ...brief,
  title: "A quick tree observation",
  audience: "New park volunteers",
  durationMinutes: 5,
};
const revisedGeneration = {
  brief: revisedBrief,
  summary: [
    {
      text: "Start with a short observation of young trees.",
      citations: [{ sourceId: firstExcerpt.id, quote: "young trees" }],
    },
  ],
};

async function generateBriefWithSource(page: Page) {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page.getByRole("textbox", { name: "Describe your Round", exact: true }).fill(firstPrompt);
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Pasted text", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Paste source text", exact: true })
    .fill(`${firstExcerpt.text}\n\n${secondExcerpt.text}`);
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: firstExcerpt.locator, exact: true }).check();
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
}

test("a follow-up approves exact history and preserves local edits after failure and cancel", async ({
  page,
}) => {
  const { posts } = await stubGeneration(
    page,
    firstGeneration,
    generationFailure,
    revisedGeneration,
  );
  await generateBriefWithSource(page);
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const objective = page.getByRole("textbox", { name: "Learning objective", exact: true });
  const localTitle = "Facilitator's unsent title";
  const localObjective = "Use the park entrance as the meeting point.";
  await title.fill(localTitle);
  await objective.fill(localObjective);

  const revise = page.getByRole("button", { name: "Revise brief", exact: true });
  const prompt = page.getByRole("textbox", { name: "Revision prompt", exact: true });
  const reviewButton = page.getByRole("button", { name: "Review turn inputs", exact: true });
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const includePrevious = review.getByRole("checkbox", {
    name: "Include previous turn",
    exact: true,
  });
  const approve = review.getByRole("button", {
    name: "Approve and generate revision",
    exact: true,
  });
  await expect(revise).toBeVisible();
  await revise.press("Enter");
  await prompt.fill(revisionPrompt);
  await reviewButton.press("Enter");
  await expect(review.getByText(revisionPrompt, { exact: true })).toBeVisible();
  await expect(review.getByText(retentionNotice, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
  await expect(review.getByText(secondExcerpt.text, { exact: true })).toBeHidden();
  await expect(includePrevious).not.toBeChecked();
  await expect(review.getByText(firstPrompt, { exact: true })).toBeHidden();

  await includePrevious.press("Space");
  await expect(review.getByText(firstPrompt, { exact: true })).toBeVisible();
  const previousBrief = review.getByRole("region", {
    name: "Previous generated brief",
    exact: true,
  });
  for (const text of [
    brief.title,
    brief.audience,
    brief.style,
    brief.objective,
    ...brief.assumptions,
  ]) {
    await expect(previousBrief.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(previousBrief.getByText(/\b12\b/)).toBeVisible();
  await expect(previousBrief.getByText(/English \(Canada\)|en-CA/)).toBeVisible();
  await expect(review.getByText(localTitle, { exact: true })).toBeHidden();
  await expect(review.getByText(localObjective, { exact: true })).toBeHidden();
  await expect(review.getByText(firstParaphrase, { exact: true })).toBeHidden();
  expect(posts).toHaveLength(1);

  await approve.press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn’t generate the Round brief. Try again." }),
  ).toBeVisible();
  expect(posts).toHaveLength(2);
  await review.getByRole("button", { name: "Back to inputs", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Cancel revision", exact: true }).press("Enter");
  await expect(title).toHaveValue(localTitle);
  await expect(objective).toHaveValue(localObjective);
  expect(posts).toHaveLength(2);

  await revise.press("Enter");
  await prompt.fill(revisionPrompt);
  await reviewButton.press("Enter");
  await expect(includePrevious).not.toBeChecked();
  await includePrevious.press("Space");
  expect(posts).toHaveLength(2);
  await approve.press("Enter");
  await expect(title).toHaveValue(revisedBrief.title);
  await expect(title).toBeEditable();
  await expect(page.getByRole("textbox", { name: "Audience", exact: true })).toHaveValue(
    revisedBrief.audience,
  );
  await expect(
    page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }),
  ).toHaveValue(String(revisedBrief.durationMinutes));
  await expect(page.getByRole("heading", { name: "Round brief", exact: true })).toBeFocused();
  const approvedRevision = {
    prompt: revisionPrompt,
    language: "en-CA",
    excerpts: [firstExcerpt],
    history: { prompt: firstPrompt, brief, receipt: firstGeneration.historyReceipt },
  };
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt: firstPrompt, language: "en-CA", excerpts: [firstExcerpt] },
    approvedRevision,
    approvedRevision,
  ]);
});

test("a follow-up with changed excerpts sends no previous prompt, brief or citations @mobile", async ({
  page,
}) => {
  const currentSummary = "Have volunteers look for mulch around the trees.";
  const { posts } = await stubGeneration(page, firstGeneration, {
    brief: revisedBrief,
    summary: [
      { text: currentSummary, citations: [{ sourceId: secondExcerpt.id, quote: "mulch" }] },
    ],
  });
  await generateBriefWithSource(page);
  const sourceSummary = page.getByRole("region", { name: "Source summary", exact: true });
  await expect(sourceSummary.getByText(firstQuote, { exact: true })).toBeVisible();
  await expect(sourceSummary.getByText(firstParaphrase, { exact: true })).toBeVisible();

  const revise = page.getByRole("button", { name: "Revise brief", exact: true });
  await expect(revise).toBeVisible();
  await revise.click();
  await page.getByRole("textbox", { name: "Revision prompt", exact: true }).fill(revisionPrompt);
  await page.getByRole("button", { name: "Remove selected excerpts", exact: true }).click();
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Pasted text", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Paste source text", exact: true })
    .fill(`${firstExcerpt.text}\n\n${secondExcerpt.text}`);
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: secondExcerpt.locator, exact: true }).check();
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  await expect(review.getByText(revisionPrompt, { exact: true })).toBeVisible();
  await expect(review.getByText(secondExcerpt.text, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeHidden();
  await expect(
    review.getByRole("checkbox", { name: "Include previous turn", exact: true }),
  ).toBeHidden();
  await expect(review.getByText(firstPrompt, { exact: true })).toBeHidden();
  await expect(review.getByText(brief.title, { exact: true })).toBeHidden();
  expect(posts).toHaveLength(1);

  await review.getByRole("button", { name: "Approve and generate revision", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    revisedBrief.title,
  );
  await expect(sourceSummary.getByText(currentSummary, { exact: true })).toBeVisible();
  await expect(sourceSummary.getByText(firstQuote, { exact: true })).toBeHidden();
  await expect(sourceSummary.getByText(firstParaphrase, { exact: true })).toBeHidden();
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt: firstPrompt, language: "en-CA", excerpts: [firstExcerpt] },
    { prompt: revisionPrompt, language: "en-CA", excerpts: [secondExcerpt] },
  ]);
});

test("an author explicitly cancels a running revision and keeps local edits", async ({ page }) => {
  const { requestIds, statusChecks, cancellations } = await stubGeneration(page, firstGeneration, {
    steps: [{ status: "processing" }],
  });
  await generateBriefWithSource(page);
  const localTitle = "Facilitator's working title";
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill(localTitle);
  await page.getByRole("button", { name: "Revise brief", exact: true }).click();
  await page.getByRole("textbox", { name: "Revision prompt", exact: true }).fill(revisionPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const approve = page.getByRole("button", { name: "Approve and generate revision", exact: true });
  await approve.click();
  await expect(
    page.getByRole("status").filter({ hasText: "Generating the Round brief…" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to inputs", exact: true })).toBeDisabled();
  expect(cancellations).toEqual([]);
  await page.getByRole("button", { name: "Cancel generation", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Generation canceled." })).toBeVisible();
  await expect(approve).toBeFocused();
  await expect(title).toHaveValue(localTitle);
  expect(cancellations).toEqual([requestIds[1]]);

  await page.clock.install();
  const readsAfterCancellation = statusChecks.length;
  await page.clock.fastForward(5_000);
  expect(statusChecks).toHaveLength(readsAfterCancellation);
  expect(requestIds).toHaveLength(2);
  await page.getByRole("button", { name: "Cancel revision", exact: true }).click();
  await expect(title).toHaveValue(localTitle);
});

test("a stale previous turn requires explicit approval again without it", async ({ page }) => {
  const { posts } = await stubGeneration(
    page,
    firstGeneration,
    { steps: [{ status: "failed", errorCode: "ROUND_BRIEF_HISTORY_STALE" }] },
    revisedGeneration,
  );
  await generateBriefWithSource(page);
  const revise = page.getByRole("button", { name: "Revise brief", exact: true });
  await expect(revise).toBeVisible();
  await revise.click();
  await page.getByRole("textbox", { name: "Revision prompt", exact: true }).fill(revisionPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  await review.getByRole("checkbox", { name: "Include previous turn", exact: true }).check();
  await review.getByRole("button", { name: "Approve and generate revision", exact: true }).click();

  const approveWithoutHistory = review.getByRole("button", {
    name: "Approve revision without previous turn",
    exact: true,
  });
  await expect(review.getByText(/The previous turn is unavailable\./)).toBeVisible();
  await expect(review.getByText(revisionPrompt, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
  await expect(review.getByText(firstPrompt, { exact: true })).toBeHidden();
  await expect(approveWithoutHistory).toBeEnabled();
  expect(posts).toHaveLength(2);

  await approveWithoutHistory.click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    revisedBrief.title,
  );
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt: firstPrompt, language: "en-CA", excerpts: [firstExcerpt] },
    {
      prompt: revisionPrompt,
      language: "en-CA",
      excerpts: [firstExcerpt],
      history: { prompt: firstPrompt, brief, receipt: firstGeneration.historyReceipt },
    },
    { prompt: revisionPrompt, language: "en-CA", excerpts: [firstExcerpt] },
  ]);
});

test("an oversized previous turn requires explicit reapproval and stays available for shorter inputs", async ({
  page,
}) => {
  const oversizedHistory = { status: 422, error: { code: "ROUND_BRIEF_HISTORY_TOO_LARGE" } };
  const { posts } = await stubGeneration(
    page,
    firstGeneration,
    oversizedHistory,
    oversizedHistory,
    revisedGeneration,
  );
  await generateBriefWithSource(page);
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const localTitle = "Facilitator's working title";
  await title.fill(localTitle);

  await page.getByRole("button", { name: "Revise brief", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "Revision prompt", exact: true });
  const reviewInputs = page.getByRole("button", { name: "Review turn inputs", exact: true });
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const includePrevious = review.getByRole("checkbox", {
    name: "Include previous turn",
    exact: true,
  });
  const approve = review.getByRole("button", {
    name: "Approve and generate revision",
    exact: true,
  });
  const approveWithoutHistory = review.getByRole("button", {
    name: "Approve revision without previous turn",
    exact: true,
  });

  await prompt.fill(revisionPrompt);
  await reviewInputs.click();
  await includePrevious.check();
  await approve.click();

  await expect(review.getByRole("alert")).toHaveText(/The previous turn is too large to include/);
  await expect(approveWithoutHistory).toBeEnabled();
  await expect(review.getByText(revisionPrompt, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
  await expect(review.getByText(firstPrompt, { exact: true })).toBeHidden();
  await expect(title).toHaveValue(localTitle);
  expect(posts).toHaveLength(2);

  await review.getByRole("button", { name: "Back to inputs", exact: true }).click();
  await expect(prompt).toHaveValue(revisionPrompt);
  const shorterPrompt = "Shorten the observation exercise.";
  await prompt.fill(shorterPrompt);
  await reviewInputs.click();
  await expect(includePrevious).not.toBeChecked();
  await includePrevious.check();
  await approve.click();

  await expect(approveWithoutHistory).toBeEnabled();
  await expect(review.getByText(shorterPrompt, { exact: true })).toBeVisible();
  await expect(title).toHaveValue(localTitle);
  expect(posts).toHaveLength(3);
  await approveWithoutHistory.click();
  await expect(title).toHaveValue(revisedBrief.title);

  const history = { prompt: firstPrompt, brief, receipt: firstGeneration.historyReceipt };
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt: firstPrompt, language: "en-CA", excerpts: [firstExcerpt] },
    { prompt: revisionPrompt, language: "en-CA", excerpts: [firstExcerpt], history },
    { prompt: shorterPrompt, language: "en-CA", excerpts: [firstExcerpt], history },
    { prompt: shorterPrompt, language: "en-CA", excerpts: [firstExcerpt] },
  ]);
});

test("oversized current inputs can be edited or previewed in the browser", async ({ page }) => {
  const { posts } = await stubGeneration(page, {
    status: 422,
    error: { code: "ROUND_BRIEF_INPUT_TOO_LARGE" },
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  const prompt = page.getByRole("textbox", { name: "Describe your Round", exact: true });
  const reviewInputs = page.getByRole("button", { name: "Review turn inputs", exact: true });
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const approve = review.getByRole("button", { name: "Approve and generate", exact: true });
  await prompt.fill(firstPrompt);
  await reviewInputs.click();
  await approve.click();

  const tooLarge = page
    .getByRole("alert")
    .filter({ hasText: "Shorten the prompt or select fewer excerpts." });
  await expect(tooLarge).toBeVisible();
  await expect(approve).toBeHidden();
  await expect(review.getByRole("button", { name: "Retry generation", exact: true })).toBeHidden();
  await expect(
    review.getByRole("button", { name: "Approve revision without previous turn", exact: true }),
  ).toBeHidden();
  expect(posts).toHaveLength(1);

  await review.getByRole("button", { name: "Back to inputs", exact: true }).click();
  await expect(prompt).toHaveValue(firstPrompt);
  await expect(tooLarge).toBeHidden();
  await reviewInputs.click();
  await approve.click();
  await expect(tooLarge).toBeVisible();
  await review.getByRole("button", { name: "Preview in this browser", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    firstPrompt,
  );
  expect(posts).toHaveLength(2);
});
