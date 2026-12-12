CREATE FUNCTION valid_round_summary_review_visibility(
  next_step_ids text[], hidden_next_step_ids text[], observation_ids text[], hidden_observation_ids text[]
) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(next_step_ids) AS step(id)
    WHERE NOT (id = ANY(hidden_next_step_ids))
      AND (NOT (id = ANY(observation_ids)) OR id = ANY(hidden_observation_ids))
  )
$$;

CREATE TABLE round_summary_draft_reviews (
  approval_id uuid PRIMARY KEY REFERENCES round_summary_approvals(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('editing', 'approved')),
  observation_ids text[] NOT NULL CHECK (
    cardinality(observation_ids) BETWEEN 1 AND 3 AND valid_round_summary_evidence_ids(observation_ids)
  ),
  hidden_observation_ids text[] NOT NULL CHECK (
    hidden_observation_ids <@ observation_ids AND valid_round_summary_evidence_ids(hidden_observation_ids)
  ),
  next_step_ids text[] NOT NULL CHECK (
    cardinality(next_step_ids) <= 2 AND valid_round_summary_evidence_ids(next_step_ids)
  ),
  hidden_next_step_ids text[] NOT NULL CHECK (
    hidden_next_step_ids <@ next_step_ids AND valid_round_summary_evidence_ids(hidden_next_step_ids)
  ),
  updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
  CHECK (
    coalesce(array_ndims(observation_ids),1) = 1 AND coalesce(array_ndims(hidden_observation_ids),1) = 1
    AND coalesce(array_ndims(next_step_ids),1) = 1 AND coalesce(array_ndims(hidden_next_step_ids),1) = 1
  ),
  CHECK (valid_round_summary_review_visibility(
    next_step_ids, hidden_next_step_ids, observation_ids, hidden_observation_ids
  )),
  CHECK (state = 'editing' OR cardinality(hidden_observation_ids) < cardinality(observation_ids))
);

CREATE INDEX round_summary_approvals_latest_draft_idx ON round_summary_approvals (
  workspace_id, actor_id, session_id, quiz_version_id, report_id, report_revision, draft_saved_at DESC, id DESC
) WHERE draft_saved_at IS NOT NULL;

CREATE FUNCTION enforce_round_summary_draft_review_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'Round summary review must start at revision 1' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.state = 'approved' OR NEW.revision <> OLD.revision + 1 OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'Round summary review revision is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER round_summary_draft_review_revision
  BEFORE INSERT OR UPDATE ON round_summary_draft_reviews
  FOR EACH ROW EXECUTE FUNCTION enforce_round_summary_draft_review_revision();

ALTER TABLE round_summary_draft_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE round_summary_draft_reviews FORCE ROW LEVEL SECURITY;

CREATE POLICY round_summary_draft_review_scope ON round_summary_draft_reviews USING (
  approval_id::text = current_setting('app.round_summary_review_approval_id', true)
  AND EXISTS (
    SELECT 1 FROM round_summary_approvals approval
    WHERE approval.id = round_summary_draft_reviews.approval_id
      AND approval.workspace_id::text = current_setting('app.workspace_id', true)
      AND approval.actor_id::text = current_setting('app.round_summary_actor_id', true)
      AND approval.session_id::text = current_setting('app.round_summary_review_session_id', true)
      AND approval.draft_saved_at IS NOT NULL
      AND round_summary_draft_reviews.updated_at >= approval.draft_saved_at
      AND round_summary_draft_reviews.updated_at < approval.expires_at
      AND cardinality(round_summary_draft_reviews.observation_ids) = cardinality(approval.draft_observations)
      AND cardinality(round_summary_draft_reviews.next_step_ids) = cardinality(approval.draft_next_step_ids)
      AND round_summary_draft_reviews.observation_ids <@ approval.evidence_ids
      AND round_summary_draft_reviews.next_step_ids <@ approval.evidence_ids
  )
);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE ALL ON round_summary_draft_reviews FROM openround_runtime;
    GRANT SELECT ON round_summary_draft_reviews TO openround_runtime;
    GRANT INSERT (
      approval_id, revision, state, observation_ids, hidden_observation_ids,
      next_step_ids, hidden_next_step_ids, updated_at
    ) ON round_summary_draft_reviews TO openround_runtime;
    GRANT UPDATE (
      revision, state, observation_ids, hidden_observation_ids, next_step_ids,
      hidden_next_step_ids, updated_at
    ) ON round_summary_draft_reviews TO openround_runtime;
  END IF;
END $$;
