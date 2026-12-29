import {
  roundBriefGoogleProvider,
  supportedLocales,
  type PrivatePresentationTemplateStructureSlot,
  type PrivatePresentationTemplateStyleResponseSchema,
  type RoundBrief,
} from "@openround/contracts";
import type * as ReactModule from "react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../../components/locale-provider";
import type * as ApiModule from "../../../lib/api";
import { ApiClientError } from "../../../lib/api";
import { loadMessages, localeDomainsForPath, type Messages } from "../../../lib/i18n/catalog";
import { reviewedPresentationStyleCopy } from "../../../lib/i18n/reviewed-presentation-style-copy";
import {
  ReviewedBriefPresentation,
  reviewedBriefSlides,
  type SourcePresentationSlideReview,
} from "./reviewed-brief-presentation";
import { reviewedPresentationCopy } from "../../../lib/i18n/reviewed-presentation-copy";
import { RoundBriefInputReview } from "./round-brief-input-review";
import {
  ReviewedPresentationInsertionPicker,
  type ReviewedPresentationInsertionTarget,
} from "./reviewed-presentation-insertion-picker";
import {
  ReviewedPresentationStylePicker,
  type useReviewedPresentationTemplateStyle,
} from "./reviewed-presentation-style-picker";
import { ReviewedPresentationTemplateImage } from "./reviewed-presentation-template-images";

type EffectSlot = { deps: readonly unknown[]; cleanup: void | (() => void) };
type TestHooks = { cursor: number; slots: unknown[]; effects?: (() => void)[] };

const fixture = vi.hoisted(() => ({
  hooks: null as TestHooks | null,
  request: vi.fn(),
  imagesRequest: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/create/ai",
  useRouter: () => ({ replace: fixture.replace }),
}));
vi.mock("../../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: (path: string, options: unknown) =>
    /\/presentation-templates\/[^/]+\/images\?/.test(path)
      ? fixture.imagesRequest(path, options)
      : fixture.request(path, options),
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
    useCallback<T extends (...args: never[]) => unknown>(callback: T, deps: readonly unknown[]) {
      return fixture.hooks ? callback : react.useCallback(callback, deps);
    },
    useEffect: (effect: () => void | (() => void), deps: readonly unknown[]) => {
      const hooks = fixture.hooks;
      if (!hooks) return react.useEffect(effect, deps);
      if (!hooks.effects) return;
      const index = hooks.cursor++;
      const previous = hooks.slots[index] as EffectSlot | undefined;
      if (previous?.deps.every((value, i) => Object.is(value, deps[i]))) return;
      hooks.effects.push(() => {
        previous?.cleanup?.();
        hooks.slots[index] = { deps, cleanup: effect() } satisfies EffectSlot;
      });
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

const sourceProposal: SourcePresentationSlideReview = {
  jobId: "30545d26-5f0e-45a8-9dfd-e912a2210068",
  proposalRevision: "f".repeat(64),
  slides: [
    {
      title: "Sunlight",
      body: "Choose an area with enough sun.",
      speakerNotes: "Show the rooftop plan.",
      citations: [
        { sourceId: "page-2", locator: "page 2", quote: "The south side receives morning sun." },
      ],
    },
    {
      title: "Water",
      body: "Use the water connection.",
      speakerNotes: "Ask someone to check the connection.",
      citations: [
        { sourceId: "page-5", locator: "page 5", quote: "The water connection is near the door." },
      ],
    },
  ],
};

const sourceChart = {
  sourceId: "page-3",
  locator: "page 3",
  quote: "Region | Wait (minutes)\nNorth | -1.25\nSouth | 0\nWest | 13",
};
const sourceWithChart = {
  ...sourceProposal,
  slides: [{ ...sourceProposal.slides[0]!, chart: sourceChart }, sourceProposal.slides[1]!],
};
const sourceDiagram = {
  sourceId: "page-2",
  locator: "page 2",
  quote: "1. Choose <beds>\n2. Set the water schedule\n3. Share the plan",
};
const sourceWithDiagram = {
  ...sourceProposal,
  slides: [
    { ...sourceProposal.slides[0]!, citations: [sourceDiagram], diagram: sourceDiagram },
    sourceProposal.slides[1]!,
  ],
};

const templateSummary = {
  id: "cbee4277-d14a-4e51-ac6b-d9cba72a4517",
  title: "Night Garden <private>",
  description: "Private template description",
  blockCount: 3,
  createdAt: "2026-11-01T12:00:00.000Z",
};
const styleResponse = {
  style: {
    ref: { id: templateSummary.id, digest: "c".repeat(64) },
    experiencePreset: { id: "midnight", version: 1 },
    slideTransition: "slide",
    sceneDesign: { theme: "midnight", palette: "ink", font: "serif", spacing: "compact" },
  },
} satisfies ReturnType<typeof PrivatePresentationTemplateStyleResponseSchema.parse>;

const firstTemplateSlot = {
  title: { x: 32, y: 8, width: 60, height: 20 },
  body: { x: 12, y: 36, width: 76, height: 45 },
};
const secondTemplateSlot = {
  title: { x: 10, y: 12, width: 36, height: 28 },
  body: { x: 52, y: 18, width: 38, height: 62 },
};
const layoutResponse = {
  ...styleResponse,
  structure: {
    ref: { id: templateSummary.id, digest: "d".repeat(64) },
    slots: [firstTemplateSlot, secondTemplateSlot],
  },
};

const chartTemplateSlot = {
  title: firstTemplateSlot.title,
  body: { x: 8, y: 34, width: 21, height: 50 },
  chart: { x: 34, y: 34, width: 58, height: 50 },
};
const chartLayoutResponse = {
  ...styleResponse,
  chartStructure: {
    ref: { id: templateSummary.id, digest: "e".repeat(64), format: "chart" },
    slots: [chartTemplateSlot, null],
  },
} satisfies ReturnType<typeof PrivatePresentationTemplateStyleResponseSchema.parse>;
const chartFrame = "left:34%;top:34%;width:58%;height:50%";

const diagramTemplateSlot = {
  title: firstTemplateSlot.title,
  body: { x: 12, y: 36, width: 76, height: 20 },
  diagram: {
    steps: [
      { x: 8, y: 61, width: 22, height: 14 },
      { x: 39, y: 61, width: 22, height: 14 },
      { x: 70, y: 61, width: 22, height: 14 },
    ],
    connectors: [
      { from: "right", to: "left" },
      { from: "right", to: "left" },
    ],
  },
} satisfies PrivatePresentationTemplateStructureSlot;
const diagramLayoutResponse = {
  ...styleResponse,
  diagramStructure: {
    ref: { id: templateSummary.id, digest: "9".repeat(64), format: "diagram" },
    slots: [diagramTemplateSlot, null],
  },
} satisfies ReturnType<typeof PrivatePresentationTemplateStyleResponseSchema.parse>;
const diagramFrame = "left:8%;top:61%;width:22%;height:14%";

const templateImage = {
  mediaId: "ad529752-e6c9-422d-961b-45f41cb1dcdd",
  altText: "Seedling tray in afternoon sun",
  fit: "cover" as const,
  frame: { x: 54, y: 18, width: 36, height: 62 },
  focalPoint: { x: 25, y: 70 },
};
const imagesResponse = {
  images: {
    ref: { id: templateSummary.id, digest: "b".repeat(64) },
    slots: [
      {
        title: { x: 10, y: 12, width: 36, height: 24 },
        body: { x: 10, y: 40, width: 36, height: 42 },
        image: templateImage,
      },
      null,
    ],
  },
};

function elements(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...elements(tree.props.children as ReactNode)];
}

const cleanups: (() => void)[] = [];

function reviewControls(source?: SourcePresentationSlideReview, runEffects = false) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  const hooks: TestHooks = { cursor: 0, slots: [], effects: runEffects ? [] : undefined };
  if (runEffects) {
    cleanups.push(() => {
      for (const slot of hooks.slots) (slot as EffectSlot | undefined)?.cleanup?.();
    });
  }
  function renderReview() {
    hooks.cursor = 0;
    fixture.hooks = hooks;
    try {
      return ReviewedBriefPresentation({
        ...reviewProps,
        brief: { ...brief, language: "fr-FR" },
        source,
      });
    } finally {
      fixture.hooks = null;
      hooks.effects?.splice(0).forEach((effect) => effect());
    }
  }
  const render = () => elements(renderReview());
  const button = (name: string) => {
    const match = render().find(({ type, props }) => type === "button" && props.children === name);
    if (!match) throw new Error(`Missing button ${name}`);
    return match.props;
  };
  const checkbox = (index: number) => {
    const match = render().filter(
      ({ type, props }) => type === "input" && props.type === "checkbox",
    )[index];
    if (!match) throw new Error(`Missing checkbox ${index}`);
    return match.props;
  };
  function setCheckbox(index: number, checked: boolean) {
    (checkbox(index).onChange as (event: { target: { checked: boolean } }) => void)({
      target: { checked },
    });
  }
  return {
    button,
    checkbox,
    setCheckbox,
    fillText(value: string) {
      const input = render().find(({ type, props }) => type === "input" && props.type === "text");
      if (!input) throw new Error("Missing template text field");
      (input.props.onChange as (event: { currentTarget: { value: string } }) => void)({
        currentTarget: { value },
      });
    },
    markup(messages?: Messages) {
      const review = renderReview();
      return renderToStaticMarkup(
        messages ? (
          <LocaleProvider
            initialLocale={reviewProps.locale}
            initialMessages={messages}
            initialDomains={localeDomainsForPath("/create/ai")}
          >
            {review}
          </LocaleProvider>
        ) : (
          review
        ),
      );
    },
    stylePicker() {
      return render().find(({ type }) => type === ReviewedPresentationStylePicker)?.props as
        | {
            review: ReturnType<typeof useReviewedPresentationTemplateStyle>;
            disabled: boolean;
            inputRef: { current: { focus: () => void } | null };
          }
        | undefined;
    },
    imageControls() {
      const card = render().find(({ type }) => type === ReviewedPresentationTemplateImage);
      if (!card) return undefined;
      const props = card.props as Parameters<typeof ReviewedPresentationTemplateImage>[0];
      const input = elements(ReviewedPresentationTemplateImage(props)).find(
        ({ type }) => type === "input",
      )?.props;
      return {
        input,
        onVerification: props.onVerification,
        approve(checked = true) {
          (input?.onChange as (event: { target: { checked: boolean } }) => void)({
            target: { checked },
          });
        },
      };
    },
    includeSlide(index: number) {
      setCheckbox(index, true);
    },
    async save(name: string) {
      (button(name).onClick as () => void)();
      await Promise.resolve();
    },
    async insert(destination: ReviewedPresentationInsertionTarget) {
      (button("Insert into an existing Presentation").onClick as () => void)();
      const picker = render().find(({ type }) => type === ReviewedPresentationInsertionPicker);
      if (!picker) throw new Error("Missing insertion picker");
      (picker.props.onConfirm as (target: ReviewedPresentationInsertionTarget) => void)(
        destination,
      );
      await Promise.resolve();
    },
    openInsertion() {
      (button("Insert into an existing Presentation").onClick as () => void)();
    },
    cancelInsertion() {
      const picker = render().find(({ type }) => type === ReviewedPresentationInsertionPicker);
      if (!picker) throw new Error("Missing insertion picker");
      (picker.props.onCancel as () => void)();
    },
    async retryInsertion() {
      const picker = render().find(({ type }) => type === ReviewedPresentationInsertionPicker);
      if (!picker) throw new Error("Missing insertion picker");
      (picker.props.onConfirm as () => void)();
      await Promise.resolve();
    },
    locked: () => render().find(({ type }) => type === "fieldset")?.props.disabled,
  };
}

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
  fixture.request.mockReset();
  fixture.replace.mockReset();
});

beforeEach(() => {
  fixture.imagesRequest.mockReset().mockResolvedValue({ images: null });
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
    expect(markup).not.toContain("Suggested theme");
  });

  it("shows distinct editable layouts and saves the last slide and its approved poll", async () => {
    const before = sourceProposal.slides[0]!;
    const after = sourceProposal.slides[1]!;
    const source: SourcePresentationSlideReview = {
      ...sourceProposal,
      basis: "reviewed-brief",
      slides: [
        { ...before, citations: [] },
        {
          ...before,
          title: "Compare locations",
          body: "• South deck\n• North deck",
          citations: [],
        },
        {
          ...after,
          citations: [],
          interaction: { prompt: "Which would you pick?", choices: ["A", "B"] },
        },
      ],
    };
    const controls = reviewControls(source);
    const markup = controls.markup();
    expect(markup).toContain("Suggested theme");
    expect(markup.match(/data-native-theme="sunset"/g)).toHaveLength(3);
    expect(markup).toContain("Opening slide");
    expect(markup).toContain("Side-by-side points");
    expect(markup).toContain("Closing focus");
    controls.includeSlide(2);
    controls.setCheckbox(3, true);
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[0]?.[1].body)).toMatchObject({
      slideIndices: [2],
      interactionIndices: [2],
    });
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

describe("Private template styles for generated Presentation slides", () => {
  it("loads the scoped style, renders it on each new slide, and restores it after canceling insertion", async () => {
    const promptOnly = { ...sourceProposal, basis: "reviewed-brief" as const };
    const { actorId, workspaceId } = reviewProps;
    expect(reviewControls().stylePicker()).toBeUndefined();
    fixture.request
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(styleResponse)
      .mockResolvedValueOnce({ presentation: { id: workspaceId } });
    const controls = reviewControls(promptOnly, true);
    controls.includeSlide(0);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    const scope = `expectedActorId=${actorId}&expectedWorkspaceId=${workspaceId}`;
    expect(fixture.request).toHaveBeenNthCalledWith(1, `/v1/presentation-templates?${scope}`, {
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
    expect(fixture.request).toHaveBeenNthCalledWith(
      2,
      `/v1/presentation-templates/${templateSummary.id}/style?${scope}`,
      { cache: "no-store", signal: expect.any(AbortSignal) },
    );
    const markup = controls.markup(
      await loadMessages(reviewProps.locale, localeDomainsForPath("/create/ai")),
    );
    expect(markup).toContain("Night Garden &lt;private&gt;");
    expect(markup).toContain("Experience preset · Midnight");
    expect(markup).toContain("Slide in");
    expect(markup).not.toContain("Reuse from template");
    expect(
      markup.match(
        /data-native-theme="midnight" data-native-palette="ink" data-native-font="serif" data-native-spacing="compact"/g,
      ),
    ).toHaveLength(2);
    expect(markup).not.toContain(templateSummary.description);
    controls.openInsertion();
    expect(controls.stylePicker()).toBeUndefined();
    expect(controls.markup()).not.toContain('data-native-palette="ink"');
    controls.cancelInsertion();
    expect(controls.markup()).toContain('data-native-palette="ink"');
    await controls.insert({ id: workspaceId, expectedRevision: 4, afterBlockId: null });
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).not.toHaveProperty("templateStyle");
  });

  it("retries the same styled save and keeps slide and chart approvals after definitive staleness", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(styleResponse)
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_STYLE_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [] })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithChart, true);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    await controls.save("Create Presentation draft");
    expect(controls.stylePicker()?.disabled).toBe(true);
    await controls.save("Retry draft creation");

    const initial = fixture.request.mock.calls[2]?.[1].body;
    expect(JSON.parse(initial)).toMatchObject({
      slideIndices: [0],
      chartSlideIndex: 0,
      templateStyle: styleResponse.style.ref,
    });
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(initial);
    expect(controls.stylePicker()?.disabled).toBe(false);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.markup()).toContain("This template style is unavailable.");
    expect(controls.markup()).not.toContain('data-native-palette="ink"');
    controls.stylePicker()!.review.select("");
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");

    const latest = JSON.parse(fixture.request.mock.calls[5]?.[1].body);
    expect(latest).toMatchObject({ slideIndices: [0], chartSlideIndex: 0 });
    expect(latest).not.toHaveProperty("templateStyle");
    expect(latest.creationRequestId).not.toBe(JSON.parse(initial).creationRequestId);
  });
});

describe("Private template images for generated Presentation slides", () => {
  beforeEach(() => {
    fixture.request
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(styleResponse);
    fixture.imagesRequest.mockResolvedValueOnce(imagesResponse);
  });

  async function selectTemplate(controls: ReturnType<typeof reviewControls>) {
    controls.stylePicker();
    expect(fixture.imagesRequest).not.toHaveBeenCalled();
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
  }

  it("requires scoped image loading, a selected slide, and per-image approval before preview or save", async () => {
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    await selectTemplate(controls);
    const query = `expectedActorId=${reviewProps.actorId}&expectedWorkspaceId=${reviewProps.workspaceId}`;
    expect(fixture.imagesRequest).toHaveBeenCalledExactlyOnceWith(
      `/v1/presentation-templates/${templateSummary.id}/images?${query}`,
      { cache: "no-store", signal: expect.any(AbortSignal) },
    );
    expect(controls.imageControls()?.input?.disabled).toBe(true);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    expect(controls.imageControls()?.input?.disabled).toBe(true);
    controls.includeSlide(0);
    controls.includeSlide(1);
    expect(controls.imageControls()?.input?.disabled).toBe(false);
    expect(controls.markup()).toContain("Include the template image on slide 1");
    expect(controls.markup()).not.toContain('data-node-type="image"');
    controls.imageControls()!.approve();
    const preview = controls.markup();
    expect(preview).toContain('data-node-type="image"');
    expect(preview).toContain('data-image-fit="cover"');
    expect(preview).toContain("--native-image-position:25% 70%");
    expect(preview).toContain('data-native-palette="ink"');
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).toMatchObject({
      slideIndices: [0, 1],
      templateStyle: styleResponse.style.ref,
      templateImages: { ...imagesResponse.images.ref, slideIndices: [0] },
    });
    expect(fixture.request.mock.calls[2]?.[1].body).not.toContain(templateImage.mediaId);
  });

  it("preserves the approved image and its digest when template style is retried", async () => {
    fixture.request
      .mockReset()
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockRejectedValueOnce(new TypeError("Style request failed"))
      .mockResolvedValueOnce(styleResponse)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    await selectTemplate(controls);
    controls.includeSlide(0);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    expect(controls.markup()).toContain("This template style is unavailable.");

    controls.stylePicker()!.review.retryStyle();
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    expect(controls.imageControls()?.input?.checked).toBe(true);
    expect(fixture.imagesRequest).toHaveBeenCalledTimes(1);
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[3]?.[1].body)).toMatchObject({
      templateStyle: styleResponse.style.ref,
      templateImages: { ...imagesResponse.images.ref, slideIndices: [0] },
    });
  });

  it("supports an image-only draft with a source visual on a different selected slide", async () => {
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const source = {
      ...sourceProposal,
      slides: [sourceProposal.slides[0]!, { ...sourceProposal.slides[1]!, chart: sourceChart }],
    };
    const controls = reviewControls(source, true);
    await selectTemplate(controls);
    expect(controls.markup()).toContain("Images only");
    controls.stylePicker()!.review.setMode("images");
    controls.includeSlide(1);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    controls.includeSlide(0);
    controls.setCheckbox(2, true);
    controls.imageControls()!.onVerification(templateImage.mediaId, "unavailable");
    expect(controls.imageControls()?.input?.disabled).toBe(true);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.markup()).toContain(
      "Approve a template image or remove template images to continue.",
    );
    controls.imageControls()!.approve();
    controls.imageControls()!.onVerification(templateImage.mediaId, "unavailable");
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.imageControls()?.input?.disabled).toBe(false);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    expect(body).toMatchObject({
      slideIndices: [0, 1],
      chartSlideIndex: 1,
      templateImages: { ...imagesResponse.images.ref, slideIndices: [0] },
    });
    expect(body).not.toHaveProperty("templateStyle");
  });

  it.each([
    ["chart", sourceWithChart],
    ["diagram", sourceWithDiagram],
  ] as const)("guards approval conflicts with a source %s on the same slide", async (_, source) => {
    const controls = reviewControls(source, true);
    await selectTemplate(controls);
    controls.includeSlide(0);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.setCheckbox(1, true);
    expect(controls.imageControls()?.input?.disabled).toBe(true);
    controls.setCheckbox(1, false);
    controls.imageControls()!.approve();
    expect(controls.checkbox(1).disabled).toBe(true);
    controls.setCheckbox(0, false);
    expect(controls.imageControls()?.input?.checked).toBe(false);
  });

  it("hides image review during insertion and omits the previously approved image from the request", async () => {
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    await selectTemplate(controls);
    controls.includeSlide(0);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    controls.openInsertion();
    expect(controls.imageControls()).toBeUndefined();
    expect(controls.markup()).not.toContain('data-node-type="image"');
    controls.cancelInsertion();
    expect(controls.imageControls()?.input?.checked).toBe(true);
    await controls.insert({ id: reviewProps.workspaceId, expectedRevision: 4, afterBlockId: null });
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).not.toHaveProperty(
      "templateImages",
    );
  });

  it("retries byte for byte and can remove stale imagery while preserving selected slides and polls", async () => {
    const source = {
      ...sourceProposal,
      slides: [
        { ...sourceProposal.slides[0]!, interaction: { prompt: "Choose?", choices: ["A", "B"] } },
        sourceProposal.slides[1]!,
      ],
    };
    fixture.request
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_IMAGES_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(source, true);
    await selectTemplate(controls);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    await controls.save("Create Presentation draft");
    await controls.save("Retry draft creation");
    const initial = fixture.request.mock.calls[2]?.[1].body;
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(initial);
    expect(controls.markup()).toContain("The approved template images are no longer available.");
    expect(controls.markup()).not.toContain('data-node-type="image"');
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    (controls.button("Review template images again").onClick as () => void)();
    const remove = controls.button("Remove template images");
    const retrySignal: AbortSignal = fixture.imagesRequest.mock.calls[1]?.[1].signal;
    expect(retrySignal.aborted).toBe(false);
    (remove.onClick as () => void)();
    await controls.save("Create Presentation draft");
    expect(retrySignal.aborted).toBe(true);
    const latest = JSON.parse(fixture.request.mock.calls[4]?.[1].body);
    expect(latest).toMatchObject({
      slideIndices: [0],
      interactionIndices: [0],
      templateStyle: styleResponse.style.ref,
    });
    expect(latest).not.toHaveProperty("templateImages");
    expect(latest.creationRequestId).not.toBe(JSON.parse(initial).creationRequestId);
  });

  it("leaves Images only on explicit removal and keeps the selected slides", async () => {
    fixture.request
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_IMAGES_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    await selectTemplate(controls);
    controls.stylePicker()!.review.setMode("images");
    controls.includeSlide(0);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    await controls.save("Create Presentation draft");

    const removeImages = controls.button("Remove template images");
    (removeImages.onClick as () => void)();
    expect(controls.stylePicker()?.review.choice).toBeNull();
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[3]?.[1].body);
    expect(body.slideIndices).toEqual([0]);
    expect(body).not.toHaveProperty("templateStyle");
    expect(body).not.toHaveProperty("templateImages");
  });

  it("keeps template sections and approved poll timing when leaving Images only", async () => {
    const ref = { id: templateSummary.id, digest: "a".repeat(64) };
    const templateSettings = {
      ...styleResponse,
      sections: { ref, slots: [0, 0] },
      polls: { ref, slots: [{ choiceCount: 2, timeLimitSeconds: 35 }] },
    };
    fixture.request
      .mockReset()
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(templateSettings)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const source = {
      ...sourceProposal,
      slides: [
        { ...sourceProposal.slides[0]!, interaction: { prompt: "Choose?", choices: ["A", "B"] } },
        sourceProposal.slides[1]!,
      ],
    };
    const controls = reviewControls(source, true);
    await selectTemplate(controls);
    controls.includeSlide(0);
    controls.includeSlide(2);
    controls.setCheckbox(1, true);
    const picker = controls.stylePicker()!.review;
    picker.setMode("images");
    picker.setIncludeSections(true);
    picker.setIncludePolls(true);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);

    (controls.button("Remove template images").onClick as () => void)();
    expect(controls.stylePicker()?.review.mode).toBe("sections");
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    expect(body).toMatchObject({
      slideIndices: [0, 1],
      interactionIndices: [0],
      templateSections: ref,
      templatePolls: ref,
    });
    expect(body).not.toHaveProperty("templateStyle");
    expect(body).not.toHaveProperty("templateImages");
  });

  it("requires a fresh image approval or removal after starting a re-review", async () => {
    const updated = {
      images: {
        ...imagesResponse.images,
        ref: { ...imagesResponse.images.ref, digest: "a".repeat(64) },
      },
    };
    let failRefetch: (error: Error) => void = () => {};
    fixture.imagesRequest
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failRefetch = reject;
          }),
      )
      .mockResolvedValueOnce(updated);
    fixture.request
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_IMAGES_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    await selectTemplate(controls);
    controls.includeSlide(0);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    await controls.save("Create Presentation draft");
    const reviewAgain = () =>
      (controls.button("Review template images again").onClick as () => void)();

    reviewAgain();
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.button("Remove template images").disabled).toBe(false);
    failRefetch(new TypeError("The image review request failed"));
    await Promise.resolve();
    await Promise.resolve();
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.button("Remove template images").disabled).toBe(false);

    reviewAgain();
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    expect(controls.imageControls()?.input?.checked).toBe(false);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    controls.imageControls()!.approve();
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[3]?.[1].body)).toMatchObject({
      slideIndices: [0],
      templateStyle: styleResponse.style.ref,
      templateImages: { ...updated.images.ref, slideIndices: [0] },
    });
  });
});

describe("Private template layouts for generated Presentation slides", () => {
  const placeholderSlot = {
    ...firstTemplateSlot,
    body: { x: 8, y: 33, width: 86, height: 31 },
    placeholder: {
      label: "Workshop reminder",
      frame: { x: 8, y: 72, width: 78, height: 16 },
    },
  };

  beforeEach(() => {
    fixture.request.mockResolvedValueOnce({ templates: [templateSummary] });
  });

  const extendedSettingLabels = [
    "Layout only",
    "Layout and style",
    "Sections only",
    "Include sections",
    "Poll timing only",
    "Include template poll timing",
  ];

  async function reviewExtendedSettings(slideCount: number, withFifthSlot = false) {
    const firstFourSlots = [null, null, null, null];
    const settings = {
      ...styleResponse,
      structure: {
        ref: layoutResponse.structure.ref,
        slots: [...firstFourSlots, withFifthSlot ? firstTemplateSlot : null, secondTemplateSlot],
      },
      sections: {
        ref: { id: templateSummary.id, digest: "a".repeat(64) },
        slots: [...firstFourSlots, withFifthSlot ? 0 : null, withFifthSlot ? 1 : 0],
      },
      polls: {
        ref: { id: templateSummary.id, digest: "b".repeat(64) },
        slots: [
          ...firstFourSlots,
          withFifthSlot ? { choiceCount: 2, timeLimitSeconds: 36 } : null,
          { choiceCount: 2, timeLimitSeconds: 48 },
        ],
      },
    };
    fixture.request
      .mockResolvedValueOnce(settings)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(
      {
        ...sourceProposal,
        slides: Array.from({ length: slideCount }, (_, index) => ({
          ...sourceProposal.slides[0]!,
          title: `Field guide ${index + 1}`,
          ...(index === slideCount - 1
            ? { interaction: { prompt: "Which path?", choices: ["A", "B"] } }
            : {}),
        })),
      },
      true,
    );
    controls.stylePicker();
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    return { controls, settings };
  }

  it.each([4, 5])(
    "hides template settings beyond a %i-slide proposal and still saves template style",
    async (slideCount) => {
      const { controls } = await reviewExtendedSettings(slideCount);
      controls.includeSlide(slideCount - 1);
      const markup = controls.markup();
      await controls.save("Create Presentation draft");
      const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
      expect(body).toMatchObject({
        slideIndices: [slideCount - 1],
        templateStyle: styleResponse.style.ref,
      });
      expect(Object.keys(body).filter((key) => key.startsWith("template"))).toEqual([
        "templateStyle",
      ]);
      expect(extendedSettingLabels.filter((label) => markup.includes(label))).toEqual([]);
    },
  );

  it("keeps complete template settings when they also match an existing proposal slide", async () => {
    const { controls, settings } = await reviewExtendedSettings(5, true);
    const markup = controls.markup();
    expect(extendedSettingLabels.filter((label) => markup.includes(label))).toEqual(
      extendedSettingLabels,
    );
    const { review } = controls.stylePicker()!;
    expect(review.structure).toEqual(settings.structure);
    expect(review.sections).toEqual(settings.sections);
    expect(review.polls).toEqual(settings.polls);

    review.setMode("both");
    review.setIncludeSections(true);
    review.setIncludePolls(true);
    controls.includeSlide(4);
    controls.setCheckbox(5, true);
    expect(controls.markup()).toContain("Template poll timer · 36 seconds");
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).toMatchObject({
      slideIndices: [4],
      interactionIndices: [4],
      templateStyle: settings.style.ref,
      templateStructure: settings.structure.ref,
      templateSections: settings.sections.ref,
      templatePolls: settings.polls.ref,
    });
  });

  it("defaults to style, then previews real approved text in the original slide's layout", async () => {
    fixture.request
      .mockResolvedValueOnce(layoutResponse)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    controls.includeSlide(0);
    controls.includeSlide(1);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    expect(controls.markup()).toContain("Style only");
    expect(controls.markup()).toContain("Layout only");
    expect(controls.markup()).toContain("Layout and style");
    expect(controls.markup()).toContain('data-native-palette="ink"');
    expect(controls.markup()).not.toContain("Template layout");

    controls.stylePicker()!.review.setMode("layout");
    controls.setCheckbox(0, false);
    const markup = controls.markup();
    expect(markup).toContain("Template layout");
    expect(markup).toContain('data-native-fit-feedback="true"');
    expect(markup).not.toContain('data-native-palette="ink"');
    const firstFrame = "left:32%;top:8%;width:60%;height:20%";
    const secondFrame = "left:10%;top:12%;width:36%;height:28%";
    expect(markup).toContain(firstFrame);
    expect(markup.indexOf(firstFrame)).toBeLessThan(markup.indexOf(secondFrame));
    expect(markup.slice(markup.indexOf(secondFrame))).toMatch(
      /Water[\s\S]*Use the water connection/,
    );
    expect(markup).toContain("The water connection is near the door.");
    expect(markup).not.toContain(templateSummary.description);
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).toMatchObject({
      slideIndices: [1],
      templateStructure: layoutResponse.structure.ref,
    });
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).not.toHaveProperty("templateStyle");
  });

  it("previews a fill and an approved template image on separate slides and retries the exact payload", async () => {
    fixture.imagesRequest.mockResolvedValueOnce({
      images: { ...imagesResponse.images, slots: [null, imagesResponse.images.slots[0]] },
    });
    fixture.request
      .mockResolvedValueOnce({
        ...layoutResponse,
        structure: {
          ...layoutResponse.structure,
          slots: [placeholderSlot, null],
        },
      })
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    controls.includeSlide(0);
    controls.includeSlide(1);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    expect(controls.markup()).not.toContain("Workshop reminder");
    controls.stylePicker()!.review.setMode("layout");
    expect(controls.markup()).toContain("Workshop reminder");
    expect(controls.markup()).not.toContain("left:8%;top:72%;width:78%;height:16%");
    controls.fillText("  Bring your workshop notes.  ");
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    const preview = controls.markup();
    expect(preview).toMatch(
      /left:8%;top:72%;width:78%;height:16%[\s\S]*Bring your workshop notes\./u,
    );
    expect(preview).toContain(sourceProposal.slides[0]?.body);
    expect(preview).toContain('data-node-type="image"');
    expect(preview).toContain("--native-image-position:25% 70%");
    controls.setCheckbox(0, false);
    expect(controls.markup()).not.toContain("Bring your workshop notes.");
    controls.includeSlide(0);
    await controls.save("Create Presentation draft");
    const body = fixture.request.mock.calls[2]?.[1].body;
    expect(JSON.parse(body)).toMatchObject({
      slideIndices: [0, 1],
      templateStructure: layoutResponse.structure.ref,
      templateImages: { ...imagesResponse.images.ref, slideIndices: [1] },
      templateFills: [{ slideIndex: 0, text: "Bring your workshop notes." }],
    });
    expect(body).not.toContain("Workshop reminder");
    expect(body).not.toContain(templateImage.mediaId);
    await controls.save("Retry draft creation");
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(body);
  });

  it("requests and pins extended template settings at their original proposal positions", async () => {
    const ref = (digit: string) => ({ id: templateSummary.id, digest: digit.repeat(64) });
    const structureRef = ref("a");
    const sectionsRef = ref("b");
    const pollsRef = ref("c");
    const imagesRef = ref("d");
    fixture.request
      .mockResolvedValueOnce({
        ...styleResponse,
        structure: { ref: structureRef, slots: [null, null, null, placeholderSlot, null, null] },
        sections: { ref: sectionsRef, slots: [null, null, null, 0, null, 0] },
        polls: {
          ref: pollsRef,
          slots: [null, null, null, null, null, { timeLimitSeconds: 48, choiceCount: 2 }],
        },
      })
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    fixture.imagesRequest.mockResolvedValueOnce({
      images: {
        ref: imagesRef,
        slots: [null, null, null, null, null, imagesResponse.images.slots[0]],
      },
    });
    const proposal = {
      ...sourceProposal,
      slides: Array.from({ length: 6 }, (_, index) => ({
        ...sourceProposal.slides[0]!,
        title: `Field guide ${index + 1}`,
        ...(index === 5 ? { interaction: { prompt: "Which path?", choices: ["A", "B"] } } : {}),
      })),
    };
    const controls = reviewControls(proposal, true);
    controls.includeSlide(3);
    controls.includeSlide(5);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    const identity = `expectedActorId=${reviewProps.actorId}&expectedWorkspaceId=${reviewProps.workspaceId}`;
    expect(fixture.request.mock.calls[0]?.[0]).toBe(`/v1/presentation-templates?${identity}`);
    expect(fixture.request.mock.calls[1]?.[0]).toBe(
      `/v1/presentation-templates/${templateSummary.id}/style?${identity}&slotRange=extended`,
    );
    expect(fixture.imagesRequest.mock.calls[0]?.[0]).toBe(
      `/v1/presentation-templates/${templateSummary.id}/images?${identity}&slotRange=extended`,
    );
    await Promise.resolve();
    const { review } = controls.stylePicker()!;
    review.setMode("both");
    review.setIncludeSections(true);
    review.setIncludePolls(true);
    controls.fillText("Bring the extra worksheet.");
    controls.imageControls()!.onVerification(templateImage.mediaId, "loaded");
    controls.imageControls()!.approve();
    controls.setCheckbox(6, true);
    const preview = controls.markup();
    expect(preview).toContain("Include the template image on slide 6");
    expect(preview).toContain("Template poll timer · 48 seconds");
    expect(preview).toContain("Bring the extra worksheet.");

    await controls.save("Create Presentation draft");
    const body = fixture.request.mock.calls[2]?.[1].body;
    expect(JSON.parse(body)).toMatchObject({
      slideIndices: [3, 5],
      interactionIndices: [5],
      templateStyle: styleResponse.style.ref,
      templateStructure: structureRef,
      templateSections: sectionsRef,
      templatePolls: pollsRef,
      templateImages: { ...imagesRef, slideIndices: [5] },
      templateFills: [{ slideIndex: 3, text: "Bring the extra worksheet." }],
    });
    await controls.save("Retry draft creation");
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(body);
  });

  it.each([
    ["chart", sourceWithChart, "chartSlideIndex"],
    ["diagram", sourceWithDiagram, "diagramSlideIndex"],
  ] as const)(
    "keeps the entered template text until the author clears it for a %s",
    async (_, proposal, visualKey) => {
      fixture.request
        .mockResolvedValueOnce({
          ...layoutResponse,
          structure: { ...layoutResponse.structure, slots: [placeholderSlot, secondTemplateSlot] },
        })
        .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
      const controls = reviewControls(proposal, true);
      controls.includeSlide(0);
      controls.includeSlide(2);
      await Promise.resolve();
      controls.stylePicker()!.review.select(templateSummary.id);
      controls.stylePicker();
      await Promise.resolve();
      controls.stylePicker()!.review.setMode("layout");

      controls.fillText("Bring the workshop notes.");
      expect(controls.checkbox(1).disabled).toBe(true);
      expect(controls.markup()).toContain(
        "Clear the template text on this slide to use a chart or diagram.",
      );
      expect(controls.button("Create Presentation draft").disabled).toBe(false);

      controls.fillText("");
      expect(controls.checkbox(1).disabled).toBe(false);
      controls.setCheckbox(1, true);
      await controls.save("Create Presentation draft");
      const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
      expect(body).toMatchObject({
        slideIndices: [0, 1],
        templateStructure: layoutResponse.structure.ref,
        [visualKey]: 0,
      });
      expect(body).not.toHaveProperty("templateFills");
    },
  );

  it.each([
    ["chart", sourceWithChart, "data-chart-type"],
    ["diagram", sourceWithDiagram, 'data-node-type="shape"'],
  ] as const)(
    "preserves an approved %s and requires an applicable selected slide",
    async (visual, proposal, previewMarker) => {
      fixture.request
        .mockResolvedValueOnce({
          ...layoutResponse,
          structure: { ...layoutResponse.structure, slots: [firstTemplateSlot, null] },
        })
        .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
      const controls = reviewControls(proposal, true);
      controls.includeSlide(0);
      controls.includeSlide(2);
      await Promise.resolve();
      controls.stylePicker()!.review.select(templateSummary.id);
      expect(controls.button("Create Presentation draft").disabled).toBe(true);
      await Promise.resolve();
      controls.stylePicker()!.review.setMode("both");
      expect(controls.button("Create Presentation draft").disabled).toBe(false);
      controls.setCheckbox(1, true);
      const markup = controls.markup();
      expect(markup).toContain(previewMarker);
      expect(markup).toContain(reviewedPresentationStyleCopy(reviewProps.locale).visualFallback);
      expect(markup).toContain(
        "Uses the suggested layout because the template has no matching slide layout.",
      );
      expect(markup).not.toContain("Template layout");
      expect(controls.button("Create Presentation draft").disabled).toBe(true);
      expect(markup).toContain(
        "Choose Style only or select a slide that can use the template layout.",
      );
      await controls.save("Create Presentation draft");
      expect(fixture.request).toHaveBeenCalledTimes(2);
      controls.stylePicker()!.review.setMode("style");
      await controls.save("Create Presentation draft");
      const created = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
      expect(created).toMatchObject({
        slideIndices: [0, 1],
        [`${visual}SlideIndex`]: 0,
        templateStyle: styleResponse.style.ref,
      });
      expect(created).not.toHaveProperty("templateStructure");
    },
  );

  it("offers a template with chart layouts only and requires chart approval to use its frames", async () => {
    const refreshedRef = { ...chartLayoutResponse.chartStructure.ref, digest: "a".repeat(64) };
    fixture.request
      .mockResolvedValueOnce(chartLayoutResponse)
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce({
        ...chartLayoutResponse,
        chartStructure: { ...chartLayoutResponse.chartStructure, ref: refreshedRef },
      })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithChart, true);
    controls.includeSlide(0);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.markup()).toContain('value="layout">Layout only');
    expect(controls.markup()).toContain('value="both">Layout and style');
    controls.stylePicker()!.review.setMode("layout");
    expect(controls.markup()).toContain(
      "Uses the suggested layout because this template layout needs an approved bar chart.",
    );
    expect(controls.markup()).not.toContain(chartFrame);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await controls.save("Create Presentation draft");
    expect(fixture.request).toHaveBeenCalledTimes(2);

    controls.setCheckbox(1, true);
    const markup = controls.markup();
    const preview = markup.match(
      /<article[^>]*aria-label="Sunlight native slide"[^>]*>[\s\S]*?<\/article>/u,
    )?.[0];
    expect(markup).toContain("Template layout");
    expect(preview).toMatch(new RegExp(`${chartFrame}[^>]*data-node-type="chart"`, "u"));
    expect(preview).toContain("left:8%;top:34%;width:21%;height:50%");
    expect(preview).toContain("left:32%;top:8%;width:60%;height:20%");
    expect(preview).toContain("Region · North: -1.25 · South: 0 · West: 13");
    expect(markup).not.toContain('data-native-palette="ink"');
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    expect(controls.stylePicker()?.disabled).toBe(true);
    await controls.save("Retry draft creation");

    const initial = fixture.request.mock.calls[2]?.[1].body;
    expect(JSON.parse(initial)).toMatchObject({
      slideIndices: [0],
      chartSlideIndex: 0,
      templateStructure: chartLayoutResponse.chartStructure.ref,
    });
    expect(JSON.parse(initial)).not.toHaveProperty("templateStyle");
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(initial);
    expect(controls.markup()).toContain("This template layout is unavailable.");
    expect(controls.checkbox(0).checked).toBe(true);
    expect(controls.checkbox(1).checked).toBe(true);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);

    controls.stylePicker()!.review.retryStyle();
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.markup()).toContain(chartFrame);
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    const approved = JSON.parse(fixture.request.mock.calls[6]?.[1].body);
    expect(approved).toMatchObject({
      slideIndices: [0],
      chartSlideIndex: 0,
      templateStructure: refreshedRef,
    });
    expect(approved.creationRequestId).not.toBe(JSON.parse(initial).creationRequestId);
    expect(fixture.request).toHaveBeenCalledTimes(7);
  });

  it("prefers the chart format with style and keeps a diagram in its suggested layout", async () => {
    fixture.request
      .mockResolvedValueOnce({
        ...chartLayoutResponse,
        structure: { ...layoutResponse.structure, slots: [null, secondTemplateSlot] },
        chartStructure: {
          ...chartLayoutResponse.chartStructure,
          slots: [chartTemplateSlot, secondTemplateSlot],
        },
      })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithDiagram, true);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    controls.stylePicker()!.review.setMode("both");
    const markup = controls.markup();
    expect(markup).toContain('data-node-type="shape"');
    expect(markup).toContain(
      "Uses the suggested layout because the approved chart or diagram has no matching template layout.",
    );
    expect(markup).not.toContain(chartFrame);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);

    controls.includeSlide(2);
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).toMatchObject({
      slideIndices: [0, 1],
      diagramSlideIndex: 0,
      templateStyle: styleResponse.style.ref,
      templateStructure: chartLayoutResponse.chartStructure.ref,
    });
  });

  it("requires an approved diagram of the same length and preserves its selection through layout recovery", async () => {
    const mismatchedLayout = {
      ...diagramLayoutResponse,
      diagramStructure: {
        ...diagramLayoutResponse.diagramStructure,
        ref: { ...diagramLayoutResponse.diagramStructure.ref, digest: "8".repeat(64) },
        slots: [
          {
            ...diagramTemplateSlot,
            diagram: {
              steps: diagramTemplateSlot.diagram.steps.slice(0, 2),
              connectors: diagramTemplateSlot.diagram.connectors.slice(0, 1),
            },
          },
          null,
        ],
      },
    };
    const refreshedRef = { ...diagramLayoutResponse.diagramStructure.ref, digest: "a".repeat(64) };
    fixture.request
      .mockResolvedValueOnce(mismatchedLayout)
      .mockResolvedValueOnce(diagramLayoutResponse)
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce({
        ...diagramLayoutResponse,
        diagramStructure: { ...diagramLayoutResponse.diagramStructure, ref: refreshedRef },
      })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithDiagram, true);
    controls.includeSlide(0);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.markup()).toContain('value="layout">Layout only');
    expect(controls.markup()).toContain('value="both">Layout and style');
    expect(controls.markup()).toContain("a diagram layout with the same number of steps.");
    controls.stylePicker()!.review.setMode("layout");
    expect(controls.markup()).toContain(
      "Uses the suggested layout because this template layout needs an approved sequence diagram.",
    );
    expect(controls.markup()).not.toContain(diagramFrame);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);

    controls.setCheckbox(1, true);
    const mismatch = controls.markup();
    expect(mismatch).toMatch(
      /left:47%;top:39\.5%;width:46%;height:13%[^>]*data-node-type="shape"/u,
    );
    expect(mismatch).toContain(
      "Uses the suggested layout because the approved sequence diagram has a different number of steps.",
    );
    expect(mismatch).not.toContain(diagramFrame);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await controls.save("Create Presentation draft");
    expect(fixture.request).toHaveBeenCalledTimes(2);

    controls.stylePicker()!.review.select("");
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    controls.stylePicker()!.review.setMode("layout");
    const matching = controls.markup();
    const preview = matching.match(
      /<article[^>]*aria-label="Sunlight native slide"[^>]*>[\s\S]*?<\/article>/u,
    )?.[0];
    expect(matching).toContain("Template layout");
    expect(preview).toMatch(new RegExp(`${diagramFrame}[^>]*data-node-type="shape"`, "u"));
    expect(preview).toContain('d="M480 612 L624 612"');
    expect(preview).toContain("Choose &lt;beds&gt;");
    expect(controls.button("Create Presentation draft").disabled).toBe(false);

    await controls.save("Create Presentation draft");
    await controls.save("Retry draft creation");
    const initial = fixture.request.mock.calls[3]?.[1].body;
    expect(JSON.parse(initial)).toMatchObject({
      slideIndices: [0],
      diagramSlideIndex: 0,
      templateStructure: diagramLayoutResponse.diagramStructure.ref,
    });
    expect(JSON.parse(initial)).not.toHaveProperty("templateStyle");
    expect(fixture.request.mock.calls[4]?.[1].body).toBe(initial);
    expect(controls.markup()).toContain("This template layout is unavailable.");
    expect(controls.checkbox(0).checked).toBe(true);
    expect(controls.checkbox(1).checked).toBe(true);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);

    controls.stylePicker()!.review.retryStyle();
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.markup()).toContain(diagramFrame);
    await controls.save("Create Presentation draft");
    const approved = JSON.parse(fixture.request.mock.calls[7]?.[1].body);
    expect(approved).toMatchObject({
      slideIndices: [0],
      diagramSlideIndex: 0,
      templateStructure: refreshedRef,
    });
    expect(approved.creationRequestId).not.toBe(JSON.parse(initial).creationRequestId);
  });

  it("prefers diagram format and previews the chart, diagram, and text layouts together", async () => {
    fixture.request
      .mockResolvedValueOnce({
        ...layoutResponse,
        chartStructure: chartLayoutResponse.chartStructure,
        diagramStructure: {
          ...diagramLayoutResponse.diagramStructure,
          slots: [diagramTemplateSlot, chartTemplateSlot, secondTemplateSlot],
        },
      })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const proposal = {
      ...sourceWithDiagram,
      slides: [
        sourceWithDiagram.slides[0]!,
        { ...sourceWithDiagram.slides[1]!, chart: sourceChart },
        { ...sourceWithDiagram.slides[1]!, title: "Soil" },
      ],
    };
    const controls = reviewControls(proposal, true);
    controls.includeSlide(0);
    controls.includeSlide(2);
    controls.includeSlide(4);
    controls.setCheckbox(1, true);
    controls.setCheckbox(3, true);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    controls.stylePicker()!.review.setMode("both");
    const markup = controls.markup();
    expect(markup).toMatch(new RegExp(`${diagramFrame}[^>]*data-node-type="shape"`, "u"));
    expect(markup).toMatch(new RegExp(`${chartFrame}[^>]*data-node-type="chart"`, "u"));
    expect(markup).toContain("left:10%;top:12%;width:36%;height:28%");
    expect(markup).toContain('data-native-palette="ink"');
    expect(markup.match(/>Template layout</gu)).toHaveLength(3);

    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[2]?.[1].body)).toMatchObject({
      slideIndices: [0, 1, 2],
      chartSlideIndex: 1,
      diagramSlideIndex: 0,
      templateStyle: styleResponse.style.ref,
      templateStructure: diagramLayoutResponse.diagramStructure.ref,
    });
  });

  it("turns a stale layout into a new style-only request only after approval", async () => {
    fixture.request
      .mockResolvedValueOnce(layoutResponse)
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(styleResponse)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    controls.includeSlide(0);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    controls.stylePicker()!.review.setMode("layout");
    await controls.save("Create Presentation draft");
    expect(controls.markup()).toContain("This template layout is unavailable.");
    controls.stylePicker()!.review.retryStyle();
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.markup()).toMatch(/<button[^>]*>Style only<\/button>/);

    controls.stylePicker()!.review.setMode("style");
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    const first = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    const approved = JSON.parse(fixture.request.mock.calls[5]?.[1].body);
    expect(approved.creationRequestId).not.toBe(first.creationRequestId);
    expect(approved).toMatchObject({ slideIndices: [0], templateStyle: styleResponse.style.ref });
    expect(approved).not.toHaveProperty("templateStructure");
  });

  it.each([
    { response: layoutResponse, part: "structure" },
    { response: chartLayoutResponse, part: "chartStructure" },
    { response: diagramLayoutResponse, part: "diagramStructure" },
  ] as const)("rejects a $part belonging to a different template", async ({ response, part }) => {
    const structure = {
      structure: layoutResponse.structure,
      chartStructure: chartLayoutResponse.chartStructure,
      diagramStructure: diagramLayoutResponse.diagramStructure,
    }[part];
    fixture.request.mockResolvedValueOnce({
      ...response,
      [part]: { ...structure, ref: { ...structure.ref, id: reviewProps.workspaceId } },
    });
    const controls = reviewControls(sourceProposal, true);
    controls.includeSlide(0);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(controls.markup()).toContain("This template style is unavailable.");
    expect(controls.markup()).not.toContain("Reuse from template");
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
  });

  it("freezes both pins, recovers after a stale layout, and retains slides, polls and insertion choices", async () => {
    const proposal = {
      ...sourceWithChart,
      slides: [
        sourceWithChart.slides[0]!,
        {
          ...sourceWithChart.slides[1]!,
          interaction: { prompt: "Where should we start?", choices: ["Water", "Soil"] },
        },
      ],
    };
    fixture.request
      .mockResolvedValueOnce(layoutResponse)
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(
        new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(layoutResponse)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(proposal, true);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    controls.includeSlide(2);
    controls.setCheckbox(3, true);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await Promise.resolve();
    controls.stylePicker()!.review.setMode("both");
    const markup = controls.markup();
    expect(markup).toContain("Template layout");
    expect(markup).toContain('data-native-palette="ink"');
    controls.openInsertion();
    expect(controls.stylePicker()).toBeUndefined();
    expect(controls.markup()).not.toContain("Template layout");
    expect(controls.markup()).not.toContain('data-native-palette="ink"');
    controls.cancelInsertion();
    expect(controls.markup()).toContain("Template layout");

    await controls.save("Create Presentation draft");
    expect(controls.stylePicker()!.disabled).toBe(true);
    await controls.save("Retry draft creation");
    const initial = fixture.request.mock.calls[2]?.[1].body;
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(initial);
    expect(JSON.parse(initial)).toMatchObject({
      slideIndices: [0, 1],
      chartSlideIndex: 0,
      interactionIndices: [1],
      templateStyle: styleResponse.style.ref,
      templateStructure: layoutResponse.structure.ref,
    });
    expect(controls.locked()).toBe(false);
    expect(controls.markup()).toContain("This template layout is unavailable.");
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    controls.stylePicker()!.review.retryStyle();
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.markup()).toContain("Template layout");
    await controls.insert({ id: reviewProps.workspaceId, expectedRevision: 4, afterBlockId: null });
    expect(JSON.parse(fixture.request.mock.calls[6]?.[1].body)).toMatchObject({
      slideIndices: [0, 1],
      chartSlideIndex: 0,
      interactionIndices: [1],
    });
    expect(JSON.parse(fixture.request.mock.calls[6]?.[1].body)).not.toHaveProperty("templateStyle");
    expect(JSON.parse(fixture.request.mock.calls[6]?.[1].body)).not.toHaveProperty(
      "templateStructure",
    );
  });
});

describe("Private template sections for generated Presentation slides", () => {
  const sectionsResponse = {
    ...layoutResponse,
    sections: {
      ref: { id: templateSummary.id, digest: "e".repeat(64) },
      slots: [0, 0, 1],
    },
  };

  it.each([
    ["source-backed", undefined, false],
    ["brief-only", "reviewed-brief", true],
  ] as const)(
    "previews only selected slides and approved polls from a %s proposal",
    async (_, basis, includeUngrouped) => {
      fixture.request
        .mockResolvedValueOnce({ templates: [templateSummary] })
        .mockResolvedValueOnce({
          ...sectionsResponse,
          sections: { ...sectionsResponse.sections, slots: [0, 0, includeUngrouped ? null : 1] },
        })
        .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
      const controls = reviewControls(
        {
          ...sourceProposal,
          basis,
          slides: [
            sourceProposal.slides[0]!,
            {
              ...sourceProposal.slides[1]!,
              interaction: { prompt: "Which vegetables?", choices: ["A", "B"] },
            },
            {
              ...sourceProposal.slides[0]!,
              title: "Budget",
              interaction: { prompt: "When should we start?", choices: ["A", "B"] },
            },
          ],
        },
        true,
      );
      if (includeUngrouped) controls.includeSlide(3);
      controls.includeSlide(1);
      controls.setCheckbox(2, true);
      await Promise.resolve();
      controls.stylePicker()!.review.select(templateSummary.id);
      controls.stylePicker();
      await Promise.resolve();
      expect(controls.markup()).toContain("Sections only");
      expect(controls.markup()).toContain("Include sections");
      expect(controls.markup()).not.toContain("Section preview");
      controls.stylePicker()!.review.setMode("sections");
      const preview = controls
        .markup()
        .match(/<section[^>]*>[^<]*<h3[^>]*>Section preview<\/h3>[\s\S]*?<\/section>/)?.[0];
      expect(preview).toBeDefined();
      expect(preview).toMatch(/<strong[^>]*>Water<\/strong>[\s\S]*Which vegetables\?/);
      expect(preview).not.toMatch(
        /Sunlight|When should we start\?|Night Garden|Private template description/,
      );
      if (includeUngrouped) expect(preview).toMatch(/Outside sections[\s\S]*Budget/);
      else expect(preview).not.toMatch(/Outside sections|Budget/);

      await controls.save("Create Presentation draft");
      const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
      expect(body).toMatchObject({
        slideIndices: includeUngrouped ? [1, 2] : [1],
        interactionIndices: [1],
        templateSections: sectionsResponse.sections.ref,
      });
      expect(body).not.toHaveProperty("templateStructure");
      expect(body).not.toHaveProperty("templateStyle");
    },
  );

  it("removes unmatched sections-only reuse without opting into style or losing slide approval", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce({
        ...styleResponse,
        sections: { ...sectionsResponse.sections, slots: [0, null] },
      })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    controls.includeSlide(1);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    controls.stylePicker()!.review.setMode("sections");
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(controls.markup()).toContain("None of the selected slides match a template section.");
    await controls.save("Create Presentation draft");
    expect(fixture.request).toHaveBeenCalledTimes(2);
    (controls.button("Remove section grouping").onClick as () => void)();
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    expect(body).toMatchObject({ slideIndices: [1] });
    expect(body).not.toHaveProperty("templateSections");
    expect(body).not.toHaveProperty("templateStyle");
  });

  it("requires section approval again when the author switches templates", async () => {
    const otherTemplate = { ...templateSummary, id: reviewProps.workspaceId };
    fixture.request
      .mockResolvedValueOnce({ templates: [templateSummary, otherTemplate] })
      .mockResolvedValueOnce(sectionsResponse)
      .mockResolvedValueOnce({
        style: {
          ...styleResponse.style,
          ref: { ...styleResponse.style.ref, id: otherTemplate.id },
        },
        sections: {
          ...sectionsResponse.sections,
          ref: { ...sectionsResponse.sections.ref, id: otherTemplate.id },
        },
      })
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceProposal, true);
    controls.includeSlide(0);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    controls.stylePicker()!.review.setIncludeSections(true);
    expect(controls.markup()).toContain("Section preview");

    controls.stylePicker()!.review.select(otherTemplate.id);
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.stylePicker()!.review.usesSections).toBe(false);
    expect(controls.markup()).not.toContain("Section preview");
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[3]?.[1].body);
    expect(body).toMatchObject({ slideIndices: [0], templateStyle: { id: otherTemplate.id } });
    expect(body).not.toHaveProperty("templateSections");
  });

  it.each(["create", "insert"] as const)(
    "keeps approved slides, visuals and polls before %s after a definitive sections conflict",
    async (target) => {
      const proposal = {
        ...sourceWithChart,
        slides: [
          sourceWithChart.slides[0]!,
          {
            ...sourceWithChart.slides[1]!,
            interaction: { prompt: "Where should we start?", choices: ["Water", "Soil"] },
          },
        ],
      };
      fixture.request
        .mockResolvedValueOnce({ templates: [templateSummary] })
        .mockResolvedValueOnce(sectionsResponse)
        .mockRejectedValueOnce(new TypeError("Network request failed"))
        .mockRejectedValueOnce(
          new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_SECTIONS_UNAVAILABLE", 409),
        )
        .mockResolvedValueOnce({ templates: [templateSummary] })
        .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
      const controls = reviewControls(proposal, true);
      controls.includeSlide(0);
      controls.setCheckbox(1, true);
      controls.includeSlide(2);
      controls.setCheckbox(3, true);
      await Promise.resolve();
      controls.stylePicker()!.review.select(templateSummary.id);
      controls.stylePicker();
      await Promise.resolve();
      controls.stylePicker()!.review.setMode("both");
      controls.stylePicker()!.review.setIncludeSections(true);
      const focus = vi.fn();
      controls.stylePicker()!.inputRef.current = { focus };
      expect(controls.markup()).toContain("Section preview");
      controls.openInsertion();
      expect(controls.stylePicker()).toBeUndefined();
      expect(controls.markup()).not.toContain("Section preview");
      controls.cancelInsertion();
      expect(controls.markup()).toContain("Section preview");

      await controls.save("Create Presentation draft");
      expect(controls.stylePicker()!.disabled).toBe(true);
      await controls.save("Retry draft creation");
      const initial = fixture.request.mock.calls[2]?.[1].body;
      expect(fixture.request.mock.calls[3]?.[1].body).toBe(initial);
      const approved = { slideIndices: [0, 1], interactionIndices: [1], chartSlideIndex: 0 };
      const design = {
        templateStyle: styleResponse.style.ref,
        templateStructure: layoutResponse.structure.ref,
      };
      expect(JSON.parse(initial)).toMatchObject({
        ...approved,
        ...design,
        templateSections: sectionsResponse.sections.ref,
      });
      expect(controls.locked()).toBe(false);
      expect(controls.markup()).toContain("This template’s section grouping is unavailable.");
      expect(controls.markup()).not.toContain("Section preview");
      expect(focus).toHaveBeenCalledOnce();
      expect(controls.button("Create Presentation draft").disabled).toBe(true);

      if (target === "create") {
        (controls.button("Remove section grouping").onClick as () => void)();
        await controls.save("Create Presentation draft");
      } else {
        await controls.insert({
          id: reviewProps.workspaceId,
          expectedRevision: 4,
          afterBlockId: null,
        });
      }
      const body = JSON.parse(fixture.request.mock.calls[5]?.[1].body);
      expect(body).toMatchObject(approved);
      expect(body).not.toHaveProperty("templateSections");
      if (target === "create") {
        expect(body).toMatchObject(design);
        expect(body.creationRequestId).not.toBe(JSON.parse(initial).creationRequestId);
      } else {
        expect(body).not.toHaveProperty("templateStructure");
        expect(body).not.toHaveProperty("templateStyle");
      }
    },
  );
});

describe("Private template poll timing for generated Presentation slides", () => {
  const proposal = {
    ...sourceWithChart,
    slides: [
      {
        ...sourceWithChart.slides[0]!,
        interaction: { prompt: "Which vegetables?", choices: ["Peas", "Beans"] },
      },
      {
        ...sourceWithChart.slides[1]!,
        interaction: { prompt: "Where should we start?", choices: ["Water", "Soil"] },
      },
    ],
  };
  const pollResponse = {
    ...layoutResponse,
    sections: {
      ref: { id: templateSummary.id, digest: "e".repeat(64) },
      slots: [0, 0],
    },
    polls: {
      ref: { id: templateSummary.id, digest: "b".repeat(64) },
      slots: [
        { choiceCount: 3, timeLimitSeconds: 31 },
        { choiceCount: 2, timeLimitSeconds: 45 },
      ],
    },
  };

  it("previews suggested timers at their original positions and requires separate poll approval", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [templateSummary] })
      .mockResolvedValueOnce(pollResponse)
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(proposal, true);
    controls.includeSlide(3);
    await Promise.resolve();
    controls.stylePicker()!.review.select(templateSummary.id);
    controls.stylePicker();
    await Promise.resolve();
    expect(controls.markup()).toContain("Poll timing only");
    expect(controls.markup()).toContain("Include template poll timing");
    controls.stylePicker()!.review.setMode("polls");
    const markup = controls.markup();
    expect(markup).toMatch(/Which vegetables\?[\s\S]*?Default poll timer · 20 seconds/);
    expect(markup).toMatch(/Where should we start\?[\s\S]*?Template poll timer · 45 seconds/);
    expect(markup).toContain(
      "Approve a poll on a selected slide that matches the template, or remove template poll timing.",
    );
    expect(markup).not.toContain("31 seconds");
    expect(controls.checkbox(4).checked).toBe(false);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    await controls.save("Create Presentation draft");
    expect(fixture.request).toHaveBeenCalledTimes(2);

    controls.setCheckbox(4, true);
    expect(controls.button("Create Presentation draft").disabled).toBe(false);
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    expect(body).toMatchObject({
      slideIndices: [1],
      interactionIndices: [1],
      templatePolls: pollResponse.polls.ref,
    });
    expect(body).not.toHaveProperty("templateStyle");
    expect(body).not.toHaveProperty("templateStructure");
    expect(body).not.toHaveProperty("templateSections");
  });

  it.each(["create", "insert"] as const)(
    "preserves existing approvals and exact retries before %s after a definitive poll timing conflict",
    async (target) => {
      fixture.request
        .mockResolvedValueOnce({ templates: [templateSummary] })
        .mockResolvedValueOnce(pollResponse)
        .mockRejectedValueOnce(new TypeError("Network request failed"))
        .mockRejectedValueOnce(
          new ApiClientError("Unavailable", "PRESENTATION_TEMPLATE_POLLS_UNAVAILABLE", 409),
        )
        .mockResolvedValueOnce({ templates: [templateSummary] })
        .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
      const controls = reviewControls(proposal, true);
      controls.includeSlide(0);
      controls.setCheckbox(1, true);
      controls.setCheckbox(2, true);
      controls.includeSlide(3);
      controls.setCheckbox(4, true);
      await Promise.resolve();
      controls.stylePicker()!.review.select(templateSummary.id);
      controls.stylePicker();
      await Promise.resolve();
      controls.stylePicker()!.review.setMode("both");
      controls.stylePicker()!.review.setIncludeSections(true);
      controls.stylePicker()!.review.setIncludePolls(true);
      const focus = vi.fn();
      controls.stylePicker()!.inputRef.current = { focus };
      expect(controls.markup()).toContain("Template poll timer · 45 seconds");
      controls.openInsertion();
      expect(controls.markup()).not.toContain("Template poll timer");
      controls.cancelInsertion();
      expect(controls.markup()).toContain("Template poll timer · 45 seconds");

      await controls.save("Create Presentation draft");
      expect(controls.stylePicker()!.disabled).toBe(true);
      await controls.save("Retry draft creation");
      const initial = fixture.request.mock.calls[2]?.[1].body;
      expect(fixture.request.mock.calls[3]?.[1].body).toBe(initial);
      const approved = { slideIndices: [0, 1], interactionIndices: [0, 1], chartSlideIndex: 0 };
      const design = {
        templateStyle: styleResponse.style.ref,
        templateStructure: layoutResponse.structure.ref,
        templateSections: pollResponse.sections.ref,
      };
      expect(JSON.parse(initial)).toMatchObject({
        ...approved,
        ...design,
        templatePolls: pollResponse.polls.ref,
      });
      expect(controls.locked()).toBe(false);
      expect(controls.markup()).toContain("This template’s poll timing is unavailable.");
      expect(controls.markup()).toContain("Section preview");
      expect(controls.markup()).not.toContain("Template poll timer");
      expect(focus).toHaveBeenCalledOnce();
      expect(controls.button("Create Presentation draft").disabled).toBe(true);

      if (target === "create") {
        (controls.button("Remove template poll timing").onClick as () => void)();
        await controls.save("Create Presentation draft");
      } else {
        await controls.insert({
          id: reviewProps.workspaceId,
          expectedRevision: 4,
          afterBlockId: null,
        });
      }
      const body = JSON.parse(fixture.request.mock.calls[5]?.[1].body);
      expect(body).toMatchObject(approved);
      expect(body).not.toHaveProperty("templatePolls");
      if (target === "create") {
        expect(body).toMatchObject(design);
        expect(body.creationRequestId).not.toBe(JSON.parse(initial).creationRequestId);
      } else {
        expect(body).not.toHaveProperty("templateStyle");
        expect(body).not.toHaveProperty("templateStructure");
        expect(body).not.toHaveProperty("templateSections");
      }
    },
  );
});

describe("Presentation review from a source-backed proposal", () => {
  it("shows a localized deck length choice only before provider-backed Presentation generation", () => {
    const props = {
      approved: false,
      briefLocale: brief.language,
      excerpts: null,
      generate: true,
      locale: reviewProps.locale,
      presentationBrief: brief,
      presentationLength: {
        value: "extended" as const,
        onChange: vi.fn(),
        disabled: false,
      },
      prompt: brief.objective,
      revision: false,
    };
    const markup = renderToStaticMarkup(<RoundBriefInputReview {...props} />);
    expect(markup).toContain("Presentation length");
    expect(markup).toContain("Standard (up to 3 slides)");
    expect(markup).toContain('value="extended" selected="">Extended (4–6 slides)');
    expect(
      renderToStaticMarkup(
        <RoundBriefInputReview
          {...props}
          locale="fr-FR"
          presentationLength={{ ...props.presentationLength, disabled: true }}
        />,
      ),
    ).toMatch(/Longueur de la présentation[\s\S]*<select[^>]*disabled=""/u);
    for (const unavailable of [
      { approved: true },
      { generate: false },
      { presentationBrief: undefined, surveyBrief: brief },
    ]) {
      expect(
        renderToStaticMarkup(<RoundBriefInputReview {...props} {...unavailable} />),
      ).not.toContain("Presentation length");
    }
  });

  it("saves the sixth reviewed slide and its approved poll at their original positions", async () => {
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls({
      ...sourceProposal,
      slides: Array.from({ length: 6 }, (_, index) => ({
        ...sourceProposal.slides[0]!,
        title: `Garden plan step ${index + 1}`,
        ...(index === 5
          ? { interaction: { prompt: "Which task comes next?", choices: ["Water", "Mulch"] } }
          : {}),
      })),
    });

    expect(controls.markup()).toContain("Include slide 6:");
    expect(controls.checkbox(6)).toMatchObject({ checked: false, disabled: true });
    controls.includeSlide(5);
    controls.setCheckbox(6, true);
    await controls.save("Create Presentation draft");
    expect(JSON.parse(fixture.request.mock.calls[0]?.[1].body)).toMatchObject({
      slideIndices: [5],
      interactionIndices: [5],
    });
  });

  it("names Google Gemini in the approval when it receives the reviewed brief", () => {
    const props = {
      approved: false,
      briefLocale: brief.language,
      briefOnly: true as const,
      excerpts: null,
      generate: true,
      locale: reviewProps.locale,
      presentationBrief: brief,
      prompt: brief.objective,
      revision: false,
    };
    const gemini = renderToStaticMarkup(
      <RoundBriefInputReview {...props} provider={roundBriefGoogleProvider} />,
    );
    expect(gemini).toContain("sends the reviewed inputs shown here to Google Gemini");
    expect(gemini).not.toContain("Ollama");
    expect(renderToStaticMarkup(<RoundBriefInputReview {...props} />)).toContain("local Ollama");
  });

  it("explains diagram availability when the selected excerpts include eligible steps", () => {
    const props = {
      approved: false,
      briefLocale: brief.language,
      excerpts: {
        sourceType: "pasted_text" as const,
        sourceName: "Garden plan",
        sections: [
          {
            id: sourceDiagram.sourceId,
            locator: sourceDiagram.locator,
            text: sourceDiagram.quote,
            truncated: false,
          },
        ],
        truncated: false,
      },
      generate: true,
      locale: reviewProps.locale,
      presentationBrief: brief,
      prompt: brief.objective,
      revision: false,
    };
    const notice =
      "The selected excerpts include numbered steps. Polling Pops can propose one editable sequence diagram from those steps for you to review.";
    expect(renderToStaticMarkup(<RoundBriefInputReview {...props} />)).not.toContain(notice);
    expect(
      renderToStaticMarkup(<RoundBriefInputReview {...props} hasPresentationDiagramSources />),
    ).toContain(notice);
  });

  it("shows the exact source and an accessible ordered list for an unapproved diagram", () => {
    const markup = renderToStaticMarkup(
      <ReviewedBriefPresentation {...reviewProps} source={sourceWithDiagram} />,
    );
    expect(markup).toContain("Sequence diagram from source");
    expect(markup).toContain("Include diagram for slide 1");
    const diagramMarkup = markup.slice(
      markup.indexOf("Sequence diagram from source"),
      markup.indexOf("Include diagram for slide 1"),
    );
    expect(diagramMarkup).toContain('<strong lang="en-CA">page 2</strong>');
    expect(diagramMarkup).toContain(
      "1. Choose &lt;beds&gt;\n2. Set the water schedule\n3. Share the plan",
    );
    expect(diagramMarkup).toMatch(
      /<ol[^>]*aria-labelledby="[^"]+"[^>]*><li[^>]*>Choose &lt;beds&gt;<\/li><li[^>]*>Set the water schedule<\/li><li[^>]*>Share the plan<\/li><\/ol>/u,
    );
    expect(markup.match(/<input[^>]+disabled=""[^>]*>/g)).toHaveLength(1);
    expect(markup).not.toContain('checked=""');
  });

  it("clears diagram approval when its slide is deselected", async () => {
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithDiagram);
    expect(controls.checkbox(1)).toMatchObject({ checked: false, disabled: true });
    controls.includeSlide(0);
    expect(controls.checkbox(1)).toMatchObject({ checked: false, disabled: false });
    expect(controls.markup()).not.toContain('data-node-type="shape"');
    controls.setCheckbox(1, true);
    expect(controls.checkbox(1).checked).toBe(true);
    const preview = controls.markup();
    expect(preview.match(/data-node-type="shape"[^>]*><div[^>]*role="img"[^>]*>/g)).toEqual([
      expect.stringContaining('aria-label="Choose &lt;beds&gt;"'),
      expect.stringContaining('aria-label="Set the water schedule"'),
      expect.stringContaining('aria-label="Share the plan"'),
    ]);
    expect(preview.match(/marker-end=/g)).toHaveLength(2);
    controls.setCheckbox(0, false);
    expect(controls.checkbox(1)).toMatchObject({ checked: false, disabled: true });
    expect(controls.markup()).not.toContain('data-node-type="shape"');
    controls.includeSlide(0);
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[0]?.[1].body);
    expect(body.slideIndices).toEqual([0]);
    expect(body).not.toHaveProperty("diagramSlideIndex");
  });

  it("freezes the diagram on slide zero with a chart and poll on the other slide", async () => {
    fixture.request
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls({
      ...sourceWithDiagram,
      slides: [
        sourceWithDiagram.slides[0]!,
        {
          ...sourceProposal.slides[1]!,
          citations: [sourceChart],
          chart: sourceChart,
          interaction: { prompt: "Where should we start?", choices: ["Water", "Soil"] },
        },
      ],
    });
    controls.includeSlide(2);
    controls.setCheckbox(3, true);
    controls.setCheckbox(4, true);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    await controls.save("Create Presentation draft");
    expect(controls.locked()).toBe(true);
    await controls.save("Retry draft creation");
    const bodies = fixture.request.mock.calls.map(([, request]) => request.body);
    expect(bodies).toEqual([bodies[0], bodies[0]]);
    expect(JSON.parse(bodies[0])).toMatchObject({
      slideIndices: [0, 1],
      diagramSlideIndex: 0,
      chartSlideIndex: 1,
      interactionIndices: [1],
    });
  });

  it("keeps exactly the same diagram approval, deck and position on insertion retry", async () => {
    const id = reviewProps.workspaceId;
    fixture.request
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ presentation: { id } });
    const controls = reviewControls(sourceWithDiagram);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    const destination = { id, expectedRevision: 4, afterBlockId: null };
    await controls.insert(destination);
    expect(controls.locked()).toBe(true);
    await controls.retryInsertion();
    const bodies = fixture.request.mock.calls.map(([path, request]) => {
      expect(path).toBe(`/v1/presentations/${id}/blocks/source-brief-proposals`);
      return request.body;
    });
    expect(bodies).toEqual([bodies[0], bodies[0]]);
    expect(JSON.parse(bodies[0])).toMatchObject({
      slideIndices: [0],
      diagramSlideIndex: 0,
      expectedRevision: destination.expectedRevision,
      afterBlockId: destination.afterBlockId,
    });
  });

  it("shows the source and an unscaled native chart with exact signed, zero and decimal values", () => {
    const markup = renderToStaticMarkup(
      <ReviewedBriefPresentation {...reviewProps} source={sourceWithChart} />,
    );
    expect(markup).toContain("Include chart for slide 1");
    expect(markup).toContain('<strong lang="en-CA">page 3</strong>');
    expect(markup).toContain(sourceChart.quote);
    expect(markup).toMatch(/<figure[^>]*data-chart-type="bar"[^>]*>[\s\S]*<figcaption[^>]*>/u);
    expect(markup).toContain("Region · North: -1.25 · South: 0 · West: 13");
    expect(markup).toContain("Wait (minutes)</span> · chart data");
    for (const [label, value] of [
      ["North", "-1.25"],
      ["South", "0"],
      ["West", "13"],
    ]) {
      expect(markup).toMatch(
        new RegExp(`<th[^>]+scope="row"[^>]*>\\d\\. ${label}</th><td[^>]*>${value}</td>`, "u"),
      );
    }
    expect(markup.match(/<input[^>]+disabled=""[^>]*>/g)).toHaveLength(1);
    expect(markup).not.toContain('checked=""');
  });

  it("omits the chart until approved and clears that approval if its slide is deselected", async () => {
    fixture.request.mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithChart);
    expect(controls.checkbox(1)).toMatchObject({ checked: false, disabled: true });
    controls.includeSlide(0);
    expect(controls.checkbox(1)).toMatchObject({ checked: false, disabled: false });
    controls.setCheckbox(1, true);
    expect(controls.checkbox(1).checked).toBe(true);
    controls.setCheckbox(0, false);
    expect(controls.checkbox(1)).toMatchObject({ checked: false, disabled: true });
    controls.includeSlide(0);
    await controls.save("Create Presentation draft");
    const body = JSON.parse(fixture.request.mock.calls[0]?.[1].body);
    expect(body.slideIndices).toEqual([0]);
    expect(body).not.toHaveProperty("chartSlideIndex");
  });

  it("keeps the chart approval for slide zero in an unconfirmed create retry", async () => {
    fixture.request
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ presentation: { id: reviewProps.workspaceId } });
    const controls = reviewControls(sourceWithChart);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    await controls.save("Create Presentation draft");
    expect(controls.locked()).toBe(true);
    await controls.save("Retry draft creation");
    const bodies = fixture.request.mock.calls.map(([, request]) => request.body);
    expect(bodies).toEqual([bodies[0], bodies[0]]);
    expect(JSON.parse(bodies[0])).toMatchObject({ slideIndices: [0], chartSlideIndex: 0 });
  });

  it("includes the same optional chart approval in the insertion payload", async () => {
    const id = reviewProps.workspaceId;
    fixture.request.mockResolvedValueOnce({ presentation: { id } });
    const controls = reviewControls(sourceWithChart);
    controls.includeSlide(0);
    controls.setCheckbox(1, true);
    const destination = { id, expectedRevision: 4, afterBlockId: null };
    await controls.insert(destination);
    expect(fixture.request.mock.calls[0]?.[0]).toBe(
      `/v1/presentations/${id}/blocks/source-brief-proposals`,
    );
    expect(JSON.parse(fixture.request.mock.calls[0]?.[1].body)).toMatchObject({
      slideIndices: [0],
      chartSlideIndex: 0,
      expectedRevision: destination.expectedRevision,
      afterBlockId: destination.afterBlockId,
    });
  });

  it("renders poll content as text in the brief language and requires separate approval", () => {
    const slide = sourceProposal.slides[0]!;
    const slides = [
      {
        ...slide,
        interaction: {
          prompt: "Où iriez-vous d’abord ?",
          choices: ["La terrasse <sud>", "La terrasse nord"],
        },
      },
    ];
    const markup = renderToStaticMarkup(
      <ReviewedBriefPresentation
        {...reviewProps}
        brief={{ ...brief, language: "fr-FR" }}
        source={{ ...sourceProposal, slides }}
      />,
    );
    expect(markup).toContain("Participant poll");
    expect(markup).toMatch(/<p[^>]+lang="fr-FR"[^>]*>Où iriez-vous d’abord \?<\/p>/);
    expect(markup).toContain("La terrasse &lt;sud&gt;");
    expect(markup).not.toContain("<sud>");
    expect(markup.match(/type="checkbox"/g)).toHaveLength(2);
    expect(markup.match(/<input[^>]+disabled=""[^>]*>/g)).toHaveLength(1);
    expect(markup).not.toContain('checked=""');
  });

  it("shows the quoted excerpts beside each native preview with separate staff cues", () => {
    const markup = renderToStaticMarkup(
      <ReviewedBriefPresentation {...reviewProps} source={sourceProposal} />,
    );
    expect(markup).toContain("AI-generated claims are unverified.");
    expect(markup.match(/type="checkbox"/g)).toHaveLength(2);
    expect(markup.match(/data-native-scene=/g)).toHaveLength(2);
    expect(markup).not.toContain('checked=""');
    expect(markup).toMatch(/<button[^>]+disabled=""[^>]*>Create Presentation draft<\/button>/);
    for (const slide of sourceProposal.slides) {
      const { locator, quote } = slide.citations[0]!;
      expect(markup).toContain(`<strong lang="en-CA">${locator}</strong>`);
      expect(markup).toMatch(new RegExp(`<blockquote[^>]*>${quote}</blockquote>`));
      expect(markup).toContain(slide.speakerNotes);
    }
  });

  it.each([
    [403, "UNAUTHORIZED"],
    [404, "NOT_FOUND"],
    [503, "ROUND_BRIEF_RESULT_PAUSED"],
  ])(
    "keeps the ordered approval and exact body through a retry returning %s",
    async (status, code) => {
      const id = "e9baec01-07d3-4430-99b4-086cd08c7efe";
      fixture.request
        .mockRejectedValueOnce(new TypeError("Network request failed"))
        .mockRejectedValueOnce(new ApiClientError("Temporarily unavailable", code, status))
        .mockResolvedValueOnce({ presentation: { id } });
      const controls = reviewControls(sourceProposal);
      controls.includeSlide(1);
      controls.includeSlide(0);
      await controls.save("Create Presentation draft");
      await controls.save("Retry draft creation");
      expect(controls.locked()).toBe(true);
      expect(controls.button("Back to brief").disabled).toBe(true);
      await controls.save("Retry draft creation");

      const bodies = fixture.request.mock.calls.map(([path, request]) => {
        expect(path).toBe("/v1/presentations/source-brief-drafts");
        return request.body;
      });
      expect(bodies).toHaveLength(3);
      expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
      expect(JSON.parse(bodies[0])).toEqual({
        creationRequestId: expect.any(String),
        creationContext: { actorId: reviewProps.actorId, workspaceId: reviewProps.workspaceId },
        jobId: sourceProposal.jobId,
        proposalRevision: sourceProposal.proposalRevision,
        slideIndices: [0, 1],
        reviewed: true,
      });
      expect(fixture.replace).toHaveBeenCalledWith(`/presentation/${id}`);
    },
  );

  it("unlocks return to the brief when an unconfirmed save retries an expired or canceled proposal", async () => {
    fixture.request
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(
        new ApiClientError("Proposal unavailable", "PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE", 410),
      );
    const controls = reviewControls(sourceProposal);
    controls.includeSlide(0);
    await controls.save("Create Presentation draft");
    expect(controls.button("Back to brief").disabled).toBe(true);
    await controls.save("Retry draft creation");
    expect(controls.locked()).toBe(false);
    expect(controls.button("Back to brief").disabled).toBe(false);
    expect(controls.button("Create Presentation draft").disabled).toBe(true);
    expect(fixture.request.mock.calls[1]?.[1].body).toBe(fixture.request.mock.calls[0]?.[1].body);
    expect(fixture.replace).not.toHaveBeenCalled();
  });

  it.each([
    [403, "UNAUTHORIZED"],
    [404, "NOT_FOUND"],
    [409, "CONFLICT"],
  ])("unlocks return to the brief after a definitive %s response", async (status, code) => {
    fixture.request.mockRejectedValueOnce(new ApiClientError("Unavailable", code, status));
    const controls = reviewControls(sourceProposal);
    controls.includeSlide(0);
    await controls.save("Create Presentation draft");
    expect(controls.locked()).toBe(false);
    expect(controls.button("Back to brief").disabled).toBe(false);
    expect(controls.button("Create Presentation draft").disabled).toBe(status === 409);
    expect(fixture.replace).not.toHaveBeenCalled();
  });
});
