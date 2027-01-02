import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test as base, type Page } from "@playwright/test";
import type {
  ContentSlideDraft,
  LibraryItemsResponse,
} from "../../packages/contracts/src/index.ts";
import { specialistLocale } from "./option-b-specialist-support";
import { cleanupPm07Fixtures } from "./pm07-facilitator-cleanup";
import { e01ApiUrl, e01Slide, enterE01Editor, type E01Record } from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const test = base.extend<{ fixtureIds: { presentationIds: string[]; folderId?: string } }>({
  fixtureIds: [
    async ({ page }, use) => {
      const fixtureIds = { presentationIds: [] };
      await use(fixtureIds);
      expect
        .soft(await cleanupPm07Fixtures(page.request, fixtureIds), "Fixture cleanup")
        .toEqual([]);
    },
    { timeout: 60_000 },
  ],
});

type SearchMode = "metadata" | "keyword";
const observationMode = process.env.CI ? undefined : process.env.PM07_OBSERVE || undefined;
if (
  observationMode !== undefined &&
  observationMode !== "metadata" &&
  observationMode !== "keyword"
) {
  throw new Error("PM07_OBSERVE must be metadata or keyword");
}
if (observationMode) {
  // Playwright can otherwise save an accessibility snapshot after interruption.
  process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";
  test.use({ screenshot: "off", trace: "off", video: "off" });
}

type FixtureSlide = { title: string; body: string; notes?: string; hidden?: true };
type FixtureDeck = { title: string; description: string; slides: FixtureSlide[] };
const privateCue = "rehearsal cue";
const hiddenTitle = "Prelaunch calibration";
const planningClue = "planning committee members";
const councilClue = "advisory council members";
const logisticsSlide = { title: "Room setup", body: "Place markers and name cards at each table." };
const corpus = {
  quarterly: {
    title: "Quarterly facilitation",
    description: "Planning material for new team leads.",
    slides: [
      {
        title: "Welcome and objectives",
        body: "Decide who will lead each discussion.",
        notes: privateCue,
      },
      {
        title: "Shift handover",
        body: "Review the handoff checklist before the shift changes.",
      },
      { title: hiddenTitle, body: "Check the readings before launch.", hidden: true },
    ],
  },
  decisions: {
    title: "Workshop decisions",
    description: `Workshop materials for ${planningClue}.`,
    slides: [
      { title: "Decision agenda", body: "Agree on the order of the proposals." },
      { title: "Quorum threshold", body: "Proceed when six voting members are present." },
    ],
  },
  shift: {
    title: "Shift coordination",
    description: "Planning material for new shift coordinators.",
    slides: [
      { title: "Start of shift", body: "Assign the first coverage areas." },
      {
        title: "Team changeover",
        body: "Review the changeover checklist after the daily briefing.",
      },
    ],
  },
  committee: {
    title: "Committee procedures",
    description: `Workshop materials for ${councilClue}.`,
    slides: [
      { title: "Meeting sequence", body: "Introduce each motion in turn." },
      { title: "Required quorum", body: "Begin when eight voting members are present." },
    ],
  },
  logistics: {
    title: "Facilitation logistics",
    description: "Room arrangements and materials for an in-person workshop.",
    slides: [logisticsSlide],
  },
} satisfies Record<string, FixtureDeck>;

// Publish these after both target decks so the shared clues exercise default Recent ranking.
const committeeDistractors: FixtureDeck[] = [
  {
    title: "Joint orientation",
    description: `An orientation for ${planningClue} and ${councilClue} on meeting roles.`,
    slides: [{ title: "Meeting roles", body: "Assign a note-taker and a timekeeper." }],
  },
  {
    title: "Meeting calendar",
    description: `Scheduling resources for ${planningClue} and ${councilClue}.`,
    slides: [{ title: "Calendar reminders", body: "Send reminders one week before each meeting." }],
  },
  {
    title: "Preparing the agenda",
    description: `A guide for ${planningClue} and ${councilClue} on submitting agenda items.`,
    slides: [{ title: "Proposal submissions", body: "Send proposals to the meeting coordinator." }],
  },
  {
    title: "Accessible meetings",
    description: `Accessibility guidance for ${planningClue} and ${councilClue}.`,
    slides: [{ title: "Accessible materials", body: "Offer large-print copies on request." }],
  },
  {
    title: "Workshop materials",
    description: `How ${planningClue} and ${councilClue} receive their workshop materials.`,
    slides: [{ title: "Preparing the room", body: "Put an agenda and a workbook at each seat." }],
  },
];

type DeckName = keyof typeof corpus;
type PublishedDeck = { id: string; versionId: string; slideIds: string[] };
type SearchProbe = {
  label: string;
  query: string;
  matches: "both" | "keyword" | "neither";
  target?: DeckName;
  slideIndex?: number;
  crowded?: true;
};
const probes: SearchProbe[] = [
  { label: "metadata description", query: "new team leads", matches: "both", target: "quarterly" },
  {
    label: "literal slide body",
    query: "handoff checklist",
    matches: "keyword",
    target: "quarterly",
    slideIndex: 1,
  },
  {
    label: "literal slide title",
    query: "quorum threshold",
    matches: "keyword",
    target: "decisions",
    slideIndex: 1,
  },
  {
    label: "crowded planning committee clue",
    query: planningClue,
    matches: "both",
    target: "decisions",
    crowded: true,
  },
  {
    label: "crowded advisory council clue",
    query: councilClue,
    matches: "both",
    target: "committee",
    crowded: true,
  },
  {
    label: "paraphrase",
    query: "minimum attendance",
    matches: "neither",
    target: "decisions",
    slideIndex: 1,
  },
  { label: "private speaker notes", query: privateCue, matches: "neither" },
  { label: "hidden draft slide", query: hiddenTitle.toLowerCase(), matches: "neither" },
  { label: "unrelated text", query: "ceramic kiln", matches: "neither" },
];

function fixtureSlide({ title, body, notes = "", hidden }: FixtureSlide): ContentSlideDraft {
  const slide = e01Slide(title);
  const bodyNode = slide.scene?.nodes.find((node) => node.type === "text" && node.role === "body");
  if (bodyNode?.type !== "text") throw new Error("Expected a native body text node");
  bodyNode.text = body;
  return { ...slide, speakerNotes: notes, ...(hidden && { hidden }) };
}

async function publishFixture(
  page: Page,
  folderId: string,
  createdIds: string[],
  { title, description, slides }: FixtureDeck,
): Promise<PublishedDeck> {
  const presentations = `${e01ApiUrl}/v1/presentations`;
  const created = await page.request.post(presentations, { data: { title, description } });
  expect(created.status(), await created.text()).toBe(201);
  const { presentation } = (await created.json()) as { presentation: E01Record };
  const { id } = presentation;
  createdIds.push(id);
  const deckUrl = `${presentations}/${id}`;
  const blocks = slides.map(fixtureSlide);
  const saved = await page.request.put(`${deckUrl}/draft`, {
    data: {
      draft: { ...presentation.draft, blocks, schemaVersion: 6 },
      expectedRevision: presentation.draftRevision,
      mutationId: randomUUID(),
      schemaVersion: 2,
    },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  const { presentation: draft } = (await saved.json()) as { presentation: E01Record };
  const organized = await page.request.patch(`${deckUrl}/organization`, { data: { folderId } });
  expect(organized.status()).toBe(200);
  const published = await page.request.post(`${deckUrl}/publish`, {
    data: { expectedDraftRevision: draft.draftRevision },
  });
  expect(published.status(), await published.text()).toBe(200);
  const { version } = (await published.json()) as {
    version: { id: string; content: { blocks: Array<{ id: string }> } };
  };
  expect(version.content.blocks.map((block) => block.id)).toEqual(
    blocks.filter((block) => !block.hidden).map((block) => block.id),
  );
  return { id, versionId: version.id, slideIds: blocks.map((block) => block.id) };
}

function isLibraryRead(url: URL) {
  return url.origin === e01ApiUrl && url.pathname === "/v1/library/items";
}

function publishedSlidePath(deck: PublishedDeck, slideIndex: number) {
  return `/library/published-slide/${deck.id}/${deck.versionId}/${deck.slideIds[slideIndex]}`;
}

async function warmReadingRoutes(page: Page, deck: PublishedDeck) {
  const heading = { name: logisticsSlide.title, exact: true };
  await enterE01Editor(page, deck.id, false);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Presentation preview" }).getByRole("heading", heading),
  ).toBeVisible();
  await page.goto(publishedSlidePath(deck, 0));
  await expect(page.getByRole("heading", heading)).toBeVisible();
}

async function checkNewTabSearch(page: Page, mode: SearchMode) {
  const [tab] = await Promise.all([
    page.context().waitForEvent("page", { timeout: 10_000 }),
    page
      .locator("[data-library-discovery]")
      .getByRole("link", { name: "Presentations", exact: true })
      .click({ button: "middle" }),
  ]);
  try {
    const results = tab.locator("[data-library-results]");
    await expect(results).toBeVisible();
    const searchBox = tab.getByRole("searchbox", { name: "Search all content", exact: true });
    const query = "handoff checklist";
    await searchBox.fill(query);
    await searchBox.press("Enter");
    await expect(tab).toHaveURL((url) => url.searchParams.get("q") === query);
    if (mode === "metadata") {
      await expect(
        results.getByRole("heading", { name: "No matching content", exact: true }),
      ).toBeVisible();
    } else {
      await expect(results.getByRole("link", { name: /^Open matching slide\b/ })).toBeVisible();
    }
  } finally {
    await tab.close();
  }
}

test("PM-07 compares metadata and keyword search on the same synthetic Library corpus", async ({
  page,
  fixtureIds,
}, testInfo) => {
  test.setTimeout(120_000);
  if (observationMode && testInfo.project.use.headless !== false) {
    throw new Error("PM07_OBSERVE requires --headed");
  }

  await signInBeta(page, undefined, { returnTo: "/library" });
  await specialistLocale(page, "en-CA");
  // The isolated benchmark run starts a fresh beta workspace. A folder scopes the
  // same corpus for full-suite runs, which share the seeded Presentation rollout.
  const foldersUrl = `${e01ApiUrl}/v1/folders`;
  const folder = await page.request.post(foldersUrl, {
    data: { name: `PM-07 synthetic ${randomUUID().slice(0, 8)}`, artifactType: "presentation" },
  });
  expect(folder.status()).toBe(201);
  const {
    folder: { id: folderId },
  } = (await folder.json()) as { folder: { id: string } };
  fixtureIds.folderId = folderId;
  const decks = new Map<DeckName, PublishedDeck>();
  for (const name of Object.keys(corpus) as DeckName[]) {
    decks.set(name, await publishFixture(page, folderId, fixtureIds.presentationIds, corpus[name]));
  }
  for (const distractor of committeeDistractors) {
    await publishFixture(page, folderId, fixtureIds.presentationIds, distractor);
  }

  const libraryPath = `/library?${new URLSearchParams({
    kind: "presentation",
    status: "published",
    folder: folderId,
  })}`;
  const library = page.locator("[data-library-discovery]");
  const results = library.locator("[data-library-results]");
  const cards = results.getByRole("article");
  const titles = cards.getByRole("heading");
  const searchBox = library.getByRole("searchbox", { name: "Search all content", exact: true });
  const openMatch = cards.getByRole("link", { name: /^Open matching slide\b/ });
  const loadCorpus = async () => {
    await page.goto(libraryPath);
    await expect(library.getByRole("link", { name: "My workspace", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(results).toHaveAttribute("aria-busy", "false");
    await expect(titles).toHaveCount(fixtureIds.presentationIds.length);
    await expect(library.getByRole("combobox", { name: "Status", exact: true })).toHaveValue(
      "published",
    );
    await expect(library.getByRole("combobox", { name: "Sort by", exact: true })).toHaveValue(
      "recent",
    );
  };
  let mode: SearchMode = observationMode ?? "metadata";
  // Use the same request handler in both arms, including tabs opened by the facilitator.
  await page.context().route(isLibraryRead, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      mode === "metadata" &&
      request.method() === "GET" &&
      url.searchParams.has("includeSlideMatches")
    ) {
      url.searchParams.delete("includeSlideMatches");
      await route.continue({ url: url.toString() });
      return;
    }
    await route.continue();
  });

  // Compile both possible routes in each fresh browser run before measuring navigation.
  await warmReadingRoutes(page, decks.get("logistics")!);
  if (observationMode) {
    await loadCorpus();
    test.setTimeout(0);
    console.log(`PM-07 ${observationMode} Library is ready. Resume Playwright to end the session.`);
    await page.pause();
    return;
  }

  const observations = [];
  for (const nextMode of ["metadata", "keyword"] as const) {
    mode = nextMode;
    await loadCorpus();
    for (const probe of probes) {
      const targetTitle = probe.target ? corpus[probe.target].title : undefined;
      const deck = probe.target ? decks.get(probe.target) : undefined;
      const slide =
        probe.target && probe.slideIndex !== undefined
          ? corpus[probe.target].slides[probe.slideIndex]
          : undefined;
      const shouldMatch =
        probe.matches === "both" || (probe.matches === "keyword" && mode === "keyword");

      await searchBox.fill(probe.query);
      const startedAt = performance.now();
      const [response] = await Promise.all([
        page.waitForResponse((candidate) => {
          const url = new URL(candidate.url());
          return (
            isLibraryRead(url) &&
            url.searchParams.get("q") === probe.query &&
            candidate.request().method() === "GET"
          );
        }),
        searchBox.press("Enter"),
      ]);
      expect(response.status()).toBe(200);
      await expect(page).toHaveURL((url) => url.searchParams.get("q") === probe.query);
      await expect(results).toHaveAttribute("aria-busy", "false");
      if (probe.crowded) {
        await expect(titles).toHaveCount(committeeDistractors.length + 1);
        await expect(titles.last()).toHaveText(targetTitle!);
      } else if (shouldMatch) {
        await expect(titles).toHaveText([targetTitle!]);
      } else {
        await expect(
          results.getByRole("heading", { name: "No matching content", exact: true }),
        ).toBeVisible();
        await expect(cards).toHaveCount(0);
      }
      const submitToResultsMs = Math.round(performance.now() - startedAt);
      const returnedTitles = await titles.allTextContents();
      if (probe.crowded) {
        expect(returnedTitles.slice(0, -1).toSorted()).toEqual(
          committeeDistractors.map(({ title }) => title).toSorted(),
        );
      }
      const rank = targetTitle ? returnedTitles.indexOf(targetTitle) + 1 : 0;
      const data = (await response.json()) as LibraryItemsResponse;
      const { requestStart, responseEnd } = response.request().timing();
      expect(data.facets).toEqual({
        kinds: { round: 0, presentation: returnedTitles.length, survey: 0 },
        statuses: { draft: 0, published: returnedTitles.length, archived: 0 },
        total: returnedTitles.length,
      });
      expect(JSON.stringify(data)).not.toMatch(/rehearsal cue|prelaunch calibration/i);

      let submitToReaderMs: number | null = null;
      if (shouldMatch && slide && deck && probe.slideIndex !== undefined) {
        const publishedPath = publishedSlidePath(deck, probe.slideIndex);
        await expect(cards.getByRole("blockquote")).toContainText(new RegExp(probe.query, "i"));
        await expect(openMatch).toHaveAttribute("href", publishedPath);
        await openMatch.press("Enter");
        await expect(page).toHaveURL(publishedPath);
        await expect(page.getByRole("heading", { name: slide.title, exact: true })).toBeVisible();
        await expect(page.getByText(slide.body, { exact: true })).toBeVisible();
        submitToReaderMs = Math.round(performance.now() - startedAt);
        await expect(page.locator("body")).not.toContainText(privateCue);
        await expect(page.getByText(hiddenTitle, { exact: true })).toHaveCount(0);
        await expect(page.locator('[contenteditable="true"]')).toHaveCount(0);
        await page.goBack();
        await expect(searchBox).toHaveValue(probe.query);
      } else {
        await expect(openMatch).toHaveCount(0);
      }
      observations.push({
        mode,
        probe: probe.label,
        resultCount: returnedTitles.length,
        targetDeckRank: rank || null,
        targetInTopFive: targetTitle ? rank > 0 && rank <= 5 : null,
        noResult: returnedTitles.length === 0,
        exactPublishedSlideOpened: slide ? submitToReaderMs !== null : null,
        requestToResponseMs:
          requestStart >= 0 && responseEnd >= requestStart
            ? Math.round((responseEnd - requestStart) * 10) / 10
            : null,
        submitToResultsMs,
        submitToReaderMs,
      });
    }
    await loadCorpus();
    await checkNewTabSearch(page, mode);
  }

  const reportPath = testInfo.outputPath("pm07-synthetic-browser.json");
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        evidence: "Synthetic local browser automation",
        project: testInfo.project.name,
        deckCount: fixtureIds.presentationIds.length,
        observations,
      },
      null,
      2,
    ) + "\n",
  );
  await testInfo.attach("PM-07 synthetic browser observations", {
    path: reportPath,
    contentType: "application/json",
  });
});
