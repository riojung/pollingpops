import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  clickEditorAction,
  createE01Deck,
  e01Slide,
  enterE01Editor,
  openE01Inspector,
  readE01Record,
  selectE01Block,
} from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

const originalNotes = "Pause for questions after the introduction.";
const cueInstruction = "Ask the room to name one assumption they would revisit.";
const customNotes = `${originalNotes}\n\nRecheck cue\n${cueInstruction}`;
const defaultCueInstruction = "Revisit this point and check what the audience understands.";

test("Undo removes the recheck cue while keeping notes typed immediately before it", async ({
  page,
}) => {
  await signInBeta(page);
  const slide = { ...e01Slide("Launch assumptions"), speakerNotes: originalNotes };
  const record = await createE01Deck(page, [slide]);
  await enterE01Editor(page, record.id, false);
  await openE01Inspector(page, "Notes");
  const editor = page.getByRole("region", { name: "Speaker notes editor", exact: true });
  const field = editor.getByRole("textbox", { name: "Speaker notes", exact: true });
  const insert = editor.getByRole("button", { name: "Add recheck cue", exact: true });
  const addition = " Capture one unanswered question.";
  const editedNotes = `${originalNotes}${addition}`;

  // Keep both edits within the same history coalescing window on slow browser workers.
  await page.clock.setFixedTime(new Date());
  await field.focus();
  await field.evaluate((element: HTMLTextAreaElement) => {
    element.setSelectionRange(element.value.length, element.value.length);
  });
  await page.keyboard.insertText(addition);
  await expect(field).toHaveValue(editedNotes);
  await insert.press("Enter");
  await expect(field).toHaveValue(`${editedNotes}\n\nRecheck cue\n${defaultCueInstruction}`);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(field).toHaveValue(editedNotes, { timeout: 2_000 });
  await expect
    .poll(async () => (await readE01Record(page, record.id)).draft.blocks[0])
    .toMatchObject({ id: slide.id, speakerNotes: editedNotes });
});

test("a facilitator can edit and save a recheck cue that stays out of shares and exports", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await signInBeta(page);
  const title = "Launch assumptions";
  const slide = { ...e01Slide(title), speakerNotes: originalNotes };
  const record = await createE01Deck(page, [slide]);
  const saved = async () => (await readE01Record(page, record.id)).draft.blocks[0];
  await enterE01Editor(page, record.id, false);
  await openE01Inspector(page, "Notes");
  const editor = page.getByRole("region", { name: "Speaker notes editor", exact: true });
  const field = editor.getByRole("textbox", { name: "Speaker notes", exact: true });
  const insert = editor.getByRole("button", { name: "Add recheck cue", exact: true });
  await expect(field).toHaveValue(originalNotes);
  await expect(insert).toBeVisible();
  await insert.press("Enter");
  await expect(field).toBeFocused();
  const insertedNotes = `${originalNotes}\n\nRecheck cue\n${defaultCueInstruction}`;
  await expect(field).toHaveValue(insertedNotes);
  await expect.poll(saved).toMatchObject({ id: slide.id, speakerNotes: insertedNotes });
  await field.fill(customNotes);
  await expect.poll(saved).toMatchObject({ id: slide.id, speakerNotes: customNotes });
  await page.reload();
  await openE01Inspector(page, "Notes");
  await expect(field).toHaveValue(customNotes);

  const publish = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/v1/presentations/${record.id}/publish`,
  );
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  expect((await publish).status()).toBe(200);

  await clickEditorAction(page, "Share review link");
  const sharing = page.getByRole("dialog", { name: "Share a private review link", exact: true });
  await sharing.getByRole("button", { name: "Create link", exact: true }).click();
  const link = sharing.getByRole("textbox", { name: "Your private link", exact: true });
  await expect(link).toBeVisible();
  const reader = await browser.newPage();
  try {
    const review = reader.waitForResponse((response) =>
      new URL(response.url()).pathname.startsWith("/v1/shared-presentations/"),
    );
    await reader.goto(await link.inputValue());
    const response = await review;
    expect(response.status()).toBe(200);
    expect(await response.text()).not.toMatch(/speakerNotes|Recheck cue/);
    await expect(reader.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(reader.locator("body")).not.toContainText(cueInstruction);
  } finally {
    await reader.close();
  }
  await sharing.getByRole("button", { name: "Close", exact: true }).click();

  await clickEditorAction(page, "Export presentation");
  const exporting = page.getByRole("dialog", { name: "Export presentation", exact: true });
  await exporting.getByRole("combobox", { name: "Format", exact: true }).selectOption("html");
  const download = page.waitForEvent("download");
  await exporting.getByRole("button", { name: "Download export", exact: true }).click();
  const html = await readFile(await (await download).path(), "utf8");
  expect(html).toContain(title);
  expect(html).not.toMatch(/speakerNotes|Recheck cue/);
  expect(html).not.toContain(cueInstruction);
});

for (const suffix of ["", " @mobile"]) {
  test(`recheck cue navigation reaches long private notes and keeps the authored title language${suffix}`, async ({
    page,
  }) => {
    const mobile = Boolean(suffix);
    await page.setViewportSize(mobile ? { width: 390, height: 740 } : { width: 1280, height: 600 });
    await signInBeta(page);
    const openingTitle = "Launch review opening";
    const opening = e01Slide(openingTitle);
    const cueTitle = "Revenir sur les hypothèses";
    const cue = e01Slide(cueTitle);
    const scene = cue.scene!;
    const title = scene.nodes.find((node) => node.type === "text" && node.role === "title");
    if (!title) throw new Error("Expected a native slide title");
    scene.schemaVersion = 7;
    title.lang = "fr";
    const longNotes = `${originalNotes}\n`.repeat(32);
    cue.speakerNotes = `${longNotes}\nRecheck cue\n${cueInstruction}`;
    const record = await createE01Deck(page, [opening, cue], 16);
    await enterE01Editor(page, record.id, mobile);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "Presentation preview", exact: true });
    await preview.getByRole("button", { name: "Presenter view", exact: true }).click();
    const slide = preview.getByRole("region", { name: "Slide preview", exact: true });
    const notesText = preview.getByRole("group", { name: "Speaker notes text", exact: true });
    const summary = preview.locator("summary").filter({ hasText: /^Recheck cues$/ });
    const stage = preview.locator("summary").filter({ hasText: /^Rehearse stage$/ });
    const button = preview.getByRole("button", { name: `Slide 2 · ${cueTitle}`, exact: true });
    const cueHeading = notesText.getByText("Recheck cue", { exact: true });

    await expect(slide.getByRole("heading", { name: openingTitle, exact: true })).toBeVisible();
    await expect(summary.locator("xpath=ancestor::details[1]")).toHaveJSProperty("open", false);
    await notesText.focus();
    await page.keyboard.press("Tab");
    await expect(summary).toBeFocused();
    await page.keyboard.press("Tab");
    await expect.soft(stage).toBeFocused({ timeout: 2_000 });
    await stage.focus();
    await page.keyboard.press("Shift+Tab");
    await expect.soft(summary).toBeFocused({ timeout: 2_000 });

    await summary.click();
    await expect.soft(button.getByText(cueTitle, { exact: true })).toHaveAttribute("lang", "fr", {
      timeout: 2_000,
    });
    await button.press("Enter");
    await expect(slide.getByRole("heading", { name: cueTitle, exact: true })).toBeVisible();
    await expect(button).toHaveAttribute("aria-current", "step");
    await expect(notesText).toContainText(cueInstruction);
    await expect.soft(notesText).toBeFocused({ timeout: 2_000 });
    await expect.soft(cueHeading).toBeInViewport({ ratio: 0.9, timeout: 2_000 });

    await notesText.evaluate((element) => element.scrollTo({ top: 0, behavior: "instant" }));
    await expect(cueHeading).not.toBeInViewport();
    await button.click();
    await expect.soft(notesText).toBeFocused({ timeout: 2_000 });
    await expect(cueHeading).toBeInViewport({ ratio: 0.9, timeout: 2_000 });
  });
}

test("the private rehearsal outline follows a cue slide through reorder, hide and delete", async ({
  page,
}) => {
  await signInBeta(page);
  const openingTitle = "Launch review opening";
  const cueTitle = "Revisit launch assumptions";
  const opening = e01Slide(openingTitle);
  const cue = { ...e01Slide(cueTitle), speakerNotes: customNotes };
  const closing = e01Slide("Choose the next action");
  const record = await createE01Deck(page, [opening, cue, closing]);
  const savedBlocks = async () => (await readE01Record(page, record.id)).draft.blocks;
  const preview = page.getByRole("dialog", { name: "Presentation preview", exact: true });
  const slide = preview.getByRole("region", { name: "Slide preview", exact: true });
  const summary = preview.locator("summary").getByText("Recheck cues", { exact: true });
  const notes = preview.getByRole("region", { name: "Private presenter notes", exact: true });
  const notesText = notes.getByRole("group", { name: "Speaker notes text", exact: true });
  const button = (position: number) =>
    preview.getByRole("button", { name: `Slide ${position} · ${cueTitle}`, exact: true });

  const openOutline = async () => {
    await selectE01Block(page, openingTitle, false);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await preview.getByRole("button", { name: "Presenter view", exact: true }).click();
    await expect(slide.getByRole("heading", { name: openingTitle, exact: true })).toBeVisible();
    await expect(summary).toBeVisible();
    await expect(summary.locator("xpath=ancestor::details[1]")).toHaveJSProperty("open", false);
    await summary.click();
  };

  const jumpToCue = async (position: number) => {
    await button(position).press("Enter");
    await expect(notesText).toBeFocused();
    await expect(slide.getByRole("heading", { name: cueTitle, exact: true })).toBeVisible();
    await expect(notes).toContainText(cueInstruction);
    await expect(notes).toContainText(`Slide ${position} of 3`);
  };

  const closePreview = () =>
    preview.getByRole("button", { name: "Close preview", exact: true }).click();

  await enterE01Editor(page, record.id, false);
  await openOutline();
  await jumpToCue(2);
  await preview.getByRole("button", { name: "Audience view", exact: true }).click();
  await expect(summary).toHaveCount(0);
  await expect(notes).toHaveCount(0);
  await expect(preview).not.toContainText(cueInstruction);
  await expect(slide.getByRole("heading", { name: cueTitle, exact: true })).toBeVisible();
  await closePreview();
  expect(await readE01Record(page, record.id)).toEqual(record);

  await selectE01Block(page, cueTitle, false);
  await page.getByRole("button", { name: "Move later", exact: true }).click();
  await expect
    .poll(async () => (await savedBlocks()).map(({ id }) => id))
    .toEqual([opening.id, closing.id, cue.id]);
  await openOutline();
  await jumpToCue(3);
  await closePreview();

  const expectUnavailableCue = async () => {
    await openOutline();
    await expect(button(3)).toHaveCount(0);
    await expect(preview).toContainText(
      "No visible slides have a recheck cue. Add one in Notes or unhide a slide with a cue.",
    );
    await closePreview();
  };

  await selectE01Block(page, cueTitle, false);
  await page.getByRole("button", { name: "Hide slide", exact: true }).click();
  await expect
    .poll(savedBlocks)
    .toContainEqual(expect.objectContaining({ id: cue.id, hidden: true }));
  await expectUnavailableCue();

  await selectE01Block(page, cueTitle, false);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect
    .poll(async () => (await savedBlocks()).map(({ id }) => id))
    .toEqual([opening.id, closing.id]);
  await expectUnavailableCue();
});
