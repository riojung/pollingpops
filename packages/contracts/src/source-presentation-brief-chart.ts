import type { z } from "zod";
import { PresentationSceneChartNodeSchema } from "./presentation-scene";
import { SourceBriefCitationSchema, sourceBriefTextIsSafe } from "./source-brief-citations";

const maxChartExcerptCharacters = 240;
const maxChartLabelCharacters = 40;
const maxChartValue = 1e12;
const chartDecimal = /^-?(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,6})?$/u;
const invalidChartLabel = /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u;

export type SourcePresentationChartData = {
  categoryHeader: string;
  measure: string;
  rows: { label: string; value: number }[];
};

/** Each chart comes from one complete reviewed two-column excerpt. */
export function parseSourcePresentationChart(text: string): SourcePresentationChartData | null {
  if (
    text.length > maxChartExcerptCharacters ||
    text !== text.trim() ||
    !sourceBriefTextIsSafe(text)
  )
    return null;
  const lines = text.split(/\r?\n/u);
  if (lines.length < 3 || lines.length > 5) return null;

  const [header, ...dataRows] = lines.map((line) => {
    const cells = line.split("|").map((cell) => cell.trim());
    const [label, cell] = cells;
    if (
      cells.length !== 2 ||
      !label ||
      !cell ||
      cells.some((value) => value.length > maxChartLabelCharacters || invalidChartLabel.test(value))
    )
      return null;
    return { label, cell };
  });
  if (!header || !/\p{L}/u.test(header.cell)) return null;
  const rows: SourcePresentationChartData["rows"] = [];
  const labels = new Set<string>();
  for (const row of dataRows) {
    if (!row) return null;
    const { label, cell: token } = row;
    if (!chartDecimal.test(token)) return null;
    const value = Number(token);
    // Check the numeral as rendered by the native chart, allowing only insignificant zeroes.
    const canonical = token.includes(".") ? token.replace(/0+$/u, "").replace(/\.$/u, "") : token;
    const distinctLabel = label.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
    if (Math.abs(value) > maxChartValue || String(value) !== canonical || labels.has(distinctLabel))
      return null;
    rows.push({ label, value });
    labels.add(distinctLabel);
  }
  return { categoryHeader: header.label, measure: header.cell, rows };
}

export const SourcePresentationBriefChartSourceIdSchema =
  SourceBriefCitationSchema.shape.sourceId.refine(
    (id) => !id.startsWith("catalog:") && sourceBriefTextIsSafe(id),
  );

export const SourcePresentationBriefChartSchema = SourceBriefCitationSchema.extend({
  sourceId: SourcePresentationBriefChartSourceIdSchema,
  quote: SourceBriefCitationSchema.shape.quote.refine(
    (quote) => parseSourcePresentationChart(quote) !== null,
    "Use a complete two-column comparison from a reviewed excerpt",
  ),
});
export type SourcePresentationBriefChart = z.infer<typeof SourcePresentationBriefChartSchema>;

/** Review and Apply derive the editable data from the same exact excerpt. */
export function createReviewedBriefPresentationChartNode(
  chart: SourcePresentationBriefChart,
  chartId: string,
) {
  const data = parseSourcePresentationChart(chart.quote);
  if (!data) throw new Error("Use a complete two-column comparison from a reviewed excerpt");
  const { categoryHeader, measure, rows } = data;
  return PresentationSceneChartNodeSchema.parse({
    id: chartId,
    type: "chart",
    chartType: "bar",
    title: measure,
    summary: [categoryHeader, ...rows.map(({ label, value }) => `${label}: ${value}`)].join(" · "),
    categories: rows.map(({ label }) => label),
    series: [{ name: measure, values: rows.map(({ value }) => value) }],
    frame: { x: 41, y: 31, width: 52, height: 62 },
  });
}
