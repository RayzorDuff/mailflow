import { query } from './db.js';
import { encrypt, decrypt, isEncrypted } from './encryption.js';
import { getGoogleConfig, isOAuthSetting } from './oauthEnv.js';

const KEY = 'google_oauth_additional_clients';

// Use the existing backed-up system_settings table. The legacy integration
// remains the default; additional clients must never shadow its identity.
export async function loadGoogleClients(db = { query }) {
  const { rows } = await db.query('SELECT value FROM system_settings WHERE key = $1', [KEY]);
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
