CREATE TABLE workspace_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users,
  kind TEXT NOT NULL CHECK (kind IN ('recovery','renewal')),
  evidence TEXT NOT NULL,
  request_id UUID UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  canceled_at TIMESTAMPTZ
);
ALTER TABLE tasks ADD COLUMN workflow_id UUID REFERENCES workspace_workflows;
CREATE INDEX tasks_workflow_idx ON tasks(workflow_id) WHERE workflow_id IS NOT NULL;
CREATE INDEX workflow_account_idx ON workspace_workflows(account_id,kind);

CREATE VIEW workspace_progress AS
 SELECT w.*, count(t.id)::int AS total,
 count(*) FILTER (WHERE t.status = 'done')::int AS done,
 CASE WHEN w.canceled_at IS NOT NULL THEN 'canceled'
      WHEN bool_or(t.status IN ('open','in_progress')) THEN 'active'
      WHEN count(t.id) = 2 AND bool_and(t.status = 'done') THEN 'completed'
      ELSE 'incomplete' END AS status
 FROM workspace_workflows w LEFT JOIN tasks t ON t.workflow_id = w.id GROUP BY w.id;
