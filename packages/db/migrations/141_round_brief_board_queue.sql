-- A worker can claim a Board proposal only if it reads the Board schedule.
ALTER TABLE round_brief_jobs
  ADD COLUMN board_available_at timestamptz CHECK (
    board_available_at IS NULL OR (
      isfinite(board_available_at) AND board_available_at >= created_at
      AND available_at = expires_at AND rewrite_available_at IS NULL
      AND presentation_available_at IS NULL AND survey_available_at IS NULL
    )
  );

CREATE INDEX round_brief_jobs_board_queue
  ON round_brief_jobs ((coalesce(board_available_at, survey_available_at,
    presentation_available_at, rewrite_available_at, available_at)), created_at)
  WHERE status = 'pending';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT INSERT (board_available_at), UPDATE (board_available_at)
      ON round_brief_jobs TO openround_runtime;
  END IF;
END $$;
