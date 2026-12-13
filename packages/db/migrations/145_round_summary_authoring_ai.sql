ALTER TABLE authoring_admission_receipts
  DROP CONSTRAINT authoring_admission_receipts_kind_check,
  ADD CONSTRAINT authoring_admission_receipts_kind_check
    CHECK (kind IN ('legacy', 'presentation', 'round_brief', 'round_summary'));

CREATE POLICY round_summary_admission_system ON authoring_admission_receipts AS RESTRICTIVE
  USING (kind <> 'round_summary' OR current_setting('app.system_access', true) = 'on')
  WITH CHECK (kind <> 'round_summary' OR current_setting('app.system_access', true) = 'on');

ALTER TABLE workspaces
  DROP CONSTRAINT workspaces_authoring_ai_disabled_operations_check,
  ADD CONSTRAINT workspaces_authoring_ai_disabled_operations_check CHECK (
    authoring_ai_disabled_operations <@ ARRAY[
      'round_source', 'round_brief', 'presentation_outline', 'presentation_text', 'presentation_questions',
      'round_summary'
    ]::text[]
  );

ALTER TABLE authoring_ai_provider_registry
  DROP CONSTRAINT authoring_ai_provider_registry_operations_check,
  ADD CONSTRAINT authoring_ai_provider_registry_operations_check CHECK (
    operations <@ ARRAY[
      'round_source', 'round_brief', 'presentation_outline', 'presentation_text', 'presentation_questions',
      'round_summary'
    ]::text[]
  );

ALTER TABLE authoring_ai_attempts
  DROP CONSTRAINT authoring_ai_attempts_operation_check,
  ADD CONSTRAINT authoring_ai_attempts_operation_check CHECK (operation IN (
    'round_source', 'round_brief', 'presentation_outline', 'presentation_text', 'presentation_questions',
    'round_summary'
  )),
  ALTER COLUMN admission_kind SET EXPRESSION AS (
    CASE operation
      WHEN 'round_source' THEN 'legacy'
      WHEN 'round_brief' THEN 'round_brief'
      WHEN 'round_summary' THEN 'round_summary'
      ELSE 'presentation'
    END
  );

-- Admission can check one exact unsaved approval without giving unscoped workers browsing access.
CREATE POLICY round_summary_approval_admission ON round_summary_approvals FOR SELECT USING (
  current_setting('app.system_access', true) = 'on'
  AND workspace_id::text = current_setting('app.round_summary_admission_workspace_id', true)
  AND id::text = current_setting('app.round_summary_admission_approval_id', true)
  AND draft_saved_at IS NULL
);
