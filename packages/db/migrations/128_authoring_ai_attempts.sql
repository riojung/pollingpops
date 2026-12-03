-- An admission receipt survives private job/source erasure and cascades on workspace erasure.
CREATE TABLE authoring_ai_attempts (
  attempt_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  job_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN (
    'round_source', 'presentation_outline', 'presentation_text', 'presentation_questions'
  )),
  admission_kind text GENERATED ALWAYS AS (
    CASE WHEN operation = 'round_source' THEN 'legacy' ELSE 'presentation' END
  ) STORED,
  reserved_at timestamptz NOT NULL CHECK (isfinite(reserved_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  outcome text CHECK (outcome IN (
    'canceled', 'succeeded', 'rate_limited', 'timed_out', 'provider_unavailable', 'invalid_response'
  )),
  route text CHECK (route IN ('primary', 'fallback', 'legacy')),
  FOREIGN KEY (workspace_id, admission_kind, job_id)
    REFERENCES authoring_admission_receipts (workspace_id, kind, job_id) ON DELETE CASCADE,
  CHECK (expires_at > reserved_at AND expires_at - reserved_at <= interval '10 minutes'),
  CHECK (route IS NULL OR (outcome IS NOT NULL AND outcome <> 'canceled'))
);

CREATE INDEX authoring_ai_attempts_workspace_month
  ON authoring_ai_attempts (workspace_id, reserved_at) WHERE outcome IS DISTINCT FROM 'canceled';
CREATE INDEX authoring_ai_attempts_workspace_active
  ON authoring_ai_attempts (workspace_id, operation, expires_at) WHERE outcome IS NULL;
CREATE INDEX authoring_ai_attempts_admission
  ON authoring_ai_attempts (workspace_id, admission_kind, job_id);
CREATE INDEX authoring_ai_attempts_retention
  ON authoring_ai_attempts (reserved_at, attempt_id);

ALTER TABLE authoring_ai_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE authoring_ai_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY authoring_ai_attempts_system ON authoring_ai_attempts
  USING (current_setting('app.system_access', true) = 'on')
  WITH CHECK (current_setting('app.system_access', true) = 'on');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON authoring_ai_attempts FROM openround_runtime;
    GRANT SELECT, DELETE ON authoring_ai_attempts TO openround_runtime;
    GRANT INSERT (attempt_id, workspace_id, job_id, operation, reserved_at, expires_at)
      ON authoring_ai_attempts TO openround_runtime;
    GRANT UPDATE (outcome, route) ON authoring_ai_attempts TO openround_runtime;
  END IF;
END $$;
