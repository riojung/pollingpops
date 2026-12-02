ALTER TABLE workspaces
  ADD COLUMN authoring_ai_disabled_operations text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT workspaces_authoring_ai_disabled_operations_check CHECK (
    authoring_ai_disabled_operations <@ ARRAY[
      'round_source', 'presentation_outline', 'presentation_text', 'presentation_questions'
    ]::text[]
  );
