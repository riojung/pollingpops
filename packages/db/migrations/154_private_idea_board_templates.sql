CREATE TABLE private_idea_board_templates (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  -- Removing the snapshot leaves the save identity consumed.
  draft jsonb CHECK (draft IS NULL OR (
    jsonb_typeof(draft) = 'object'
    AND octet_length(draft::text) <= 16384
    AND draft - ARRAY['title','description','identityMode','moderationEnabled','voteBudget','facilitatorNotes'] = '{}'::jsonb
    AND coalesce(draft->>'identityMode' IN ('anonymous','alias'), false)
    AND jsonb_typeof(draft->'moderationEnabled') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(draft->'voteBudget') IS NOT DISTINCT FROM 'number'
    AND (NOT (draft ? 'facilitatorNotes') OR (
      jsonb_typeof(draft->'facilitatorNotes') = 'object'
      AND (draft->'facilitatorNotes') - ARRAY['agenda','suggestedGroups','starterIdeas','language'] = '{}'::jsonb
      AND jsonb_typeof(draft->'facilitatorNotes'->'agenda') IS NOT DISTINCT FROM 'string'
      AND jsonb_typeof(draft->'facilitatorNotes'->'suggestedGroups') IS NOT DISTINCT FROM 'array'
      AND jsonb_typeof(draft->'facilitatorNotes'->'starterIdeas') IS NOT DISTINCT FROM 'array'
    ))
    AND jsonb_typeof(draft->'title') IS NOT DISTINCT FROM 'string'
    AND jsonb_typeof(draft->'description') IS NOT DISTINCT FROM 'string'
  )),
  created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
  PRIMARY KEY (workspace_id, actor_id, id)
);

CREATE INDEX private_idea_board_templates_list_idx ON private_idea_board_templates
  (workspace_id, actor_id, created_at DESC, id DESC) WHERE draft IS NOT NULL;
CREATE INDEX private_idea_board_templates_actor_idx ON private_idea_board_templates (actor_id);

-- The receipt has no source/template content and survives removal of the template or Board.
CREATE TABLE private_idea_board_template_uses (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  board_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, actor_id, request_id)
);
CREATE INDEX private_idea_board_template_uses_actor_idx ON private_idea_board_template_uses (actor_id);

DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['private_idea_board_templates', 'private_idea_board_template_uses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY private_idea_board_template_read ON %I FOR SELECT USING (
      current_setting(''app.system_access'', true) = ''on'' OR (
        workspace_id::text = nullif(current_setting(''app.workspace_id'', true), '''')
        AND actor_id::text = nullif(current_setting(''app.user_id'', true), '''')
      ))', table_name);
    EXECUTE format('CREATE POLICY private_idea_board_template_erase ON %I FOR DELETE
      USING (current_setting(''app.system_access'', true) = ''on'')', table_name);
  END LOOP;
END $$;

CREATE POLICY private_idea_board_templates_insert ON private_idea_board_templates
  FOR INSERT WITH CHECK (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
    AND draft IS NOT NULL
  );
CREATE POLICY private_idea_board_templates_remove ON private_idea_board_templates
  FOR UPDATE USING (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
  ) WITH CHECK (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
    AND draft IS NULL
  );
CREATE POLICY private_idea_board_template_uses_insert ON private_idea_board_template_uses
  FOR INSERT WITH CHECK (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
  );

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
  REVOKE UPDATE ON private_idea_board_templates, private_idea_board_template_uses FROM openround_runtime;
  GRANT SELECT, INSERT, UPDATE (draft), DELETE ON private_idea_board_templates TO openround_runtime;
  GRANT SELECT, INSERT, DELETE ON private_idea_board_template_uses TO openround_runtime;
END IF; END $$;
