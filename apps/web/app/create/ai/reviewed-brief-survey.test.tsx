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
import { describe, expect, it, vi } from "vitest";
import {
  ReviewedBriefSurvey,
  reviewedBriefSurveyItems,
  reviewedSurveyPageLayout,
  reviewedSurveyPlan,
} from "./reviewed-brief-survey";
import { ReviewedBriefSurveyPreview } from "./reviewed-brief-survey-preview";

const fixture = vi.hoisted(() => ({
  hooks: null as { cursor: number; slots: unknown[] } | null,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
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
      if (!fixture.hooks) react.useEffect(effect, deps);
    },
  };
});

function elements(tree: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...elements(tree.props.children as React.ReactNode)];
}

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
