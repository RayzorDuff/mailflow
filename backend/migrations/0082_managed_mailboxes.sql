CREATE TABLE managed_mailboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  invite_id uuid REFERENCES invites(id) ON DELETE CASCADE,
  provider_id uuid REFERENCES oidc_providers(id) ON DELETE CASCADE,
  issuer text,
  subject text,
  name text NOT NULL,
  email_address text NOT NULL,
  configuration jsonb,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'revoked')),
  last_error text CHECK (last_error IN ('conflict', 'configuration', 'attachment')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(user_id, invite_id, provider_id) = 1),
  CHECK ((provider_id IS NULL AND issuer IS NULL AND subject IS NULL)
      OR (provider_id IS NOT NULL AND issuer IS NOT NULL AND subject IS NOT NULL))
);
CREATE UNIQUE INDEX managed_mailboxes_user_address ON managed_mailboxes (user_id, lower(email_address)) WHERE state = 'active';
CREATE UNIQUE INDEX managed_mailboxes_invite_address ON managed_mailboxes (invite_id, lower(email_address)) WHERE state = 'active';
CREATE UNIQUE INDEX managed_mailboxes_identity_address ON managed_mailboxes (issuer, subject, lower(email_address)) WHERE state = 'active';
ALTER TABLE email_accounts ADD COLUMN managed_mailbox_id uuid UNIQUE REFERENCES managed_mailboxes(id) ON DELETE CASCADE;

-- Preserve existing personal duplicates, but never silently convert or replace
-- a personal mailbox when an administrator assigns the same address. Both kinds
-- of insert serialize here, including OAuth and self-service account creation.
CREATE FUNCTION guard_managed_mailbox_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('managed-mailbox:' || NEW.user_id::text || ':' || lower(btrim(NEW.email_address))));
  IF NEW.managed_mailbox_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM managed_mailboxes m WHERE m.id = NEW.managed_mailbox_id AND m.user_id = NEW.user_id
      AND lower(m.email_address) = lower(NEW.email_address) AND m.state = 'active'
  ) THEN
    RAISE EXCEPTION 'Invalid managed mailbox owner' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM email_accounts a WHERE a.user_id = NEW.user_id
      AND lower(btrim(a.email_address)) = lower(btrim(NEW.email_address)) AND a.id <> NEW.id
      AND (a.managed_mailbox_id IS NOT NULL OR NEW.managed_mailbox_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Mailbox assignment conflicts with an existing account' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER managed_mailbox_owner BEFORE INSERT OR UPDATE OF user_id, email_address, managed_mailbox_id ON email_accounts
  FOR EACH ROW EXECUTE FUNCTION guard_managed_mailbox_owner();
