import { supportedLocales, type RoundBrief } from "@openround/contracts";
import type * as ReactModule from "react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../../../lib/api";
import { ApiClientError } from "../../../lib/api";
import { ReviewedBriefPresentation, reviewedBriefSlides } from "./reviewed-brief-presentation";
import { reviewedPresentationCopy } from "../../../lib/i18n/reviewed-presentation-copy";

const fixture = vi.hoisted(() => ({
  hooks: null as { cursor: number; slots: unknown[] } | null,
  request: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: fixture.replace }) }));
vi.mock("../../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: fixture.request,
}));
vi.mock("react", async (original) => {
  const react = await original<typeof ReactModule>();
  return {
    ...react,
    useState<T>(initial: T) {
      const hooks = fixture.hooks;
      if (!hooks) return react.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = initial;
      return [
        hooks.slots[index],
        (next: T | ((current: T) => T)) => {
          hooks.slots[index] =
            typeof next === "function"
              ? (next as (current: T) => T)(hooks.slots[index] as T)
              : next;
        },
      ];
    },
    useRef<T>(initial: T) {
      const hooks = fixture.hooks;
      if (!hooks) return react.useRef(initial);
      const index = hooks.cursor++;
      return (hooks.slots[index] ??= { current: initial });
    },
    useMemo<T>(compute: () => T, deps: readonly unknown[]) {
      return fixture.hooks ? compute() : react.useMemo(compute, deps);
    },
    useEffect: (effect: () => void, deps: readonly unknown[]) => {
      if (!fixture.hooks) react.useEffect(effect, deps);
    },
  };
});

const brief: RoundBrief = {
  title: "Rooftop garden planning",
  audience: "Building residents",
  durationMinutes: 40,
  language: "en-CA",
  style: "Group discussion",
  objective: "Identify what residents want from a shared rooftop garden.",
  assumptions: ["Verify access to the rooftop and where the supplies can go."],
};

const reviewProps = {
  actorId: "2448a49d-2287-4e81-9413-cda294724211",
  workspaceId: "bac95b4e-416d-47ae-bfbe-b9318b7263cb",
  brief,
  locale: "en-CA" as const,
  available: true,
  onBack: vi.fn(),
  onIdentityChanged: vi.fn(),
};

function elements(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...elements(tree.props.children as ReactNode)];
}

function reviewControls() {
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  const hooks = { cursor: 0, slots: [] };
  function render() {
    hooks.cursor = 0;
    fixture.hooks = hooks;
    try {
      return elements(
        ReviewedBriefPresentation({ ...reviewProps, brief: { ...brief, language: "fr-FR" } }),
      );
    } finally {
      fixture.hooks = null;
    }
  }
  const button = (name: string) => {
    const match = render().find(({ type, props }) => type === "button" && props.children === name);
    if (!match) throw new Error(`Missing button ${name}`);
    return match.props;
  };
  return {
    button,
    includeSlide(index: number) {
      const slide = render().filter(({ type }) => type === "input")[index];
      (slide?.props.onChange as (event: { target: { checked: boolean } }) => void)({
        target: { checked: true },
      });
    },
    async save(name: string) {
      (button(name).onClick as () => void)();
      await Promise.resolve();
    },
    locked: () => render().find(({ type }) => type === "fieldset")?.props.disabled,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  fixture.request.mockReset();
  fixture.replace.mockReset();
});

describe("Presentation review from an edited brief", () => {
  it("makes three deterministic slides with planning inputs in staff cues", () => {
    const slides = reviewedBriefSlides(brief);
    expect(slides).toEqual(reviewedBriefSlides(brief));
    expect(slides.map(({ title }) => title)).toEqual([brief.title, "Discussion", "Next steps"]);
    expect(slides[0]?.body).toBe(brief.objective);
    for (const input of [brief.audience, "40", brief.style, ...brief.assumptions]) {
      expect(slides[0]?.speakerNotes).toContain(input);
      expect(slides.map(({ body }) => body).join(" ")).not.toContain(input);
    }
  });

  it("renders three individually selectable native previews and leaves saving disabled initially", () => {
    const markup = renderToStaticMarkup(<ReviewedBriefPresentation {...reviewProps} />);
    expect(markup).toContain("Review Presentation slides");
    expect(markup.match(/type="checkbox"/g)).toHaveLength(3);
    expect(markup.match(/data-native-scene=/g)).toHaveLength(3);
    expect(markup.match(/<summary>Facilitator cues<\/summary>/g)).toHaveLength(3);
    expect(markup).not.toContain('checked=""');
    expect(markup).toMatch(/<button[^>]+disabled=""[^>]*>Create Presentation draft<\/button>/);
  });

  it("renders the native scene with the brief's canonical text language", () => {
    const markup = renderToStaticMarkup(
      <ReviewedBriefPresentation {...reviewProps} brief={{ ...brief, language: "zh-TW" }} />,
    );
    expect(markup.match(/<h1 lang="zh-Hant"/g)).toHaveLength(3);
    expect(markup.match(/<p lang="zh-Hant"/g)).toHaveLength(3);
  });

  it.each([
    [403, "UNAUTHORIZED"],
    [404, "NOT_FOUND"],
  ])(
    "unlocks selection and return to the brief after an initial %s denial",
    async (status, code) => {
      fixture.request.mockRejectedValueOnce(new ApiClientError("Unavailable", code, status));
      const controls = reviewControls();
      controls.includeSlide(0);
      await controls.save("Create Presentation draft");
      expect(fixture.request).toHaveBeenCalledTimes(1);
      expect(controls.locked()).toBe(false);
      expect(controls.button("Back to brief").disabled).toBe(false);
      expect(controls.button("Create Presentation draft").disabled).toBe(false);
    },
  );

  it.each([
    [403, "UNAUTHORIZED"],
    [404, "NOT_FOUND"],
  ])(
    "retains the same payload when a retry receives a %s denial after an unconfirmed save",
    async (status, code) => {
      const id = "e9baec01-07d3-4430-99b4-086cd08c7efe";
      fixture.request
        .mockRejectedValueOnce(new TypeError("Network request failed"))
        .mockRejectedValueOnce(new ApiClientError("Unavailable", code, status))
        .mockResolvedValueOnce({ presentation: { id } });
      const controls = reviewControls();
      controls.includeSlide(2);
      controls.includeSlide(0);
      await controls.save("Create Presentation draft");
      await controls.save("Retry draft creation");
      expect(controls.locked()).toBe(true);
      expect(controls.button("Back to brief").disabled).toBe(true);
      await controls.save("Retry draft creation");
      expect(fixture.request).toHaveBeenCalledTimes(3);
      const bodies = fixture.request.mock.calls.map(([, request]) => request.body);
      expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
      expect(JSON.parse(bodies[0])).toMatchObject({ language: "fr-FR" });
      expect(fixture.replace).toHaveBeenCalledWith(`/presentation/${id}`);
    },
  );

  it.each(supportedLocales)(
    "uses the brief language for discussion and next steps in %s",
    (locale) => {
      const copy = reviewedPresentationCopy(locale);
      const slides = reviewedBriefSlides({ ...brief, language: locale });
      expect(slides.slice(1)).toEqual([
        {
          title: copy.discussionTitle,
          body: copy.discussionBody,
          speakerNotes: copy.discussionCue,
        },
        { title: copy.nextStepsTitle, body: copy.nextStepsBody, speakerNotes: copy.nextStepsCue },
      ]);
    },
  );
});
