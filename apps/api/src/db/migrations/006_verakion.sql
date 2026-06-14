-- ============================================================================
-- Verakion — stateful AI orchestration agent.
--
-- Adds:
--   chat_threads        one conversation per (user, thread); titled, mutable
--   chat_messages       role/content rows in a thread; tool_calls JSONB
--   agent_memory        per-user typed memory (preference / fact / workflow / approval)
--   agent_plans         execution plans the agent proposes before any side-effect
--   agent_executions    actual execution records (success/failure, trace)
--
-- Verakion's contract:
--   1. Every message that proposes side-effects writes a plan first.
--   2. A plan is non-side-effecting; approval is what triggers execution.
--   3. Executions emit an immutable audit row (correlationId = plan.id).
-- ============================================================================

CREATE TABLE IF NOT EXISTS chat_threads (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT NOT NULL DEFAULT 'New conversation',
  pinned          BOOLEAN NOT NULL DEFAULT false,
  archived        BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_threads_user
  ON chat_threads (user_id, updated_at DESC) WHERE archived = false;

CREATE TABLE IF NOT EXISTS chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  content         TEXT NOT NULL,
  tool_calls      JSONB NOT NULL DEFAULT '[]'::jsonb,
  plan_id         UUID,                              -- optional FK after agent_plans below
  model_version   TEXT,
  prompt_version  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_thread_time
  ON chat_messages (thread_id, created_at);

-- ---------------------------------------------------------------------------
-- agent_memory — typed key/value memory per user.
-- kinds:
--   preference  — explicit user preferences (e.g. "always ask before sending")
--   fact        — durable facts ("Acme's CSM is Priya")
--   workflow    — multi-turn state ("we are in the middle of writing an email")
--   approval    — approval history summaries used to inform future suggestions
-- key uniqueness is per (user, kind, key). expires_at = NULL means durable.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_memory (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('preference','fact','workflow','approval')),
  key             TEXT NOT NULL,
  value           JSONB NOT NULL,
  expires_at      TIMESTAMPTZ,
  source_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, key)
);
CREATE INDEX IF NOT EXISTS idx_agent_memory_user_kind
  ON agent_memory (user_id, kind, updated_at DESC);

-- ---------------------------------------------------------------------------
-- agent_plans — every side-effecting tool call goes through a plan.
-- status lifecycle:
--   proposed → approved → executing → executed | failed
--                    \→ rejected (terminal)
--                    \→ cancelled (terminal — agent decided to skip)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_plans (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  message_id      UUID REFERENCES chat_messages(id) ON DELETE SET NULL,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool_name       TEXT NOT NULL,
  arguments       JSONB NOT NULL DEFAULT '{}'::jsonb,
  preview         TEXT NOT NULL,                   -- human-readable plan summary
  rationale       TEXT NOT NULL DEFAULT '',
  confidence      NUMERIC(4,3) NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
  supporting      JSONB NOT NULL DEFAULT '[]'::jsonb,
  expected_impact JSONB,
  status          TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN
    ('proposed','approved','approved_once','autonomous','executing','executed','failed','rejected','cancelled','blocked')),
  decided_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  decision_reason TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agent_plans_thread
  ON agent_plans (thread_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_plans_user_status
  ON agent_plans (user_id, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- agent_executions — actual execution records (post-approval).
-- result is the tool's return; error is populated only on status=failed.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_executions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id         UUID NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,
  status          TEXT NOT NULL CHECK (status IN ('executed','failed','rolled_back')),
  result          JSONB NOT NULL DEFAULT '{}'::jsonb,
  error           TEXT,
  duration_ms     INTEGER,
  attempt         INTEGER NOT NULL DEFAULT 1,
  executed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agent_executions_plan
  ON agent_executions (plan_id, executed_at DESC);

-- Backfill the chat_messages.plan_id FK now that agent_plans exists.
ALTER TABLE chat_messages
  ADD CONSTRAINT fk_chat_messages_plan
  FOREIGN KEY (plan_id) REFERENCES agent_plans(id) ON DELETE SET NULL;
