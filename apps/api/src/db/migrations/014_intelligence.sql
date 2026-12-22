CREATE TABLE account_stakeholders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  email text NOT NULL CHECK (email=lower(email)),
  role text NOT NULL CHECK (role IN ('champion','decision_maker','contact')),
  suppressed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id,email)
);

CREATE TABLE health_models (
  version serial PRIMARY KEY,
  weights jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id)
);
INSERT INTO health_models(weights) VALUES
  ('{"adoption":20,"engagement":15,"support":15,"sentiment":15,"renewal":10,"billing":10,"relationship":15}');

CREATE INDEX IF NOT EXISTS audit_log_account_latest ON audit_logs(account_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS signal_health_latest ON signals(account_id,type,observed_at DESC, ingested_at DESC);
