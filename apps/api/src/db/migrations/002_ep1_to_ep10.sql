-- EP1–EP10 schema additions.
-- Append-only: every change here adds columns/tables; no existing data shape changes.

-- EP1/EP9: each agent run already stores output_summary, but we want a
-- dedicated human-readable summary field independent of the JSON payload.
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS summary TEXT;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS progress_state TEXT;

-- EP6: lazy AI summary per audit row. Kept in a sidecar table so audit_logs
-- stays truly immutable (the trigger blocks UPDATE/DELETE on it). The sidecar
-- is cache, not the audit record itself.
CREATE TABLE IF NOT EXISTS audit_log_summaries (
  audit_id UUID PRIMARY KEY REFERENCES audit_logs(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- EP4: dashboard executive summary cache. One row per day; refresh button
-- discards today's row and regenerates.
CREATE TABLE IF NOT EXISTS dashboard_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  day DATE NOT NULL UNIQUE,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  generated_by UUID REFERENCES users(id),
  generated_by_label TEXT NOT NULL DEFAULT 'scheduled',
  summary TEXT NOT NULL,
  inputs JSONB NOT NULL DEFAULT '{}'
);

-- EP2/EP3: per-user Google OAuth tokens. Refresh token is the long-lived
-- credential; access tokens are renewed transparently.
CREATE TABLE IF NOT EXISTS google_tokens (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  scope TEXT NOT NULL,
  token_type TEXT NOT NULL DEFAULT 'Bearer',
  expires_at TIMESTAMPTZ NOT NULL,
  email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- EP3: scheduled outreach calls. Tracks the meeting we created (in Google
-- Calendar or via deep-link) so the audit trail and account detail can show it.
CREATE TABLE IF NOT EXISTS scheduled_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  outreach_id UUID REFERENCES outreach_drafts(id),
  provider TEXT NOT NULL CHECK (provider IN ('google','teams_deeplink','outlook_deeplink')),
  external_event_id TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  attendees JSONB NOT NULL DEFAULT '[]',
  agenda TEXT NOT NULL,
  meet_link TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scheduled_calls_account ON scheduled_calls (account_id, start_time DESC);
CREATE INDEX IF NOT EXISTS idx_scheduled_calls_creator_time ON scheduled_calls (created_by, start_time);

-- EP8: per-user UI preferences (theme tri-state, sidebar collapsed).
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system')),
  sidebar_collapsed BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
