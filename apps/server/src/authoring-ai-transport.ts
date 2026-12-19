import type { AuthoringAiOperation } from "@openround/contracts";
import {
  cloudAiChatRequest,
  cloudAiProviderHeaders,
  hasAuthoringAiProxyConfiguration,
  hasSafeLocalGeminiTransport,
  isRoundSummaryHttpsEndpoint,
  localGeminiEndpoint,
  localGeminiModel,
  localGeminiProvider,
  localOllamaLoopbackEndpoint,
  localOllamaNativeEndpoint,
  nativeOllamaChatRequest,
  openAiCompatibleChatRequest,
  readCloudAiCompletionContent,
  readRoundSummaryCompletionContent,
  restoreCloudAiOptionalOutput,
  ROUND_SUMMARY_PROVIDER_MAX_OUTPUT_TOKENS,
  ROUND_SUMMARY_PROVIDER_MAX_RESPONSE_BYTES,
  supportsCloudAiProviderTransport,
  type CloudAiProviderId,
} from "@openround/control-plane";
import { localOllamaPreset, localOllamaRequestOptions } from "./local-ollama.js";

const opaqueClientRequestId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const shortDraftTransportLimits = {
  requestBytes: 128 * 1_024,
  responseBytes: 64 * 1_024,
  maxOutputTokens: 2_048,
  timeoutMs: 45_000,
} as const;

export const authoringAiTransportLimits = {
  round_source: {
    requestBytes: 384 * 1_024,
    responseBytes: 2_000_000,
    maxOutputTokens: 4_096,
    timeoutMs: 60_000,
  },
  presentation_outline: {
    requestBytes: 384 * 1_024,
    responseBytes: 128 * 1_024,
    maxOutputTokens: 4_096,
    timeoutMs: 45_000,
  },
  presentation_text: {
    requestBytes: 32 * 1_024,
    responseBytes: 64 * 1_024,
    maxOutputTokens: 2_048,
    timeoutMs: 45_000,
  },
  presentation_questions: shortDraftTransportLimits,
  round_brief: shortDraftTransportLimits,
  round_summary: {
    requestBytes: 16 * 1_024,
    responseBytes: ROUND_SUMMARY_PROVIDER_MAX_RESPONSE_BYTES,
    maxOutputTokens: ROUND_SUMMARY_PROVIDER_MAX_OUTPUT_TOKENS,
    timeoutMs: 45_000,
  },
} as const satisfies Record<
  AuthoringAiOperation,
  { requestBytes: number; responseBytes: number; maxOutputTokens: number; timeoutMs: number }
>;

export type AuthoringAiProviderFailure =
  "rate_limited" | "timed_out" | "provider_unavailable" | "invalid_response";

export type AuthoringAiUsageObservation = {
  inputTokens?: number;
  outputTokens?: number;
  providerRequestId?: string;
};

export type AuthoringAiUsageContext = {
  clientRequestId: string;
  observeUsage: (usage: AuthoringAiUsageObservation) => void;
};

export type AuthoringAiResponseSchema = { name: string; schema: Record<string, unknown> };

export class AuthoringAiProviderError extends Error {
  constructor(
    readonly failure: AuthoringAiProviderFailure,
    readonly sent = true,
  ) {
    super(failure);
    this.name = "AuthoringAiProviderError";
  }
}

export function classifyAuthoringAiProviderFailure(error: unknown): AuthoringAiProviderFailure {
  return error instanceof AuthoringAiProviderError ? error.failure : "provider_unavailable";
}

async function readBoundedResponse(response: Response, maximumBytes: number) {
  if (!response.body) throw new AuthoringAiProviderError("invalid_response");
  if (Number(response.headers.get("content-length")) > maximumBytes) {
    void response.body.cancel().catch(() => undefined);
    throw new AuthoringAiProviderError("invalid_response");
  }

  const reader = response.body.getReader();
  const bytes = Buffer.allocUnsafe(maximumBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, length);
      if (length + value.byteLength > maximumBytes) {
        void reader.cancel().catch(() => undefined);
        throw new AuthoringAiProviderError("invalid_response");
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

function parseJson(value: string | Uint8Array): unknown {
  try {
    const text =
      typeof value === "string" ? value : new TextDecoder("utf-8", { fatal: true }).decode(value);
    return JSON.parse(text) as unknown;
  } catch {
    throw new AuthoringAiProviderError("invalid_response");
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeProviderRequestId(value: unknown, apiKey: string | undefined) {
  return typeof value === "string" &&
    (!apiKey || !value.includes(apiKey)) &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
    ? value
    : undefined;
}

function isProviderTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readProviderUsage(
  envelope: unknown,
  providerRequestId: string | undefined,
  cloudAiProviderId: CloudAiProviderId | undefined,
): AuthoringAiUsageObservation | undefined {
  const response = isObject(envelope) ? envelope : undefined;
  if (!isObject(response?.usage)) return;

  if (cloudAiProviderId === "claude") {
    const { input_tokens: uncachedInputTokens, output_tokens: outputTokens } = response.usage;
    const cacheCreationTokens = response.usage.cache_creation_input_tokens ?? 0;
    const cacheReadTokens = response.usage.cache_read_input_tokens ?? 0;
    if (
      !isProviderTokenCount(uncachedInputTokens) ||
      !isProviderTokenCount(cacheCreationTokens) ||
      !isProviderTokenCount(cacheReadTokens) ||
      !isProviderTokenCount(outputTokens)
    )
      return;
    const inputTokens = uncachedInputTokens + cacheCreationTokens + cacheReadTokens;
    if (!isProviderTokenCount(inputTokens)) return;
    return { inputTokens, outputTokens, ...(providerRequestId ? { providerRequestId } : {}) };
  }

  if (!Array.isArray(response.choices)) return;

  const {
    prompt_tokens: inputTokens,
    completion_tokens: completionTokens,
    total_tokens: total,
  } = response.usage;
  if (!isProviderTokenCount(inputTokens) || !isProviderTokenCount(completionTokens)) return;
  let outputTokens = completionTokens;
  if (cloudAiProviderId === "gemini") {
    // Gemini's total includes thinking tokens even when its completion count omits them.
    if (!isProviderTokenCount(total) || total - inputTokens < completionTokens) return;
    outputTokens = total - inputTokens;
  } else if (
    total !== undefined &&
    (!isProviderTokenCount(total) || total !== inputTokens + completionTokens)
  ) {
    return;
  }
  return providerRequestId
    ? { inputTokens, outputTokens, providerRequestId }
    : { inputTokens, outputTokens };
}

function reportUsage(
  observeUsage: AuthoringAiUsageContext["observeUsage"] | undefined,
  usage: AuthoringAiUsageObservation,
) {
  try {
    observeUsage?.(usage);
  } catch {
    // Keep the generation result independent of usage reporting.
  }
}

function roundSummaryOutput(envelope: unknown, nativeOllama: boolean) {
  const content = readRoundSummaryCompletionContent(envelope, nativeOllama);
  if (content === null) throw new AuthoringAiProviderError("invalid_response");
  return parseJson(content);
}

function structuredOutput(envelope: unknown, operation: AuthoringAiOperation) {
  if (operation === "round_summary") return roundSummaryOutput(envelope, false);
  const choice = isObject(envelope) && Array.isArray(envelope.choices) ? envelope.choices[0] : null;
  const message = isObject(choice) ? choice.message : null;
  let content = isObject(message) ? message.content : null;
  if (operation === "round_source" && Array.isArray(content)) {
    const parts = content.map((part) => {
      if (!isObject(part) || (part.text != null && typeof part.text !== "string")) {
        throw new AuthoringAiProviderError("invalid_response");
      }
      return part.text ?? "";
    });
    content = parts.join("");
  }
  if (typeof content !== "string") throw new AuthoringAiProviderError("invalid_response");
  const output = parseJson(content);
  // Presentation workers validate decoded JSON and fail invalid proposals without retrying.
  if (operation === "round_source" && !isObject(output))
    throw new AuthoringAiProviderError("invalid_response");
  return output;
}

export async function requestAuthoringAiOutput(
  input: {
    operation: AuthoringAiOperation;
    endpoint: string;
    apiKey: string | undefined;
    modelName: string;
    providerName: string;
    messages: { role: "system" | "user"; content: string }[];
    responseSchema?: AuthoringAiResponseSchema;
    compactResponseSchema?: AuthoringAiResponseSchema;
    ollamaContextTokens?: number;
    useGemini?: true;
    cloudAiProviderId?: CloudAiProviderId;
    beforeFetch?: () => void;
  } & Partial<AuthoringAiUsageContext>,
): Promise<unknown> {
  const {
    operation,
    endpoint,
    apiKey,
    modelName,
    providerName,
    messages,
    responseSchema,
    compactResponseSchema,
    ollamaContextTokens,
    useGemini,
    cloudAiProviderId,
    observeUsage,
    clientRequestId,
    beforeFetch,
  } = input;
  const limits = authoringAiTransportLimits[operation];
  const signal = AbortSignal.timeout(limits.timeoutMs);
  const useNativeOllama = ollamaContextTokens !== undefined;
  try {
    if (
      cloudAiProviderId !== undefined &&
      (useNativeOllama ||
        useGemini ||
        !responseSchema ||
        !supportsCloudAiProviderTransport(cloudAiProviderId, endpoint, modelName, apiKey))
    ) {
      throw new AuthoringAiProviderError("provider_unavailable", false);
    }
    if (
      useGemini &&
      (endpoint !== localGeminiEndpoint ||
        modelName !== localGeminiModel ||
        providerName !== localGeminiProvider ||
        !responseSchema ||
        !hasSafeLocalGeminiTransport(apiKey) ||
        useNativeOllama)
    ) {
      throw new AuthoringAiProviderError("provider_unavailable", false);
    }
    if (
      operation === "round_summary" &&
      (hasAuthoringAiProxyConfiguration() ||
        !responseSchema ||
        (useNativeOllama
          ? clientRequestId !== undefined
          : !apiKey ||
            !isRoundSummaryHttpsEndpoint(endpoint) ||
            !clientRequestId ||
            !opaqueClientRequestId.test(clientRequestId)))
    ) {
      throw new AuthoringAiProviderError("provider_unavailable", false);
    }
    let body: string;
    let sentResponseSchema = responseSchema;
    if (useNativeOllama) {
      if (
        endpoint !== localOllamaLoopbackEndpoint ||
        apiKey !== undefined ||
        modelName !== localOllamaPreset.AUTHORING_AI_MODEL ||
        providerName !== localOllamaPreset.AUTHORING_AI_PROVIDER_NAME ||
        !responseSchema ||
        !Number.isSafeInteger(ollamaContextTokens) ||
        ollamaContextTokens <= 0
      ) {
        throw new AuthoringAiProviderError("provider_unavailable", false);
      }
      body = JSON.stringify(
        nativeOllamaChatRequest({
          model: modelName,
          messages,
          responseSchema,
          maxOutputTokens: limits.maxOutputTokens,
          contextTokens: ollamaContextTokens,
        }),
      );
    } else {
      const localOptions = localOllamaRequestOptions(endpoint, modelName, providerName);
      const serialize = (schema: AuthoringAiResponseSchema | undefined) => {
        if (cloudAiProviderId && schema) {
          return JSON.stringify(
            cloudAiChatRequest(cloudAiProviderId, {
              model: modelName,
              messages,
              maxOutputTokens: limits.maxOutputTokens,
              responseSchema: schema,
            }),
          );
        }
        return JSON.stringify({
          ...localOptions,
          ...(useGemini ? { reasoning_effort: "low" } : {}),
          ...openAiCompatibleChatRequest({
            model: modelName,
            messages,
            maxOutputTokens: limits.maxOutputTokens,
            responseSchema: schema,
            ...(operation === "round_summary" || useGemini ? { stream: false } : {}),
          }),
        });
      };
      body = serialize(responseSchema);
      if (compactResponseSchema && Buffer.byteLength(body, "utf8") > limits.requestBytes) {
        sentResponseSchema = compactResponseSchema;
        body = serialize(compactResponseSchema);
      }
    }
    if (Buffer.byteLength(body, "utf8") > limits.requestBytes) {
      throw new AuthoringAiProviderError("provider_unavailable", false);
    }
    beforeFetch?.();
    const response = await fetch(useNativeOllama ? localOllamaNativeEndpoint : endpoint, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        ...(cloudAiProviderId && apiKey
          ? cloudAiProviderHeaders(cloudAiProviderId, apiKey)
          : {
              "content-type": "application/json",
              ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
            }),
        ...(clientRequestId ? { "x-client-request-id": clientRequestId } : {}),
      },
      body,
      signal,
    });
    // Compatible servers may use short-lived completion IDs that do not identify a billed request.
    const headerRequestId =
      observeUsage && !(operation === "round_summary" && useNativeOllama)
        ? safeProviderRequestId(
            response.headers.get(cloudAiProviderId === "claude" ? "request-id" : "x-request-id"),
            apiKey,
          )
        : undefined;
    if (headerRequestId) reportUsage(observeUsage, { providerRequestId: headerRequestId });
    if (!response.ok || (cloudAiProviderId && response.redirected)) {
      void response.body?.cancel().catch(() => undefined);
      throw new AuthoringAiProviderError(
        response.status === 429 ? "rate_limited" : "provider_unavailable",
      );
    }
    const bytes = await readBoundedResponse(response, limits.responseBytes);
    const envelope = parseJson(bytes);
    if (useNativeOllama) {
      if (!isObject(envelope) || envelope.done !== true) {
        throw new AuthoringAiProviderError("invalid_response");
      }
      const { message, prompt_eval_count: inputTokens, eval_count: outputTokens } = envelope;
      if (isProviderTokenCount(inputTokens) && isProviderTokenCount(outputTokens)) {
        reportUsage(observeUsage, {
          inputTokens,
          outputTokens,
          ...(headerRequestId ? { providerRequestId: headerRequestId } : {}),
        });
      }
      if (operation === "round_summary") return roundSummaryOutput(envelope, true);
      if (!isObject(message) || typeof message.content !== "string") {
        throw new AuthoringAiProviderError("invalid_response");
      }
      return parseJson(message.content);
    }
    if (observeUsage) {
      const usage = readProviderUsage(envelope, headerRequestId, cloudAiProviderId);
      if (usage) reportUsage(observeUsage, usage);
    }
    if (cloudAiProviderId) {
      const content = readCloudAiCompletionContent(cloudAiProviderId, envelope);
      if (content === null) throw new AuthoringAiProviderError("invalid_response");
      const output = parseJson(content);
      if (operation === "round_source" && !isObject(output)) {
        throw new AuthoringAiProviderError("invalid_response");
      }
      return cloudAiProviderId === "openai" && sentResponseSchema
        ? restoreCloudAiOptionalOutput(output, sentResponseSchema.schema)
        : output;
    }
    return structuredOutput(envelope, operation);
  } catch (error) {
    if (error instanceof AuthoringAiProviderError) throw error;
    const timedOut =
      signal.aborted || (error instanceof DOMException && error.name === "TimeoutError");
    throw new AuthoringAiProviderError(timedOut ? "timed_out" : "provider_unavailable");
  }
}
