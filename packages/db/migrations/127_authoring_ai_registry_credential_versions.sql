ALTER TABLE authoring_ai_provider_registry
  ADD COLUMN credential_ref text COLLATE "C",
  ADD COLUMN credential_version text COLLATE "C",
  ADD CONSTRAINT authoring_ai_provider_registry_credential_metadata_check CHECK (
    (credential_ref IS NULL AND credential_version IS NULL)
    OR (
      credential_ref IS NOT NULL AND credential_ref ~ '^[a-z][a-z0-9_-]{0,63}$'
      AND credential_version IS NOT NULL AND credential_version ~ '^[!-~]{1,120}$'
    )
  );

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT INSERT (credential_ref, credential_version)
      ON authoring_ai_provider_registry TO openround_runtime;
  END IF;
END $$;
