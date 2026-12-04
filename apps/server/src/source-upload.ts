import { roundBriefExcerptLimits, type CreateAuthoringJob } from "@openround/contracts";
import type { MalwareScanner } from "./malware-scanner.js";

type DocumentUpload = Extract<CreateAuthoringJob, { data: string }>;

export class SourceUploadError extends Error {
  constructor(
    public readonly code: "invalid" | "scan_unavailable" | "rejected",
    message: string,
  ) {
    super(message);
    this.name = "SourceUploadError";
  }
}

export function decodeDocumentUpload(
  { data, sourceType }: Pick<DocumentUpload, "data" | "sourceType">,
  { recognizeEncryptedOffice = false } = {},
) {
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new SourceUploadError("invalid", "Uploaded source is not valid base64 data");
  }
  const bytes = Buffer.from(data, "base64");
  if (!bytes.length || bytes.length > roundBriefExcerptLimits.documentBytes) {
    throw new SourceUploadError("invalid", "Uploaded source must be 6 MB or smaller");
  }
  // Password-protected modern Office files wrap the ZIP package in a compound file.
  // Recognize the two stream names only to give a safe recovery message after scanning.
  const encryptedOffice =
    recognizeEncryptedOffice &&
    sourceType !== "pdf" &&
    bytes.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1" &&
    bytes.includes(Buffer.from("EncryptionInfo\0", "utf16le")) &&
    bytes.includes(Buffer.from("EncryptedPackage\0", "utf16le"));
  const signature = sourceType === "pdf" ? "%PDF-" : "PK";
  if (!encryptedOffice && bytes.subarray(0, signature.length).toString("binary") !== signature) {
    throw new SourceUploadError(
      "invalid",
      `Uploaded content does not match the ${sourceType.toUpperCase()} file type`,
    );
  }
  return { bytes, encryptedOffice };
}

export async function scanDocumentUpload(scanner: MalwareScanner | null, bytes: Buffer) {
  if (!scanner) {
    throw new SourceUploadError(
      "scan_unavailable",
      "File-based authoring requires malware scanning on this deployment",
    );
  }
  let scan: Awaited<ReturnType<MalwareScanner["scan"]>>;
  try {
    scan = await scanner.scan(bytes);
  } catch {
    throw new SourceUploadError(
      "scan_unavailable",
      "The source security scan is temporarily unavailable",
    );
  }
  if (!scan.clean)
    throw new SourceUploadError("rejected", "The uploaded source did not pass the security scan");
}
