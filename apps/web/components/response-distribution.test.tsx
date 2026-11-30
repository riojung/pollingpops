import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { withEnglishLocale } from "../test-utils/english-locale";
import { ResponseDistributionView } from "./response-distribution";

vi.mock("next/navigation", () => ({
  usePathname: () => "/host/test-session",
}));

const completeChoices = {
  kind: "choice",
  respondents: 7,
  totalSelections: 7,
  percentBasis: "responses",
  buckets: [
    { value: "a", label: "Discussion", count: 5, percent: 71.43 },
    { value: "b", label: "Practice", count: 2, percent: 28.57 },
    { value: "c", label: "Examples", count: 0, percent: 0 },
  ],
} as const;

describe("ResponseDistributionView", () => {
  it("shows ranking weights and respondent counts in an accessible table, including unranked options", () => {
    const markup = renderToStaticMarkup(
      withEnglishLocale(
        <ResponseDistributionView
          distribution={{
            kind: "ranking",
            respondents: 5,
            rankCount: 2,
            totalRankings: 10,
            buckets: [
              {
                value: "a",
                label: "Priority A",
                weightedScore: 15,
                rankedRespondents: 5,
                averageRank: 1,
              },
              {
                value: "b",
                label: "Priority B",
                weightedScore: 10,
                rankedRespondents: 5,
                averageRank: 2,
              },
              {
                value: "c",
                label: "Priority C",
                weightedScore: 0,
                rankedRespondents: 0,
                averageRank: null,
              },
            ],
          }}
        />,
      ),
    );
    expect(markup).toContain("5 respondents · each ranked 2 choices.");
    expect(markup).toContain("First place earns 3 points");
    expect(markup).toContain('<th scope="col">Weighted score</th>');
    expect(markup).toContain('<th scope="col">Average rank</th>');
    expect(markup).toContain(
      '<th scope="row" lang="">Priority C</th><td>0</td><td>0</td><td>—</td>',
    );
    expect(markup).not.toContain("% correct");
  });
  it("labels multi-select percentages by respondents", () => {
    const markup = renderToStaticMarkup(
      withEnglishLocale(
        <ResponseDistributionView
          chart={{ view: "donut", onChange: vi.fn() }}
          distribution={{
            kind: "choice",
            respondents: 5,
            totalSelections: 4,
            percentBasis: "respondents",
            buckets: [{ value: "choice-1", label: "Option A", count: 4, percent: 80 }],
          }}
        />,
      ),
    );
    expect(markup).toContain("percent of respondents");
    expect(markup).toContain('<span lang="">Option A</span>');
    expect(markup).not.toContain("Chart view");
    expect(markup).not.toContain('data-result-chart="donut"');
  });

  it("keeps numeric evidence aggregate-only", () => {
    const markup = renderToStaticMarkup(
      withEnglishLocale(
        <ResponseDistributionView
          distribution={{ kind: "numeric", respondents: 5, correct: 3, incorrect: 2 }}
        />,
      ),
    );
    expect(markup).toContain("3 correct");
    expect(markup).toContain("2 incorrect");
    expect(markup).toContain("60% correct");
  });

  it("keeps exact values and zero-response options readable during the presenter reveal", () => {
    const markup = renderToStaticMarkup(
      withEnglishLocale(
        <ResponseDistributionView
          animate
          variant="presenter"
          distribution={{
            kind: "choice",
            respondents: 7,
            totalSelections: 7,
            percentBasis: "responses",
            buckets: [
              { value: "a", label: "Discussion", count: 5, percent: 71.43 },
              { value: "b", label: "Practice", count: 2, percent: 28.57 },
              { value: "c", label: "Examples", count: 0, percent: 0 },
            ],
          }}
        />,
      ),
    );
    expect(markup).toContain('data-testid="round-presenter-distribution"');
    expect(markup).toContain('data-revealing="true"');
    expect(markup).toContain('<span lang="">Discussion</span>');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('style="width:71.43%"');
    expect(markup).toContain("5 · 71.43%");
    expect(markup).toContain("0 · 0%");
  });

  it.each(["bars", "donut", "table"] as const)(
    "keeps exact values in the table with %s",
    (view) => {
      const markup = renderToStaticMarkup(
        withEnglishLocale(
          <ResponseDistributionView
            chart={{ view, onChange: vi.fn() }}
            distribution={{ ...completeChoices, buckets: [...completeChoices.buckets] }}
            variant="presenter"
          />,
        ),
      );
      expect(markup).toContain("Chart view");
      expect(markup).toContain("Response counts and shares");
      expect(markup).toContain('<th scope="col">Responses</th>');
      expect(markup).toContain('<th scope="col">Share of responses</th>');
      expect(markup).toContain("Discussion");
      expect(markup).toContain("71.43%");
      expect(markup).toContain("Examples");
      expect(markup).toContain("0%");
      if (view === "donut") expect(markup).toContain('data-result-chart="donut"');
      else expect(markup).not.toContain('data-result-chart="donut"');
    },
  );

  it.each([
    { buckets: completeChoices.buckets.slice(1) },
    { totalSelections: 8 },
    {
      buckets: [
        { ...completeChoices.buckets[0], percent: 70 },
        ...completeChoices.buckets.slice(1),
      ],
    },
    {
      buckets: [{ ...completeChoices.buckets[0], value: "b" }, ...completeChoices.buckets.slice(1)],
    },
  ])("keeps incomplete or inconsistent distributions in bars %#", (variation) => {
    const markup = renderToStaticMarkup(
      withEnglishLocale(
        <ResponseDistributionView
          chart={{ view: "donut", onChange: vi.fn() }}
          distribution={{ ...completeChoices, buckets: [...completeChoices.buckets], ...variation }}
        />,
      ),
    );
    expect(markup).toContain("distribution-track");
    expect(markup).not.toContain("Chart view");
    expect(markup).not.toContain('data-result-chart="donut"');
  });
});
