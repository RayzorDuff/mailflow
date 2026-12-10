import { query, withTransaction } from './db.js';
import { encrypt, decrypt, isEncrypted } from './encryption.js';
import { validatePasswordMailbox } from './passwordMailboxValidation.js';
import { insertPasswordMailbox } from './passwordMailbox.js';
import { isUuid } from '../utils/uuid.js';

export const MANAGED_CONNECTION_FIELDS = ['email_address', 'protocol', 'auth_user', 'auth_pass', 'smtp_auth_user', 'smtp_auth_pass', 'imap_host', 'imap_port', 'imap_tls', 'imap_skip_tls_verify', 'smtp_host', 'smtp_port', 'smtp_tls', 'oauth_provider', 'oauth_access_token', 'oauth_refresh_token'];
const CONFIG_FIELDS = ['name', 'email_address', 'imap_host', 'imap_port', 'smtp_host', 'smtp_port', 'smtp_tls', 'auth_user', 'auth_pass', 'smtp_auth_user', 'smtp_auth_pass'];
const transaction = (client, fn) => client ? fn(client) : withTransaction(fn);
const executor = client => client || { query };
const MATCH_TARGET = `m.user_id = $1 OR m.invite_id IN (SELECT id FROM invites WHERE used_by = $1 AND used_at IS NOT NULL)
 OR EXISTS (SELECT 1 FROM user_identities ui JOIN oidc_providers op ON op.id = ui.provider_id
   WHERE ui.user_id = $1 AND ui.provider_id = m.provider_id AND ui.issuer = m.issuer AND ui.subject = m.subject
     AND op.issuer_url = m.issuer AND op.enabled = true)`;
export const assignmentError = (message, status = 400) => Object.assign(new Error(message), { status });

export async function validateManagedConfiguration(input, previous = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw assignmentError('Mailbox configuration required');
  const config = Object.fromEntries(CONFIG_FIELDS.filter(k => input[k] !== undefined).map(k => [k, input[k]]));
  if (previous) {
    for (const key of ['auth_pass', 'smtp_auth_pass']) {
      if (config[key] === undefined) {
        config[key] = previous[key] ? decrypt(previous[key]) : null;
        if (previous[key] && !config[key]) throw assignmentError('Stored credential unavailable; supply a replacement');
      }
    }
  }
  for (const key of ['name', 'email_address', 'imap_host', 'smtp_host', 'auth_user', 'auth_pass']) {
    if (typeof config[key] !== 'string' || !config[key].trim() || config[key].length > (key === 'auth_pass' ? 4096 : 255)) throw assignmentError('Complete IMAP/SMTP mailbox configuration required');
  }
  config.name = config.name.trim(); config.email_address = config.email_address.trim().toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.email_address)) throw assignmentError('Invalid mailbox address');
  config.imap_port = Number(config.imap_port ?? 993); config.smtp_port = Number(config.smtp_port ?? 587);
  config.smtp_tls ??= 'STARTTLS';
  if (!['STARTTLS', 'SSL'].includes(config.smtp_tls)) throw assignmentError('SMTP must use TLS');
  if (config.smtp_auth_user != null && (typeof config.smtp_auth_user !== 'string' || /[\r\n\0]/.test(config.smtp_auth_user))) throw assignmentError('Invalid SMTP username');
  if (config.smtp_auth_pass != null && typeof config.smtp_auth_pass !== 'string') throw assignmentError('Invalid SMTP credential');
  for (const key of ['auth_pass', 'smtp_auth_pass']) if (isEncrypted(config[key])) throw assignmentError('Supply a new credential, not stored ciphertext');
  const checked = await validatePasswordMailbox({ ...config, signature_enabled: true });
  if (checked.error) throw assignmentError('Mailbox host, port or identity is not permitted');
  for (const key of ['auth_pass', 'smtp_auth_pass']) {
    if (config[key]) { config[key] = encrypt(config[key]); if (!isEncrypted(config[key])) throw assignmentError('Credential encryption must be configured'); }
  }
  return config;
}

export async function listManagedMailboxes(client = null, onlyId = null) {
  return (await executor(client).query(`SELECT m.id,m.user_id,m.invite_id,m.provider_id,m.issuer,m.subject,m.name,m.email_address,m.state,m.last_error,m.created_at,
    COALESCE(u.username,i.email,op.name) AS recipient_label,
    (m.configuration - 'auth_pass' - 'smtp_auth_pass') AS connection,
    a.id AS account_id,a.enabled,a.last_sync,a.sync_error_code,
    CASE WHEN a.id IS NULL THEN NULL WHEN a.enabled=false THEN 'paused' WHEN a.sync_error IS NOT NULL THEN 'connectionFailed'
      WHEN a.last_sync IS NOT NULL THEN 'synced' ELSE 'connecting' END AS connection_status,
    CASE WHEN m.state='revoked' THEN 'revoked' WHEN m.last_error IS NOT NULL THEN 'blocked'
      WHEN a.id IS NOT NULL THEN 'attached' ELSE 'pending' END AS status
    FROM managed_mailboxes m LEFT JOIN email_accounts a ON a.managed_mailbox_id=m.id
    LEFT JOIN users u ON u.id=m.user_id LEFT JOIN invites i ON i.id=m.invite_id LEFT JOIN oidc_providers op ON op.id=m.provider_id
    ${onlyId ? 'WHERE m.id=$1' : ''} ORDER BY m.created_at DESC`, onlyId ? [onlyId] : undefined)).rows;
}

export async function createManagedMailbox(actorId, target, configuration, client = null) {
  const config = await validateManagedConfiguration(configuration);
  if (!target || typeof target !== 'object' || Array.isArray(target)) throw assignmentError('Choose one approved recipient');
  const kinds = ['userId', 'inviteId', 'providerId'].filter(k => target[k] != null);
  if (kinds.length !== 1 || !isUuid(target[kinds[0]])) throw assignmentError('Choose one approved recipient');
  return transaction(client, async db => {
    let issuer = null;
    if (target.userId) {
      if (!(await db.query('SELECT id FROM users WHERE id=$1 FOR SHARE', [target.userId])).rows.length) throw assignmentError('User not found', 404);
    } else if (target.inviteId) {
      if (!(await db.query('SELECT id FROM invites WHERE id=$1 AND used_at IS NULL AND expires_at>now() FOR SHARE', [target.inviteId])).rows.length) throw assignmentError('Invitation is used, expired or missing', 409);
    } else {
      const provider = (await db.query('SELECT issuer_url FROM oidc_providers WHERE id=$1 AND enabled=true FOR SHARE', [target.providerId])).rows[0];
      if (!provider || typeof target.subject !== 'string' || !target.subject.trim() || target.subject.length > 500) throw assignmentError('Enabled provider and exact stable subject required');
      issuer = provider.issuer_url;
    }
    return (await db.query(`INSERT INTO managed_mailboxes (user_id,invite_id,provider_id,issuer,subject,name,email_address,configuration,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [target.userId || null, target.inviteId || null, target.providerId || null, issuer, issuer ? target.subject : null, config.name, config.email_address, config, actorId])).rows[0];
  });
}

export async function hasManagedMailboxTarget(userId) {
  return (await query(`SELECT 1 FROM managed_mailboxes m WHERE m.state='active' AND (${MATCH_TARGET}) LIMIT 1`, [userId])).rows.length > 0;
}

// Called only after normal successful authentication/MFA. One failure does not
// fail login or overwrite an independently configured personal mailbox.
export async function attachManagedMailboxes(userId, client = null, onlyId = null) {
  const candidates = (await executor(client).query(`SELECT m.id FROM managed_mailboxes m WHERE m.state='active' AND m.last_error IS NULL AND (${MATCH_TARGET}) ${onlyId ? 'AND m.id=$2' : ''} ORDER BY m.id`, onlyId ? [userId, onlyId] : [userId])).rows;
  for (const candidate of candidates) {
    try {
      await transaction(client, async db => {
        const m = (await db.query(`SELECT m.* FROM managed_mailboxes m WHERE m.id=$2 AND m.state='active' AND (${MATCH_TARGET}) FOR UPDATE OF m`, [userId, candidate.id])).rows[0];
        if (!m) return;
        if ((await db.query('SELECT id FROM email_accounts WHERE managed_mailbox_id=$1', [m.id])).rows.length) return;
        // Bind only at the authenticated-login boundary. Keep that binding even
        // when configuration/conflict repair is needed, so an admin can retry
        // without treating an invitation's consumption as proof of completed MFA.
        await db.query('UPDATE managed_mailboxes SET user_id=$2,invite_id=NULL,provider_id=NULL,issuer=NULL,subject=NULL,updated_at=now() WHERE id=$1', [m.id, userId]);
        await db.query('SAVEPOINT managed_attachment');
        try {
          const config = m.configuration;
          if (!config || !isEncrypted(config.auth_pass)) throw assignmentError('Stored configuration unavailable');
          const checked = await validatePasswordMailbox({ ...config, signature_enabled: true });
          if (checked.error) throw assignmentError('Stored configuration no longer permitted');
          const account = await insertPasswordMailbox(userId, { ...config, auth_pass: decrypt(config.auth_pass), smtp_auth_pass: config.smtp_auth_pass ? decrypt(config.smtp_auth_pass) : null, protocol: 'imap', color: '#6366f1', signature_enabled: true }, db);
          await db.query('UPDATE email_accounts SET managed_mailbox_id=$2 WHERE id=$1', [account.id, m.id]);
          await db.query('RELEASE SAVEPOINT managed_attachment');
        } catch (err) {
          await db.query('ROLLBACK TO SAVEPOINT managed_attachment');
          await db.query("UPDATE managed_mailboxes SET last_error=$2,updated_at=now() WHERE id=$1", [m.id, err.code === '23505' ? 'conflict' : err.status ? 'configuration' : 'attachment']);
        }
      });
    } catch (err) {
      await executor(client).query("UPDATE managed_mailboxes SET last_error=$2,updated_at=now() WHERE id=$1 AND state='active'", [candidate.id, err.code === '23505' ? 'conflict' : err.status ? 'configuration' : 'attachment']);
    }
  }
}

export async function retryManagedMailbox(id, client = null) {
  const m = (await executor(client).query("UPDATE managed_mailboxes SET last_error=NULL,updated_at=now() WHERE id=$1 AND state='active' RETURNING user_id,invite_id,provider_id,issuer,subject", [id])).rows[0];
  if (!m) throw assignmentError('Active assignment not found', 404);
  const userId = m.user_id;
  if (userId) await attachManagedMailboxes(userId, client, id);
  return userId;
}

export async function rotateManagedMailbox(id, input, client = null) {
  return transaction(client, async db => {
    const m = (await db.query("SELECT * FROM managed_mailboxes WHERE id=$1 AND state='active' FOR UPDATE", [id])).rows[0];
    if (!m) throw assignmentError('Active assignment not found', 404);
    const config = await validateManagedConfiguration(input, m.configuration);
    if (config.email_address !== m.email_address) throw assignmentError('Changing the assigned address requires a new assignment');
    await db.query('UPDATE managed_mailboxes SET configuration=$2,name=$3,last_error=NULL,updated_at=now() WHERE id=$1', [id, config, config.name]);
    const account = (await db.query(`UPDATE email_accounts SET imap_host=$2,imap_port=$3,imap_tls=$4,imap_skip_tls_verify=false,
      smtp_host=$5,smtp_port=$6,smtp_tls=$7,auth_user=$8,auth_pass=$9,smtp_auth_user=$10,smtp_auth_pass=$11,
      sync_error=NULL,sync_error_code=NULL WHERE managed_mailbox_id=$1 RETURNING id`,
    [id, config.imap_host, config.imap_port, config.imap_port % 1000 === 993, config.smtp_host, config.smtp_port, config.smtp_tls, config.auth_user, config.auth_pass, config.smtp_auth_user || null, config.smtp_auth_pass || null])).rows[0];
    return account?.id || null;
  });
}

export async function revokeManagedMailbox(id, client = null) {
  return transaction(client, async db => {
    const m = (await db.query('SELECT id FROM managed_mailboxes WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!m) throw assignmentError('Assignment not found', 404);
    const accounts = (await db.query('DELETE FROM email_accounts WHERE managed_mailbox_id=$1 RETURNING id,user_id', [id])).rows;
    await db.query("UPDATE managed_mailboxes SET state='revoked',configuration=NULL,last_error=NULL,updated_at=now() WHERE id=$1", [id]);
    return accounts;
  });
}
