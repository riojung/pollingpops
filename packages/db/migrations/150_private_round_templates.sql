CREATE TABLE private_round_templates (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  -- Null draft retains a consumed save identity after the author deletes the template.
  draft jsonb CHECK (draft IS NULL OR (
    jsonb_typeof(draft) = 'object'
    AND jsonb_typeof(draft->'questions') IS NOT DISTINCT FROM 'array'
    AND jsonb_typeof(draft->'title') IS NOT DISTINCT FROM 'string'
    AND jsonb_typeof(draft->'description') IS NOT DISTINCT FROM 'string'
  )),
  created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
  PRIMARY KEY (workspace_id, actor_id, id)
);

CREATE INDEX private_round_templates_list_idx ON private_round_templates
  (workspace_id, actor_id, created_at DESC, id DESC) WHERE draft IS NOT NULL;
CREATE INDEX private_round_templates_actor_idx ON private_round_templates (actor_id);

ALTER TABLE private_round_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_round_templates FORCE ROW LEVEL SECURITY;

CREATE POLICY private_round_templates_read ON private_round_templates
  FOR SELECT USING (
    current_setting('app.system_access', true) = 'on'
    OR (
      workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
      AND actor_id::text = nullif(current_setting('app.user_id', true), '')
    )
  );
CREATE POLICY private_round_templates_insert ON private_round_templates
  FOR INSERT WITH CHECK (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
    AND draft IS NOT NULL
  );
CREATE POLICY private_round_templates_remove ON private_round_templates
  FOR UPDATE USING (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
  ) WITH CHECK (
    workspace_id::text = nullif(current_setting('app.workspace_id', true), '')
    AND actor_id::text = nullif(current_setting('app.user_id', true), '')
    AND draft IS NULL
  );
CREATE POLICY private_round_templates_erase ON private_round_templates
  FOR DELETE USING (current_setting('app.system_access', true) = 'on');

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
  GRANT SELECT, INSERT, UPDATE (draft), DELETE ON private_round_templates TO openround_runtime;
END IF; END $$;
