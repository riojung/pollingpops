-- An older runtime still sees a terminal failure and can expire or erase the row.
ALTER TABLE authoring_jobs
  ADD COLUMN canceled_at timestamptz,
  ADD CHECK (canceled_at IS NULL OR (
    isfinite(canceled_at) AND status = 'failed'
    AND num_nonnulls(source_text, source_blob, output) = 0
  ));

-- Older Pack writers can still hold a reviewed proposal when the job is canceled.
-- Require a live job at insert time, including after cancellation has been purged.
-- Existing provenance and creation receipts remain independent of job retention.
CREATE FUNCTION guard_recovery_pack_source_creation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  source_status text;
  source_expires_at timestamptz;
  source_canceled_at timestamptz;
  source_has_output boolean;
BEGIN
  SELECT status, expires_at, canceled_at, output IS NOT NULL
    INTO source_status, source_expires_at, source_canceled_at, source_has_output
  FROM public.authoring_jobs
  WHERE workspace_id = NEW.workspace_id AND id = NEW.authoring_job_id
  FOR SHARE;
  IF source_canceled_at IS NOT NULL AND source_expires_at > clock_timestamp() THEN
    RAISE check_violation USING
      MESSAGE = 'The Recovery Pack source job was canceled',
      CONSTRAINT = 'recovery_pack_source_job_not_canceled';
  END IF;
  IF source_status IS DISTINCT FROM 'ready' OR source_expires_at <= clock_timestamp()
    OR NOT source_has_output THEN
    RAISE check_violation USING
      MESSAGE = 'The Recovery Pack source job is unavailable',
      CONSTRAINT = 'recovery_pack_source_job_ready';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER recovery_pack_source_creation_guard
  BEFORE INSERT ON recovery_pack_sources
  FOR EACH ROW EXECUTE FUNCTION guard_recovery_pack_source_creation();

ALTER TABLE presentation_assistance_jobs
  ADD COLUMN canceled_at timestamptz,
  ADD CHECK (canceled_at IS NULL OR (
    isfinite(canceled_at) AND status IN ('failed', 'expired')
    AND error_code IS NOT DISTINCT FROM CASE WHEN status = 'expired' THEN 'EXPIRED' ELSE 'SOURCE_UNAVAILABLE' END
    AND num_nonnulls(outline, proposal, proposal_hash, proposal_model_version, lease_token, lease_until) = 0
  ));

ALTER TABLE presentation_text_assistance_jobs
  ADD COLUMN canceled_at timestamptz,
  ADD CHECK (canceled_at IS NULL OR (
    isfinite(canceled_at) AND status IN ('failed', 'expired')
    AND error_code IS NOT DISTINCT FROM CASE WHEN status = 'expired' THEN 'EXPIRED' ELSE 'SOURCE_UNAVAILABLE' END
    AND num_nonnulls(original_text, proposal, proposal_hash, proposal_model_version, lease_token, lease_until) = 0
  ));

ALTER TABLE presentation_question_suggestions_jobs
  ADD COLUMN canceled_at timestamptz,
  ADD CHECK (canceled_at IS NULL OR (
    isfinite(canceled_at) AND status IN ('failed', 'expired')
    AND error_code IS NOT DISTINCT FROM CASE WHEN status = 'expired' THEN 'EXPIRED' ELSE 'SOURCE_UNAVAILABLE' END
    AND num_nonnulls(source_snapshot, proposal, proposal_hash, proposal_model_version, lease_token, lease_until) = 0
  ));
