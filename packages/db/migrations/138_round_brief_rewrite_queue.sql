-- Keep rewrites ineligible for workers that only know the original queue schedule.
ALTER TABLE round_brief_jobs
  ADD COLUMN rewrite_available_at timestamptz CHECK (
    rewrite_available_at IS NULL OR (
      isfinite(rewrite_available_at) AND rewrite_available_at >= created_at AND available_at = expires_at
    )
  );

CREATE INDEX round_brief_jobs_rewrite_queue
  ON round_brief_jobs ((coalesce(rewrite_available_at, available_at)), created_at)
  WHERE status = 'pending';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT INSERT (rewrite_available_at), UPDATE (rewrite_available_at)
      ON round_brief_jobs TO openround_runtime;
  END IF;
END $$;
