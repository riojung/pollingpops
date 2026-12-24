-- Public save identities are scoped to the actor. Retention needs a distinct owner per row.
ALTER TABLE private_presentation_templates
  ADD COLUMN media_owner_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

ALTER TABLE media_references DROP CONSTRAINT media_references_owner_type_check;
ALTER TABLE media_references ADD CONSTRAINT media_references_owner_type_check CHECK (owner_type IN (
  'quiz_draft', 'quiz_version', 'quiz_history', 'presentation_draft', 'presentation_version',
  'presentation_history', 'presentation_visual_import', 'private_presentation_template',
  'recovery_pack_draft', 'recovery_pack_version', 'recovery_pack_history', 'recovery_pack_mutation',
  'followup', 'idea_board', 'canvas_board'
));

-- Missing optional IDs yield no row. An invalid placement yields a null ID, so snapshots can
-- reject malformed media fields while the existing graph can still read older documents.
CREATE FUNCTION openround_presentation_placed_media_ids(document jsonb)
RETURNS TABLE(media_id uuid) LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN placement.id ~* (
    CASE WHEN placement.in_scene THEN '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ELSE '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'
    END
  ) THEN placement.id::uuid END
  FROM (
    SELECT CASE WHEN block->>'kind' = 'content' THEN block->>'mediaId'
      ELSE block->'question'->>'mediaId' END AS id, false AS in_scene
    FROM jsonb_array_elements(COALESCE(document->'blocks', '[]'::jsonb)) AS block
    UNION ALL
    SELECT node->>'mediaId', true
    FROM jsonb_array_elements(COALESCE(document->'blocks', '[]'::jsonb)) AS block
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(block->'scene'->'nodes', '[]'::jsonb)) AS node
    WHERE block->>'kind' = 'content' AND node->>'type' = 'image'
  ) AS placement
  WHERE placement.id IS NOT NULL OR placement.in_scene
$$;

CREATE OR REPLACE FUNCTION openround_presentation_media_ids(document jsonb)
RETURNS TABLE(media_id uuid) LANGUAGE sql IMMUTABLE AS $$
  SELECT DISTINCT candidate.media_id
  FROM (
    SELECT placement.media_id FROM openround_presentation_placed_media_ids(document) AS placement
    WHERE placement.media_id IS NOT NULL
    UNION ALL
    SELECT reference.media_id
    FROM jsonb_array_elements(COALESCE(document->'recoveryPackInsertions', '[]'::jsonb)) AS insertion
    CROSS JOIN LATERAL openround_recovery_pack_media_ids(insertion->'originalContent') AS reference
    UNION ALL
    SELECT reference.media_id
    FROM jsonb_array_elements(COALESCE(document->'recoveryPackInsertions', '[]'::jsonb)) AS insertion
    CROSS JOIN LATERAL openround_recovery_pack_media_ids(insertion->'updateBaseline'->'content') AS reference
  ) AS candidate
$$;

CREATE FUNCTION openround_private_presentation_template_media_available(
  target_workspace_id uuid, requested_media_ids uuid[]
)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(requested_media_ids) AS requested(id)
    LEFT JOIN media_assets asset ON asset.workspace_id = target_workspace_id AND asset.id = requested.id
    WHERE asset.scan_status IS DISTINCT FROM 'clean'
      OR asset.mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp')
      OR asset.canvas_board_id IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM idea_board_uploads upload
        WHERE upload.workspace_id = target_workspace_id AND upload.media_id = requested.id
      )
  )
$$;

CREATE FUNCTION openround_assert_private_presentation_template_media(
  target_workspace_id uuid, requested_media_ids uuid[]
)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Use the graph's asset locks to serialize template saves and remixes with finalization/deletion.
  PERFORM 1 FROM media_assets asset
  WHERE asset.workspace_id = target_workspace_id AND asset.id = ANY(requested_media_ids)
  ORDER BY asset.id FOR SHARE;

  IF NOT openround_private_presentation_template_media_available(target_workspace_id, requested_media_ids) THEN
    RAISE foreign_key_violation USING
      MESSAGE = 'Presentation template images must be clean workspace assets',
      CONSTRAINT = 'private_presentation_template_media_available';
  END IF;
END $$;

CREATE FUNCTION openround_sync_private_presentation_template_media()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  previous_system_access text := COALESCE(current_setting('app.system_access', true), '');
  requested_media_ids uuid[];
BEGIN
  PERFORM set_config('app.system_access', 'on', true);
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND NEW.draft IS NULL) THEN
    DELETE FROM media_references
    WHERE workspace_id = OLD.workspace_id AND owner_type = 'private_presentation_template'
      AND owner_id = OLD.media_owner_id;
  ELSE
    IF EXISTS (
      SELECT 1 FROM openround_presentation_placed_media_ids(NEW.draft) AS placement
      WHERE placement.media_id IS NULL
    ) THEN
      RAISE foreign_key_violation USING
        MESSAGE = 'Presentation template image placement is invalid',
        CONSTRAINT = 'private_presentation_template_media_available';
    END IF;
    SELECT array_agg(media_id) INTO requested_media_ids FROM openround_presentation_media_ids(NEW.draft);
    PERFORM openround_assert_private_presentation_template_media(NEW.workspace_id, requested_media_ids);
    PERFORM openround_replace_media_references(
      NEW.workspace_id, 'private_presentation_template', NEW.media_owner_id, NEW.draft, 'presentation'
    );
  END IF;
  PERFORM set_config('app.system_access', previous_system_access, true);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION openround_sync_private_presentation_template_media() FROM PUBLIC;
CREATE TRIGGER private_presentation_template_media
  AFTER INSERT OR UPDATE OF draft OR DELETE ON private_presentation_templates
  FOR EACH ROW EXECUTE FUNCTION openround_sync_private_presentation_template_media();

-- Membership deletions also cover organization access revocation. Role changes update the row.
CREATE FUNCTION openround_expire_workspace_member_presentation_templates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
SET app.workspace_id = '' SET app.user_id = '' AS $$
BEGIN
  PERFORM set_config('app.workspace_id', OLD.workspace_id::text, true);
  PERFORM set_config('app.user_id', OLD.user_id::text, true);
  -- Keep consumed save IDs as tombstones. The draft update releases the template's edges.
  UPDATE private_presentation_templates AS template SET draft = NULL
  WHERE template.workspace_id = OLD.workspace_id AND template.actor_id = OLD.user_id
    AND template.draft IS NOT NULL
    AND EXISTS (SELECT 1 FROM openround_presentation_media_ids(template.draft));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION openround_expire_workspace_member_presentation_templates() FROM PUBLIC;
CREATE TRIGGER expire_workspace_member_presentation_templates AFTER DELETE ON workspace_members
  FOR EACH ROW EXECUTE FUNCTION openround_expire_workspace_member_presentation_templates();

-- Release edges before the workspace cascade attempts to remove its media assets.
CREATE FUNCTION openround_erase_workspace_presentation_templates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE previous_system_access text := COALESCE(current_setting('app.system_access', true), '');
BEGIN
  PERFORM set_config('app.system_access', 'on', true);
  -- Match the membership-delete trigger's lock order before the workspace cascades.
  PERFORM 1 FROM workspace_members WHERE workspace_id = OLD.id ORDER BY user_id FOR UPDATE;
  DELETE FROM private_presentation_templates WHERE workspace_id = OLD.id;
  PERFORM set_config('app.system_access', previous_system_access, true);
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION openround_erase_workspace_presentation_templates() FROM PUBLIC;
CREATE TRIGGER erase_workspace_presentation_templates BEFORE DELETE ON workspaces
  FOR EACH ROW EXECUTE FUNCTION openround_erase_workspace_presentation_templates();

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
  REVOKE INSERT ON private_presentation_templates FROM openround_runtime;
  GRANT INSERT (workspace_id, actor_id, id, request_hash, draft, created_at)
    ON private_presentation_templates TO openround_runtime;

  -- Keep edges visible to workspace media deletion checks. Only the template trigger writes them.
  CREATE POLICY private_presentation_template_media_insert ON media_references AS RESTRICTIVE
    FOR INSERT TO openround_runtime WITH CHECK (owner_type <> 'private_presentation_template');
  CREATE POLICY private_presentation_template_media_update ON media_references AS RESTRICTIVE
    FOR UPDATE TO openround_runtime USING (owner_type <> 'private_presentation_template')
    WITH CHECK (owner_type <> 'private_presentation_template');
  CREATE POLICY private_presentation_template_media_delete ON media_references AS RESTRICTIVE
    FOR DELETE TO openround_runtime USING (owner_type <> 'private_presentation_template');
END IF; END $$;
