import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PresentationDraftSchema, supportedLocales } from "@openround/contracts";
import { instantiatePresentationTemplate } from "../../lib/presentation-templates";
import { loadPresentationTemplateLocale } from "../../lib/presentation-template-locales";
import { presentationTemplateCopy } from "../../lib/i18n/presentation-template-copy";
import { createQuestionBlock } from "../../lib/presentation-builder";
import { createNativeContentBlock } from "../../lib/presentation-native-scene";
import { hookHarness } from "../canvas-artifact-links/test-support";
import { branchNavigationCopy } from "../presentation/branch-navigation-copy";
import { nativeAudienceCopy } from "../presentation/native-audience-copy";
import { templateCollectionGuide } from "../../lib/template-collections";
import {
  PresentationTemplatePreview,
  PresentationTemplateSlide,
  PresentationTemplateSlides,
  PresentationTemplateThumbnail,
} from "./presentation-template-preview";

vi.mock("react", async (original) => {
  const { hookReact } = await import("../canvas-artifact-links/test-support");
  return hookReact(await original<typeof ReactModule>());
});
vi.mock("../locale-provider", () => ({ useLocale: () => ({ locale: "ko-KR" }) }));

beforeAll(async () => {
  await Promise.all(supportedLocales.map(loadPresentationTemplateLocale));
});

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function interactionDraft() {
  const opening = createNativeContentBlock();
  const checkpoint = createQuestionBlock();
  const hidden = { ...createNativeContentBlock(), hidden: true };
  const destination = createNativeContentBlock();
  const title = destination.scene!.nodes[0]!;
  if (title.type !== "text") throw new Error("Expected a native title");
  title.text = "Plan de suivi";
  const navigation = [
    { label: "Voir le contrôle", targetBlockId: checkpoint.id.toUpperCase() },
    { label: "Diapositive masquée", targetBlockId: hidden.id },
  ].map((target, index) => ({
    ...target,
    id: `00000000-0000-4000-8000-00000000000${index}`,
    type: "navigation" as const,
    frame: { x: 8, y: 45 + 20 * index, width: 40, height: 15 },
  }));
  opening.scene = {
    ...opening.scene!,
    schemaVersion: 6,
    nodes: [...opening.scene!.nodes, ...navigation],
    readingOrder: [...opening.scene!.readingOrder, ...navigation.map(({ id }) => id)],
  };
  checkpoint.question.prompt = "Quel est le prochain geste ?";
  checkpoint.branches = [
    { label: "Revoir le plan", targetBlockId: destination.id.toUpperCase() },
    { label: "Retour invalide", targetBlockId: opening.id },
    { label: "Sans destination", targetBlockId: null },
  ].map((branch, index) => ({
    ...branch,
    id: `00000000-0000-4000-8000-00000000001${index}`,
    condition: { kind: "correct_share", minResponses: 1, minPercent: 50 },
  }));
  const draft = PresentationDraftSchema.parse({
    schemaVersion: 13,
    title: "Consignes d’équipe",
    blocks: [opening, checkpoint, hidden, destination],
  });
  return {
    draft,
    checkpointId: checkpoint.id,
    hiddenId: hidden.id,
    navigationId: navigation[0]!.id,
  };
}

describe("private Presentation template interaction review", () => {
  it("allows authored slide links to navigate within the preview using the standard target rules", () => {
    const { draft, checkpointId, hiddenId, navigationId } = interactionDraft();
    const before = structuredClone(draft);
    const view = hookHarness(() => PresentationTemplateSlides({ draft, contentLocale: "fr-FR" }));
    const preview = view.render();
    const html = renderToStaticMarkup(preview);
    const copy = nativeAudienceCopy("ko-KR");
    expect(html).toContain(copy("Go to slide"));
    expect(html).toContain(copy("Slide navigation is unavailable here."));
    const slide = elements(preview).find((element) => element.type === PresentationTemplateSlide);
    const { interactionRuntime } = slide!.props as React.ComponentProps<
      typeof PresentationTemplateSlide
    >;
    interactionRuntime?.onNavigate?.(navigationId, hiddenId);
    expect(renderToStaticMarkup(view.render())).toContain('data-template-preview-slide="1"');
    interactionRuntime?.onNavigate?.(navigationId, checkpointId.toUpperCase());
    expect(renderToStaticMarkup(view.render())).toContain("Quel est le prochain geste ?");
    expect(draft).toEqual(before);
  });

  it("shows localized checkpoint destinations and follows only available forward branches", () => {
    const { draft } = interactionDraft();
    const view = hookHarness(() => PresentationTemplateSlides({ draft, contentLocale: "fr-FR" }));
    const next = elements(view.render()).find(
      (element) => element.props.children === presentationTemplateCopy("ko-KR")("Next slide"),
    );
    (next!.props.onClick as () => void)();
    const checkpoint = view.render();
    const html = renderToStaticMarkup(checkpoint);
    const copy = branchNavigationCopy("ko-KR");
    expect(html).toContain(copy("Answer branches"));
    expect(html).toContain('lang="fr-FR">Plan de suivi<');
    expect(html).toContain(copy("This branch target is unavailable."));
    const buttons = elements(checkpoint).filter((element) => element.type === "button");
    const named = (label: string) =>
      buttons.find((button) => renderToStaticMarkup(button).includes(label));
    expect(named("Retour invalide")).toBeUndefined();
    expect(named("Sans destination")).toBeUndefined();
    (named("Revoir le plan")!.props.onClick as () => void)();
    expect(renderToStaticMarkup(view.render())).toContain('data-template-preview-slide="4"');
  });
});

describe("template creation-language rendering", () => {
  it("renders the activity guide in the captured content language without changing the draft", () => {
    const draft = instantiatePresentationTemplate("meeting", "fr-FR");
    const guide = templateCollectionGuide("presentation", "meeting", "fr-FR")!;
    const before = JSON.stringify(draft);
    const html = renderToStaticMarkup(
      <PresentationTemplatePreview
        draft={draft}
        guide={guide}
        contentLocale="fr-FR"
        onClose={() => {}}
      />,
    );
    expect(html).toContain(renderToStaticMarkup(<dd lang="fr-FR">{guide.preparation}</dd>));
    expect(html).toContain(renderToStaticMarkup(<dd lang="fr-FR">{guide.followUp}</dd>));
    expect(html).toContain('<dd lang="fr-FR">');
    expect(JSON.stringify(draft)).toBe(before);
  });
  it.each(supportedLocales)(
    "%s marks captured native and facilitated thumbnail copy without changing the draft",
    (locale) => {
      for (const id of ["native-startup-pitch", "review"] as const) {
        const draft = instantiatePresentationTemplate(id, locale);
        const before = JSON.stringify(draft);
        const markup = renderToStaticMarkup(
          <PresentationTemplateThumbnail templateId={id} locale={locale} />,
        );
        expect(markup).toContain(`lang="${locale}"`);
        expect(markup).toContain(`<h1 lang="${locale}"`);
        expect(JSON.stringify(draft)).toBe(before);
      }
    },
  );

  it("keeps French slide text in French after the interface switches to Korean", () => {
    for (const id of ["native-startup-pitch", "review"] as const) {
      const draft = instantiatePresentationTemplate(id, "fr-FR");
      const snapshot = JSON.stringify(draft);
      const markup = renderToStaticMarkup(
        <PresentationTemplatePreview draft={draft} contentLocale="fr-FR" onClose={() => {}} />,
      );
      expect(markup).toMatch(/<h1 lang="fr-FR"[^>]*>/u);
      if (id === "native-startup-pitch") {
        expect(markup).toMatch(/role="img" aria-label="[^"]+" lang="fr-FR"/u);
        expect(markup).toContain('data-template-notes="true"');
        const opening = draft.blocks[0];
        expect(opening?.kind === "content" && opening.speakerNotes).toBeTruthy();
      }
      expect(markup).toContain(presentationTemplateCopy("ko-KR")("Close preview"));
      expect(JSON.stringify(draft)).toBe(snapshot);
    }
    const draft = instantiatePresentationTemplate("review", "fr-FR");
    const question = draft.blocks.find((block) => block.kind === "question")!;
    const markup = renderToStaticMarkup(
      <PresentationTemplateSlide block={question} contentLocale="fr-FR" />,
    );
    expect(markup).toMatch(/<article[^>]*lang="fr-FR"/u);
    expect(markup).toContain(
      `<p lang="ko-KR">${presentationTemplateCopy("ko-KR")("Audience activity")}</p>`,
    );
    expect(markup).toContain(question.kind === "question" ? question.question.prompt : "");
  });

  it("marks authored table and chart labels in French while retaining Korean system labels", () => {
    const draft = instantiatePresentationTemplate("native-startup-pitch", "fr-FR");
    const table = draft.blocks[4]!;
    const chart = draft.blocks[2]!;
    const tableMarkup = renderToStaticMarkup(
      <PresentationTemplateSlide block={table} contentLocale="fr-FR" />,
    );
    expect(tableMarkup).toMatch(/<caption lang="fr-FR">/u);
    expect(tableMarkup).toMatch(/<th lang="fr-FR"/u);
    expect(tableMarkup).toMatch(/<td lang="fr-FR"/u);
    const chartMarkup = renderToStaticMarkup(
      <PresentationTemplateSlide block={chart} contentLocale="fr-FR" />,
    );
    expect(chartMarkup).toContain('<figcaption lang="fr-FR">');
    expect(chartMarkup).toContain(
      `<th lang="ko-KR" scope="col">${nativeAudienceCopy("ko-KR")("Category")}</th>`,
    );
    expect(chartMarkup).toContain('<th lang="fr-FR" scope="row">');
  });

  it("retains an explicit authored text language over the captured creation language", () => {
    const draft = instantiatePresentationTemplate("native-startup-pitch", "fr-FR");
    const block = draft.blocks[0]!;
    if (block.kind !== "content" || !block.scene) throw new Error("Expected native content");
    const title = block.scene.nodes[0]!;
    if (title.type !== "text") throw new Error("Expected text title");
    title.lang = "es";
    const before = JSON.stringify(draft);
    const markup = renderToStaticMarkup(
      <PresentationTemplateSlide block={block} contentLocale="fr-FR" />,
    );
    expect(markup).toMatch(/<h1 lang="es"[^>]*>/u);
    expect(markup).toMatch(/<p lang="fr-FR"[^>]*>/u);
    expect(JSON.stringify(draft)).toBe(before);
  });
});
