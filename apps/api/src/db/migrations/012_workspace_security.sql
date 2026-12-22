-- One isolated database per organization. No client-controlled tenant selection.
CREATE TABLE workspace_identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Verakis'
);
INSERT INTO workspace_identity DEFAULT VALUES;
ALTER TABLE users ADD COLUMN enabled boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN session_version int NOT NULL DEFAULT 1;
CREATE FUNCTION rotate_user_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.enabled, NEW.role, NEW.password_hash) IS DISTINCT FROM (OLD.enabled, OLD.role, OLD.password_hash) THEN
   NEW.session_version := OLD.session_version + 1;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rotate_user_session BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION rotate_user_session();
