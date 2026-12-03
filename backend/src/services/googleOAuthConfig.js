import { query, withTransaction } from './db.js';
import { encrypt, decrypt, isEncrypted } from './encryption.js';
import { getGoogleConfig, isOAuthSetting } from './oauthEnv.js';

export const GOOGLE_CLIENTS_KEY = 'google_oauth_additional_clients';

// Use the existing backed-up system_settings table. The legacy integration
// remains the default; additional clients must never shadow its identity.
export async function loadGoogleClients(db = { query }) {
  const { rows } = await db.query('SELECT value FROM system_settings WHERE key = $1', [GOOGLE_CLIENTS_KEY]);
  const stored = rows.length ? JSON.parse(rows[0].value) : [];
  if (!Array.isArray(stored)) throw new Error('Invalid Google OAuth configuration');
  const legacy = getGoogleConfig();
  return [
    ...(legacy.clientId ? [{ ...legacy, label: 'Default', enabled: true }] : []),
    ...stored.map(app => ({ ...app, clientSecret: isEncrypted(app.clientSecret) ? decrypt(app.clientSecret) : null })),
  ];
}

// Serialize only explicitly allowed fields; never accept a stored ciphertext
// from the client. Caller must authenticate admin and serialize changes.
export function encodeGoogleClients(apps, legacyClientId) {
  if (!Array.isArray(apps) || apps.length > 20) throw new Error('Invalid Google OAuth applications');
  const ids = new Set(legacyClientId ? [legacyClientId] : []);
  return JSON.stringify(apps.map(app => {
    const { clientId, clientSecret, redirectUri, label, enabled = true } = app;
    if (![clientId, clientSecret, redirectUri, label].every(isOAuthSetting)
        || typeof enabled !== 'boolean' || ids.has(clientId)
        || clientId !== clientId.trim() || label.length > 100 || clientId.length > 255) {
      throw new Error('Invalid or duplicate Google OAuth application');
    }
    const url = new URL(redirectUri);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/oauth/google/callback')) {
      throw new Error('Invalid Google OAuth callback URI');
    }
    if (isEncrypted(clientSecret)) throw new Error('Expected a new client secret');
    const encrypted = encrypt(clientSecret);
    if (!isEncrypted(encrypted)) throw new Error('Credential encryption is required');
    ids.add(clientId);
    return { clientId, clientSecret: encrypted, redirectUri, label, enabled };
  }));
}

// Public application selection metadata intentionally excludes client secrets and URLs.
export async function googleClientChoices(db = { query }) {
  const configs = await loadGoogleClients(db);
  return configs.filter(app => app.enabled !== false && app.clientId && app.clientSecret && app.redirectUri
    && configs.filter(other => other.clientId === app.clientId).length === 1)
    .map(({ clientId, label }) => ({ clientId, label }));
}

// Add or update one additional client. No deletion or identity replacement: an
// existing grant must remain associated with the app that obtained its token.
export async function saveGoogleClient(input, transaction = withTransaction) {
  return transaction(async db => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [GOOGLE_CLIENTS_KEY]);
    const result = await db.query('SELECT value FROM system_settings WHERE key = $1', [GOOGLE_CLIENTS_KEY]);
    const stored = result.rows.length ? JSON.parse(result.rows[0].value) : [];
    if (!Array.isArray(stored)) throw new Error('Invalid stored Google OAuth configuration');
    const previous = stored.find(app => app.clientId === input.clientId);
    const candidate = { ...input };
    if (candidate.clientSecret === undefined && previous) {
      candidate.clientSecret = isEncrypted(previous.clientSecret) ? decrypt(previous.clientSecret) : null;
    }
    const [encoded] = JSON.parse(encodeGoogleClients([candidate], getGoogleConfig().clientId));
    const next = [...stored.filter(app => app.clientId !== encoded.clientId), encoded];
    if (next.length > 20) throw new Error('Too many Google OAuth applications');
    await db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [GOOGLE_CLIENTS_KEY, JSON.stringify(next)]);
    return { clientId: encoded.clientId, label: encoded.label, redirectUri: encoded.redirectUri, enabled: encoded.enabled };
  });
}
