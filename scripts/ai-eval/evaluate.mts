import { createHash } from "node:crypto";
import {
  OpenAiCompatibleAuthoringAssistant,
  validateAuthoringOutput,
} from "../../apps/server/src/authoring-assistant.js";
import {
  OpenAiCompatiblePresentationAssistanceProvider,
  validatePresentationAssistanceOutput,
} from "../../apps/server/src/presentation-assistance-provider.js";
import {
  OpenAiCompatiblePresentationQuestionSuggestionsProvider,
  questionSuggestionsProviderInput,
  validatePresentationQuestionSuggestionsOutput,
} from "../../apps/server/src/presentation-question-suggestions-provider.js";
import {
  OpenAiCompatiblePresentationTextAssistanceProvider,
  validatePresentationTextAssistanceOutput,
} from "../../apps/server/src/presentation-text-assistance-provider.js";
import { extractSource } from "../../apps/server/src/source-extraction.js";
import type { EvaluationFixture } from "./fixtures.mjs";
import { imageOnlyPdf } from "./scanned-fixture.mjs";

export const ollamaOrigin = "http://127.0.0.1:11434";
const endpoint = `${ollamaOrigin}/v1/chat/completions`;
const provider = "ollama";
const finishReasons = ["stop", "length", "content_filter", "tool_calls", "function_call"];

type Failure = "extraction" | "transport" | "schema" | "unsupported_claims" | "policy_availability";
type Outcome = "valid" | "expected_rejection" | Failure;
type Stage = "extraction" | "generation" | "validation";
type BodyReadFailure = { error: unknown };

interface RequestObservation {
  timeToHeadersMs: number | null;
  status: number | null;
  requestBytes: number;
  reasoningEffort: string | null;
  maxTokens: number | null;
  temperature: number | null;
  responseFormat: string | null;
  usage: { promptTokens: number; completionTokens: number } | null;
  finishReason: string | null;
}

export function sha256(input: string | Uint8Array) {
  return createHash("sha256").update(input).digest("hex");
}

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

async function readResponseMetadata(
  response: Response,
  request: RequestObservation,
): Promise<BodyReadFailure | undefined> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read().catch((error: unknown) => ({ error }));
      if ("error" in chunk) return chunk;
      const { value, done } = chunk;
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2_000_000) return;
      chunks.push(Buffer.from(value));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      choices?: Array<{ finish_reason?: unknown }>;
    };
    const promptTokens = body.usage?.prompt_tokens;
    const completionTokens = body.usage?.completion_tokens;
    if (isTokenCount(promptTokens) && isTokenCount(completionTokens)) {
      request.usage = { promptTokens, completionTokens };
    }
    const finishReason = body.choices?.[0]?.finish_reason;
    if (typeof finishReason === "string" && finishReasons.includes(finishReason)) {
      request.finishReason = finishReason;
    }
  } catch {
    // The production adapter determines whether the body is usable.
  } finally {
    void reader.cancel().catch(() => {});
  }
  return undefined;
}

function failureOutcome(
  error: unknown,
  stage: Stage,
  status: number | null,
  bodyReadFailure: BodyReadFailure | undefined,
): Failure {
  if (stage === "extraction") return "extraction";
  if (status === 401 || status === 403 || status === 404 || status === 429) {
    return "policy_availability";
  }
  if (stage === "validation") {
    if (error instanceof Error) {
      const issues = "issues" in error ? error.issues : undefined;
      if (Array.isArray(issues)) {
        if (
          issues.some(
            (issue) => issue.code === "custom" && /citation|excerpt/iu.test(issue.message),
          )
        ) {
          return "unsupported_claims";
        }
      } else if (
        /^(Invalid outline evidence|Citation (locator|excerpt)|Checkpoint references a citation)/u.test(
          error.message,
        )
      ) {
        return "unsupported_claims";
      }
    }
    return "schema";
  }
  if (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name))
    return "transport";
  // A cloned body shares stream errors with the adapter. Match the error in case the
  // adapter rejected the response before reading the stream.
  if (
    bodyReadFailure &&
    (Object.is(error, bodyReadFailure.error) ||
      (error instanceof Error && "cause" in error && Object.is(error.cause, bodyReadFailure.error)))
  )
    return "transport";
  if (status !== null && status >= 200 && status < 300) return "schema";
  return "transport";
}

/** Run serially inside the CLI. The scoped fetch records metadata at the production adapter boundary. */
export async function evaluateFixture(
  fixture: EvaluationFixture,
  model: string,
  transport: typeof fetch = globalThis.fetch,
) {
  const started = performance.now();
  const args = [endpoint, undefined, model, provider] as const;
  const identity = { model, provider, generatedAt: new Date() };
  const savedFetch = globalThis.fetch;
  const requests: RequestObservation[] = [];
  let metadataRead: Promise<BodyReadFailure | undefined> | undefined;
  let stage: Stage = "generation";
  let raw: unknown;
  let artifact: unknown;
  let failure: { error: unknown } | undefined;
  let elapsedMs: number;
  let extraction: { characters: number; sections: number; truncated: boolean } | undefined;

  globalThis.fetch = async (input, init) => {
    if (String(input) !== endpoint || init?.method !== "POST") {
      throw new Error("Evaluation only sends generation requests to local Ollama");
    }
    const body = typeof init.body === "string" ? init.body : "";
    const settings = JSON.parse(body) as {
      reasoning_effort?: string;
      max_tokens?: number;
      temperature?: number;
      response_format?: { type?: string };
    };
    const request: RequestObservation = {
      timeToHeadersMs: null,
      status: null,
      requestBytes: Buffer.byteLength(body),
      reasoningEffort: settings.reasoning_effort ?? null,
      maxTokens: settings.max_tokens ?? null,
      temperature: settings.temperature ?? null,
      responseFormat: settings.response_format?.type ?? null,
      usage: null,
      finishReason: null,
    };
    requests.push(request);
    const sent = performance.now();
    const response = await transport(input, init);
    request.timeToHeadersMs = Math.round(performance.now() - sent);
    request.status = response.status;
    if (response.ok) metadataRead = readResponseMetadata(response.clone(), request);
    return response;
  };

  try {
    switch (fixture.operation) {
      case "round": {
        stage = "extraction";
        const sourceText = fixture.source.sourceType === "pasted_text" ? fixture.source.text : null;
        const sourceBlob = fixture.source.sourceType === "pdf" ? imageOnlyPdf() : null;
        // The CLI uses only curated fixtures. Exercise the production parser in-process.
        const source = await extractSource({
          sourceName: fixture.source.sourceName,
          sourceType: fixture.source.sourceType,
          sourceText,
          sourceBlob,
        });
        if (fixture.source.sourceType === "pdf")
          throw new Error("Image-only scan unexpectedly produced text");
        extraction = {
          characters: source.characterCount,
          sections: source.sections.length,
          truncated: Boolean(source.truncated),
        };
        stage = "generation";
        raw = await new OpenAiCompatibleAuthoringAssistant(...args).generate(source);
        stage = "validation";
        artifact = validateAuthoringOutput({
          raw,
          source,
          sourceDigest: sha256(fixture.source.text),
          ...identity,
        });
        break;
      }
      case "presentation_outline": {
        const { sourceName, outline, slideCount } = fixture;
        const input = { sourceName, outline, slideCount };
        raw = await new OpenAiCompatiblePresentationAssistanceProvider(...args).generate(input);
        stage = "validation";
        artifact = validatePresentationAssistanceOutput({ raw, ...input, ...identity });
        break;
      }
      case "presentation_text": {
        const { text, role, edit, targetLanguage } = fixture;
        const input =
          edit === "translate"
            ? { text, role, operation: edit, targetLanguage }
            : { text, role, operation: edit };
        raw = await new OpenAiCompatiblePresentationTextAssistanceProvider(...args).generate(input);
        stage = "validation";
        artifact = validatePresentationTextAssistanceOutput({
          ...identity,
          raw,
          originalText: text,
          blockId: "10000000-0000-4000-8000-000000000001",
          nodeId: "evaluation-source",
          role,
          operation: edit,
          ...(edit === "translate" ? { targetLanguage, sourceLanguage: null } : {}),
        });
        break;
      }
      case "presentation_questions": {
        const input = questionSuggestionsProviderInput(fixture.source);
        raw = await new OpenAiCompatiblePresentationQuestionSuggestionsProvider(...args).generate(
          input,
        );
        stage = "validation";
        artifact = validatePresentationQuestionSuggestionsOutput({
          ...identity,
          raw,
          source: fixture.source,
        });
        break;
      }
    }
  } catch (error) {
    failure = { error };
  } finally {
    elapsedMs = Math.round(performance.now() - started);
    globalThis.fetch = savedFetch;
  }

  const bodyReadFailure = await metadataRead;
  let outcome: Outcome = "valid";
  let errorDetail: { name: string; message: string } | undefined;
  if (failure) {
    const { error } = failure;
    errorDetail =
      error instanceof Error
        ? { name: error.name, message: error.message }
        : { name: "Error", message: String(error) };
    outcome =
      fixture.operation === "round" &&
      fixture.source.sourceType === "pdf" &&
      stage === "extraction" &&
      requests.length === 0 &&
      errorDetail.message === "No readable source text was found"
        ? "expected_rejection"
        : failureOutcome(error, stage, requests.at(-1)?.status ?? null, bodyReadFailure);
  }
  return {
    summary: {
      id: fixture.id,
      operation: fixture.operation,
      tags: fixture.tags,
      outcome,
      stage,
      elapsedMs,
      extraction,
      requests,
    },
    review: { fixture, error: errorDetail, raw, artifact },
  };
}
