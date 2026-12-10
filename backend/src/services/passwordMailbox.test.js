import { describe, expect, it, vi } from 'vitest';
vi.mock('./db.js', () => ({ query: vi.fn() }));
vi.mock('./encryption.js', () => ({ encrypt: value => value ? 'encrypted:' + value : value }));
vi.mock('./emailSanitizer.js', () => ({ sanitizeSignature: value => value }));
import { insertPasswordMailbox } from './passwordMailbox.js';

describe('password mailbox persistence', () => {
  it('uses the explicitly supplied owner and does not persist OAuth input', async () => {
    const account = { id: 'mailbox-1' };
    const db = { query: vi.fn().mockResolvedValue({ rows: [account] }) };
    const result = await insertPasswordMailbox('approved-user', {
      user_id: 'untrusted-user',
      name: 'Mailbox', email_address: 'user@example.test',
      color: '#6366f1', protocol: 'imap',
      imap_host: 'imap.example.test', imap_port: 993,
      smtp_host: 'smtp.example.test', smtp_port: 587, smtp_tls: 'STARTTLS',
      auth_user: 'user@example.test', auth_pass: 'test-password',
      smtp_auth_pass: 'test-smtp-password',
      oauth_provider: 'google', oauth_refresh_token: 'untrusted-token',
      signature_enabled: true,
    }, db);
    expect(result).toBe(account);
    expect(db.query).toHaveBeenCalledTimes(1);
    const [sql, values] = db.query.mock.calls[0];
    expect(values[0]).toBe('approved-user');
    expect(values).toContain('encrypted:test-password');
    expect(values).toContain('encrypted:test-smtp-password');
    expect(values).not.toContain('test-password');
    expect(values).not.toContain('test-smtp-password');
    expect(values).not.toContain('untrusted-user');
    expect(values).not.toContain('untrusted-token');
    expect(sql).not.toContain('oauth_refresh_token');
  });
});
