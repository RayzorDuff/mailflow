import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
vi.mock('./db.js', () => ({ query: vi.fn() }));
vi.mock('./encryption.js', () => ({
  encrypt: value => 'enc:v1:' + value,
  decrypt: value => value.slice(7),
  isEncrypted: value => typeof value === 'string' && value.startsWith('enc:v1:'),
}));
import { encodeGoogleClients, loadGoogleClients } from './googleOAuthConfig.js';

const app = { clientId: 'workspace', clientSecret: 'test-secret', label: 'Workspace', redirectUri: 'https://mail.example.test/oauth/google/callback' };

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
    expect(() => encodeGoogleClients([app, app], 'default')).toThrow();
    expect(() => encodeGoogleClients([{ ...app, clientId: 'default' }], 'default')).toThrow();
  });
  it('rejects unsafe callback URLs and ciphertext input', () => {
    for (const redirectUri of ['http://mail.example.test/oauth/google/callback', 'https://mail.example.test/wrong', app.redirectUri + '?x=1']) {
      expect(() => encodeGoogleClients([{ ...app, redirectUri }], 'default')).toThrow();
    }
    expect(() => encodeGoogleClients([{ ...app, clientSecret: 'enc:v1:injected' }], 'default')).toThrow();
  });
  it('keeps the default usable without additional settings', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    expect(await loadGoogleClients(db)).toHaveLength(1);
  });
  it('does not treat a plaintext stored secret as a valid credential', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ value: JSON.stringify([app]) }] }) };
    expect((await loadGoogleClients(db))[1].clientSecret).toBeNull();
  });
});
