import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import express from 'express';
const h = vi.hoisted(() => ({ pool: null, email: 'test@example.invalid' }));
vi.mock('../services/db.js', () => ({
  pool: { connect: (...args) => h.pool.connect(...args), query: (...args) => h.pool.query(...args) },
  query: (...args) => h.pool.query(...args),
  withTransaction: async fn => {
    const client = await h.pool.connect();
    try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
    catch (err) { await client.query('ROLLBACK'); throw err; }
    finally { client.release(); }
  },
}));
vi.mock('../index.js', () => ({ imapManager: { clearConnectCooldown: vi.fn(), connectAccount: vi.fn(async () => true) } }));
vi.mock('jose', () => ({ createRemoteJWKSet: vi.fn(() => ({})), jwtVerify: vi.fn(async () => ({ payload: { email: h.email, email_verified: true } })) }));
import oauthRoutes, { refreshGoogleToken } from './oauth.js';
import integrationRoutes from './integrations.js';
import { runMigrations } from '../services/migrations.js';
import { encrypt, decrypt } from '../services/encryption.js';
import { saveGoogleClient } from '../services/googleOAuthConfig.js';
import { createGoogleAuthorization, consumeGoogleAuthorization } from '../services/googleOAuthState.js';
const realFetch = globalThis.fetch;
const ADMIN_URL = process.env.MAILFLOW_TEST_DATABASE_URL;
const redirectUri = 'https://mail.example.invalid/oauth/google/callback';

describe.skipIf(!ADMIN_URL)('Google multiple applications on PostgreSQL with real encryption', () => {
  let admin, server, base, owner, other, account;
  const dbName = 'mailflow_google_' + randomBytes(4).toString('hex');
  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));
    vi.stubEnv('GOOGLE_CLIENT_ID', 'personal');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'personal-secret');
    vi.stubEnv('GOOGLE_REDIRECT_URI', redirectUri);
    admin = new pg.Client({ connectionString: ADMIN_URL }); await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(ADMIN_URL); url.pathname = '/' + dbName;
    h.pool = new pg.Pool({ connectionString: url.toString() });
    await runMigrations(); await runMigrations();
    owner = (await h.pool.query("INSERT INTO users (username,is_admin) VALUES ('owner',true) RETURNING id")).rows[0].id;
    other = (await h.pool.query("INSERT INTO users (username) VALUES ('other') RETURNING id")).rows[0].id;
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => {
      req.sessionID = req.get('x-session') || 'session';
      req.session = { userId: req.get('x-user'), save: cb => cb(), destroy: cb => cb() }; next();
    });
    app.use('/oauth', oauthRoutes); app.use('/integrations', integrationRoutes);
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(async () => {
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
    if (server) await new Promise(resolve => server.close(resolve));
    await h.pool?.end(); await admin?.query(`DROP DATABASE IF EXISTS ${dbName}`); await admin?.end();
  });
  beforeEach(async () => {
    await h.pool.query('DELETE FROM email_accounts'); await h.pool.query('DELETE FROM system_settings'); await h.pool.query('DELETE FROM kv_store');
    h.email = 'test@example.invalid';
    await saveGoogleClient({ clientId: 'workspace', clientSecret: 'workspace-secret', label: 'Organization', redirectUri, enabled: true });
    account = (await h.pool.query(`INSERT INTO email_accounts (user_id,name,email_address,oauth_provider,oauth_client_id,oauth_access_token,oauth_refresh_token)
      VALUES ($1,'Keep name',$2,'google','workspace',$3,$4) RETURNING *`, [owner, h.email, encrypt('old-access'), encrypt('old-refresh')])).rows[0];
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ access_token: 'fresh-access', refresh_token: 'rotated-refresh', id_token: 'verified-test-token', expires_in: 3600 }) })));
  });
  const request = (path, user = owner, options = {}) => realFetch(base + path, { redirect: 'manual', ...options, headers: { 'x-user': user, ...options.headers } });
  const start = async (clientId = 'workspace', suffix = '') => {
    const response = await request('/oauth/google?clientId=' + clientId + suffix);
    expect(response.status).toBe(302);
    return new URL(response.headers.get('location')).searchParams.get('state');
  };
  const callback = state => request('/oauth/google/callback?code=test&state=' + state);

  it('refreshes twice from decrypted return values and uses persisted rotation', async () => {
    const first = await refreshGoogleToken(account);
    expect(first.oauth_refresh_token).toBe('rotated-refresh');
    await refreshGoogleToken(first);
    expect(fetch.mock.calls[1][1].body.get('refresh_token')).toBe('rotated-refresh');
    const stored = (await h.pool.query('SELECT * FROM email_accounts WHERE id=$1', [account.id])).rows[0];
    expect(stored.oauth_access_token).toMatch(/^enc:v1:/); expect(decrypt(stored.oauth_access_token)).toBe('fresh-access');
    expect(stored.name).toBe('Keep name'); expect(stored.id).toBe(account.id);
  });
  it('coalesces concurrent SMTP and IMAP refresh against encrypted SQL state', async () => {
    await Promise.all([refreshGoogleToken(account), refreshGoogleToken({ ...account })]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not overwrite a reauthorization during token exchange', async () => {
    fetch.mockImplementationOnce(async () => {
      await h.pool.query('UPDATE email_accounts SET oauth_access_token=$1 WHERE id=$2', [encrypt('new-sign-in'), account.id]);
      return { ok: true, json: async () => ({ access_token: 'late-refresh' }) };
    });
    await expect(refreshGoogleToken(account)).rejects.toThrow(/credentials changed/);
    expect(decrypt((await h.pool.query('SELECT oauth_access_token FROM email_accounts WHERE id=$1', [account.id])).rows[0].oauth_access_token)).toBe('new-sign-in');
  });
  it('uses the original disabled application for renewal and repair, rejecting new consent', async () => {
    await saveGoogleClient({ clientId: 'workspace', label: 'Organization', redirectUri, enabled: false });
    await refreshGoogleToken(account);
    expect(fetch.mock.calls[0][1].body.get('client_id')).toBe('workspace');
    expect((await request('/oauth/google?clientId=workspace')).status).toBe(500);
    const state = await start('workspace', '&accountId=' + account.id);
    expect((await callback(state)).headers.get('location')).toContain('oauth_success=google');
    const repaired = (await h.pool.query('SELECT id,name FROM email_accounts WHERE id=$1', [account.id])).rows[0];
    expect(repaired).toEqual({ id: account.id, name: 'Keep name' });
  });
  it('preserves original client when an existing mailbox is connected through Add Account', async () => {
    const state = await start('personal');
    expect((await callback(state)).headers.get('location')).toContain('oauth_error=');
    expect((await h.pool.query('SELECT oauth_client_id FROM email_accounts WHERE id=$1', [account.id])).rows[0].oauth_client_id).toBe('workspace');
  });
  it('rejects repair ownership or provider changes before updating credentials', async () => {
    const state = await start('workspace', '&accountId=' + account.id);
    await h.pool.query('UPDATE email_accounts SET user_id=$1 WHERE id=$2', [other, account.id]);
    expect((await callback(state)).headers.get('location')).toContain('oauth_error=');
    expect(decrypt((await h.pool.query('SELECT oauth_access_token FROM email_accounts WHERE id=$1', [account.id])).rows[0].oauth_access_token)).toBe('old-access');
  });
  it('allows concurrent tabs while consuming each authorization only once', async () => {
    const first = await start(); const second = await start(); expect(first).not.toBe(second);
    const outcomes = await Promise.all([callback(first), callback(first)]);
    expect(outcomes.filter(r => r.headers.get('location').includes('oauth_success='))).toHaveLength(1);
    expect((await callback(second)).headers.get('location')).toContain('oauth_success=');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('binds state to the original session and current user', async () => {
    const state = await start();
    expect((await request('/oauth/google/callback?code=test&state=' + state, other)).headers.get('location')).toContain('oauth_error=');
    expect((await request('/oauth/google/callback?code=test&state=' + state, owner, { headers: { 'x-session': 'different' } })).headers.get('location')).toContain('oauth_error=');
    expect(fetch).not.toHaveBeenCalled();
    expect((await callback(state)).headers.get('location')).toContain('oauth_success=');
  });
  it('consumes denial and rejects expired state without provider requests', async () => {
    const denied = await start();
    await request('/oauth/google/callback?error=access_denied&state=' + denied);
    await callback(denied);
    const expired = await start();
    await h.pool.query("UPDATE kv_store SET expires_at=now()-interval '1 second'");
    await callback(expired); expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps provider state separate and atomically consumes across database connections', async () => {
    const state = await start();
    await request('/oauth/microsoft/callback?code=test&state=' + state);
    expect(fetch).not.toHaveBeenCalled();
    const data = { sessionId: 'session', userId: owner, clientId: 'personal', redirectUri };
    await createGoogleAuthorization('atomic-test', data);
    const consumed = await Promise.all([consumeGoogleAuthorization('atomic-test', 'session', owner), consumeGoogleAuthorization('atomic-test', 'session', owner)]);
    expect(consumed.filter(Boolean)).toEqual([data]);
  });
  it('redacts all secrets and rejects non-admin configuration access', async () => {
    const choices = await request('/integrations/google/clients', other);
    expect(await choices.json()).toEqual([{ clientId: 'personal', label: 'Default' }, { clientId: 'workspace', label: 'Organization' }]);
    expect((await request('/integrations/google/clients/manage', other)).status).toBe(403);
    expect((await request('/integrations/google/clients', other, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    const managed = await (await request('/integrations/google/clients/manage')).text();
    expect(managed).not.toContain('workspace-secret'); expect(managed).not.toContain('enc:v1:');
    expect(JSON.parse(managed)[0]).toMatchObject({ hasSecret: true, accountCount: 1 });
  });
  it('allows Client ID edits only for unused additional applications and protects linked grants', async () => {
    const blocked = await request('/integrations/google/clients', owner, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        previousClientId: 'workspace',
        clientId: 'workspace-replaced',
        label: 'Organization',
        clientSecret: 'replacement-secret',
        redirectUri,
        enabled: true,
      }),
    });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: 'google_client_in_use', accountCount: 1 });
    expect((await h.pool.query('SELECT oauth_client_id FROM email_accounts WHERE id=$1', [account.id])).rows[0].oauth_client_id).toBe('workspace');

    await saveGoogleClient({ clientId: 'unused-app', clientSecret: 'unused-secret', label: 'Unused', redirectUri, enabled: true });
    const renamed = await request('/integrations/google/clients', owner, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        previousClientId: 'unused-app',
        clientId: 'unused-app-v2',
        label: 'Unused v2',
        clientSecret: 'unused-secret-v2',
        redirectUri,
        enabled: true,
      }),
    });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({
      clientId: 'unused-app-v2',
      label: 'Unused v2',
      redirectUri,
      enabled: true,
      replacedByClientId: null,
    });
    const managed = await (await request('/integrations/google/clients/manage')).json();
    expect(managed.map(app => ({ clientId: app.clientId, accountCount: app.accountCount }))).toEqual([
      { clientId: 'workspace', accountCount: 1 },
      { clientId: 'unused-app-v2', accountCount: 0 },
    ]);

    // Deleting in-use workspace is rejected with 409; explicit replacement reauthorization preserves account ID and enables deletion.
    expect((await request('/integrations/google/clients/workspace', owner, { method: 'DELETE' })).status).toBe(409);
    await saveGoogleClient({
      previousClientId: 'workspace',
      clientId: 'workspace',
      label: 'Organization',
      redirectUri,
      enabled: false,
      replacedByClientId: 'unused-app-v2',
    });
    const migrateState = await start('unused-app-v2', '&accountId=' + account.id + '&replaceClient=1');
    expect((await callback(migrateState)).headers.get('location')).toContain('oauth_success=google');
    const migrated = (await h.pool.query('SELECT id,name,oauth_client_id FROM email_accounts WHERE id=$1', [account.id])).rows[0];
    expect(migrated).toEqual({ id: account.id, name: 'Keep name', oauth_client_id: 'unused-app-v2' });
    expect((await request('/integrations/google/clients/workspace', owner, { method: 'DELETE' })).status).toBe(200);
  });
  it('protects default grants when removing stored configuration would remove its credentials', async () => {
    await h.pool.query("UPDATE email_accounts SET oauth_client_id='personal' WHERE id=$1", [account.id]);
    expect((await request('/integrations/google', owner, { method: 'DELETE' })).status).toBe(409);
    expect((await h.pool.query('SELECT COUNT(*) FROM email_accounts')).rows[0].count).toBe('1');
  });
  it('blocks legacy replacement and client collisions without disturbing accounts', async () => {
    await h.pool.query('UPDATE email_accounts SET oauth_client_id=NULL WHERE id=$1', [account.id]);
    expect((await request('/integrations/google', owner, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: 'replacement', clientSecret: 'new-secret', redirectUri }) })).status).toBe(409);
    await expect(saveGoogleClient({ clientId: 'personal', clientSecret: 'collision', label: 'Collision', redirectUri })).rejects.toThrow();
    expect((await h.pool.query('SELECT COUNT(*) FROM email_accounts')).rows[0].count).toBe('1');
  });
});
