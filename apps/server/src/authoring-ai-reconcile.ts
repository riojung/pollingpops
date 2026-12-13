import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  AUTHORING_AI_RECONCILIATION_MAX_PAGE,
  assertRestrictedRuntimeDatabasePrincipal,
  createAuthoringAiAttemptRepository,
  isAuthoringAiBillingKey,
  isAuthoringAiProviderRequestId,
  PostgresRepository,
  type AuthoringAiAttemptRepository,
} from "@openround/db";
import {
  AuthoringAiUsageProfileEnvSchema,
  authoringAiUsageBillingKey,
} from "./authoring-ai-usage-config.js";

const usageProfileNames = new Map([
  ["primary", "AUTHORING_AI_PRIMARY_USAGE_PROFILE"],
  ["fallback", "AUTHORING_AI_FALLBACK_USAGE_PROFILE"],
  ["round-summary", "AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE"],
]);

const usage = `Usage
  node dist/authoring-ai-reconcile.js key --route ${[...usageProfileNames.keys()].join("|")}
  node dist/authoring-ai-reconcile.js list --month YYYY-MM --billing-key HEX [--limit N] [--after-attempt-id UUID]
  node dist/authoring-ai-reconcile.js apply --month YYYY-MM --billing-key HEX --attempt-id UUID --billed-usd-micros N --confirm YYYY-MM:UUID:N

For list and apply, supply DATABASE_URL for the restricted runtime database principal.
For apply, pipe the verified provider request ID as one line on standard input.`;
const isoMonth = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const unsignedInteger = /^(?:0|[1-9]\d{0,15})$/;

class CommandError extends Error {}

export function readReconciliationBillingKey(argv: string[], environment: NodeJS.ProcessEnv) {
  const [flag, route] = argv;
  const name = route && usageProfileNames.get(route);
  if (argv.length !== 2 || flag !== "--route" || !name) {
    throw new CommandError("Choose --route primary, fallback, or round-summary.");
  }
  const profile = AuthoringAiUsageProfileEnvSchema.safeParse(environment[name]);
  if (!profile.success || !profile.data) throw new CommandError(`Supply a valid ${name}.`);
  return authoringAiUsageBillingKey(profile.data);
}

export function parseReconciliationCommand(argv: string[], now: Date) {
  const [command, ...args] = argv;
  if (command === "--help" && !args.length) return null;
  if (command !== "list" && command !== "apply") throw new CommandError(usage);
  const parsed = (() => {
    try {
      return parseArgs({
        args,
        options: {
          month: { type: "string" },
          "billing-key": { type: "string" },
          limit: { type: "string" },
          "after-attempt-id": { type: "string" },
          "attempt-id": { type: "string" },
          "billed-usd-micros": { type: "string" },
          confirm: { type: "string" },
        },
        tokens: true,
      });
    } catch {
      throw new CommandError(usage);
    }
  })();
  if (parsed.tokens.length !== Object.keys(parsed.values).length) throw new CommandError(usage);

  const {
    month: monthLabel,
    "billing-key": billingKey,
    limit: limitFlag,
    "after-attempt-id": afterAttemptId,
    "attempt-id": attemptId,
    "billed-usd-micros": micros,
    confirm,
  } = parsed.values;
  if (!monthLabel || !isoMonth.test(monthLabel)) {
    throw new CommandError("Supply a UTC --month in YYYY-MM format.");
  }
  const month = new Date(`${monthLabel}-01T00:00:00.000Z`);
  if (month > now) throw new CommandError("Choose a current or previous UTC month.");
  if (!isAuthoringAiBillingKey(billingKey)) {
    throw new CommandError("Supply the route's 64-character lowercase hexadecimal --billing-key.");
  }
  if (command === "list") {
    if (attemptId !== undefined || micros !== undefined || confirm !== undefined) {
      throw new CommandError(usage);
    }
    if (afterAttemptId !== undefined && !uuid.test(afterAttemptId)) {
      throw new CommandError("Supply a UUID for --after-attempt-id.");
    }
    const limit = limitFlag === undefined ? 100 : Number(limitFlag);
    if (
      (limitFlag !== undefined && !unsignedInteger.test(limitFlag)) ||
      limit < 1 ||
      limit > AUTHORING_AI_RECONCILIATION_MAX_PAGE
    ) {
      throw new CommandError(`Choose a --limit from 1 to ${AUTHORING_AI_RECONCILIATION_MAX_PAGE}.`);
    }
    return { command, input: { month, billingKey, afterAttemptId, limit } } as const;
  }

  if (limitFlag !== undefined || afterAttemptId !== undefined) throw new CommandError(usage);
  if (!attemptId || !uuid.test(attemptId))
    throw new CommandError("Supply a UUID for --attempt-id.");
  const billedUsdMicros = Number(micros);
  if (!micros || !unsignedInteger.test(micros) || !Number.isSafeInteger(billedUsdMicros)) {
    throw new CommandError("Supply --billed-usd-micros as a nonnegative safe integer.");
  }
  if (confirm !== `${monthLabel}:${attemptId}:${micros}`) {
    throw new CommandError(
      "Supply --confirm as YYYY-MM:UUID:N using the exact month, attempt ID, and billed USD micros.",
    );
  }
  return { command, input: { month, billingKey, attemptId, billedUsdMicros, now } } as const;
}

type ReconciliationCommand = NonNullable<ReturnType<typeof parseReconciliationCommand>>;
type ReconciliationRepository = Pick<
  AuthoringAiAttemptRepository,
  "listUsageForReconciliation" | "reconcileUsage"
>;

export async function readProviderRequestId(input: AsyncIterable<Buffer | string>) {
  let text = "";
  for await (const chunk of input) {
    text += chunk.toString();
    if (Buffer.byteLength(text) > 130) {
      throw new CommandError("Supply one verified provider request ID on standard input.");
    }
  }
  const providerRequestId = text.replace(/\r?\n$/, "");
  if (!isAuthoringAiProviderRequestId(providerRequestId)) {
    throw new CommandError("Supply one verified provider request ID on standard input.");
  }
  return providerRequestId;
}

export async function runReconciliationCommand(
  command: ReconciliationCommand,
  repository: ReconciliationRepository,
  providerRequestId?: string,
) {
  if (command.command === "list") {
    const rows = await repository.listUsageForReconciliation(command.input);
    const attempts = rows.map((row) => ({
      attemptId: row.attemptId,
      providerRequestId: row.providerRequestId,
      operation: row.operation,
      route: row.route,
      reservedAt: row.reservedAt,
      expiresAt: row.expiresAt,
      outcome: row.outcome,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      estimatedUsdMicros: row.estimatedUsdMicros,
      reservedUsdMicros: row.reservedUsdMicros,
      billedUsdMicros: row.billedUsdMicros,
      reconciledAt: row.reconciledAt,
    }));
    return {
      attempts,
      nextAfterAttemptId:
        rows.length === command.input.limit ? (attempts.at(-1)?.attemptId ?? null) : null,
    };
  }

  if (!isAuthoringAiProviderRequestId(providerRequestId)) {
    throw new CommandError("Supply one verified provider request ID on standard input.");
  }
  const status = await repository.reconcileUsage({ ...command.input, providerRequestId });
  if (status === "conflict") {
    throw new CommandError(
      "Reconciliation conflicts with the stored provider request or billed amount.",
    );
  }
  if (status === "unavailable") {
    throw new CommandError("No eligible attempt matches that month, billing key, and attempt ID.");
  }
  return { status };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "key") {
    process.stdout.write(`${readReconciliationBillingKey(argv.slice(1), process.env)}\n`);
    return;
  }
  const command = parseReconciliationCommand(argv, new Date());
  if (command === null) {
    process.stdout.write(`${usage}\n`);
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new CommandError("Supply DATABASE_URL for the restricted runtime database principal.");
  }
  if (command.command === "apply" && process.stdin.isTTY) {
    throw new CommandError("Pipe the verified provider request ID as one line on standard input.");
  }
  const providerRequestId =
    command.command === "apply" ? await readProviderRequestId(process.stdin) : undefined;
  const repository = new PostgresRepository(databaseUrl);
  try {
    await repository.initialize();
    assertRestrictedRuntimeDatabasePrincipal(await repository.inspectRuntimeDatabasePrincipal());
    const result = await runReconciliationCommand(
      command,
      createAuthoringAiAttemptRepository(repository),
      providerRequestId,
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await repository.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof CommandError ? error.message : "AI usage reconciliation failed. Verify the database connection, schema, and restricted runtime principal."}\n`,
    );
    process.exitCode = 1;
  });
}
