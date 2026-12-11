-- Existing text jobs retain their schedule. Older workers cannot claim Simplify jobs
-- because their availability query requires available_at <= now and expires_at > now.
ALTER TABLE presentation_text_assistance_jobs
  DROP CONSTRAINT presentation_text_assistance_jobs_operation_check,
  DROP CONSTRAINT presentation_text_assistance_jobs_languages_check,
  ADD COLUMN simplify_available_at timestamptz,
  ADD CONSTRAINT presentation_text_assistance_jobs_operation_check CHECK (
    operation IN ('rewrite','shorten','translate','simplify')
  ),
  ADD CONSTRAINT presentation_text_assistance_jobs_languages_check CHECK (
    (operation='translate' AND target_language IS NOT NULL
      AND openround_presentation_text_language_valid(to_jsonb(target_language))
      AND (source_language IS NULL OR openround_presentation_text_language_valid(to_jsonb(source_language)))
      AND source_language IS DISTINCT FROM target_language)
    OR (operation<>'translate' AND target_language IS NULL AND source_language IS NULL)
  ),
  ADD CONSTRAINT presentation_text_assistance_jobs_simplify_schedule_check CHECK (
    (operation='simplify' AND request_contract_version IS NOT DISTINCT FROM 1
      AND simplify_available_at IS NOT NULL AND isfinite(simplify_available_at)
      AND simplify_available_at >= created_at AND available_at = expires_at)
    OR (operation<>'simplify' AND simplify_available_at IS NULL)
  );

CREATE INDEX presentation_text_assistance_effective_queue
  ON presentation_text_assistance_jobs ((coalesce(simplify_available_at,available_at)),created_at)
  WHERE status IN ('pending','processing');

-- The same provenance validator governs proposals, drafts, history, publications and live snapshots.
CREATE OR REPLACE FUNCTION openround_presentation_text_assistance_metadata_valid(metadata jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
 IF jsonb_typeof(metadata) IS DISTINCT FROM 'object'
   OR NOT(metadata ?& ARRAY['schemaVersion','nodeId','role','operation','sourceDigest','outputDigest','provider','model','generatedAt','reviewWarning'])
   OR (metadata-ARRAY['schemaVersion','nodeId','role','operation','sourceDigest','outputDigest','provider','model','generatedAt','reviewWarning','targetLanguage','sourceLanguage'])<>'{}'::jsonb
   OR metadata->'schemaVersion' IS DISTINCT FROM '1'::jsonb
   OR jsonb_typeof(metadata->'nodeId') IS DISTINCT FROM 'string' OR visual_import_utf16_length(metadata->>'nodeId') NOT BETWEEN 1 AND 200
   OR jsonb_typeof(metadata->'role') IS DISTINCT FROM 'string' OR metadata->>'role' NOT IN ('title','body')
   OR jsonb_typeof(metadata->'operation') IS DISTINCT FROM 'string' OR metadata->>'operation' NOT IN ('rewrite','shorten','translate','simplify')
   OR jsonb_typeof(metadata->'sourceDigest') IS DISTINCT FROM 'string' OR metadata->>'sourceDigest' !~ '^[a-f0-9]{64}$'
   OR jsonb_typeof(metadata->'outputDigest') IS DISTINCT FROM 'string' OR metadata->>'outputDigest' !~ '^[a-f0-9]{64}$'
   OR jsonb_typeof(metadata->'provider') IS DISTINCT FROM 'string' OR metadata->>'provider' IS DISTINCT FROM btrim(metadata->>'provider') OR visual_import_utf16_length(btrim(metadata->>'provider')) NOT BETWEEN 1 AND 80
   OR jsonb_typeof(metadata->'model') IS DISTINCT FROM 'string' OR metadata->>'model' IS DISTINCT FROM btrim(metadata->>'model') OR visual_import_utf16_length(btrim(metadata->>'model')) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(metadata->'generatedAt') IS DISTINCT FROM 'string' OR metadata->>'generatedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$'
   OR NOT isfinite((metadata->>'generatedAt')::timestamptz)
   OR metadata->>'reviewWarning' IS DISTINCT FROM 'AI-generated wording is unverified. Existing citations describe earlier source text and do not verify this edit.' THEN RETURN false; END IF;
 IF metadata->>'operation'='translate' THEN
  IF NOT(metadata ?& ARRAY['targetLanguage','sourceLanguage']) OR NOT COALESCE(openround_presentation_text_language_valid(metadata->'targetLanguage'),false)
    OR NOT(metadata->'sourceLanguage'='null'::jsonb OR COALESCE(openround_presentation_text_language_valid(metadata->'sourceLanguage'),false))
    OR metadata->>'sourceLanguage' IS NOT DISTINCT FROM metadata->>'targetLanguage' THEN RETURN false; END IF;
 ELSIF metadata ? 'targetLanguage' OR metadata ? 'sourceLanguage' THEN RETURN false;
 END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

-- Use the effective schedule for existing lease and defer checks.
CREATE OR REPLACE FUNCTION guard_presentation_text_assistance_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source presentations%ROWTYPE; source_block jsonb; source_node jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM id FROM workspaces WHERE id=NEW.workspace_id AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id) FOR UPDATE;
  IF NOT FOUND OR NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.error_code IS NOT NULL THEN RAISE EXCEPTION 'Invalid text assistance initial state' USING ERRCODE='23514'; END IF;
  IF NOT presentation_assistance_author_active(NEW.workspace_id,NEW.created_by) THEN RAISE EXCEPTION 'Text assistance author unavailable' USING ERRCODE='23514'; END IF;
  SELECT * INTO source FROM presentations WHERE workspace_id=NEW.workspace_id AND id=NEW.presentation_id AND status<>'archived' FOR SHARE;
  IF NOT FOUND OR source.draft_revision<>NEW.source_revision
    OR (SELECT count(*) FROM jsonb_array_elements(source.draft->'blocks') block WHERE openround_presentation_uuid_equal(block->>'id',NEW.block_id::text))<>1
    OR ((SELECT count(*) FROM presentation_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())
      +(SELECT count(*) FROM presentation_text_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_question_suggestions_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp()))>=2 THEN RAISE EXCEPTION 'Text assistance source or capacity unavailable' USING ERRCODE='23514'; END IF;
  SELECT block INTO source_block FROM jsonb_array_elements(source.draft->'blocks') block WHERE openround_presentation_uuid_equal(block->>'id',NEW.block_id::text);
  IF source_block->>'kind' IS DISTINCT FROM 'content' OR jsonb_typeof(source_block->'scene'->'nodes') IS DISTINCT FROM 'array'
    OR (SELECT count(*) FROM jsonb_array_elements(source_block->'scene'->'nodes') node WHERE node->>'id'=NEW.node_id)<>1 THEN RAISE EXCEPTION 'Text assistance requires one native node' USING ERRCODE='23514'; END IF;
  SELECT node INTO source_node FROM jsonb_array_elements(source_block->'scene'->'nodes') node WHERE node->>'id'=NEW.node_id;
  IF source_node->>'type' IS DISTINCT FROM 'text' OR source_node ? 'richText' OR source_node->>'role' IS DISTINCT FROM NEW.role
    OR source_node->>'text' IS DISTINCT FROM NEW.original_text
    OR (NEW.operation='translate' AND source_node->>'lang' IS DISTINCT FROM NEW.source_language) THEN RAISE EXCEPTION 'Text assistance source changed' USING ERRCODE='23514'; END IF;
  INSERT INTO authoring_admission_receipts(workspace_id,kind,job_id,created_at) VALUES(NEW.workspace_id,'presentation',NEW.id,NEW.created_at);
 ELSE
  IF ROW(NEW.id,NEW.workspace_id,NEW.presentation_id,NEW.request_hash,NEW.source_digest,NEW.block_id,NEW.node_id,NEW.operation,NEW.role,NEW.source_revision,NEW.target_language,NEW.source_language,NEW.created_at,NEW.expires_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.workspace_id,OLD.presentation_id,OLD.request_hash,OLD.source_digest,OLD.block_id,OLD.node_id,OLD.operation,OLD.role,OLD.source_revision,OLD.target_language,OLD.source_language,OLD.created_at,OLD.expires_at)
    OR (NEW.original_text IS NOT NULL AND NEW.original_text IS DISTINCT FROM OLD.original_text)
    OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by) THEN RAISE EXCEPTION 'Text assistance source identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.status='processing' AND NEW.attempts=OLD.attempts+1 THEN
   IF OLD.status NOT IN('pending','processing') OR coalesce(OLD.simplify_available_at,OLD.available_at)>NEW.updated_at OR (OLD.lease_until IS NOT NULL AND OLD.lease_until>NEW.updated_at) THEN RAISE EXCEPTION 'Text assistance claim unavailable' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='processing' AND NEW.status='pending' AND NEW.attempts=OLD.attempts-1 THEN
   IF OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.updated_at<OLD.updated_at
     OR coalesce(NEW.simplify_available_at,NEW.available_at)<=NEW.updated_at
     OR coalesce(NEW.simplify_available_at,NEW.available_at)>NEW.updated_at+interval '1 minute' THEN
    RAISE EXCEPTION 'Text assistance defer requires a live lease and bounded delay' USING ERRCODE='23514';
   END IF;
  ELSIF NEW.attempts<>OLD.attempts THEN RAISE EXCEPTION 'Text assistance attempts are monotonic' USING ERRCODE='23514'; END IF;
  IF NEW.status='expired' THEN
   IF NEW.expires_at>NEW.updated_at OR NEW.created_by IS NOT NULL THEN RAISE EXCEPTION 'Text assistance has not expired' USING ERRCODE='23514'; END IF;
  ELSIF NEW.error_code='SOURCE_UNAVAILABLE' AND NEW.status='failed' THEN
   IF NEW.original_text IS NOT NULL OR NEW.proposal IS NOT NULL THEN RAISE EXCEPTION 'Unavailable text must be erased' USING ERRCODE='23514'; END IF;
  ELSIF NEW.status<>OLD.status AND NOT(
    (NEW.status='processing' AND OLD.status IN('pending','processing') AND NEW.attempts=OLD.attempts+1)
    OR (OLD.status='processing' AND NEW.status IN('pending','ready','failed'))
    OR (OLD.status='pending' AND NEW.status='failed' AND NEW.error_code='ATTEMPTS_EXHAUSTED')) THEN RAISE EXCEPTION 'Invalid text assistance transition' USING ERRCODE='23514'; END IF;
  IF NEW.status='ready' AND OLD.status<>'ready' THEN
   IF OLD.status<>'processing' OR OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at
     OR NEW.proposal->>'originalText' IS DISTINCT FROM OLD.original_text THEN RAISE EXCEPTION 'Text assistance completion lease or source changed' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='ready' AND NEW.status='ready' AND ROW(NEW.proposal,NEW.proposal_hash) IS DISTINCT FROM ROW(OLD.proposal,OLD.proposal_hash) THEN RAISE EXCEPTION 'Completed text assistance is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
