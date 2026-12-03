ALTER TABLE authoring_jobs
  ADD COLUMN request_contract jsonb,
  ADD COLUMN applied_round_id uuid,
  ADD CHECK (request_contract IS NULL OR (
    jsonb_typeof(request_contract) = 'object'
    AND request_contract ?& ARRAY[
      'schemaVersion', 'requestId', 'operation', 'destination', 'sourceDigest',
      'inputLocale', 'outputLocale', 'promptVersion', 'outputSchemaVersion'
    ]
    AND request_contract - ARRAY[
      'schemaVersion', 'requestId', 'operation', 'destination', 'sourceDigest',
      'inputLocale', 'outputLocale', 'promptVersion', 'outputSchemaVersion'
    ] = '{}'::jsonb
    AND request_contract->'schemaVersion' = '1'::jsonb
    AND request_contract->>'requestId' ~
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND request_contract->>'operation' = 'round_source'
    AND request_contract->>'destination' = 'source_proposal'
    AND request_contract->>'sourceDigest' = source_digest
    AND request_contract->'inputLocale' = 'null'::jsonb
    AND request_contract->'outputLocale' = 'null'::jsonb
    AND request_contract->'promptVersion' = '1'::jsonb
    AND request_contract->'outputSchemaVersion' = '1'::jsonb
  ) IS TRUE);

-- Keep the applied identity when a destination deletion clears applied_quiz_id.
SELECT set_config('app.system_access', 'on', true);
UPDATE authoring_jobs SET applied_round_id = applied_quiz_id WHERE applied_quiz_id IS NOT NULL;
CREATE INDEX authoring_jobs_created_by ON authoring_jobs (created_by);
CREATE INDEX authoring_jobs_keyed_processing_queue_idx ON authoring_jobs (available_at, created_at)
  WHERE status = 'processing' AND request_contract IS NOT NULL;

CREATE TABLE authoring_round_apply_receipts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mutation_id uuid NOT NULL,
  job_id uuid NOT NULL,
  apply_hash text NOT NULL CHECK (apply_hash ~ '^[0-9a-f]{64}$'),
  quiz_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, actor_id, mutation_id)
);
CREATE INDEX authoring_round_apply_receipts_actor ON authoring_round_apply_receipts (actor_id);
ALTER TABLE authoring_round_apply_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE authoring_round_apply_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON authoring_round_apply_receipts
  USING (
    current_setting('app.system_access', true) = 'on'
    OR workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
  )
  WITH CHECK (
    current_setting('app.system_access', true) = 'on'
    OR workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
  );

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT SELECT, INSERT, DELETE ON authoring_round_apply_receipts TO openround_runtime;
  END IF;
END $$;
