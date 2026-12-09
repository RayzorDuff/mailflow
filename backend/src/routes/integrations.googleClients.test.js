import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const settings = new Map();
  const integrationConfigs = new Map();
  let accounts = [];
  const kv = new Map();
  let lockExclusive = false;
  let lockSharedCount = 0;
  const waiters = [];
  const acquireLock = async (exclusive) => {
    while (exclusive ? (lockExclusive || lockSharedCount > 0) : lockExclusive) {
      await new Promise(resolve => waiters.push(resolve));
    }
    if (exclusive) lockExclusive = true;
    else lockSharedCount += 1;
  };
  const releaseLock = (exclusive) => {
    if (exclusive) lockExclusive = false;
    else lockSharedCount = Math.max(0, lockSharedCount - 1);
    while (waiters.length) waiters.shift()();
  };
  return {
    settings,
    integrationConfigs,
    get accounts() { return accounts; },
    set accounts(v) { accounts = v; },
    kv,
    acquireLock,
    releaseLock,
    onBeforeCallbackTxLock: null,
    onAfterCallbackTxLock: null,
    email: 'user@example.invalid',
    jwtVerify: vi.fn(async () => ({ payload: { email: h.email, name: 'Test User', email_verified: true } })),
    imapManager: { clearConnectCooldown: vi.fn(), connectAccount: vi.fn(async () => true) },
  };
});

vi.mock('../index.js', () => ({ imapManager: h.imapManager }));
vi.mock('jose', () => ({ createRemoteJWKSet: vi.fn(() => ({})), jwtVerify: h.jwtVerify }));
vi.mock('../services/db.js', () => {
  const execQuery = async (sql, params = [], heldLocks = null) => {
    if (sql.includes('pg_advisory_xact_lock_shared')) {
      if (h.onBeforeCallbackTxLock) await h.onBeforeCallbackTxLock();
      await h.acquireLock(false);
      heldLocks?.push(false);
      if (h.onAfterCallbackTxLock) await h.onAfterCallbackTxLock();
      return { rows: [] };
    }
    if (sql.includes('pg_advisory_xact_lock(')) {
      if (params[0] === 'google_oauth_additional_clients') {
        await h.acquireLock(true);
        heldLocks?.push(true);
      }
      return { rows: [] };
    }
    if (/SELECT value FROM system_settings WHERE key/.test(sql)) {
      return { rows: h.settings.has(params[0]) ? [{ value: h.settings.get(params[0]) }] : [] };
    }
    if (/INSERT INTO system_settings/.test(sql)) {
      h.settings.set(params[0], params[1]);
      return { rows: [] };
    }
    if (/DELETE FROM system_settings WHERE key/.test(sql)) {
      h.settings.delete(params[0]);
      return { rows: [] };
    }
    if (/SELECT config FROM integration_config WHERE provider/.test(sql)) {
      return { rows: h.integrationConfigs.has(params[0]) ? [{ config: h.integrationConfigs.get(params[0]) }] : [] };
    }
    if (/INSERT INTO integration_config/.test(sql)) {
      h.integrationConfigs.set(params[0], params[1]);
      return { rows: [] };
    }
    if (/DELETE FROM integration_config WHERE provider/.test(sql)) {
      h.integrationConfigs.delete(params[0]);
      return { rows: [] };
    }
    if (/INSERT INTO kv_store/.test(sql)) {
      h.kv.set(params[0], params[1]);
      return { rows: [] };
    }
    if (/DELETE FROM kv_store WHERE key = \$1/.test(sql)) {
      const raw = h.kv.get(params[0]);
      if (!raw) return { rows: [] };
      const parsed = JSON.parse(raw);
      if (parsed.sessionId !== params[1] || parsed.userId !== params[2]) return { rows: [] };
      h.kv.delete(params[0]);
      return { rows: [{ value: raw }] };
    }
    if (/GROUP BY oauth_client_id/.test(sql)) {
      const counts = new Map();
      for (const acct of h.accounts) {
        if (acct.oauth_provider === 'google' && acct.oauth_client_id) {
          counts.set(acct.oauth_client_id, (counts.get(acct.oauth_client_id) || 0) + 1);
        }
      }
      return { rows: [...counts].map(([oauth_client_id, count]) => ({ oauth_client_id, count })) };
    }
    if (/SELECT COUNT\(\*\)::int AS count\s+FROM email_accounts\s+WHERE oauth_provider = 'google' AND \(oauth_client_id IS NULL OR oauth_client_id = \$1\)/.test(sql)) {
      const count = h.accounts.filter(a => a.oauth_provider === 'google' && (a.oauth_client_id === null || a.oauth_client_id === params[0])).length;
      return { rows: [{ count }] };
    }
    if (/SELECT COUNT\(\*\)::int AS count FROM email_accounts WHERE oauth_provider = \$1 AND \(oauth_client_id IS NULL OR oauth_client_id = \$2\)/.test(sql)) {
      const count = h.accounts.filter(a => a.oauth_provider === params[0] && (a.oauth_client_id === null || a.oauth_client_id === params[1])).length;
      return { rows: [{ count }] };
    }
    if (/SELECT COUNT\(\*\)::int AS count FROM email_accounts WHERE oauth_provider = 'google' AND oauth_client_id = \$1/.test(sql)) {
      const count = h.accounts.filter(a => a.oauth_provider === 'google' && a.oauth_client_id === params[0]).length;
      return { rows: [{ count }] };
    }
    if (/SELECT [\w\s,*]+ FROM email_accounts WHERE id = \$1 AND user_id = \$2/.test(sql)) {
      const found = h.accounts.find(a => a.id === params[0] && a.user_id === params[1]);
      return { rows: found ? [{ ...found }] : [] };
    }
    if (/SELECT [\w\s,*]+ FROM email_accounts WHERE user_id = \$1 AND LOWER\(email_address\) = LOWER\(\$2\)/.test(sql)) {
      const found = h.accounts.find(a => a.user_id === params[0] && a.email_address.toLowerCase() === params[1].toLowerCase());
      return { rows: found ? [{ ...found }] : [] };
    }
    if (/UPDATE email_accounts SET\s+oauth_provider = 'google'/.test(sql)) {
      const acct = h.accounts.find(a => a.id === params[4] && a.user_id === params[6]);
      if (acct) {
        acct.oauth_access_token = params[0];
        acct.oauth_refresh_token = params[1];
        acct.oauth_token_expiry = params[2];
        acct.name = acct.name || params[3];
        acct.oauth_client_id = params[5];
        acct.sync_error = null;
        acct.sync_error_code = null;
      }
      return { rows: [], rowCount: acct ? 1 : 0 };
    }
    if (/UPDATE email_accounts SET\s+oauth_access_token = \$1/.test(sql)) {
      const acct = h.accounts.find(a =>
        a.id === params[3]
        && a.oauth_provider === 'google'
        && a.oauth_client_id === params[7]
        && a.user_id === params[8]
        && a.oauth_refresh_token === params[5]
        && a.oauth_access_token === params[6]);
      if (!acct) return { rows: [], rowCount: 0 };
      acct.oauth_access_token = params[0];
      if (params[1]) acct.oauth_refresh_token = params[1];
      acct.oauth_token_expiry = params[2];
      if (!acct.oauth_client_id) acct.oauth_client_id = params[4];
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO email_accounts/.test(sql)) {
      const created = {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(h.accounts.length + 1).padStart(12, '0'),
        user_id: params[0],
        name: params[1],
        email_address: params[2],
        color: params[3],
        oauth_provider: 'google',
        oauth_access_token: params[4],
        oauth_refresh_token: params[5],
        oauth_token_expiry: params[6],
        oauth_client_id: params[7],
      };
      h.accounts.push(created);
      return { rows: [{ ...created }] };
    }
    if (/SELECT \* FROM email_accounts WHERE id = \$1/.test(sql)) {
      const found = h.accounts.find(a => a.id === params[0]);
      return { rows: found ? [{ ...found }] : [] };
    }
    if (/FROM email_accounts WHERE oauth_provider/.test(sql)) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  };
  return {
    query: vi.fn((sql, params) => execQuery(sql, params)),
    withTransaction: vi.fn(async fn => {
      const heldLocks = [];
      try {
        return await fn({ query: (sql, params) => execQuery(sql, params, heldLocks) });
      } finally {
        for (const exclusive of heldLocks) h.releaseLock(exclusive);
      }
    }),
  };
});
vi.mock('../services/encryption.js', () => ({
  encrypt: v => `enc:v1:${v}`,
  decrypt: v => (typeof v === 'string' && v.startsWith('enc:v1:') ? v.slice(7) : v),
  isEncrypted: v => typeof v === 'string' && v.startsWith('enc:v1:'),
}));
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => {
    if (!req.session?.userId) return _res.status(401).json({ error: 'Not authenticated' });
    next();
  },
  requireAdmin: (req, res, next) => {
    if (!req.isAdmin) return res.status(403).json({ error: 'Admin required' });
    next();
  },
}));

import 'express-async-errors';
import express from 'express';
import integrationsRoutes from './integrations.js';
import oauthRoutes, { refreshGoogleToken } from './oauth.js';

const realFetch = globalThis.fetch;
const CALLBACK = 'https://mail.example.invalid/oauth/google/callback';
const KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'];
const savedEnv = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';

describe('Google additional applications lifecycle, replacement reauthorization, and concurrency', () => {
  let server;
  let base;

  beforeEach(async () => {
    process.env.GOOGLE_CLIENT_ID = 'default-client.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'default-secret';
    process.env.GOOGLE_REDIRECT_URI = CALLBACK;
    h.settings.clear();
    h.integrationConfigs.clear();
    h.accounts = [];
    h.kv.clear();
    h.onBeforeCallbackTxLock = null;
    h.onAfterCallbackTxLock = null;
    h.email = 'user@example.invalid';
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        access_token: 'fresh-access',
        refresh_token: 'fresh-refresh',
        id_token: 'synthetic-id-token',
        expires_in: 3600,
      }),
    })));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.sessionID = req.get('x-session') || 'session-1';
      req.session = { userId: req.get('x-user') || 'admin-1', save: cb => cb() };
      req.isAdmin = req.get('x-admin') !== 'false';
      next();
    });
    app.use('/api/integrations', integrationsRoutes);
    app.use('/oauth', oauthRoutes);
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await new Promise(resolve => server.close(resolve));
  });
  afterAll(() => {
    for (const k of KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  const apiFetch = (path, { method = 'GET', body, user = 'admin-1', admin = true, session = 'session-1' } = {}) =>
    realFetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        'x-user': user,
        'x-admin': String(admin),
        'x-session': session,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  it('supports 4+ independent Google applications: create, edit Client ID, rotate secret, toggle, and delete unused apps', async () => {
    for (const [id, label] of [
      ['org-a.apps.googleusercontent.com', 'Workspace Alpha'],
      ['org-b.apps.googleusercontent.com', 'Workspace Beta'],
      ['org-c.apps.googleusercontent.com', 'Workspace Gamma'],
    ]) {
      const res = await apiFetch('/api/integrations/google/clients', {
        method: 'PUT',
        body: { create: true, label, clientId: id, clientSecret: `secret-${id}`, redirectUri: CALLBACK, enabled: true },
      });
      expect(res.status).toBe(200);
    }

    // All 4 applications (Default + 3 additional) appear in Add Account choices.
    const choices = await (await apiFetch('/api/integrations/google/clients', { admin: false, user: 'member-1' })).json();
    expect(choices.map(c => c.label)).toEqual(['Default', 'Workspace Alpha', 'Workspace Beta', 'Workspace Gamma']);

    // Edit unused Client ID + label + rotate secret + disable new connections.
    const renamed = await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: {
        previousClientId: 'org-a.apps.googleusercontent.com',
        label: 'Workspace Alpha v2',
        clientId: 'org-a-v2.apps.googleusercontent.com',
        clientSecret: 'secret-rotated',
        redirectUri: CALLBACK,
        enabled: false,
      },
    });
    expect(renamed.status).toBe(200);

    // Disabled app is removed from Add Account choices; other 3 remain eligible.
    const choicesAfterDisable = await (await apiFetch('/api/integrations/google/clients', { admin: false, user: 'member-1' })).json();
    expect(choicesAfterDisable.map(c => c.clientId)).toEqual([
      'default-client.apps.googleusercontent.com',
      'org-b.apps.googleusercontent.com',
      'org-c.apps.googleusercontent.com',
    ]);

    // Delete unused application and verify non-admin cannot delete.
    expect((await apiFetch('/api/integrations/google/clients/org-c.apps.googleusercontent.com', { method: 'DELETE', admin: false })).status).toBe(403);
    const deleted = await apiFetch('/api/integrations/google/clients/org-c.apps.googleusercontent.com', { method: 'DELETE' });
    expect(deleted.status).toBe(200);

    const managedText = await (await apiFetch('/api/integrations/google/clients/manage')).text();
    expect(managedText).not.toContain('secret-');
    expect(managedText).not.toContain('enc:v1:');
    expect(JSON.parse(managedText).map(a => a.clientId)).toEqual([
      'org-a-v2.apps.googleusercontent.com',
      'org-b.apps.googleusercontent.com',
    ]);
  });

  it('protects in-use applications, supports explicit replacement reauthorization preserving account ID, and permits deletion once drained', async () => {
    await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: { create: true, label: 'Legacy Workspace', clientId: 'org-old.apps.googleusercontent.com', clientSecret: 'old-secret', redirectUri: CALLBACK, enabled: true },
    });
    await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: { create: true, label: 'New Workspace', clientId: 'org-new.apps.googleusercontent.com', clientSecret: 'new-secret', redirectUri: CALLBACK, enabled: true },
    });
    h.accounts.push({
      id: ACCOUNT_ID,
      user_id: 'member-1',
      name: 'Keep My Name',
      email_address: 'user@example.invalid',
      oauth_provider: 'google',
      oauth_client_id: 'org-old.apps.googleusercontent.com',
      oauth_access_token: 'enc:v1:old-access',
      oauth_refresh_token: 'enc:v1:old-refresh',
    });

    // Backend refuses both Client ID edit and DELETE while 1 account depends on org-old.
    const blockedEdit = await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: { previousClientId: 'org-old.apps.googleusercontent.com', clientId: 'org-other.apps.googleusercontent.com', label: 'Legacy Workspace', redirectUri: CALLBACK, enabled: true },
    });
    expect(blockedEdit.status).toBe(409);
    expect(await blockedEdit.json()).toMatchObject({ code: 'google_client_in_use', accountCount: 1 });

    const blockedDelete = await apiFetch('/api/integrations/google/clients/org-old.apps.googleusercontent.com', { method: 'DELETE' });
    expect(blockedDelete.status).toBe(409);
    expect(await blockedDelete.json()).toMatchObject({ code: 'google_client_in_use', accountCount: 1 });

    // Admin disables new connections on org-old and designates org-new as replacement.
    const retire = await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: {
        previousClientId: 'org-old.apps.googleusercontent.com',
        clientId: 'org-old.apps.googleusercontent.com',
        label: 'Legacy Workspace',
        redirectUri: CALLBACK,
        enabled: false,
        replacedByClientId: 'org-new.apps.googleusercontent.com',
      },
    });
    expect(retire.status).toBe(200);

    // Existing account still refreshes through its disabled original application!
    const refreshed = await refreshGoogleToken({ ...h.accounts[0] });
    expect(refreshed.oauth_client_id).toBe('org-old.apps.googleusercontent.com');
    expect(globalThis.fetch.mock.calls[0][1].body.get('client_id')).toBe('org-old.apps.googleusercontent.com');

    // Owned replacement lookup exposes only non-secret label/clientId; other users get 404.
    expect((await apiFetch(`/api/integrations/google/accounts/${ACCOUNT_ID}/replacement`, { user: 'other-user', admin: false })).status).toBe(404);
    const replInfo = await (await apiFetch(`/api/integrations/google/accounts/${ACCOUNT_ID}/replacement`, { user: 'member-1', admin: false })).json();
    expect(replInfo).toEqual({
      currentLabel: 'Legacy Workspace',
      replacement: { clientId: 'org-new.apps.googleusercontent.com', label: 'New Workspace' },
    });

    // Standard Add Account STILL rejects silently switching clientId.
    const silentStart = await apiFetch('/oauth/google?clientId=org-new.apps.googleusercontent.com', { user: 'member-1', admin: false });
    const silentState = new URL(silentStart.headers.get('location')).searchParams.get('state');
    const silentCb = await apiFetch(`/oauth/google/callback?code=c1&state=${silentState}`, { user: 'member-1', admin: false });
    expect(silentCb.headers.get('location')).toContain('oauth_error=');
    expect(h.accounts[0].oauth_client_id).toBe('org-old.apps.googleusercontent.com');

    // Explicit replacement reauthorization with wrong target is refused.
    const badRepl = await apiFetch(`/oauth/google?accountId=${ACCOUNT_ID}&clientId=default-client.apps.googleusercontent.com&replaceClient=1`, { user: 'member-1', admin: false });
    expect(badRepl.status).toBe(400);

    // Explicit replacement reauthorization against approved org-new succeeds and preserves account ID & name.
    const replStart = await apiFetch(`/oauth/google?accountId=${ACCOUNT_ID}&clientId=org-new.apps.googleusercontent.com&replaceClient=1`, { user: 'member-1', admin: false });
    expect(replStart.status).toBe(302);
    const replUrl = new URL(replStart.headers.get('location'));
    expect(replUrl.searchParams.get('client_id')).toBe('org-new.apps.googleusercontent.com');
    const replState = replUrl.searchParams.get('state');

    const replCb = await apiFetch(`/oauth/google/callback?code=c2&state=${replState}`, { user: 'member-1', admin: false });
    expect(replCb.headers.get('location')).toContain('oauth_success=google');
    expect(h.accounts).toHaveLength(1);
    expect(h.accounts[0]).toMatchObject({
      id: ACCOUNT_ID,
      name: 'Keep My Name',
      oauth_client_id: 'org-new.apps.googleusercontent.com',
      oauth_refresh_token: 'enc:v1:fresh-refresh',
    });

    // Now that org-old has 0 connected accounts, DELETE succeeds!
    const deletedOld = await apiFetch('/api/integrations/google/clients/org-old.apps.googleusercontent.com', { method: 'DELETE' });
    expect(deletedOld.status).toBe(200);
  });

  it('serializes concurrent deletion and authorization callback so no account is ever orphaned', async () => {
    await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: { create: true, label: 'Race App', clientId: 'race-app.apps.googleusercontent.com', clientSecret: 'race-secret', redirectUri: CALLBACK, enabled: true },
    });

    // Case 1: Callback enters transaction shared lock first -> concurrent DELETE waits, then fails with 409.
    const start1 = await apiFetch('/oauth/google?clientId=race-app.apps.googleusercontent.com', { user: 'member-1', admin: false });
    const state1 = new URL(start1.headers.get('location')).searchParams.get('state');
    let releaseCb1;
    let cb1Entered;
    const cb1Ready = new Promise(resolve => { cb1Entered = resolve; });
    h.onAfterCallbackTxLock = async () => {
      cb1Entered();
      await new Promise(resolve => { releaseCb1 = resolve; });
    };
    const cb1Promise = apiFetch(`/oauth/google/callback?code=c-race-1&state=${state1}`, { user: 'member-1', admin: false });
    await cb1Ready;
    const deleteWhileCb1 = apiFetch('/api/integrations/google/clients/race-app.apps.googleusercontent.com', { method: 'DELETE' });
    await new Promise(r => setTimeout(r, 25));
    releaseCb1();
    const [cb1Res, del1Res] = await Promise.all([cb1Promise, deleteWhileCb1]);
    expect(cb1Res.headers.get('location')).toContain('oauth_success=google');
    expect(del1Res.status).toBe(409);
    expect(await del1Res.json()).toMatchObject({ code: 'google_client_in_use', accountCount: 1 });

    // Case 2: Unused app deleted while another callback is mid-flight -> callback fails closed without inserting an account.
    await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: { create: true, label: 'Race App 2', clientId: 'race-app-2.apps.googleusercontent.com', clientSecret: 'race-secret-2', redirectUri: CALLBACK, enabled: true },
    });
    h.email = 'second@example.invalid';
    h.onAfterCallbackTxLock = null;
    const start2 = await apiFetch('/oauth/google?clientId=race-app-2.apps.googleusercontent.com', { user: 'member-1', admin: false });
    const state2 = new URL(start2.headers.get('location')).searchParams.get('state');
    let resumeCb2;
    let cb2Paused;
    const cb2AtGate = new Promise(resolve => { cb2Paused = resolve; });
    h.onBeforeCallbackTxLock = async () => {
      cb2Paused();
      await new Promise(resolve => { resumeCb2 = resolve; });
    };
    const cb2Promise = apiFetch(`/oauth/google/callback?code=c-race-2&state=${state2}`, { user: 'member-1', admin: false });
    await cb2AtGate;
    const del2Res = await apiFetch('/api/integrations/google/clients/race-app-2.apps.googleusercontent.com', { method: 'DELETE' });
    expect(del2Res.status).toBe(200);
    resumeCb2();
    const cb2Res = await cb2Promise;
    expect(cb2Res.headers.get('location')).toContain('oauth_error=');
    expect(h.accounts.some(a => a.oauth_client_id === 'race-app-2.apps.googleusercontent.com')).toBe(false);
  });

  it('reports default Google metadata, .env precedence, and default replacement target', async () => {
    await apiFetch('/api/integrations/google/clients', {
      method: 'PUT',
      body: { create: true, label: 'Replacement Target', clientId: 'target.apps.googleusercontent.com', clientSecret: 'target-secret', redirectUri: CALLBACK, enabled: true },
    });
    h.accounts.push({
      id: ACCOUNT_ID,
      user_id: 'member-1',
      email_address: 'legacy@example.invalid',
      oauth_provider: 'google',
      oauth_client_id: null,
    });
    const meta1 = await (await apiFetch('/api/integrations/google/default/meta')).json();
    expect(meta1).toMatchObject({
      configured: true,
      clientId: 'default-client.apps.googleusercontent.com',
      accountCount: 1,
      replacedByClientId: null,
    });
    const setRepl = await apiFetch('/api/integrations/google/default/replacement', {
      method: 'PUT',
      body: { replacedByClientId: 'target.apps.googleusercontent.com' },
    });
    expect(setRepl.status).toBe(200);
    const meta2 = await (await apiFetch('/api/integrations/google/default/meta')).json();
    expect(meta2.replacedByClientId).toBe('target.apps.googleusercontent.com');
  });
});
