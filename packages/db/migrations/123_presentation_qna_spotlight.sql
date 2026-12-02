ALTER TABLE scoped_qna_settings
  ADD COLUMN spotlight_question_id uuid,
  ADD CONSTRAINT scoped_qna_settings_spotlight_question_fk
    FOREIGN KEY (workspace_id, scope_id, spotlight_question_id)
    REFERENCES scoped_qna_questions (workspace_id, scope_id, id)
    ON DELETE SET NULL (spotlight_question_id),
  ADD CONSTRAINT scoped_qna_settings_spotlight_enabled_check
    CHECK (enabled OR spotlight_question_id IS NULL);

ALTER TABLE scoped_qna_audit DROP CONSTRAINT scoped_qna_audit_action_check;
ALTER TABLE scoped_qna_audit ADD CONSTRAINT scoped_qna_audit_action_check
  CHECK (action IN ('question.moderate', 'settings.update', 'spotlight.set'));

-- Keep invalidation atomic with settings, moderation, and session writes from older servers.
CREATE FUNCTION clear_disabled_presentation_qna_spotlight()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.spotlight_question_id := NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER scoped_qna_settings_clear_disabled_spotlight
  BEFORE UPDATE OF enabled ON scoped_qna_settings
  FOR EACH ROW WHEN (NOT NEW.enabled)
  EXECUTE FUNCTION clear_disabled_presentation_qna_spotlight();

CREATE FUNCTION clear_unpublished_presentation_qna_spotlight()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE scoped_qna_settings
  SET spotlight_question_id = NULL
  WHERE workspace_id = OLD.workspace_id AND scope_id = OLD.scope_id
    AND spotlight_question_id = OLD.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER scoped_qna_questions_clear_unpublished_spotlight
  AFTER UPDATE OF status ON scoped_qna_questions
  FOR EACH ROW WHEN (OLD.status = 'published' AND NEW.status <> 'published')
  EXECUTE FUNCTION clear_unpublished_presentation_qna_spotlight();

CREATE FUNCTION clear_closed_presentation_qna_spotlight()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE scoped_qna_settings
  SET spotlight_question_id = NULL
  WHERE workspace_id = NEW.workspace_id AND scope_id = NEW.id
    AND spotlight_question_id IS NOT NULL;
  RETURN NULL;
END;
$$;

CREATE TRIGGER presentation_live_sessions_clear_closed_spotlight
  AFTER UPDATE OF status, live_expires_at, retention_expires_at ON presentation_live_sessions
  FOR EACH ROW WHEN (
    NEW.status <> 'active' OR
    LEAST(OLD.live_expires_at, OLD.retention_expires_at, NEW.live_expires_at, NEW.retention_expires_at)
      <= clock_timestamp()
  )
  EXECUTE FUNCTION clear_closed_presentation_qna_spotlight();
