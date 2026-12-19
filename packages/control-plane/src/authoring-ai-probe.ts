import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { CloudAiProviderId } from "./cloud-ai-provider-presets.js";
import {
  cloudAiChatRequest,
  cloudAiProviderHeaders,
  readCloudAiCompletionContent,
  supportsCloudAiProviderTransport,
} from "./cloud-ai-provider-protocol.js";
import {
  hasSafeLocalGeminiTransport,
  localGeminiEndpoint,
  localGeminiModel,
} from "./local-gemini-provider.js";
import {
  hasAuthoringAiProxyConfiguration,
  isRoundSummaryHttpsEndpoint,
  localOllamaLoopbackEndpoint,
  localOllamaModel,
  localOllamaNativeEndpoint,
  localOllamaProvider,
  nativeOllamaChatRequest,
  openAiCompatibleChatRequest,
  readRoundSummaryCompletionContent,
  resolveRoundSummarySelection,
  roundSummaryAssistanceSystemPrompt,
  roundSummarySelectionResponseSchema,
  ROUND_SUMMARY_OLLAMA_CONTEXT_TOKENS,
  ROUND_SUMMARY_PROVIDER_MAX_OUTPUT_TOKENS,
  ROUND_SUMMARY_PROVIDER_MAX_RESPONSE_BYTES,
} from "./round-summary-provider-protocol.js";

type SummaryProviderProbe = { operation: "round_summary"; provider: string };

export type AuthoringAiProviderProbeInput = {
  endpoint: string;
  model: string;
  apiKey?: string;
  allowLocalHttp: boolean;
  cloudAiProviderId?: CloudAiProviderId;
} & ({ operation?: undefined } | SummaryProviderProbe);

export type AuthoringAiProviderProbeResult =
  "passed" | "http_error" | "invalid_response" | "unreachable" | "timed_out";

const PROBE_TIMEOUT_MS = 10_000;
export const AUTHORING_AI_PROVIDER_PROBE_MAX_TIMEOUT_MS = 30_000;
const PROBE_MAX_RESPONSE_BYTES = 64 * 1024;
const COLIMA_OLLAMA_ENDPOINT = "http://host.lima.internal:11434/v1/chat/completions";

const probeCompletionSchema = z.object({
  choices: z
    .tuple([
      z.object({
        message: z.object({
          content: z.string(),
        }),
      }),
    ])
    .rest(z.unknown()),
});
const probeAnswerSchema = z.strictObject({ ok: z.literal(true) });

const summaryProbeEvidence = [
  { id: "question-1", kind: "question_accuracy", numerator: 5, denominator: 10, percent: 50 },
  { id: "recovery-1", kind: "linked_recovery", numerator: 5, denominator: 5, percent: 100 },
] as const;

function isRoundSummaryProbeEndpoint(
  input: AuthoringAiProviderProbeInput & SummaryProviderProbe,
  endpoint: URL,
) {
  if (hasAuthoringAiProxyConfiguration()) return false;
  if (endpoint.protocol === "https:") {
    return !!input.apiKey && isRoundSummaryHttpsEndpoint(input.endpoint);
  }
  return (
    input.allowLocalHttp &&
    process.env.NODE_ENV !== "production" &&
    input.apiKey === undefined &&
    input.endpoint === localOllamaLoopbackEndpoint &&
    input.model === localOllamaModel &&
    input.provider === localOllamaProvider
  );
}

function probeEndpoint(input: AuthoringAiProviderProbeInput): URL | null {
  if (input.cloudAiProviderId !== undefined) {
    return supportsCloudAiProviderTransport(
      input.cloudAiProviderId,
      input.endpoint,
      input.model,
      input.apiKey,
    )
      ? new URL(input.endpoint)
      : null;
  }
  if (!input.model.trim() || input.model.length > 200 || /[?#\\\s]/u.test(input.endpoint)) {
    return null;
  }
  const authority = /^https?:\/\/([^/]+)(?:\/|$)/iu.exec(input.endpoint)?.[1];
  if (!authority || authority.includes("@")) return null;

  let endpoint: URL;
  try {
    endpoint = new URL(input.endpoint);
  } catch {
    return null;
  }
  if (input.operation === "round_summary") {
    return isRoundSummaryProbeEndpoint(input, endpoint) ? endpoint : null;
  }
  if (input.endpoint === localGeminiEndpoint && input.model === localGeminiModel) {
    return hasSafeLocalGeminiTransport(input.apiKey) ? endpoint : null;
  }
  if (endpoint.protocol === "https:") return endpoint;
  if (!input.allowLocalHttp || input.apiKey) return null;

  // Check the original spelling because URL canonicalizes alternate IP address forms.
  const localHttpAuthority =
    /^(?:localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)(?::[0-9]+)?$/iu;
  return localHttpAuthority.test(authority) || input.endpoint === COLIMA_OLLAMA_ENDPOINT
    ? endpoint
    : null;
}

export function supportsAuthoringAiProviderProbe(input: AuthoringAiProviderProbeInput): boolean {
  return probeEndpoint(input) !== null;
}

async function readProbeResponse(
  response: Response,
  signal: AbortSignal,
  maximumBytes: number,
): Promise<string> {
  if (Number(response.headers.get("content-length")) > maximumBytes) {
    void response.body?.cancel().catch(() => undefined);
    return "";
  }

  const reader = response.body?.getReader();
  if (!reader) return "";
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) return "";
      if (value.byteLength) chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

function summaryProbeRequest(
  model: string,
  nativeOllama: boolean,
  cloudAiProviderId: CloudAiProviderId | undefined,
) {
  const input = {
    model,
    maxOutputTokens: ROUND_SUMMARY_PROVIDER_MAX_OUTPUT_TOKENS,
    responseSchema: roundSummarySelectionResponseSchema(summaryProbeEvidence),
    messages: [
      { role: "system" as const, content: roundSummaryAssistanceSystemPrompt },
      { role: "user" as const, content: JSON.stringify({ evidence: summaryProbeEvidence }) },
    ],
  };
  if (cloudAiProviderId) return cloudAiChatRequest(cloudAiProviderId, input);
  return nativeOllama
    ? nativeOllamaChatRequest({ ...input, contextTokens: ROUND_SUMMARY_OLLAMA_CONTEXT_TOKENS })
    : openAiCompatibleChatRequest({ ...input, stream: false });
}

function creatorSourceProbeRequest(
  model: string,
  endpoint: URL,
  cloudAiProviderId: CloudAiProviderId | undefined,
) {
  const localGemini = endpoint.href === localGeminiEndpoint && model === localGeminiModel;
  const localOllama =
    endpoint.protocol === "http:" &&
    endpoint.port === "11434" &&
    endpoint.pathname === "/v1/chat/completions" &&
    model === localOllamaModel;
  const responseSchema = {
    name: "reviewed_draft_probe",
    schema: {
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
      additionalProperties: false,
    },
  };
  const request = {
    model,
    maxOutputTokens: localGemini || cloudAiProviderId === "gemini" ? 512 : 64,
    messages: [
      { role: "system" as const, content: "Return JSON and nothing else." },
      { role: "user" as const, content: 'Return exactly this JSON object: {"ok":true}' },
    ],
  };
  if (cloudAiProviderId)
    return cloudAiChatRequest(cloudAiProviderId, { ...request, responseSchema });
  return {
    ...openAiCompatibleChatRequest({
      ...request,
      ...(localGemini ? { responseSchema } : {}),
      stream: false,
    }),
    ...(localOllama ? { reasoning_effort: "none" } : {}),
    ...(localGemini ? { reasoning_effort: "low" } : {}),
  };
}

async function requestProbe(
  input: AuthoringAiProviderProbeInput,
  endpoint: URL,
  signal: AbortSignal,
  fetchImplementation: typeof fetch,
): Promise<AuthoringAiProviderProbeResult> {
  const isSummary = input.operation === "round_summary";
  const nativeOllama = isSummary && endpoint.protocol === "http:";
  const cloudAiProviderId = input.cloudAiProviderId;
  let response: Response;
  try {
    const apiKey = endpoint.protocol === "https:" ? input.apiKey : undefined;
    const body = isSummary
      ? summaryProbeRequest(input.model, nativeOllama, cloudAiProviderId)
      : creatorSourceProbeRequest(input.model, endpoint, cloudAiProviderId);
    response = await fetchImplementation(nativeOllama ? localOllamaNativeEndpoint : endpoint.href, {
      method: "POST",
      redirect: cloudAiProviderId ? "error" : "manual",
      credentials: "omit",
      signal,
      headers: {
        ...(cloudAiProviderId && apiKey
          ? cloudAiProviderHeaders(cloudAiProviderId, apiKey)
          : {
              "content-type": "application/json",
              ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
            }),
        ...(isSummary && !nativeOllama ? { "x-client-request-id": randomUUID() } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return signal.aborted ? "timed_out" : "unreachable";
  }

  if (signal.aborted || !response.ok || response.redirected) {
    void response.body?.cancel().catch(() => undefined);
    return signal.aborted ? "timed_out" : "http_error";
  }

  try {
    const maximumBytes = isSummary
      ? ROUND_SUMMARY_PROVIDER_MAX_RESPONSE_BYTES
      : PROBE_MAX_RESPONSE_BYTES;
    const envelope = JSON.parse(await readProbeResponse(response, signal, maximumBytes)) as unknown;
    if (cloudAiProviderId) {
      const content = readCloudAiCompletionContent(cloudAiProviderId, envelope);
      if (content === null) return "invalid_response";
      const output = JSON.parse(content) as unknown;
      if (isSummary) resolveRoundSummarySelection(output, summaryProbeEvidence);
      else probeAnswerSchema.parse(output);
    } else if (isSummary) {
      const content = readRoundSummaryCompletionContent(envelope, nativeOllama);
      if (content === null) return "invalid_response";
      resolveRoundSummarySelection(JSON.parse(content), summaryProbeEvidence);
    } else {
      const { content } = probeCompletionSchema.parse(envelope).choices[0].message;
      probeAnswerSchema.parse(JSON.parse(content));
    }
    return "passed";
  } catch {
    return signal.aborted ? "timed_out" : "invalid_response";
  }
}

export async function runAuthoringAiProviderProbe(
  input: AuthoringAiProviderProbeInput,
  fetchImplementation: typeof fetch = fetch,
): Promise<AuthoringAiProviderProbeResult> {
  const endpoint = probeEndpoint(input);
  if (!endpoint) return "unreachable";

  const controller = new AbortController();
  const timeoutMs =
    endpoint.protocol === "http:" ? AUTHORING_AI_PROVIDER_PROBE_MAX_TIMEOUT_MS : PROBE_TIMEOUT_MS;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<AuthoringAiProviderProbeResult>((resolve) => {
    timeout = setTimeout(() => {
      controller.abort();
      resolve("timed_out");
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      requestProbe(input, endpoint, controller.signal, fetchImplementation),
      deadline,
    ]);
  } finally {
    clearTimeout(timeout);
  }
}
