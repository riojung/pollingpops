import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import {
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  createReviewedBriefPresentationScene,
  ideaBoardBriefProposalRevision,
  presentationBriefProposalRevision,
  PrivatePresentationTemplateStyleResponseSchema,
  reviewedBriefInputDigest,
  roundBriefExcerptLimits,
  roundBriefProviderHeader,
  RoundBriefInputsSchema,
  RoundQuestionProposalSchema,
  sourcePresentationBriefExcerptsDigest,
  sourcePresentationBriefProposalReviewAccept,
  sourcePresentationBriefSourceDigest,
  sourceSurveyBriefProposalReviewAccept,
  surveyBriefProposalRevision,
  type ApplyRoundQuestionProposal,
  type BrandTheme,
  type PrivatePresentationTemplateImageSlot,
  type RoundBriefInputs,
  type SourcePresentationBriefProposal,
  type RoundBrief,
  type RoundBriefGenerationResponse,
  type RoundQuestionProposal,
} from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { createE01Deck, e01Slide } from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const generationPath = "/v1/authoring/round-brief/generation";
const inputsPath = "/v1/authoring/round-brief/inputs";
const api = `http://127.0.0.1:${Number(process.env.BETA_E2E_API_PORT ?? 4200)}`;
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
        "access-control-allow-headers": "content-type, " + roundBriefProviderHeader,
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

test("an author sees the cloud provider and model before approving the exact route", async ({
  page,
}) => {
  const cloudProvider = {
    provider: "claude",
    model: "claude-haiku-4-5-20251001",
    approval: "a".repeat(64),
  };
  const attempts: (string | null)[] = [];
  const { posts } = await stubGeneration(page, { brief, summary: [] });
  await page.route(
    (url) => url.pathname === generationPath,
    async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        await route.fulfill({
          headers: {
            "access-control-allow-credentials": "true",
            "access-control-allow-origin": new URL(page.url()).origin,
          },
          json: { enabled: true, cloudProvider },
        });
        return;
      }
      if (request.method() === "POST")
        attempts.push(await request.headerValue(roundBriefProviderHeader));
      await route.fallback();
    },
  );
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill("Create a Round about how young trees cope with drought.");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await expect(page.getByText(/Anthropic Claude using claude-haiku-4-5-20251001/)).toBeVisible();
  expect(posts).toHaveLength(0);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
  expect(attempts).toEqual([cloudProvider.approval]);
});

test("Survey generation refreshes its disclosure and requires another approval after a provider change", async ({
  page,
}) => {
  const former = {
    provider: "claude",
    model: "claude-haiku-4-5-20251001",
    approval: "a".repeat(64),
  };
  const current = { provider: "gemini", model: "gemini-3.5-flash-lite", approval: "b".repeat(64) };
  const revised = { ...brief, objective: "Ask volunteers about the tree inspection tools." };
  const surveyProposal = {
    basis: "reviewed-brief" as const,
    sourceDigest: reviewedBriefInputDigest(revised),
    provider: "Google Gemini",
    model: current.model,
    questions: [
      {
        question: {
          type: "poll" as const,
          prompt: "Which inspection tool would you choose?",
          choices: ["Notebook", "Reference card"],
        },
        required: false,
        citations: [],
      },
    ],
  };
  const { posts } = await stubGeneration(
    page,
    { brief, summary: [] },
    {
      brief: revised,
      summary: [],
      surveyProposal,
      surveyProposalRevision: surveyBriefProposalRevision(surveyProposal),
    },
  );
  let surveyProvider = former;
  const surveyApprovals: (string | null)[] = [];
  await page.route(
    (url) => url.pathname === generationPath,
    async (route) => {
      const request = route.request();
      if ((await request.headerValue("accept")) !== sourceSurveyBriefProposalReviewAccept) {
        await route.fallback();
        return;
      }
      const headers = {
        "access-control-allow-credentials": "true",
        "access-control-allow-origin": new URL(page.url()).origin,
      };
      if (request.method() === "GET") {
        await route.fulfill({ headers, json: { enabled: true, cloudProvider: surveyProvider } });
      } else if (request.method() === "POST") {
        const approval = await request.headerValue(roundBriefProviderHeader);
        surveyApprovals.push(approval);
        if (approval !== surveyProvider.approval) {
          await route.fulfill({
            status: 409,
            headers,
            json: { error: { code: "ROUND_BRIEF_PROVIDER_CHANGED" } },
          });
        } else await route.fallback();
      } else await route.fallback();
    },
  );

  await openPromptOnlyBrief(page);
  await page
    .getByRole("textbox", { name: "Learning objective", exact: true })
    .fill(revised.objective);
  await page.getByRole("button", { name: "Review Survey inputs", exact: true }).click();
  const review = page.getByRole("region", { name: "Review Survey inputs", exact: true });
  const generate = review.getByRole("button", { name: "Generate Survey questions", exact: true });
  await expect(review.getByText(/Anthropic Claude using claude-haiku/)).toBeVisible();

  surveyProvider = current;
  await generate.click();
  await expect(review.getByText(/Google Gemini using gemini-3.5-flash-lite/)).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "The AI provider changed." }),
  ).toBeVisible();
  await expect(review.getByText(revised.objective, { exact: true })).toBeVisible();
  expect(surveyApprovals).toEqual([former.approval]);
  expect(posts).toHaveLength(1);

  await generate.click();
  await expect(
    page.getByRole("region", { name: "Review Survey questions", exact: true }),
  ).toBeVisible();
  expect(surveyApprovals).toEqual([former.approval, current.approval]);
});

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
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill("Plan a Round on caring for urban trees.");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  expect(requestIds).toEqual([]);
  expect(statusChecks).toEqual([]);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Creation brief queued…" }),
  ).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Generating the creation brief…" }),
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(firstPrompt);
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(firstPrompt);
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Your creation brief is ready." }),
  ).toHaveText("Your creation brief is ready. Check the status again when AI access resumes.");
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn’t confirm the generation status." }),
  ).toHaveText("Couldn’t confirm the generation status. Check again or cancel generation.");
  await page.getByRole("button", { name: "Check generation status", exact: true }).click();
  await expect(
    page.getByText("The creation brief request expired. Try again.", { exact: true }),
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(firstPrompt);
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Creation brief queued…" }),
  ).toBeVisible();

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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(prompt);
  await expect.poll(() => availabilityRequested).toBe(true);
  await expect(
    page.getByRole("button", { name: "Checking current inputs…", exact: true }),
  ).toBeDisabled();
  await page.clock.fastForward(8_000);

  await page.getByRole("button", { name: "Preview brief", exact: true }).click({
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(prompt);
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
  await expect(page.getByRole("heading", { name: "Creation brief", exact: true })).toBeFocused();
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
  await page
    .getByRole("textbox", { name: "Décrivez ce que vous voulez créer", exact: true })
    .fill(prompt);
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
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(prompt);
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

async function composeCatalogTurn(page: Page, prompt: string) {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  const title = "Park volunteer field notes";
  const description = "Group examples by the type of tree and the conditions where it grows.";
  const created = await page.request.post(`${api}/v1/quizzes`, { data: { title, description } });
  expect(created.status()).toBe(201);
  const { quiz } = (await created.json()) as {
    quiz: { id: string; draftRevision: number; draft: { title: string; description: string } };
  };
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(prompt);
  await page.getByRole("button", { name: "Add sources", exact: true }).click();
  await page.getByRole("combobox", { name: "Library Round", exact: true }).selectOption(quiz.id);
  await page
    .getByRole("combobox", { name: "Built-in starter", exact: true })
    .selectOption("exit-ticket");
  return { quiz, title, description };
}

async function reviewCatalogTurn(page: Page) {
  const [resolved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === inputsPath,
    ),
    page.getByRole("button", { name: "Review turn inputs", exact: true }).click(),
  ]);
  expect(resolved.status()).toBe(200);
  return RoundBriefInputsSchema.parse(await resolved.json());
}

test("a creator reviews exact catalog metadata before generating with pinned references", async ({
  page,
}) => {
  const prompt = "Plan an exit ticket on caring for urban trees.";
  const generated = { brief, summary: [], historyReceipt: `1796400000000.${"a".repeat(64)}` };
  const revision = "Make the activity shorter for new park volunteers.";
  const nextBrief = { ...brief, title: "Quick tree check" };
  const { posts } = await stubGeneration(page, generated, generated, {
    brief: nextBrief,
    summary: [],
  });
  const source = await composeCatalogTurn(page, prompt);
  const resolved = await reviewCatalogTurn(page);
  const catalog = { round: resolved.round?.ref, starter: resolved.starter?.ref };
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  for (const value of [
    prompt,
    source.title,
    source.description,
    "Exit ticket",
    "Close with a key-idea check and linked transfer question.",
    "Duration (minutes) · 8",
  ]) {
    await expect(review.getByText(value, { exact: true })).toBeVisible();
  }
  await expect(review.getByText(/Language · English/)).toBeVisible();
  await expect(review.getByText(resolved.starter?.audience ?? "")).toBeVisible();
  await expect(review.getByText(/planning context/)).toBeVisible();
  expect(posts).toEqual([]);
  await review.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toHaveValue(brief.title);
  await expect(page.getByRole("region", { name: "Source summary", exact: true })).toBeHidden();

  const revise = page.getByRole("button", { name: "Revise brief", exact: true });
  const revisionPrompt = page.getByRole("textbox", { name: "Revision prompt", exact: true });
  const includeHistory = review.getByRole("checkbox", {
    name: "Include previous turn",
    exact: true,
  });
  const approveRevision = review.getByRole("button", {
    name: "Approve and generate revision",
    exact: true,
  });
  const round = page.getByRole("combobox", { name: "Library Round", exact: true });
  const starter = page.getByRole("combobox", { name: "Built-in starter", exact: true });
  await revise.click();
  await revisionPrompt.fill(revision);
  await expect(round).toHaveValue(source.quiz.id);
  await expect(starter).toHaveValue("exit-ticket");
  expect(await reviewCatalogTurn(page)).toEqual(resolved);
  await expect(includeHistory).not.toBeChecked();
  await includeHistory.check();
  await expect(review.getByText(prompt, { exact: true })).toBeVisible();
  await approveRevision.click();
  await expect(revise).toBeEnabled();

  await revise.click();
  await revisionPrompt.fill("Use a fresh example.");
  await round.selectOption("");
  await starter.selectOption("");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await expect(includeHistory).toBeHidden();
  await expect(review.getByText(revision, { exact: true })).toBeHidden();
  await expect(review.getByText(brief.title, { exact: true })).toBeHidden();
  await expect(review.getByText(/Catalog sources changed/)).toBeVisible();
  expect(posts).toHaveLength(2);
  await approveRevision.click();
  await expect(title).toHaveValue(nextBrief.title);
  expect(posts.map(({ body }) => body)).toEqual([
    { prompt, language: "en-CA", excerpts: [], catalog },
    {
      prompt: revision,
      language: "en-CA",
      excerpts: [],
      catalog,
      history: { prompt, brief, receipt: generated.historyReceipt },
    },
    { prompt: "Use a fresh example.", language: "en-CA", excerpts: [] },
  ]);
});

const catalogStale = "ROUND_BRIEF_CATALOG_STALE";
for (const [phase, result] of [
  ["admission", { status: 422, error: { code: catalogStale } }],
  ["queue processing", { steps: [{ status: "failed", errorCode: catalogStale }] }],
] satisfies [string, GenerationStubResponse][]) {
  test(`changed catalog inputs during ${phase} require a fresh review before generation`, async ({
    page,
  }) => {
    const { posts } = await stubGeneration(page, result, { brief, summary: [] });
    const prompt = "Create a quick field check on caring for urban trees.";
    const source = await composeCatalogTurn(page, prompt);
    const reviewed = await reviewCatalogTurn(page);
    const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
    const approve = review.getByRole("button", { name: "Approve and generate", exact: true });
    const description = "Use field examples to compare water needs after a dry week.";
    const updated = await page.request.patch(`${api}/v1/quizzes/${source.quiz.id}`, {
      data: {
        draft: { ...source.quiz.draft, description },
        expectedDraftRevision: source.quiz.draftRevision,
      },
    });
    expect(updated.ok()).toBe(true);

    await approve.click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Review the current sources again" }),
    ).toBeVisible();
    await expect(approve).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Preview in this browser", exact: true }),
    ).toBeHidden();
    await expect(
      page.getByRole("textbox", { name: "Describe what you want to create", exact: true }),
    ).toHaveValue(prompt);
    expect(posts).toHaveLength(1);

    const refreshed = await reviewCatalogTurn(page);
    expect(refreshed.round?.ref).not.toEqual(reviewed.round?.ref);
    await expect(review.getByText(description, { exact: true })).toBeVisible();
    await expect(review.getByText(source.description, { exact: true })).toBeHidden();
    expect(posts).toHaveLength(1);
    await approve.click();
    await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
      brief.title,
    );
    expect(posts.map(({ body }) => body)).toEqual([
      {
        prompt,
        language: "en-CA",
        excerpts: [],
        catalog: { round: reviewed.round?.ref, starter: reviewed.starter?.ref },
      },
      {
        prompt,
        language: "en-CA",
        excerpts: [],
        catalog: { round: refreshed.round?.ref, starter: refreshed.starter?.ref },
      },
    ]);
  });
}

test("browser fallback rechecks a reviewed source and prompts to replace or remove it", async ({
  page,
}) => {
  const { posts } = await stubGeneration(page, generationFailure, { brief, summary: [] });
  const prompt = "Build a short exercise on caring for urban trees.";
  const source = await composeCatalogTurn(page, prompt);
  await reviewCatalogTurn(page);
  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  await review.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const fallback = review.getByRole("button", { name: "Preview in this browser", exact: true });
  await expect(fallback).toBeVisible();
  const archived = await page.request.post(`${api}/v1/quizzes/${source.quiz.id}/archive`, {
    data: { archived: true },
  });
  expect(archived.ok()).toBe(true);

  await fallback.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Remove or replace it, then review" }),
  ).toBeVisible();
  await expect(fallback).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: "Describe what you want to create", exact: true }),
  ).toHaveValue(prompt);
  expect(posts).toHaveLength(1);

  await page.getByRole("combobox", { name: "Library Round", exact: true }).selectOption("");
  const refreshed = await reviewCatalogTurn(page);
  expect(refreshed).toEqual({ starter: expect.anything() });
  await review.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
  expect(posts[1].body).toEqual({
    prompt,
    language: "en-CA",
    excerpts: [],
    catalog: { starter: refreshed.starter?.ref },
  });
});

test("browser fallback keeps the approved pins when input verification can be retried", async ({
  page,
}) => {
  const { posts } = await stubGeneration(page, generationFailure, { brief, summary: [] });
  const prompt = "Build a short exercise on caring for urban trees.";
  await composeCatalogTurn(page, prompt);
  const reviewed = await reviewCatalogTurn(page);
  const verifications: unknown[] = [];
  await page.route(
    (url) => url.pathname === inputsPath,
    async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      const body = route.request().postDataJSON();
      verifications.push(body);
      if (verifications.length === 1) {
        await route.abort();
        return;
      }
      await route.continue();
    },
  );

  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  const approve = review.getByRole("button", { name: "Approve and generate", exact: true });
  await approve.click();
  await review.getByRole("button", { name: "Preview in this browser", exact: true }).click();
  const alert = page.getByRole("region", { name: "Plan your content" }).getByRole("alert");
  await expect(alert).toHaveText("Couldn’t check the turn inputs. Try again.");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeHidden();
  await expect(review.getByText(/Your browser builds the preview\./)).toBeVisible();
  await expect(review.getByText(retentionNotice, { exact: true })).toBeHidden();
  await expect(approve).toBeHidden();
  await expect(review.getByRole("button", { name: "Retry generation", exact: true })).toBeHidden();

  await review.getByRole("button", { name: "Approve and preview", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    prompt,
  );
  const expectedVerification = {
    mode: "verify",
    actorId: posts[0].query.expectedActorId,
    workspaceId: posts[0].query.expectedWorkspaceId,
    round: reviewed.round?.ref,
    starter: reviewed.starter?.ref,
  };
  expect(verifications).toEqual([expectedVerification, expectedVerification]);
  expect(posts).toHaveLength(1);
});

test("stalled browser fallback verification times out and allows editing inputs", async ({
  page,
}) => {
  const { posts } = await stubGeneration(page, generationFailure);
  const prompt = "Build a short exercise on caring for urban trees.";
  const { quiz } = await composeCatalogTurn(page, prompt);
  await reviewCatalogTurn(page);
  let verificationRequests = 0;
  await page.route(
    (url) => url.pathname === inputsPath,
    async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      verificationRequests++;
      // Leave verification pending until it times out or the author goes back.
    },
  );

  const review = page.getByRole("region", { name: "Review turn inputs", exact: true });
  await review.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const fallback = review.getByRole("button", { name: "Preview in this browser", exact: true });
  await expect(fallback).toBeVisible();
  await page.clock.install();
  await fallback.click();
  await expect.poll(() => verificationRequests).toBe(1);
  const back = review.getByRole("button", { name: "Back to inputs", exact: true });
  await expect(back).toBeEnabled();
  await expect(
    review.getByRole("button", { name: "Checking current inputs…", exact: true }),
  ).toBeDisabled();

  await page.clock.fastForward(8_000);
  const alert = page.getByRole("region", { name: "Plan your content" }).getByRole("alert");
  await expect(alert).toHaveText("Couldn’t check the turn inputs. Try again.");
  await review.getByRole("button", { name: "Approve and preview", exact: true }).click();
  await expect.poll(() => verificationRequests).toBe(2);
  await back.click();
  const input = page.getByRole("textbox", {
    name: "Describe what you want to create",
    exact: true,
  });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(prompt);
  await expect(page.getByRole("combobox", { name: "Library Round", exact: true })).toHaveValue(
    quiz.id,
  );
  await expect(review).toBeHidden();
  await expect(alert).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeHidden();
  expect(posts).toHaveLength(1);
});

async function openPromptOnlyBrief(page: Page) {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill("Plan an exercise for volunteers inspecting urban trees.");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
}

for (const format of ["Presentation", "Survey", "Idea Board"] as const) {
  const article = format === "Idea Board" ? "an" : "a";
  test(`an author can generate ${article} ${format} from a reviewed brief without external sources`, async ({
    page,
  }) => {
    test.skip(
      format === "Idea Board" && process.env.BETA_E2E_IDEA_BOARDS !== "true",
      "Opt-in Idea Board authoring journey",
    );
    const edited = { ...brief, objective: "Decide which young trees should be watered first." };
    const metadata = {
      basis: "reviewed-brief" as const,
      provider: "ollama",
      model: "qwen3:8b",
      sourceDigest: reviewedBriefInputDigest(edited),
    };
    const slideTitle = "Prioritize newly planted trees";
    const surveyPrompt = "How clear are the watering priorities?";
    const boardPrompt = "What signs should volunteers use to decide which trees to water first?";
    const presentationProposal = {
      ...metadata,
      slides: [
        { title: slideTitle, body: "Compare watering needs.", speakerNotes: "", citations: [] },
      ],
    };
    const surveyProposal = {
      ...metadata,
      questions: [
        {
          question: {
            type: "rating" as const,
            prompt: surveyPrompt,
            minLabel: "Unclear",
            maxLabel: "Very clear",
          },
          required: false,
          citations: [],
        },
      ],
    };
    const boardProposal = {
      ...metadata,
      suggestions: [{ kind: "prompt" as const, text: boardPrompt, citations: [] }],
    };
    const { labels, field, content, generated } =
      format === "Presentation"
        ? {
            labels: ["Generate Presentation slides", "Review Presentation slides"],
            field: "presentationBrief",
            content: slideTitle,
            generated: {
              presentationProposal,
              presentationProposalRevision: presentationBriefProposalRevision(presentationProposal),
            },
          }
        : format === "Survey"
          ? {
              labels: ["Generate Survey questions", "Review Survey questions"],
              field: "surveyBrief",
              content: surveyPrompt,
              generated: {
                surveyProposal,
                surveyProposalRevision: surveyBriefProposalRevision(surveyProposal),
              },
            }
          : {
              labels: ["Generate Idea Board setup", "Review Idea Board setup"],
              field: "boardBrief",
              content: boardPrompt,
              generated: {
                boardProposal,
                boardProposalRevision: ideaBoardBriefProposalRevision(boardProposal),
              },
            };
    const { posts } = await stubGeneration(
      page,
      { brief, summary: [] },
      { brief: edited, summary: [], ...generated },
    );
    await openPromptOnlyBrief(page);
    await page
      .getByRole("textbox", { name: "Learning objective", exact: true })
      .fill(edited.objective);
    const inputsLabel = `Review ${format} inputs`;
    await page.getByRole("button", { name: inputsLabel, exact: true }).click();
    const review = page.getByRole("region", { name: inputsLabel, exact: true });
    await expect(review.getByText(edited.objective, { exact: true })).toBeVisible();
    await expect(review.getByText(/sends only the brief shown here/)).toBeVisible();
    await expect(review.getByText("Sources for generation", { exact: true })).toBeHidden();
    expect(posts).toHaveLength(1);
    await review.getByRole("button", { name: labels[0], exact: true }).click();
    const proposal = page.getByRole("region", { name: labels[1], exact: true });
    await expect(proposal.getByText(content, { exact: true }).first()).toBeVisible();
    await expect(proposal.getByText(/has no source citations/)).toBeVisible();
    expect(posts[1].body).toEqual({
      prompt: edited.objective,
      language: edited.language,
      excerpts: [],
      briefOnly: true,
      [field]: edited,
      ...(format === "Presentation" ? { presentationInteractions: true } : {}),
    });
  });
}

test("the recommended Presentation can be saved before reviewing a distinct feedback Survey", async ({
  page,
}) => {
  const deckBrief = {
    ...brief,
    title: "Getting started with Polling Pops",
    objective: "Walk through planning a Round, then gather requests for improvements.",
  };
  const feedbackObjective = "Find out which improvements new facilitators want.";
  const feedbackBrief = {
    ...deckBrief,
    title: `${deckBrief.title} · Feedback`,
    objective: feedbackObjective,
    durationMinutes: 5,
  };
  const presentationProposal = {
    basis: "reviewed-brief" as const,
    sourceDigest: reviewedBriefInputDigest(deckBrief),
    provider: "fixture",
    model: "synthetic",
    slides: [
      {
        title: "Set your facilitation goal",
        body: "Pick a topic. Write one question that checks understanding.",
        speakerNotes: "Give authors one minute to choose a topic.",
        citations: [],
      },
    ],
  };
  const surveyProposal = {
    basis: "reviewed-brief" as const,
    sourceDigest: reviewedBriefInputDigest(feedbackBrief),
    provider: "fixture",
    model: "synthetic",
    questions: [
      {
        question: {
          type: "poll" as const,
          prompt: "Which part of your first session needs the most improvement?",
          choices: ["Creating activities", "Running the session", "Reviewing results"],
        },
        required: false,
        citations: [],
      },
    ],
  };
  const { posts } = await stubGeneration(
    page,
    {
      brief: deckBrief,
      summary: [],
      creationIntent: { format: "presentation", followUpSurvey: feedbackObjective },
    },
    {
      brief: deckBrief,
      summary: [],
      presentationProposal,
      presentationProposalRevision: presentationBriefProposalRevision(presentationProposal),
    },
    {
      brief: feedbackBrief,
      summary: [],
      surveyProposal,
      surveyProposalRevision: surveyBriefProposalRevision(surveyProposal),
    },
  );
  const savedPresentation = randomUUID();
  let saved: unknown;
  await page.route("**/v1/presentations/source-brief-drafts", async (route) => {
    const headers = {
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "OPTIONS, POST",
      "access-control-allow-origin": new URL(page.url()).origin,
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    saved = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      headers,
      json: { presentation: { id: savedPresentation } },
    });
  });
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  await page
    .getByRole("textbox", { name: "Describe what you want to create" })
    .fill(
      "Create a presentation about using Polling Pops, then add a survey about feature improvements.",
    );
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();

  const plan = page.getByRole("region", { name: "Creation brief", exact: true });
  await expect(plan.getByText("Recommended format", { exact: true })).toBeVisible();
  await expect(plan.getByText("Presentation", { exact: true })).toBeVisible();
  const recommended = plan.getByRole("button", { name: "Review Presentation inputs", exact: true });
  await expect(recommended).toHaveClass("button");
  await expect(plan.getByText(feedbackObjective, { exact: true })).toBeVisible();
  await recommended.click();
  await page.getByRole("button", { name: "Generate Presentation slides", exact: true }).click();

  const presentation = page.getByRole("region", {
    name: "Review Presentation slides",
    exact: true,
  });
  await presentation.getByRole("checkbox", { name: /Set your facilitation goal/ }).check();
  await presentation
    .getByRole("button", { name: "Create Presentation draft", exact: true })
    .click();
  await expect(presentation.getByRole("link", { name: "Open Presentation draft" })).toHaveAttribute(
    "href",
    `/presentation/${savedPresentation}`,
  );
  expect(saved).toMatchObject({ reviewed: true, slideIndices: [0] });
  expect(posts).toHaveLength(2);
  await presentation.getByRole("button", { name: "Review follow-up Survey" }).click();

  const inputs = page.getByRole("region", { name: "Review Survey inputs", exact: true });
  await expect(inputs.getByText(feedbackBrief.title, { exact: true })).toBeVisible();
  await expect(inputs.getByText(feedbackObjective, { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);
  await inputs.getByRole("button", { name: "Generate Survey questions", exact: true }).click();
  const survey = page.getByRole("region", { name: "Review Survey questions", exact: true });
  await expect(
    survey.getByText(surveyProposal.questions[0].question.prompt, { exact: true }).first(),
  ).toBeVisible();
  expect(posts[2].body).toMatchObject({
    surveyBrief: feedbackBrief,
    briefOnly: true,
    excerpts: [],
  });
});

test("a prompt-only author can choose the browser preview without a second job", async ({
  page,
}) => {
  const { posts } = await stubGeneration(page, { brief, summary: [] });
  await openPromptOnlyBrief(page);
  await page.getByRole("button", { name: "Review Presentation inputs", exact: true }).click();
  await page.getByRole("button", { name: "Preview in this browser", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review Presentation slides" })).toBeVisible();
  expect(posts).toHaveLength(1);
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
const secondParaphrase = "Have volunteers look for mulch around the trees.";
const revisedGenerationWithChangedExcerpt = {
  brief: revisedBrief,
  summary: [
    { text: secondParaphrase, citations: [{ sourceId: secondExcerpt.id, quote: "mulch" }] },
  ],
};

async function generateBriefWithSource(page: Page, prompt = firstPrompt) {
  await signInBeta(page, undefined, { returnTo: "/create" });
  await specialistLocale(page, "en-CA");
  await page.goto("/create/ai");
  const review = page.getByRole("button", { name: "Review turn inputs", exact: true });
  await expect(review).toBeVisible();
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill(prompt);
  await selectTreeExcerpt(page, firstExcerpt.locator);
  await review.click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);
}

async function selectTreeExcerpt(page: Page, locator: string) {
  await page.getByRole("button", { name: "Add text or document", exact: true }).click();
  await page.getByRole("button", { name: "Pasted text", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Paste source text", exact: true })
    .fill(`${firstExcerpt.text}\n\n${secondExcerpt.text}`);
  await page.getByRole("button", { name: "Inspect text", exact: true }).click();
  await page.getByRole("checkbox", { name: locator, exact: true }).check();
}

test("a cited Survey and a separate follow-up Survey keep their own inputs and focus", async ({
  page,
}) => {
  const feedbackObjective = "Ask volunteers which inspection steps need clearer instructions.";
  const { posts } = await stubGeneration(page, {
    ...firstGeneration,
    creationIntent: { format: "presentation", followUpSurvey: feedbackObjective },
  });
  await generateBriefWithSource(
    page,
    "Create a presentation on inspecting young trees, then add a survey about the instructions.",
  );

  const plan = page.getByRole("region", { name: "Creation brief", exact: true });
  const standard = plan.getByRole("button", { name: "Review Survey inputs", exact: true });
  const followUp = plan.getByRole("button", { name: "Review follow-up Survey", exact: true });
  await expect(standard).toBeVisible();
  await expect(followUp).toBeVisible();

  const review = page.getByRole("region", { name: "Review Survey inputs", exact: true });
  const back = review.getByRole("button", { name: "Back to brief", exact: true });
  await standard.click();
  await expect(review.getByText(brief.title, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
  await expect(review.getByText(secondExcerpt.text, { exact: true })).toBeHidden();
  await back.click();
  await expect(standard).toBeFocused();

  await followUp.click();
  await expect(review.getByText(feedbackObjective, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeHidden();
  await back.click();
  await expect(followUp).toBeFocused();
  expect(posts).toHaveLength(1);
});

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
    page.getByRole("alert").filter({ hasText: "Couldn’t generate the creation brief. Try again." }),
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
  await expect(page.getByRole("heading", { name: "Creation brief", exact: true })).toBeFocused();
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
  const { posts } = await stubGeneration(
    page,
    firstGeneration,
    revisedGenerationWithChangedExcerpt,
  );
  await generateBriefWithSource(page);
  const sourceSummary = page.getByRole("region", { name: "Source summary", exact: true });
  await expect(sourceSummary.getByText(firstQuote, { exact: true })).toBeVisible();
  await expect(sourceSummary.getByText(firstParaphrase, { exact: true })).toBeVisible();

  const revise = page.getByRole("button", { name: "Revise brief", exact: true });
  await expect(revise).toBeVisible();
  await revise.click();
  await page.getByRole("textbox", { name: "Revision prompt", exact: true }).fill(revisionPrompt);
  await page.getByRole("button", { name: "Remove selected excerpts", exact: true }).click();
  await selectTreeExcerpt(page, secondExcerpt.locator);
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
  await expect(sourceSummary.getByText(secondParaphrase, { exact: true })).toBeVisible();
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
    page.getByRole("status").filter({ hasText: "Generating the creation brief…" }),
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
  const prompt = page.getByRole("textbox", {
    name: "Describe what you want to create",
    exact: true,
  });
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

function questionProposalResult(approvedBrief: RoundBrief, excerpts: (typeof firstExcerpt)[] = []) {
  const recheckId = randomUUID();
  const questions = [
    "Quel signe faut-il observer sur un jeune arbre ?",
    "Quand faut-il comparer deux arbres ?",
    "Quelle observation indique un manque d’eau durant une semaine sèche ?",
    "Après une période sans pluie, quel indice examiner dans un nouveau parc ?",
  ].map((prompt, index) => ({
    id: index === 3 ? recheckId : randomUUID(),
    type: "single_select" as const,
    prompt,
    purpose: index === 2 ? "diagnostic" : "practice",
    delivery: index === 3 ? "recheck" : "main",
    confidence: index === 2 ? "required" : "off",
    conceptKeys: ["water-stress"],
    ...(index === 2 ? { linkedRecheckQuestionId: recheckId } : {}),
    choices: [
      {
        id: randomUUID(),
        label: "Feuilles flétries",
        isCorrect: true,
        feedback: "Les feuilles flétries peuvent signaler un manque d’eau.",
      },
      {
        id: randomUUID(),
        label: "Écorce brune",
        isCorrect: false,
        feedback: "La couleur de l’écorce ne permet pas de conclure.",
      },
      {
        id: randomUUID(),
        label: "Rameaux verts",
        isCorrect: false,
        feedback: "La couleur des rameaux ne renseigne pas sur le manque d’eau.",
      },
    ],
    explanation: "Vérifiez si les feuilles sont flétries.",
    basePoints: 100,
    timeLimitSeconds: 30,
    mediaId: null,
    mediaAlt: null,
  }));
  return {
    brief: approvedBrief,
    summary: [],
    proposal: RoundQuestionProposalSchema.parse({
      draft: { title: approvedBrief.title, description: approvedBrief.objective, questions },
      intervention: { title: "Observer les feuilles", body: "Comparez deux rameaux." },
      citations: questions.flatMap(({ id }) =>
        excerpts.map(({ id: sourceId, text: quote }) => ({ questionId: id, sourceId, quote })),
      ),
    }),
  } satisfies RoundBriefGenerationResponse;
}

for (const layout of ["linked", "standalone"] as const) {
  test(`a saved Round template supplies reviewed ${layout} structure and style to new question proposals`, async ({
    page,
  }) => {
    await signInBeta(page, undefined, { returnTo: "/create" });
    await specialistLocale(page, "en-CA");
    const standalone = layout === "standalone";
    const title = `Private water-stress layout (${layout})`;
    const original = questionProposalResult({ ...brief, title });
    const experiencePreset = { id: "campus", version: 1 } as const;
    function withTemplateSettings(items: RoundQuestionProposal["draft"]["questions"]) {
      const sequence = standalone ? items.slice(0, 2) : items.slice(1);
      return sequence.map((question, index) => ({
        ...question,
        timeLimitSeconds: 20 + index * 10,
        basePoints: 100 + index * 100,
        ...(standalone && {
          purpose: index === 0 ? ("diagnostic" as const) : ("practice" as const),
          choices: [
            ...question.choices,
            {
              id: randomUUID(),
              label: "Bourgeons jaunes",
              isCorrect: false,
              feedback: "Ce signe ne suffit pas.",
            },
          ].slice(0, index === 0 ? 2 : 4),
        }),
      }));
    }
    const sourceDraft = {
      ...original.proposal.draft,
      experiencePreset,
      questions: withTemplateSettings(original.proposal.draft.questions).map((question, index) => ({
        ...question,
        prompt: `Original private wording ${index + 1}`,
      })),
    };
    const created = await page.request.post(`${api}/v1/quizzes`, { data: { title } });
    expect(created.status()).toBe(201);
    const { quiz } = await created.json();
    const updated = await page.request.patch(`${api}/v1/quizzes/${quiz.id}`, {
      data: { draft: sourceDraft, expectedDraftRevision: quiz.draftRevision },
    });
    expect(updated.ok()).toBe(true);
    const { creator } = await (await page.request.get(`${api}/v1/auth/me`)).json();
    const query = new URLSearchParams({
      expectedActorId: creator.userId,
      expectedWorkspaceId: creator.workspaceId,
    });
    const templateId = randomUUID();
    const saved = await page.request.post(`${api}/v1/round-templates?${query}`, {
      data: {
        id: templateId,
        sourceId: quiz.id,
        sourceRevision: (await updated.json()).quiz.draftRevision,
      },
    });
    expect(saved.status()).toBe(201);

    const result = questionProposalResult(brief);
    const questions = withTemplateSettings(result.proposal.draft.questions);
    const { posts } = await stubGeneration(
      page,
      { brief, summary: [] },
      {
        ...result,
        proposalRevision: "a".repeat(64),
        proposal: RoundQuestionProposalSchema.parse({
          ...result.proposal,
          templateStructure: standalone ? "standalone" : true,
          ...(standalone && { intervention: undefined }),
          draft: { ...result.proposal.draft, questions, experiencePreset },
        }),
      },
    );
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto("/create/ai");
    await page.getByRole("textbox", { name: "Describe what you want to create" }).fill(firstPrompt);
    await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
    await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Add a saved Round template", exact: true }).click();
    const pick = page.getByRole("combobox", { name: "Saved Round template", exact: true });
    await pick.selectOption(templateId);
    const approve = page.getByRole("button", { name: "Generate question proposals", exact: true });
    await expect(approve).toBeDisabled();
    const [resolved] = await Promise.all([
      verifyCatalog(page),
      page.getByRole("combobox", { name: "What to reuse", exact: true }).selectOption("both"),
    ]);
    expect(resolved.status()).toBe(200);
    const seed = RoundBriefInputsSchema.parse(await resolved.json()).privateTemplate;
    expect(seed).toMatchObject({
      ref: { id: templateId, mode: "both" },
      experiencePreset,
      structure: sourceDraft.questions.map(
        ({ timeLimitSeconds, basePoints, purpose, confidence, choices }) => ({
          timeLimitSeconds,
          basePoints,
          purpose,
          confidence,
          ...(standalone && { delivery: "main", choiceCount: choices.length }),
        }),
      ),
    });
    expect(JSON.stringify(seed)).not.toContain("Original private wording");
    expect(posts).toHaveLength(1);
    await approve.click();

    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    await expect(proposal.getByRole("combobox", { name: "Experience preset" })).toHaveValue(
      "campus",
    );
    for (const question of questions)
      await expect(
        proposal.getByRole("checkbox", { name: question.prompt, exact: true }),
      ).toBeChecked();
    expect(posts[1]?.body).toMatchObject({ catalog: { privateTemplate: seed!.ref } });
    expect(JSON.stringify(posts[1]?.body)).not.toContain(title);
    await proposal.getByRole("button", { name: "Rehearse Round", exact: true }).click();
    const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });
    await expect(rehearsal.getByRole("heading", { name: questions[0]!.prompt })).toBeVisible();
    if (standalone) {
      const next = rehearsal.getByRole("button", { name: "Next checkpoint", exact: true });
      await next.click();
      await expect(rehearsal.getByRole("heading", { name: questions[1]!.prompt })).toBeVisible();
      await expect(next).toBeDisabled();
    }
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(391);
  });
}

for (const tag of ["", " @mobile"]) {
  test(`an author can rehearse a Round from question proposals${tag}`, async ({ page }) => {
    const approvedBrief = {
      ...revisedBrief,
      title: "Park walk for new volunteers",
      language: "fr-FR" as const,
    };
    const proposalResult = questionProposalResult(approvedBrief, [secondExcerpt]);
    const { draft, intervention } = proposalResult.proposal;
    const [first, second, diagnostic, recheck] = draft.questions;
    const { posts, statusChecks } = await stubGeneration(
      page,
      firstGeneration,
      revisedGenerationWithChangedExcerpt,
      proposalResult,
    );
    await generateBriefWithSource(page);
    await page.getByRole("button", { name: "Revise brief", exact: true }).click();
    await page.getByRole("textbox", { name: "Revision prompt", exact: true }).fill(revisionPrompt);
    await page.getByRole("button", { name: "Remove selected excerpts", exact: true }).click();
    await selectTreeExcerpt(page, secondExcerpt.locator);
    await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
    await page.getByRole("button", { name: "Approve and generate revision", exact: true }).click();
    const title = page.getByRole("textbox", { name: "Title", exact: true });
    await expect(title).toHaveValue(revisedBrief.title);
    await title.fill(approvedBrief.title);
    const language = page.getByRole("combobox", { name: "Language", exact: true });
    await language.selectOption(approvedBrief.language);
    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();

    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    await expect(proposal.getByText(secondExcerpt.text, { exact: true })).toHaveCount(4);
    expect(posts.at(-1)?.body).toEqual({
      prompt: approvedBrief.objective,
      language: approvedBrief.language,
      excerpts: [secondExcerpt],
      questionBrief: approvedBrief,
    });
    const sideEffects: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (
        /^(POST|PUT|PATCH|DELETE)$/.test(request.method()) &&
        /^\/v1\/(?:authoring\/round-brief\/(?:drafts|generation)|quizzes|sessions)(?:\/|$)/.test(
          pathname,
        )
      ) {
        sideEffects.push(`${request.method()} ${pathname}`);
      }
    });
    const previousStatusChecks = [...statusChecks];
    const proposalUrl = page.url();
    const start = proposal.getByRole("button", { name: "Rehearse Round", exact: true });
    await start.click();
    const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });
    const heading = rehearsal.getByRole("heading", { name: "Round rehearsal", exact: true });
    await expect(heading).toBeFocused();
    await expect(proposal).toBeHidden();
    await expect(
      rehearsal.getByText("Test only · No real responses", { exact: true }),
    ).toBeVisible();

    const presenter = rehearsal.getByRole("button", { name: "Presenter view", exact: true });
    const participant = rehearsal.getByRole("button", { name: "Participant view", exact: true });
    const next = rehearsal.getByRole("button", { name: "Next checkpoint", exact: true });
    const firstQuestion = rehearsal.getByRole("heading", { name: first.prompt, exact: true });
    const answer = rehearsal.getByRole("radio", { name: "Feuilles flétries", exact: true });
    const submit = rehearsal.getByRole("button", { name: "Test this answer", exact: true });
    const recorded = rehearsal.getByText("Test answer recorded on this device only.", {
      exact: true,
    });
    const revealed = rehearsal.getByText("Correct answer revealed", { exact: true });
    await expect(presenter).toHaveAttribute("aria-pressed", "true");
    await expect(firstQuestion).toBeVisible();
    await expect(firstQuestion).toHaveAttribute("lang", approvedBrief.language);
    await participant.click();
    await expect(participant).toHaveAttribute("aria-pressed", "true");
    await expect(revealed).toBeHidden();
    await answer.check();
    await submit.click();
    await expect(recorded).toBeVisible();
    await presenter.click();
    await rehearsal.getByRole("button", { name: "Reveal answer", exact: true }).click();
    await expect(revealed).toBeVisible();

    await next.click();
    await expect(
      rehearsal.getByRole("heading", { name: second.prompt, exact: true }),
    ).toBeVisible();
    await next.click();
    await expect(
      rehearsal.getByRole("heading", { name: diagnostic.prompt, exact: true }),
    ).toBeVisible();
    await next.click();
    await expect(rehearsal.getByText(intervention.title, { exact: true })).toBeVisible();
    await expect(rehearsal.getByText(intervention.body, { exact: true })).toBeVisible();
    await participant.click();
    await expect(
      rehearsal.getByRole("heading", { name: "Intervention", exact: true }),
    ).toBeVisible();
    await expect(rehearsal.getByText(intervention.title, { exact: true })).toBeHidden();
    await expect(rehearsal.getByText(intervention.body, { exact: true })).toBeHidden();
    await next.click();
    await expect(
      rehearsal.getByRole("heading", { name: recheck.prompt, exact: true }),
    ).toBeVisible();
    await expect(next).toBeDisabled();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);

    const back = rehearsal.getByRole("button", { name: "Back to question proposals", exact: true });
    await back.click();
    await expect(rehearsal).toBeHidden();
    await expect(
      proposal.getByRole("heading", { name: "Question proposals", exact: true }),
    ).toBeFocused();
    await expect(proposal.getByText(secondExcerpt.text, { exact: true })).toHaveCount(4);
    await expect(proposal.getByText(firstExcerpt.text, { exact: true })).toBeHidden();
    await start.click();
    await expect(presenter).toHaveAttribute("aria-pressed", "true");
    await expect(firstQuestion).toBeVisible();
    await expect(answer).not.toBeChecked();
    await expect(recorded).toBeHidden();
    await expect(revealed).toBeHidden();
    await back.click();
    await proposal.getByRole("button", { name: "Back to brief", exact: true }).click();
    await expect(title).toHaveValue(approvedBrief.title);
    await expect(language).toHaveValue(approvedBrief.language);
    await expect(page).toHaveURL(proposalUrl);
    expect(sideEffects).toEqual([]);
    expect(statusChecks).toEqual(previousStatusChecks);
  });
}

for (const tag of ["", " @mobile"]) {
  test(`an author rehearses and applies a reviewed selection with an exact retry${tag}`, async ({
    page,
  }) => {
    const brandTheme: BrandTheme = {
      organizationName: "Tree workshop",
      primaryColor: "#0B2239",
      accentColor: "#075E63",
      colorMode: "dark",
    };
    await page.route("**/v1/auth/me", async (route) => {
      const response = await route.fetch();
      if (!response.ok()) {
        await route.fulfill({ response });
        return;
      }
      await route.fulfill({ response, json: { ...(await response.json()), brandTheme } });
    });
    const result = questionProposalResult(brief, [firstExcerpt]);
    const proposalRevision = "a".repeat(64);
    const [first, second, diagnostic, recheck] = result.proposal.draft.questions;
    const { posts, requestIds } = await stubGeneration(page, firstGeneration, {
      ...result,
      proposalRevision,
    });
    await generateBriefWithSource(page);
    const created = await page.request.post(`${api}/v1/quizzes`, { data: { title: brief.title } });
    expect(created.ok()).toBe(true);
    const { quiz } = (await created.json()) as { quiz: { id: string } };
    const accessErrors = [
      { status: 404, code: "ROUND_BRIEF_DRAFT_UNAVAILABLE" },
      { status: 403, code: "UNAUTHORIZED" },
      { status: 401, code: "UNAUTHORIZED" },
      { status: 403, code: "ROUND_BRIEF_RESULT_UNAVAILABLE" },
      { status: 503, code: "ROUND_BRIEF_RESULT_PAUSED" },
    ];
    const writes: {
      path: string;
      query: Record<string, string>;
      body: {
        requestId: string;
        proposalRevision: string;
        questionIds: string[];
        experiencePresetId: string;
      };
    }[] = [];
    await page.route(
      (url) => url.pathname.startsWith(`${generationPath}/`) && url.pathname.endsWith("/apply"),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const headers = {
          "access-control-allow-credentials": "true",
          "access-control-allow-headers": "content-type",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-origin": new URL(page.url()).origin,
        };
        if (request.method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers });
          return;
        }
        expect(request.method()).toBe("POST");
        const body = request.postDataJSON() as (typeof writes)[number]["body"];
        writes.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body,
        });
        if (writes.length === 1) {
          await route.abort("failed");
          return;
        }
        const error = accessErrors[writes.length - 2];
        if (error) {
          await route.fulfill({
            status: error.status,
            headers: error.status === 503 ? { ...headers, "retry-after": "5" } : headers,
            json: { error: { code: error.code } },
          });
          return;
        }
        await route.fulfill({
          headers,
          json: {
            quiz: { id: quiz.id },
            receipt: {
              schemaVersion: 1,
              jobId: requestIds[1],
              mutationId: body.requestId,
              destination: "round",
              artifactId: quiz.id,
            },
          },
        });
      },
    );

    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();
    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    const checkbox = (prompt: string) =>
      proposal.getByRole("checkbox", { name: prompt, exact: true });
    const firstSelection = checkbox(first.prompt);
    const secondSelection = checkbox(second.prompt);
    const diagnosticSelection = checkbox(diagnostic.prompt);
    const recheckSelection = checkbox(recheck.prompt);
    const experiencePreset = proposal.getByRole("combobox", {
      name: "Experience preset",
      exact: true,
    });
    const rehearse = proposal.getByRole("button", { name: "Rehearse Round", exact: true });
    const apply = proposal.getByRole("button", { name: "Apply to new Round draft", exact: true });
    await expect(experiencePreset).toHaveValue("focus");
    await experiencePreset.selectOption("spark");
    for (const selection of [
      firstSelection,
      secondSelection,
      diagnosticSelection,
      recheckSelection,
    ])
      await expect(selection).toBeChecked();

    await firstSelection.uncheck();
    await diagnosticSelection.focus();
    await diagnosticSelection.press("Space");
    await expect(diagnosticSelection).not.toBeChecked();
    await expect(recheckSelection).not.toBeChecked();
    await expect(secondSelection).toBeChecked();
    await secondSelection.uncheck();
    await expect(rehearse).toBeDisabled();
    await expect(apply).toBeDisabled();
    await secondSelection.check();
    await rehearse.click();
    const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });
    await expect(
      rehearsal.getByRole("heading", { name: second.prompt, exact: true }),
    ).toBeVisible();
    await expect(rehearsal.getByRole("button", { name: "Next checkpoint" })).toBeDisabled();
    await rehearsal.getByRole("button", { name: "Participant view", exact: true }).click();
    const viewport = rehearsal.locator(".live-shell");
    await expect(viewport).toBeVisible();
    await expect(viewport).toHaveAttribute("data-corners", "round");
    await expect(viewport).toHaveAttribute("data-motion", "lively");
    await expect(viewport).toHaveAttribute("data-pattern", "confetti");
    await expect(viewport).toHaveAttribute("data-typography", "playful");
    await expect(viewport).toHaveCSS("--experience-color-scheme", "dark");
    await expect(viewport).toHaveCSS("--experience-primary-fill", brandTheme.primaryColor);
    await rehearsal.getByRole("button", { name: "Back to question proposals" }).click();
    await expect(experiencePreset).toHaveValue("spark");
    await expect(recheckSelection).not.toBeChecked();
    await recheckSelection.check();
    await expect(diagnosticSelection).toBeChecked();
    await expect(firstSelection).not.toBeChecked();
    await expect(
      proposal.getByText(result.proposal.intervention.body, { exact: true }),
    ).toBeVisible();
    await expect(proposal.getByText(firstExcerpt.text, { exact: true })).toHaveCount(4);
    expect(writes).toEqual([]);

    await apply.press("Enter");
    const retry = proposal.getByRole("button", { name: "Retry applying questions", exact: true });
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await expect(firstSelection).toBeDisabled();
    await expect(experiencePreset).toBeDisabled();
    await expect(experiencePreset).toHaveValue("spark");
    await expect(rehearse).toBeDisabled();
    await expect(
      proposal.getByRole("button", { name: "Back to brief", exact: true }),
    ).toBeDisabled();
    await expect(
      proposal.getByRole("button", { name: "Discard question proposals", exact: true }),
    ).toBeDisabled();
    expect(writes).toEqual([
      {
        path: `${generationPath}/${requestIds[1]}/apply`,
        query: posts[1].query,
        body: {
          requestId: expect.stringMatching(/^[\da-f-]{36}$/i),
          proposalRevision,
          questionIds: [second.id, diagnostic.id, recheck.id],
          experiencePresetId: "spark",
        },
      },
    ]);

    for (const [index, error] of accessErrors.entries()) {
      await retry.press("Enter");
      await expect.poll(() => writes.length).toBe(index + 2);
      await expect(retry).toBeEnabled();
      await expect(retry).toBeFocused();
      await expect(firstSelection).toBeDisabled();
      await expect(experiencePreset).toBeDisabled();
      await expect(experiencePreset).toHaveValue("spark");
      await expect(firstSelection).not.toBeChecked();
      await expect(secondSelection).toBeChecked();
      await expect(proposal.getByRole("alert")).toHaveText(
        error.status === 503
          ? /try again when AI access resumes/i
          : /try again when access returns/i,
      );
    }
    await retry.click();
    await expect(page).toHaveURL(new RegExp(`/quiz/${quiz.id}$`));
    await expect(page.getByRole("heading", { name: brief.title, exact: true })).toBeVisible();
    expect(writes).toEqual(Array.from({ length: accessErrors.length + 2 }, () => writes[0]));
  });
}

for (const tag of ["", " @mobile"]) {
  test(`an author edits, undoes, rehearses and retries applying question revisions${tag}`, async ({
    page,
  }) => {
    const result = questionProposalResult(brief, [firstExcerpt]);
    const [first, second, diagnostic, recheck] = result.proposal.draft.questions;
    diagnostic.choices[0]!.label = "Feuilles\nflétries";
    diagnostic.choices[1]!.label = "Écorce\r\nbrune";
    const proposalRevision = "a".repeat(64);
    const { posts, requestIds } = await stubGeneration(page, firstGeneration, {
      ...result,
      proposalRevision,
    });
    await generateBriefWithSource(page);
    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();
    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    await expect(proposal).toBeVisible();
    const card = (prompt: string) =>
      proposal
        .getByRole("article")
        .filter({ has: page.getByRole("checkbox", { name: prompt, exact: true }) });
    const rehearse = proposal.getByRole("button", { name: "Rehearse Round", exact: true });
    const apply = proposal.getByRole("button", { name: "Apply to new Round draft", exact: true });
    const back = proposal.getByRole("button", { name: "Back to brief", exact: true });
    const discard = proposal.getByRole("button", {
      name: "Discard question proposals",
      exact: true,
    });
    const edit = (prompt: string) => card(prompt).getByRole("button", { name: "Edit question" });
    const undo = (prompt: string) => card(prompt).getByRole("button", { name: "Undo last edit" });
    const editor = proposal.getByRole("form", { name: "Edit question" });
    const field = (name: string) => editor.getByRole("textbox", { name, exact: true });
    const save = editor.getByRole("button", { name: "Save question edit", exact: true });
    const validationError = editor.getByRole("alert");
    const mutations: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (
        /^(POST|PUT|PATCH|DELETE)$/.test(request.method()) &&
        /^\/v1\/(?:authoring\/round-brief\/(?:drafts|generation)|quizzes|sessions)(?:\/|$)/.test(
          pathname,
        )
      ) {
        mutations.push(`${request.method()} ${pathname}`);
      }
    });
    const writes: unknown[] = [];
    const applyPath = `${generationPath}/${requestIds[1]}/apply`;
    await page.route(
      (url) => url.pathname === applyPath,
      async (route) => {
        if (route.request().method() === "OPTIONS") {
          await route.fulfill({
            status: 204,
            headers: {
              "access-control-allow-credentials": "true",
              "access-control-allow-headers": "content-type",
              "access-control-allow-methods": "POST, OPTIONS",
              "access-control-allow-origin": new URL(page.url()).origin,
            },
          });
          return;
        }
        writes.push(route.request().postDataJSON());
        expect(Object.fromEntries(new URL(route.request().url()).searchParams)).toEqual(
          posts[1].query,
        );
        await route.abort("failed");
      },
    );

    await expect(edit(second.prompt)).toBeVisible();
    await edit(second.prompt).press("Enter");
    await expect(field("Question prompt")).toBeFocused();
    await expect(field("Question prompt")).toHaveValue(second.prompt);
    await expect(rehearse).toBeDisabled();
    await expect(apply).toBeDisabled();
    await expect(back).toBeDisabled();
    await expect(discard).toBeDisabled();
    await expect(edit(first.prompt)).toBeDisabled();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await field("Choice 2").fill(second.choices[0].label);
    await save.press("Enter");
    await expect(validationError).toBeFocused();
    await expect(field("Choice 2")).toHaveValue(second.choices[0].label);
    await field("Choice 2").fill(second.choices[1].label);
    await field("Question prompt").fill(first.prompt);
    await save.press("Enter");
    await expect(validationError).toBeFocused();
    await save.press("Enter");
    await expect(validationError).toBeFocused();
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(edit(second.prompt)).toBeFocused();
    await expect(undo(second.prompt)).toBeHidden();

    const omittedPrompt = "Where should a volunteer inspect an urban tree?";
    await edit(first.prompt).click();
    await field("Question prompt").fill(omittedPrompt);
    await save.click();
    await proposal.getByRole("checkbox", { name: omittedPrompt, exact: true }).uncheck();

    const diagnosticRevision = {
      questionId: diagnostic.id,
      prompt: "Which clue signals drought stress during a dry week?",
      explanation: diagnostic.explanation,
      choices: diagnostic.choices.map(({ label, isCorrect, feedback }) => ({
        label,
        isCorrect,
        feedback,
      })),
    };
    await edit(diagnostic.prompt).click();
    await expect(field("Choice 1")).toHaveValue("Feuilles\nflétries");
    await expect(field("Choice 2")).toHaveValue("Écorce\nbrune");
    await field("Question prompt").fill(diagnosticRevision.prompt);
    await save.click();
    await expect(
      card(diagnosticRevision.prompt).locator(`a[href="#proposed-question-${recheck.id}"]`),
    ).toBeVisible();

    const questionRevision = {
      questionId: second.id,
      prompt: "What warrants a closer look after a dry week?",
      explanation: "Compare soil moisture at the two sites.",
      choices: [
        { label: "Tree height", isCorrect: false, feedback: "Height does not show water stress." },
        { label: "Dry soil", isCorrect: true, feedback: "Dry soil indicates limited water." },
        { label: "Bark colour", isCorrect: false, feedback: "Bark colour varies by species." },
      ],
    };
    await edit(second.prompt).click();
    await field("Question prompt").fill(first.prompt);
    await save.click();
    await expect(editor.getByRole("alert")).toBeVisible();
    await field("Question prompt").fill(questionRevision.prompt);
    await field("Explanation").fill(questionRevision.explanation);
    for (const [index, choice] of questionRevision.choices.entries()) {
      await field(`Choice ${index + 1}`).fill(choice.label);
      await field(`Feedback for choice ${index + 1}`).fill(choice.feedback);
    }
    await editor.getByRole("radio", { name: "Choice 2 is correct", exact: true }).check();
    await save.click();
    const revisedCard = card(questionRevision.prompt);
    await expect(revisedCard.getByText("Original source excerpts", { exact: true })).toBeVisible();
    await expect(revisedCard.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
    await expect(
      proposal.getByText(result.proposal.intervention.body, { exact: true }),
    ).toBeVisible();
    await expect(
      proposal.getByRole("checkbox", { name: diagnosticRevision.prompt, exact: true }),
    ).toBeChecked();
    await expect(
      proposal.getByRole("checkbox", { name: recheck.prompt, exact: true }),
    ).toBeChecked();
    await edit(questionRevision.prompt).click();
    await field("Question prompt").fill("A second manual revision");
    await save.click();
    await undo("A second manual revision").click();
    await expect(edit(questionRevision.prompt)).toBeFocused();

    await rehearse.click();
    const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });
    await expect(rehearsal.getByRole("heading", { name: questionRevision.prompt })).toBeVisible();
    await rehearsal.getByRole("button", { name: "Reveal answer", exact: true }).click();
    await expect(
      rehearsal.locator("[data-correct=true]").getByText(questionRevision.choices[1].label, {
        exact: true,
      }),
    ).toBeVisible();
    await rehearsal.getByRole("button", { name: "Back to question proposals" }).click();
    await expect(revisedCard).toBeVisible();
    await expect(
      proposal.getByRole("checkbox", { name: omittedPrompt, exact: true }),
    ).not.toBeChecked();
    await back.click();
    await page.getByRole("button", { name: "View question proposals", exact: true }).click();
    await expect(revisedCard).toBeVisible();
    expect(mutations).toEqual([]);

    await apply.click();
    const retry = proposal.getByRole("button", { name: "Retry applying questions", exact: true });
    await expect(retry).toBeEnabled();
    await expect(edit(questionRevision.prompt)).toBeDisabled();
    await expect(undo(questionRevision.prompt)).toBeDisabled();
    await expect(rehearse).toBeDisabled();
    expect(writes).toEqual([
      {
        requestId: expect.stringMatching(/^[\da-f-]{36}$/i),
        proposalRevision,
        questionIds: [second.id, diagnostic.id, recheck.id],
        questionRevisions: [questionRevision, diagnosticRevision],
      },
    ]);
    await retry.click();
    await expect(retry).toBeEnabled();
    expect(writes).toEqual([writes[0], writes[0]]);
  });
}

for (const tag of ["", " @mobile"]) {
  test(`an author approves the inputs to rewrite one question and can undo the result${tag}`, async ({
    page,
  }) => {
    const result = questionProposalResult(brief, [firstExcerpt]);
    const [other, , target, recheck] = result.proposal.draft.questions;
    const proposalRevision = "a".repeat(64);
    const current = {
      questionId: target.id,
      prompt: "Which of these signs shows drought stress?",
      explanation: target.explanation,
      choices: target.choices.map(({ label, isCorrect, feedback }) => ({
        label,
        isCorrect,
        feedback: feedback!,
      })),
    };
    const direction = "Make it a short scenario about a young tree.";
    const rewrite = {
      ...current,
      prompt: "Which sign of drought stress would you check on this young tree?",
    };
    const { posts, requestIds } = await stubGeneration(
      page,
      firstGeneration,
      { ...result, proposalRevision },
      { brief, summary: [], questionRewrite: rewrite },
    );
    await generateBriefWithSource(page);
    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();
    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    const card = (prompt: string) =>
      proposal
        .getByRole("article")
        .filter({ has: page.getByRole("checkbox", { name: prompt, exact: true }) });
    await card(target.prompt).getByRole("button", { name: "Edit question", exact: true }).click();
    await proposal
      .getByRole("textbox", { name: "Question prompt", exact: true })
      .fill(current.prompt);
    await proposal.getByRole("button", { name: "Save question edit", exact: true }).click();

    const writes: string[] = [];
    page.on("request", (request) => {
      if (
        /^(POST|PUT|PATCH|DELETE)$/.test(request.method()) &&
        /^\/v1\/(?:authoring\/round-brief\/drafts|quizzes|sessions)(?:\/|$)/.test(
          new URL(request.url()).pathname,
        )
      )
        writes.push(request.url());
    });
    const start = card(current.prompt).getByRole("button", {
      name: "Rewrite with AI",
      exact: true,
    });
    await start.press("Enter");
    const instruction = page.getByRole("textbox", { name: "Rewrite direction", exact: true });
    await expect(instruction).toBeFocused();
    await instruction.fill(direction);
    await page.getByRole("button", { name: "Review rewrite inputs", exact: true }).click();
    const review = page.getByRole("region", {
      name: "Review question rewrite inputs",
      exact: true,
    });
    await expect(
      review.getByRole("heading", { name: "Review question rewrite inputs" }),
    ).toBeFocused();
    for (const text of [
      direction,
      current.prompt,
      current.explanation,
      current.choices[0]!.feedback,
      current.choices[1]!.label,
      firstExcerpt.text,
    ])
      await expect(review.getByText(text, { exact: true })).toBeVisible();
    await expect(review.getByText(other.prompt, { exact: true })).toBeHidden();
    await expect(review.getByText(secondExcerpt.text, { exact: true })).toBeHidden();
    expect(posts).toHaveLength(2);

    await review.getByRole("button", { name: "Approve and rewrite", exact: true }).click();
    const candidate = page.getByRole("region", { name: "Review suggested rewrite", exact: true });
    await expect(
      candidate.getByRole("heading", { name: "Review suggested rewrite" }),
    ).toBeFocused();
    await expect(candidate.getByText(rewrite.prompt, { exact: true })).toBeVisible();
    expect(posts[2]).toEqual({
      query: posts[1].query,
      body: {
        prompt: direction,
        language: brief.language,
        excerpts: [firstExcerpt],
        questionBrief: brief,
        questionRewrite: {
          parentJobId: requestIds[1],
          proposalRevision,
          questionId: target.id,
          currentRevision: current,
        },
      },
    });
    await candidate.getByRole("button", { name: "Discard rewrite", exact: true }).click();
    await expect(start).toBeFocused();
    await expect(card(current.prompt)).toBeVisible();

    await start.click();
    await instruction.fill(direction);
    await page.getByRole("button", { name: "Review rewrite inputs", exact: true }).click();
    await review.getByRole("button", { name: "Approve and rewrite", exact: true }).click();
    await candidate.getByRole("button", { name: "Use rewrite", exact: true }).click();
    const rewritten = card(rewrite.prompt);
    await expect(
      rewritten.getByRole("button", { name: "Rewrite with AI", exact: true }),
    ).toBeFocused();
    await expect(rewritten.getByText("Original source excerpts", { exact: true })).toBeVisible();
    await expect(rewritten.locator(`a[href="#proposed-question-${recheck.id}"]`)).toBeVisible();
    await expect(card(other.prompt)).toBeVisible();

    await proposal.getByRole("button", { name: "Rehearse Round", exact: true }).click();
    const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });
    const next = rehearsal.getByRole("button", { name: "Next checkpoint", exact: true });
    await next.click();
    await next.click();
    await expect(
      rehearsal.getByRole("heading", { name: rewrite.prompt, exact: true }),
    ).toBeVisible();
    await rehearsal
      .getByRole("button", { name: "Back to question proposals", exact: true })
      .click();

    expect(writes).toEqual([]);
    const applyPath = `${generationPath}/${requestIds[1]}/apply`;
    const applications: unknown[] = [];
    await page.route(
      (url) => url.pathname === applyPath,
      async (route) => {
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
        applications.push(route.request().postDataJSON());
        await route.fulfill({
          status: 422,
          headers,
          json: { error: { code: "VALIDATION_ERROR" } },
        });
      },
    );
    await proposal.getByRole("button", { name: "Apply to new Round draft", exact: true }).click();
    await expect(proposal.getByRole("alert")).toBeVisible();
    expect(applications).toEqual([
      {
        requestId: expect.any(String),
        proposalRevision,
        questionIds: result.proposal.draft.questions.map(({ id }) => id),
        questionRevisions: [rewrite],
      },
    ]);
    await rewritten.getByRole("button", { name: "Undo last edit", exact: true }).click();
    await expect(card(current.prompt)).toBeVisible();
    expect(posts).toHaveLength(4);
  });
}

for (const tag of ["", " @mobile"]) {
  test(`an author keeps instructional images with selected questions through rehearsal and Apply${tag}`, async ({
    browserName,
    page,
  }) => {
    const result = questionProposalResult(brief, [firstExcerpt]);
    const [first, second, diagnostic] = result.proposal.draft.questions;
    const proposalRevision = "a".repeat(64);
    const { posts, requestIds } = await stubGeneration(page, firstGeneration, {
      ...result,
      proposalRevision,
    });
    await page.route(`${api}/v1/features`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), mediaUploads: true } });
    });
    await generateBriefWithSource(page);
    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();

    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    const selection = (prompt: string) =>
      proposal.getByRole("checkbox", { name: prompt, exact: true });
    const card = (prompt: string) =>
      proposal.getByRole("article").filter({
        has: page.getByRole("checkbox", { name: prompt, exact: true }),
      });
    const altField = (prompt: string) =>
      card(prompt).getByRole("textbox", { name: "Alternative text", exact: true });
    const rehearse = proposal.getByRole("button", { name: "Rehearse Round", exact: true });
    const apply = proposal.getByRole("button", { name: "Apply to new Round draft", exact: true });
    await expect(proposal).toBeVisible();
    expect(posts[1].query).toEqual({
      expectedActorId: expect.stringMatching(/^[\da-f-]{36}$/i),
      expectedWorkspaceId: expect.stringMatching(/^[\da-f-]{36}$/i),
    });

    const origin = new URL(page.url()).origin;
    const headers = {
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-origin": origin,
    };
    const imageBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQSNT4DwAC1wGhGJcAzQAAAABJRU5ErkJggg==",
      "base64",
    );
    const images = [
      { prompt: first.prompt, alt: "Leaves on a young tree", fileName: "leaves.png" },
      { prompt: second.prompt, alt: "Two roadside trees", fileName: "two-trees.png" },
    ].map((image) => {
      const mediaId = randomUUID();
      return {
        ...image,
        mediaId,
        uploadUrl: `${origin}/test-image-upload/${mediaId}?signature=upload`,
        downloadUrl: `${origin}/test-private-images/${mediaId}?signature=download`,
      };
    });
    const [selected, omitted] = images;
    const tickets: string[] = [];
    const uploads: string[] = [];
    const finalizations: string[] = [];
    const writes: ApplyRoundQuestionProposal[] = [];
    let releaseFirstScan!: () => void;
    const firstScan = new Promise<void>((resolve) => {
      releaseFirstScan = resolve;
    });

    const routeScopedPost = (pathname: string, handle: (route: Route) => Promise<void>) =>
      page.route(
        (url) => url.pathname === pathname,
        async (route) => {
          const request = route.request();
          if (request.method() === "OPTIONS") {
            await route.fulfill({ status: 204, headers });
            return;
          }
          expect(request.method()).toBe("POST");
          expect(Object.fromEntries(new URL(request.url()).searchParams)).toEqual(posts[1].query);
          await handle(route);
        },
      );
    await routeScopedPost("/v1/media", async (route) => {
      const { mediaId, fileName, uploadUrl, alt } = images[tickets.length];
      expect(route.request().postDataJSON()).toEqual({
        fileName,
        mimeType: "image/png",
        sizeBytes: imageBytes.length,
        altText: alt,
      });
      tickets.push(mediaId);
      await route.fulfill({
        status: 201,
        headers,
        json: { mediaId, uploadUrl, expiresInSeconds: 600, scanStatus: "pending" },
      });
    });
    for (const { mediaId, uploadUrl, downloadUrl } of images) {
      await page.route(uploadUrl, async (route) => {
        expect(route.request().method()).toBe("PUT");
        expect(route.request().headers()["content-type"]).toBe("image/png");
        // WebKit's route inspection omits request bytes for uploads with a File body.
        if (browserName !== "webkit") expect(route.request().postDataBuffer()).toEqual(imageBytes);
        uploads.push(mediaId);
        await route.fulfill({ status: 204 });
      });
      const mediaPath = `/v1/media/${mediaId}`;
      const finalized = { media: { id: mediaId, scanStatus: "clean" }, downloadUrl };
      await routeScopedPost(`${mediaPath}/complete`, async (route) => {
        finalizations.push(mediaId);
        if (finalizations.length === 1) {
          await firstScan;
          await route.fulfill({ status: 409, headers, json: { error: { code: "CONFLICT" } } });
          return;
        }
        await route.fulfill({ headers, json: finalized });
      });
      await page.route(
        (url) => url.pathname === mediaPath,
        (route) => route.fulfill({ headers, json: finalized }),
      );
      await page.route(downloadUrl, (route) =>
        route.fulfill({ contentType: "image/png", body: imageBytes }),
      );
    }
    const applyPath = `${generationPath}/${requestIds[1]}/apply`;
    await routeScopedPost(applyPath, async (route) => {
      writes.push(route.request().postDataJSON() as ApplyRoundQuestionProposal);
      await route.abort("failed");
    });

    const chooseImage = async ({ prompt, alt, fileName }: (typeof images)[number]) => {
      const question = card(prompt);
      await question.getByText("Add image", { exact: true }).click();
      await altField(prompt).fill(alt);
      await question.getByLabel("Choose instructional image", { exact: true }).setInputFiles({
        name: fileName,
        mimeType: "image/png",
        buffer: imageBytes,
      });
    };
    const selectedCard = card(selected.prompt);
    try {
      await chooseImage(selected);
      await expect.poll(() => finalizations).toEqual([selected.mediaId]);
      await expect(selectedCard.getByRole("img", { name: selected.alt, exact: true })).toBeHidden();
      await expect(apply).toBeDisabled();
      await expect(rehearse).toBeDisabled();
      await proposal.getByRole("button", { name: "Back to brief", exact: true }).click();
      await page.getByRole("button", { name: "View question proposals", exact: true }).click();
      await expect(apply).toBeDisabled();
      await expect(rehearse).toBeDisabled();
    } finally {
      releaseFirstScan();
    }
    const retryScan = selectedCard.getByRole("button", { name: "Retry image scan", exact: true });
    await retryScan.click();
    await expect(selectedCard.getByRole("img", { name: selected.alt, exact: true })).toBeVisible();

    const reviewedAlt = "Wilting leaves droop from the branch of a young tree";
    await altField(selected.prompt).fill(reviewedAlt);
    await expect(selectedCard.getByRole("img", { name: reviewedAlt, exact: true })).toBeVisible();
    await chooseImage(omitted);
    await expect(
      card(omitted.prompt).getByRole("img", { name: omitted.alt, exact: true }),
    ).toBeVisible();
    await selection(omitted.prompt).uncheck();
    await selection(diagnostic.prompt).uncheck();

    await rehearse.click();
    const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });
    await expect(
      rehearsal.getByRole("heading", { name: selected.prompt, exact: true }),
    ).toBeVisible();
    const rehearsalImage = rehearsal.getByRole("img", { name: reviewedAlt, exact: true });
    await expect(rehearsalImage).toBeVisible();
    await expect(rehearsalImage).toHaveAttribute("src", selected.downloadUrl);
    await expect(rehearsalImage).toHaveJSProperty("naturalWidth", 1);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await rehearsal
      .getByRole("button", { name: "Back to question proposals", exact: true })
      .click();
    await expect(altField(selected.prompt)).toHaveValue(reviewedAlt);
    await expect(selection(omitted.prompt)).not.toBeChecked();
    expect(tickets).toEqual([selected.mediaId, omitted.mediaId]);
    expect(uploads).toEqual(tickets);
    expect(finalizations).toEqual([selected.mediaId, selected.mediaId, omitted.mediaId]);
    expect(writes).toEqual([]);

    await apply.click();
    const retryApply = proposal.getByRole("button", {
      name: "Retry applying questions",
      exact: true,
    });
    await expect(retryApply).toBeEnabled();
    await expect(altField(selected.prompt)).toBeDisabled();
    await expect(
      selectedCard.getByLabel("Choose instructional image", { exact: true }),
    ).toBeDisabled();
    await expect(
      selectedCard.getByRole("button", { name: "Remove image", exact: true }),
    ).toBeDisabled();
    await expect(rehearse).toBeDisabled();
    expect(writes).toEqual([
      {
        requestId: expect.stringMatching(/^[\da-f-]{36}$/i),
        proposalRevision,
        questionIds: [first.id],
        questionImages: [
          { questionId: first.id, mediaId: selected.mediaId, mediaAlt: reviewedAlt },
        ],
      },
    ]);
    await retryApply.click();
    await expect.poll(() => writes).toEqual([writes[0], writes[0]]);
    await expect(retryApply).toBeEnabled();
    expect(posts.map(({ body }) => body)).toEqual([
      { prompt: firstPrompt, language: "en-CA", excerpts: [firstExcerpt] },
      {
        prompt: brief.objective,
        language: brief.language,
        excerpts: [firstExcerpt],
        questionBrief: brief,
      },
    ]);
  });
}

test("a fresh Apply denial and an expired proposal unlock question proposal review", async ({
  page,
}) => {
  await stubGeneration(page, firstGeneration, {
    ...questionProposalResult(brief, [firstExcerpt]),
    proposalRevision: "a".repeat(64),
  });
  await generateBriefWithSource(page);
  const writes: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith(`${generationPath}/`) && url.pathname.endsWith("/apply"),
    async (route) => {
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
      expect(route.request().method()).toBe("POST");
      writes.push(route.request().postData() ?? "");
      if (writes.length === 2) {
        await route.abort("failed");
        return;
      }
      await route.fulfill({
        status: writes.length === 1 ? 403 : 404,
        headers,
        json: {
          error: {
            code: writes.length === 1 ? "UNAUTHORIZED" : "ROUND_BRIEF_PROPOSAL_UNAVAILABLE",
          },
        },
      });
    },
  );
  await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
  await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();
  const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
  const apply = proposal.getByRole("button", { name: "Apply to new Round draft", exact: true });
  await apply.click();
  const retry = proposal.getByRole("button", { name: "Retry applying questions", exact: true });
  const firstSelection = proposal.getByRole("checkbox").first();
  await expect(proposal.getByRole("alert")).toHaveText(/try again when access returns/i);
  await expect(retry).toBeHidden();
  await expect(firstSelection).toBeEnabled();
  await firstSelection.uncheck();
  await apply.click();
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(proposal.getByRole("alert")).toHaveText(/proposal can no longer be applied/i);
  await expect(retry).toBeHidden();
  await expect(apply).toBeDisabled();
  await expect(firstSelection).toBeEnabled();
  expect(writes).toEqual([writes[0], writes[1], writes[1]]);
  expect(JSON.parse(writes[1]).requestId).not.toBe(JSON.parse(writes[0]).requestId);
  await proposal.getByRole("button", { name: "Back to brief", exact: true }).click();
  await expect(page.getByRole("button", { name: "View question proposals" })).toBeFocused();
});

for (const scenario of ["fresh Apply", "retry after a timeout"] as const) {
  test(`a preset denial on ${scenario} allows Apply with the original preset`, async ({ page }) => {
    const timedOut = scenario === "retry after a timeout";
    const deniedAttempt = timedOut ? 2 : 1;
    const result = questionProposalResult(brief, [firstExcerpt]);
    const proposalRevision = "a".repeat(64);
    const [first, second, diagnostic, recheck] = result.proposal.draft.questions;
    const { requestIds } = await stubGeneration(page, firstGeneration, {
      ...result,
      proposalRevision,
    });
    await generateBriefWithSource(page);
    const created = await page.request.post(`${api}/v1/quizzes`, { data: { title: brief.title } });
    expect(created.ok()).toBe(true);
    const { quiz } = (await created.json()) as { quiz: { id: string } };
    const writes: ApplyRoundQuestionProposal[] = [];
    await page.route(
      (url) => url.pathname.startsWith(`${generationPath}/`) && url.pathname.endsWith("/apply"),
      async (route) => {
        const request = route.request();
        const headers = {
          "access-control-allow-credentials": "true",
          "access-control-allow-headers": "content-type",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-origin": new URL(page.url()).origin,
        };
        if (request.method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers });
          return;
        }
        expect(request.method()).toBe("POST");
        const body = request.postDataJSON() as ApplyRoundQuestionProposal;
        writes.push(body);
        if (timedOut && writes.length === 1) {
          await route.abort("timedout");
          return;
        }
        if (writes.length === deniedAttempt) {
          await route.fulfill({
            status: 403,
            headers,
            json: { error: { code: "ROUND_EXPERIENCE_UNAVAILABLE" } },
          });
          return;
        }
        await route.fulfill({
          headers,
          json: {
            quiz: { id: quiz.id },
            receipt: {
              schemaVersion: 1,
              jobId: requestIds[1],
              mutationId: body.requestId,
              destination: "round",
              artifactId: quiz.id,
            },
          },
        });
      },
    );

    await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
    await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();
    const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
    const selection = (prompt: string) =>
      proposal.getByRole("checkbox", { name: prompt, exact: true });
    const preset = proposal.getByRole("combobox", { name: "Experience preset", exact: true });
    const apply = proposal.getByRole("button", { name: "Apply to new Round draft", exact: true });
    await selection(first.prompt).uncheck();
    await preset.selectOption("spark");
    await apply.click();
    const retry = proposal.getByRole("button", { name: "Retry applying questions", exact: true });
    if (timedOut) {
      await expect(retry).toBeEnabled();
      await expect(preset).toBeDisabled();
      await expect(selection(second.prompt)).toBeDisabled();
      await retry.press("Enter");
    }
    await expect(proposal.getByRole("alert")).toHaveText(
      "Experience presets are unavailable. Apply again to save the questions with the original preset.",
    );
    await expect(preset).toHaveCount(0);
    await expect(apply).toBeEnabled();
    await expect(retry).toBeHidden();
    await expect(selection(first.prompt)).not.toBeChecked();
    for (const question of [second, diagnostic, recheck])
      await expect(selection(question.prompt)).toBeChecked();
    const approvedSelection = {
      proposalRevision,
      questionIds: [second.id, diagnostic.id, recheck.id],
    };
    expect(writes).toEqual([
      { ...approvedSelection, requestId: expect.any(String), experiencePresetId: "spark" },
      ...(timedOut ? [writes[0]] : []),
    ]);

    await apply.click();
    await expect(page).toHaveURL(new RegExp(`/quiz/${quiz.id}$`));
    expect(writes).toHaveLength(deniedAttempt + 1);
    expect(writes.at(-1)).toEqual({ ...approvedSelection, requestId: expect.any(String) });
    expect(writes.at(-1)?.requestId).not.toBe(writes[0].requestId);
  });
}

test("an author reviews the edited brief and selected excerpt before proposing questions", async ({
  page,
}) => {
  const editedBrief = {
    ...brief,
    title: "An urban tree observation walk",
    objective: "Distinguish drought stress from seasonal changes.",
    audience: "New volunteers",
    style: "Field exercise",
    durationMinutes: 8,
    language: "fr-FR" as const,
  };
  const proposalResult = questionProposalResult(editedBrief, [firstExcerpt]);
  const { questions } = proposalResult.proposal.draft;
  const { posts, statusChecks, requestIds } = await stubGeneration(page, firstGeneration, {
    steps: [{ status: "processing" }, { status: "ready", result: proposalResult }],
  });
  const sideEffects: string[] = [];
  const sourceChecks: unknown[] = [];
  await generateBriefWithSource(page);
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (
      request.method() === "POST" &&
      /^\/v1\/(?:authoring\/round-brief\/drafts|quizzes|sessions)(?:\/|$)/.test(pathname)
    ) {
      sideEffects.push(pathname);
    }
    if (request.method() === "POST" && pathname === inputsPath) {
      sourceChecks.push(request.postDataJSON());
    }
  });
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill(editedBrief.title);
  await page
    .getByRole("textbox", { name: "Learning objective", exact: true })
    .fill(editedBrief.objective);
  await page.getByRole("textbox", { name: "Audience", exact: true }).fill(editedBrief.audience);
  await page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }).fill("8");
  await page
    .getByRole("combobox", { name: "Language", exact: true })
    .selectOption(editedBrief.language);
  await page.getByRole("textbox", { name: "Style", exact: true }).fill(editedBrief.style);
  await page.setViewportSize({ width: 390, height: 844 });

  const reviewButton = page.getByRole("button", { name: "Review question inputs", exact: true });
  await reviewButton.click();
  const review = page.getByRole("region", { name: "Review question inputs", exact: true });
  await expect(review.getByRole("heading", { name: "Review question inputs" })).toBeFocused();
  for (const value of [
    editedBrief.title,
    editedBrief.objective,
    editedBrief.audience,
    editedBrief.style,
    ...brief.assumptions,
    firstExcerpt.text,
  ]) {
    await expect(review.getByText(value, { exact: true })).toBeVisible();
  }
  await expect(review.getByText("8", { exact: true })).toBeVisible();
  await expect(review.getByText("Français (fr-FR)", { exact: true })).toBeVisible();
  await expect(review.getByText(firstPrompt, { exact: true })).toBeHidden();
  await expect(review.getByText(secondExcerpt.text, { exact: true })).toBeHidden();
  expect(posts).toHaveLength(1);

  await review.getByRole("button", { name: "Generate question proposals", exact: true }).click();
  await expect(review.getByRole("button", { name: "Back to brief", exact: true })).toBeDisabled();
  const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
  await expect(
    proposal.getByRole("heading", { name: "Question proposals", exact: true }),
  ).toBeFocused();
  await expect(
    proposal.getByRole("heading", { name: "Practice question", exact: true }),
  ).toHaveCount(2);
  await expect(
    proposal.getByRole("heading", { name: "Diagnostic question", exact: true }),
  ).toBeVisible();
  await expect(proposal.getByRole("heading", { name: "Intervention", exact: true })).toBeVisible();
  await expect(
    proposal.getByRole("heading", { name: "Linked recheck", exact: true }),
  ).toBeVisible();
  for (const { prompt } of questions)
    await expect(proposal.getByText(prompt, { exact: true })).toBeVisible();
  await expect(proposal.getByText("Observer les feuilles", { exact: true })).toBeVisible();
  await expect(proposal.getByText("Comparez deux rameaux.", { exact: true })).toBeVisible();
  await expect(proposal.getByText("Answer key", { exact: true })).toHaveCount(4);
  await expect(proposal.getByText("Confidence", { exact: true })).toHaveCount(4);
  await expect(
    proposal.getByText("La couleur de l’écorce ne permet pas de conclure.", { exact: true }),
  ).toHaveCount(4);
  await expect(proposal.getByText(firstExcerpt.text, { exact: true })).toHaveCount(4);
  await expect(proposal.getByText(/verify every answer key/i)).toBeVisible();
  await expect(proposal.getByText(/same concept in a different scenario/i)).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    )
    .toBe(true);
  expect(posts[1].body).toEqual({
    prompt: editedBrief.objective,
    language: editedBrief.language,
    excerpts: [firstExcerpt],
    questionBrief: editedBrief,
  });
  expect(statusChecks.filter((id) => id === requestIds[1])).toEqual([requestIds[1], requestIds[1]]);
  const backToBrief = proposal.getByRole("button", { name: "Back to brief", exact: true });
  const viewProposals = page.getByRole("button", { name: "View question proposals", exact: true });
  await backToBrief.click();
  await expect(proposal).toBeHidden();
  await expect(title).toHaveValue(editedBrief.title);
  await expect(viewProposals).toBeFocused();
  await expect(page.getByRole("button", { name: "Create Round draft", exact: true })).toBeEnabled();
  await viewProposals.click();
  await expect(
    proposal.getByRole("heading", { name: "Question proposals", exact: true }),
  ).toBeFocused();
  for (const { prompt } of questions)
    await expect(proposal.getByText(prompt, { exact: true })).toBeVisible();
  await expect(proposal.getByText(firstExcerpt.text, { exact: true })).toHaveCount(4);
  expect(posts).toHaveLength(2);
  expect(statusChecks.filter((id) => id === requestIds[1])).toEqual([requestIds[1], requestIds[1]]);
  expect(sourceChecks).toEqual([]);

  await backToBrief.click();
  await expect(page.getByRole("textbox", { name: "Learning objective", exact: true })).toHaveValue(
    editedBrief.objective,
  );
  await expect(page.getByRole("textbox", { name: "Audience", exact: true })).toHaveValue(
    editedBrief.audience,
  );
  await expect(
    page.getByRole("spinbutton", { name: "Duration (minutes)", exact: true }),
  ).toHaveValue(String(editedBrief.durationMinutes));
  await expect(page.getByRole("combobox", { name: "Language", exact: true })).toHaveValue(
    editedBrief.language,
  );
  await expect(page.getByRole("textbox", { name: "Style", exact: true })).toHaveValue(
    editedBrief.style,
  );
  await title.fill("A changed tree observation title");
  await expect(viewProposals).toBeHidden();
  await reviewButton.click();
  await expect(review.getByText("A changed tree observation title", { exact: true })).toBeVisible();
  await expect(proposal).toBeHidden();
  expect(posts).toHaveLength(2);

  await review.getByRole("button", { name: "Back to brief", exact: true }).click();
  await title.fill(editedBrief.title);
  await expect(viewProposals).toBeHidden();
  await reviewButton.click();
  await review.getByRole("button", { name: "Generate question proposals", exact: true }).click();
  await expect(proposal).toBeVisible();
  expect(posts).toHaveLength(3);
  await proposal.getByRole("button", { name: "Discard question proposals", exact: true }).click();
  await expect(proposal).toBeHidden();
  await expect(viewProposals).toBeHidden();
  await expect(reviewButton).toBeFocused();
  await expect(title).toHaveValue(editedBrief.title);
  expect(posts).toHaveLength(3);
  expect(sideEffects).toEqual([]);
});

const treeObservationPoll = {
  prompt: "What would you examine first on the observation route?",
  choices: ["The leaves", "The soil"],
};

function privateTemplatePoll(prompt: string, timeLimitSeconds: number) {
  return {
    id: randomUUID(),
    kind: "question" as const,
    question: {
      id: randomUUID(),
      type: "poll" as const,
      purpose: "opinion" as const,
      prompt,
      choices: ["Private choice one", "Private choice two"].map((label) => ({
        id: randomUUID(),
        label,
        isCorrect: false,
      })),
      maxSelections: 1,
      timeLimitSeconds,
      basePoints: 0,
      explanation: "",
      mediaId: null,
      mediaAlt: null,
    },
  };
}

for (const { name, mobile, expired, styled, reuseLayout } of [
  { name: "retries saving the approved subset", mobile: false, expired: false },
  { name: "retries saving the approved slide and poll @mobile", mobile: true, expired: false },
  { name: "returns to the edited brief after the proposal expires", mobile: false, expired: true },
  { name: "reuses a private template style", mobile: false, expired: false, styled: true },
  {
    name: "fills a private template text placeholder and reuses layout, style, sections, and poll timing",
    mobile: false,
    expired: false,
    styled: true,
    reuseLayout: true,
  },
]) {
  test(`an author reviews cited Presentation slides and ${name}`, async ({ page }) => {
    if (mobile || reuseLayout) await page.setViewportSize({ width: 320, height: 740 });
    const editedBrief = { ...brief, title: "Field guide to young trees" };
    const presentationProposal = {
      sourceDigest: sourcePresentationBriefExcerptsDigest([firstExcerpt]),
      provider: "ollama",
      model: "qwen3:8b",
      slides: [
        {
          title: "Reading the leaves",
          body: "Check for wilting when inspecting young trees.",
          speakerNotes: "Ask volunteers what they noticed first.",
          citations: [
            { sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote: firstQuote },
          ],
        },
        {
          title: "Observing young trees",
          body: "Examine the young trees along the observation route.",
          speakerNotes: "Give the group time to record observations.",
          citations: [
            { sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote: "young trees" },
          ],
          interaction: treeObservationPoll,
        },
      ],
    };
    if (expired) {
      for (const [title, quote] of [
        ["Comparing observations", "Wilting leaves"],
        ["Recording signs of drought", "drought stress"],
      ]) {
        presentationProposal.slides.push({
          ...presentationProposal.slides[0],
          title,
          citations: [{ sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote }],
        });
      }
    }
    const proposalRevision = presentationBriefProposalRevision(presentationProposal);
    const { posts, requestIds } = await stubGeneration(page, firstGeneration, {
      brief: editedBrief,
      summary: [],
      presentationProposal,
      presentationProposalRevision: proposalRevision,
    });
    const writes: string[] = [];
    const accepts: string[] = [];
    const draftId = randomUUID();
    await page.route("**/v1/presentations/source-brief-drafts", async (route) => {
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
      expect(route.request().method()).toBe("POST");
      writes.push(route.request().postData() ?? "");
      if (writes.length === 1) {
        await route.abort("failed");
      } else if (expired) {
        await route.fulfill({
          status: 410,
          headers,
          json: { error: { code: "PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE" } },
        });
      } else {
        await route.fulfill({ status: 200, headers, json: { presentation: { id: draftId } } });
      }
    });
    await generateBriefWithSource(page);
    let templateStyleId: string | undefined;
    const secondTitleFrame = { x: 19, y: 12, width: 66, height: 20 };
    const templatePollTimer = 55;
    const placeholderFrame = { x: 8, y: 78, width: 84, height: 14 };
    const reminder = "Bring a notebook for observations.";
    if (styled) {
      const slide = e01Slide("Private template wording");
      const secondSlide = e01Slide("Other private template wording");
      const placeholderId = randomUUID();
      const saved = await createE01Deck(
        page,
        [
          {
            ...slide,
            scene: {
              ...slide.scene!,
              schemaVersion: 9,
              design: { theme: "midnight", palette: "ink", font: "serif", spacing: "compact" },
            },
          },
          ...(reuseLayout
            ? [
                {
                  ...secondSlide,
                  scene: {
                    ...secondSlide.scene!,
                    schemaVersion: 9,
                    nodes: [
                      ...secondSlide.scene!.nodes.map((node) =>
                        node.type === "text" && node.role === "title"
                          ? { ...node, frame: secondTitleFrame }
                          : node,
                      ),
                      {
                        id: placeholderId,
                        type: "text" as const,
                        role: "body" as const,
                        text: "{{Workshop reminder}}",
                        frame: placeholderFrame,
                      },
                    ],
                    readingOrder: [...secondSlide.scene!.readingOrder, placeholderId],
                  },
                },
                privateTemplatePoll("Private template poll prompt", templatePollTimer),
              ]
            : []),
        ],
        18,
        reuseLayout
          ? [
              {
                id: randomUUID(),
                title: "Private template section name",
                blockIds: [secondSlide.id],
              },
            ]
          : undefined,
      );
      const me = await page.request.get(`${api}/v1/auth/me`);
      const { creator } = await me.json();
      const scope = new URLSearchParams({
        expectedActorId: creator.userId,
        expectedWorkspaceId: creator.workspaceId,
      });
      templateStyleId = randomUUID();
      const template = await page.request.post(`${api}/v1/presentation-templates?${scope}`, {
        data: { id: templateStyleId, sourceId: saved.id, sourceRevision: saved.draftRevision },
      });
      expect(template.status(), await template.text()).toBe(201);
    }
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname === generationPath && request.method() === "POST")
        accepts.push(request.headers().accept ?? "");
    });
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(editedBrief.title);
    await page.getByRole("button", { name: "Review Presentation inputs", exact: true }).click();
    const inputs = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
    await expect(inputs.getByRole("heading", { name: "Review Presentation inputs" })).toBeFocused();
    await expect(inputs.getByText(editedBrief.title, { exact: true })).toBeVisible();
    await expect(inputs.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
    await expect(inputs.getByText(secondExcerpt.text, { exact: true })).toHaveCount(0);
    expect(posts).toHaveLength(1);
    expect(writes).toEqual([]);

    const length = inputs.getByRole("combobox", { name: "Presentation length" });
    if (expired) await length.selectOption("extended");
    await inputs.getByRole("button", { name: "Generate Presentation slides", exact: true }).click();
    const review = page.getByRole("region", { name: "Review Presentation slides", exact: true });
    await expect(review.getByRole("heading", { name: "Review Presentation slides" })).toBeFocused();
    await expect(review.getByText(firstQuote, { exact: true })).toBeVisible();
    await expect(review.getByText("young trees", { exact: true })).toBeVisible();
    await expect(review.getByText("Source citations", { exact: true })).toHaveCount(
      presentationProposal.slides.length,
    );
    await expect(review.getByText(/AI-generated claims are unverified/i)).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        ),
      )
      .toBe(true);
    expect(posts[1]?.body).toEqual({
      prompt: editedBrief.objective,
      language: editedBrief.language,
      excerpts: [firstExcerpt],
      presentationBrief: editedBrief,
      presentationInteractions: true,
      ...(expired ? { presentationLength: "extended" } : {}),
    });
    expect(accepts).toEqual([sourcePresentationBriefProposalReviewAccept]);
    const first = review.getByRole("checkbox", { name: /Include slide 1:/u });
    const second = review.getByRole("checkbox", { name: /Include slide 2:/u });
    const poll = review.getByRole("checkbox", { name: "Include poll for slide 2", exact: true });
    const create = review.getByRole("button", { name: "Create Presentation draft", exact: true });
    await expect(
      review.getByRole("heading", { name: "Participant poll", exact: true }),
    ).toBeVisible();
    await expect(review.getByText(treeObservationPoll.prompt, { exact: true })).toBeVisible();
    for (const choice of treeObservationPoll.choices) {
      await expect(review.getByRole("listitem").filter({ hasText: choice })).toBeVisible();
    }
    await expect(poll).toHaveAccessibleDescription(
      "Participants choose one answer. The poll is unscored. Include this slide to add the poll directly after it.",
    );
    await expect(first).not.toBeChecked();
    await expect(second).not.toBeChecked();
    await expect(poll).not.toBeChecked();
    await expect(poll).toBeDisabled();
    await expect(create).toBeDisabled();
    expect(writes).toEqual([]);
    let stylePin: { id: string; digest: string } | undefined;
    let structurePin: { id: string; digest: string } | undefined;
    let sectionsPin: { id: string; digest: string } | undefined;
    let pollsPin: { id: string; digest: string } | undefined;
    if (templateStyleId) {
      const picker = review.getByRole("combobox", { name: "Private template style" });
      const [preview] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname ===
            `/v1/presentation-templates/${templateStyleId}/style`,
        ),
        picker.selectOption(templateStyleId),
      ]);
      expect(preview.status()).toBe(200);
      expect(new URL(preview.url()).searchParams.has("slotRange")).toBe(false);
      const template = PrivatePresentationTemplateStyleResponseSchema.parse(await preview.json());
      stylePin = template.style.ref;
      if (reuseLayout) {
        structurePin = template.structure?.ref;
        sectionsPin = template.sections?.ref;
        pollsPin = template.polls?.ref;
        expect(structurePin?.id).toBe(templateStyleId);
        expect(sectionsPin?.id).toBe(templateStyleId);
        expect(pollsPin?.id).toBe(templateStyleId);
        await review.getByRole("combobox", { name: "Reuse from template" }).selectOption("both");
        await expect(
          review.locator('[data-node-type="text"]').filter({ hasText: "Observing young trees" }),
        ).toHaveAttribute("data-frame", JSON.stringify(secondTitleFrame));
        await expect(
          review.getByText("Other private template wording", { exact: true }),
        ).toHaveCount(0);
        await expect(
          review.getByText("Private template section name", { exact: true }),
        ).toHaveCount(0);
        await expect(review.getByText("Private template poll prompt", { exact: true })).toHaveCount(
          0,
        );
      }
      await expect(review.locator('[data-native-palette="ink"]')).toHaveCount(2);
      await expect(review.getByText("Private template wording", { exact: true })).toHaveCount(0);
    }
    await second.check();
    await expect(poll).toBeEnabled();
    await expect(poll).not.toBeChecked();
    if (mobile) {
      await poll.check();
      await second.uncheck();
      await expect(poll).toBeDisabled();
      await expect(poll).not.toBeChecked();
      await second.check();
      await expect(poll).not.toBeChecked();
      await poll.focus();
      await poll.press("Space");
      await expect(poll).toBeChecked();
    }
    if (reuseLayout) {
      const field = review.getByRole("textbox", { name: /Workshop reminder/u });
      await expect(field).toBeVisible();
      await expect(field).toHaveAccessibleDescription(
        "Your text appears in the slide preview. Leave it blank to omit the text box.",
      );
      const rendered = review.locator('[data-node-type="text"]').filter({ hasText: reminder });
      await expect(rendered).toHaveCount(0);
      await field.pressSequentially("Bring");
      await page.keyboard.insertText("\u2028a notebook.");
      await expect(field).toHaveAttribute("aria-invalid", "true");
      await expect(field).toHaveAccessibleDescription("Enter a single line of plain text.");
      await expect(create).toBeDisabled();
      await field.fill(reminder);
      await expect(create).toBeEnabled();
      await expect(rendered).toHaveAttribute("data-frame", JSON.stringify(placeholderFrame));
      await expect(review.getByText("young trees", { exact: true })).toBeVisible();
      await review.getByRole("checkbox", { name: "Include sections", exact: true }).check();
      await review
        .getByRole("checkbox", { name: "Include template poll timing", exact: true })
        .check();
      await expect(
        review.getByText(`Template poll timer · ${templatePollTimer} seconds`, { exact: true }),
      ).toBeVisible();
      await expect(poll).not.toBeChecked();
      await expect(create).toBeDisabled();
      await poll.check();
      const sections = review.getByRole("region", { name: "Section preview" });
      await expect(sections).toBeVisible();
      await expect(
        sections.getByRole("listitem").filter({ hasText: "Observing young trees" }),
      ).toContainText(treeObservationPoll.prompt);
      await expect(sections.getByText("Reading the leaves", { exact: true })).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        ),
      ).toBe(true);
    }
    await create.click();
    const retry = review.getByRole("button", { name: "Retry draft creation", exact: true });
    await expect(retry).toBeEnabled();
    await expect(poll).toBeDisabled();
    await retry.click();
    if (expired) {
      await expect(review.getByRole("alert")).toContainText("This proposal can no longer be saved");
      await expect(create).toBeDisabled();
      await review.getByRole("button", { name: "Back to brief", exact: true }).click();
      await expect(review).toBeHidden();
      await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
        editedBrief.title,
      );
      const reviewInputs = page.getByRole("button", { name: "Review Presentation inputs" });
      await expect(reviewInputs).toBeFocused();
      await reviewInputs.click();
      await expect(inputs.getByText(editedBrief.title, { exact: true })).toBeVisible();
      await expect(inputs.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
      await expect(length).toHaveValue("extended");
      expect(posts).toHaveLength(2);
    } else {
      await expect(page).toHaveURL(`/presentation/${draftId}`, { timeout: 20_000 });
    }
    expect(writes).toHaveLength(2);
    expect(writes[1]).toBe(writes[0]);
    expect(JSON.parse(writes[0]!)).toEqual({
      creationRequestId: expect.any(String),
      creationContext: {
        actorId: posts[1]!.query.expectedActorId,
        workspaceId: posts[1]!.query.expectedWorkspaceId,
      },
      jobId: requestIds[1],
      proposalRevision,
      slideIndices: [1],
      ...(mobile || reuseLayout ? { interactionIndices: [1] } : {}),
      ...(stylePin ? { templateStyle: stylePin } : {}),
      ...(structurePin ? { templateStructure: structurePin } : {}),
      ...(reuseLayout ? { templateFills: [{ slideIndex: 1, text: reminder }] } : {}),
      ...(sectionsPin ? { templateSections: sectionsPin } : {}),
      ...(pollsPin ? { templatePolls: pollsPin } : {}),
      reviewed: true,
    });
  });
}

async function stubPresentationTemplateImages(
  page: Page,
  templateId: string,
  digest: string,
  slots: (PrivatePresentationTemplateImageSlot | null)[],
  scope: URLSearchParams,
  headers: Record<string, string>,
) {
  const pngUrl = `${new URL(page.url()).origin}/synthetic-template-image.png`;
  await page.route(`**/v1/presentation-templates/${templateId}/images?*`, (route) =>
    route.fulfill({ headers, json: { images: { ref: { id: templateId, digest }, slots } } }),
  );
  await page.route(pngUrl, (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAGElEQVR4nGNQjliKFYmWBWNFDKMaBoUGAD21j3EPCkrmAAAAAElFTkSuQmCC",
        "base64",
      ),
    }),
  );
  for (const slot of slots) {
    if (!slot) continue;
    await page.route(`**/v1/media/${slot.image.mediaId}?*`, (route) => {
      expect(new URL(route.request().url()).searchParams.toString()).toBe(scope.toString());
      return route.fulfill({ headers, json: { downloadUrl: pngUrl } });
    });
  }
}

test("an author approves one native template image and retries the same Presentation draft @mobile", async ({
  page,
}) => {
  const templateId = randomUUID();
  const mediaIds = [randomUUID(), randomUUID()];
  const draftId = randomUUID();
  const digest = "a".repeat(64);
  const proposal = {
    sourceDigest: sourcePresentationBriefExcerptsDigest([firstExcerpt]),
    provider: "ollama",
    model: "qwen3:8b",
    slides: ["Reading the leaves", "Observing young trees"].map((title) => ({
      title,
      body: "Check for wilting when inspecting young trees.",
      speakerNotes: "Ask volunteers what they noticed.",
      citations: [{ sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote: firstQuote }],
    })),
  } satisfies SourcePresentationBriefProposal;
  const { posts, requestIds } = await stubGeneration(page, firstGeneration, {
    brief,
    summary: [],
    presentationProposal: proposal,
    presentationProposalRevision: presentationBriefProposalRevision(proposal),
  });
  await generateBriefWithSource(page);
  const saved = await createE01Deck(page, [e01Slide("Private image template")], 7);
  const account = await page.request.get(`${api}/v1/auth/me`);
  const { creator } = await account.json();
  const scope = new URLSearchParams({
    expectedActorId: creator.userId,
    expectedWorkspaceId: creator.workspaceId,
  });
  const template = await page.request.post(`${api}/v1/presentation-templates?${scope}`, {
    data: { id: templateId, sourceId: saved.id, sourceRevision: saved.draftRevision },
  });
  expect(template.status(), await template.text()).toBe(201);

  const origin = new URL(page.url()).origin;
  const headers = {
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-origin": origin,
  };
  const titleFrame = { x: 8, y: 9, width: 84, height: 20 };
  const stylePath = `/v1/presentation-templates/${templateId}/style`;
  await page.route(`**${stylePath}?*`, (route) => route.fulfill({ status: 503, headers }), {
    times: 1,
  });
  await stubPresentationTemplateImages(
    page,
    templateId,
    digest,
    mediaIds.map((mediaId, index) => ({
      title: titleFrame,
      body: { x: 8, y: 33, width: 37, height: 48 },
      image: {
        mediaId,
        altText: `Template teaching diagram ${index + 1}`,
        frame: { x: 52, y: 33, width: 40, height: 48 },
      },
    })),
    scope,
    headers,
  );
  const writes: string[] = [];
  await page.route("**/v1/presentations/source-brief-drafts", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    writes.push(route.request().postData() ?? "");
    if (writes.length === 1) return route.abort("failed");
    return route.fulfill({ headers, json: { presentation: { id: draftId } } });
  });

  await page.getByRole("button", { name: "Review Presentation inputs", exact: true }).click();
  await page.getByRole("button", { name: "Generate Presentation slides", exact: true }).click();
  const review = page.getByRole("region", { name: "Review Presentation slides", exact: true });
  const [images] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/v1/presentation-templates/${templateId}/images`,
    ),
    review.getByRole("combobox", { name: "Private template style" }).selectOption(templateId),
  ]);
  expect(new URL(images.url()).searchParams.has("slotRange")).toBe(false);
  const reuse = review.getByRole("combobox", { name: "Reuse from template" });
  await reuse.selectOption({ label: "Images only" });
  await review.getByRole("checkbox", { name: /Include slide 1:/u }).check();
  await review.getByRole("checkbox", { name: /Include slide 2:/u }).check();
  const image1 = review.getByRole("checkbox", { name: "Include the template image on slide 1" });
  const image2 = review.getByRole("checkbox", { name: "Include the template image on slide 2" });
  const create = review.getByRole("button", { name: "Create Presentation draft", exact: true });
  await expect(image1).not.toBeChecked();
  await expect(image2).not.toBeChecked();
  await expect(create).toBeDisabled();
  await image2.check();
  await expect(create).toBeEnabled();

  await reuse.selectOption({ label: "Style only" });
  const [preview] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === stylePath),
    review.getByRole("button", { name: "Try again", exact: true }).click(),
  ]);
  expect(preview.status()).toBe(200);
  await reuse.selectOption({ label: "Images only" });
  await expect(image2).toBeChecked();
  const editableImage = review.locator('[data-node-type="image"]');
  await expect(editableImage).toHaveCount(1);
  await expect(editableImage.locator('img[alt="Template teaching diagram 2"]')).toHaveJSProperty(
    "naturalWidth",
    16,
  );
  expect(JSON.stringify(posts[1]?.body)).not.toContain(templateId);
  expect(JSON.stringify(posts[1]?.body)).not.toContain(mediaIds[1]);

  await create.click();
  await review.getByRole("button", { name: "Retry draft creation", exact: true }).click();
  await expect(page).toHaveURL(`/presentation/${draftId}`);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toBe(writes[0]);
  expect(JSON.parse(writes[0]!)).toEqual({
    creationRequestId: expect.any(String),
    creationContext: { actorId: creator.userId, workspaceId: creator.workspaceId },
    jobId: requestIds[1],
    proposalRevision: presentationBriefProposalRevision(proposal),
    slideIndices: [0, 1],
    templateImages: { id: templateId, digest, slideIndices: [1] },
    reviewed: true,
  });
});

test("reviews extended Presentation length and saves late template slots", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const editedBrief = { ...brief, title: "Extended field guide" };
  const slides = Array.from({ length: 6 }, (_, index) => ({
    title: `Observation topic ${index + 1}`,
    body: "Check for wilting when inspecting young trees.",
    speakerNotes: "Ask volunteers what they noticed.",
    citations: [{ sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote: firstQuote }],
    ...(index === 5 ? { interaction: treeObservationPoll } : {}),
  }));
  const presentationProposal = {
    sourceDigest: sourcePresentationBriefExcerptsDigest([firstExcerpt]),
    provider: "ollama",
    model: "qwen3:8b",
    slides,
  };
  const proposalRevision = presentationBriefProposalRevision(presentationProposal);
  const result = {
    brief: editedBrief,
    summary: [],
    presentationProposal,
    presentationProposalRevision: proposalRevision,
  };
  const { posts, requestIds, statusChecks } = await stubGeneration(
    page,
    firstGeneration,
    { admissionResponse: "lost", steps: [{ status: "ready", result }] },
    result,
  );

  await generateBriefWithSource(page);
  const templateId = randomUUID();
  const titleFrame = { x: 19, y: 12, width: 66, height: 20 };
  const fillFrame = { x: 8, y: 78, width: 84, height: 14 };
  const fillText = "Bring a notebook for observations.";
  const templatePollTimer = 55;
  const templateSlide = e01Slide("Private wording on slide six");
  const placeholderId = randomUUID();
  const finalPoll = privateTemplatePoll("Private poll on slide six", templatePollTimer);
  const saved = await createE01Deck(
    page,
    [
      ...slides.slice(0, 5).map((_, index) => e01Slide(`Private wording on slide ${index + 1}`)),
      {
        ...templateSlide,
        scene: {
          ...templateSlide.scene!,
          schemaVersion: 9,
          design: { theme: "midnight", palette: "ink", font: "serif", spacing: "compact" },
          nodes: [
            ...templateSlide.scene!.nodes.map((node) =>
              node.type === "text" && node.role === "title" ? { ...node, frame: titleFrame } : node,
            ),
            {
              id: placeholderId,
              type: "text",
              role: "body",
              text: "{{Field reminder}}",
              frame: fillFrame,
            },
          ],
          readingOrder: [...templateSlide.scene!.readingOrder, placeholderId],
        },
      },
      finalPoll,
    ],
    18,
    [
      {
        id: randomUUID(),
        title: "Private late section",
        blockIds: [templateSlide.id, finalPoll.id],
      },
    ],
  );
  const account = await page.request.get(`${api}/v1/auth/me`);
  const { creator } = await account.json();
  const scope = new URLSearchParams({
    expectedActorId: creator.userId,
    expectedWorkspaceId: creator.workspaceId,
  });
  const templateRoot = `/v1/presentation-templates/${templateId}`;
  const template = await page.request.post(`${api}/v1/presentation-templates?${scope}`, {
    data: { id: templateId, sourceId: saved.id, sourceRevision: saved.draftRevision },
  });
  expect(template.status(), await template.text()).toBe(201);

  const headers = {
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-origin": new URL(page.url()).origin,
  };
  const imageDigest = "a".repeat(64);
  const image = {
    mediaId: randomUUID(),
    altText: "Private diagram on slide five",
    frame: { x: 52, y: 33, width: 40, height: 48 },
  };
  await stubPresentationTemplateImages(
    page,
    templateId,
    imageDigest,
    [
      null,
      null,
      null,
      null,
      { title: titleFrame, body: { x: 8, y: 35, width: 37, height: 40 }, image },
    ],
    scope,
    headers,
  );
  const draftId = randomUUID();
  const saves: unknown[] = [];
  await page.route("**/v1/presentations/source-brief-drafts", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    saves.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, headers, json: { presentation: { id: draftId } } });
  });

  await page.getByRole("textbox", { name: "Title", exact: true }).fill(editedBrief.title);
  const openInputs = page.getByRole("button", { name: "Review Presentation inputs", exact: true });
  await openInputs.click();
  const inputs = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
  const length = inputs.getByRole("combobox", { name: "Presentation length" });
  const generate = inputs.getByRole("button", { name: "Generate Presentation slides" });
  await expect(length).toHaveValue("standard");
  await length.selectOption("extended");
  await inputs.getByRole("button", { name: "Back to brief", exact: true }).click();
  await openInputs.click();
  await expect(length).toHaveValue("extended");
  expect(posts).toHaveLength(1);
  await generate.click();
  const checkStatus = inputs.getByRole("button", { name: "Check generation status" });
  await expect(checkStatus).toBeEnabled();
  await expect(length).toBeDisabled();
  await checkStatus.click();
  const review = page.getByRole("region", { name: "Review Presentation slides", exact: true });
  await expect(review.getByRole("checkbox", { name: /Include slide [1-6]:/u })).toHaveCount(6);
  expect(statusChecks).toEqual(requestIds);
  expect(posts).toHaveLength(2);
  expect(posts[1]?.body).toEqual({
    prompt: editedBrief.objective,
    language: editedBrief.language,
    presentationBrief: editedBrief,
    presentationInteractions: true,
    presentationLength: "extended",
    excerpts: [firstExcerpt],
  });

  await review.getByRole("button", { name: "Back to brief", exact: true }).click();
  await openInputs.click();
  await expect(length).toHaveValue("extended");
  await generate.click();
  const [preview, images] = await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === `${templateRoot}/style`,
    ),
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === `${templateRoot}/images`,
    ),
    review.getByRole("combobox", { name: "Private template style" }).selectOption(templateId),
  ]);
  for (const response of [preview, images]) {
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).searchParams.get("slotRange")).toBe("extended");
  }
  const { style, structure, sections, polls } =
    PrivatePresentationTemplateStyleResponseSchema.parse(await preview.json());
  expect(structure?.slots[5]).toMatchObject({
    title: titleFrame,
    placeholder: { frame: fillFrame },
  });
  expect(sections?.slots).toEqual([null, null, null, null, null, 0]);
  expect(polls?.slots[5]).toEqual({ choiceCount: 2, timeLimitSeconds: templatePollTimer });
  await review.getByRole("combobox", { name: "Reuse from template" }).selectOption("both");
  await expect(review.locator('[data-native-palette="ink"]')).toHaveCount(6);
  await expect(
    review.locator('[data-node-type="text"]').filter({ hasText: "Observation topic 6" }),
  ).toHaveAttribute("data-frame", JSON.stringify(titleFrame));

  await review.getByRole("checkbox", { name: "Include slide 5: Observation topic 5" }).check();
  const includeImage = review.getByRole("checkbox", {
    name: "Include the template image on slide 5",
  });
  await expect(includeImage).not.toBeChecked();
  await includeImage.check();
  const editableImage = review.locator('[data-node-type="image"]');
  await expect(editableImage).toHaveAttribute("data-frame", JSON.stringify(image.frame));
  await expect(editableImage.locator(`img[alt="${image.altText}"]`)).toHaveJSProperty(
    "naturalWidth",
    16,
  );

  const lastSlide = review.getByRole("checkbox", { name: "Include slide 6: Observation topic 6" });
  const poll = review.getByRole("checkbox", { name: "Include poll for slide 6" });
  await expect(poll).toBeDisabled();
  await lastSlide.check();
  await review.getByRole("textbox", { name: /Field reminder/u }).fill(fillText);
  await expect(
    review.locator('[data-node-type="text"]').filter({ hasText: fillText }),
  ).toHaveAttribute("data-frame", JSON.stringify(fillFrame));
  const includeSections = review.getByRole("checkbox", { name: "Include sections", exact: true });
  const includePollTiming = review.getByRole("checkbox", { name: "Include template poll timing" });
  await expect(includeSections).not.toBeChecked();
  await expect(includePollTiming).not.toBeChecked();
  await includeSections.check();
  await includePollTiming.check();
  await expect(
    review.getByText(`Template poll timer · ${templatePollTimer} seconds`),
  ).toBeVisible();
  const create = review.getByRole("button", { name: "Create Presentation draft", exact: true });
  await expect(create).toBeDisabled();
  await poll.check();
  const sectionPreview = review.getByRole("region", { name: "Section preview" });
  await expect(
    sectionPreview.getByRole("listitem").filter({ hasText: "Observation topic 6" }),
  ).toContainText(treeObservationPoll.prompt);
  await expect(review.getByText(/^Private (?:wording|poll|late section)/u)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    )
    .toBe(true);
  await create.click();
  await expect(page).toHaveURL(`/presentation/${draftId}`);
  expect(saves).toEqual([
    {
      creationRequestId: expect.any(String),
      creationContext: { actorId: creator.userId, workspaceId: creator.workspaceId },
      jobId: requestIds[2],
      proposalRevision,
      slideIndices: [4, 5],
      interactionIndices: [5],
      templateStyle: style.ref,
      templateStructure: structure?.ref,
      templateSections: sections?.ref,
      templatePolls: polls?.ref,
      templateFills: [{ slideIndex: 5, text: fillText }],
      templateImages: { id: templateId, digest: imageDigest, slideIndices: [4] },
      reviewed: true,
    },
  ]);
  expect(posts).toHaveLength(3);
  expect(posts[2]?.body).toEqual(posts[1]?.body);
});

test("a new creation brief starts with Standard Presentation length", async ({ page }) => {
  const newBrief = { ...brief, title: "Preparing for a pollinator survey" };
  await stubGeneration(page, { brief, summary: [] }, { brief: newBrief, summary: [] });
  await openPromptOnlyBrief(page);
  const openInputs = page.getByRole("button", { name: "Review Presentation inputs", exact: true });
  const inputs = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
  const length = inputs.getByRole("combobox", { name: "Presentation length" });
  await openInputs.click();
  await length.selectOption("extended");
  await inputs.getByRole("button", { name: "Back to brief", exact: true }).click();
  await page.getByRole("button", { name: "Discard brief", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Describe what you want to create", exact: true })
    .fill("Help volunteers prepare to survey pollinators.");
  await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    newBrief.title,
  );
  await openInputs.click();
  await expect(length).toHaveValue("standard");
});

for (const tag of ["", " @mobile"]) {
  test(`an author checks exact source values and steps before approving Presentation visuals${tag}`, async ({
    page,
  }) => {
    if (tag) await page.setViewportSize({ width: 320, height: 740 });
    const excerpt = {
      id: "paragraph-1",
      locator: "paragraph 1",
      text: "Task | Time (minutes)\nMatching | 3.5\nExplaining | 6",
    };
    const clippedExcerpt = {
      id: "paragraph-2",
      locator: "paragraph 2",
      text: "Task | Votes\nMatching | 2\nExplaining | 4",
    };
    const sequence = {
      id: "paragraph-3",
      locator: "paragraph 3",
      text: "1. Sort the examples\n2. Explain a match",
    };
    const excerpts = [excerpt, clippedExcerpt, sequence];
    const comparisonBrief = {
      ...brief,
      title: "Comparing practice tasks",
      objective: "Compare the time needed for matching and explaining, then review the steps.",
    };
    const source = { sourceId: excerpt.id, locator: excerpt.locator, quote: excerpt.text };
    const diagramSource = {
      sourceId: sequence.id,
      locator: sequence.locator,
      quote: sequence.text,
    };
    const proposal: SourcePresentationBriefProposal = {
      provider: "ollama",
      model: "qwen3:8b",
      sourceDigest: sourcePresentationBriefExcerptsDigest(excerpts),
      slides: [
        {
          title: "Compare time to complete each task",
          body: "Review the times recorded for both tasks.",
          speakerNotes: "Ask participants what could explain the difference.",
          citations: [source],
          chart: source,
        },
        {
          title: "Practice the matching task",
          body: "Review what to do before sharing a match.",
          speakerNotes: "Let participants compare their examples.",
          citations: [diagramSource],
          diagram: diagramSource,
        },
      ],
    };
    const proposalRevision = presentationBriefProposalRevision(proposal);
    const { posts, requestIds } = await stubGeneration(
      page,
      {
        brief: comparisonBrief,
        summary: [
          {
            text: "The two tasks took different amounts of time.",
            citations: [{ sourceId: excerpt.id, quote: "Matching | 3.5\nExplaining | 6" }],
          },
        ],
      },
      {
        brief: comparisonBrief,
        summary: [],
        presentationProposal: proposal,
        presentationProposalRevision: proposalRevision,
      },
    );

    await signInBeta(page, undefined, { returnTo: "/create" });
    await specialistLocale(page, "en-CA");
    const chartFrame = { x: 5, y: 29, width: 50, height: 64 };
    const templateSlide = e01Slide("Private chart template");
    const templateScene = createReviewedBriefPresentationScene(
      { title: "Private chart template", body: "Private chart notes" },
      randomUUID(),
      randomUUID(),
      "en-CA",
      {
        chart: {
          ...source,
          quote: "Task | Private total\nPrivate chart category | 77\nAnother category | 82",
        },
        chartId: randomUUID(),
      },
    );
    const diagramFrames = [7, 53].map((x) => ({ x, y: 35, width: 38, height: 27 }));
    const diagramScene = createReviewedBriefPresentationScene(
      { title: "Private sequence template", body: "Private sequence notes" },
      randomUUID(),
      randomUUID(),
      "en-CA",
      {
        diagram: { ...diagramSource, quote: "1. Private step one\n2. Private step two" },
        diagramId: randomUUID,
      },
    );
    let stepIndex = 0;
    const templateSource = await createE01Deck(
      page,
      [
        {
          ...templateSlide,
          scene: {
            ...templateScene,
            nodes: templateScene.nodes.map((node) =>
              node.type === "chart"
                ? { ...node, frame: chartFrame }
                : node.type === "text" && node.role === "body"
                  ? { ...node, frame: { x: 61, y: 30, width: 34, height: 62 } }
                  : node,
            ),
          },
        },
        {
          ...e01Slide("Private sequence template"),
          scene: {
            ...diagramScene,
            nodes: diagramScene.nodes.map((node) => {
              if (node.type === "shape") return { ...node, frame: diagramFrames[stepIndex++]! };
              if (node.type === "text" && node.role === "body")
                return { ...node, frame: { x: 7, y: 72, width: 84, height: 20 } };
              if (node.type === "connector")
                return {
                  ...node,
                  from: { ...node.from, anchor: "right" as const },
                  to: { ...node.to, anchor: "left" as const },
                };
              return node;
            }),
          },
        },
      ],
      PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
    );
    const me = await page.request.get(`${api}/v1/auth/me`);
    expect(me.status()).toBe(200);
    const { creator } = await me.json();
    const templateScope = new URLSearchParams({
      expectedActorId: creator.userId,
      expectedWorkspaceId: creator.workspaceId,
    });
    const visualTemplateId = randomUUID();
    const template = await page.request.post(`${api}/v1/presentation-templates?${templateScope}`, {
      data: {
        id: visualTemplateId,
        sourceId: templateSource.id,
        sourceRevision: templateSource.draftRevision,
      },
    });
    expect(template.status(), await template.text()).toBe(201);
    await page.goto("/create/ai");
    await page
      .getByRole("textbox", { name: "Describe what you want to create" })
      .fill(comparisonBrief.objective);
    await page.getByRole("button", { name: "Add text or document", exact: true }).click();
    await page.getByRole("button", { name: "Pasted text", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Paste source text", exact: true })
      .fill(
        `${excerpt.text}\n\n${clippedExcerpt.text.padEnd(roundBriefExcerptLimits.sectionCharacters)}Additional comparison notes.\n\n${sequence.text}`,
      );
    await page.getByRole("button", { name: "Inspect text", exact: true }).click();
    for (const { locator } of excerpts)
      await page.getByRole("checkbox", { name: locator, exact: true }).check();
    await page.getByRole("button", { name: "Review turn inputs", exact: true }).click();
    await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
      comparisonBrief.title,
    );
    await page.getByRole("button", { name: "Review Presentation inputs", exact: true }).click();
    const inputs = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
    await expect(
      inputs.getByText("The selected excerpts include numeric rows.", { exact: false }),
    ).toBeVisible();
    await expect(
      inputs.getByText("The selected excerpts include numbered steps.", { exact: false }),
    ).toBeVisible();
    await expect(inputs.getByText(excerpt.text, { exact: true })).toBeVisible();
    await expect(inputs.getByText(clippedExcerpt.text, { exact: true })).toBeVisible();
    expect(posts).toHaveLength(1);
    await inputs.getByRole("button", { name: "Generate Presentation slides", exact: true }).click();

    const review = page.getByRole("region", { name: "Review Presentation slides", exact: true });
    const table = review.getByRole("table", { name: "Time (minutes) · chart data", exact: true });
    await expect(
      table
        .getByRole("row", { name: /Matching/u })
        .getByRole("cell")
        .filter({ hasText: /^3\.5$/u }),
    ).toBeVisible();
    await expect(
      table
        .getByRole("row", { name: /Explaining/u })
        .getByRole("cell")
        .filter({ hasText: /^6$/u }),
    ).toBeVisible();
    const chart = review.getByRole("checkbox", { name: "Include chart for slide 1", exact: true });
    const slide = review.getByRole("checkbox", { name: /Include slide 1:/u });
    await expect(chart).not.toBeChecked();
    await expect(chart).toBeDisabled();
    await slide.check();
    const [layoutPreview] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
          `/v1/presentation-templates/${visualTemplateId}/style`,
      ),
      review
        .getByRole("combobox", { name: "Private template style" })
        .selectOption(visualTemplateId),
    ]);
    expect(layoutPreview.status()).toBe(200);
    const approvedLayout = PrivatePresentationTemplateStyleResponseSchema.parse(
      await layoutPreview.json(),
    ).diagramStructure;
    expect(approvedLayout?.ref).toMatchObject({ id: visualTemplateId, format: "diagram" });
    await review.getByRole("combobox", { name: "Reuse from template" }).selectOption("layout");
    const create = review.getByRole("button", { name: "Create Presentation draft", exact: true });
    await expect(create).toBeDisabled();
    await chart.check();
    await expect(create).toBeEnabled();
    await expect(review.locator('[data-node-type="chart"]')).toHaveAttribute(
      "data-frame",
      JSON.stringify(chartFrame),
    );
    await expect(review.getByText("Private chart category", { exact: true })).toHaveCount(0);
    await slide.uncheck();
    await expect(chart).toBeDisabled();
    await expect(chart).not.toBeChecked();
    await slide.check();
    await chart.focus();
    await chart.press("Space");
    await expect(chart).toBeChecked();
    const sequencePreview = review.getByRole("list", {
      name: "Sequence diagram from source",
      exact: true,
    });
    await expect(sequencePreview.getByRole("listitem")).toHaveText([
      "Sort the examples",
      "Explain a match",
    ]);
    const diagramSlide = review.getByRole("checkbox", { name: /Include slide 2:/u });
    const diagram = review.getByRole("checkbox", {
      name: "Include diagram for slide 2",
      exact: true,
    });
    await expect(diagram).toBeDisabled();
    await diagramSlide.check();
    await expect(diagram).not.toBeChecked();
    await diagram.check();
    await diagramSlide.uncheck();
    await expect(diagram).not.toBeChecked();
    await diagramSlide.check();
    await diagram.press("Space");
    await expect(diagram).toBeChecked();
    await expect(chart).toBeChecked();
    const steps = review.locator('[data-node-type="shape"]');
    await expect(steps).toHaveCount(2);
    for (const [index, frame] of diagramFrames.entries())
      await expect(steps.nth(index)).toHaveAttribute("data-frame", JSON.stringify(frame));
    await expect(review.getByText("Private step one", { exact: true })).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    expect(posts[1]?.body).toEqual({
      prompt: comparisonBrief.objective,
      language: comparisonBrief.language,
      excerpts,
      presentationBrief: comparisonBrief,
      presentationChartSourceIds: [excerpt.id],
      presentationDiagramSourceIds: [sequence.id],
      presentationInteractions: true,
    });

    const writes: string[] = [];
    await page.route(`${api}/v1/presentations/source-brief-drafts`, async (route) => {
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": new URL(page.url()).origin,
            "access-control-allow-credentials": "true",
            "access-control-allow-methods": "POST, OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        });
        return;
      }
      writes.push(route.request().postData() ?? "");
      await route.abort("failed");
    });
    await review.getByRole("button", { name: "Create Presentation draft", exact: true }).click();
    await expect(chart).toBeDisabled();
    await expect(diagram).toBeDisabled();
    await review.getByRole("button", { name: "Retry draft creation", exact: true }).click();
    await expect.poll(() => writes).toEqual([writes[0], writes[0]]);
    expect(JSON.parse(writes[0]!)).toEqual({
      creationRequestId: expect.any(String),
      creationContext: {
        actorId: posts[1]!.query.expectedActorId,
        workspaceId: posts[1]!.query.expectedWorkspaceId,
      },
      jobId: requestIds[1],
      proposalRevision,
      slideIndices: [0, 1],
      chartSlideIndex: 0,
      diagramSlideIndex: 1,
      templateStructure: approvedLayout!.ref,
      reviewed: true,
    });
  });
}

test("cited slide and poll insertion reconfirms a changed deck and retries the same write @mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const result: RoundBriefGenerationResponse = { brief, summary: [] };
  setCitedPresentationFixture(
    result,
    [firstExcerpt],
    undefined,
    [{ sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote: firstQuote }],
    treeObservationPoll,
  );
  const { posts, requestIds } = await stubGeneration(page, firstGeneration, result);
  await generateBriefWithSource(page);

  const first = e01Slide("Welcome");
  const last = e01Slide("Questions");
  const saved = await createE01Deck(page, [first, last]);
  const legacyId = "abcde123-4567-4def-8abc-123456789abc";
  const legacy = await createE01Deck(page, [
    { ...first, id: legacyId },
    { ...last, id: legacyId.toUpperCase() },
  ]);
  const draftUrl = `${api}/v1/presentations/${saved.id}`;
  const deckTitle = saved.draft.title;
  await page.route("**/v1/presentations", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const { presentations } = (await response.json()) as {
      presentations: { id: string; updatedAt: string }[];
    };
    const deck = presentations.find(({ id }) => id === saved.id)!;
    expect(deck).toBeDefined();
    await route.fulfill({
      response,
      json: {
        presentations: [
          ...presentations,
          { ...deck, id: randomUUID() },
          {
            ...deck,
            id: randomUUID(),
            updatedAt: new Date(Date.parse(deck.updatedAt) - 86_400_000).toISOString(),
          },
        ],
      },
    });
  });
  const writes: string[] = [];
  await page.route(
    `**/v1/presentations/${saved.id}/blocks/source-brief-proposals`,
    async (route) => {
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
      writes.push(route.request().postData() ?? "");
      if (writes.length === 1) {
        await route.fulfill({ status: 409, headers, json: { error: { code: "STALE_DRAFT" } } });
      } else if (writes.length === 2) {
        await route.abort("failed");
      } else {
        await route.fulfill({ status: 200, headers, json: { presentation: { id: saved.id } } });
      }
    },
  );

  await page.getByRole("button", { name: "Review Presentation inputs", exact: true }).click();
  await page.getByRole("button", { name: "Generate Presentation slides", exact: true }).click();
  const review = page.getByRole("region", { name: "Review Presentation slides", exact: true });
  const include = review.getByRole("checkbox", { name: /Include slide 1:/u });
  const poll = review.getByRole("checkbox", { name: "Include poll for slide 1", exact: true });
  const open = review.getByRole("button", { name: "Insert into an existing Presentation" });
  await expect(open).toBeDisabled();
  await include.check();
  await poll.check();
  await open.press("Enter");
  const deck = review.getByRole("combobox", { name: "Presentation draft", exact: true });
  const position = review.getByRole("combobox", { name: "Insertion position", exact: true });
  const insert = review.getByRole("button", { name: "Insert selected slides", exact: true });
  await expect(deck).toBeFocused();
  await expect(insert).toBeDisabled();
  await deck.selectOption(legacy.id);
  await expect(
    review.getByText("This older draft can’t accept cited slides", { exact: false }),
  ).toBeVisible();
  await expect(position).toBeDisabled();
  await expect(insert).toBeDisabled();
  expect(writes).toEqual([]);
  const matchingOptions = deck.getByRole("option", { name: new RegExp(deckTitle, "u") });
  await expect(matchingOptions).toHaveCount(3);
  expect(new Set(await matchingOptions.allTextContents()).size).toBe(3);
  const destination = deck.locator(`option[value="${saved.id}"]`);
  await expect(destination).toHaveAccessibleName(/Updated/u);
  const label = await destination.textContent();
  await deck.selectOption({ label: label! });
  await expect(deck).toHaveValue(saved.id);
  await expect(position).toHaveValue("");
  await expect(insert).toBeDisabled();
  await position.selectOption({ label: "After 1. Welcome" });
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);

  const change = await page.request.put(`${draftUrl}/draft`, {
    data: {
      draft: { ...saved.draft, blocks: [last, first] },
      expectedRevision: saved.draftRevision,
      mutationId: randomUUID(),
      schemaVersion: 2,
    },
  });
  expect(change.status()).toBe(200);
  await insert.click();
  await expect(review.getByRole("alert")).toContainText("This Presentation changed");
  await expect(position).toHaveValue("");
  await expect(insert).toBeDisabled();
  await expect(include).toBeChecked();
  await expect(poll).toBeChecked();
  await expect(review.getByText(firstQuote, { exact: true })).toBeVisible();
  await position.selectOption({ label: "After 1. Questions" });
  await insert.click();

  const retry = review.getByRole("button", { name: "Retry slide insertion", exact: true });
  await expect(retry).toBeEnabled();
  await expect(deck).toBeDisabled();
  await expect(position).toBeDisabled();
  await expect(include).toBeDisabled();
  await expect(poll).toBeDisabled();
  await retry.click();
  await expect(page).toHaveURL(`/presentation/${saved.id}`);
  expect(writes).toHaveLength(3);
  expect(writes[2]).toBe(writes[1]);
  const original = JSON.parse(writes[0]!);
  expect(original).toEqual({
    mutationId: expect.any(String),
    creationContext: {
      actorId: posts[1]!.query.expectedActorId,
      workspaceId: posts[1]!.query.expectedWorkspaceId,
    },
    jobId: requestIds[1],
    proposalRevision: result.presentationProposalRevision,
    slideIndices: [0],
    interactionIndices: [0],
    reviewed: true,
    expectedRevision: saved.draftRevision,
    afterBlockId: first.id,
  });
  expect(JSON.parse(writes[1]!)).toEqual({
    ...original,
    mutationId: expect.not.stringMatching(original.mutationId),
    expectedRevision: saved.draftRevision + 1,
    afterBlockId: last.id,
  });
  expect(posts).toHaveLength(2);
});

function setCitedPresentationFixture(
  response: RoundBriefGenerationResponse,
  excerpts: (typeof firstExcerpt)[],
  catalog: RoundBriefInputs | undefined,
  citations: SourcePresentationBriefProposal["slides"][number]["citations"],
  interaction?: SourcePresentationBriefProposal["slides"][number]["interaction"],
) {
  const proposal: SourcePresentationBriefProposal = {
    sourceDigest: sourcePresentationBriefSourceDigest(excerpts, catalog),
    provider: "ollama",
    model: "qwen3:8b",
    slides: [
      {
        title: "Observing young trees",
        body: "Examine the young trees along the observation route.",
        speakerNotes: "Give the group time to record observations.",
        citations,
        ...(interaction ? { interaction } : {}),
      },
    ],
  };
  response.presentationProposal = proposal;
  response.presentationProposalRevision = presentationBriefProposalRevision(proposal);
}

test("a stale Presentation source preserves the edited brief and requires fresh approval", async ({
  page,
}) => {
  const editedBrief: RoundBrief = {
    ...brief,
    title: "Field guide to young trees",
    objective: "Compare observations of young trees.",
    language: "fr-FR",
  };
  const reapproved: RoundBriefGenerationResponse = { brief: editedBrief, summary: [] };
  const { posts } = await stubGeneration(
    page,
    { brief, summary: [] },
    { steps: [{ status: "failed", errorCode: catalogStale }] },
    reapproved,
  );
  const { quiz, title: sourceTitle, description } = await composeCatalogTurn(page, firstPrompt);
  const approved = await reviewCatalogTurn(page);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const objective = page.getByRole("textbox", { name: "Learning objective", exact: true });
  await expect(title).toHaveValue(brief.title);
  await title.fill(editedBrief.title);
  await objective.fill(editedBrief.objective);
  await page
    .getByRole("combobox", { name: "Language", exact: true })
    .selectOption(editedBrief.language);

  const reviewButton = page.getByRole("button", {
    name: "Review Presentation inputs",
    exact: true,
  });
  const review = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
  const generate = review.getByRole("button", {
    name: "Generate Presentation slides",
    exact: true,
  });
  await reviewButton.click();
  await expect(
    review.getByRole("heading", { name: "Review Presentation inputs", exact: true }),
  ).toBeFocused();
  await expect(review.getByText(editedBrief.title, { exact: true })).toBeVisible();
  await expect(review.getByText(editedBrief.objective, { exact: true })).toBeVisible();
  await expect(review.getByText(sourceTitle, { exact: true })).toBeVisible();
  await expect(review.getByText(description, { exact: true })).toBeVisible();
  await expect(review.getByText(approved.starter!.title, { exact: true })).toBeVisible();
  await expect(review.getByText(approved.starter!.description, { exact: true })).toBeVisible();
  await expect(review.getByText(approved.starter!.audience!)).toBeVisible();
  await expect(review.getByText("Duration (minutes) · 8", { exact: true })).toBeVisible();
  expect(posts).toHaveLength(1);

  const updatedDescription = "Compare leaf wilt with seasonal changes.";
  const updated = await page.request.patch(`${api}/v1/quizzes/${quiz.id}`, {
    data: {
      draft: { ...quiz.draft, description: updatedDescription },
      expectedDraftRevision: quiz.draftRevision,
    },
  });
  expect(updated.ok()).toBe(true);
  await generate.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Catalog sources changed or are unavailable" }),
  ).toBeVisible();
  await expect(review).toBeHidden();
  await expect(title).toHaveValue(editedBrief.title);
  await expect(objective).toHaveValue(editedBrief.objective);
  expect(posts).toHaveLength(2);
  expect(posts[1]?.body).toEqual({
    prompt: editedBrief.objective,
    language: editedBrief.language,
    excerpts: [],
    presentationBrief: editedBrief,
    presentationInteractions: true,
    catalog: { round: approved.round?.ref, starter: approved.starter?.ref },
  });

  const [refreshed] = await Promise.all([verifyCatalog(page), reviewButton.click()]);
  expect(refreshed.status()).toBe(200);
  const current = RoundBriefInputsSchema.parse(await refreshed.json());
  expect(current.round?.ref.revision).toBeGreaterThan(approved.round!.ref.revision);
  expect(current.starter).toEqual(approved.starter);
  await expect(review.getByText(updatedDescription, { exact: true })).toBeVisible();
  await expect(review.getByText(description, { exact: true })).toBeHidden();
  await expect(review.getByText(editedBrief.title, { exact: true })).toBeVisible();
  await expect(review.getByText(approved.starter!.title, { exact: true })).toBeVisible();
  await expect(generate).toBeEnabled();
  expect(posts).toHaveLength(2);

  setCitedPresentationFixture(reapproved, [], current, [
    {
      sourceId: "catalog:round:description",
      locator: "Library Round description",
      quote: updatedDescription,
    },
    {
      sourceId: "catalog:starter:title",
      locator: "Built-in starter title",
      quote: approved.starter!.title,
    },
  ]);
  await generate.click();
  const slides = page.getByRole("region", { name: "Review Presentation slides", exact: true });
  await expect(slides.getByText("Library Round description", { exact: true })).toBeVisible();
  await expect(slides.getByText(updatedDescription, { exact: true })).toBeVisible();
  await expect(slides.getByText("Built-in starter title", { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]?.body).toEqual({
    prompt: editedBrief.objective,
    language: editedBrief.language,
    excerpts: [],
    presentationBrief: editedBrief,
    presentationInteractions: true,
    catalog: { round: current.round?.ref, starter: approved.starter?.ref },
  });
});

test("an archived Presentation source can be removed without rebuilding the brief", async ({
  page,
}) => {
  const editedTitle = "Guide for new park volunteers";
  const editedBrief = { ...brief, title: editedTitle };
  const recovered: RoundBriefGenerationResponse = { brief: editedBrief, summary: [] };
  const { posts } = await stubGeneration(page, firstGeneration, recovered);
  const { quiz, description } = await composeCatalogTurn(page, firstPrompt);
  await selectTreeExcerpt(page, firstExcerpt.locator);
  const approved = await reviewCatalogTurn(page);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toHaveValue(brief.title);
  await title.fill(editedTitle);

  const archived = await page.request.post(`${api}/v1/quizzes/${quiz.id}/archive`, {
    data: { archived: true },
  });
  expect(archived.ok()).toBe(true);
  const reviewButton = page.getByRole("button", {
    name: "Review Presentation inputs",
    exact: true,
  });
  const review = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
  await reviewButton.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "A selected source is unavailable" }),
  ).toBeVisible();
  await expect(review).toBeHidden();
  await expect(title).toHaveValue(editedTitle);
  expect(posts).toHaveLength(1);

  await page.getByRole("combobox", { name: "Library Round", exact: true }).selectOption("");
  await reviewButton.click();
  await expect(review.getByText(editedTitle, { exact: true })).toBeVisible();
  await expect(review.getByText(approved.starter!.title, { exact: true })).toBeVisible();
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toBeVisible();
  await expect(review.getByText(secondExcerpt.text, { exact: true })).toHaveCount(0);
  await expect(review.getByText(description, { exact: true })).toHaveCount(0);
  const generate = review.getByRole("button", {
    name: "Generate Presentation slides",
    exact: true,
  });
  await expect(generate).toBeEnabled();
  expect(posts).toHaveLength(1);

  setCitedPresentationFixture(recovered, [firstExcerpt], { starter: approved.starter }, [
    { sourceId: firstExcerpt.id, locator: firstExcerpt.locator, quote: firstQuote },
    {
      sourceId: "catalog:starter:duration",
      locator: "Built-in starter duration (minutes)",
      quote: "8",
    },
  ]);
  await generate.click();
  const slides = page.getByRole("region", { name: "Review Presentation slides", exact: true });
  await expect(slides.getByText(firstExcerpt.locator, { exact: true })).toBeVisible();
  await expect(slides.getByText(firstQuote, { exact: true })).toBeVisible();
  await expect(
    slides.getByText("Built-in starter duration (minutes)", { exact: true }),
  ).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[1]?.body).toEqual({
    prompt: editedBrief.objective,
    language: editedBrief.language,
    excerpts: [firstExcerpt],
    presentationBrief: editedBrief,
    presentationInteractions: true,
    catalog: { starter: approved.starter?.ref },
  });
});

test("a Presentation context limit during admission allows reducing and reviewing sources", async ({
  page,
}) => {
  const editedBrief = {
    ...brief,
    title: "Field notes for park volunteers",
    objective: "Explain how volunteers can help trees retain moisture.",
  };
  const recovered: RoundBriefGenerationResponse = { brief: editedBrief, summary: [] };
  const { posts, requestIds } = await stubGeneration(
    page,
    firstGeneration,
    { status: 422, error: { code: "ROUND_BRIEF_INPUT_TOO_LARGE" } },
    recovered,
  );
  const { quiz, description } = await composeCatalogTurn(page, firstPrompt);
  await selectTreeExcerpt(page, firstExcerpt.locator);
  await page.getByRole("checkbox", { name: secondExcerpt.locator, exact: true }).check();
  const approved = await reviewCatalogTurn(page);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();

  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const objective = page.getByRole("textbox", { name: "Learning objective", exact: true });
  await expect(title).toHaveValue(brief.title);
  await title.fill(editedBrief.title);
  await objective.fill(editedBrief.objective);

  const reviewButton = page.getByRole("button", {
    name: "Review Presentation inputs",
    exact: true,
  });
  const review = page.getByRole("region", { name: "Review Presentation inputs", exact: true });
  const length = review.getByRole("combobox", { name: "Presentation length" });
  const generate = review.getByRole("button", {
    name: "Generate Presentation slides",
    exact: true,
  });
  await reviewButton.click();
  for (const text of [
    description,
    firstExcerpt.text,
    secondExcerpt.text,
    approved.starter!.title,
  ]) {
    await expect(review.getByText(text, { exact: true })).toBeVisible();
  }
  expect(posts).toHaveLength(1);

  await length.selectOption("extended");
  await generate.click();
  await expect(
    page.getByRole("alert").filter({
      hasText:
        "These inputs are too large for the local model. Shorten the brief or select fewer sources.",
    }),
  ).toBeVisible();
  await expect(review).toBeHidden();
  await expect(title).toHaveValue(editedBrief.title);
  await expect(objective).toHaveValue(editedBrief.objective);
  const round = page.getByRole("combobox", { name: "Library Round", exact: true });
  const excerpt = page.getByRole("checkbox", { name: firstExcerpt.locator, exact: true });
  await expect(round).toHaveValue(quiz.id);
  await expect(excerpt).toBeChecked();
  await round.selectOption("");
  await excerpt.uncheck();
  expect(posts).toHaveLength(2);

  await reviewButton.click();
  await expect(review.getByRole("heading", { name: "Review Presentation inputs" })).toBeFocused();
  await expect(length).toHaveValue("extended");
  await length.selectOption("standard");
  await review.getByRole("button", { name: "Back to brief", exact: true }).click();
  await reviewButton.click();
  await expect(length).toHaveValue("standard");
  for (const text of [
    editedBrief.title,
    editedBrief.objective,
    secondExcerpt.text,
    approved.starter!.title,
  ]) {
    await expect(review.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(review.getByText(description, { exact: true })).toHaveCount(0);
  await expect(review.getByText(firstExcerpt.text, { exact: true })).toHaveCount(0);
  expect(posts).toHaveLength(2);

  setCitedPresentationFixture(recovered, [secondExcerpt], { starter: approved.starter }, [
    { sourceId: secondExcerpt.id, locator: secondExcerpt.locator, quote: "retain moisture" },
    {
      sourceId: "catalog:starter:title",
      locator: "Built-in starter title",
      quote: approved.starter!.title,
    },
  ]);
  await generate.click();
  const slides = page.getByRole("region", { name: "Review Presentation slides", exact: true });
  await expect(slides.getByText(secondExcerpt.locator, { exact: true })).toBeVisible();
  await expect(slides.getByText("Built-in starter title", { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(requestIds[2]).not.toBe(requestIds[1]);
  expect(posts.slice(1)).toEqual([
    {
      query: posts[0].query,
      body: {
        prompt: editedBrief.objective,
        language: editedBrief.language,
        excerpts: [firstExcerpt, secondExcerpt],
        presentationBrief: editedBrief,
        presentationLength: "extended",
        presentationInteractions: true,
        catalog: { round: approved.round?.ref, starter: approved.starter?.ref },
      },
    },
    {
      query: posts[0].query,
      body: {
        prompt: editedBrief.objective,
        language: editedBrief.language,
        excerpts: [secondExcerpt],
        presentationBrief: editedBrief,
        presentationInteractions: true,
        catalog: { starter: approved.starter?.ref },
      },
    },
  ]);

  await slides.getByRole("button", { name: "Back to brief", exact: true }).click();
  await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
  const questionInputs = page.getByRole("region", { name: "Review question inputs", exact: true });
  for (const text of [description, firstExcerpt.text, secondExcerpt.text]) {
    await expect(questionInputs.getByText(text, { exact: true })).toBeVisible();
  }
  expect(posts).toHaveLength(3);
});

test("a stale question job preserves the brief and requires a current source approval", async ({
  page,
}) => {
  const { posts } = await stubGeneration(
    page,
    { brief, summary: [] },
    {
      steps: [{ status: "failed", errorCode: catalogStale }],
    },
  );
  const source = await composeCatalogTurn(page, firstPrompt);
  const approved = await reviewCatalogTurn(page);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toHaveValue(brief.title);
  const editedTitle = "A draft title to preserve";
  await title.fill(editedTitle);
  const reviewButton = page.getByRole("button", { name: "Review question inputs", exact: true });
  await reviewButton.click();
  const review = page.getByRole("region", { name: "Review question inputs", exact: true });
  await expect(review.getByText(source.description, { exact: true })).toBeVisible();
  await expect(review.getByText(`Revision ${approved.round?.ref.revision}`)).toBeVisible();
  expect(posts).toHaveLength(1);
  await review.getByRole("button", { name: "Generate question proposals", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: /revise or rebuild the brief/i }),
  ).toBeVisible();
  await expect(title).toHaveValue(editedTitle);
  await expect(review).toBeHidden();
  await expect(reviewButton).toBeDisabled();
  await expect(page.getByRole("button", { name: "Revise brief", exact: true })).toBeEnabled();
  expect(posts).toHaveLength(2);
  expect(posts[1].body).toEqual({
    prompt: brief.objective,
    language: brief.language,
    excerpts: [],
    questionBrief: { ...brief, title: editedTitle },
    catalog: { round: approved.round?.ref, starter: approved.starter?.ref },
  });
});

test("an updated catalog source blocks question review before a generation request", async ({
  page,
}) => {
  const { posts } = await stubGeneration(page, { brief, summary: [] });
  const { quiz } = await composeCatalogTurn(page, firstPrompt);
  const approved = await reviewCatalogTurn(page);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(brief.title);

  const updated = await page.request.patch(`${api}/v1/quizzes/${quiz.id}`, {
    data: {
      draft: { ...quiz.draft, description: "Compare leaf wilt with seasonal changes." },
      expectedDraftRevision: quiz.draftRevision,
    },
  });
  expect(updated.ok()).toBe(true);
  const verified = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === inputsPath,
  );
  const review = page.getByRole("button", { name: "Review question inputs", exact: true });
  await review.click();
  const response = await verified;
  expect(response.status()).toBe(409);
  expect(response.request().postDataJSON()).toEqual({
    mode: "verify",
    actorId: posts[0].query.expectedActorId,
    workspaceId: posts[0].query.expectedWorkspaceId,
    round: approved.round?.ref,
    starter: approved.starter?.ref,
  });
  await expect(
    page.getByRole("alert").filter({ hasText: /revise or rebuild the brief/i }),
  ).toBeVisible();
  await expect(review).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Generate question proposals", exact: true }),
  ).toBeHidden();
  expect(posts).toHaveLength(1);
});

async function generateCatalogQuestionProposals(page: Page) {
  const approvedBrief = { ...brief, language: "fr-FR" as const };
  const proposals = questionProposalResult(approvedBrief);
  const { posts } = await stubGeneration(page, { brief, summary: [] }, proposals);
  const { quiz } = await composeCatalogTurn(page, firstPrompt);
  const approved = await reviewCatalogTurn(page);
  await page.getByRole("button", { name: "Approve and generate", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toHaveValue(brief.title);
  const language = page.getByRole("combobox", { name: "Language", exact: true });
  await language.selectOption(approvedBrief.language);
  await page.getByRole("button", { name: "Review question inputs", exact: true }).click();
  await page.getByRole("button", { name: "Generate question proposals", exact: true }).click();
  const proposal = page.getByRole("region", { name: "Question proposals", exact: true });
  await expect(proposal).toBeVisible();
  const pins = {
    mode: "verify",
    actorId: posts[0].query.expectedActorId,
    workspaceId: posts[0].query.expectedWorkspaceId,
    round: approved.round?.ref,
    starter: approved.starter?.ref,
  };
  return { approvedBrief, language, pins, posts, proposal, proposals, quiz, title };
}

const inputRoute = (url: URL) => url.pathname === inputsPath;

function verifyCatalog(page: Page) {
  return page.waitForResponse(
    (response) => response.request().method() === "POST" && inputRoute(new URL(response.url())),
  );
}

test("reopening question proposals verifies the same catalog pins and drops stale results", async ({
  page,
}) => {
  const { approvedBrief, language, pins, posts, proposal, proposals, quiz, title } =
    await generateCatalogQuestionProposals(page);
  const backToBrief = proposal.getByRole("button", { name: "Back to brief", exact: true });
  const viewProposals = page.getByRole("button", { name: "View question proposals", exact: true });
  await backToBrief.click();

  let failVerification = true;
  await page.route(inputRoute, async (route) => {
    const request = route.request();
    if (request.method() === "POST" && failVerification) {
      failVerification = false;
      expect(request.postDataJSON()).toEqual(pins);
      await route.abort();
      return;
    }
    await route.fallback();
  });
  await expect(viewProposals).toBeEnabled();
  await viewProposals.click();
  await expect(page.getByRole("alert").filter({ hasText: /check the turn inputs/i })).toBeVisible();
  await expect(viewProposals).toBeEnabled();
  await expect(proposal).toBeHidden();
  expect(posts).toHaveLength(2);

  const [verified] = await Promise.all([verifyCatalog(page), viewProposals.click()]);
  expect(verified.status()).toBe(200);
  expect(verified.request().postDataJSON()).toEqual(pins);
  for (const { prompt } of proposals.proposal.draft.questions)
    await expect(proposal.getByText(prompt, { exact: true })).toBeVisible();
  await backToBrief.click();

  const updated = await page.request.patch(`${api}/v1/quizzes/${quiz.id}`, {
    data: {
      draft: { ...quiz.draft, description: "Compare leaf wilt with seasonal changes." },
      expectedDraftRevision: quiz.draftRevision,
    },
  });
  expect(updated.ok()).toBe(true);
  const [stale] = await Promise.all([verifyCatalog(page), viewProposals.click()]);
  expect(stale.status()).toBe(409);
  expect(stale.request().postDataJSON()).toEqual(pins);
  await expect(
    page.getByRole("alert").filter({ hasText: /revise or rebuild the brief/i }),
  ).toBeVisible();
  await expect(proposal).toBeHidden();
  await expect(viewProposals).toBeHidden();
  await expect(title).toHaveValue(brief.title);
  await expect(language).toHaveValue(approvedBrief.language);
  await expect(
    page.getByRole("button", { name: "Review question inputs", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: "Revise brief", exact: true })).toBeEnabled();
  expect(posts).toHaveLength(2);
});

test("Round rehearsal revalidates the visible proposal's catalog pins", async ({ page }) => {
  const { approvedBrief, language, pins, posts, proposal, quiz, title } =
    await generateCatalogQuestionProposals(page);
  const start = proposal.getByRole("button", { name: "Rehearse Round", exact: true });
  const rehearsal = page.getByRole("region", { name: "Round rehearsal", exact: true });

  const [verified] = await Promise.all([verifyCatalog(page), start.click()]);
  expect(verified.status()).toBe(200);
  expect(verified.request().postDataJSON()).toEqual(pins);
  await expect(rehearsal).toBeVisible();
  await rehearsal.getByRole("button", { name: "Back to question proposals", exact: true }).click();

  const updated = await page.request.patch(`${api}/v1/quizzes/${quiz.id}`, {
    data: {
      draft: { ...quiz.draft, description: "Compare leaf wilt with seasonal changes." },
      expectedDraftRevision: quiz.draftRevision,
    },
  });
  expect(updated.ok()).toBe(true);
  const [stale] = await Promise.all([verifyCatalog(page), start.click()]);
  expect(stale.status()).toBe(409);
  expect(stale.request().postDataJSON()).toEqual(pins);
  await expect(
    page.getByRole("alert").filter({ hasText: /revise or rebuild the brief/i }),
  ).toBeVisible();
  await expect(rehearsal).toBeHidden();
  await expect(proposal).toBeHidden();
  await expect(
    page.getByRole("button", { name: "View question proposals", exact: true }),
  ).toBeHidden();
  await expect(title).toHaveValue(approvedBrief.title);
  await expect(language).toHaveValue(approvedBrief.language);
  expect(posts).toHaveLength(2);
});

test("a keyboard user can retry Round rehearsal after a failed source check", async ({ page }) => {
  const { pins, posts, proposal } = await generateCatalogQuestionProposals(page);
  const start = proposal.getByRole("button", { name: "Rehearse Round", exact: true });
  const failFirstCheck = Promise.withResolvers<void>();
  const checks: unknown[] = [];
  await page.route(inputRoute, async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      checks.push(request.postDataJSON());
      if (checks.length === 1) {
        await failFirstCheck.promise;
        await route.abort();
        return;
      }
    }
    await route.fallback();
  });

  await expect(proposal.getByRole("heading", { name: "Question proposals" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(start).toBeFocused();
  try {
    await page.keyboard.press("Enter");
    await expect(proposal.getByRole("status")).toHaveText("Checking current inputs…");
    await expect(start).toBeDisabled();
    await expect(start).toBeFocused();
    await page.keyboard.press("Enter");
  } finally {
    failFirstCheck.resolve();
  }

  await expect(proposal.getByRole("alert")).toHaveText(
    "Couldn’t check the turn inputs. Try again.",
  );
  await expect(start).toBeEnabled();
  await expect(start).toBeFocused();
  expect(checks).toEqual([pins]);

  const [verified] = await Promise.all([verifyCatalog(page), page.keyboard.press("Enter")]);
  expect(verified.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Round rehearsal", exact: true })).toBeFocused();
  expect(checks).toEqual([pins, pins]);
  expect(posts).toHaveLength(2);
});
