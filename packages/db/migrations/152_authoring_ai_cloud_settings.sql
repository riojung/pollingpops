CREATE TABLE authoring_ai_cloud_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  active_revision integer CHECK (active_revision BETWEEN 1 AND version),
  active_settings jsonb,
  active_credential text,
  pending_revision integer CHECK (pending_revision BETWEEN 1 AND version),
  pending_settings jsonb,
  pending_credential text,
  CHECK (
    num_nonnulls(active_revision, active_settings, active_credential) IN (0, 3)
    AND num_nonnulls(pending_revision, pending_settings, pending_credential) IN (0, 3)
  ),
  CHECK (active_revision < pending_revision),
  CHECK (jsonb_typeof(active_settings) = 'object'),
  CHECK (jsonb_typeof(pending_settings) = 'object'),
  CHECK (octet_length(active_credential) BETWEEN 43 AND 5520),
  CHECK (octet_length(pending_credential) BETWEEN 43 AND 5520)
);

INSERT INTO authoring_ai_cloud_settings (singleton) VALUES (true);

ALTER TABLE authoring_ai_cloud_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE authoring_ai_cloud_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY authoring_ai_cloud_settings_system ON authoring_ai_cloud_settings
  USING (current_setting('app.system_access', true) = 'on')
  WITH CHECK (current_setting('app.system_access', true) = 'on');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    REVOKE ALL ON authoring_ai_cloud_settings FROM openround_runtime;
    GRANT SELECT ON authoring_ai_cloud_settings TO openround_runtime;
    GRANT UPDATE (
      version, active_revision, active_settings, active_credential,
      pending_revision, pending_settings, pending_credential
    ) ON authoring_ai_cloud_settings TO openround_runtime;
  END IF;
END $$;
