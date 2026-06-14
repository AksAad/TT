-- ============================================================================
-- Verakion v2 — orchestrator + delegated subagents over OpenRouter.
--
-- Tracks the LLM agent loop: every Anthropic-style tool-call cycle that the
-- orchestrator (or a delegated subagent) performs is recorded so the audit UI
-- and developer console can replay the full reasoning trace.
-- ============================================================================

-- orchestrator_runs : one row per chat turn that invokes the LLM. Multiple
-- subagents may execute under one run.
CREATE TABLE IF NOT EXISTS orchestrator_runs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_message_id UUID REFERENCES chat_messages(id) ON DELETE SET NULL,
  trigger_text    TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('running','completed','failed','cancelled')) DEFAULT 'running',
  model           TEXT NOT NULL,
  input_tokens    INTEGER,
  output_tokens   INTEGER,
  duration_ms     INTEGER,
  error           TEXT,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_orchestrator_runs_thread
  ON orchestrator_runs (thread_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_orchestrator_runs_user
  ON orchestrator_runs (user_id, started_at DESC);

-- subagent_runs : one row per subagent invocation. parent_run_id ties back to
-- the orchestrator_runs that delegated.
CREATE TABLE IF NOT EXISTS subagent_runs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_run_id   UUID NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  thread_id       UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subagent_name   TEXT NOT NULL,
  task            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('running','completed','failed')) DEFAULT 'running',
  model           TEXT NOT NULL,
  result          TEXT,
  tool_calls      JSONB NOT NULL DEFAULT '[]'::jsonb,
  input_tokens    INTEGER,
  output_tokens   INTEGER,
  duration_ms     INTEGER,
  error           TEXT,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_subagent_runs_parent
  ON subagent_runs (parent_run_id, started_at);
CREATE INDEX IF NOT EXISTS idx_subagent_runs_thread
  ON subagent_runs (thread_id, started_at DESC);
