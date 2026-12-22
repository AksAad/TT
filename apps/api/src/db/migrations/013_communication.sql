-- The communication agent reads only the actor's explicitly associated threads.
CREATE TABLE communication_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mailbox text NOT NULL,
  recipient text NOT NULL,
  provider_thread text NOT NULL,
  subject text NOT NULL,
  snippet text NOT NULL,
  message_id text NOT NULL,
  message_at timestamptz NOT NULL,
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  message_count integer NOT NULL CHECK (message_count>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id,mailbox,provider_thread)
);
CREATE INDEX communication_recent ON communication_threads(user_id,account_id,message_at DESC);

CREATE TABLE communication_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
  source_message text NOT NULL,
  body text NOT NULL,
  due_at timestamptz NOT NULL,
  status text NOT NULL CHECK(status IN ('draft','pending','dispatching','sent','canceled','failed','uncertain')),
  approved boolean NOT NULL DEFAULT false,
  delivery_id text,
  reason text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(thread_id,source_message)
);
CREATE INDEX communication_queue ON communication_jobs(due_at) WHERE status='pending';

CREATE TABLE communication_reminders (
  thread_id uuid NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
  source_message text NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (thread_id,source_message)
);

ALTER TABLE scheduled_calls ADD COLUMN canceled_at timestamptz;
