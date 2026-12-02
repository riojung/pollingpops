import { Buffer } from "node:buffer";
import { z } from "zod";

export interface AuthoringAiProviderProbeInput {
  endpoint: string;
  model: string;
  apiKey?: string;
  allowLocalHttp: boolean;
}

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

function probeEndpoint(input: AuthoringAiProviderProbeInput): URL | null {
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

async function readProbeResponse(response: Response, signal: AbortSignal): Promise<string> {
  if (Number(response.headers.get("content-length")) > PROBE_MAX_RESPONSE_BYTES) {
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
      if (bytes > PROBE_MAX_RESPONSE_BYTES) return "";
      if (value.byteLength) chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

async function requestProbe(
  input: AuthoringAiProviderProbeInput,
  endpoint: URL,
  signal: AbortSignal,
  fetchImplementation: typeof fetch,
): Promise<AuthoringAiProviderProbeResult> {
  let response: Response;
  try {
    const apiKey = endpoint.protocol === "https:" ? input.apiKey : undefined;
    const localOllama =
      endpoint.protocol === "http:" &&
      endpoint.port === "11434" &&
      endpoint.pathname === "/v1/chat/completions" &&
      input.model === "qwen3:8b";
    response = await fetchImplementation(endpoint.href, {
      method: "POST",
      redirect: "manual",
      credentials: "omit",
      signal,
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: input.model,
        temperature: 0.2,
        max_tokens: 64,
        stream: false,
        response_format: { type: "json_object" },
        ...(localOllama ? { reasoning_effort: "none" } : {}),
        messages: [
          { role: "system", content: "Return JSON and nothing else." },
          { role: "user", content: 'Return exactly this JSON object: {"ok":true}' },
        ],
      }),
    });
  } catch {
    return signal.aborted ? "timed_out" : "unreachable";
  }

  if (signal.aborted || !response.ok || response.redirected) {
    void response.body?.cancel().catch(() => undefined);
    return signal.aborted ? "timed_out" : "http_error";
  }

  try {
    const completion = probeCompletionSchema.parse(
      JSON.parse(await readProbeResponse(response, signal)),
    );
    const { content } = completion.choices[0].message;
    probeAnswerSchema.parse(JSON.parse(content));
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
