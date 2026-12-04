import { describe, expect, it } from "vitest";
import { RoundBriefDocumentRequestSchema, RoundBriefDocumentSchema } from "../src/index";

const upload = {
  actorId: "11111111-1111-4111-8111-aaaaaaaaaaaa",
  workspaceId: "22222222-2222-4222-8222-bbbbbbbbbbbb",
  sourceType: "pdf",
  sourceName: "Workshop.pdf",
  mimeType: "application/pdf",
  encoding: "base64",
  data: "JVBERg==",
};
const section = { id: "page-2", locator: "page 2", text: "A readable excerpt.", truncated: false };
const document = {
  sourceType: "pdf",
  sourceName: "Workshop.pdf",
  sections: [section],
  truncated: false,
};

describe("Round brief document inspection contracts", () => {
  it("accepts a scoped document and rejects unrelated input, formats and MIME mismatches", () => {
    expect(RoundBriefDocumentRequestSchema.parse(upload)).toEqual(upload);
    for (const request of [
      { ...upload, prompt: "Private prompt" },
      { ...upload, mimeType: "application/postscript" },
      { ...upload, sourceType: "docx" },
      { ...upload, sourceType: "pasted_text" },
    ]) {
      expect(RoundBriefDocumentRequestSchema.safeParse(request).success).toBe(false);
    }
  });

  it("requires unique, bounded, readable excerpts and limits the response to inspection fields", () => {
    expect(RoundBriefDocumentSchema.parse(document)).toEqual(document);
    for (const result of [
      { ...document, sections: [] },
      { ...document, sections: [section, section] },
      { ...document, sections: [{ ...section, text: " ".repeat(1_201) }] },
      { ...document, sections: [{ ...section, text: "\n" }] },
      { ...document, previewUrl: "https://example.test/retained-file" },
    ]) {
      expect(RoundBriefDocumentSchema.safeParse(result).success).toBe(false);
    }
  });
});
