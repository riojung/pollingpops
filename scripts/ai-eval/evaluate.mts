import { createHash } from "node:crypto";
import {
  AuthoringAiProviderError,
  requestAuthoringAiOutput,
} from "../../apps/server/src/authoring-ai-transport.js";
import {
  OpenAiCompatibleAuthoringAssistant,
  validateAuthoringOutput,
} from "../../apps/server/src/authoring-assistant.js";
import { ConfigSchema } from "../../apps/server/src/config.js";
import {
  InvalidStructuredOutlineCompletion,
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
import { bindRoundSummaryEvidence } from "../../apps/server/src/round-summary-assistance-binding.js";
import {
  materializeRoundSummaryDraft,
  RoundSummaryUnsupportedEvidenceError,
  roundSummaryAssistanceSystemPrompt,
  roundSummarySelectionResponseSchema,
} from "../../apps/server/src/round-summary-assistance-draft.js";
import { selectRoundSummaryEvidence } from "../../apps/server/src/round-summary-assistance-evidence.js";
import {
  configuredRoundSummaryProvider,
  generateRoundSummarySelection,
} from "../../apps/server/src/round-summary-generation.js";
import { extractSource } from "../../apps/server/src/source-extraction.js";
import {
  RoundBriefPromptSchema,
  RoundBriefSchema,
  type SupportedLocale,
} from "../../packages/contracts/src/index.js";
import {
  fingerprintAuthoringAiProvider,
  localOllamaLoopbackEndpoint,
  localOllamaModel,
  localOllamaNativeEndpoint,
  localOllamaProvider,
  type AuthoringAiProviderProfile,
} from "../../packages/control-plane/src/index.js";
import type { EvaluationFixture } from "./fixtures.mjs";
import { imageOnlyPdf } from "./scanned-fixture.mjs";

const endpoint = localOllamaLoopbackEndpoint;
export const ollamaOrigin = new URL(endpoint).origin;
const provider = localOllamaProvider;
const finishReasons = ["stop", "length", "content_filter", "tool_calls", "function_call"];

type Failure = "extraction" | "transport" | "schema" | "unsupported_claims" | "policy_availability";
type Outcome = "valid" | "expected_rejection" | Failure;
type Stage = "extraction" | "generation" | "validation";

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

export function roundBriefSystemPrompt(language: SupportedLocale) {
  return [
    "Draft a brief for a facilitator to review before creating a Polling Pops Round.",
    "Return a JSON object with exactly these keys: title, audience, durationMinutes, language, style, objective, assumptions.",
    "Keep title and audience brief. Use a whole number for durationMinutes and honour any duration limit.",
    `Use the exact language code ${language} and write the brief in that locale. If language was omitted from the request, make "Language defaults to ${language}." the first assumption.`,
    "Use the requester's tone and approach words in style. In objective, describe what the audience will do and retain any explicit constraints or exclusions.",
    "Use one to five short assumptions about unspecified details. Omit any requirement the requester already provided, including their exclusions.",
    "Check that every explicit requirement is reflected in the brief. Omit facts, questions, answers, sources, and citations.",
  ].join(" ");
}

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function nativeRoundSummaryProvider(model: string) {
  // Keep fixture configuration isolated from the workspace deployment and its credentials.
  const profile = {
    schemaVersion: 1,
    id: "synthetic-round-summary-preflight",
    revision: 1,
    adapter: "openai_compatible",
    endpoint,
    provider,
    model,
    modelVersion: "synthetic-preflight",
    processingRegion: "same-host",
    storageRegion: "same-host",
    dataClass: "approved_report_aggregates",
    structuredOutput: true,
    operations: ["round_summary"],
    status: "active",
  } satisfies AuthoringAiProviderProfile;
  return configuredRoundSummaryProvider(
    ConfigSchema.parse({
      NODE_ENV: "test",
      OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
      AUTHORING_AI_MODE: "openai_compatible",
      AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: JSON.stringify(profile),
      ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: fingerprintAuthoringAiProvider(profile),
    }),
  );
}

async function readResponseMetadata(
  response: Response,
  request: RequestObservation,
): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2_000_000) return;
      chunks.push(Buffer.from(value));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      choices?: Array<{ finish_reason?: unknown }>;
      prompt_eval_count?: unknown;
      eval_count?: unknown;
      done_reason?: unknown;
    };
    const promptTokens = body.usage?.prompt_tokens ?? body.prompt_eval_count;
    const completionTokens = body.usage?.completion_tokens ?? body.eval_count;
    if (isTokenCount(promptTokens) && isTokenCount(completionTokens)) {
      request.usage = { promptTokens, completionTokens };
    }
    const finishReason = body.choices?.[0]?.finish_reason ?? body.done_reason;
    if (typeof finishReason === "string" && finishReasons.includes(finishReason)) {
      request.finishReason = finishReason;
    }
  } catch {
    // The production adapter determines whether the body is usable.
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function failureOutcome(error: unknown, stage: Stage, status: number | null): Failure {
  if (stage === "extraction") return "extraction";
  if (status === 401 || status === 403 || status === 404 || status === 429) {
    return "policy_availability";
  }
  if (stage === "validation") {
    if (error instanceof RoundSummaryUnsupportedEvidenceError) return "unsupported_claims";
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
  if (error instanceof AuthoringAiProviderError) {
    switch (error.failure) {
      case "rate_limited":
        return "policy_availability";
      case "invalid_response":
        return "schema";
      case "timed_out":
      case "provider_unavailable":
        return "transport";
    }
  }
  if (status !== null && status >= 200 && status < 300) return "schema";
  return "transport";
}

/** Run serially inside the CLI. The scoped fetch records metadata at the transport boundary. */
export async function evaluateFixture(
  fixture: EvaluationFixture,
  model: string,
  transport: typeof fetch = globalThis.fetch,
  { nativeRoundSummary = false }: { nativeRoundSummary?: boolean } = {},
) {
  const started = performance.now();
  const fixtureId = fixture.id;
  const useNativeOllama = nativeRoundSummary && fixture.operation === "round_summary";
  const args = [endpoint, undefined, model, provider] as const;
  const responseFormat = model === localOllamaModel ? "json_schema" : "json_object";
  const structuredArgs = [...args, undefined, responseFormat] as const;
  const identity = { model, provider, generatedAt: new Date() };
  const savedFetch = globalThis.fetch;
  const requests: RequestObservation[] = [];
  let metadataRead: Promise<void> | undefined;
  let stage: Stage = "generation";
  let raw: unknown;
  let artifact: unknown;
  let failure: { error: unknown } | undefined;
  let evidenceWithheld = false;
  let elapsedMs: number;
  let extraction: { characters: number; sections: number; truncated: boolean } | undefined;

  globalThis.fetch = async (input, init) => {
    const expectedEndpoint = useNativeOllama ? localOllamaNativeEndpoint : endpoint;
    if (String(input) !== expectedEndpoint || init?.method !== "POST") {
      throw new Error("Evaluation only sends generation requests to local Ollama");
    }
    const body = typeof init.body === "string" ? init.body : "";
    const settings = JSON.parse(body) as {
      reasoning_effort?: string;
      max_tokens?: number;
      temperature?: number;
      response_format?: { type?: string };
      think?: boolean;
      format?: object;
      options?: { num_predict?: number; temperature?: number };
    };
    const request: RequestObservation = {
      timeToHeadersMs: null,
      status: null,
      requestBytes: Buffer.byteLength(body),
      reasoningEffort: settings.think === false ? "none" : (settings.reasoning_effort ?? null),
      maxTokens: settings.options?.num_predict ?? settings.max_tokens ?? null,
      temperature: settings.options?.temperature ?? settings.temperature ?? null,
      responseFormat: settings.format ? "json_schema" : (settings.response_format?.type ?? null),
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
      case "round_brief": {
        raw = await requestAuthoringAiOutput({
          // Reuse the bounded text transport for this synthetic check.
          operation: "presentation_text",
          endpoint,
          apiKey: undefined,
          modelName: model,
          providerName: provider,
          messages: [
            { role: "system", content: roundBriefSystemPrompt(fixture.language) },
            { role: "user", content: RoundBriefPromptSchema.parse(fixture.prompt) },
          ],
        });
        stage = "validation";
        const brief = RoundBriefSchema.parse(raw);
        if (brief.language !== fixture.language) throw new Error("Unexpected Round brief language");
        artifact = brief;
        break;
      }
      case "round_summary": {
        const evidence = selectRoundSummaryEvidence(fixture.summary, fixture.approvedIds);
        if (evidence.length === 0) {
          stage = "validation";
          evidenceWithheld = true;
          break;
        }
        const approved = bindRoundSummaryEvidence(
          {
            kind: "synthetic_fixture",
            fixtureId,
            fixtureRevision: sha256(JSON.stringify(fixture.summary)),
          },
          evidence,
        );
        let selection: unknown;
        if (useNativeOllama) {
          const summaryProvider = nativeRoundSummaryProvider(model);
          if (!summaryProvider) throw new AuthoringAiProviderError("provider_unavailable", false);
          selection = await generateRoundSummarySelection(approved, summaryProvider, () => {});
        } else {
          selection = await requestAuthoringAiOutput({
            operation: "presentation_text",
            endpoint,
            apiKey: undefined,
            modelName: model,
            providerName: provider,
            messages: [
              { role: "system", content: roundSummaryAssistanceSystemPrompt },
              { role: "user", content: JSON.stringify({ evidence: approved.evidence }) },
            ],
            responseSchema: roundSummarySelectionResponseSchema(approved.evidence),
          });
        }
        stage = "validation";
        artifact = materializeRoundSummaryDraft(selection, approved);
        break;
      }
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
        raw = await new OpenAiCompatibleAuthoringAssistant(
          ...structuredArgs,
          fixture.checkpointRecheckTrial,
        ).generate(source, undefined, fixture.outputLocale);
        stage = "validation";
        artifact = validateAuthoringOutput({
          raw,
          source,
          sourceDigest: sha256(fixture.source.text),
          outputLocale: fixture.outputLocale,
          ...identity,
        });
        break;
      }
      case "presentation_outline": {
        const { sourceName, outline, slideCount, outputLanguage } = fixture;
        const input = { sourceName, outline, slideCount, outputLanguage };
        raw = await new OpenAiCompatiblePresentationAssistanceProvider(...structuredArgs).generate(
          input,
        );
        stage = "validation";
        artifact = validatePresentationAssistanceOutput({ raw, ...input, ...identity });
        break;
      }
      case "presentation_text": {
        const { text, role, edit, targetLanguage, sourceLanguage } = fixture;
        const input =
          edit === "translate"
            ? { text, role, operation: edit, targetLanguage }
            : { text, role, operation: edit };
        raw = await new OpenAiCompatiblePresentationTextAssistanceProvider(
          ...structuredArgs,
        ).generate(input);
        stage = "validation";
        artifact = validatePresentationTextAssistanceOutput({
          ...identity,
          raw,
          originalText: text,
          blockId: "10000000-0000-4000-8000-000000000001",
          nodeId: "evaluation-source",
          role,
          operation: edit,
          ...(edit === "translate"
            ? { targetLanguage, sourceLanguage: sourceLanguage ?? null }
            : {}),
        });
        break;
      }
      case "presentation_questions": {
        const input = questionSuggestionsProviderInput(fixture.source, fixture.outputLanguage);
        raw = await new OpenAiCompatiblePresentationQuestionSuggestionsProvider(
          ...structuredArgs,
        ).generate(input);
        stage = "validation";
        artifact = validatePresentationQuestionSuggestionsOutput({
          ...identity,
          raw,
          source: fixture.source,
          outputLanguage: input.outputLanguage,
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

  await metadataRead;
  let outcome: Outcome = evidenceWithheld ? "expected_rejection" : "valid";
  let errorDetail: { name: string; message: string } | undefined;
  if (failure) {
    const { error } = failure;
    if (fixture.operation === "round_summary") {
      // Preserve error classification without storing unvalidated model text in the packet.
      errorDetail = { name: "Error", message: "Round summary could not be prepared." };
    } else {
      errorDetail =
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { name: "Error", message: String(error) };
    }
    outcome =
      fixture.operation === "round" &&
      fixture.source.sourceType === "pdf" &&
      stage === "extraction" &&
      requests.length === 0 &&
      errorDetail.message === "No readable source text was found"
        ? "expected_rejection"
        : failureOutcome(error, stage, requests.at(-1)?.status ?? null);
  }
  return {
    summary: {
      id: fixtureId,
      operation: fixture.operation,
      tags: fixture.tags,
      outcome,
      stage,
      elapsedMs,
      extraction,
      requests,
    },
    review: {
      fixture:
        fixture.operation === "round_summary"
          ? {
              id: fixtureId,
              operation: fixture.operation,
              tags: fixture.tags,
              reviewFocus: fixture.reviewFocus,
            }
          : fixture,
      error: errorDetail,
      raw: raw instanceof InvalidStructuredOutlineCompletion ? raw.completion : raw,
      artifact,
    },
  };
}
