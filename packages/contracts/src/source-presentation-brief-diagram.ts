import type { z } from "zod";
import type { PresentationSceneNode } from "./presentation-scene";
import {
  SourceBriefCitationSchema,
  SourceBriefExcerptIdSchema,
  sourceBriefTextIsSafe,
} from "./source-brief-citations";

const maxDiagramExcerptCharacters = 240;
const maxStepLabelCharacters = 40;
const invalidStepLabel = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const visibleStepLabel = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** A diagram comes from one complete numbered sequence; retain every label verbatim. */
export function parseSourcePresentationDiagram(text: string): string[] | null {
  if (
    text.length > maxDiagramExcerptCharacters ||
    text !== text.trim() ||
    !sourceBriefTextIsSafe(text)
  )
    return null;
  const lines = text.split(/\r?\n/u);
  if (lines.length < 2 || lines.length > 4) return null;

  const labels: string[] = [];
  for (const [index, line] of lines.entries()) {
    const prefix = `${index + 1}. `;
    if (!line.startsWith(prefix)) return null;
    const label = line.slice(prefix.length);
    if (
      !label ||
      label !== label.trim() ||
      label.length > maxStepLabelCharacters ||
      invalidStepLabel.test(label) ||
      !visibleStepLabel.test(label)
    )
      return null;
    labels.push(label);
  }
  return labels;
}

export const SourcePresentationBriefDiagramSchema = SourceBriefCitationSchema.extend({
  sourceId: SourceBriefExcerptIdSchema,
  quote: SourceBriefCitationSchema.shape.quote.refine(
    (quote) => parseSourcePresentationDiagram(quote) !== null,
    "Use a complete numbered sequence from a reviewed excerpt",
  ),
});
export type SourcePresentationBriefDiagram = z.infer<typeof SourcePresentationBriefDiagramSchema>;

/** Lay out exact step labels as editable nodes, with native arrows in reading order. */
export function createReviewedBriefPresentationDiagramNodes(
  diagram: SourcePresentationBriefDiagram,
  id: () => string,
): PresentationSceneNode[] {
  const labels = parseSourcePresentationDiagram(diagram.quote);
  if (!labels) throw new Error("Use a complete numbered sequence from a reviewed excerpt");

  const nodes: PresentationSceneNode[] = [];
  const stepHeight = 13;
  const gap = 3;
  const totalHeight = labels.length * stepHeight + (labels.length - 1) * gap;
  const top = 31 + (62 - totalHeight) / 2;
  let previous: string | undefined;
  for (const [index, label] of labels.entries()) {
    if (previous !== undefined) {
      const connectorId = id();
      const stepId = id();
      nodes.push({
        id: connectorId,
        type: "connector",
        from: { nodeId: previous, anchor: "bottom" },
        to: { nodeId: stepId, anchor: "top" },
        label: "",
        color: "blue",
      });
      previous = stepId;
    } else {
      previous = id();
    }
    nodes.push({
      id: previous,
      type: "shape",
      shape: "rounded_rectangle",
      color: "blue",
      label,
      frame: { x: 47, y: top + index * (stepHeight + gap), width: 46, height: stepHeight },
    });
  }
  return nodes;
}
