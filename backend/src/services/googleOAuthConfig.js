import { query, withTransaction } from './db.js';
import { encrypt, decrypt, isEncrypted } from './encryption.js';
import { getGoogleConfig, isOAuthSetting } from './oauthEnv.js';

export const GOOGLE_CLIENTS_KEY = 'google_oauth_additional_clients';

function googleConfigError(publicMessage, { status = 400, code = 'invalid_google_client', ...extra } = {}) {
  return Object.assign(new Error(publicMessage), { status, code, publicMessage, ...extra });
}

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

// Count Google mailboxes bound to each explicit OAuth client ID.
export async function countGoogleClientAccounts(db = { query }) {
  const { rows } = await db.query(
    `SELECT oauth_client_id, COUNT(*)::int AS count
     FROM email_accounts
     WHERE oauth_provider = 'google' AND oauth_client_id IS NOT NULL
     GROUP BY oauth_client_id`,
  );
  return new Map(rows.map(row => [row.oauth_client_id, Number(row.count) || 0]));
}

// Serialize only explicitly allowed fields; never accept a stored ciphertext
// from the client. Caller must authenticate admin and serialize changes.
export function encodeGoogleClients(apps, legacyClientId) {
  if (!Array.isArray(apps) || apps.length > 20) {
    throw googleConfigError('Maximum of 20 additional Google applications reached.', { code: 'google_client_limit' });
  }
  const ids = new Set();
  return JSON.stringify(apps.map(app => {
    const { clientId, clientSecret, redirectUri, label, enabled = true } = app || {};
    if (!isOAuthSetting(label) || label.length > 100) {
      throw googleConfigError('Enter an application label (100 characters or fewer).', { code: 'google_label_invalid' });
    }
    if (!isOAuthSetting(clientId) || clientId !== clientId.trim() || clientId.length > 255) {
      throw googleConfigError('Enter a valid Google OAuth Client ID without leading or trailing spaces.', { code: 'google_client_id_invalid' });
    }
    if (typeof enabled !== 'boolean') {
      throw googleConfigError('Invalid new-connection setting.', { code: 'google_enabled_invalid' });
    }
    if (legacyClientId && clientId === legacyClientId) {
      throw googleConfigError('This Client ID is already used by the default Google application.', { status: 409, code: 'google_client_duplicate' });
    }
    if (ids.has(clientId)) {
      throw googleConfigError('This Client ID is already configured as another Google application.', { status: 409, code: 'google_client_duplicate' });
    }
    if (!isOAuthSetting(redirectUri)) {
      throw googleConfigError('Invalid Google OAuth callback URI.', { code: 'google_redirect_uri_invalid' });
    }
    let url;
    try {
      url = new URL(redirectUri);
    } catch {
      throw googleConfigError('Invalid Google OAuth callback URI.', { code: 'google_redirect_uri_invalid' });
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/oauth/google/callback')) {
      throw googleConfigError('Invalid Google OAuth callback URI.', { code: 'google_redirect_uri_invalid' });
    }
    if (isEncrypted(clientSecret)) {
      throw googleConfigError('Enter a new Client Secret value.', { code: 'google_client_secret_invalid' });
    }
    if (!isOAuthSetting(clientSecret)) {
      throw googleConfigError('Enter a Client Secret for the Google OAuth application.', { code: 'google_client_secret_required' });
    }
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

// Add or update one additional client. Client ID edits are allowed only when no
// Google mailboxes depend on the previous Client ID; existing grants must stay
// bound to the OAuth application that issued their refresh tokens.
export async function saveGoogleClient(input, transaction = withTransaction) {
  return transaction(async db => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [GOOGLE_CLIENTS_KEY]);
    const result = await db.query('SELECT value FROM system_settings WHERE key = $1', [GOOGLE_CLIENTS_KEY]);
    const stored = result.rows.length ? JSON.parse(result.rows[0].value) : [];
    if (!Array.isArray(stored)) throw new Error('Invalid stored Google OAuth configuration');

    const hasPreviousId = input.previousClientId !== undefined && input.previousClientId !== null;
    let previousIndex = -1;
    if (hasPreviousId) {
      if (!isOAuthSetting(input.previousClientId)) {
        throw googleConfigError('Google OAuth application was not found.', { status: 404, code: 'google_client_not_found' });
      }
      previousIndex = stored.findIndex(app => app.clientId === input.previousClientId);
      if (previousIndex < 0) {
        throw googleConfigError('Google OAuth application was not found.', { status: 404, code: 'google_client_not_found' });
      }
    } else if (input.create === true) {
      if (stored.some(app => app.clientId === input.clientId)) {
        throw googleConfigError('This Client ID is already configured as another Google application.', { status: 409, code: 'google_client_duplicate' });
      }
    } else {
      previousIndex = stored.findIndex(app => app.clientId === input.clientId);
    }

    const previous = previousIndex >= 0 ? stored[previousIndex] : null;
    const isClientIdChange = Boolean(previous && input.clientId !== previous.clientId);
    if (isClientIdChange) {
      if (stored.some((app, idx) => idx !== previousIndex && app.clientId === input.clientId)) {
        throw googleConfigError('This Client ID is already configured as another Google application.', { status: 409, code: 'google_client_duplicate' });
      }
      const linked = await db.query(
        `SELECT COUNT(*)::int AS count FROM email_accounts WHERE oauth_provider = 'google' AND oauth_client_id = $1`,
        [previous.clientId],
      );
      const accountCount = Number(linked.rows[0]?.count || 0);
      if (accountCount > 0) {
        throw googleConfigError(
          'Cannot change Client ID while connected Google accounts depend on this application. Disable new connections and add a new Google application instead.',
          { status: 409, code: 'google_client_in_use', accountCount },
        );
      }
    }

    const candidate = {
      clientId: input.clientId,
      label: input.label,
      redirectUri: input.redirectUri,
      enabled: input.enabled === undefined ? true : input.enabled,
      clientSecret: input.clientSecret,
    };
    if ((candidate.clientSecret === undefined || candidate.clientSecret === '') && previous) {
      candidate.clientSecret = isEncrypted(previous.clientSecret) ? decrypt(previous.clientSecret) : null;
    }

    const [encoded] = JSON.parse(encodeGoogleClients([candidate], getGoogleConfig().clientId));
    const next = previousIndex >= 0
      ? stored.map((app, idx) => (idx === previousIndex ? encoded : app))
      : [...stored, encoded];
    if (next.length > 20) {
      throw googleConfigError('Maximum of 20 additional Google applications reached.', { code: 'google_client_limit' });
    }
    await db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [GOOGLE_CLIENTS_KEY, JSON.stringify(next)]);
    return { clientId: encoded.clientId, label: encoded.label, redirectUri: encoded.redirectUri, enabled: encoded.enabled };
  });
}
