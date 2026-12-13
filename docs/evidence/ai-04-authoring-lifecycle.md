# AI authoring lifecycle validation

This work checks the trusted-source queue, in-deck Presentation outline, text and discussion
queues, and Round Brief jobs that share the admission and usage ledger. The tests use synthetic
inputs, in-memory repositories and a disposable PostgreSQL cluster with the restricted runtime
principal.

| Lifecycle event                  | Behavior covered                                                                                                                                                                                                               | Regression evidence                                                                                                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scheduled expiry                 | Retention removes expired trusted-source and Round Brief jobs and clears private Presentation proposal payloads. Jobs that are still within retention remain usable. The scheduled pass works without an editor opening a job. | [Shared retention and ledger suites](../../packages/db/test/authoring-ai-attempts.test.ts)                                                                                                                                                                                                    |
| Expiry while work is in progress | Workers discard late results after their job or lease expires. Round Brief revisions also retain the expiry of the approved history and recheck it when saving output.                                                         | [Trusted-source worker](../../apps/server/test/authoring-worker.test.ts), [Presentation workers](../../apps/server/test/presentation-generation-policy-worker.test.ts), [Round Brief storage and ledger](../../packages/db/test/authoring-ai-attempts.test.ts)                                |
| Account erasure                  | Erasure prevents stale completions from recreating the private job or proposal. Admission and metering records keep the workspace's accounting without keeping prompts and proposals.                                          | [Trusted-source authority](../../packages/db/test/workspace-authoring-ai.test.ts), [Presentation storage](../../packages/db/test/presentation-question-suggestions-postgres.test.ts), [Round Brief storage and ledger](../../packages/db/test/authoring-ai-attempts.test.ts)                  |
| Workspace access changes         | Current editor authority and workspace status fence dispatch, completion and reviewed apply. Round Brief additionally checks the active workspace of its originating session after acquiring locks.                            | [Trusted-source authority](../../packages/db/test/workspace-authoring-ai.test.ts), [Presentation workers](../../apps/server/test/presentation-generation-policy-worker.test.ts), [Round Brief lock races](../../packages/db/test/authoring-ai-attempts.test.ts)                               |
| Accepted applies                 | An authorized editor can recover an exact accepted receipt after the source expires or the original author is removed. A fresh apply still requires an eligible source and current access.                                     | [Round and Recovery Pack conformance](../../packages/db/test/workspace-authoring-ai.test.ts), [Presentation receipt conformance](../../packages/db/test/support/presentation-ai-cancellation-conformance.ts), [Round Brief API](../../apps/server/test/round-brief-generation-routes.test.ts) |

Workspace and organization suspension are current-access fences. Worker polls leave pending
Presentation jobs intact during suspension. Eligible jobs resume with the same admission when
access returns. Trusted-source workers recheck the lease and retention deadline after acquiring
the job lock, including when a concurrent receipt lookup held it past the deadline. A rejected
completion cannot publish its stale output. An attempt that reached a provider remains subject to
normal usage settlement.

The focused server run passed 357 tests. The PostgreSQL 18 run passed 206 tests across the six
database files below, including their memory conformance cases. The separate Recovery Pack
source case also passed. Server and DB type checks and scoped lint passed.

The review fixes passed 145 focused database tests across both stores and 97 worker tests.
The regression cases cover retaining the original admission through suspension, selecting
eligible work beyond the paused candidates, and checking authority and deadlines after lock waits.

## Reproduce the storage checks

Set `TEST_DATABASE_ADMIN_URL` and `TEST_DATABASE_URL` to the administrator and distinct runtime
login in a disposable test cluster. The suite creates and drops fixture databases.

```sh
pnpm --filter @openround/db exec vitest run \
  test/authoring-ai-attempts.test.ts test/workspace-authoring-ai.test.ts \
  test/presentation-assistance-postgres.test.ts test/presentation-text-assistance-postgres.test.ts \
  test/presentation-question-suggestions-postgres.test.ts test/recovery-packs.test.ts \
  --maxWorkers=1 --testTimeout=30000

pnpm --filter @openround/db exec vitest run test/postgres.test.ts \
  -t 'persists source Recovery Packs with approval intent' \
  --maxWorkers=1 --hookTimeout=60000 --testTimeout=30000
```

Hosted-provider lifecycle qualification and facilitator validation remain separate rollout work.
