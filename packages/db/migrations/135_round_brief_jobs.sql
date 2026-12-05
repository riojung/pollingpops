ALTER TABLE authoring_admission_receipts
  DROP CONSTRAINT authoring_admission_receipts_kind_check,
  ADD CONSTRAINT authoring_admission_receipts_kind_check
    CHECK (kind IN ('legacy', 'presentation', 'round_brief'));

ALTER TABLE workspaces
  DROP CONSTRAINT workspaces_authoring_ai_disabled_operations_check,
  ADD CONSTRAINT workspaces_authoring_ai_disabled_operations_check CHECK (
    authoring_ai_disabled_operations <@ ARRAY[
      'round_source', 'round_brief', 'presentation_outline', 'presentation_text', 'presentation_questions'
    ]::text[]
  );

ALTER TABLE authoring_ai_provider_registry
  DROP CONSTRAINT authoring_ai_provider_registry_operations_check,
  ADD CONSTRAINT authoring_ai_provider_registry_operations_check CHECK (
    operations <@ ARRAY[
      'round_source', 'round_brief', 'presentation_outline', 'presentation_text', 'presentation_questions'
    ]::text[]
  );

ALTER TABLE authoring_ai_attempts
  DROP CONSTRAINT authoring_ai_attempts_operation_check,
  ADD CONSTRAINT authoring_ai_attempts_operation_check
    CHECK (operation IN (
      'round_source', 'round_brief', 'presentation_outline', 'presentation_text', 'presentation_questions'
    )),
  ALTER COLUMN admission_kind SET EXPRESSION AS (
    CASE operation WHEN 'round_source' THEN 'legacy' WHEN 'round_brief' THEN 'round_brief' ELSE 'presentation' END
  );

CREATE TABLE round_brief_jobs (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  turn_digest text NOT NULL CHECK (turn_digest ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'ready', 'failed', 'expired', 'canceled')),
  -- JSON preserves escaped code units so approved text and exact citations round trip unchanged.
  payload json CHECK (json_typeof(payload) = 'object'),
  history_expires_at timestamptz CHECK (isfinite(history_expires_at)),
  output json CHECK (json_typeof(output) = 'object'),
  error_code text CHECK (error_code IN (
    'ROUND_BRIEF_GENERATION_FAILED', 'ROUND_BRIEF_GENERATION_UNAVAILABLE', 'ROUND_BRIEF_HISTORY_STALE'
  )),
  created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
  updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  available_at timestamptz NOT NULL CHECK (isfinite(available_at)),
  lease_token uuid,
  lease_until timestamptz CHECK (isfinite(lease_until)),
  dispatch_started boolean NOT NULL DEFAULT false,
  PRIMARY KEY (workspace_id, id),
  CHECK (expires_at > created_at AND expires_at - created_at <= interval '10 minutes'),
  CHECK (updated_at >= created_at AND available_at >= created_at),
  CHECK ((status IN ('pending', 'processing')) = (payload IS NOT NULL)),
  CHECK ((status = 'ready') = (output IS NOT NULL)),
  CHECK ((status = 'failed') = (error_code IS NOT NULL)),
  CHECK ((status = 'processing') = (lease_token IS NOT NULL)),
  CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
  CHECK (NOT dispatch_started OR status = 'processing'),
  CHECK (history_expires_at IS NULL OR (payload IS NOT NULL AND history_expires_at > created_at))
);

CREATE INDEX round_brief_jobs_actor ON round_brief_jobs(actor_id);
CREATE INDEX round_brief_jobs_queue ON round_brief_jobs(available_at, created_at)
  WHERE status = 'pending';
CREATE INDEX round_brief_jobs_lease ON round_brief_jobs(lease_until)
  WHERE status = 'processing';
CREATE INDEX round_brief_jobs_expiry ON round_brief_jobs(expires_at);

ALTER TABLE round_brief_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE round_brief_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY round_brief_jobs_system ON round_brief_jobs
  USING (current_setting('app.system_access', true) = 'on')
  WITH CHECK (current_setting('app.system_access', true) = 'on');

CREATE TABLE round_brief_cancellations (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  PRIMARY KEY (workspace_id, id, actor_id)
);
CREATE INDEX round_brief_cancellations_actor ON round_brief_cancellations(actor_id);
CREATE INDEX round_brief_cancellations_expiry ON round_brief_cancellations(expires_at);

ALTER TABLE round_brief_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE round_brief_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY round_brief_cancellations_system ON round_brief_cancellations
  USING (current_setting('app.system_access', true) = 'on')
  WITH CHECK (current_setting('app.system_access', true) = 'on');

CREATE FUNCTION record_round_brief_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.authoring_admission_receipts(workspace_id, kind, job_id, created_at)
  VALUES (NEW.workspace_id, 'round_brief', NEW.id, NEW.created_at);
  RETURN NEW;
END;
$$;
CREATE TRIGGER round_brief_job_admitted AFTER INSERT ON round_brief_jobs
  FOR EACH ROW EXECUTE FUNCTION record_round_brief_admission();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE ALL ON round_brief_jobs FROM openround_runtime;
    REVOKE ALL ON round_brief_cancellations FROM openround_runtime;
    GRANT SELECT, INSERT, DELETE, UPDATE (expires_at) ON round_brief_cancellations TO openround_runtime;
    GRANT SELECT, DELETE ON round_brief_jobs TO openround_runtime;
    GRANT INSERT (
      workspace_id, id, actor_id, session_id, request_hash, turn_digest, payload, history_expires_at,
      created_at, updated_at, expires_at, available_at
    ) ON round_brief_jobs TO openround_runtime;
    GRANT UPDATE (
      status, payload, history_expires_at, output, error_code, updated_at, available_at,
      lease_token, lease_until, dispatch_started
    ) ON round_brief_jobs TO openround_runtime;
  END IF;
END $$;
