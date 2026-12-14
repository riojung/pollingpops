import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresRepository } from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!(adminUrl && runtimeUrl))("Round summary approval database grants", () => {
  const database = `round_summary_grants_${randomUUID().replaceAll("-", "")}`;
  let created = false;
  let runtime: PostgresRepository;

  beforeAll(async () => {
    await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
    const cluster = new PostgresRepository(adminUrl!);
    try {
      await cluster.pool.query(`CREATE DATABASE "${database}"`);
      created = true;
    } finally {
      await cluster.close();
    }

    const admin = new URL(adminUrl!);
    const login = new URL(runtimeUrl!);
    admin.pathname = login.pathname = `/${database}`;
    const migration = new PostgresRepository(admin.toString());
    try {
      await migration.migrate();
    } finally {
      await migration.close();
    }
    runtime = new PostgresRepository(login.toString());
  }, 60_000);

  afterAll(async () => {
    await runtime?.close();
    if (created) {
      const cluster = new PostgresRepository(adminUrl!);
      try {
        await dropPostgresTestDatabase(cluster.pool, database);
      } finally {
        await cluster.close();
      }
    }
  });

  it("limits runtime writes to approval and draft columns", async () => {
    const role = await runtime.pool.query(`
      SELECT rolsuper, rolbypassrls,
        pg_has_role(current_user, 'openround_runtime', 'USAGE') AS inherits_runtime
      FROM pg_roles WHERE rolname = current_user
    `);
    expect(role.rows).toEqual([{ rolsuper: false, rolbypassrls: false, inherits_runtime: true }]);

    const privileges = await runtime.pool.query(`
      SELECT
        has_table_privilege('public.round_summary_approvals', 'SELECT') AS can_select,
        has_table_privilege('public.round_summary_approvals', 'DELETE') AS can_delete,
        has_table_privilege('public.round_summary_approvals', 'INSERT') AS can_insert,
        has_table_privilege('public.round_summary_approvals', 'UPDATE') AS can_update,
        array_agg(attname::text ORDER BY attnum)
          FILTER (WHERE has_column_privilege(attrelid, attnum, 'INSERT')) AS insert_columns,
        array_agg(attname::text ORDER BY attnum)
          FILTER (WHERE has_column_privilege(attrelid, attnum, 'UPDATE')) AS update_columns
      FROM pg_attribute
      WHERE attrelid = 'public.round_summary_approvals'::regclass
        AND attnum > 0 AND NOT attisdropped
    `);
    expect(privileges.rows).toEqual([
      {
        can_select: true,
        can_delete: true,
        can_insert: false,
        can_update: false,
        insert_columns: [
          "id",
          "workspace_id",
          "actor_id",
          "session_id",
          "quiz_version_id",
          "report_id",
          "report_revision",
          "disclosure_revision",
          "evidence_revision",
          "evidence_ids",
          "created_at",
          "expires_at",
        ],
        update_columns: ["draft_observations", "draft_next_step_ids", "draft_saved_at"],
      },
    ]);
  });
});
