import * as yazl from "yazl";
import { describe, expect, it } from "vitest";
import { extractSource } from "../src/source-extraction.js";

const wordNamespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const presentationNamespace = "http://schemas.openxmlformats.org/presentationml/2006/main";
const drawingNamespace = "http://schemas.openxmlformats.org/drawingml/2006/main";
const relationshipNamespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRelationshipNamespace = "http://schemas.openxmlformats.org/package/2006/relationships";

async function zip(files: Array<{ path: string; content: string }>) {
  const archive = new yazl.ZipFile();
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    archive.outputStream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    archive.outputStream.on("error", reject);
    archive.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  for (const file of files) archive.addBuffer(Buffer.from(file.content), file.path);
  archive.end();
  return completed;
}

function slide(paragraphs: string) {
  return `<p:sld xmlns:p="${presentationNamespace}" xmlns:a="${drawingNamespace}"><p:cSld><p:spTree><p:sp><p:txBody>${paragraphs}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
}

function presentation(slideIds: string[], relationships: string) {
  const slideList = slideIds.map((id, index) => `<p:sldId id="${256 + index}" rel:id="${id}"/>`);
  return [
    {
      path: "ppt/presentation.xml",
      content: `<p:presentation xmlns:p="${presentationNamespace}" xmlns:rel="${relationshipNamespace}"><p:sldIdLst>${slideList.join("")}</p:sldIdLst></p:presentation>`,
    },
    {
      path: "ppt/_rels/presentation.xml.rels",
      content: `<Relationships xmlns="${packageRelationshipNamespace}">${relationships}</Relationships>`,
    },
  ];
}

function slideRelationship(id: string, target: string, targetMode = "Internal") {
  return `<Relationship Id="${id}" Type="${relationshipNamespace}/slide" Target="${target}" TargetMode="${targetMode}"/>`;
}

function minimalPdf(text: string) {
  const stream = `BT /F1 12 Tf 72 100 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

describe("private source extraction", () => {
  it("assigns stable paragraph, page, and slide locators", async () => {
    const pasted = await extractSource({
      sourceType: "pasted_text",
      sourceName: "Notes",
      sourceText: "First grounded paragraph.\n\nSecond grounded paragraph.",
      sourceBlob: null,
    });
    expect(pasted.sections).toEqual([
      { locator: "paragraph 1", text: "First grounded paragraph." },
      { locator: "paragraph 2", text: "Second grounded paragraph." },
    ]);

    const document = await zip([
      {
        path: "word/document.xml",
        content: `<?xml version="1.0"?><w:document xmlns:w="${wordNamespace}"><w:body><w:p><w:r><w:t>First paragraph</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>`,
      },
    ]);
    const docx = await extractSource({
      sourceType: "docx",
      sourceName: "Guide.docx",
      sourceText: null,
      sourceBlob: document,
    });
    expect(docx.sections).toEqual([
      { locator: "paragraph 1", text: "First paragraph" },
      { locator: "paragraph 2", text: "Second paragraph" },
    ]);

    const slides = await zip([
      ...presentation(
        ["rId1", "rId2"],
        slideRelationship("rId1", "slides/slide1.xml") +
          slideRelationship("rId2", "slides/slide2.xml"),
      ),
      {
        path: "ppt/slides/slide2.xml",
        content: slide("<a:p><a:r><a:t>Second slide</a:t></a:r></a:p>"),
      },
      {
        path: "ppt/slides/slide1.xml",
        content: slide("<a:p><a:r><a:t>First slide</a:t></a:r></a:p>"),
      },
    ]);
    const pptx = await extractSource({
      sourceType: "pptx",
      sourceName: "Briefing.pptx",
      sourceText: null,
      sourceBlob: slides,
    });
    expect(pptx.sections).toEqual([
      { locator: "slide 1", text: "First slide" },
      { locator: "slide 2", text: "Second slide" },
    ]);

    const pdf = await extractSource({
      sourceType: "pdf",
      sourceName: "Handout.pdf",
      sourceText: null,
      sourceBlob: minimalPdf("Grounded PDF sentence"),
    });
    expect(pdf.sections).toEqual([{ locator: "page 1", text: "Grounded PDF sentence" }]);
  });

  it("preserves visible Word text across runs, breaks and field results", async () => {
    const document = await zip([
      {
        path: "word/document.xml",
        content: `<w:document xmlns:w="${wordNamespace}"><w:body>
          <w:p>
            <w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>
            <w:r><w:t xml:space="preserve">  Ref</w:t></w:r>
            <w:r><w:rPr><w:b/></w:rPr><w:t>erence</w:t></w:r>
            <w:r><w:t xml:space="preserve">:  </w:t></w:r><w:r><w:t>0042</w:t></w:r>
            <w:r><w:tab/><w:t>false</w:t><w:br/><w:t>Next &amp;&#x20;final</w:t><w:cr/></w:r>
            <w:del w:id="1" w:author="Reviewer"><w:r><w:delText>Deleted text</w:delText></w:r></w:del>
            <w:moveFrom w:id="2" w:author="Reviewer"><w:r><w:t>Previous location</w:t></w:r></w:moveFrom>
            <w:ins w:id="3" w:author="Reviewer"><w:r><w:t>Added text</w:t></w:r></w:ins>
            <w:r><w:fldChar w:fldCharType="begin"/></w:r>
            <w:r><w:instrText> AUTHOR </w:instrText></w:r>
            <w:r><w:fldChar w:fldCharType="separate"/></w:r>
            <w:r><w:t xml:space="preserve">  Alex </w:t></w:r>
            <w:r><w:fldChar w:fldCharType="end"/></w:r>
            <w:fldSimple w:instr=" PAGE "><w:r><w:t>7</w:t></w:r></w:fldSimple>
          </w:p>
          <w:p><w:r><w:t>true</w:t></w:r></w:p>
        </w:body></w:document>`,
      },
    ]);

    const source = await extractSource({
      sourceType: "docx",
      sourceName: "Guide.docx",
      sourceText: null,
      sourceBlob: document,
    });

    expect(source.sections).toEqual([
      {
        locator: "paragraph 1",
        text: "  Reference:  0042\tfalse\nNext & final\nAdded text  Alex 7",
      },
      { locator: "paragraph 2", text: "true" },
    ]);
  });

  it("follows the presentation order and preserves the locators and text of readable slides", async () => {
    const document = await zip([
      ...presentation(
        ["rId3", "rId1", "rId2"],
        slideRelationship("rId1", "slides/slide1.xml") +
          slideRelationship("rId2", "/ppt/slides/conclusion.xml") +
          slideRelationship("rId3", "./slides/slide3.xml") +
          slideRelationship("rId4", "slides/slide4.xml"),
      ),
      { path: "ppt/slides/slide4.xml", content: slide("<a:p><a:r><a:t>Orphan</a:t></a:r></a:p>") },
      { path: "ppt/slides/slide1.xml", content: slide("<a:p/>") },
      {
        path: "ppt/slides/conclusion.xml",
        content: slide("<a:p><a:r><a:t>true</a:t></a:r></a:p>"),
      },
      {
        path: "ppt/slides/slide3.xml",
        content:
          slide(`<a:p><a:pPr><a:tabLst><a:tab pos="914400" algn="l"/></a:tabLst></a:pPr><a:r><a:t>Sli</a:t></a:r><a:r><a:rPr b="1"/><a:t>de  </a:t></a:r><a:r><a:t>0042</a:t></a:r><a:br/><a:r><a:t>false</a:t></a:r></a:p>
          <a:p/><a:p><a:fld id="{DA17F7D8-6035-4744-BED0-474745F6D2AD}" type="slidenum"><a:t>1</a:t></a:fld></a:p>`),
      },
    ]);

    const source = await extractSource({
      sourceType: "pptx",
      sourceName: "Briefing.pptx",
      sourceText: null,
      sourceBlob: document,
    });

    expect(source.sections).toEqual([
      { locator: "slide 1", text: "Slide  0042\nfalse\n\n1" },
      { locator: "slide 3", text: "true" },
    ]);
    expect(source.hasTextlessSections).toBe(true);
  });

  it.each([
    { name: "missing metadata", metadata: [], error: "PPTX package has no ppt/presentation.xml" },
    { name: "unknown relationship", metadata: presentation(["rId1"], ""), error: "rId1" },
    {
      name: "external relationship",
      metadata: presentation(["rId1"], slideRelationship("rId1", "slides/slide1.xml", "External")),
      error: "rId1",
    },
    {
      name: "unsafe target",
      metadata: presentation(["rId1"], slideRelationship("rId1", "../../slides/slide1.xml")),
      error: "Unsafe PPTX slide target",
    },
  ])("rejects PPTX slides with $name", async ({ metadata, error }) => {
    const document = await zip([
      ...metadata,
      { path: "ppt/slides/slide1.xml", content: slide("<a:p><a:r><a:t>Orphan</a:t></a:r></a:p>") },
    ]);

    await expect(
      extractSource({
        sourceType: "pptx",
        sourceName: "Briefing.pptx",
        sourceText: null,
        sourceBlob: document,
      }),
    ).rejects.toThrow(error);
  });

  it("rejects malformed packages and prohibited XML declarations", async () => {
    await expect(
      extractSource({
        sourceType: "docx",
        sourceName: "Wrong.docx",
        sourceText: null,
        sourceBlob: Buffer.from("not-a-zip"),
      }),
    ).rejects.toThrow("ZIP-based Office files");

    const entityDocument = await zip([
      {
        path: "word/document.xml",
        content:
          '<?xml version="1.0"?><!DOCTYPE document [<!ENTITY external SYSTEM "file:///etc/passwd">]><document><p><t>&external;</t></p></document>',
      },
    ]);
    await expect(
      extractSource({
        sourceType: "docx",
        sourceName: "Unsafe.docx",
        sourceText: null,
        sourceBlob: entityDocument,
      }),
    ).rejects.toThrow("prohibited XML declaration");
  });
});
