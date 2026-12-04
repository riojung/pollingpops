import { Worker } from "node:worker_threads";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import * as yauzl from "yauzl";
import type { AuthoringSourceType } from "@openround/contracts";

const MAX_SOURCE_BYTES = 6_000_000;
const MAX_EXPANDED_BYTES = 30_000_000;
const MAX_ENTRY_BYTES = 8_000_000;
const MAX_ENTRIES = 500;
const MAX_COMPRESSION_RATIO = 200;
const MAX_PAGES = 100;
const MAX_DOCX_PARAGRAPHS = 1_000;
const MAX_EXTRACTED_CHARACTERS = 100_000;

type SourceExtractionFailure = "empty" | "encrypted";

export class SourceExtractionError extends Error {
  readonly code: SourceExtractionFailure;

  constructor(code: SourceExtractionFailure, message: string) {
    super(message);
    this.name = "SourceExtractionError";
    this.code = code;
  }
}

export interface SourceExtractionInput {
  sourceType: AuthoringSourceType;
  sourceName: string;
  sourceText: string | null;
  sourceBlob: Buffer | Uint8Array | null;
  rejectEncryptedPdf?: boolean;
}

export interface ExtractedSection {
  locator: string;
  text: string;
  truncated?: boolean;
}

export interface ExtractedSource {
  sourceName: string;
  sourceType: AuthoringSourceType;
  sections: ExtractedSection[];
  characterCount: number;
  truncated?: boolean;
  hasTextlessSections?: boolean;
}

function cleanText(value: string, preserveWhitespace = false) {
  const withoutControlCharacters = [...value]
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join("");
  if (preserveWhitespace) return withoutControlCharacters;
  return withoutControlCharacters
    .replace(/[ \t]+/g, " ")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .trim();
}

export function clipSourceText(text: string, maximum: number) {
  const prefix = text.slice(0, maximum).replace(/[\uD800-\uDBFF]$/u, "");
  if (prefix.trim()) return prefix;
  return text
    .trimStart()
    .slice(0, maximum)
    .replace(/[\uD800-\uDBFF]$/u, "");
}

function enforceTextLimit(sections: ExtractedSection[], preserveWhitespace: boolean) {
  let remaining = MAX_EXTRACTED_CHARACTERS;
  const limited: ExtractedSection[] = [];
  let truncated = false;
  let hasTextlessSections = false;
  for (const section of sections) {
    const text = cleanText(section.text, preserveWhitespace);
    if (!text.trim()) {
      hasTextlessSections = true;
      continue;
    }
    if (text.length > remaining) {
      const excerpt = clipSourceText(text, remaining);
      if (excerpt.trim())
        limited.push({ locator: section.locator, text: excerpt, truncated: true });
      remaining -= excerpt.length;
      truncated = true;
      break;
    }
    limited.push({ locator: section.locator, text });
    remaining -= text.length;
  }
  if (!limited.length)
    throw new SourceExtractionError("empty", "No readable source text was found");
  return {
    sections: limited,
    characterCount: MAX_EXTRACTED_CHARACTERS - remaining,
    truncated,
    ...(hasTextlessSections ? { hasTextlessSections } : {}),
  };
}

function safeArchivePath(path: string) {
  if (
    !path ||
    path.includes("\\") ||
    path.includes("\0") ||
    path.startsWith("/") ||
    /^[A-Za-z]:/.test(path) ||
    path.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new Error(`Unsafe document archive path: ${path || "(empty)"}`);
  }
}

async function readStream(stream: NodeJS.ReadableStream, maximum: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const raw of stream) {
    const chunk = Buffer.isBuffer(raw)
      ? raw
      : typeof raw === "string"
        ? Buffer.from(raw)
        : Buffer.from(raw as Uint8Array);
    size += chunk.length;
    if (size > maximum) throw new Error("Document archive entry is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readOfficeXml<T>(
  buffer: Buffer,
  readParts: (getXml: (path: string) => Promise<Buffer | undefined>) => Promise<T>,
) {
  if (buffer.length > MAX_SOURCE_BYTES) throw new Error("Source file exceeds the 6 MB limit");
  if (buffer.subarray(0, 2).toString("binary") !== "PK") {
    throw new Error("DOCX and PPTX sources must be ZIP-based Office files");
  }
  const archive = await yauzl.fromBufferPromise(buffer, {
    autoClose: false,
    decodeStrings: true,
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  });
  if (archive.entryCount > MAX_ENTRIES) {
    archive.close();
    throw new Error(`Document contains more than ${MAX_ENTRIES} archive entries`);
  }
  const entries = new Map<string, yauzl.Entry>();
  let total = 0;
  try {
    for await (const entry of archive.eachEntry()) {
      safeArchivePath(entry.fileName);
      if (entry.fileName.endsWith("/")) continue;
      if (entry.isEncrypted()) {
        throw new SourceExtractionError(
          "encrypted",
          "Encrypted or unsupported Office documents cannot be extracted",
        );
      }
      if (!entry.canDecodeFileData()) {
        throw new Error("Encrypted or unsupported Office documents cannot be extracted");
      }
      total += entry.uncompressedSize;
      if (total > MAX_EXPANDED_BYTES) throw new Error("Expanded document exceeds 30 MB");
      if (
        entry.uncompressedSize > 0 &&
        (entry.compressedSize === 0 ||
          entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO)
      ) {
        throw new Error(`Suspicious compression ratio in ${entry.fileName}`);
      }
      // OPC part names are case-insensitive.
      const key = entry.fileName.toLowerCase();
      if (entries.has(key)) throw new Error(`Duplicate Office package part: ${entry.fileName}`);
      entries.set(key, entry);
    }
    return await readParts(async (path) => {
      const entry = entries.get(path.toLowerCase());
      if (!entry) return undefined;
      if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
        throw new Error(`Document XML entry is too large: ${entry.fileName}`);
      }
      return readStream(await archive.openReadStreamPromise(entry), MAX_ENTRY_BYTES);
    });
  } finally {
    if (archive.isOpen) archive.close();
  }
}

const TRANSITIONAL = "http://schemas.openxmlformats.org";
const STRICT = "http://purl.oclc.org/ooxml";
const RELATIONSHIP_TYPES = new Set([
  `${TRANSITIONAL}/officeDocument/2006/relationships/slide`,
  `${STRICT}/officeDocument/relationships/slide`,
]);
const OFFICE_NAMESPACES = new Map([
  [`${TRANSITIONAL}/wordprocessingml/2006/main`, "word"],
  [`${STRICT}/wordprocessingml/main`, "word"],
  [`${TRANSITIONAL}/drawingml/2006/main`, "drawing"],
  [`${STRICT}/drawingml/main`, "drawing"],
  [`${TRANSITIONAL}/presentationml/2006/main`, "presentation"],
  [`${STRICT}/presentationml/main`, "presentation"],
  [`${TRANSITIONAL}/officeDocument/2006/relationships`, "officeRelationships"],
  [`${STRICT}/officeDocument/relationships`, "officeRelationships"],
  [`${TRANSITIONAL}/package/2006/relationships`, "packageRelationships"],
]);

type OfficeXmlNode = Record<string, unknown>;
type OfficeElement = {
  name: string;
  namespace: string | undefined;
  prefixes: ReadonlyMap<string, string>;
  content: OfficeXmlNode[];
  attributes: Record<string, string>;
};

const officeParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: true, // fast-xml-parser enables numeric character references with this option.
  maxNestedTags: 100,
});

function qualifiedName(tag: string, prefixes: ReadonlyMap<string, string>, element: boolean) {
  const separator = tag.indexOf(":");
  const prefix = separator < 0 ? "" : tag.slice(0, separator);
  const uri = element || prefix ? prefixes.get(prefix) : undefined;
  return { name: tag.slice(separator + 1), namespace: OFFICE_NAMESPACES.get(uri ?? "") };
}

function* officeElements(
  nodes: OfficeXmlNode[],
  inherited: ReadonlyMap<string, string> = new Map(),
): Generator<OfficeElement> {
  for (const node of nodes) {
    const tag = Object.keys(node).find((key) => key !== ":@");
    if (!tag || !Array.isArray(node[tag])) continue;
    const attributes = (node[":@"] ?? {}) as Record<string, string>;
    let declarations: Map<string, string> | undefined;
    for (const [key, uri] of Object.entries(attributes)) {
      if (key === "xmlns" || key.startsWith("xmlns:")) {
        declarations ??= new Map(inherited);
        declarations.set(key === "xmlns" ? "" : key.slice(6), uri);
      }
    }
    const prefixes = declarations ?? inherited;
    yield { ...qualifiedName(tag, prefixes, true), prefixes, attributes, content: node[tag] };
  }
}

function officeAttribute(element: OfficeElement, name: string, namespace: string) {
  for (const [key, value] of Object.entries(element.attributes)) {
    const attribute = qualifiedName(key, element.prefixes, false);
    if (attribute.name === name && attribute.namespace === namespace) return value;
  }
}

function parseOfficeXml(buffer: Buffer, fileName: string, namespace: string, rootName: string) {
  const bom = buffer.length >= 2 ? buffer.readUInt16BE(0) : 0;
  const encoding = bom === 0xfffe ? "utf-16le" : bom === 0xfeff ? "utf-16be" : "utf-8";
  const source = new TextDecoder(encoding, { fatal: true }).decode(buffer);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
    throw new Error(`${fileName} contains a prohibited XML declaration`);
  }
  const valid = XMLValidator.validate(source);
  if (valid !== true) throw new Error(`${fileName} contains malformed XML`);
  const nodes = officeParser.parse(source) as OfficeXmlNode[];
  const [root, extra] = officeElements(nodes);
  if (!root || extra || root.namespace !== namespace || root.name !== rootName) {
    throw new Error(`${fileName} has an invalid document element`);
  }
  return root;
}

function collectOfficeParagraphs(root: OfficeElement, namespace: "word" | "drawing") {
  const paragraphs: string[][] = [];
  const fields: boolean[] = [];
  let pendingFields = 0;
  const visit = (element: OfficeElement, paragraph?: string[]) => {
    if (element.namespace === namespace) {
      switch (element.name) {
        case "pPr":
        case "rPr":
        case "endParaRPr":
        case "del":
        case "moveFrom":
        case "instrText":
        case "delInstrText":
          return;
        case "fldChar": {
          const type = officeAttribute(element, "fldCharType", "word");
          if (type === "begin") {
            fields.push(false);
            pendingFields += 1;
          } else if (type === "separate" && fields.at(-1) === false) {
            fields[fields.length - 1] = true;
            pendingFields -= 1;
          } else if (type === "end" && fields.pop() === false) {
            pendingFields -= 1;
          }
          return;
        }
        case "p":
          paragraph = [];
          paragraphs.push(paragraph);
          break;
        case "t":
          if (pendingFields === 0) {
            for (const node of element.content) {
              if (typeof node["#text"] === "string") paragraph?.push(node["#text"]);
            }
          }
          return;
        case "br":
        case "cr":
        case "tab":
          if (pendingFields === 0) paragraph?.push(element.name === "tab" ? "\t" : "\n");
          return;
      }
    }
    for (const child of officeElements(element.content, element.prefixes)) {
      visit(child, paragraph);
    }
  };
  visit(root);
  return paragraphs.map((paragraph) => paragraph.join(""));
}

async function extractDocx(buffer: Buffer) {
  return readOfficeXml(buffer, async (getXml) => {
    const path = "word/document.xml";
    const file = await getXml(path);
    if (!file) throw new Error(`DOCX package has no ${path}`);
    const document = parseOfficeXml(file, path, "word", "document");
    const paragraphs = collectOfficeParagraphs(document, "word").filter((text) => text.trim());
    return {
      sections: paragraphs.slice(0, MAX_DOCX_PARAGRAPHS).map((text, index) => ({
        locator: `paragraph ${index + 1}`,
        text,
      })),
      truncated: paragraphs.length > MAX_DOCX_PARAGRAPHS,
    };
  });
}

function pptxSlidePath(target: string) {
  const failure = new Error("Unsafe PPTX slide target");
  if (!target || /^[^/]*:|^\/\/|[\\?#\s\0]|%(?:00|2e|2f|5c)|%(?![0-9a-f]{2})/i.test(target)) {
    throw failure;
  }
  const parts: string[] = target.startsWith("/") ? [] : ["ppt"];
  for (const segment of target.replace(/^\//, "").split("/")) {
    if (!segment) throw failure;
    if (segment === ".") continue;
    if (segment === "..") {
      if (!parts.pop()) throw failure;
    } else parts.push(segment);
  }
  const path = parts.join("/");
  safeArchivePath(path);
  return path;
}

async function extractPptx(buffer: Buffer) {
  return readOfficeXml(buffer, async (getXml) => {
    const presentationPath = "ppt/presentation.xml";
    const presentationXml = await getXml(presentationPath);
    if (!presentationXml) throw new Error(`PPTX package has no ${presentationPath}`);
    const presentation = parseOfficeXml(
      presentationXml,
      presentationPath,
      "presentation",
      "presentation",
    );
    const slideLists = [...officeElements(presentation.content, presentation.prefixes)].filter(
      ({ name, namespace }) => name === "sldIdLst" && namespace === "presentation",
    );
    if (slideLists.length > 1) throw new Error("PPTX presentation has multiple slide lists");
    const [slideList] = slideLists;
    const slides = slideList ? [...officeElements(slideList.content, slideList.prefixes)] : [];
    if (!slides.length) throw new Error("PPTX package contains no slides");
    if (slides.length > MAX_PAGES)
      throw new Error(`PPTX sources support at most ${MAX_PAGES} slides`);

    const relationshipPath = "ppt/_rels/presentation.xml.rels";
    const relationshipXml = await getXml(relationshipPath);
    if (!relationshipXml) throw new Error(`PPTX package has no ${relationshipPath}`);
    const relationships = parseOfficeXml(
      relationshipXml,
      relationshipPath,
      "packageRelationships",
      "Relationships",
    );
    const relationshipsById = new Map<string, OfficeElement>();
    for (const relationship of officeElements(relationships.content, relationships.prefixes)) {
      const id = relationship.attributes.Id;
      if (
        relationship.namespace !== "packageRelationships" ||
        relationship.name !== "Relationship" ||
        !id ||
        relationshipsById.has(id)
      ) {
        throw new Error("PPTX presentation has invalid relationship metadata");
      }
      relationshipsById.set(id, relationship);
    }

    const paths = new Set<string>();
    const sections: ExtractedSection[] = [];
    for (const [index, slide] of slides.entries()) {
      const id = officeAttribute(slide, "id", "officeRelationships");
      if (slide.namespace !== "presentation" || slide.name !== "sldId" || !id) {
        throw new Error("PPTX presentation has an invalid slide list entry");
      }
      const relationship = relationshipsById.get(id);
      const attributes = relationship?.attributes;
      if (
        !attributes?.Target ||
        !attributes.Type ||
        !RELATIONSHIP_TYPES.has(attributes.Type) ||
        (attributes.TargetMode !== undefined && attributes.TargetMode !== "Internal")
      ) {
        throw new Error(`PPTX slide has an invalid internal relationship: ${id}`);
      }
      const path = pptxSlidePath(attributes.Target);
      if (paths.has(path.toLowerCase()))
        throw new Error(`PPTX slide part is referenced twice: ${path}`);
      paths.add(path.toLowerCase());
      const file = await getXml(path);
      if (!file) throw new Error(`PPTX package has no slide part: ${path}`);
      const slideDocument = parseOfficeXml(file, path, "presentation", "sld");
      sections.push({
        locator: `slide ${index + 1}`,
        text: collectOfficeParagraphs(slideDocument, "drawing").join("\n"),
      });
    }
    return sections;
  });
}

async function extractPdf(buffer: Buffer, rejectEncrypted: boolean) {
  if (buffer.length > MAX_SOURCE_BYTES) throw new Error("Source file exceeds the 6 MB limit");
  if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("PDF source does not have a valid PDF signature");
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    stopAtErrors: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    if (rejectEncrypted) {
      const { info } = await document.getMetadata();
      if ((info as { EncryptFilterName?: unknown }).EncryptFilterName) {
        throw new SourceExtractionError("encrypted", "Encrypted PDFs cannot be extracted");
      }
    }
    if (document.numPages > MAX_PAGES) {
      throw new Error(`PDF sources support at most ${MAX_PAGES} pages`);
    }
    const sections: ExtractedSection[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const text = await page.getTextContent();
      const content = text.items
        .flatMap((item) => ("str" in item && typeof item.str === "string" ? [item.str] : []))
        .join(" ");
      sections.push({ locator: `page ${pageNumber}`, text: content });
      page.cleanup();
    }
    return sections;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") {
      throw new SourceExtractionError("encrypted", error.message);
    }
    throw error;
  } finally {
    await task.destroy();
  }
}

function extractPastedText(text: string) {
  const paragraphs = cleanText(text)
    .split(/\n{2,}/)
    .map((paragraph) => cleanText(paragraph))
    .filter(Boolean);
  return (paragraphs.length ? paragraphs : [cleanText(text)]).map((paragraph, index) => ({
    locator: `paragraph ${index + 1}`,
    text: paragraph,
  }));
}

export async function extractSource(input: SourceExtractionInput): Promise<ExtractedSource> {
  let sections: ExtractedSection[];
  let truncated = false;
  if (input.sourceType === "pasted_text") {
    if (!input.sourceText) throw new Error("Pasted source text is missing");
    sections = extractPastedText(input.sourceText);
  } else {
    if (!input.sourceBlob) throw new Error("Uploaded source file is missing");
    const buffer = Buffer.from(input.sourceBlob);
    if (input.sourceType === "docx") {
      ({ sections, truncated } = await extractDocx(buffer));
    } else {
      sections =
        input.sourceType === "pdf"
          ? await extractPdf(buffer, input.rejectEncryptedPdf === true)
          : await extractPptx(buffer);
    }
  }
  const limited = enforceTextLimit(
    sections,
    input.sourceType === "docx" || input.sourceType === "pptx",
  );
  return {
    sourceName: input.sourceName,
    sourceType: input.sourceType,
    ...limited,
    truncated: truncated || limited.truncated,
  };
}

export async function extractSourceIsolated(
  input: SourceExtractionInput,
  timeoutMs: number,
): Promise<ExtractedSource> {
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const worker = new Worker(new URL(`./source-extraction-worker.${extension}`, import.meta.url), {
    workerData: input,
    execArgv: extension === "ts" ? process.execArgv : [],
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 },
  });
  return new Promise<ExtractedSource>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback();
    };
    const timeout = setTimeout(() => {
      void worker.terminate();
      finish(() => reject(new Error("Source extraction exceeded its time limit")));
    }, timeoutMs);
    worker.once(
      "message",
      (message: { result?: ExtractedSource; error?: string; code?: SourceExtractionFailure }) => {
        void worker.terminate();
        finish(() => {
          if (message.result) resolve(message.result);
          else if (message.code)
            reject(
              new SourceExtractionError(message.code, message.error ?? "Source extraction failed"),
            );
          else reject(new Error(message.error ?? "Source extraction failed"));
        });
      },
    );
    worker.once("error", (error) => {
      finish(() => reject(error));
    });
    worker.once("exit", (code) => {
      if (code !== 0) {
        finish(() => reject(new Error(`Source extraction worker exited with code ${code}`)));
      }
    });
  });
}
