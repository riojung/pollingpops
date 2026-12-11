CREATE FUNCTION valid_round_summary_evidence_ids(ids text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT count(DISTINCT id) = cardinality(ids)
    AND coalesce(bool_and(id ~ '^(initial-accuracy|(question|recovery)-[1-9][0-9]{0,2})$'), true)
  FROM unnest(ids) AS evidence(id)
$$;

CREATE TABLE round_summary_approvals (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  quiz_version_id uuid NOT NULL,
  report_id uuid NOT NULL,
  report_revision uuid NOT NULL,
  disclosure_revision integer NOT NULL CHECK (disclosure_revision > 0),
  evidence_revision text NOT NULL CHECK (evidence_revision ~ '^[0-9a-f]{64}$'),
  evidence_ids text[] NOT NULL CHECK (
    cardinality(evidence_ids) BETWEEN 1 AND 12 AND valid_round_summary_evidence_ids(evidence_ids)
  ),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  draft_observations text[],
  draft_next_step_ids text[],
  draft_saved_at timestamptz,
  UNIQUE (workspace_id, actor_id, session_id, evidence_revision),
  FOREIGN KEY (workspace_id, actor_id) REFERENCES workspace_members(workspace_id, user_id)
    ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, session_id) REFERENCES game_sessions(workspace_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES reports(session_id) ON DELETE CASCADE,
  CHECK (
    (draft_saved_at IS NULL AND draft_observations IS NULL AND draft_next_step_ids IS NULL)
    OR (draft_saved_at IS NOT NULL AND draft_saved_at >= created_at AND draft_saved_at < expires_at
      AND draft_observations IS NOT NULL AND draft_next_step_ids IS NOT NULL
      AND cardinality(draft_observations) BETWEEN 1 AND 3
      AND cardinality(draft_next_step_ids) <= 2
      AND valid_round_summary_evidence_ids(draft_observations)
      AND valid_round_summary_evidence_ids(draft_next_step_ids)
      AND draft_observations <@ evidence_ids
      AND draft_next_step_ids <@ draft_observations)
  )
);
CREATE INDEX round_summary_approvals_source_idx ON round_summary_approvals (workspace_id, session_id);
CREATE INDEX round_summary_approvals_report_idx ON round_summary_approvals (session_id);
CREATE INDEX round_summary_approvals_expiry_idx ON round_summary_approvals (expires_at);

ALTER TABLE round_summary_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE round_summary_approvals FORCE ROW LEVEL SECURITY;

CREATE POLICY round_summary_approval_read ON round_summary_approvals FOR SELECT USING (
  (workspace_id::text = current_setting('app.workspace_id', true)
    AND actor_id::text = current_setting('app.round_summary_actor_id', true))
  OR (current_setting('app.system_access', true) = 'on'
    AND expires_at <= nullif(current_setting('app.round_summary_approval_expiry', true), '')::timestamptz)
);

CREATE POLICY round_summary_approval_insert ON round_summary_approvals FOR INSERT WITH CHECK (
  workspace_id::text = current_setting('app.workspace_id', true)
  AND actor_id::text = current_setting('app.round_summary_actor_id', true)
  AND draft_saved_at IS NULL
);

CREATE POLICY round_summary_approval_draft ON round_summary_approvals FOR UPDATE USING (
  workspace_id::text = current_setting('app.workspace_id', true)
  AND actor_id::text = current_setting('app.round_summary_actor_id', true)
  AND draft_saved_at IS NULL
) WITH CHECK (
  workspace_id::text = current_setting('app.workspace_id', true)
  AND actor_id::text = current_setting('app.round_summary_actor_id', true)
  AND draft_saved_at IS NOT NULL
);

CREATE POLICY round_summary_approval_expiry ON round_summary_approvals FOR DELETE USING (
  current_setting('app.system_access', true) = 'on'
  AND expires_at <= nullif(current_setting('app.round_summary_approval_expiry', true), '')::timestamptz
);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE ALL ON round_summary_approvals FROM openround_runtime;
    GRANT SELECT, DELETE ON round_summary_approvals TO openround_runtime;
    GRANT INSERT (
      id, workspace_id, actor_id, session_id, quiz_version_id, report_id, report_revision,
      disclosure_revision, evidence_revision, evidence_ids, created_at, expires_at
    ) ON round_summary_approvals TO openround_runtime;
    GRANT UPDATE (draft_observations, draft_next_step_ids, draft_saved_at)
      ON round_summary_approvals TO openround_runtime;
  END IF;
END $$;
