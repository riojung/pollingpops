-- A policy pause can return an unstarted generation attempt to the queue.
-- Keep the existing admission, source, and result guards on all three queues.
CREATE OR REPLACE FUNCTION guard_presentation_assistance_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE citation jsonb; line_number integer; source_line text;
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM id FROM workspaces WHERE id=NEW.workspace_id AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id) FOR UPDATE;
  IF NOT FOUND OR NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.error_code IS NOT NULL THEN RAISE EXCEPTION 'Invalid assistance initial state' USING ERRCODE='23514'; END IF;
  IF NOT presentation_assistance_author_active(NEW.workspace_id,NEW.created_by) THEN RAISE EXCEPTION 'Assistance author unavailable' USING ERRCODE='23514'; END IF;
  PERFORM id FROM presentations WHERE workspace_id=NEW.workspace_id AND id=NEW.presentation_id AND status<>'archived';
  IF NOT FOUND OR ((SELECT count(*) FROM presentation_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_text_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_question_suggestions_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp()))>=2 THEN RAISE EXCEPTION 'Assistance source or capacity unavailable' USING ERRCODE='23514'; END IF;
  INSERT INTO authoring_admission_receipts(workspace_id,kind,job_id,created_at) VALUES(NEW.workspace_id,'presentation',NEW.id,NEW.created_at);
 ELSE
  IF ROW(NEW.id,NEW.workspace_id,NEW.presentation_id,NEW.request_hash,NEW.source_digest,NEW.slide_count,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.workspace_id,OLD.presentation_id,OLD.request_hash,OLD.source_digest,OLD.slide_count,OLD.created_at,OLD.expires_at)
    OR (NEW.outline IS NOT NULL AND NEW.outline IS DISTINCT FROM OLD.outline)
    OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by)
    OR (NEW.source_name IS DISTINCT FROM OLD.source_name AND NOT(NEW.created_by IS NULL AND NEW.source_name='Erased outline' AND NEW.outline IS NULL AND (NEW.status='expired' OR NEW.error_code='SOURCE_UNAVAILABLE'))) THEN RAISE EXCEPTION 'Assistance source identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.status='processing' AND NEW.attempts=OLD.attempts+1 THEN
   IF OLD.status NOT IN('pending','processing') OR OLD.available_at>NEW.updated_at OR (OLD.lease_until IS NOT NULL AND OLD.lease_until>NEW.updated_at) THEN RAISE EXCEPTION 'Assistance claim unavailable' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='processing' AND NEW.status='pending' AND NEW.attempts=OLD.attempts-1 THEN
   IF OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.updated_at<OLD.updated_at
     OR NEW.available_at<=NEW.updated_at OR NEW.available_at>NEW.updated_at+interval '1 minute' THEN
    RAISE EXCEPTION 'Assistance defer requires a live lease and bounded delay' USING ERRCODE='23514';
   END IF;
  ELSIF NEW.attempts<>OLD.attempts THEN RAISE EXCEPTION 'Assistance attempts are monotonic' USING ERRCODE='23514'; END IF;
  IF NEW.status='expired' THEN
   IF NEW.expires_at>NEW.updated_at OR NEW.source_name<>'Erased outline' OR NEW.created_by IS NOT NULL THEN RAISE EXCEPTION 'Assistance has not expired' USING ERRCODE='23514'; END IF;
  ELSIF NEW.error_code='SOURCE_UNAVAILABLE' AND NEW.status='failed' THEN
   IF NEW.outline IS NOT NULL OR NEW.proposal IS NOT NULL THEN RAISE EXCEPTION 'Unavailable source must be erased' USING ERRCODE='23514'; END IF;
  ELSIF NEW.status<>OLD.status AND NOT(
    (NEW.status='processing' AND OLD.status IN('pending','processing') AND NEW.attempts=OLD.attempts+1)
    OR (OLD.status='processing' AND NEW.status IN('pending','ready','failed'))
    OR (OLD.status='pending' AND NEW.status='failed' AND NEW.error_code='ATTEMPTS_EXHAUSTED')) THEN RAISE EXCEPTION 'Invalid assistance transition' USING ERRCODE='23514'; END IF;
  IF NEW.status='ready' AND OLD.status<>'ready' THEN
   IF OLD.status<>'processing' OR OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at THEN RAISE EXCEPTION 'Assistance completion lease expired' USING ERRCODE='23514'; END IF;
   FOR citation IN SELECT cited.value FROM jsonb_array_elements(NEW.proposal->'slides') AS slide(value) CROSS JOIN LATERAL jsonb_array_elements(slide.value->'citations') AS cited(value) LOOP
    line_number:=substring(citation->>'locator' FROM '^outline line ([1-9][0-9]*)$')::integer;
    source_line:=(string_to_array(OLD.outline,E'\n'))[line_number];
    IF line_number IS NULL OR source_line IS NULL OR strpos(btrim(source_line),citation->>'excerpt')=0 THEN RAISE EXCEPTION 'Assistance citation is not exact source text' USING ERRCODE='23514'; END IF;
   END LOOP;
  ELSIF OLD.status='ready' AND NEW.status='ready' AND ROW(NEW.proposal,NEW.proposal_hash) IS DISTINCT FROM ROW(OLD.proposal,OLD.proposal_hash) THEN RAISE EXCEPTION 'Completed assistance is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;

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
   IF OLD.status NOT IN('pending','processing') OR OLD.available_at>NEW.updated_at OR (OLD.lease_until IS NOT NULL AND OLD.lease_until>NEW.updated_at) THEN RAISE EXCEPTION 'Text assistance claim unavailable' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='processing' AND NEW.status='pending' AND NEW.attempts=OLD.attempts-1 THEN
   IF OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.updated_at<OLD.updated_at
     OR NEW.available_at<=NEW.updated_at OR NEW.available_at>NEW.updated_at+interval '1 minute' THEN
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

CREATE OR REPLACE FUNCTION guard_presentation_question_suggestions_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source presentations%ROWTYPE; projected jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM id FROM workspaces WHERE id=NEW.workspace_id AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id) FOR UPDATE;
  IF NOT FOUND OR NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.error_code IS NOT NULL OR NOT presentation_assistance_author_active(NEW.workspace_id,NEW.created_by) THEN RAISE EXCEPTION 'Question suggestions author unavailable' USING ERRCODE='23514'; END IF;
  SELECT * INTO source FROM presentations WHERE workspace_id=NEW.workspace_id AND id=NEW.presentation_id AND status<>'archived' FOR SHARE;
  IF NOT FOUND OR source.draft_revision<>NEW.source_revision OR (SELECT count(*) FROM jsonb_array_elements(source.draft->'blocks') block WHERE openround_presentation_uuid_equal(block->>'id',NEW.block_id::text))<>1
   OR ((SELECT count(*) FROM presentation_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_text_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_question_suggestions_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp()))>=2 THEN RAISE EXCEPTION 'Question suggestions source or capacity unavailable' USING ERRCODE='23514'; END IF;
  SELECT openround_question_suggestions_source(block) INTO projected FROM jsonb_array_elements(source.draft->'blocks') block WHERE openround_presentation_uuid_equal(block->>'id',NEW.block_id::text);
  IF projected IS NULL OR projected IS DISTINCT FROM NEW.source_snapshot THEN RAISE EXCEPTION 'Question suggestions source changed' USING ERRCODE='23514'; END IF;
  IF NEW.request_hash<>encode(sha256(convert_to('{"schemaVersion":1,"requestId":'||to_jsonb(NEW.id::text)::text||',"presentationId":'||to_jsonb(NEW.presentation_id::text)::text||',"blockId":'||to_jsonb(NEW.block_id::text)::text||',"expectedRevision":'||NEW.source_revision||',"sourceDigest":'||to_jsonb(NEW.source_digest)::text||',"outputLanguage":"en"}','UTF8')),'hex') THEN RAISE EXCEPTION 'Question suggestions request fingerprint invalid' USING ERRCODE='23514'; END IF;
  INSERT INTO authoring_admission_receipts(workspace_id,kind,job_id,created_at) VALUES(NEW.workspace_id,'presentation',NEW.id,NEW.created_at);
 ELSE
  IF ROW(NEW.id,NEW.workspace_id,NEW.presentation_id,NEW.request_hash,NEW.source_digest,NEW.block_id,NEW.source_revision,NEW.output_language,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.workspace_id,OLD.presentation_id,OLD.request_hash,OLD.source_digest,OLD.block_id,OLD.source_revision,OLD.output_language,OLD.created_at,OLD.expires_at)
    OR (NEW.source_snapshot IS NOT NULL AND NEW.source_snapshot IS DISTINCT FROM OLD.source_snapshot) OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by) THEN RAISE EXCEPTION 'Question suggestions source identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.status='processing' AND NEW.attempts=OLD.attempts+1 THEN
   IF OLD.status NOT IN('pending','processing') OR OLD.available_at>NEW.updated_at OR (OLD.lease_until IS NOT NULL AND OLD.lease_until>NEW.updated_at) THEN RAISE EXCEPTION 'Question suggestions claim unavailable' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='processing' AND NEW.status='pending' AND NEW.attempts=OLD.attempts-1 THEN
   IF OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.updated_at<OLD.updated_at
     OR NEW.available_at<=NEW.updated_at OR NEW.available_at>NEW.updated_at+interval '1 minute' THEN
    RAISE EXCEPTION 'Question suggestions defer requires a live lease and bounded delay' USING ERRCODE='23514';
   END IF;
  ELSIF NEW.attempts<>OLD.attempts THEN RAISE EXCEPTION 'Question suggestions attempts are monotonic' USING ERRCODE='23514'; END IF;
  IF NEW.status='expired' THEN
   IF NEW.expires_at>NEW.updated_at OR NEW.created_by IS NOT NULL THEN RAISE EXCEPTION 'Question suggestions have not expired' USING ERRCODE='23514'; END IF;
  ELSIF NEW.error_code='SOURCE_UNAVAILABLE' AND NEW.status='failed' THEN
   IF NEW.source_snapshot IS NOT NULL OR NEW.proposal IS NOT NULL THEN RAISE EXCEPTION 'Unavailable source must be erased' USING ERRCODE='23514'; END IF;
  ELSIF NEW.status<>OLD.status AND NOT((NEW.status='processing' AND OLD.status IN('pending','processing') AND NEW.attempts=OLD.attempts+1) OR (OLD.status='processing' AND NEW.status IN('pending','ready','failed')) OR (OLD.status='pending' AND NEW.status='failed' AND NEW.error_code='ATTEMPTS_EXHAUSTED')) THEN RAISE EXCEPTION 'Invalid question suggestions transition' USING ERRCODE='23514'; END IF;
  IF NEW.status='ready' AND OLD.status<>'ready' THEN
   IF OLD.status<>'processing' OR OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.proposal->'source' IS DISTINCT FROM OLD.source_snapshot THEN RAISE EXCEPTION 'Question suggestions completion lease or source changed' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='ready' AND NEW.status='ready' AND ROW(NEW.proposal,NEW.proposal_hash) IS DISTINCT FROM ROW(OLD.proposal,OLD.proposal_hash) THEN RAISE EXCEPTION 'Completed question suggestions are immutable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
