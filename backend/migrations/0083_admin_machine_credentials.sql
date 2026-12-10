-- Machine principals are independent of personal API tokens and browser sessions.
INSERT INTO system_settings (key,value) VALUES ('admin_machine_api_enabled','false') ON CONFLICT DO NOTHING;
CREATE TABLE admin_machine_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(60) NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scopes jsonb NOT NULL,
  targets jsonb NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE admin_machine_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES admin_machine_clients(id) ON DELETE CASCADE,
  token_hash varchar(64) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX admin_machine_credentials_client ON admin_machine_credentials(client_id);
CREATE TABLE admin_machine_assignments (
  assignment_id uuid PRIMARY KEY REFERENCES managed_mailboxes(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES admin_machine_clients(id) ON DELETE CASCADE
);
CREATE INDEX admin_machine_assignments_client ON admin_machine_assignments(client_id);
-- Receipts contain only keyed request fingerprints and sanitized responses, never input secrets.
CREATE TABLE admin_machine_requests (
  client_id uuid NOT NULL REFERENCES admin_machine_clients(id) ON DELETE CASCADE,
  request_id varchar(100) NOT NULL,
  operation text NOT NULL,
  request_hash varchar(64) NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, request_id)
);
-- Disabling the API or demoting an issuing administrator permanently revokes credentials.
-- Turning either permission back on cannot resurrect the old secret.
CREATE FUNCTION revoke_admin_machine_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    IF OLD.is_admin AND NOT NEW.is_admin THEN
      UPDATE admin_machine_clients SET revoked_at=COALESCE(revoked_at,now()) WHERE created_by=NEW.id;
    END IF;
  ELSIF NEW.key='admin_machine_api_enabled' AND NEW.value IS DISTINCT FROM 'true' THEN
    UPDATE admin_machine_credentials SET revoked_at=COALESCE(revoked_at,now());
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER admin_machine_admin_demotion AFTER UPDATE OF is_admin ON users
  FOR EACH ROW EXECUTE FUNCTION revoke_admin_machine_access();
CREATE TRIGGER admin_machine_api_disable AFTER UPDATE OF value ON system_settings
  FOR EACH ROW EXECUTE FUNCTION revoke_admin_machine_access();
