import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { QuestionDraft } from "@openround/contracts";
import { describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "../../lib/i18n/catalog";
import { deliveryAuthoringEnglishMessages } from "../../lib/i18n/domains/delivery-authoring";
import { MediaEditor } from "./media-editor";
import type { QuestionUpdater } from "./types";

vi.mock("../locale-provider", () => ({
  useLocale: () => ({
    locale: "en-CA",
    t: (key: MessageKey) => translate(deliveryAuthoringEnglishMessages, key),
  }),
}));

const question: QuestionDraft = {
  id: "question-id",
  type: "numeric",
  prompt: "Estimate the area",
  correctValue: "4",
  tolerance: "0",
  unit: null,
  timeLimitSeconds: 30,
  basePoints: 1_000,
  explanation: "",
  mediaId: null,
  mediaAlt: "A square split into four parts",
};

function editor(overrides: Partial<Parameters<typeof MediaEditor>[0]> = {}) {
  return MediaEditor({
    question,
    uxBeta: true,
    mediaUploadsEnabled: true,
    mediaState: "idle",
    mediaPreviewUrl: "",
    onRemoveImage: vi.fn(),
    onUpdateQuestion: vi.fn(),
    onUploadImage: vi.fn(),
    ...overrides,
  });
}

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function control(node: ReactNode, id: string) {
  const element = elements(node).find((item) => item.props.id === id);
  if (!element) throw new Error(`Missing media control: ${id}`);
  return element;
}

describe("MediaEditor", () => {
  it("keeps upload and alternative-text controls available without a preview", () => {
    const markup = renderToStaticMarkup(editor());
    expect(markup).toContain('data-has-preview="false"');
    expect(markup).toContain('<label for="media-alt">');
    expect(markup).toContain('id="media-alt"');
    expect(markup).toContain('<label for="media-upload" lang="en-CA">');
    expect(markup).toContain('aria-describedby="media-help"');
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("Remove image");
    expect(markup).toContain("Add image");
    expect(markup).not.toMatch(/<details[^>]*open=""/);
  });

  it("keeps image settings open for an attached image even when preview loading fails", () => {
    const onRemoveImage = vi.fn();
    const node = editor({ question: { ...question, mediaId: "attached-image" }, onRemoveImage });
    const markup = renderToStaticMarkup(node);
    expect(markup).toMatch(/<details[^>]*open=""/);
    expect(markup).toContain("Image settings");
    expect(markup).toContain('id="media-alt"');
    expect(markup).toContain("Image attached. Preview unavailable.");
    expect(markup).toContain("Remove image");
    const remove = elements(node).find((item) => item.type === "button")!;
    (remove.props.onClick as () => void)();
    expect(onRemoveImage).toHaveBeenCalledOnce();
  });

  it("shows whether an attached image has a description and names the alternative-text field", () => {
    const missing = renderToStaticMarkup(
      editor({ question: { ...question, mediaId: "attached-image", mediaAlt: " " } }),
    );
    expect(missing).toContain("Alt text needed");
    expect(missing).toContain('<label for="media-alt">Alternative text</label>');
    expect(missing).toContain('aria-describedby="media-alt-help"');
    expect(
      renderToStaticMarkup(editor({ question: { ...question, mediaId: "attached-image" } })),
    ).toContain("Alt text added");
  });

  it("preserves alternative text, preview removal, and repeated file selection", () => {
    const onUpdateQuestion = vi.fn<QuestionUpdater>();
    const onRemoveImage = vi.fn();
    const onUploadImage = vi.fn();
    const node = editor({
      mediaPreviewUrl: "/scanned-image.png",
      onUpdateQuestion,
      onRemoveImage,
      onUploadImage,
    });
    const markup = renderToStaticMarkup(node);
    expect(markup).toContain('data-has-preview="true"');
    expect(markup).toContain('alt="A square split into four parts"');
    expect(markup).toContain("Remove image");

    const alt = control(node, "media-alt");
    const changeAlt = alt.props.onChange as (event: { target: { value: string } }) => void;
    changeAlt({ target: { value: "Four equal squares" } });
    expect(onUpdateQuestion.mock.calls[0]![0](question)).toEqual({
      ...question,
      mediaAlt: "Four equal squares",
    });
    changeAlt({ target: { value: "" } });
    expect(onUpdateQuestion.mock.calls[1]![0](question).mediaAlt).toBeNull();

    const file = new File(["scanned image"], "square.png", { type: "image/png" });
    const uploadEvent = { target: { files: [file] }, currentTarget: { value: "square.png" } };
    const upload = control(node, "media-upload");
    (upload.props.onChange as (event: typeof uploadEvent) => void)(uploadEvent);
    expect(onUploadImage).toHaveBeenCalledWith(file);
    expect(uploadEvent.currentTarget.value).toBe("");

    const remove = elements(node).find((item) => item.type === "button");
    (remove!.props.onClick as () => void)();
    expect(onRemoveImage).toHaveBeenCalledOnce();
  });

  it("associates each image control with its own label and help when editors share a page", () => {
    const markup = renderToStaticMarkup([
      editor({ idPrefix: "first-question" }),
      editor({ idPrefix: "second-question" }),
    ]);
    for (const prefix of ["first-question", "second-question"]) {
      expect(markup).toContain(`for="${prefix}-media-alt"`);
      expect(markup).toContain(`id="${prefix}-media-alt"`);
      expect(markup).toContain(`aria-describedby="${prefix}-media-alt-help"`);
      expect(markup).toContain(`id="${prefix}-media-alt-help"`);
      expect(markup).toContain(`for="${prefix}-media-upload"`);
      expect(markup).toContain(`id="${prefix}-media-upload"`);
      expect(markup).toContain(`aria-describedby="${prefix}-media-help"`);
      expect(markup).toContain(`id="${prefix}-media-help"`);
    }
  });

  it("locks alternative text, file selection and removal during review operations", () => {
    const node = editor({ disabled: true, question: { ...question, mediaId: "attached-image" } });
    expect(control(node, "media-alt").props.disabled).toBe(true);
    expect(control(node, "media-upload").props.disabled).toBe(true);
    expect(elements(node).find((item) => item.type === "button")?.props.disabled).toBe(true);
  });

  it("blocks another upload while a finalized attachment waits, while preserving alternative-text editing", () => {
    const node = editor({ uploadBlocked: true });
    expect(control(node, "media-upload").props.disabled).toBe(true);
    expect(control(node, "media-alt").props.disabled).not.toBe(true);
    const markup = renderToStaticMarkup(node);
    expect(markup).toContain(
      "Finish or discard the uploaded image attachment before choosing another image.",
    );
    expect(markup).not.toContain("configures malware scanning");
    expect(markup).not.toContain("Checking image safety");
  });

  it.each(["uploading", "scanning"] as const)(
    "keeps file selection disabled while %s",
    (mediaState) => {
      const node = editor({ mediaState });
      expect(control(node, "media-upload").props.disabled).toBe(true);
      expect(renderToStaticMarkup(node)).toContain('role="status"');
      expect(control(editor({ mediaUploadsEnabled: false }), "media-upload").props.disabled).toBe(
        true,
      );
    },
  );
});
