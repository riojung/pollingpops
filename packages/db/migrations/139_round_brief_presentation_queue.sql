-- Both earlier worker schedules must treat Presentation proposals as unavailable.
ALTER TABLE round_brief_jobs
  ADD COLUMN presentation_available_at timestamptz CHECK (
    presentation_available_at IS NULL OR (
      isfinite(presentation_available_at) AND presentation_available_at >= created_at
      AND available_at = expires_at AND rewrite_available_at IS NULL
    )
  );

CREATE INDEX round_brief_jobs_presentation_queue
  ON round_brief_jobs ((coalesce(presentation_available_at, rewrite_available_at, available_at)), created_at)
  WHERE status = 'pending';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT INSERT (presentation_available_at), UPDATE (presentation_available_at)
      ON round_brief_jobs TO openround_runtime;
  END IF;
END $$;
