-- ADR-004 Phase 1: Agentic Execution Layer — schema only.
-- No application code references these tables yet. Phase 2 (Recommender +
-- read-only UI surface) will be the first code change to consume them.
--
-- Reversibility: every table here is independent; dropping them is safe so
-- long as no Phase 2+ code is deployed. The audit_logs column is nullable, so
-- existing audit rows remain valid.

-- ---------------------------------------------------------------------------
-- action_proposals — the Recommender's output. One row per proposed next
-- action on an account. `superseded_by` allows preserving history when a
-- newer proposal replaces an older one (conflict resolution per ADR §14).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS action_proposals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN (
    'outreach.send_email',
    'schedule.book_call',
    'task.create',
    'task.escalate',
    'save.run_playbook',
    'crm.update_field'
  )),
  rationale       TEXT NOT NULL,
  supporting      JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence      NUMERIC(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  expected_impact JSONB NOT NULL,
  payload         JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_by   UUID REFERENCES action_proposals(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_action_proposals_account_created
  ON action_proposals (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_action_proposals_kind
  ON action_proposals (kind);

-- ---------------------------------------------------------------------------
-- proposal_approvals — the Approval Gate's decision. `decided_by` is NULL for
-- autonomous-mode decisions (the system decided, not a user). `reason` is
-- always populated (gate's downgrade reason, approver's note, etc.).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS proposal_approvals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id      UUID NOT NULL REFERENCES action_proposals(id) ON DELETE CASCADE,
  decided_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  decision         TEXT NOT NULL CHECK (decision IN ('approved','rejected','autonomous','blocked')),
  reason           TEXT NOT NULL,
  decided_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_proposal_approvals_proposal
  ON proposal_approvals (proposal_id);

-- ---------------------------------------------------------------------------
-- executed_actions — the Executor's record of a successful WorkflowPlugin
-- invocation. `correlation_id` threads proposal → approval → execution →
-- outcome and is mirrored on audit_logs rows (column added below).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS executed_actions (
  invocation_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id      UUID NOT NULL REFERENCES action_proposals(id),
  approval_id      UUID REFERENCES proposal_approvals(id) ON DELETE SET NULL,
  status           TEXT NOT NULL CHECK (status IN ('executed','failed','rolled_back')),
  payload          JSONB NOT NULL,
  result           JSONB NOT NULL,
  correlation_id   UUID NOT NULL,
  executed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_executed_actions_correlation
  ON executed_actions (correlation_id);
CREATE INDEX IF NOT EXISTS idx_executed_actions_proposal
  ON executed_actions (proposal_id);

-- ---------------------------------------------------------------------------
-- action_outcomes — measured impact of an executed action. Multiple outcome
-- rows per invocation are allowed (e.g. risk_score_delta_7d AND
-- risk_score_delta_30d on the same execution).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS action_outcomes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invocation_id    UUID NOT NULL REFERENCES executed_actions(invocation_id) ON DELETE CASCADE,
  metric           TEXT NOT NULL CHECK (metric IN (
    'risk_score_delta_7d',
    'risk_score_delta_30d',
    'mrr_retained',
    'churn_avoided',
    'task_closed'
  )),
  value            NUMERIC NOT NULL,
  basis            TEXT NOT NULL CHECK (basis IN ('computed','labelled')),
  measured_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_action_outcomes_invocation
  ON action_outcomes (invocation_id);
CREATE INDEX IF NOT EXISTS idx_action_outcomes_metric_basis
  ON action_outcomes (metric, basis);

-- ---------------------------------------------------------------------------
-- audit_logs.correlation_id — links the existing audit trail to the
-- orchestration chain. Nullable so existing rows remain valid and so audit
-- entries unrelated to the orchestrator (auth events, manual outreach,
-- integration syncs) need not populate it.
-- ---------------------------------------------------------------------------
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS correlation_id UUID;
CREATE INDEX IF NOT EXISTS idx_audit_logs_correlation
  ON audit_logs (correlation_id) WHERE correlation_id IS NOT NULL;
