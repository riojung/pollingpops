import type * as ReactModule from "react";
import type { DetailsHTMLAttributes, ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createContentBlock } from "../../lib/presentation-builder";
import { createNativeContentBlock } from "../../lib/presentation-native-scene";
import { PresentationRecheckCueOutline } from "./presentation-recheck-cue-outline";
import { PRESENTATION_RECHECK_CUE } from "./presentation-recheck-cue";

const disclosure = vi.hoisted(() => ({ expanded: undefined as boolean | undefined }));
vi.mock("react", async (original) => {
  const react = await original<typeof ReactModule>();
  return {
    ...react,
    useState: (initial: boolean) =>
      disclosure.expanded === undefined
        ? react.useState(initial)
        : [disclosure.expanded, (expanded: boolean) => (disclosure.expanded = expanded)],
  };
});

function cueSlides() {
  const native = createNativeContentBlock();
  const title = native.scene!.nodes[0]!;
  if (title.type !== "text") throw new Error("Expected a text title");
  title.text = "Vérifier la compréhension";
  title.lang = "fr";
  native.speakerNotes = PRESENTATION_RECHECK_CUE;

  const legacy = createContentBlock();
  legacy.textElements[0]!.text = "Legacy slide title";
  legacy.speakerNotes = PRESENTATION_RECHECK_CUE;
  return [native, legacy];
}

describe("PresentationRecheckCueOutline", () => {
  afterEach(() => {
    disclosure.expanded = undefined;
  });

  it("keeps cue controls outside the closed disclosure's DOM", () => {
    const markup = renderToStaticMarkup(
      <PresentationRecheckCueOutline visibleBlocks={cueSlides()} onJump={vi.fn()} />,
    );
    expect(markup).toContain("<summary>Recheck cues</summary></details>");
  });

  it("mounts and removes cue controls in response to native toggle events", () => {
    disclosure.expanded = false;
    const props = { visibleBlocks: cueSlides(), onJump: vi.fn() };
    const render = () =>
      PresentationRecheckCueOutline(props) as ReactElement<
        DetailsHTMLAttributes<HTMLDetailsElement>
      >;
    const toggle = (open: boolean) => {
      const onToggle = render().props.onToggle;
      expect(onToggle).toBeTypeOf("function");
      onToggle!({ currentTarget: { open } } as Parameters<NonNullable<typeof onToggle>>[0]);
    };

    toggle(true);
    expect(renderToStaticMarkup(render())).toContain("<button");
    toggle(false);
    expect(renderToStaticMarkup(render())).not.toContain("<button");
  });

  it("keeps the authored language on the native slide title", () => {
    disclosure.expanded = true;
    const markup = renderToStaticMarkup(
      <PresentationRecheckCueOutline visibleBlocks={cueSlides()} onJump={vi.fn()} />,
    );
    expect(markup).toContain('<span lang="fr">Vérifier la compréhension</span>');
    expect(markup).toContain('<span lang="">Legacy slide title</span>');
  });
});
