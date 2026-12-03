ALTER TABLE authoring_ai_attempts
  ADD COLUMN usage_route text CHECK (usage_route IN ('primary', 'fallback', 'legacy')),
  ADD COLUMN usage_billing_key text CHECK (usage_billing_key ~ '^[0-9a-f]{64}$'),
  ADD COLUMN usage_input_limit integer CHECK (usage_input_limit BETWEEN 1 AND 10000000),
  ADD COLUMN usage_output_limit integer CHECK (usage_output_limit BETWEEN 1 AND 10000000),
  ADD COLUMN usage_input_rate integer CHECK (usage_input_rate BETWEEN 0 AND 1000000000),
  ADD COLUMN usage_output_rate integer CHECK (usage_output_rate BETWEEN 0 AND 1000000000),
  ADD COLUMN usage_monthly_token_limit bigint CHECK (usage_monthly_token_limit BETWEEN 0 AND 1000000000000),
  ADD COLUMN usage_monthly_usd_limit bigint CHECK (usage_monthly_usd_limit BETWEEN 0 AND 1000000000000),
  ADD COLUMN usage_input_tokens bigint CHECK (usage_input_tokens BETWEEN 0 AND 9007199254740991),
  ADD COLUMN usage_output_tokens bigint CHECK (usage_output_tokens BETWEEN 0 AND 9007199254740991),
  ADD COLUMN usage_provider_request_id text CHECK (usage_provider_request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  ADD COLUMN usage_reserved_usd_micros numeric GENERATED ALWAYS AS (
    div(usage_input_limit::numeric * usage_input_rate + usage_output_limit::numeric * usage_output_rate + 999999, 1000000)
  ) STORED,
  ADD COLUMN usage_estimated_usd_micros numeric GENERATED ALWAYS AS (
    div(usage_input_tokens::numeric * usage_input_rate + usage_output_tokens::numeric * usage_output_rate + 999999, 1000000)
  ) STORED,
  ADD COLUMN usage_billed_usd_micros bigint CHECK (usage_billed_usd_micros BETWEEN 0 AND 9007199254740991),
  ADD COLUMN usage_reconciled_at timestamptz CHECK (isfinite(usage_reconciled_at)),
  ADD COLUMN usage_budget_exceeded boolean NOT NULL DEFAULT false,
  ADD CHECK ((usage_billing_key IS NULL) = (usage_route IS NULL)),
  ADD CHECK ((usage_billing_key IS NULL) = (usage_input_limit IS NULL)),
  ADD CHECK ((usage_billing_key IS NULL) = (usage_output_limit IS NULL)),
  ADD CHECK ((usage_input_rate IS NULL) = (usage_output_rate IS NULL)),
  ADD CHECK (usage_billing_key IS NOT NULL OR (
    usage_input_rate IS NULL AND usage_monthly_token_limit IS NULL AND usage_monthly_usd_limit IS NULL
    AND usage_input_tokens IS NULL AND usage_provider_request_id IS NULL
    AND usage_billed_usd_micros IS NULL AND NOT usage_budget_exceeded
  )),
  ADD CHECK (usage_monthly_usd_limit IS NULL OR usage_input_rate IS NOT NULL),
  ADD CHECK (usage_route IS NULL OR outcome IS NULL OR outcome = 'canceled' OR route IS NOT DISTINCT FROM usage_route),
  ADD CHECK ((usage_input_tokens IS NULL) = (usage_output_tokens IS NULL)),
  ADD CHECK (usage_input_tokens IS NULL OR (outcome IS NOT NULL AND outcome <> 'canceled')),
  ADD CHECK (usage_provider_request_id IS NULL OR (
    (outcome IS NOT NULL AND outcome <> 'canceled') OR usage_billed_usd_micros IS NOT NULL
  )),
  ADD CHECK ((usage_billed_usd_micros IS NULL) = (usage_reconciled_at IS NULL)),
  ADD CHECK (NOT usage_budget_exceeded OR usage_input_tokens IS NOT NULL OR usage_billed_usd_micros IS NOT NULL),
  ADD CHECK (usage_billed_usd_micros IS NULL OR (
    usage_provider_request_id IS NOT NULL AND usage_reconciled_at >= reserved_at
    AND ((outcome IS NOT NULL AND outcome <> 'canceled') OR (outcome IS NULL AND usage_reconciled_at >= expires_at))
  ));

CREATE UNIQUE INDEX authoring_ai_attempts_billing_request
  ON authoring_ai_attempts (usage_billing_key, usage_provider_request_id) WHERE usage_provider_request_id IS NOT NULL;
CREATE INDEX authoring_ai_attempts_usage_month
  ON authoring_ai_attempts (usage_billing_key, reserved_at) WHERE outcome IS DISTINCT FROM 'canceled';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openround_runtime') THEN
    GRANT INSERT (
      usage_route, usage_billing_key, usage_input_limit, usage_output_limit,
      usage_input_rate, usage_output_rate, usage_monthly_token_limit, usage_monthly_usd_limit
    ) ON authoring_ai_attempts TO openround_runtime;
    GRANT UPDATE (
      usage_input_tokens, usage_output_tokens, usage_provider_request_id, usage_billed_usd_micros,
      usage_reconciled_at, usage_budget_exceeded
    ) ON authoring_ai_attempts TO openround_runtime;
  END IF;
END $$;
