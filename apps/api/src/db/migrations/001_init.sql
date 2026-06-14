-- Verakis initial schema. Migration-driven (spec: DATABASE REQUIREMENTS).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','cs_manager','cs_leadership','revops','readonly')),
  password_hash TEXT NOT NULL,
  api_key_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_ids JSONB NOT NULL DEFAULT '{}',
  name TEXT NOT NULL,
  industry TEXT,
  geography TEXT,
  plan_tier TEXT,
  contract_size_band TEXT,
  mrr NUMERIC(14,2) NOT NULL DEFAULT 0,
  renewal_date DATE,
  owner_user_id UUID REFERENCES users(id),
  champion_name TEXT,
  next_qbr_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_accounts_name ON accounts (lower(name));

CREATE TABLE signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  value DOUBLE PRECISION NOT NULL,
  source TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_signals_account_type_time ON signals (account_id, type, observed_at DESC);

CREATE TABLE churn_definitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  rule TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE risk_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  category TEXT NOT NULL CHECK (category IN ('green','amber','red')),
  primary_risk_factor TEXT NOT NULL,
  contributions JSONB NOT NULL DEFAULT '[]',
  confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  confidence_band TEXT NOT NULL CHECK (confidence_band IN ('low','medium','high')),
  churn_definition_id TEXT NOT NULL REFERENCES churn_definitions(id),
  model_version TEXT NOT NULL,
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_risk_scores_account_time ON risk_scores (account_id, calculated_at DESC);

CREATE TABLE narratives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  risk_score_id UUID NOT NULL REFERENCES risk_scores(id),
  text TEXT NOT NULL,
  explanation_confidence INTEGER NOT NULL DEFAULT 0,
  reasoning_inputs JSONB NOT NULL DEFAULT '{}',
  generated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_narratives_account_time ON narratives (account_id, created_at DESC);

CREATE TABLE counterfactuals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  risk_score_id UUID NOT NULL REFERENCES risk_scores(id),
  signal_type TEXT NOT NULL,
  current_state TEXT NOT NULL,
  target_state TEXT NOT NULL,
  current_value DOUBLE PRECISION NOT NULL,
  target_value DOUBLE PRECISION NOT NULL,
  projected_score INTEGER NOT NULL,
  expected_impact TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_counterfactuals_account_time ON counterfactuals (account_id, created_at DESC);

CREATE TABLE outreach_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  risk_score_id UUID REFERENCES risk_scores(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','edited','approved','rejected','sent')),
  reasoning_inputs JSONB NOT NULL DEFAULT '{}',
  generated_by TEXT NOT NULL,
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_outreach_account_time ON outreach_drafts (account_id, created_at DESC);

CREATE TABLE tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  outreach_id UUID REFERENCES outreach_drafts(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','canceled')),
  due_date DATE NOT NULL,
  suggested_owner TEXT,
  crm_sync_status TEXT NOT NULL DEFAULT 'not_configured' CHECK (crm_sync_status IN ('pending','synced','failed','not_configured')),
  crm_external_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_tasks_account ON tasks (account_id, status);

CREATE TABLE agent_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('schedule','event','manual')),
  status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed','rolled_back')),
  input_summary JSONB NOT NULL DEFAULT '{}',
  output_summary JSONB NOT NULL DEFAULT '{}',
  error TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  duration_ms INTEGER
);
CREATE INDEX idx_agent_runs_agent_time ON agent_runs (agent_id, started_at DESC);

-- Immutable audit log: inserts only, enforced by trigger.
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','agent','system')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT '',
  account_id UUID,
  inputs JSONB NOT NULL DEFAULT '{}',
  outputs JSONB NOT NULL DEFAULT '{}',
  approval_decision TEXT CHECK (approval_decision IN ('approved','rejected','not_required')),
  outcome TEXT NOT NULL CHECK (outcome IN ('success','failure'))
);
CREATE INDEX idx_audit_time ON audit_logs (timestamp DESC);
CREATE INDEX idx_audit_account ON audit_logs (account_id);
CREATE INDEX idx_audit_action ON audit_logs (action);

CREATE OR REPLACE FUNCTION forbid_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is immutable: % not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_audit_mutation();

CREATE TABLE segment_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dimension TEXT NOT NULL CHECK (dimension IN ('industry','geography','plan_tier','contract_size')),
  segment_value TEXT NOT NULL,
  account_count INTEGER NOT NULL,
  avg_risk_score DOUBLE PRECISION NOT NULL,
  previous_avg_risk_score DOUBLE PRECISION,
  mrr_at_risk NUMERIC(14,2) NOT NULL DEFAULT 0,
  deteriorating BOOLEAN NOT NULL DEFAULT false,
  details JSONB NOT NULL DEFAULT '{}',
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE drift_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  feature_importance_shift JSONB NOT NULL DEFAULT '{}',
  score_distribution_shift DOUBLE PRECISION NOT NULL DEFAULT 0,
  cohort_drift JSONB NOT NULL DEFAULT '{}',
  prediction_behavior_change TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK (severity IN ('none','low','moderate','high')),
  summary TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_id TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  read_only BOOLEAN NOT NULL DEFAULT true,
  settings JSONB NOT NULL DEFAULT '{}',
  sync_cursor TEXT,
  last_sync_at TIMESTAMPTZ,
  last_sync_status TEXT NOT NULL DEFAULT 'never' CHECK (last_sync_status IN ('never','success','failed')),
  last_sync_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
