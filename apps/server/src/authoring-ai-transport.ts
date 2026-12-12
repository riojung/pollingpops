import type { AuthoringAiOperation } from "@openround/contracts";
import {
  hasOllamaProxyConfiguration,
  localOllamaLoopbackEndpoint,
  localOllamaPreset,
  localOllamaRequestOptions,
} from "./local-ollama.js";

type TransportOperation = AuthoringAiOperation | "round_summary";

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
    responseBytes: 16 * 1_024,
    maxOutputTokens: 512,
    timeoutMs: 45_000,
  },
} as const satisfies Record<
  TransportOperation,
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
    value !== apiKey &&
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
): AuthoringAiUsageObservation | undefined {
  const response = isObject(envelope) ? envelope : undefined;
  if (!Array.isArray(response?.choices) || !isObject(response.usage)) return;

  const {
    prompt_tokens: inputTokens,
    completion_tokens: outputTokens,
    total_tokens: total,
  } = response.usage;
  if (
    !isProviderTokenCount(inputTokens) ||
    !isProviderTokenCount(outputTokens) ||
    (total !== undefined && (!isProviderTokenCount(total) || total !== inputTokens + outputTokens))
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

function structuredOutput(envelope: unknown, operation: TransportOperation) {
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
    operation: TransportOperation;
    endpoint: string;
    apiKey: string | undefined;
    modelName: string;
    providerName: string;
    messages: { role: "system" | "user"; content: string }[];
    responseSchema?: { name: string; schema: Record<string, unknown> };
    ollamaContextTokens?: number;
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
    ollamaContextTokens,
    observeUsage,
    clientRequestId,
    beforeFetch,
  } = input;
  const limits = authoringAiTransportLimits[operation];
  const signal = AbortSignal.timeout(limits.timeoutMs);
  const useNativeOllama = ollamaContextTokens !== undefined;
  try {
    if (
      operation === "round_summary" &&
      (!useNativeOllama || clientRequestId !== undefined || hasOllamaProxyConfiguration())
    ) {
      throw new AuthoringAiProviderError("provider_unavailable", false);
    }
    let body: string;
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
      body = JSON.stringify({
        model: modelName,
        messages,
        format: responseSchema.schema,
        options: {
          num_ctx: ollamaContextTokens,
          num_predict: limits.maxOutputTokens,
          temperature: 0.2,
        },
        stream: false,
        think: false,
        truncate: false,
        shift: false,
      });
    } else {
      body = JSON.stringify({
        ...localOllamaRequestOptions(endpoint, modelName, providerName),
        model: modelName,
        temperature: 0.2,
        max_tokens: limits.maxOutputTokens,
        response_format: responseSchema
          ? { type: "json_schema", json_schema: { ...responseSchema, strict: true } }
          : { type: "json_object" },
        messages,
      });
    }
    if (Buffer.byteLength(body, "utf8") > limits.requestBytes) {
      throw new AuthoringAiProviderError("provider_unavailable", false);
    }
    beforeFetch?.();
    const response = await fetch(useNativeOllama ? "http://127.0.0.1:11434/api/chat" : endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        ...(clientRequestId ? { "x-client-request-id": clientRequestId } : {}),
      },
      body,
      signal,
    });
    // Compatible servers may use short-lived completion IDs that do not identify a billed request.
    const headerRequestId = observeUsage
      ? safeProviderRequestId(response.headers.get("x-request-id"), apiKey)
      : undefined;
    if (headerRequestId) reportUsage(observeUsage, { providerRequestId: headerRequestId });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new AuthoringAiProviderError(
        response.status === 429 ? "rate_limited" : "provider_unavailable",
      );
    }
    const bytes = await readBoundedResponse(response, limits.responseBytes);
    const envelope = parseJson(bytes);
    if (useNativeOllama) {
      if (
        !isObject(envelope) ||
        envelope.done !== true ||
        (operation === "round_summary" && envelope.done_reason === "length")
      ) {
        throw new AuthoringAiProviderError("invalid_response");
      }
      const { message, prompt_eval_count: inputTokens, eval_count: outputTokens } = envelope;
      if (isProviderTokenCount(inputTokens) && isProviderTokenCount(outputTokens)) {
        reportUsage(observeUsage, {
          inputTokens,
          outputTokens,
          providerRequestId: headerRequestId,
        });
      }
      if (!isObject(message) || typeof message.content !== "string") {
        throw new AuthoringAiProviderError("invalid_response");
      }
      return parseJson(message.content);
    }
    if (observeUsage) {
      const usage = readProviderUsage(envelope, headerRequestId);
      if (usage) reportUsage(observeUsage, usage);
    }
    return structuredOutput(envelope, operation);
  } catch (error) {
    if (error instanceof AuthoringAiProviderError) throw error;
    const timedOut =
      signal.aborted || (error instanceof DOMException && error.name === "TimeoutError");
    throw new AuthoringAiProviderError(timedOut ? "timed_out" : "provider_unavailable");
  }
}
