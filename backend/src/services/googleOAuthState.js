import { query } from './db.js';

// Transient state belongs in kv_store, which is intentionally excluded from
// backups. Store no codes or tokens. Each tab has its own bounded-lifetime state.
export async function createGoogleAuthorization(nonce, authorization) {
  if (!authorization.sessionId || !authorization.userId) throw new Error('OAuth session required');
  await query(`INSERT INTO kv_store (key, value, expires_at)
    VALUES ($1, $2, now() + interval '10 minutes')`,
  ['oauth:google:' + nonce, JSON.stringify(authorization)]);
}

export async function consumeGoogleAuthorization(nonce, sessionId, userId) {
  if (typeof nonce !== 'string' || !nonce || !sessionId || !userId) return null;
  const { rows } = await query(`DELETE FROM kv_store WHERE key = $1
    AND expires_at > now() AND value::jsonb->>'sessionId' = $2
    AND value::jsonb->>'userId' = $3 RETURNING value`,
  ['oauth:google:' + nonce, sessionId, userId]);
  return rows.length ? JSON.parse(rows[0].value) : null;
}
