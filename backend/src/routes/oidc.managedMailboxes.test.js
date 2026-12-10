import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Exercise the normal OIDC browser callback: mailbox attachment follows admission and MFA.
const managed = vi.hoisted(() => ({ step: 'none', attach: vi.fn(async () => {}) }));
vi.mock('../services/managedMailboxes.js', () => ({ attachManagedMailboxes: managed.attach }));
vi.mock('../services/secondFactor.js', () => ({ beginSecondFactor: vi.fn(async () => ({ step: managed.step })) }));
vi.mock('../services/db.js', () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
vi.mock('../services/encryption.js', () => ({ decrypt: (v) => v, encrypt: (v) => v, isEncrypted: () => false }));
vi.mock('../index.js', () => ({ imapManager: { connectAllForUser: vi.fn() } }));
vi.mock('../middleware/auth.js', () => ({ requireAuth: (_req, _res, next) => next() }));
vi.mock('../services/authEvents.js', () => ({ logAuthEvent: vi.fn() }));
vi.mock('../services/hostValidation.js', () => ({ validateHost: vi.fn(async () => null) }));
vi.mock('../services/connectionPolicy.js', () => ({ getConnectionPolicy: vi.fn(async () => ({ allowPrivateHosts: false })) }));
// Token signatures are not what is under test here.
vi.mock('jose', async (importOriginal) => ({ ...(await importOriginal()), jwtVerify: vi.fn() }));

import express from 'express';
import session from 'express-session';
import { jwtVerify } from 'jose';
import { imapManager } from '../index.js';
import { query, pool } from '../services/db.js';
import { buildSessionOptions } from '../utils/sessionConfig.js';
import { oidcBrowserRouter } from './oidc.js';

const realFetch = global.fetch;
const issuer = 'https://idp.example.com';
const provider = {
  id: 'p1', slug: 'idp', issuer_url: issuer, client_id: 'mailflow', client_secret: 'secret',
  allow_insecure: false, enabled: true, provisioning_mode: 'open',
};
const discoveryDoc = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
};

let server, base, clientQueries, newUsersSetting;

beforeAll(async () => {
  process.env.APP_URL = 'https://mail.example.com';
  global.fetch = vi.fn(async (url) => {
    if (String(url) === `${issuer}/.well-known/openid-configuration`) return { ok: true, status: 200, json: async () => discoveryDoc };
    if (String(url) === `${issuer}/token`) return { ok: true, status: 200, json: async () => ({ id_token: 'id-token' }) };
    throw new Error(`unexpected fetch: ${url}`);
  });
  const app = express();
  app.use(session(buildSessionOptions(new session.MemoryStore(), 'test-secret-'.padEnd(40, 'x'))));
  app.get('/session', (req, res) => res.json({ oidcPending: req.session.oidcPending ?? null }));
  app.use('/auth/oidc', oidcBrowserRouter);
  await new Promise(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  global.fetch = realFetch;
  delete process.env.APP_URL;
  server.closeAllConnections();
  await new Promise(r => server.close(r));
});

beforeEach(() => {
  clientQueries = [];
  managed.attach.mockClear(); imapManager.connectAllForUser.mockClear(); managed.step = 'none'; provider.provisioning_mode = 'open';
  newUsersSetting = undefined;
  query.mockReset().mockImplementation(async (sql) => ({ rows: sql.includes('FROM oidc_providers') ? [provider] : [] }));
  pool.connect.mockReset().mockImplementation(async () => ({
    query: vi.fn(async (sql, params) => {
      clientQueries.push({ sql, params });
      if (sql.includes('FROM oidc_providers')) return { rows: [provider] };
      if (sql.includes('COUNT(*)')) return { rows: [{ count: '1' }] };
      if (sql.includes('FROM system_settings WHERE key = $1') && params[0] === 'ai_new_users_enabled') {
        return { rows: newUsersSetting === undefined ? [] : [{ value: newUsersSetting }] };
      }
      if (sql.startsWith('INSERT INTO users')) return { rows: [{ id: 'u-new', username: params[0], is_admin: params[1] }] };
      return { rows: [] };
    }),
    release: vi.fn(),
  }));
  jwtVerify.mockReset();
});

const get = (path, cookie) => realFetch(`${base}${path}`, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

// Runs an SSO sign-in for an identity MailFlow has never seen, and returns the new user's ai_enabled.
async function provision() {
  clientQueries = [];
  const start = await get('/auth/oidc/idp/start');
  const cookie = start.headers.get('set-cookie').split(';')[0];
  const { oidcPending } = await (await get('/session', cookie)).json();
  jwtVerify.mockResolvedValue({ payload: { iss: issuer, sub: 'idp-new', nonce: oidcPending.nonce, email: 'new@example.net', email_verified: true } });
  const done = await get(`/auth/oidc/idp/callback?code=c1&state=${oidcPending.state}`, cookie);
  return done.headers.get('location');

}

describe('OIDC managed mailbox login boundary', () => {
 it('attaches only after successful admission and before normal mailbox synchronization', async () => {
  expect(await provision()).toBe('/?oidc_success=login');
  expect(managed.attach).toHaveBeenCalledWith('u-new');
  expect(managed.attach.mock.invocationCallOrder[0]).toBeLessThan(imapManager.connectAllForUser.mock.invocationCallOrder[0]);
 });
 it('does not attach during an incomplete second factor', async () => {
  managed.step='totp';
  expect(await provision()).toBe('/login?oidc_mfa=1');
  expect(managed.attach).not.toHaveBeenCalled();expect(imapManager.connectAllForUser).not.toHaveBeenCalled();
 });
 it('does not attach when the provider refuses new users', async () => {
  provider.provisioning_mode='disabled';
  expect(await provision()).toContain('/login?oidc_error=');
  expect(managed.attach).not.toHaveBeenCalled();expect(imapManager.connectAllForUser).not.toHaveBeenCalled();
 });
});
