import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { AuthoringAiProviderError } from "../../apps/server/src/authoring-ai-transport.js";
import { roundSummaryAssistanceSystemPrompt } from "../../apps/server/src/round-summary-assistance-draft.js";
import {
  hasAuthoringAiProxyConfiguration,
  localOllamaModel,
  localOllamaNativeEndpoint,
  roundSummarySystemPrompt,
} from "../../packages/control-plane/src/round-summary-provider-protocol.js";
import { evaluateFixture, ollamaOrigin, roundBriefSystemPrompt, sha256 } from "./evaluate.mjs";
import {
  checkpointRecheckFixture,
  fixtures,
  frenchCheckpointRecheckFixtures,
  multilingualFixtures,
  roundBriefPromptFixture,
  translationFidelityFixtures,
} from "./fixtures.mjs";
import { roundSummaryFixtures } from "./round-summary-fixtures.mjs";
import { imageOnlyPdf } from "./scanned-fixture.mjs";

const authoringFidelityFixtures = [
  checkpointRecheckFixture,
  ...frenchCheckpointRecheckFixtures,
  ...translationFidelityFixtures,
];

const controls = [
  { id: "rate-limit", status: 429, expected: "policy_availability", failure: "rate_limited" },
  { id: "unavailable", status: 503, expected: "transport", failure: "provider_unavailable" },
  { id: "timeout", status: null, expected: "transport", failure: "timed_out" },
  { id: "invalid-json", status: 200, expected: "schema", failure: "invalid_response" },
  { id: "interrupted-body", status: 200, expected: "transport", failure: "provider_unavailable" },
] as const;

async function ollamaJson<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${ollamaOrigin}${path}`, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!response.ok) throw new Error(`Ollama ${path} returned HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function modelIdentity(model: string) {
  const response = await ollamaJson<{
    models: Array<{
      name: string;
      digest: string;
      size: number;
      details?: { format?: string; quantization_level?: string };
    }>;
  }>("/api/tags");
  const entry = response.models.find(({ name }) => name === model);
  if (!entry || !/^[a-f0-9]{64}$/u.test(entry.digest)) {
    throw new Error(
      `Local Ollama model ${model} is missing or has no digest. Run ollama pull ${model} first.`,
    );
  }
  if (!entry.size || entry.details?.format !== "gguf") {
    throw new Error(`Model ${model} must have local GGUF weights for this evaluation`);
  }
  const detail = await ollamaJson<{ remote_host?: string; remote_model?: string }>("/api/show", {
    model,
  });
  if (detail.remote_host || detail.remote_model) {
    throw new Error(`Model ${model} is configured for remote inference`);
  }
  return { model, digest: entry.digest, quantization: entry.details?.quantization_level ?? null };
}

async function loadedContext(model: string) {
  try {
    const { models } = await ollamaJson<{
      models: Array<{ name: string; context_length?: number }>;
    }>("/api/ps");
    return models.find(({ name }) => name === model)?.context_length ?? null;
  } catch {
    return null;
  }
}

function nearestRank(sorted: number[], percentile: number) {
  return sorted[Math.ceil(sorted.length * percentile) - 1] ?? null;
}

async function run() {
  const { values } = parseArgs({
    options: {
      output: { type: "string" },
      model: { type: "string", default: localOllamaModel },
      case: { type: "string" },
      operation: { type: "string" },
      multilingual: { type: "boolean", default: false },
      "native-round-summary": { type: "boolean", default: false },
      "include-review": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "pnpm ai:evaluate --output NEW_DIRECTORY [--model INSTALLED_TAG] [--case FIXTURE_ID] [--include-review]",
    );
    console.log(
      "pnpm ai:evaluate --native-round-summary --output NEW_DIRECTORY [--include-review]",
    );
    console.log(
      "pnpm ai:evaluate --multilingual --output NEW_DIRECTORY [--case FIXTURE_ID | --operation OPERATION] [--include-review]",
    );
    console.log("Fixtures: " + fixtures.map(({ id }) => id).join(", "));
    console.log(
      "Opt-in fixtures: " +
        [roundBriefPromptFixture, ...roundSummaryFixtures, ...authoringFidelityFixtures]
          .map(({ id }) => id)
          .join(", "),
    );
    console.log("Multilingual fixtures: " + multilingualFixtures.map(({ id }) => id).join(", "));
    console.log(
      "Multilingual operations: " +
        [...new Set(multilingualFixtures.map(({ operation }) => operation))].join(", "),
    );
    return;
  }
  if (!values.output) throw new Error("--output requires a new directory under an existing parent");
  const nativeRoundSummary = values["native-round-summary"];
  const multilingual = values.multilingual;
  if (values.operation !== undefined && (!multilingual || values.case !== undefined))
    throw new Error("--operation requires --multilingual and cannot be used with --case");
  if (multilingual) {
    if (nativeRoundSummary)
      throw new Error("--multilingual cannot be used with --native-round-summary");
    if (values.model !== localOllamaModel)
      throw new Error(`--multilingual requires model ${localOllamaModel}`);
    if (hasAuthoringAiProxyConfiguration())
      throw new Error("Run the multilingual evaluation without an environment proxy");
  }
  if (nativeRoundSummary) {
    if (values.case !== undefined)
      throw new Error("--native-round-summary cannot be used with --case");
    if (values.model !== localOllamaModel) {
      throw new Error(`--native-round-summary requires model ${localOllamaModel}`);
    }
    if (hasAuthoringAiProxyConfiguration()) {
      throw new Error("Run the native Round summary evaluation without an environment proxy");
    }
  }
  if (
    process.env.NODE_USE_ENV_PROXY === "1" ||
    process.execArgv.includes("--use-env-proxy") ||
    /(?:^|\s|")--use-env-proxy(?:\s|"|$)/u.test(process.env.NODE_OPTIONS ?? "")
  ) {
    throw new Error("Run the local evaluation with Node environment proxy mode disabled");
  }
  const roundBriefOnly = values.case === roundBriefPromptFixture.id;
  const roundSummaryCase = roundSummaryFixtures.find(({ id }) => id === values.case);
  const fidelityCase = authoringFidelityFixtures.find(({ id }) => id === values.case);
  const optIn = roundBriefOnly ? roundBriefPromptFixture : (roundSummaryCase ?? fidelityCase);
  const available = nativeRoundSummary
    ? roundSummaryFixtures
    : multilingual
      ? multilingualFixtures
      : optIn
        ? [optIn]
        : fixtures;
  const selected = available.filter(
    ({ id, operation }) =>
      (values.case === undefined || id === values.case) &&
      (values.operation === undefined || operation === values.operation),
  );
  if (!selected.length)
    throw new Error(
      values.operation === undefined
        ? `Unknown fixture: ${values.case}`
        : `Unknown multilingual operation: ${values.operation}`,
    );
  if (
    values.model !== localOllamaModel &&
    frenchCheckpointRecheckFixtures.some(({ id }) => id === values.case)
  ) {
    throw new Error(`The French checkpoint trial requires model ${localOllamaModel}`);
  }
  const output = resolve(values.output);
  const version = await ollamaJson<{ version: string }>("/api/version");
  const identity = await modelIdentity(values.model);
  await mkdir(output, { mode: 0o700 });

  const startedAt = new Date();
  const results: Array<Awaited<ReturnType<typeof evaluateFixture>>> = [];
  for (const fixture of selected) {
    const result = nativeRoundSummary
      ? await evaluateFixture(fixture, identity.model, undefined, { nativeRoundSummary: true })
      : await evaluateFixture(fixture, identity.model);
    results.push(result);
    console.log(`${fixture.id} ${result.summary.outcome} (${result.summary.elapsedMs} ms)`);
  }

  const fixture = fixtures.find(({ operation }) => operation === "presentation_outline")!;
  const transportChecks = [];
  for (const control of nativeRoundSummary || multilingual ? [] : controls) {
    const transport: typeof fetch = async (_input, init) => {
      if (!(init?.signal instanceof AbortSignal)) throw new Error("Missing provider deadline");
      if (control.status === null) throw new DOMException("Synthetic timeout", "TimeoutError");
      if (control.id === "interrupted-body") {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"choices":'));
          },
          pull(controller) {
            controller.error(new TypeError("Synthetic response interruption"));
          },
        });
        return new Response(body, { status: control.status });
      }
      return new Response(control.status === 200 ? "Invalid JSON" : null, {
        status: control.status,
      });
    };
    const { summary, review } = await evaluateFixture(fixture, identity.model, transport);
    const status = summary.requests[0]?.status ?? null;
    const errorMatches =
      review.error?.name === AuthoringAiProviderError.name &&
      review.error.message === control.failure;
    transportChecks.push({
      id: control.id,
      expected: control.expected,
      observed: summary.outcome,
      status,
      passed:
        summary.outcome === control.expected &&
        summary.requests.length === 1 &&
        status === control.status &&
        errorMatches,
    });
  }

  const observedContextLength = await loadedContext(identity.model);
  const identityStable = await modelIdentity(identity.model)
    .then(({ digest }) => digest === identity.digest)
    .catch(() => false);
  const attempts = results.map(({ summary }) => summary);
  const inference = attempts.filter(({ requests }) => requests.length > 0);
  const expectedGenerationCases = selected.filter(
    (fixture) =>
      (fixture.operation !== "round" || fixture.source.sourceType !== "pdf") &&
      (fixture.operation !== "round_summary" || fixture.expectedOutcome === "valid"),
  ).length;
  const durations = inference.map(({ elapsedMs }) => elapsedMs).sort((a, b) => a - b);
  const valid = inference.filter(({ outcome }) => outcome === "valid").length;
  const report = {
    schemaVersion: 1,
    ...(multilingual ? { suite: "authoring-multilingual" } : {}),
    startedAt: startedAt.toISOString(),
    completedAt: new Date().toISOString(),
    fixtureDigest: sha256(
      JSON.stringify(
        nativeRoundSummary
          ? { fixtures: selected, roundSummarySystem: roundSummarySystemPrompt }
          : multilingual
            ? { fixtures: multilingualFixtures }
            : {
                fixtures: optIn ? [...fixtures, optIn] : fixtures,
                controls,
                raster: sha256(imageOnlyPdf()),
                ...(roundBriefOnly
                  ? { roundBriefSystem: roundBriefSystemPrompt(roundBriefPromptFixture.language) }
                  : {}),
                ...(roundSummaryCase
                  ? { roundSummarySystem: roundSummaryAssistanceSystemPrompt }
                  : {}),
              },
      ),
    ),
    runtime: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      ollamaVersion: version.version,
      endpoint: nativeRoundSummary
        ? localOllamaNativeEndpoint
        : `${ollamaOrigin}/v1/chat/completions`,
      processing: "local-host",
      ...identity,
      identityStable,
      observedContextLength,
    },
    summary: {
      selectedFixtures: attempts.length,
      expectedGenerationCases,
      inferenceAttempts: inference.length,
      validFirstPass: valid,
      expectedRejections: attempts.filter(({ outcome }) => outcome === "expected_rejection").length,
      latencyMs: { p50: nearestRank(durations, 0.5), p95: nearestRank(durations, 0.95) },
      cost: {
        providerChargeUsd: 0,
        basis: "local inference with no metered provider",
        hardwareAndEnergyMeasured: false,
      },
      independentReview: "pending",
    },
    attempts,
    simulatedTransport: transportChecks,
  };
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n", {
    mode: 0o600,
  });
  if (values["include-review"]) {
    const review = {
      fixtureDigest: report.fixtureDigest,
      runtime: report.runtime,
      cases: results.map(({ summary, review }) => ({
        outcome: summary.outcome,
        ...review,
        independentReview: null,
      })),
    };
    await writeFile(join(output, "review.json"), JSON.stringify(review, null, 2) + "\n", {
      mode: 0o600,
    });
  }
  console.log(
    `First-pass validation: ${valid}/${expectedGenerationCases} generation cases. Report: ${join(output, "report.json")}`,
  );
  const nativeSummaryFailed =
    nativeRoundSummary &&
    roundSummaryFixtures.some(({ expectedOutcome }, index) => {
      const attempt = attempts[index];
      const expectedRequests = Number(expectedOutcome === "valid");
      return (
        attempt?.outcome !== expectedOutcome ||
        attempt.requests.length !== expectedRequests ||
        (expectedRequests === 1 && attempt.requests[0]?.status !== 200)
      );
    });
  if (
    !identityStable ||
    nativeSummaryFailed ||
    (multilingual &&
      attempts.some(
        ({ outcome, requests }) =>
          outcome !== "valid" || requests.length !== 1 || requests[0]?.status !== 200,
      )) ||
    ((roundBriefOnly || fidelityCase) && valid !== expectedGenerationCases) ||
    (roundSummaryCase &&
      (attempts[0]?.outcome !== roundSummaryCase.expectedOutcome ||
        inference.length !== expectedGenerationCases)) ||
    transportChecks.some(({ passed }) => !passed) ||
    attempts.some(
      ({ id, outcome }) => id === "round-scanned-pdf" && outcome !== "expected_rejection",
    )
  )
    process.exitCode = 1;
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
