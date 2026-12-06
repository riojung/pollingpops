-- Public generation output keeps its original shape during mixed-version deploys.
-- Results produced by older workers remain readable with no reviewed Apply metadata.
ALTER TABLE round_brief_jobs
  ADD COLUMN proposal_review json CHECK (
    proposal_review IS NULL OR (status = 'ready' AND json_typeof(proposal_review) = 'object')
  );

CREATE FUNCTION clear_round_brief_proposal_review() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.proposal_review := NULL;
  RETURN NEW;
END;
$$;

-- Older servers clear output on cancellation or expiry without writing the new column.
CREATE TRIGGER round_brief_proposal_review_cleared
  BEFORE UPDATE OF output ON round_brief_jobs
  FOR EACH ROW WHEN (NEW.output IS NULL AND NEW.proposal_review IS NOT NULL)
  EXECUTE FUNCTION clear_round_brief_proposal_review();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT UPDATE (proposal_review) ON round_brief_jobs TO openround_runtime;
  END IF;
END $$;
