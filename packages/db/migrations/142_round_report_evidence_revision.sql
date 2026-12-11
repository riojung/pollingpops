-- Existing rows use the report ID until their payload is next replaced.
-- Set the volatile default separately to avoid rewriting the reports table.
ALTER TABLE reports ADD COLUMN evidence_revision uuid;
ALTER TABLE reports ALTER COLUMN evidence_revision SET DEFAULT gen_random_uuid();

CREATE FUNCTION rotate_round_report_evidence_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.evidence_revision := gen_random_uuid();
  RETURN NEW;
END;
$$;

-- Cover payload writes by current and older servers, including an identical replacement.
-- Queue status and bookkeeping alone do not replace the evidence payload.
CREATE TRIGGER round_report_evidence_revision_replaced
  BEFORE UPDATE OF id, workspace_id, session_id, metrics, generated_at, schema_version, evidence_revision ON reports
  FOR EACH ROW EXECUTE FUNCTION rotate_round_report_evidence_revision();
