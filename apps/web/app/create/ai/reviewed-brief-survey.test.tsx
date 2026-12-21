import {
  RoundBriefSchema,
  roundBriefLimits,
  supportedLocales,
  type RoundBrief,
} from "@openround/contracts";
import {
  createReviewedBriefSurveyDraft,
  createSourceSurveyBriefDraft,
  CreateReviewedBriefSurveySchema,
  surveyPageViews,
} from "@openround/contracts/surveys";
import type * as React from "react";
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../../../lib/api";
import { ApiClientError } from "../../../lib/api";
import {
  ReviewedBriefSurvey,
  reviewedBriefSurveyItems,
  reviewedSurveyPageLayout,
  reviewedSurveyPlan,
  type SourceSurveyQuestionReview,
} from "./reviewed-brief-survey";
import { ReviewedBriefSurveyPreview } from "./reviewed-brief-survey-preview";
import { ReviewedSurveyTemplatePicker } from "./reviewed-survey-template-picker";

type EffectSlot = { deps: readonly unknown[]; cleanup: void | (() => void) };
type TestHooks = { cursor: number; slots: unknown[]; effects?: (() => void)[] };
const fixture = vi.hoisted(() => ({
  hooks: null as TestHooks | null,
  request: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: fixture.replace }) }));
vi.mock("../../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: fixture.request,
}));
vi.mock("react", async (original) => {
  const react = await original<typeof React>();
  return {
    ...react,
    useState<T>(initial: T | (() => T)) {
      const hooks = fixture.hooks;
      if (!hooks) return react.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.slots))
        hooks.slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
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
      return (hooks.slots[hooks.cursor++] ??= { current: initial });
    },
    useEffect(effect: React.EffectCallback, deps: readonly unknown[]) {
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

function elements(tree: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...elements(tree.props.children as React.ReactNode)];
}

describe("Survey template structure in AI question review", () => {
  const brief: RoundBrief = {
    title: "Shared garden",
    objective: "Collect residents' preferences.",
    language: "en-CA",
    audience: "Residents",
    style: "Individual reflection",
    assumptions: [],
    durationMinutes: 15,
  };
  const [first, second] = reviewedBriefSurveyItems(brief);
  const source: SourceSurveyQuestionReview = {
    jobId: "dda0eeac-b357-4b33-98cc-41873e9ca029",
    proposalRevision: "a".repeat(64),
    basis: "reviewed-brief",
    questions: [
      { ...first!, citations: [] },
      {
        ...second!,
        question: { ...second!.question, prompt: "Unselected question" },
        citations: [],
      },
      { ...second!, citations: [] },
    ],
  };
  const template = {
    id: "efca4c25-b4c4-4bdb-9698-9d79ebddba9e",
    title: "Private workshop",
    description: "Template wording should stay out of the draft",
    questionCount: 3,
    createdAt: "2026-11-01T12:00:00.000Z",
  };
  const templateResponse = {
    structure: {
      ref: { id: template.id, digest: "d".repeat(64) },
      slots: [
        { required: true, page: 0 },
        { required: true, page: 1 },
        { required: false, page: 2 },
      ],
    },
  };
  const props = {
    actorId: "2448a49d-2287-4e81-9413-cda294724211",
    workspaceId: "bac95b4e-416d-47ae-bfbe-b9318b7263cb",
    brief,
    locale: "en-CA" as const,
    available: true,
    onBack: vi.fn(),
    onIdentityChanged: vi.fn(),
  };
  const scope = `expectedActorId=${props.actorId}&expectedWorkspaceId=${props.workspaceId}`;
  const cleanups: (() => void)[] = [];
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  function controls({ pagesEnabled = true, providerBacked = true } = {}) {
    vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
    const hooks: TestHooks = { cursor: 0, slots: [], effects: [] };
    cleanups.push(() => {
      for (const slot of hooks.slots) (slot as EffectSlot | undefined)?.cleanup?.();
    });

    function render() {
      hooks.cursor = 0;
      fixture.hooks = hooks;
      try {
        return ReviewedBriefSurvey({
          ...props,
          pagesEnabled,
          source: providerBacked ? source : undefined,
        });
      } finally {
        fixture.hooks = null;
        hooks.effects?.splice(0).forEach((effect) => effect());
      }
    }
    function button(name: string) {
      return elements(render()).find(
        ({ type, props }) => type === "button" && props.children === name,
      )!.props as { disabled: boolean; onClick: () => void };
    }
    return {
      render,
      button,
      markup: () => renderToStaticMarkup(render()),
      trackTemplateFocus() {
        const picker = elements(render()).find(({ type }) => type === ReviewedSurveyTemplatePicker);
        const focus = vi.fn();
        (picker!.props.inputRef as { current: { focus: typeof focus } | null }).current = { focus };
        return focus;
      },
      selectQuestion(index: number, checked = true) {
        const question = elements(render()).filter(({ type }) => type === "fieldset")[index];
        const include = elements(question).find(({ type }) => type === "input")!;
        (include.props.onChange as (event: { target: { checked: boolean } }) => void)({
          target: { checked },
        });
      },
      selectTemplate(id = template.id) {
        const picker = elements(render()).find(({ type }) => type === ReviewedSurveyTemplatePicker);
        (picker!.props.onSelect as (selection: string) => void)(id);
        render();
      },
    };
  }

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    fixture.request.mockReset();
    fixture.replace.mockReset();
    vi.unstubAllGlobals();
  });

  it("previews a pinned template in proposal order and retries the exact creation body", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [template] })
      .mockResolvedValueOnce(templateResponse)
      .mockRejectedValueOnce(new Error("Save response was lost"))
      .mockResolvedValueOnce({ survey: { id: template.id } });
    const review = controls();
    review.render();
    await settle();
    expect(fixture.request).toHaveBeenNthCalledWith(
      1,
      `/v1/survey-templates?${scope}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(review.markup()).toContain("Private Survey template");
    expect(review.markup()).not.toContain(template.description);
    review.selectTemplate();
    await settle();
    expect(fixture.request).toHaveBeenNthCalledWith(
      2,
      `/v1/survey-templates/${template.id}/structure?${scope}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    review.selectQuestion(0);
    review.selectQuestion(2);
    expect(review.markup()).toContain("Page 2");
    expect(review.markup()).not.toContain("Page 3");
    review.button("Preview Survey").onClick();
    const preview = elements(review.render()).find(
      ({ type }) => type === ReviewedBriefSurveyPreview,
    );
    const draft = preview?.props.draft as Parameters<typeof surveyPageViews>[0];
    expect(
      surveyPageViews(draft).map(({ items }) =>
        items.map(({ question, required }) => [question.prompt, required]),
      ),
    ).toEqual([[[first!.question.prompt, true]], [[second!.question.prompt, false]]]);
    (preview?.props.onBack as () => void)();
    review.button("Create Survey draft").onClick();
    await settle();
    const body = fixture.request.mock.calls[2]?.[1].body as string;
    expect(JSON.parse(body)).toMatchObject({
      templateStructure: templateResponse.structure.ref,
      selection: [
        { index: 0, required: false },
        { index: 2, required: true },
      ],
    });
    expect(JSON.parse(body)).not.toHaveProperty("pageBreaks");
    review.button("Retry draft creation").onClick();
    await settle();
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(body);
    expect(fixture.replace).toHaveBeenCalledWith(`/surveys/${template.id}`);
  });

  it("preserves approvals when the template disappears and lets the author remove it", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [template] })
      .mockResolvedValueOnce(templateResponse)
      .mockRejectedValueOnce(
        new ApiClientError("Removed template", "SURVEY_TEMPLATE_STRUCTURE_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [] })
      .mockResolvedValueOnce({ survey: { id: template.id } });
    const review = controls();
    review.render();
    await settle();
    review.selectTemplate();
    await settle();
    review.selectQuestion(0);
    review.selectQuestion(2);
    const focusTemplate = review.trackTemplateFocus();
    review.button("Create Survey draft").onClick();
    await settle();
    review.render();
    await settle();
    expect(review.button("Create Survey draft").disabled).toBe(true);
    expect(review.markup()).toContain("This Survey template is unavailable.");
    expect(focusTemplate).toHaveBeenCalledOnce();
    review.selectTemplate("");
    expect(review.button("Create Survey draft").disabled).toBe(false);
    review.button("Create Survey draft").onClick();
    await settle();
    const original = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    const retried = JSON.parse(fixture.request.mock.calls[4]?.[1].body);
    expect(retried.selection).toEqual(original.selection);
    expect(retried.creationRequestId).toBe(original.creationRequestId);
    expect(retried).not.toHaveProperty("templateStructure");
  });

  it("gates multi-page template saves while allowing a flat selection", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [template] })
      .mockResolvedValueOnce(templateResponse);
    const review = controls({ pagesEnabled: false });
    review.render();
    await settle();
    review.selectTemplate();
    await settle();
    review.selectQuestion(0);
    review.selectQuestion(2);
    expect(review.button("Create Survey draft").disabled).toBe(true);
    review.selectQuestion(0, false);
    expect(review.button("Create Survey draft").disabled).toBe(false);
  });

  it("does not load private templates for the browser-only preview", () => {
    const review = controls({ providerBacked: false });
    expect(review.markup()).not.toContain("Private Survey template");
    expect(fixture.request).not.toHaveBeenCalled();
  });

  it("does not preview or write a projection whose template reference differs from the selection", async () => {
    fixture.request.mockResolvedValueOnce({ templates: [template] }).mockResolvedValueOnce({
      structure: {
        ...templateResponse.structure,
        ref: { ...templateResponse.structure.ref, id: source.jobId },
      },
    });
    const review = controls();
    review.render();
    await settle();
    review.selectTemplate();
    await settle();
    review.selectQuestion(0);
    expect(review.button("Preview Survey").disabled).toBe(true);
    expect(review.button("Create Survey draft").disabled).toBe(true);
    expect(review.markup()).toContain("This Survey template is unavailable.");
    expect(fixture.request).toHaveBeenCalledTimes(2);
  });
});

describe("Survey suggestions from a reviewed brief", () => {
  it.each(supportedLocales)(
    "fits the Survey contract with a maximum-length topic in %s",
    (language) => {
      const title = "A$&".padEnd(roundBriefLimits.title, "B");
      const brief: RoundBrief = {
        title,
        objective: "Invite residents to share their views.",
        language,
        audience: "Existing residents",
        style: "Individual reflection",
        assumptions: ["Check plans with the facilities team"],
        durationMinutes: 45,
      };
      const items = reviewedBriefSurveyItems(brief);
      expect(items.map(({ question, required }) => [question.type, required])).toEqual([
        ["poll", false],
        ["rating", true],
      ]);
      for (const { question } of items) expect(question.prompt).toContain(title);
      expect(JSON.stringify(items)).not.toContain(brief.assumptions[0]);
      expect(
        CreateReviewedBriefSurveySchema.safeParse({
          title,
          description: brief.objective,
          language,
          items,
          reviewed: true,
          creationRequestId: "b55df40a-3b62-401e-9de8-768530048640",
          creationContext: {
            actorId: "2448a49d-2287-4e81-9413-cda294724211",
            workspaceId: "bac95b4e-416d-47ae-bfbe-b9318b7263cb",
          },
        }).success,
      ).toBe(true);
    },
  );
});

describe("grouping the approved Survey questions into pages", () => {
  it("numbers only included questions and records page breaks in their final order", () => {
    expect(
      reviewedSurveyPageLayout([
        { included: true, startsPage: false },
        { included: false, startsPage: true },
        { included: true, startsPage: true },
      ]),
    ).toEqual({ pageBreaks: [1], questionPages: [1, null, 2] });
    expect(
      reviewedSurveyPageLayout([
        { included: false, startsPage: false },
        { included: true, startsPage: true },
        { included: true, startsPage: false },
      ]),
    ).toEqual({ pageBreaks: [], questionPages: [null, 1, 1] });
    expect(
      reviewedSurveyPageLayout([
        { included: true, startsPage: false },
        { included: true, startsPage: true },
        { included: true, startsPage: true },
      ]),
    ).toEqual({ pageBreaks: [1, 2], questionPages: [1, 2, 3] });
  });
});

describe("reviewed Survey preview", () => {
  const brief: RoundBrief = {
    title: "Jardin partagé",
    objective: "Connaître les préférences des résidents.",
    language: "fr-FR",
    audience: "Les résidents",
    style: "Réflexion individuelle",
    assumptions: [],
    durationMinutes: 15,
  };

  function localIds() {
    let sequence = 0;
    return () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
  }

  it.each([
    { field: "title", invalidValue: "Jardin\u0000" },
    { field: "objective", invalidValue: "Jardin\ud800" },
  ])("rejects malformed direct brief $field while opening preview", ({ field, invalidValue }) => {
    const malformed = RoundBriefSchema.parse({
      ...brief,
      [field]: invalidValue,
      assumptions: ["Rappeler les horaires actuels."],
    });
    const hooks = { cursor: 0, slots: [] };
    function renderReview() {
      hooks.cursor = 0;
      fixture.hooks = hooks;
      try {
        return elements(
          ReviewedBriefSurvey({
            actorId: "2448a49d-2287-4e81-9413-cda294724211",
            workspaceId: "bac95b4e-416d-47ae-bfbe-b9318b7263cb",
            brief: malformed,
            locale: "en-CA",
            available: true,
            pagesEnabled: false,
            onBack: vi.fn(),
            onIdentityChanged: vi.fn(),
          }),
        );
      } finally {
        fixture.hooks = null;
      }
    }

    const include = renderReview().find(({ type }) => type === "input")!;
    (include.props.onChange as (event: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    const openPreview = renderReview().find(
      ({ type, props }) => type === "button" && props.children === "Preview Survey",
    )!;
    (openPreview.props.onClick as () => void)();

    const result = renderReview();
    expect(result.some(({ type }) => type === ReviewedBriefSurveyPreview)).toBe(false);
    expect(result.find(({ props }) => props.role === "alert")?.props.children).toBe(
      "Check the brief and question selection, then try again.",
    );
  });

  it("matches the source write plan when an excluded question falls between two pages", () => {
    const [poll, rating] = reviewedBriefSurveyItems(brief);
    const citations = [
      { sourceId: "paragraph-1", locator: "Paragraph 1", quote: "Une citation privée" },
    ];
    const questions = [
      { ...poll!, citations },
      { ...poll!, question: { ...poll!.question, prompt: "Question non sélectionnée" }, citations },
      { ...rating!, citations },
    ];
    const plan = reviewedSurveyPlan(brief, [
      { ...questions[0]!, included: true, required: true, startsPage: false },
      { ...questions[1]!, included: false, startsPage: true },
      { ...questions[2]!, included: true, required: false, startsPage: true },
    ]);
    const draft = createReviewedBriefSurveyDraft(plan.draftInput, localIds());
    expect(draft).toEqual(
      createSourceSurveyBriefDraft(
        brief,
        { provider: "fixture", model: "fixture", sourceDigest: "a".repeat(64), questions },
        plan.selection,
        localIds(),
        plan.draftInput.pageBreaks,
      ),
    );
    expect(
      surveyPageViews(draft).map(({ items }) =>
        items.map(({ question, required }) => [question.prompt, required]),
      ),
    ).toEqual([[[poll!.question.prompt, true]], [[rating!.question.prompt, false]]]);

    const markup = renderToStaticMarkup(
      <ReviewedBriefSurveyPreview
        draft={draft}
        language={brief.language}
        locale="en-CA"
        onBack={() => {}}
      />,
    );
    expect(markup).toContain("Page 1 of 2");
    expect(markup).toContain("(required)");
    expect(markup).toContain('<span lang="fr-FR">Oui</span>');
    expect(markup).not.toContain("Une citation privée");
    expect(markup).not.toContain("Question non sélectionnée");
    expect(markup).not.toContain(rating!.question.prompt);
    expect(markup).not.toContain("Submit Survey");
  });

  it("renders selected flat Survey questions in order with localized, disabled response controls", () => {
    const items = reviewedBriefSurveyItems(brief);
    const { draftInput } = reviewedSurveyPlan(
      brief,
      items.map((item) => ({ ...item, included: true, startsPage: false })),
    );
    const draft = createReviewedBriefSurveyDraft(draftInput, localIds());
    const markup = renderToStaticMarkup(
      <ReviewedBriefSurveyPreview
        draft={draft}
        language={brief.language}
        locale="fr-FR"
        onBack={() => {}}
      />,
    );
    expect(draftInput).not.toHaveProperty("pageBreaks");
    expect(markup).not.toContain("data-survey-page-progress");
    expect(markup).toContain('<span lang="fr-FR">(facultative)</span>');
    expect(markup).toContain('<span lang="fr-FR">(obligatoire)</span>');
    expect(markup).toContain("1 — Pas du tout important");
    expect(markup).toContain("5 — Extrêmement important");
    expect(markup.indexOf(items[0]!.question.prompt)).toBeLessThan(
      markup.indexOf(items[1]!.question.prompt),
    );
    expect(markup.match(/<fieldset[^>]*disabled=""/g)).toHaveLength(2);
    expect(markup).not.toContain('type="submit"');
  });
});
