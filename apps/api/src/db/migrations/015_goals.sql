CREATE TABLE workspace_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  session_version integer NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts,
  thread_id uuid NOT NULL REFERENCES chat_threads,
  request_id uuid NOT NULL,
  kind text NOT NULL,
  parameters jsonb NOT NULL,
  steps jsonb NOT NULL CHECK(jsonb_array_length(steps)>0),
  handoffs jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'queued' CHECK(status IN
    ('queued','running','waiting','completed','failed','rejected','canceled','prepared')),
  plan_id uuid REFERENCES agent_plans,
  lease uuid,
  ready_at timestamptz NOT NULL DEFAULT now(),
  attempt int NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,request_id)
);
CREATE INDEX goals_queue ON workspace_goals(ready_at) WHERE status IN ('queued','running','waiting');
CREATE INDEX goals_history ON workspace_goals(user_id,created_at DESC);
