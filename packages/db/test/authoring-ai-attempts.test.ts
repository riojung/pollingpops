import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { authoringAiOperations, type AuthoringAiOperation } from "@openround/contracts";
import {
  assertRestrictedRuntimeDatabasePrincipal,
  createAuthoringAiAttemptRepository,
  MemoryRepository,
  PostgresRepository,
  type AuthoringAiAttemptRepository,
  type AuthoringAiUsageBasis,
  type AuthoringAiUsageBudget,
  type Repository,
  type ReserveAuthoringAiAttempt,
} from "../src/index.js";
import { preparePostgresTestRuntime } from "./support/postgres-test-runtime.js";
import { presentationAssistanceFixture } from "./support/presentation-assistance-conformance.js";
import { questionSuggestionsFixture } from "./support/presentation-question-suggestions-conformance.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
const billingKey = "a".repeat(64);
const usageBasis: AuthoringAiUsageBasis = {
  route: "primary",
  billingKey,
  inputTokenLimit: 100,
  outputTokenLimit: 20,
  inputUsdMicrosPerMillion: 100_000,
  outputUsdMicrosPerMillion: 200_000,
};
const uncappedUsage: AuthoringAiUsageBudget = {
  basis: usageBasis,
  monthlyTokenLimit: null,
  monthlyUsdMicrosLimit: null,
};

function reservation(
  workspaceId: string,
  jobId: string,
  now: Date,
  operation: AuthoringAiOperation = "round_source",
): Omit<ReserveAuthoringAiAttempt, "usage"> {
  return {
    attemptId: randomUUID(),
    workspaceId,
    jobId,
    operation,
    now,
    expiresAt: new Date(now.getTime() + 60_000),
    monthlyLimit: 5,
    concurrentLimit: 1,
  };
}

function finishInput({ attemptId, workspaceId, now }: ReserveAuthoringAiAttempt) {
  return { attemptId, workspaceId, now };
}

for (const backend of ["memory", "postgres"] as const) {
  describe.skipIf(backend === "postgres" && !(adminUrl && runtimeUrl))(
    `authoring AI execution attempts (${backend})`,
    () => {
      const database = `authoring_attempts_${randomUUID().replaceAll("-", "")}`;
      const owners = new Set<string>();
      let repository: Repository;
      let peer: Repository;
      let databaseCreated = false;
      let attempts: AuthoringAiAttemptRepository;
      let peerAttempts: AuthoringAiAttemptRepository;

      beforeAll(async () => {
        if (backend === "memory") {
          repository = peer = new MemoryRepository();
        } else {
          await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
          const cluster = new PostgresRepository(adminUrl!);
          try {
            await cluster.pool.query(`CREATE DATABASE "${database}"`);
            databaseCreated = true;
          } finally {
            await cluster.close();
          }
          const admin = new URL(adminUrl!);
          const runtime = new URL(runtimeUrl!);
          admin.pathname = runtime.pathname = `/${database}`;
          const administrator = new PostgresRepository(admin.toString());
          try {
            await administrator.migrate();
          } finally {
            await administrator.close();
          }
          const postgres = new PostgresRepository(runtime.toString());
          repository = postgres;
          const worker = new URL(runtime);
          worker.searchParams.set("options", "-c default_transaction_isolation=serializable");
          peer = new PostgresRepository(worker.toString());
          await postgres.initialize();
          assertRestrictedRuntimeDatabasePrincipal(
            await postgres.inspectRuntimeDatabasePrincipal(),
          );
        }
        attempts = createAuthoringAiAttemptRepository(repository);
        peerAttempts = createAuthoringAiAttemptRepository(peer);
      }, 60_000);

      afterEach(async () => {
        for (const owner of owners) await repository.deleteAccount(owner);
        owners.clear();
      });

      afterAll(async () => {
        await repository?.close();
        if (peer !== repository) await peer?.close();
        if (!databaseCreated) return;
        const cluster = new PostgresRepository(adminUrl!);
        try {
          await cluster.pool.query(`DROP DATABASE "${database}" WITH (FORCE)`);
        } finally {
          await cluster.close();
        }
      });

      async function fixture() {
        const f = await presentationAssistanceFixture(repository);
        owners.add(f.actor.userId);
        return f;
      }

      it("serializes workspace and operation caps across workers and permits independent workspaces", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const outline = await f.jobs.create(f.create());
        const round = () => reservation(job.workspaceId, job.id, f.now);
        const concurrent = await Promise.all(
          Array.from({ length: 8 }, (_, index) =>
            (index % 2 ? peerAttempts : attempts).reserve({ ...round(), concurrentLimit: 2 }),
          ),
        );
        expect(concurrent.filter((result) => result === "reserved")).toHaveLength(2);
        expect(concurrent.filter((result) => result === "concurrency")).toHaveLength(6);
        expect(
          await attempts.reserve({
            ...reservation(job.workspaceId, outline.job.id, f.now, "presentation_outline"),
            monthlyLimit: 3,
          }),
        ).toBe("reserved");
        expect(
          await peerAttempts.reserve({ ...round(), concurrentLimit: 3, monthlyLimit: 3 }),
        ).toBe("budget");

        const other = await fixture();
        const otherRound = await repository.createAuthoringJob(other.legacy());
        const otherOutline = await other.jobs.create(other.create());
        expect(
          (
            await Promise.all([
              attempts.reserve({
                ...reservation(otherRound.workspaceId, otherRound.id, other.now),
                monthlyLimit: 1,
              }),
              peerAttempts.reserve({
                ...reservation(
                  otherRound.workspaceId,
                  otherOutline.job.id,
                  other.now,
                  "presentation_outline",
                ),
                monthlyLimit: 1,
              }),
            ])
          ).sort(),
        ).toEqual(["budget", "reserved"]);
      });

      it("keeps expired attempts charged, refunds known cancellations and fences duplicate finishing", async () => {
        const f = await fixture();
        const month = new Date("2030-01-01T00:00:00.000Z");
        const job = await repository.createAuthoringJob({
          ...f.legacy(),
          createdAt: month,
          updatedAt: month,
          availableAt: month,
          expiresAt: new Date("2030-01-01T04:00:00.000Z"),
        });
        const first = { ...reservation(job.workspaceId, job.id, month), monthlyLimit: 2 };
        expect(await attempts.getMonthlyAttemptUsage(job.workspaceId, month)).toBe(0);
        expect(await attempts.reserve(first)).toBe("reserved");
        expect(await peerAttempts.getMonthlyAttemptUsage(job.workspaceId, first.expiresAt)).toBe(1);
        expect(await peerAttempts.reserve(first)).toBe("unavailable");
        expect(
          await attempts.finish({ ...first, now: first.expiresAt, outcome: "timed_out" }),
        ).toBe(false);
        expect(
          await peerAttempts.reserve({
            ...reservation(job.workspaceId, job.id, first.expiresAt),
            monthlyLimit: 1,
          }),
        ).toBe("budget");

        const second = {
          ...reservation(job.workspaceId, job.id, first.expiresAt),
          monthlyLimit: 2,
        };
        expect(await attempts.reserve(second)).toBe("reserved");
        expect(
          (
            await Promise.all([
              attempts.finish({ ...second, outcome: "canceled", route: "legacy" }),
              peerAttempts.finish({ ...second, outcome: "canceled" }),
            ])
          ).sort(),
        ).toEqual([false, true]);
        expect(await peerAttempts.getMonthlyAttemptUsage(job.workspaceId, first.expiresAt)).toBe(1);
        const replacement = { ...second, attemptId: randomUUID() };
        expect(await peerAttempts.reserve(replacement)).toBe("reserved");
        expect(
          await attempts.finish({ ...replacement, outcome: "rate_limited", route: "fallback" }),
        ).toBe(true);
        expect(await peerAttempts.reserve({ ...replacement, attemptId: randomUUID() })).toBe(
          "budget",
        );
        expect(await peerAttempts.getMonthlyAttemptUsage(job.workspaceId, first.expiresAt)).toBe(2);

        const usage = await attempts.summary(first.expiresAt);
        expect(usage.map((row) => row.operation)).toEqual(authoringAiOperations);
        expect(usage[0]).toEqual({
          operation: "round_source",
          active: 0,
          attempts: 2,
          uncertain: 1,
          outcomes: { canceled: 1, rate_limited: 1 },
          routes: { fallback: 1 },
          usage: {
            reported: 0,
            pending: 0,
            missing: 0,
            unmetered: 2,
            unpriced: 0,
            overLimit: 0,
            budgetExceeded: 0,
            reconciled: 0,
            inputTokens: "0",
            outputTokens: "0",
            reservedTokens: "0",
            estimatedUsdMicros: "0",
            reservedUsdMicros: "0",
            billedUsdMicros: "0",
          },
          queued: 1,
          oldestQueuedAgeSeconds: 60,
        });
        const aggregate = JSON.stringify(usage);
        for (const privateValue of [
          first.attemptId,
          job.id,
          job.workspaceId,
          f.actor.userId,
          job.sourceText,
        ])
          expect(aggregate).not.toContain(privateValue);
      });

      it("keeps live slots across UTC month rollover and removes old expired accounting in batches", async () => {
        const f = await fixture();
        const now = new Date("2030-12-31T23:59:59.000Z");
        const midnight = new Date("2031-01-01T00:00:00.000Z");
        const job = await repository.createAuthoringJob({
          ...f.legacy(),
          createdAt: now,
          updatedAt: now,
          availableAt: now,
          expiresAt: new Date("2031-01-01T04:00:00.000Z"),
        });
        const first = {
          ...reservation(job.workspaceId, job.id, now),
          monthlyLimit: 1,
          usage: uncappedUsage,
        };
        expect(await attempts.reserve(first)).toBe("reserved");
        expect(
          await peerAttempts.reserve({
            ...reservation(job.workspaceId, job.id, midnight),
            monthlyLimit: 1,
          }),
        ).toBe("concurrency");
        expect((await attempts.summary(midnight))[0]).toMatchObject({ active: 1, attempts: 0 });
        const next = { ...reservation(job.workspaceId, job.id, first.expiresAt), monthlyLimit: 1 };
        expect(await attempts.reserve(next)).toBe("reserved");
        await repository.purgeExpired(new Date("2031-01-02T00:00:00.000Z"));
        expect(await repository.getAuthoringJob(job.workspaceId, job.id)).toBeNull();
        expect((await attempts.summary(now))[0]).toMatchObject({ attempts: 1 });
        const reconciliationList = { month: now, billingKey, limit: 1 };
        expect(await attempts.listUsageForReconciliation(reconciliationList)).toHaveLength(1);
        await repository.purgeExpired(new Date("2031-02-01T00:00:00.000Z"));
        expect((await attempts.summary(now))[0]).toMatchObject({ attempts: 0 });
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({ attempts: 1 });
        expect(await attempts.listUsageForReconciliation(reconciliationList)).toEqual([]);
      });

      it("atomically reserves token and USD ceilings across queues and settles only valid reported usage", async () => {
        const f = await fixture();
        const round = await repository.createAuthoringJob(f.legacy());
        const outline = await f.jobs.create(f.create());
        const budget = { ...uncappedUsage, monthlyTokenLimit: 240, monthlyUsdMicrosLimit: 28 };
        const metered = Array.from({ length: 6 }, (_, index) => ({
          ...reservation(
            f.actor.workspaceId,
            index % 2 ? outline.job.id : round.id,
            f.now,
            index % 2 ? "presentation_outline" : "round_source",
          ),
          monthlyLimit: 6,
          concurrentLimit: 6,
          usage: budget,
        }));
        const results = await Promise.all(
          metered.map((input, index) => (index % 2 ? attempts : peerAttempts).reserve(input)),
        );
        const allowed = metered.filter((_input, index) => results[index] === "reserved");
        const deferred = metered.filter((_input, index) => results[index] === "budget");
        expect(allowed).toHaveLength(2);
        expect(deferred).toHaveLength(4);
        expect(await attempts.getMonthlyAttemptUsage(f.actor.workspaceId, f.now)).toBe(2);
        expect(
          await Promise.all(
            deferred.map((input) =>
              peerAttempts.finish({ ...finishInput(input), outcome: "canceled" }),
            ),
          ),
        ).toEqual([false, false, false, false]);
        expect((await attempts.summary(f.now)).every((row) => !row.outcomes.canceled)).toBe(true);
        const [reported, missing] = [allowed[0]!, allowed[1]!];
        const replacement = deferred[0]!;
        expect(await peerAttempts.reserve(reported)).toBe("unavailable");
        expect(
          await attempts.finish({
            ...reported,
            outcome: "invalid_response",
            usage: { inputTokens: 8, outputTokens: 9, providerRequestId: "invalid-output-answer" },
          }),
        ).toBe(true);
        expect(
          await peerAttempts.finish({
            ...missing,
            outcome: "timed_out",
            usage: { inputTokens: -1, outputTokens: 9 },
            providerRequestId: "bad-usage-answer",
          }),
        ).toBe(true);
        expect(await attempts.reserve(replacement)).toBe("budget");
        expect(
          await peerAttempts.reserve({
            ...replacement,
            usage: { ...budget, monthlyTokenLimit: 257 },
          }),
        ).toBe("budget");
        expect(
          await attempts.reserve({
            ...replacement,
            usage: { ...budget, monthlyUsdMicrosLimit: 31 },
          }),
        ).toBe("budget");
        const raised = { ...budget, monthlyTokenLimit: 257, monthlyUsdMicrosLimit: 31 };
        expect(await attempts.reserve({ ...replacement, usage: raised })).toBe("reserved");
        expect(
          await peerAttempts.finish({ ...finishInput(replacement), outcome: "canceled" }),
        ).toBe(true);
        expect(await attempts.reserve({ ...deferred[1]!, usage: raised })).toBe("reserved");
        const list = { billingKey, month: f.now, limit: 10 };
        const rows = await attempts.listUsageForReconciliation(list);
        expect(rows).toHaveLength(3);
        expect(rows.find((row) => row.attemptId === reported.attemptId)).toMatchObject({
          outcome: "invalid_response",
          route: "primary",
          providerRequestId: "invalid-output-answer",
          inputTokens: 8,
          outputTokens: 9,
          estimatedUsdMicros: "3",
          reservedUsdMicros: "14",
        });
        expect(rows.find((row) => row.attemptId === missing.attemptId)).toMatchObject({
          outcome: "timed_out",
          providerRequestId: "bad-usage-answer",
          inputTokens: null,
          outputTokens: null,
          estimatedUsdMicros: null,
        });
        const page = await peerAttempts.listUsageForReconciliation({ ...list, limit: 1 });
        expect(page).toEqual(rows.slice(0, 1));
        expect(
          await peerAttempts.listUsageForReconciliation({
            ...list,
            afterAttemptId: page[0]!.attemptId,
          }),
        ).toEqual(rows.slice(1));

        const summary = await attempts.summary(f.now);
        expect(summary.reduce((total, row) => total + row.usage.reported, 0)).toBe(1);
        expect(summary.reduce((total, row) => total + row.usage.missing, 0)).toBe(1);
        expect(summary.reduce((total, row) => total + row.usage.pending, 0)).toBe(1);
        expect(summary.reduce((total, row) => total + BigInt(row.usage.reservedTokens), 0n)).toBe(
          240n,
        );
        expect(
          summary.reduce((total, row) => total + BigInt(row.usage.reservedUsdMicros), 0n),
        ).toBe(28n);
        expect(JSON.stringify(summary)).not.toMatch(/invalid-output-answer|bad-usage-answer/);
      });

      it("checks token and USD capacity without locking or reserving an attempt", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const input = reservation(job.workspaceId, job.id, f.now);
        const budget = { ...uncappedUsage, monthlyTokenLimit: 120, monthlyUsdMicrosLimit: 14 };
        const check = { workspaceId: job.workspaceId, now: f.now, ...budget };
        let reader = peerAttempts;
        let readOnly: PostgresRepository | undefined;
        if (backend === "postgres") {
          const runtime = new URL(runtimeUrl!);
          runtime.pathname = `/${database}`;
          runtime.searchParams.set("options", "-c default_transaction_read_only=on");
          readOnly = new PostgresRepository(runtime.toString());
          reader = createAuthoringAiAttemptRepository(readOnly);
        }
        try {
          expect(await reader.checkUsageCapacity(check)).toBe("available");
          expect(await reader.checkUsageCapacity({ ...check, monthlyTokenLimit: 119 })).toBe(
            "budget",
          );
          expect(await reader.checkUsageCapacity({ ...check, monthlyUsdMicrosLimit: 13 })).toBe(
            "budget",
          );
          expect(await reader.checkUsageCapacity({ ...check, workspaceId: randomUUID() })).toBe(
            "unavailable",
          );
          expect(await attempts.getMonthlyAttemptUsage(job.workspaceId, f.now)).toBe(0);
          expect(await attempts.reserve({ ...input, usage: budget })).toBe("reserved");
          expect(await reader.checkUsageCapacity(check)).toBe("budget");
          expect(await attempts.getMonthlyAttemptUsage(job.workspaceId, f.now)).toBe(1);
        } finally {
          await readOnly?.close();
        }
      });

      it("releases expired usage only when the caller confirms there was no provider send", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const budget = { ...uncappedUsage, monthlyTokenLimit: 120, monthlyUsdMicrosLimit: 14 };
        const first = reservation(job.workspaceId, job.id, f.now);
        const expired = {
          ...finishInput(first),
          now: first.expiresAt,
          outcome: "canceled" as const,
        };
        expect(await attempts.reserve({ ...first, usage: budget })).toBe("reserved");
        expect(await attempts.finish({ ...expired, now: new Date(first.now.getTime() - 1) })).toBe(
          false,
        );
        expect(await attempts.finish({ ...expired, providerRequestId: "sent-request" })).toBe(
          false,
        );
        expect(
          await attempts.finish({ ...expired, usage: { inputTokens: 0, outputTokens: 0 } }),
        ).toBe(false);
        expect(await attempts.finish({ ...expired, outcome: "timed_out" })).toBe(false);

        const replacement = {
          ...reservation(job.workspaceId, job.id, first.expiresAt),
          usage: budget,
        };
        expect(await peerAttempts.reserve(replacement)).toBe("budget");
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({
          uncertain: 1,
          usage: { missing: 1, reservedTokens: "120", reservedUsdMicros: "14" },
        });
        expect(await peerAttempts.finish(expired)).toBe(true);
        expect(await attempts.finish(expired)).toBe(false);
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({
          attempts: 0,
          uncertain: 0,
          outcomes: { canceled: 1 },
          usage: { missing: 0, reservedTokens: "0", reservedUsdMicros: "0" },
        });
        expect(await peerAttempts.reserve(replacement)).toBe("reserved");
      });

      it("reconciles verified requests once and keeps token holds when a report was missing", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const budget = { ...uncappedUsage, monthlyUsdMicrosLimit: 50 };
        const records = Array.from({ length: 3 }, () => ({
          ...reservation(job.workspaceId, job.id, f.now),
          concurrentLimit: 3,
          usage: budget,
        }));
        for (const record of records) expect(await attempts.reserve(record)).toBe("reserved");
        const [reported, abandoned, duplicate] = [records[0]!, records[1]!, records[2]!];
        expect(
          await attempts.finish({
            ...reported,
            outcome: "succeeded",
            usage: { inputTokens: 1, outputTokens: 0, providerRequestId: "verified-id" },
          }),
        ).toBe(true);
        expect(
          await peerAttempts.finish({
            ...duplicate,
            outcome: "succeeded",
            usage: { inputTokens: 0, outputTokens: 0, providerRequestId: "verified-id" },
          }),
        ).toBe(true);
        const settle = {
          attemptId: reported.attemptId,
          billingKey,
          providerRequestId: "verified-id",
          billedUsdMicros: 0,
          month: f.now,
          now: f.now,
        };
        expect(await attempts.reconcileUsage({ ...settle, providerRequestId: "wrong-id" })).toBe(
          "conflict",
        );
        expect(await attempts.reconcileUsage({ ...settle, month: new Date("2000-01-01") })).toBe(
          "unavailable",
        );
        expect(
          (
            await Promise.all([
              attempts.reconcileUsage(settle),
              peerAttempts.reconcileUsage(settle),
            ])
          ).sort(),
        ).toEqual(["reconciled", "unchanged"]);
        expect(await attempts.reconcileUsage({ ...settle, billedUsdMicros: 1 })).toBe("conflict");
        expect(await attempts.reconcileUsage({ ...settle, attemptId: duplicate.attemptId })).toBe(
          "conflict",
        );
        const expired = {
          ...settle,
          attemptId: abandoned.attemptId,
          providerRequestId: "verified-timeout-id",
          billedUsdMicros: 51,
        };
        expect(await attempts.reconcileUsage(expired)).toBe("unavailable");
        expect(await attempts.reconcileUsage({ ...expired, now: abandoned.expiresAt })).toBe(
          "reconciled",
        );
        expect(
          await attempts.finish({
            ...finishInput(abandoned),
            now: abandoned.expiresAt,
            outcome: "canceled",
          }),
        ).toBe(false);
        expect((await attempts.summary(abandoned.expiresAt))[0]?.usage).toMatchObject({
          reported: 2,
          missing: 1,
          reservedTokens: "120",
          estimatedUsdMicros: "0",
          reservedUsdMicros: "0",
          billedUsdMicros: "51",
          overLimit: 1,
          budgetExceeded: 1,
          reconciled: 2,
        });
        const next = reservation(job.workspaceId, job.id, abandoned.expiresAt);
        expect(
          await attempts.reserve({
            ...next,
            usage: { ...budget, monthlyUsdMicrosLimit: 100 },
          }),
        ).toBe("budget");
        expect(
          await attempts.reserve({
            ...next,
            usage: {
              ...budget,
              monthlyUsdMicrosLimit: 120,
              basis: { ...usageBasis, inputUsdMicrosPerMillion: 500_000 },
            },
          }),
        ).toBe("reserved");
      });

      it("keeps exact report totals above ceilings, withholds further capped calls and records unpriced use", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const report = {
          ...reservation(job.workspaceId, job.id, f.now),
          usage: {
            ...uncappedUsage,
            basis: {
              ...usageBasis,
              inputUsdMicrosPerMillion: 1_000_000_000,
              outputUsdMicrosPerMillion: 1_000_000_000,
            },
            monthlyTokenLimit: 120,
          },
        };
        expect(await attempts.reserve(report)).toBe("reserved");
        expect(
          await attempts.finish({
            ...report,
            outcome: "succeeded",
            usage: { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: Number.MAX_SAFE_INTEGER },
          }),
        ).toBe(true);
        expect((await attempts.summary(f.now))[0]?.usage).toMatchObject({
          reported: 1,
          overLimit: 1,
          budgetExceeded: 1,
          inputTokens: "9007199254740991",
          outputTokens: "9007199254740991",
          estimatedUsdMicros: "18014398509481982000",
        });
        const next = reservation(job.workspaceId, job.id, f.now);
        expect(
          await peerAttempts.reserve({
            ...next,
            usage: {
              ...report.usage,
              monthlyTokenLimit: null,
              monthlyUsdMicrosLimit: 1_000_000_000_000,
            },
          }),
        ).toBe("budget");
        const unpriced: AuthoringAiUsageBudget = {
          ...uncappedUsage,
          basis: {
            ...usageBasis,
            route: "legacy",
            inputUsdMicrosPerMillion: null,
            outputUsdMicrosPerMillion: null,
          },
        };
        expect(
          await peerAttempts.reserve({ ...next, usage: { ...unpriced, monthlyUsdMicrosLimit: 1 } }),
        ).toBe("unavailable");
        expect(await peerAttempts.reserve({ ...next, usage: unpriced })).toBe("reserved");
        expect(
          await peerAttempts.finish({
            ...next,
            outcome: "succeeded",
            usage: { inputTokens: 0, outputTokens: 0 },
            providerRequestId: "bad/unsafe-id",
          }),
        ).toBe(true);
        expect((await attempts.summary(f.now))[0]?.usage).toMatchObject({
          reported: 2,
          unpriced: 1,
        });
        expect(
          (await attempts.listUsageForReconciliation({ month: f.now, billingKey, limit: 10 })).find(
            (row) => row.attemptId === next.attemptId,
          ),
        ).toMatchObject({ providerRequestId: null, inputTokens: 0, estimatedUsdMicros: null });
      });

      it("ties attempts to the actual queue and cleans up on workspace deletion", async () => {
        const f = await fixture();
        const presentation = await questionSuggestionsFixture(repository);
        owners.add(presentation.actor.userId);
        const outline = await f.jobs.create(f.create());
        const round = await repository.createAuthoringJob(f.legacy());
        const text = await presentation.textJobs.create(presentation.textCreate());
        const question = await presentation.jobs.create(presentation.create());
        const accepted = [
          { ...reservation(f.actor.workspaceId, round.id, f.now), usage: uncappedUsage },
          reservation(f.actor.workspaceId, outline.job.id, f.now, "presentation_outline"),
          reservation(
            presentation.actor.workspaceId,
            text.job.id,
            presentation.now,
            "presentation_text",
          ),
          reservation(
            presentation.actor.workspaceId,
            question.job.id,
            presentation.now,
            "presentation_questions",
          ),
        ];
        const first = accepted[0]!;
        expect(await attempts.reserve({ ...first, jobId: randomUUID() })).toBe("unavailable");
        expect(await attempts.reserve({ ...first, expiresAt: new Date(NaN) })).toBe("unavailable");
        expect(await attempts.reserve({ ...first, expiresAt: first.now })).toBe("unavailable");
        expect(
          await attempts.reserve({
            ...first,
            expiresAt: new Date(first.now.getTime() + 600_001),
          }),
        ).toBe("unavailable");
        expect(
          await attempts.reserve({ ...first, workspaceId: presentation.actor.workspaceId }),
        ).toBe("unavailable");
        expect(await attempts.reserve({ ...accepted[1]!, operation: "presentation_text" })).toBe(
          "unavailable",
        );
        expect(await attempts.reserve({ ...accepted[1]!, operation: "round_source" })).toBe(
          "unavailable",
        );
        expect(await Promise.all(accepted.map((input) => attempts.reserve(input)))).toEqual([
          "reserved",
          "reserved",
          "reserved",
          "reserved",
        ]);
        const beforeDeletion = { month: f.now, billingKey, limit: 1 };
        expect(await attempts.listUsageForReconciliation(beforeDeletion)).toHaveLength(1);
        expect(
          await peerAttempts.finish({
            ...finishInput(first),
            workspaceId: presentation.actor.workspaceId,
            outcome: "succeeded",
          }),
        ).toBe(false);
        expect(
          await peerAttempts.finish({
            ...finishInput(first),
            now: new Date(first.now.getTime() - 1),
            outcome: "succeeded",
          }),
        ).toBe(false);

        if (repository instanceof PostgresRepository) {
          const scoped = await repository.pool.connect();
          try {
            await scoped.query("BEGIN");
            await scoped.query("SELECT set_config('app.workspace_id', $1, true)", [
              first.workspaceId,
            ]);
            const results = await scoped.query("SELECT attempt_id FROM authoring_ai_attempts");
            expect(results.rowCount).toBe(0);
          } finally {
            await scoped.query("ROLLBACK");
            scoped.release();
          }
        }
        expect((await attempts.summary(presentation.now)).map(({ queued }) => queued)).toEqual([
          1, 1, 1, 1,
        ]);
        await repository.deleteAccount(f.actor.userId);
        owners.delete(f.actor.userId);
        expect(await peerAttempts.finish({ ...finishInput(first), outcome: "succeeded" })).toBe(
          false,
        );
        expect(await attempts.listUsageForReconciliation(beforeDeletion)).toEqual([]);
        expect((await attempts.summary(presentation.now)).map(({ attempts }) => attempts)).toEqual([
          0, 0, 1, 1,
        ]);
      });
    },
  );
}
