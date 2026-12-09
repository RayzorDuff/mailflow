import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ settings: new Map(), accounts: [] }));
vi.mock('../services/db.js', () => {
  const query = vi.fn(async (sql, params = []) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
    if (/SELECT value FROM system_settings WHERE key/.test(sql)) {
      return { rows: db.settings.has(params[0]) ? [{ value: db.settings.get(params[0]) }] : [] };
    }
    if (/INSERT INTO system_settings/.test(sql)) {
      db.settings.set(params[0], params[1]);
      return { rows: [] };
    }
    if (/GROUP BY oauth_client_id/.test(sql)) {
      const counts = new Map();
      for (const acct of db.accounts) {
        if (acct.oauth_provider === 'google' && acct.oauth_client_id) {
          counts.set(acct.oauth_client_id, (counts.get(acct.oauth_client_id) || 0) + 1);
        }
      }
      return { rows: [...counts].map(([oauth_client_id, count]) => ({ oauth_client_id, count })) };
    }
    if (/SELECT COUNT\(\*\)::int AS count FROM email_accounts/.test(sql)) {
      const count = db.accounts.filter(acct => acct.oauth_provider === 'google' && acct.oauth_client_id === params[0]).length;
      return { rows: [{ count }] };
    }
    if (/FROM email_accounts WHERE oauth_provider/.test(sql)) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  });
  return {
    query,
    withTransaction: async fn => fn({ query }),
  };
});
vi.mock('../services/encryption.js', () => ({
  encrypt: v => `enc:v1:${v}`,
  decrypt: v => (typeof v === 'string' && v.startsWith('enc:v1:') ? v.slice(7) : v),
  isEncrypted: v => typeof v === 'string' && v.startsWith('enc:v1:'),
}));
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => { req.session = { userId: 'admin-1' }; next(); },
  requireAdmin: (_req, _res, next) => next(),
}));

import 'express-async-errors';
import express from 'express';
import integrationsRoutes from './integrations.js';

const CALLBACK = 'https://mail.example.invalid/oauth/google/callback';
const KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'];
const savedEnv = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));

describe('Google additional applications management routes', () => {
  let server;
  let base;

  beforeEach(async () => {
    process.env.GOOGLE_CLIENT_ID = 'default-client.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'default-secret';
    process.env.GOOGLE_REDIRECT_URI = CALLBACK;
    db.settings.clear();
    db.accounts = [];
    const app = express();
    app.use(express.json());
    app.use('/api/integrations', integrationsRoutes);
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}/api/integrations`;
  });
  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });
  afterAll(() => {
    for (const k of KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  const putClient = body => fetch(`${base}/google/clients`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('creates, edits Client ID when unused, rotates secret, and never returns secrets', async () => {
    const created = await putClient({
      create: true,
      label: 'Workspace Org',
      clientId: 'org-a.apps.googleusercontent.com',
      clientSecret: 'secret-one',
      redirectUri: CALLBACK,
      enabled: true,
    });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({
      clientId: 'org-a.apps.googleusercontent.com',
      label: 'Workspace Org',
      redirectUri: CALLBACK,
      enabled: true,
    });

    const renamed = await putClient({
      previousClientId: 'org-a.apps.googleusercontent.com',
      label: 'Workspace Org Renamed',
      clientId: 'org-b.apps.googleusercontent.com',
      redirectUri: CALLBACK,
      enabled: true,
    });
    expect(renamed.status).toBe(200);

    const rotated = await putClient({
      previousClientId: 'org-b.apps.googleusercontent.com',
      label: 'Workspace Org Renamed',
      clientId: 'org-b.apps.googleusercontent.com',
      clientSecret: 'secret-two',
      redirectUri: CALLBACK,
      enabled: false,
    });
    expect(rotated.status).toBe(200);

    const managedRes = await fetch(`${base}/google/clients/manage`);
    const managedText = await managedRes.text();
    expect(managedText).not.toContain('secret-one');
    expect(managedText).not.toContain('secret-two');
    expect(managedText).not.toContain('enc:v1:');
    expect(JSON.parse(managedText)).toEqual([{
      clientId: 'org-b.apps.googleusercontent.com',
      label: 'Workspace Org Renamed',
      redirectUri: CALLBACK,
      enabled: false,
      hasSecret: true,
      accountCount: 0,
    }]);

    // Disabled app is excluded from public Add Account choices; default remains available.
    const choices = await (await fetch(`${base}/google/clients`)).json();
    expect(choices).toEqual([{ clientId: 'default-client.apps.googleusercontent.com', label: 'Default' }]);
  });

  it('blocks Client ID change with 409 when accounts are connected while still allowing label, secret, and toggle updates', async () => {
    await putClient({
      create: true,
      label: 'Workspace Org',
      clientId: 'org-linked.apps.googleusercontent.com',
      clientSecret: 'secret-one',
      redirectUri: CALLBACK,
      enabled: true,
    });
    db.accounts.push({ id: 'a1', oauth_provider: 'google', oauth_client_id: 'org-linked.apps.googleusercontent.com' });

    const blocked = await putClient({
      previousClientId: 'org-linked.apps.googleusercontent.com',
      label: 'Workspace Org',
      clientId: 'org-other.apps.googleusercontent.com',
      clientSecret: 'secret-two',
      redirectUri: CALLBACK,
      enabled: true,
    });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: 'google_client_in_use', accountCount: 1 });

    // Label, secret rotation, and disabling new connections remain allowed.
    const updated = await putClient({
      previousClientId: 'org-linked.apps.googleusercontent.com',
      label: 'Workspace Org (Retiring)',
      clientId: 'org-linked.apps.googleusercontent.com',
      clientSecret: 'secret-rotated',
      redirectUri: CALLBACK,
      enabled: false,
    });
    expect(updated.status).toBe(200);

    const managed = await (await fetch(`${base}/google/clients/manage`)).json();
    expect(managed).toEqual([{
      clientId: 'org-linked.apps.googleusercontent.com',
      label: 'Workspace Org (Retiring)',
      redirectUri: CALLBACK,
      enabled: false,
      hasSecret: true,
      accountCount: 1,
    }]);
  });

  it('returns actionable validation errors without echoing secrets', async () => {
    const missingSecret = await putClient({
      create: true,
      label: 'No Secret',
      clientId: 'no-secret.apps.googleusercontent.com',
      clientSecret: '',
      redirectUri: CALLBACK,
      enabled: true,
    });
    expect(missingSecret.status).toBe(400);
    expect(await missingSecret.json()).toMatchObject({ code: 'google_client_secret_required' });

    const defaultCollision = await putClient({
      create: true,
      label: 'Collision',
      clientId: 'default-client.apps.googleusercontent.com',
      clientSecret: 'super-secret-value',
      redirectUri: CALLBACK,
      enabled: true,
    });
    expect(defaultCollision.status).toBe(409);
    const bodyText = await defaultCollision.text();
    expect(bodyText).not.toContain('super-secret-value');
    expect(JSON.parse(bodyText)).toMatchObject({ code: 'google_client_duplicate' });
  });
});
