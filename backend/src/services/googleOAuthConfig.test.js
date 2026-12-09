import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
vi.mock('./db.js', () => ({ query: vi.fn() }));
vi.mock('./encryption.js', () => ({
  encrypt: value => 'enc:v1:' + value,
  decrypt: value => value.slice(7),
  isEncrypted: value => typeof value === 'string' && value.startsWith('enc:v1:'),
}));
import { countGoogleClientAccounts, encodeGoogleClients, loadGoogleClients, saveGoogleClient } from './googleOAuthConfig.js';

const app = { clientId: 'workspace', clientSecret: 'test-secret', label: 'Workspace', redirectUri: 'https://mail.example.test/oauth/google/callback' };

function makeTx({ stored = [], linkedCounts = {} } = {}) {
  let savedValue = stored.length ? JSON.stringify(stored) : null;
  const db = {
    query: vi.fn(async (sql, params = []) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('SELECT value FROM system_settings')) {
        return { rows: savedValue ? [{ value: savedValue }] : [] };
      }
      if (sql.includes('SELECT COUNT(*)::int AS count FROM email_accounts')) {
        return { rows: [{ count: linkedCounts[params[0]] || 0 }] };
      }
      if (sql.includes('INSERT INTO system_settings')) {
        savedValue = params[1];
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    }),
  };
  return {
    transaction: async fn => fn(db),
    getStored: () => (savedValue ? JSON.parse(savedValue) : []),
  };
}

describe('additional Google OAuth configuration', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'default');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'default-secret');
    vi.stubEnv('GOOGLE_REDIRECT_URI', app.redirectUri);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('round trips encrypted additional clients alongside the legacy default', async () => {
    const value = encodeGoogleClients([{ ...app, enabled: false }], 'default');
    expect(JSON.parse(value)[0].clientSecret).toBe('enc:v1:test-secret');
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ value }] }) };
    expect(await loadGoogleClients(db)).toEqual([
      { clientId: 'default', clientSecret: 'default-secret', redirectUri: app.redirectUri, label: 'Default', enabled: true },
      { ...app, enabled: false },
    ]);
  });
  it('rejects duplicate identities including the default', () => {
    expect(() => encodeGoogleClients([app, app], 'default')).toThrow(/another Google application/);
    expect(() => encodeGoogleClients([{ ...app, clientId: 'default' }], 'default')).toThrow(/default Google application/);
  });
  it('rejects unsafe callback URLs and ciphertext input', () => {
    for (const redirectUri of ['http://mail.example.test/oauth/google/callback', 'https://mail.example.test/wrong', app.redirectUri + '?x=1']) {
      expect(() => encodeGoogleClients([{ ...app, redirectUri }], 'default')).toThrow(/callback URI/);
    }
    expect(() => encodeGoogleClients([{ ...app, clientSecret: 'enc:v1:injected' }], 'default')).toThrow(/new Client Secret/);
  });
  it('keeps the default usable without additional settings', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    expect(await loadGoogleClients(db)).toHaveLength(1);
  });
  it('does not treat a plaintext stored secret as a valid credential', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ value: JSON.stringify([app]) }] }) };
    expect((await loadGoogleClients(db))[1].clientSecret).toBeNull();
  });
  it('counts associated Google accounts per client ID', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ oauth_client_id: 'workspace', count: 2 }] }) };
    const counts = await countGoogleClientAccounts(db);
    expect(counts.get('workspace')).toBe(2);
    expect(counts.get('other')).toBeUndefined();
  });
  it('allows editing Client ID in place when no accounts depend on the application', async () => {
    const initial = JSON.parse(encodeGoogleClients([app, { ...app, clientId: 'second', label: 'Second' }], 'default'));
    const tx = makeTx({ stored: initial, linkedCounts: { workspace: 0 } });
    const saved = await saveGoogleClient({
      previousClientId: 'workspace',
      clientId: 'workspace-renamed',
      label: 'Workspace Renamed',
      redirectUri: app.redirectUri,
      enabled: true,
    }, tx.transaction);
    expect(saved).toEqual({
      clientId: 'workspace-renamed',
      label: 'Workspace Renamed',
      redirectUri: app.redirectUri,
      enabled: true,
    });
    const stored = tx.getStored();
    expect(stored.map(item => item.clientId)).toEqual(['workspace-renamed', 'second']);
    expect(stored[0].clientSecret).toBe('enc:v1:test-secret');
  });
  it('rotates Client Secret and updates label/enabled without changing Client ID', async () => {
    const initial = JSON.parse(encodeGoogleClients([app], 'default'));
    const tx = makeTx({ stored: initial, linkedCounts: { workspace: 3 } });
    const saved = await saveGoogleClient({
      previousClientId: 'workspace',
      clientId: 'workspace',
      label: 'Workspace Updated',
      clientSecret: 'rotated-secret',
      redirectUri: app.redirectUri,
      enabled: false,
    }, tx.transaction);
    expect(saved).toEqual({
      clientId: 'workspace',
      label: 'Workspace Updated',
      redirectUri: app.redirectUri,
      enabled: false,
    });
    expect(tx.getStored()[0].clientSecret).toBe('enc:v1:rotated-secret');
  });
  it('refuses changing Client ID when accounts depend on the previous Client ID', async () => {
    const initial = JSON.parse(encodeGoogleClients([app], 'default'));
    const tx = makeTx({ stored: initial, linkedCounts: { workspace: 2 } });
    await expect(saveGoogleClient({
      previousClientId: 'workspace',
      clientId: 'workspace-new',
      label: 'Workspace',
      clientSecret: 'new-secret',
      redirectUri: app.redirectUri,
      enabled: true,
    }, tx.transaction)).rejects.toMatchObject({ status: 409, code: 'google_client_in_use', accountCount: 2 });
    expect(tx.getStored()[0].clientId).toBe('workspace');
  });
  it('refuses creating a duplicate additional application when create is true', async () => {
    const initial = JSON.parse(encodeGoogleClients([app], 'default'));
    const tx = makeTx({ stored: initial });
    await expect(saveGoogleClient({
      create: true,
      clientId: 'workspace',
      label: 'Duplicate',
      clientSecret: 'other-secret',
      redirectUri: app.redirectUri,
      enabled: true,
    }, tx.transaction)).rejects.toMatchObject({ status: 409, code: 'google_client_duplicate' });
  });
  it('refuses renaming Client ID to collide with default or another additional application', async () => {
    const initial = JSON.parse(encodeGoogleClients([app, { ...app, clientId: 'second', label: 'Second' }], 'default'));
    const tx = makeTx({ stored: initial, linkedCounts: { workspace: 0 } });
    await expect(saveGoogleClient({
      previousClientId: 'workspace',
      clientId: 'default',
      label: 'Workspace',
      redirectUri: app.redirectUri,
      enabled: true,
    }, tx.transaction)).rejects.toMatchObject({ status: 409, code: 'google_client_duplicate' });
    await expect(saveGoogleClient({
      previousClientId: 'workspace',
      clientId: 'second',
      label: 'Workspace',
      redirectUri: app.redirectUri,
      enabled: true,
    }, tx.transaction)).rejects.toMatchObject({ status: 409, code: 'google_client_duplicate' });
  });
  it('returns 404 when previousClientId does not exist', async () => {
    const tx = makeTx({ stored: [] });
    await expect(saveGoogleClient({
      previousClientId: 'missing',
      clientId: 'new-id',
      label: 'Workspace',
      clientSecret: 'secret',
      redirectUri: app.redirectUri,
      enabled: true,
    }, tx.transaction)).rejects.toMatchObject({ status: 404, code: 'google_client_not_found' });
  });
});
