-- Older worker schedules leave Survey proposals unavailable through expiry.
ALTER TABLE round_brief_jobs
  ADD COLUMN survey_available_at timestamptz CHECK (
    survey_available_at IS NULL OR (
      isfinite(survey_available_at) AND survey_available_at >= created_at
      AND available_at = expires_at AND rewrite_available_at IS NULL
      AND presentation_available_at IS NULL
    )
  );

CREATE INDEX round_brief_jobs_survey_queue
  ON round_brief_jobs ((coalesce(survey_available_at, presentation_available_at,
    rewrite_available_at, available_at)), created_at)
  WHERE status = 'pending';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT INSERT (survey_available_at), UPDATE (survey_available_at)
      ON round_brief_jobs TO openround_runtime;
  END IF;
END $$;
