import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { authoringAiOperations, type AuthoringAiOperation } from "@openround/contracts";
import {
  assertRestrictedRuntimeDatabasePrincipal,
  createAuthoringAiAttemptRepository,
  MemoryRepository,
  PostgresRepository,
  type AuthoringAiAttemptRepository,
  type Repository,
  type ReserveAuthoringAiAttempt,
} from "../src/index.js";
import { preparePostgresTestRuntime } from "./support/postgres-test-runtime.js";
import { presentationAssistanceFixture } from "./support/presentation-assistance-conformance.js";
import { questionSuggestionsFixture } from "./support/presentation-question-suggestions-conformance.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;

function reservation(
  workspaceId: string,
  jobId: string,
  now: Date,
  operation: AuthoringAiOperation = "round_source",
): ReserveAuthoringAiAttempt {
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
        expect(await attempts.finish({ ...first, now: first.expiresAt, outcome: "canceled" })).toBe(
          false,
        );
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
        const first = { ...reservation(job.workspaceId, job.id, now), monthlyLimit: 1 };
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
        await repository.purgeExpired(new Date("2031-02-01T00:00:00.000Z"));
        expect((await attempts.summary(now))[0]).toMatchObject({ attempts: 0 });
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({ attempts: 1 });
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
          reservation(f.actor.workspaceId, round.id, f.now),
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
        expect(
          await peerAttempts.finish({
            ...first,
            workspaceId: presentation.actor.workspaceId,
            outcome: "succeeded",
          }),
        ).toBe(false);
        expect(
          await peerAttempts.finish({
            ...first,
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
        expect(await peerAttempts.finish({ ...first, outcome: "succeeded" })).toBe(false);
        expect((await attempts.summary(presentation.now)).map(({ attempts }) => attempts)).toEqual([
          0, 0, 1, 1,
        ]);
      });
    },
  );
}
