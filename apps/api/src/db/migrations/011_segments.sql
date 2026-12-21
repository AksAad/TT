CREATE TABLE saved_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  name TEXT NOT NULL,
  filters JSONB NOT NULL,
  UNIQUE (user_id,name)
);
