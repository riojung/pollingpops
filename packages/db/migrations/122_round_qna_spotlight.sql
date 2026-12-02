ALTER TABLE qna_questions
  ADD CONSTRAINT qna_questions_spotlight_scope_key UNIQUE (workspace_id, session_id, id);

ALTER TABLE session_qna_settings
  ADD COLUMN spotlight_question_id uuid,
  ADD CONSTRAINT session_qna_settings_spotlight_question_fk
    FOREIGN KEY (workspace_id, session_id, spotlight_question_id)
    REFERENCES qna_questions (workspace_id, session_id, id)
    ON DELETE SET NULL (spotlight_question_id),
  ADD CONSTRAINT session_qna_settings_spotlight_enabled_check
    CHECK (enabled OR spotlight_question_id IS NULL);

CREATE FUNCTION clear_disabled_round_qna_spotlight()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.spotlight_question_id := NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER session_qna_settings_clear_disabled_spotlight
  BEFORE UPDATE OF enabled ON session_qna_settings
  FOR EACH ROW
  WHEN (NOT NEW.enabled)
  EXECUTE FUNCTION clear_disabled_round_qna_spotlight();

CREATE FUNCTION clear_unpublished_round_qna_spotlight()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE session_qna_settings
  SET spotlight_question_id = NULL
  WHERE workspace_id = OLD.workspace_id
    AND session_id = OLD.session_id
    AND spotlight_question_id = OLD.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER qna_questions_clear_unpublished_spotlight
  AFTER UPDATE OF status ON qna_questions
  FOR EACH ROW
  WHEN (OLD.status = 'published' AND NEW.status <> 'published')
  EXECUTE FUNCTION clear_unpublished_round_qna_spotlight();
