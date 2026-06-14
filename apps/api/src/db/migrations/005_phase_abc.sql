-- ============================================================================
-- Phase A + B + C migration (Google hardening + Approval Gateway v2 + Impact)
--
-- A. Google connector hardening
--    - google_tokens.refresh_token_ct       : ciphertext column (AES-256-GCM)
--    - google_tokens.refresh_token_iv       : per-row IV
--    - google_tokens.refresh_token_tag      : auth tag
--    - google_tokens.last_refresh_at        : last successful refresh
--    - google_tokens.last_refresh_status    : 'ok' | 'failed'
--    - google_tokens.last_refresh_error     : free-form, nullable
--    - connector_health                     : Connected | Degraded | Failed states
--
-- B. Approval Gateway v2
--    - approval_policies                    : per-actor / per-kind decision-mode rules
--    - audit_logs.prompt_version            : AI prompt template version (nullable)
--    - audit_logs.model_version             : model id, e.g. claude-sonnet-4-...
--    - audit_logs.connector_id              : which connector was touched
--    - audit_logs.evidence_refs             : JSONB array of evidence pointers
--    - proposal_edits                       : Edit-Before-Approve trail
--    - approval_decision check broadened to include all six lifecycle states
--
-- C. Impact score is computed in code (no schema change required) — but we add
--    accounts.renewal_date already exists, accounts.mrr already exists, so the
--    formula reads existing columns.
-- ============================================================================

-- ---- A: google_tokens encryption at rest --------------------------------
ALTER TABLE google_tokens ADD COLUMN IF NOT EXISTS refresh_token_ct  BYTEA;
ALTER TABLE google_tokens ADD COLUMN IF NOT EXISTS refresh_token_iv  BYTEA;
ALTER TABLE google_tokens ADD COLUMN IF NOT EXISTS refresh_token_tag BYTEA;
ALTER TABLE google_tokens ADD COLUMN IF NOT EXISTS last_refresh_at   TIMESTAMPTZ;
ALTER TABLE google_tokens ADD COLUMN IF NOT EXISTS last_refresh_status TEXT
  CHECK (last_refresh_status IS NULL OR last_refresh_status IN ('ok','failed'));
ALTER TABLE google_tokens ADD COLUMN IF NOT EXISTS last_refresh_error TEXT;

-- ---- A: connector health snapshots --------------------------------------
CREATE TABLE IF NOT EXISTS connector_health (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_id    TEXT NOT NULL,
  user_id         UUID REFERENCES users(id) ON DELETE CASCADE,
  state           TEXT NOT NULL CHECK (state IN ('connected','degraded','failed','disconnected')),
  probe_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  latency_ms      INTEGER,
  detail          TEXT,
  recovery        TEXT,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_connector_health_user_connector_time
  ON connector_health (user_id, connector_id, probe_at DESC);
CREATE INDEX IF NOT EXISTS idx_connector_health_state
  ON connector_health (state);

-- ---- B: approval_policies ------------------------------------------------
-- Decision modes (CLAUDE Code parity):
--   require_each      — every action requires a human decision (default)
--   approve_once      — pre-approve next N for this kind/account scope
--   always_approve    — autonomous for this kind within scope
--   always_require    — never auto-approve regardless of confidence
--   block             — refuse this kind under this scope (kill switch)
-- Scope: NULL account_id means "all accounts for this kind"; NULL kind means
-- "all kinds" — most-specific match wins (kind+account > kind > global).
CREATE TABLE IF NOT EXISTS approval_policies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind            TEXT CHECK (kind IS NULL OR kind IN (
    'outreach.send_email',
    'schedule.book_call',
    'task.create',
    'task.escalate',
    'save.run_playbook',
    'crm.update_field'
  )),
  account_id      UUID REFERENCES accounts(id) ON DELETE CASCADE,
  mode            TEXT NOT NULL CHECK (mode IN (
    'require_each','approve_once','always_approve','always_require','block'
  )),
  budget_remaining INTEGER,  -- for approve_once: decrements per use; null = unlimited
  expires_at      TIMESTAMPTZ,
  reason          TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_approval_policies_owner_kind
  ON approval_policies (owner_user_id, kind, account_id);
CREATE INDEX IF NOT EXISTS idx_approval_policies_expires
  ON approval_policies (expires_at) WHERE expires_at IS NOT NULL;

-- ---- B: Edit-Before-Approve trail ---------------------------------------
CREATE TABLE IF NOT EXISTS proposal_edits (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id     UUID NOT NULL REFERENCES action_proposals(id) ON DELETE CASCADE,
  edited_by       UUID NOT NULL REFERENCES users(id),
  before_payload  JSONB NOT NULL,
  after_payload   JSONB NOT NULL,
  diff_summary    TEXT NOT NULL,
  edited_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_proposal_edits_proposal
  ON proposal_edits (proposal_id, edited_at DESC);

-- ---- B: audit metadata extension ----------------------------------------
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS prompt_version  TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS model_version   TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS connector_id    TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS evidence_refs   JSONB;
CREATE INDEX IF NOT EXISTS idx_audit_logs_connector
  ON audit_logs (connector_id) WHERE connector_id IS NOT NULL;

-- ---- B: broaden proposal_approvals.decision check -----------------------
-- New decisions: 'edited_approved' (Edit-Before-Approve path), 'approved_once'
-- (consumed an approve_once budget). 'autonomous' already existed.
ALTER TABLE proposal_approvals DROP CONSTRAINT IF EXISTS proposal_approvals_decision_check;
ALTER TABLE proposal_approvals ADD CONSTRAINT proposal_approvals_decision_check
  CHECK (decision IN ('approved','rejected','autonomous','blocked','edited_approved','approved_once'));
