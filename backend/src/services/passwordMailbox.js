import { query } from './db.js';
import { encrypt } from './encryption.js';
import { sanitizeSignature } from './emailSanitizer.js';
import { NEXT_ACCOUNT_SORT_ORDER } from './accountOrder.js';

// Persistence only. Callers must enforce authorization, validate connection
// policy and validate all supplied fields before calling this service.
// The owner is supplied separately from the request data. OAuth credentials
// are never accepted by this path.
export async function insertPasswordMailbox(userId, {
  name, sender_name, email_address, color, protocol,
  imap_host, imap_port, imap_skip_tls_verify, smtp_host, smtp_port, smtp_tls,
  auth_user, auth_pass, smtp_auth_user, smtp_auth_pass,
  signature, signature_enabled, iconValue,
}, db = { query }) {
  const result = await db.query(`
    INSERT INTO email_accounts (
      user_id, name, sender_name, email_address, color, protocol,
      imap_host, imap_port, imap_tls, imap_skip_tls_verify, smtp_host, smtp_port, smtp_tls,
      auth_user, auth_pass, smtp_auth_user, smtp_auth_pass,
      signature, signature_enabled, icon, sort_order
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,${NEXT_ACCOUNT_SORT_ORDER})
    RETURNING *
  `, [
    userId, name, sender_name || null, email_address, color, protocol,
    imap_host, imap_port, Number(imap_port) % 1000 === 993, !!imap_skip_tls_verify, smtp_host, smtp_port, smtp_tls,
    auth_user, encrypt(auth_pass), smtp_auth_user || null, encrypt(smtp_auth_pass) || null,
    sanitizeSignature(signature) || null, signature_enabled !== false, iconValue
  ]);

  return result.rows[0];
}
