-- Product audit pass: theme 2-state + churn-definition deactivation flag for soft delete.

-- P0 #1: theme is now light|dark only. Backfill existing "system" preferences
-- to "light" and tighten the CHECK constraint.
UPDATE user_preferences SET theme = 'light' WHERE theme = 'system';
ALTER TABLE user_preferences DROP CONSTRAINT IF EXISTS user_preferences_theme_check;
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_theme_check CHECK (theme IN ('light','dark'));
ALTER TABLE user_preferences ALTER COLUMN theme SET DEFAULT 'light';

-- P1 #16: churn definitions become fully editable. We need a `deleted_at` column
-- for soft-delete so historical risk_scores with FK references stay valid.
ALTER TABLE churn_definitions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_churn_definitions_active ON churn_definitions (active) WHERE deleted_at IS NULL;
