-- Existing queue rows retain their original request shape.
ALTER TABLE presentation_assistance_jobs
  ADD COLUMN request_contract_version smallint CHECK (request_contract_version = 1);
ALTER TABLE presentation_text_assistance_jobs
  ADD COLUMN request_contract_version smallint CHECK (request_contract_version = 1);
ALTER TABLE presentation_question_suggestions_jobs
  ADD COLUMN request_contract_version smallint CHECK (request_contract_version = 1);

CREATE FUNCTION guard_presentation_request_contract_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_contract_version IS DISTINCT FROM OLD.request_contract_version THEN
    RAISE EXCEPTION 'Presentation request contract version is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER presentation_request_contract_version_immutable
  BEFORE UPDATE OF request_contract_version ON presentation_assistance_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_presentation_request_contract_version();
CREATE TRIGGER presentation_request_contract_version_immutable
  BEFORE UPDATE OF request_contract_version ON presentation_text_assistance_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_presentation_request_contract_version();
CREATE TRIGGER presentation_request_contract_version_immutable
  BEFORE UPDATE OF request_contract_version ON presentation_question_suggestions_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_presentation_request_contract_version();

-- Keep proposal JSON and its hash readable by the previous runtime during a rollback.
CREATE FUNCTION openround_authoring_model_version_valid(value text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT visual_import_utf16_length(value) BETWEEN 1 AND 120
    AND value = openround_question_suggestions_trim(value)
$$;

ALTER TABLE presentation_assistance_jobs
  ADD COLUMN proposal_model_version text,
  ADD CONSTRAINT presentation_proposal_model_version_valid CHECK (
    proposal_model_version IS NULL OR
    (proposal IS NOT NULL AND openround_authoring_model_version_valid(proposal_model_version))
  ) NOT VALID;
ALTER TABLE presentation_text_assistance_jobs
  ADD COLUMN proposal_model_version text,
  ADD CONSTRAINT presentation_proposal_model_version_valid CHECK (
    proposal_model_version IS NULL OR
    (proposal IS NOT NULL AND openround_authoring_model_version_valid(proposal_model_version))
  ) NOT VALID;
ALTER TABLE presentation_question_suggestions_jobs
  ADD COLUMN proposal_model_version text,
  ADD CONSTRAINT presentation_proposal_model_version_valid CHECK (
    proposal_model_version IS NULL OR
    (proposal IS NOT NULL AND openround_authoring_model_version_valid(proposal_model_version))
  ) NOT VALID;

-- Proposal erasure also clears the model version when issued by an older runtime.
CREATE FUNCTION guard_presentation_proposal_model_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'ready' AND NEW.status = 'ready' AND
    NEW.proposal_model_version IS DISTINCT FROM OLD.proposal_model_version THEN
    RAISE EXCEPTION 'Completed presentation proposal model version is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.proposal IS NOT NULL AND NEW.proposal IS NULL THEN
    NEW.proposal_model_version := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER presentation_proposal_model_version_guard
  BEFORE UPDATE OF proposal, proposal_model_version ON presentation_assistance_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_presentation_proposal_model_version();
CREATE TRIGGER presentation_proposal_model_version_guard
  BEFORE UPDATE OF proposal, proposal_model_version ON presentation_text_assistance_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_presentation_proposal_model_version();
CREATE TRIGGER presentation_proposal_model_version_guard
  BEFORE UPDATE OF proposal, proposal_model_version ON presentation_question_suggestions_jobs
  FOR EACH ROW EXECUTE FUNCTION guard_presentation_proposal_model_version();
