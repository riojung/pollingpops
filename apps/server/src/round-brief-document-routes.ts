import type { FastifyInstance, FastifyReply } from "fastify";
import {
  RoundBriefDocumentRequestSchema,
  RoundBriefDocumentSchema,
  roundBriefExcerptLimits,
} from "@openround/contracts";
import { PlatformError, type CreatorContext, type Repository } from "@openround/db";
import type { AuthService } from "./auth.js";
import type { SessionCache } from "./cache.js";
import type { AppConfig } from "./config.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";
import type { MalwareScanner } from "./malware-scanner.js";
import {
  clipSourceText,
  extractSourceIsolated,
  SourceExtractionError,
} from "./source-extraction.js";
import { decodeDocumentUpload, scanDocumentUpload, SourceUploadError } from "./source-upload.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

const DOCUMENT_BODY_LIMIT = 8_100_000;
const MAX_CONCURRENT_INSPECTIONS = 2;
const INVALID_DOCUMENT = "Upload a valid PDF, DOCX, or PPTX file up to 6 MB";

function documentError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

function encryptedDocument(reply: FastifyReply) {
  return documentError(
    reply,
    422,
    "ROUND_BRIEF_DOCUMENT_ENCRYPTED",
    "Upload an unlocked copy of the document or paste its text",
  );
}

export function registerRoundBriefDocumentRoutes(
  app: FastifyInstance,
  {
    repository,
    auth,
    config,
    scanner,
    consumeRateLimitBudget,
  }: {
    repository: Repository;
    auth: AuthService;
    config: AppConfig;
    scanner: MalwareScanner | null;
    consumeRateLimitBudget: SessionCache["consumeRateLimitBudget"];
  },
) {
  let activeInspections = 0;
  const limitDocumentUpload = app.rateLimit({ max: 10, timeWindow: "5 minutes" });
  const authorize = async (
    creator: CreatorContext,
    expected: { actorId: string; workspaceId: string },
  ) => {
    if (creator.role !== "owner" && creator.role !== "editor")
      throw new PlatformError("FORBIDDEN", "Your workspace role does not allow this action");
    if (expected.actorId !== creator.userId || expected.workspaceId !== creator.workspaceId)
      throw new PlatformError("CONFLICT", "The signed-in account or active workspace changed");
    if (await workspaceOrganizationRestricted(repository, creator.workspaceId))
      throw new PlatformError("FORBIDDEN", "Document inspection is unavailable for this workspace");
    // The Round builder policy includes the UX beta dependency.
    if (!(await workspaceFeatureEnabled(repository, config, creator.workspaceId, "builderV2")))
      throw new PlatformError("NOT_FOUND", "Round brief document inspection is unavailable");
  };

  app.post(
    "/v1/authoring/round-brief/document",
    {
      bodyLimit: DOCUMENT_BODY_LIMIT,
      config: { rateLimit: false },
      onRequest: [
        async (_request, reply) => {
          reply.header("cache-control", "private, no-store");
        },
        limitDocumentUpload,
      ],
      errorHandler: (error, _request, reply) => {
        if (error.statusCode === 400 || error.statusCode === 415) {
          return documentError(reply, 400, "VALIDATION_ERROR", INVALID_DOCUMENT);
        }
        throw error;
      },
    },
    async (request, reply) => {
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      const parsed = RoundBriefDocumentRequestSchema.safeParse(request.body);
      if (!parsed.success) return documentError(reply, 400, "VALIDATION_ERROR", INVALID_DOCUMENT);
      const input = parsed.data;
      await authorize(creator, input);

      if (activeInspections >= MAX_CONCURRENT_INSPECTIONS) {
        reply.header("retry-after", "5");
        return documentError(
          reply,
          429,
          "ROUND_BRIEF_DOCUMENT_BUSY",
          "Document inspection is busy. Wait a moment and try again",
        );
      }
      activeInspections += 1;
      try {
        const budget = await consumeRateLimitBudget(
          `round-brief-document:${creator.userId}`,
          10,
          5 * 60_000,
        );
        if (!budget.allowed) {
          reply.header("retry-after", String(budget.retryAfterSeconds));
          return documentError(
            reply,
            429,
            "ROUND_BRIEF_DOCUMENT_BUSY",
            "Too many document inspections. Wait before trying again",
          );
        }

        let document: ReturnType<typeof decodeDocumentUpload>;
        try {
          document = decodeDocumentUpload(input, { recognizeEncryptedOffice: true });
          await scanDocumentUpload(scanner, document.bytes);
        } catch (error) {
          if (!(error instanceof SourceUploadError)) throw error;
          if (error.code === "scan_unavailable")
            return documentError(
              reply,
              503,
              "ROUND_BRIEF_DOCUMENT_SCAN_UNAVAILABLE",
              error.message,
            );
          if (error.code === "rejected")
            return documentError(reply, 422, "ROUND_BRIEF_DOCUMENT_REJECTED", error.message);
          return documentError(reply, 400, "VALIDATION_ERROR", error.message);
        }

        if (document.encryptedOffice) return encryptedDocument(reply);
        let source;
        try {
          source = await extractSourceIsolated(
            {
              sourceType: input.sourceType,
              sourceName: input.sourceName,
              sourceText: null,
              sourceBlob: document.bytes,
              rejectEncryptedPdf: true,
            },
            config.AUTHORING_EXTRACTION_TIMEOUT_MS,
          );
        } catch (error) {
          if (error instanceof SourceExtractionError) {
            if (error.code === "encrypted") return encryptedDocument(reply);
            return documentError(
              reply,
              422,
              "ROUND_BRIEF_DOCUMENT_EMPTY",
              "No readable text was found. Upload a text-based copy or paste the text",
            );
          }
          return documentError(
            reply,
            422,
            "ROUND_BRIEF_DOCUMENT_UNREADABLE",
            "The document could not be read. Try a fresh export or paste its text",
          );
        }

        const currentCreator = await auth.requireCreator(request, reply);
        if (!currentCreator) return;
        await authorize(currentCreator, input);
        const sections = source.sections
          .slice(0, roundBriefExcerptLimits.sections)
          .map((section, index) => {
            const text = clipSourceText(section.text, roundBriefExcerptLimits.sectionCharacters);
            return {
              id: `${input.sourceType}-${index + 1}`,
              locator: section.locator,
              text,
              truncated: section.truncated === true || text.length < section.text.length,
            };
          });
        return RoundBriefDocumentSchema.parse({
          sourceType: input.sourceType,
          sourceName: input.sourceName,
          sections,
          truncated:
            source.truncated === true ||
            source.hasTextlessSections === true ||
            sections.length < source.sections.length ||
            sections.some((section) => section.truncated),
        });
      } finally {
        activeInspections -= 1;
      }
    },
  );
}
