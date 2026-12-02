CREATE TABLE authoring_ai_provider_registry (
  id text COLLATE "C" NOT NULL CHECK (id <> ''),
  revision integer NOT NULL CHECK (revision > 0),
  provider text NOT NULL,
  model text NOT NULL,
  model_version text NOT NULL,
  processing_region text NOT NULL,
  storage_region text NOT NULL,
  structured_output boolean NOT NULL,
  operations text[] NOT NULL CHECK (
    operations <@ ARRAY[
      'round_source', 'presentation_outline', 'presentation_text', 'presentation_questions'
    ]::text[]
  ),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'tested', 'approved', 'revoked')),
  test_result text CHECK (test_result IN ('passed', 'http_error', 'invalid_response', 'unreachable', 'timed_out')),
  test_actor_id text,
  tested_at timestamptz,
  approval_actor_id text,
  approved_at timestamptz,
  PRIMARY KEY (id, revision),
  CHECK ((status = 'registered') = (test_result IS NULL)),
  CHECK ((test_result IS NULL) = (test_actor_id IS NULL)),
  CHECK ((test_result IS NULL) = (tested_at IS NULL)),
  CHECK ((status = 'approved') = (approval_actor_id IS NOT NULL)),
  CHECK ((approval_actor_id IS NULL) = (approved_at IS NULL)),
  CHECK (status <> 'approved' OR (test_result = 'passed' AND test_actor_id <> approval_actor_id))
);

ALTER TABLE authoring_ai_provider_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE authoring_ai_provider_registry FORCE ROW LEVEL SECURITY;
CREATE POLICY authoring_ai_provider_registry_system ON authoring_ai_provider_registry
  USING (current_setting('app.system_access', true) = 'on')
  WITH CHECK (current_setting('app.system_access', true) = 'on');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON authoring_ai_provider_registry FROM openround_runtime;
    GRANT SELECT ON authoring_ai_provider_registry TO openround_runtime;
    GRANT INSERT (id, revision, provider, model, model_version, processing_region, storage_region,
        structured_output, operations, fingerprint)
      ON authoring_ai_provider_registry TO openround_runtime;
    GRANT UPDATE (version, status, test_result, test_actor_id, tested_at, approval_actor_id, approved_at)
      ON authoring_ai_provider_registry TO openround_runtime;
  END IF;
END $$;
