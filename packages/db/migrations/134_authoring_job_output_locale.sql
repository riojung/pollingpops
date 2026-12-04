-- The v1 request JSON stays readable by older releases.
-- An older worker's candidate query requires available_at <= now < expires_at.
-- Localized jobs keep their real schedule in localized_available_at.
ALTER TABLE authoring_jobs
  ADD COLUMN output_locale text,
  ADD COLUMN localized_available_at timestamptz,
  ADD CHECK (
    (output_locale IS NULL AND localized_available_at IS NULL)
    OR (
      output_locale IS NOT NULL
      AND request_contract IS NOT NULL
      AND openround_presentation_text_language_valid(to_jsonb(output_locale))
      AND localized_available_at IS NOT NULL AND isfinite(localized_available_at)
      AND isfinite(expires_at) AND available_at = expires_at
    )
  );

CREATE INDEX authoring_jobs_effective_queue_idx
  ON authoring_jobs ((COALESCE(localized_available_at, available_at)), created_at)
  WHERE status IN ('pending', 'processing');
CREATE INDEX authoring_jobs_effective_keyed_processing_queue_idx
  ON authoring_jobs ((COALESCE(localized_available_at, available_at)), created_at)
  WHERE status = 'processing' AND request_contract IS NOT NULL;

CREATE FUNCTION guard_authoring_job_output_locale() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.output_locale IS DISTINCT FROM OLD.output_locale THEN
    RAISE check_violation USING MESSAGE = 'Authoring job output locale is immutable';
  END IF;
  -- Older operator builds can still requeue a retained failed job.
  IF OLD.output_locale IS NOT NULL AND OLD.status = 'failed' AND NEW.status = 'pending'
    AND NEW.available_at IS DISTINCT FROM OLD.available_at
  THEN
    NEW.localized_available_at := NEW.available_at;
    NEW.available_at := OLD.available_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER authoring_job_output_locale_guard
  BEFORE UPDATE OF available_at, output_locale ON authoring_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_authoring_job_output_locale();
