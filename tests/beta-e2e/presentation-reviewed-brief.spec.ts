import { expect, test } from "@playwright/test";
import type { CreateReviewedBriefPresentation } from "../../packages/contracts/src/index.ts";
import {
  closeE01Overlays,
  e01ApiUrl,
  readE01Record,
  selectE01Body,
} from "./presentation-e01-support";
import { signInBeta } from "./sign-in";

for (const suffix of ["", " @mobile"]) {
  test(`a reviewed brief creates only the accepted editable slides with private cues${suffix}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    if (suffix) await page.setViewportSize({ width: 320, height: 740 });
    const title = suffix ? "Rétrospective d’équipe" : "Team retrospective";
    const objective = suffix
      ? "Choisir une amélioration pour le prochain atelier."
      : "Choose an improvement for the next workshop.";
    const language = suffix ? "fr-FR" : "en-CA";
    const nodeLanguage = suffix ? "fr" : "en";
    const creations: string[] = [];
    const statuses: number[] = [];
    await page.route("**/v1/presentations/reviewed-brief-drafts", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      creations.push(route.request().postData()!);
      const response = await route.fetch({ maxRetries: 0 });
      statuses.push(response.status());
      // The API commits the first request. Lose just its browser acknowledgement.
      if (creations.length === 1) return route.abort("failed");
      return route.fulfill({ response });
    });
    await signInBeta(page, undefined, { returnTo: "/create/ai" });
    async function draftCount() {
      const response = await page.request.get(`${e01ApiUrl}/v1/presentations`);
      expect(response.status()).toBe(200);
      const { presentations } = (await response.json()) as {
        presentations: { title: string; status: string }[];
      };
      return presentations.filter((deck) => deck.title === title && deck.status === "draft").length;
    }
    const before = await draftCount();
    await page
      .getByRole("textbox", { name: "Describe what you want to create", exact: true })
      .fill(objective);
    await page.getByRole("button", { name: "Preview brief", exact: true }).click();
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    await page.getByRole("textbox", { name: "Learning objective", exact: true }).fill(objective);
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption(language);

    const reviewAction = page.getByRole("button", {
      name: "Review Presentation slides",
      exact: true,
    });
    await reviewAction.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Review Presentation slides", exact: true }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Back to brief", exact: true }).click();
    await expect(reviewAction).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
    await reviewAction.press("Enter");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual((page.viewportSize()?.width ?? 1_280) + 1);
    expect(creations).toEqual([]);
    expect(await draftCount()).toBe(before);

    const create = page.getByRole("button", { name: "Create Presentation draft", exact: true });
    await expect(create).toBeDisabled();
    const includeFirst = page.getByRole("checkbox", { name: /Include slide 1:/u });
    const includeSecond = page.getByRole("checkbox", { name: /Include slide 2:/u });
    const includeThird = page.getByRole("checkbox", { name: /Include slide 3:/u });
    await expect(includeFirst).not.toBeChecked();
    await expect(includeSecond).not.toBeChecked();
    await expect(includeThird).not.toBeChecked();
    await includeThird.check();
    await includeFirst.check();
    await create.click();
    const retry = page.getByRole("button", { name: "Retry draft creation", exact: true });
    await expect(retry).toBeEnabled();
    await retry.click();
    await expect(page).toHaveURL(/\/presentation\/[0-9a-f-]+$/u);
    expect(creations).toHaveLength(2);
    expect(creations[1]).toBe(creations[0]);
    expect(statuses).toEqual([201, 200]);
    expect(await draftCount()).toBe(before + 1);
    const request = JSON.parse(creations[0]!) as CreateReviewedBriefPresentation;
    expect(request).toMatchObject({ title, description: objective, language, reviewed: true });
    expect(request.slides.map((slide) => slide.title)).toEqual([
      title,
      suffix ? "Étapes suivantes" : "Next steps",
    ]);
    expect(request.slides[0]?.speakerNotes).toBeTruthy();
    const id = new URL(page.url()).pathname.split("/").pop()!;
    const stored = await readE01Record(page, id);
    expect(stored.draftRevision).toBe(0);
    expect(stored.draft.blocks).toHaveLength(2);
    expect(stored.draft.blocks.map((block) => block.kind)).toEqual(["content", "content"]);
    const first = stored.draft.blocks[0]!;
    if (first.kind !== "content" || !first.scene) throw new Error("Expected a native slide");
    expect(first.scene.nodes).toMatchObject([
      { type: "text", role: "title", text: title, lang: nodeLanguage },
      { type: "text", role: "body", text: request.slides[0]!.body, lang: nodeLanguage },
    ]);
    expect(first.speakerNotes).toBe(request.slides[0]!.speakerNotes);

    await closeE01Overlays(page);
    const trigger = page.getByRole("button", { name: "Preview", exact: true });
    await trigger.click();
    const preview = page.getByRole("dialog", { name: "Presentation preview", exact: true });
    const slide = preview.getByRole("region", { name: "Slide preview", exact: true });
    await expect(slide.getByRole("heading", { name: title, exact: true })).toHaveAttribute(
      "lang",
      nodeLanguage,
    );
    await expect(preview.getByRole("region", { name: "Private presenter notes" })).toHaveCount(0);
    await preview.getByRole("button", { name: "Presenter view", exact: true }).click();
    await expect(
      preview.getByRole("group", { name: "Speaker notes text", exact: true }),
    ).toHaveText(request.slides[0]!.speakerNotes.replace(/\s+/gu, " "));
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await selectE01Body(page);
    const edited = "Choose one improvement and name an owner.";
    await page.getByRole("textbox", { name: "Node text", exact: true }).fill(edited);
    await expect
      .poll(async () => {
        const block = (await readE01Record(page, id)).draft.blocks[0];
        return block?.kind === "content"
          ? block.scene?.nodes.find((node) => node.type === "text" && node.role === "body")
          : undefined;
      })
      .toMatchObject({ text: edited });
  });
}
