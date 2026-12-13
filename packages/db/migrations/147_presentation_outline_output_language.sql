-- Historical and implicit-language rows retain their original DTO and queue schedule.
-- Older workers require available_at <= now < expires_at. Keep every explicit
-- language (including English) invisible to their claim query.
ALTER TABLE presentation_assistance_jobs
  ADD COLUMN output_language text,
  ADD COLUMN localized_available_at timestamptz,
  DROP CONSTRAINT presentation_assistance_jobs_request_contract_version_check,
  ADD CONSTRAINT presentation_assistance_jobs_request_contract_version_check CHECK (
    request_contract_version IN (1,2)
  ),
  ADD CONSTRAINT presentation_assistance_localized_schedule_valid CHECK (
    (output_language IS NULL AND request_contract_version IS DISTINCT FROM 2 AND localized_available_at IS NULL)
    OR (
      openround_presentation_text_language_valid(to_jsonb(output_language)) IS TRUE
      AND request_contract_version IS NOT DISTINCT FROM 2
      AND localized_available_at IS NOT NULL AND isfinite(localized_available_at)
      AND available_at = expires_at
    )
  ),
  ADD CONSTRAINT presentation_assistance_proposal_language_matches CHECK (
    proposal IS NULL OR CASE
      WHEN output_language IS NULL THEN NOT (proposal ? 'outputLanguage')
      ELSE proposal->'outputLanguage' IS NOT DISTINCT FROM to_jsonb(output_language)
    END
  );

CREATE INDEX presentation_assistance_effective_queue
  ON presentation_assistance_jobs ((COALESCE(localized_available_at,available_at)),created_at)
  WHERE status IN ('pending','processing');

-- Match the contracts' JSON key order and omit the separately stored model version.
-- Existing fingerprints are left intact. The locale is the final key in new hashes.
CREATE FUNCTION openround_localized_assistance_proposal_json(proposal jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE slide jsonb; citation jsonb; slides text:=''; citations text;
BEGIN
 FOR slide IN SELECT value FROM jsonb_array_elements(proposal->'slides') LOOP
  citations:='';
  FOR citation IN SELECT value FROM jsonb_array_elements(slide->'citations') LOOP
   citations:=citations||CASE WHEN citations='' THEN '' ELSE ',' END
     ||'{"locator":'||(citation->'locator')::text||',"excerpt":'||(citation->'excerpt')::text||'}';
  END LOOP;
  slides:=slides||CASE WHEN slides='' THEN '' ELSE ',' END
    ||'{"id":'||(slide->'id')::text||',"title":'||(slide->'title')::text||',"body":'||(slide->'body')::text
    ||',"citations":['||citations||']}';
 END LOOP;
 RETURN '{"schemaVersion":1,"sourceName":'||(proposal->'sourceName')::text
   ||',"sourceDigest":'||(proposal->'sourceDigest')::text||',"slides":['||slides||']'
   ||',"generatedAt":'||(proposal->'generatedAt')::text||',"provider":'||(proposal->'provider')::text
   ||',"model":'||(proposal->'model')::text||',"reviewWarning":'||(proposal->'reviewWarning')::text
   ||',"outputLanguage":'||(proposal->'outputLanguage')::text||'}';
END $$;

-- The row constraint above validates the locale and binds it to the admitted job.
CREATE OR REPLACE FUNCTION valid_presentation_assistance_proposal(proposal jsonb, source_name text, source_digest text, slide_count integer) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE slide jsonb; citation jsonb; slide_id text; ids text[]:='{}';
BEGIN
 IF jsonb_typeof(proposal) IS DISTINCT FROM 'object' OR NOT(proposal ?& ARRAY['schemaVersion','sourceName','sourceDigest','slides','generatedAt','provider','model','reviewWarning'])
   OR (proposal-ARRAY['schemaVersion','sourceName','sourceDigest','slides','generatedAt','provider','model','reviewWarning','outputLanguage'])<>'{}'::jsonb
   OR proposal->'schemaVersion'<>'1'::jsonb OR proposal->>'sourceName' IS DISTINCT FROM source_name OR proposal->>'sourceDigest' IS DISTINCT FROM source_digest
   OR jsonb_typeof(proposal->'slides') IS DISTINCT FROM 'array' OR jsonb_array_length(proposal->'slides')<>slide_count
   OR jsonb_typeof(proposal->'provider') IS DISTINCT FROM 'string' OR visual_import_utf16_length(btrim(proposal->>'provider')) NOT BETWEEN 1 AND 80
   OR jsonb_typeof(proposal->'model') IS DISTINCT FROM 'string' OR visual_import_utf16_length(btrim(proposal->>'model')) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(proposal->'generatedAt') IS DISTINCT FROM 'string' OR NOT isfinite((proposal->>'generatedAt')::timestamptz)
   OR proposal->>'reviewWarning' IS DISTINCT FROM 'AI-generated draft. Claims are unverified; review every slide and exact source citation before inserting.' THEN RETURN false; END IF;
 FOR slide IN SELECT value FROM jsonb_array_elements(proposal->'slides') LOOP
  slide_id:=slide->>'id';
  IF jsonb_typeof(slide) IS DISTINCT FROM 'object' OR NOT(slide ?& ARRAY['id','title','body','citations']) OR (slide-ARRAY['id','title','body','citations'])<>'{}'::jsonb
    OR jsonb_typeof(slide->'id') IS DISTINCT FROM 'string' OR NOT openround_presentation_uuid_equal(slide_id,slide_id) OR slide_id=ANY(ids)
    OR jsonb_typeof(slide->'title') IS DISTINCT FROM 'string' OR visual_import_utf16_length(btrim(slide->>'title')) NOT BETWEEN 1 AND 160
    OR jsonb_typeof(slide->'body') IS DISTINCT FROM 'string' OR visual_import_utf16_length(btrim(slide->>'body')) NOT BETWEEN 1 AND 2000
    OR jsonb_typeof(slide->'citations') IS DISTINCT FROM 'array' OR jsonb_array_length(slide->'citations') NOT BETWEEN 1 AND 4 THEN RETURN false; END IF;
  ids:=array_append(ids,slide_id);
  FOR citation IN SELECT value FROM jsonb_array_elements(slide->'citations') LOOP
   IF jsonb_typeof(citation) IS DISTINCT FROM 'object' OR NOT(citation ?& ARRAY['locator','excerpt']) OR (citation-ARRAY['locator','excerpt'])<>'{}'::jsonb
     OR jsonb_typeof(citation->'locator') IS DISTINCT FROM 'string' OR visual_import_utf16_length(btrim(citation->>'locator')) NOT BETWEEN 1 AND 120
     OR jsonb_typeof(citation->'excerpt') IS DISTINCT FROM 'string' OR visual_import_utf16_length(btrim(citation->>'excerpt')) NOT BETWEEN 1 AND 500 THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 RETURN octet_length(proposal::text)<=100000;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION guard_presentation_assistance_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE citation jsonb; line_number integer; source_line text;
 effective_available_at timestamptz:=COALESCE(NEW.localized_available_at,NEW.available_at);
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM id FROM workspaces WHERE id=NEW.workspace_id AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id) FOR UPDATE;
  IF NOT FOUND OR NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.error_code IS NOT NULL THEN RAISE EXCEPTION 'Invalid assistance initial state' USING ERRCODE='23514'; END IF;
  IF NOT presentation_assistance_author_active(NEW.workspace_id,NEW.created_by) THEN RAISE EXCEPTION 'Assistance author unavailable' USING ERRCODE='23514'; END IF;
  PERFORM id FROM presentations WHERE workspace_id=NEW.workspace_id AND id=NEW.presentation_id AND status<>'archived';
  IF NOT FOUND OR ((SELECT count(*) FROM presentation_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_text_assistance_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp())+(SELECT count(*) FROM presentation_question_suggestions_jobs WHERE workspace_id=NEW.workspace_id AND status IN('pending','processing') AND expires_at>statement_timestamp()))>=2 THEN RAISE EXCEPTION 'Assistance source or capacity unavailable' USING ERRCODE='23514'; END IF;
  IF NEW.output_language IS NOT NULL AND (
   NEW.source_digest IS DISTINCT FROM encode(sha256(convert_to(NEW.outline,'UTF8')),'hex')
   OR NEW.request_hash IS DISTINCT FROM encode(sha256(convert_to(
       '{"schemaVersion":1,"requestId":'||to_jsonb(NEW.id)::text||
       ',"presentationId":'||to_jsonb(NEW.presentation_id)::text||
       ',"sourceName":'||to_jsonb(NEW.source_name)::text||
       ',"outline":'||to_jsonb(NEW.outline)::text||
       ',"slideCount":'||NEW.slide_count||
       ',"outputLanguage":'||to_jsonb(NEW.output_language)::text||'}','UTF8')),'hex')
  ) THEN RAISE EXCEPTION 'Assistance localized request fingerprint invalid' USING ERRCODE='23514'; END IF;
  INSERT INTO authoring_admission_receipts(workspace_id,kind,job_id,created_at) VALUES(NEW.workspace_id,'presentation',NEW.id,NEW.created_at);
 ELSE
  IF ROW(NEW.id,NEW.workspace_id,NEW.presentation_id,NEW.request_hash,NEW.source_digest,NEW.slide_count,NEW.output_language,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.workspace_id,OLD.presentation_id,OLD.request_hash,OLD.source_digest,OLD.slide_count,OLD.output_language,OLD.created_at,OLD.expires_at)
    OR (NEW.outline IS NOT NULL AND NEW.outline IS DISTINCT FROM OLD.outline)
    OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by)
    OR (NEW.source_name IS DISTINCT FROM OLD.source_name AND NOT(NEW.created_by IS NULL AND NEW.source_name='Erased outline' AND NEW.outline IS NULL AND (NEW.status='expired' OR NEW.error_code='SOURCE_UNAVAILABLE'))) THEN RAISE EXCEPTION 'Assistance source identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.status='processing' AND NEW.attempts=OLD.attempts+1 THEN
   IF OLD.status NOT IN('pending','processing') OR COALESCE(OLD.localized_available_at,OLD.available_at)>NEW.updated_at OR (OLD.lease_until IS NOT NULL AND OLD.lease_until>NEW.updated_at) THEN RAISE EXCEPTION 'Assistance claim unavailable' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='processing' AND NEW.status='pending' AND NEW.attempts=OLD.attempts-1 THEN
   IF OLD.lease_until<=NEW.updated_at OR OLD.expires_at<=NEW.updated_at OR NEW.updated_at<OLD.updated_at
     OR effective_available_at<=NEW.updated_at OR effective_available_at>NEW.updated_at+interval '1 minute' THEN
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
   IF NEW.output_language IS NOT NULL AND NEW.proposal_hash IS DISTINCT FROM
     encode(sha256(convert_to(openround_localized_assistance_proposal_json(NEW.proposal),'UTF8')),'hex')
   THEN RAISE EXCEPTION 'Assistance localized proposal fingerprint invalid' USING ERRCODE='23514'; END IF;
  ELSIF OLD.status='ready' AND NEW.status='ready' AND ROW(NEW.proposal,NEW.proposal_hash) IS DISTINCT FROM ROW(OLD.proposal,OLD.proposal_hash) THEN RAISE EXCEPTION 'Completed assistance is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
