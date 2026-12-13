-- Previous workers require available_at <= now < expires_at.
-- Localized jobs use a separate schedule so only updated workers can claim them.
ALTER TABLE presentation_question_suggestions_jobs
  ADD COLUMN localized_available_at timestamptz,
  DROP CONSTRAINT presentation_question_suggestions_jobs_output_language_check,
  ADD CONSTRAINT presentation_question_suggestions_output_language_valid CHECK (
    openround_presentation_text_language_valid(to_jsonb(output_language)) IS TRUE
  ),
  ADD CONSTRAINT presentation_question_suggestions_schedule_valid CHECK (
    (output_language = 'en' AND localized_available_at IS NULL)
    OR (
      output_language <> 'en'
      AND request_contract_version IS NOT NULL
      AND localized_available_at IS NOT NULL AND isfinite(localized_available_at)
      AND available_at = expires_at
    )
  ),
  ADD CONSTRAINT presentation_question_suggestions_proposal_language_matches CHECK (
    proposal IS NULL OR proposal->>'outputLanguage' IS NOT DISTINCT FROM output_language
  );

CREATE INDEX presentation_question_suggestions_effective_queue
  ON presentation_question_suggestions_jobs ((COALESCE(localized_available_at, available_at)), created_at)
  WHERE status IN ('pending','processing');

-- Preserve canonical key order and English bytes for existing proposal and request hashes.
CREATE OR REPLACE FUNCTION openround_question_suggestions_proposal_json(proposal jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE suggestion jsonb; citation jsonb; suggestions text:=''; citations text;
BEGIN
 FOR suggestion IN SELECT value FROM jsonb_array_elements(proposal->'suggestions') LOOP
  citations:='';
  FOR citation IN SELECT value FROM jsonb_array_elements(suggestion->'citations') LOOP
   citations:=citations||CASE WHEN citations='' THEN '' ELSE ',' END||'{"locator":'||(citation->'locator')::text||',"excerpt":'||(citation->'excerpt')::text||'}';
  END LOOP;
  suggestions:=suggestions||CASE WHEN suggestions='' THEN '' ELSE ',' END||'{"id":'||(suggestion->'id')::text||',"kind":'||(suggestion->'kind')::text||',"type":"open_text","prompt":'||(suggestion->'prompt')::text||',"citations":['||citations||']}';
 END LOOP;
 RETURN '{"schemaVersion":1,"blockId":'||(proposal->'blockId')::text||',"source":'||openround_question_suggestions_source_json(proposal->'source')||',"sourceDigest":'||(proposal->'sourceDigest')::text||',"outputLanguage":'||(proposal->'outputLanguage')::text||',"suggestions":['||suggestions||'],"provider":'||(proposal->'provider')::text||',"model":'||(proposal->'model')::text||',"generatedAt":'||(proposal->'generatedAt')::text||',"reviewWarning":'||(proposal->'reviewWarning')::text||'}';
END $$;

CREATE OR REPLACE FUNCTION openround_question_suggestions_proposal_valid(proposal jsonb,target_block uuid,source_digest text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE suggestion jsonb; citation jsonb; section_text text; body_index integer; paragraph_index integer; body_cited boolean; ids text[]:='{}'; prompts text[]:='{}'; position integer:=0;
BEGIN
 IF jsonb_typeof(proposal) IS DISTINCT FROM 'object' OR NOT(proposal ?& ARRAY['schemaVersion','blockId','source','sourceDigest','outputLanguage','suggestions','provider','model','generatedAt','reviewWarning'])
  OR proposal-ARRAY['schemaVersion','blockId','source','sourceDigest','outputLanguage','suggestions','provider','model','generatedAt','reviewWarning']<>'{}'::jsonb
  OR proposal->'schemaVersion' IS DISTINCT FROM '1'::jsonb OR proposal->>'blockId' IS DISTINCT FROM target_block::text OR proposal->'blockId' IS DISTINCT FROM proposal->'source'->'blockId'
  OR proposal->>'sourceDigest' IS DISTINCT FROM source_digest OR NOT openround_question_suggestions_source_valid(proposal->'source')
  OR encode(sha256(convert_to(openround_question_suggestions_source_json(proposal->'source'),'UTF8')),'hex') IS DISTINCT FROM source_digest
  OR openround_presentation_text_language_valid(proposal->'outputLanguage') IS NOT TRUE
  OR openround_presentation_plain_text_valid(proposal->'provider',80,true) IS NOT TRUE OR visual_import_utf16_length(proposal->>'provider')>80 OR proposal->>'provider'<>openround_question_suggestions_trim(proposal->>'provider')
  OR openround_presentation_plain_text_valid(proposal->'model',120,true) IS NOT TRUE OR visual_import_utf16_length(proposal->>'model')>120 OR proposal->>'model'<>openround_question_suggestions_trim(proposal->>'model')
  OR jsonb_typeof(proposal->'generatedAt') IS DISTINCT FROM 'string' OR proposal->>'generatedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$' OR NOT isfinite((proposal->>'generatedAt')::timestamptz)
  OR proposal->>'reviewWarning' IS DISTINCT FROM 'AI-generated questions are unverified. Exact citations identify source wording and do not verify the suggested framing or claims. Review both questions before inserting one.'
  OR jsonb_typeof(proposal->'suggestions') IS DISTINCT FROM 'array' OR jsonb_array_length(proposal->'suggestions')<>2 THEN RETURN false; END IF;
 FOR suggestion IN SELECT value FROM jsonb_array_elements(proposal->'suggestions') LOOP
  position:=position+1; body_cited:=false;
  IF jsonb_typeof(suggestion) IS DISTINCT FROM 'object' OR NOT(suggestion ?& ARRAY['id','kind','type','prompt','citations']) OR suggestion-ARRAY['id','kind','type','prompt','citations']<>'{}'::jsonb
   OR NOT COALESCE(openround_presentation_uuid_equal(suggestion->>'id',suggestion->>'id'),false) OR suggestion->>'id'<>lower(suggestion->>'id') OR suggestion->>'id'=ANY(ids)
   OR suggestion->>'kind' IS DISTINCT FROM (CASE WHEN position=1 THEN 'discussion' ELSE 'reflection' END) OR suggestion->>'type' IS DISTINCT FROM 'open_text'
   OR openround_presentation_plain_text_valid(suggestion->'prompt',500,true) IS NOT TRUE OR visual_import_utf16_length(suggestion->>'prompt')>500 OR suggestion->>'prompt'<>openround_question_suggestions_trim(suggestion->>'prompt')
   OR lower(regexp_replace(normalize(suggestion->>'prompt',NFKC),'\s+',' ','g'))=ANY(prompts)
   OR jsonb_typeof(suggestion->'citations') IS DISTINCT FROM 'array' OR jsonb_array_length(suggestion->'citations') NOT BETWEEN 1 AND 4 THEN RETURN false; END IF;
  ids:=array_append(ids,suggestion->>'id'); prompts:=array_append(prompts,lower(regexp_replace(normalize(suggestion->>'prompt',NFKC),'\s+',' ','g')));
  FOR citation IN SELECT value FROM jsonb_array_elements(suggestion->'citations') LOOP
   IF jsonb_typeof(citation) IS DISTINCT FROM 'object' OR NOT(citation ?& ARRAY['locator','excerpt']) OR citation-ARRAY['locator','excerpt']<>'{}'::jsonb
    OR openround_presentation_plain_text_valid(citation->'locator',120,true) IS NOT TRUE OR visual_import_utf16_length(citation->>'locator')>120 OR citation->>'locator'<>openround_question_suggestions_trim(citation->>'locator')
    OR openround_presentation_plain_text_valid(citation->'excerpt',500,true) IS NOT TRUE OR visual_import_utf16_length(citation->>'excerpt')>500 OR citation->>'excerpt'<>openround_question_suggestions_trim(citation->>'excerpt') THEN RETURN false; END IF;
   section_text:=NULL;
   IF citation->>'locator'='title' THEN section_text:=proposal->'source'->'title'->>'text';
   ELSIF citation->>'locator' ~ '^body [1-8] paragraph [1-9][0-9]{0,3}$' THEN
    body_index:=split_part(citation->>'locator',' ',2)::integer-1; paragraph_index:=split_part(citation->>'locator',' ',4)::integer-1;
    section_text:=proposal->'source'->'body'->body_index->'paragraphs'->paragraph_index->>'text'; body_cited:=true;
   END IF;
   IF section_text IS NULL OR strpos(section_text,citation->>'excerpt')=0 THEN RETURN false; END IF;
  END LOOP;
  IF NOT body_cited THEN RETURN false; END IF;
 END LOOP;
 RETURN octet_length(proposal::text)<=262144;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION guard_presentation_question_suggestions_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source presentations%ROWTYPE; projected jsonb;
 effective_available_at timestamptz:=COALESCE(NEW.localized_available_at, NEW.available_at);
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM id FROM workspaces WHERE id=NEW.workspace_id AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id) FOR UPDATE;
  IF NOT FOUND OR NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.error_code IS NOT NULL OR NOT presentation_assistance_author_active(NEW.workspace_id,NEW.created_by) THEN RAISE EXCEPTION 'Question suggestions author unavailable' USING ERRCODE='23514'; END IF;
  SELECT * INTO source FROM presentations WHERE workspace_id=NEW.workspace_id AND id=NEW.presentation_id AND status<>'archived' FOR SHARE;
  IF NOT FOUND OR source.draft_revision<>NEW.source_revision OR (SELECT count(*) FROM jsonb_array_elements(source.draft->'blocks') block WHERE openround_presentation_uuid_equal(block->>'id',NEW.block_id::text))<>1
   OR ((SELECT count(*) FROM presentation_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_text_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_question_suggestions_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp()))>=2 THEN RAISE EXCEPTION 'Question suggestions source or capacity unavailable' USING ERRCODE='23514'; END IF;
  SELECT openround_question_suggestions_source(block) INTO projected FROM jsonb_array_elements(source.draft->'blocks') block WHERE openround_presentation_uuid_equal(block->>'id',NEW.block_id::text);
  IF projected IS NULL OR projected IS DISTINCT FROM NEW.source_snapshot THEN RAISE EXCEPTION 'Question suggestions source changed' USING ERRCODE='23514'; END IF;
  IF NEW.request_hash<>encode(sha256(convert_to('{"schemaVersion":1,"requestId":'||to_jsonb(NEW.id::text)::text||',"presentationId":'||to_jsonb(NEW.presentation_id::text)::text||',"blockId":'||to_jsonb(NEW.block_id::text)::text||',"expectedRevision":'||NEW.source_revision||',"sourceDigest":'||to_jsonb(NEW.source_digest)::text||',"outputLanguage":'||to_jsonb(NEW.output_language)::text||'}','UTF8')),'hex') THEN RAISE EXCEPTION 'Question suggestions request fingerprint invalid' USING ERRCODE='23514'; END IF;
  INSERT INTO authoring_admission_receipts(workspace_id,kind,job_id,created_at) VALUES(NEW.workspace_id,'presentation',NEW.id,NEW.created_at);
 ELSE
  IF ROW(NEW.id,NEW.workspace_id,NEW.presentation_id,NEW.request_hash,NEW.source_digest,NEW.block_id,NEW.source_revision,NEW.output_language,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.workspace_id,OLD.presentation_id,OLD.request_hash,OLD.source_digest,OLD.block_id,OLD.source_revision,OLD.output_language,OLD.created_at,OLD.expires_at)
    OR (NEW.source_snapshot IS NOT NULL AND NEW.source_snapshot IS DISTINCT FROM OLD.source_snapshot) OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by) THEN RAISE EXCEPTION 'Question suggestions source identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.status='processing' AND NEW.attempts=OLD.attempts+1 THEN
   IF OLD.status NOT IN('pending','processing') OR COALESCE(OLD.localized_available_at, OLD.available_at)>NEW.updated_at OR (OLD.lease_until IS NOT NULL AND OLD.lease_until>NEW.updated_at) THEN RAISE EXCEPTION 'Question suggestions claim unavailable' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='processing' AND NEW.status='pending' AND NEW.attempts=OLD.attempts-1 THEN
   IF OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.updated_at<OLD.updated_at
     OR effective_available_at<=NEW.updated_at OR effective_available_at>NEW.updated_at+interval '1 minute' THEN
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
