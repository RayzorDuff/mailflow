import { query, withTransaction } from './db.js';
import { encrypt, decrypt, isEncrypted } from './encryption.js';
import { getGoogleConfig, isOAuthSetting } from './oauthEnv.js';
import { selectGoogleClient } from './googleOAuthClient.js';

export const GOOGLE_CLIENTS_KEY = 'google_oauth_additional_clients';
export const GOOGLE_DEFAULT_REPLACEMENT_KEY = 'google_oauth_default_replacement';

function googleConfigError(publicMessage, { status = 400, code = 'invalid_google_client', ...extra } = {}) {
  return Object.assign(new Error(publicMessage), { status, code, publicMessage, ...extra });
}

function accountCountPhrase(count) {
  return `${count} connected Google ${count === 1 ? 'account' : 'accounts'}`;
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
    ...stored.map(app => ({
      ...app,
      clientSecret: isEncrypted(app.clientSecret) ? decrypt(app.clientSecret) : null,
      replacedByClientId: isOAuthSetting(app.replacedByClientId) ? app.replacedByClientId : null,
    })),
  ];
}

export async function loadDefaultGoogleReplacement(db = { query }) {
  const { rows } = await db.query('SELECT value FROM system_settings WHERE key = $1', [GOOGLE_DEFAULT_REPLACEMENT_KEY]);
  const value = rows.length ? rows[0].value : null;
  return isOAuthSetting(value) ? value : null;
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

// Count Google mailboxes depending on the default Google application, including
// legacy mailboxes whose oauth_client_id predates explicit per-client binding.
export async function countGoogleDefaultAccounts(legacyClientId, db = { query }) {
  if (!isOAuthSetting(legacyClientId)) return 0;
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS count
     FROM email_accounts
     WHERE oauth_provider = 'google' AND (oauth_client_id IS NULL OR oauth_client_id = $1)`,
    [legacyClientId],
  );
  return Number(rows[0]?.count || 0);
}

// Serialize only explicitly allowed fields; never accept a stored ciphertext
// from the client. Caller must authenticate admin and serialize changes.
export function encodeGoogleClients(apps, legacyClientId) {
  if (!Array.isArray(apps) || apps.length > 20) {
    throw googleConfigError('Maximum of 20 additional Google applications reached.', { code: 'google_client_limit' });
  }
  const ids = new Set();
  return JSON.stringify(apps.map(app => {
    const { clientId, clientSecret, redirectUri, label, enabled = true, replacedByClientId = null } = app || {};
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
    let normalizedReplacement = null;
    if (replacedByClientId !== null && replacedByClientId !== undefined && replacedByClientId !== '') {
      if (!isOAuthSetting(replacedByClientId) || replacedByClientId !== replacedByClientId.trim() || replacedByClientId.length > 255) {
        throw googleConfigError('Select a valid replacement Google application.', { code: 'google_replacement_invalid' });
      }
      if (replacedByClientId === clientId) {
        throw googleConfigError('An application cannot replace itself.', { code: 'google_replacement_invalid' });
      }
      normalizedReplacement = replacedByClientId;
    }
    const encrypted = encrypt(clientSecret);
    if (!isEncrypted(encrypted)) throw new Error('Credential encryption is required');
    ids.add(clientId);
    return {
      clientId,
      clientSecret: encrypted,
      redirectUri,
      label,
      enabled,
      ...(normalizedReplacement ? { replacedByClientId: normalizedReplacement } : {}),
    };
  }));
}

// Public application selection metadata intentionally excludes client secrets and URLs.
export async function googleClientChoices(db = { query }) {
  const configs = await loadGoogleClients(db);
  return configs.filter(app => app.enabled !== false && app.clientId && app.clientSecret && app.redirectUri
    && configs.filter(other => other.clientId === app.clientId).length === 1)
    .map(({ clientId, label }) => ({ clientId, label }));
}

// Resolve an admin-approved, currently enabled replacement application for a
// retiring Google client. Returns null unless explicitly configured and valid.
export async function resolveGoogleReplacement(currentClientId, db = { query }) {
  if (!isOAuthSetting(currentClientId)) return null;
  const configs = await loadGoogleClients(db);
  const legacyId = getGoogleConfig().clientId;
  let targetId;
  if (legacyId && currentClientId === legacyId) {
    targetId = await loadDefaultGoogleReplacement(db);
  } else {
    const current = configs.find(app => app.clientId === currentClientId);
    targetId = current?.replacedByClientId || null;
  }
  if (!targetId || targetId === currentClientId) return null;
  const target = selectGoogleClient(configs, targetId, { forNewConnection: true });
  return target ? { clientId: target.clientId, label: target.label, redirectUri: target.redirectUri } : null;
}

// Validate that a replacement target points to a distinct, enabled application
// and does not create a circular replacement chain.
function validateReplacementTarget(sourceClientId, targetClientId, nextStored, legacyConfig) {
  if (!targetClientId) return;
  if (targetClientId === sourceClientId) {
    throw googleConfigError('An application cannot replace itself.', { code: 'google_replacement_invalid' });
  }
  const decryptedNext = [
    ...(legacyConfig.clientId ? [{ ...legacyConfig, label: 'Default', enabled: true }] : []),
    ...nextStored.map(app => ({
      ...app,
      clientSecret: isEncrypted(app.clientSecret) ? decrypt(app.clientSecret) : null,
      replacedByClientId: isOAuthSetting(app.replacedByClientId) ? app.replacedByClientId : null,
    })),
  ];
  const target = selectGoogleClient(decryptedNext, targetClientId, { forNewConnection: true });
  if (!target) {
    throw googleConfigError('Select an enabled Google application as the replacement.', { code: 'google_replacement_invalid' });
  }
  if (target.replacedByClientId === sourceClientId) {
    throw googleConfigError('Replacement applications cannot reference each other.', { code: 'google_replacement_invalid' });
  }
}

// Add or update one additional client. Client ID edits are allowed only when no
// Google mailboxes depend on the previous Client ID; existing grants must stay
// bound to the OAuth application that issued their refresh tokens.
export async function saveGoogleClient(input, transaction = withTransaction) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [GOOGLE_CLIENTS_KEY]);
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
          `Cannot change Client ID while ${accountCountPhrase(accountCount)} depend on this application. Disable new connections, configure a replacement application, and have affected users reauthorize first.`,
          { status: 409, code: 'google_client_in_use', accountCount },
        );
      }
    }

    const replacementInput = input.replacedByClientId === undefined
      ? (previous?.replacedByClientId || null)
      : (input.replacedByClientId || null);

    const candidate = {
      clientId: input.clientId,
      label: input.label,
      redirectUri: input.redirectUri,
      enabled: input.enabled === undefined ? true : input.enabled,
      clientSecret: input.clientSecret,
      replacedByClientId: replacementInput,
    };
    if ((candidate.clientSecret === undefined || candidate.clientSecret === '') && previous) {
      candidate.clientSecret = isEncrypted(previous.clientSecret) ? decrypt(previous.clientSecret) : null;
    }

    const legacyConfig = getGoogleConfig();
    const [encoded] = JSON.parse(encodeGoogleClients([candidate], legacyConfig.clientId));
    const next = previousIndex >= 0
      ? stored.map((app, idx) => {
        if (idx === previousIndex) return encoded;
        if (isClientIdChange && app.replacedByClientId === previous.clientId) {
          return { ...app, replacedByClientId: encoded.clientId };
        }
        return app;
      })
      : [...stored, encoded];
    if (next.length > 20) {
      throw googleConfigError('Maximum of 20 additional Google applications reached.', { code: 'google_client_limit' });
    }
    validateReplacementTarget(encoded.clientId, encoded.replacedByClientId || null, next, legacyConfig);

    await db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [GOOGLE_CLIENTS_KEY, JSON.stringify(next)]);

    if (isClientIdChange) {
      const defaultReplacement = await loadDefaultGoogleReplacement(db);
      if (defaultReplacement === previous.clientId) {
        await db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [GOOGLE_DEFAULT_REPLACEMENT_KEY, encoded.clientId]);
      }
    }

    return {
      clientId: encoded.clientId,
      label: encoded.label,
      redirectUri: encoded.redirectUri,
      enabled: encoded.enabled,
      replacedByClientId: encoded.replacedByClientId || null,
    };
  });
}

// Delete an unused additional Google application. Refuses deletion while any
// Google mailbox still depends on it or if it targets the default application.
export async function deleteGoogleClient(clientId, transaction = withTransaction) {
  if (!isOAuthSetting(clientId)) {
    throw googleConfigError('Google OAuth application was not found.', { status: 404, code: 'google_client_not_found' });
  }
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [GOOGLE_CLIENTS_KEY]);
    const legacyId = getGoogleConfig().clientId;
    if (legacyId && clientId === legacyId) {
      throw googleConfigError(
        'The default Google application cannot be deleted here. Manage it in the default Google OAuth configuration.',
        { status: 409, code: 'google_default_protected' },
      );
    }
    const result = await db.query('SELECT value FROM system_settings WHERE key = $1', [GOOGLE_CLIENTS_KEY]);
    const stored = result.rows.length ? JSON.parse(result.rows[0].value) : [];
    if (!Array.isArray(stored)) throw new Error('Invalid stored Google OAuth configuration');
    const idx = stored.findIndex(app => app.clientId === clientId);
    if (idx < 0) {
      throw googleConfigError('Google OAuth application was not found.', { status: 404, code: 'google_client_not_found' });
    }
    const linked = await db.query(
      `SELECT COUNT(*)::int AS count FROM email_accounts WHERE oauth_provider = 'google' AND oauth_client_id = $1`,
      [clientId],
    );
    const accountCount = Number(linked.rows[0]?.count || 0);
    if (accountCount > 0) {
      throw googleConfigError(
        `Cannot delete this Google application while ${accountCountPhrase(accountCount)} depend on it. Disable new connections, configure a replacement application, and have affected users reauthorize before deleting it.`,
        { status: 409, code: 'google_client_in_use', accountCount },
      );
    }
    const next = stored
      .filter(app => app.clientId !== clientId)
      .map(app => {
        if (app.replacedByClientId !== clientId) return app;
        const copy = { ...app };
        delete copy.replacedByClientId;
        return copy;
      });
    await db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [GOOGLE_CLIENTS_KEY, JSON.stringify(next)]);

    const defaultReplacement = await loadDefaultGoogleReplacement(db);
    if (defaultReplacement === clientId) {
      await db.query('DELETE FROM system_settings WHERE key = $1', [GOOGLE_DEFAULT_REPLACEMENT_KEY]);
    }
    return { deleted: true, clientId };
  });
}

// Configure or clear an admin-approved replacement application for the default
// Google OAuth application so accounts bound to it can explicitly reauthorize.
export async function saveDefaultGoogleReplacement(replacementClientId, transaction = withTransaction) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [GOOGLE_CLIENTS_KEY]);
    const legacyConfig = getGoogleConfig();
    if (!legacyConfig.clientId) {
      throw googleConfigError('Default Google application is not configured.', { status: 400, code: 'google_default_unconfigured' });
    }
    if (replacementClientId === null || replacementClientId === undefined || replacementClientId === '') {
      await db.query('DELETE FROM system_settings WHERE key = $1', [GOOGLE_DEFAULT_REPLACEMENT_KEY]);
      return { replacedByClientId: null };
    }
    if (!isOAuthSetting(replacementClientId) || replacementClientId !== replacementClientId.trim() || replacementClientId.length > 255) {
      throw googleConfigError('Select a valid replacement Google application.', { code: 'google_replacement_invalid' });
    }
    const result = await db.query('SELECT value FROM system_settings WHERE key = $1', [GOOGLE_CLIENTS_KEY]);
    const stored = result.rows.length ? JSON.parse(result.rows[0].value) : [];
    if (!Array.isArray(stored)) throw new Error('Invalid stored Google OAuth configuration');
    validateReplacementTarget(legacyConfig.clientId, replacementClientId, stored, legacyConfig);
    await db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [GOOGLE_DEFAULT_REPLACEMENT_KEY, replacementClientId]);
    return { replacedByClientId: replacementClientId };
  });
}
