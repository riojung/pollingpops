import type { AuthoringAiOperation } from "@openround/contracts";
import { localOllamaRequestOptions } from "./local-ollama.js";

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
  presentation_questions: {
    requestBytes: 128 * 1_024,
    responseBytes: 64 * 1_024,
    maxOutputTokens: 2_048,
    timeoutMs: 45_000,
  },
} as const satisfies Record<
  AuthoringAiOperation,
  { requestBytes: number; responseBytes: number; maxOutputTokens: number; timeoutMs: number }
>;

export type AuthoringAiProviderFailure =
  "rate_limited" | "timed_out" | "provider_unavailable" | "invalid_response";

export class AuthoringAiProviderError extends Error {
  constructor(readonly failure: AuthoringAiProviderFailure) {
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

function structuredOutput(envelope: unknown, operation: AuthoringAiOperation) {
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

export async function requestAuthoringAiOutput(input: {
  operation: AuthoringAiOperation;
  endpoint: string;
  apiKey: string | undefined;
  modelName: string;
  providerName: string;
  messages: { role: "system" | "user"; content: string }[];
}): Promise<unknown> {
  const { operation, endpoint, apiKey, modelName, providerName, messages } = input;
  const limits = authoringAiTransportLimits[operation];
  const signal = AbortSignal.timeout(limits.timeoutMs);
  try {
    const body = JSON.stringify({
      ...localOllamaRequestOptions(endpoint, modelName, providerName),
      model: modelName,
      temperature: 0.2,
      max_tokens: limits.maxOutputTokens,
      response_format: { type: "json_object" },
      messages,
    });
    if (Buffer.byteLength(body, "utf8") > limits.requestBytes) {
      throw new AuthoringAiProviderError("provider_unavailable");
    }
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body,
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new AuthoringAiProviderError(
        response.status === 429 ? "rate_limited" : "provider_unavailable",
      );
    }
    const bytes = await readBoundedResponse(response, limits.responseBytes);
    return structuredOutput(parseJson(bytes), operation);
  } catch (error) {
    if (error instanceof AuthoringAiProviderError) throw error;
    const timedOut =
      signal.aborted || (error instanceof DOMException && error.name === "TimeoutError");
    throw new AuthoringAiProviderError(timedOut ? "timed_out" : "provider_unavailable");
  }
}
