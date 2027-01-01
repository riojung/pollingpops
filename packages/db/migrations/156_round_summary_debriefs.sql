CREATE TABLE round_summary_debriefs (
  approval_id uuid PRIMARY KEY REFERENCES round_summary_approvals(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  report_revision uuid NOT NULL,
  disclosure_revision integer NOT NULL CHECK (disclosure_revision > 0),
  revision integer NOT NULL CHECK (revision > 0),
  -- Match the application's JavaScript trim and UTF-16 length rules.
  observation text NOT NULL CHECK (
    visual_import_utf16_length(observation COLLATE "C") BETWEEN 1 AND 1000
    AND char_length(observation) = char_length(openround_question_suggestions_trim(observation))
  ),
  next_action text NOT NULL CHECK (
    visual_import_utf16_length(next_action COLLATE "C") BETWEEN 1 AND 400
    AND char_length(next_action) = char_length(openround_question_suggestions_trim(next_action))
  ),
  updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
  UNIQUE (workspace_id, actor_id, session_id, report_revision, disclosure_revision)
);

CREATE FUNCTION enforce_round_summary_debrief_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'Round debrief must start at revision 1' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.revision <> OLD.revision + 1 OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'Round debrief revision must increase by one' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER round_summary_debrief_revision
  BEFORE INSERT OR UPDATE ON round_summary_debriefs
  FOR EACH ROW EXECUTE FUNCTION enforce_round_summary_debrief_revision();

ALTER TABLE round_summary_debriefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE round_summary_debriefs FORCE ROW LEVEL SECURITY;

CREATE POLICY round_summary_debrief_scope ON round_summary_debriefs USING (
  workspace_id::text = current_setting('app.workspace_id', true)
  AND actor_id::text = current_setting('app.round_summary_actor_id', true)
  AND EXISTS (
    SELECT 1 FROM round_summary_approvals approval
    WHERE approval.id = round_summary_debriefs.approval_id
      AND approval.workspace_id = round_summary_debriefs.workspace_id
      AND approval.actor_id = round_summary_debriefs.actor_id
      AND approval.session_id = round_summary_debriefs.session_id
      AND approval.report_revision = round_summary_debriefs.report_revision
      AND approval.disclosure_revision = round_summary_debriefs.disclosure_revision
      AND cardinality(approval.evidence_ids) = 1
      AND approval.evidence_ids[array_lower(approval.evidence_ids, 1)] ~ '^(question|recovery)-[1-9][0-9]{0,2}$'
      AND round_summary_debriefs.updated_at >= approval.created_at
      AND round_summary_debriefs.updated_at < approval.expires_at
  )
);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE ALL ON round_summary_debriefs FROM openround_runtime;
    GRANT SELECT ON round_summary_debriefs TO openround_runtime;
    GRANT INSERT (
      approval_id, workspace_id, actor_id, session_id, report_revision, disclosure_revision,
      revision, observation, next_action, updated_at
    ) ON round_summary_debriefs TO openround_runtime;
    GRANT UPDATE (revision, observation, next_action, updated_at)
      ON round_summary_debriefs TO openround_runtime;
  END IF;
END $$;
