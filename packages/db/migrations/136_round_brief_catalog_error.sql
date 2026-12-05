ALTER TABLE round_brief_jobs
  DROP CONSTRAINT round_brief_jobs_error_code_check,
  ADD CONSTRAINT round_brief_jobs_error_code_check CHECK (error_code IN (
    'ROUND_BRIEF_GENERATION_FAILED',
    'ROUND_BRIEF_GENERATION_UNAVAILABLE',
    'ROUND_BRIEF_HISTORY_STALE',
    'ROUND_BRIEF_CATALOG_STALE'
  ));
