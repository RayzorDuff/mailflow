import { describe, expect, it } from 'vitest';
import { ADMIN_MACHINE_ROUTES, matchAdminMachineRoute } from './adminMachineAllowlist.js';
import { matchApiTokenRoute } from './apiTokenAllowlist.js';

const id = '12345678-1234-1234-1234-123456789abc';
const base = '/api/machine/v1/managed-mailboxes';

describe('administrative machine route boundary', () => {
  it('matches only the proposed operation and method', () => {
    for (const entry of ADMIN_MACHINE_ROUTES) {
      const path = entry.path.replace(':uuid', id);
      expect(matchAdminMachineRoute(entry.method, path)).toBe(entry);
      expect(matchApiTokenRoute(entry.method, path)).toBeNull();
      expect(matchAdminMachineRoute('DELETE', path)).toBeNull();
      expect(matchAdminMachineRoute(entry.method, path + '/')).toBeNull();
      expect(matchAdminMachineRoute(entry.method, path.toUpperCase())).toBeNull();
    }
  });

  it.each([
    ['GET', '/api/accounts'],
    ['GET', '/api/mail/messages'],
    ['POST', '/api/mail/send'],
    ['GET', '/api/admin/users'],
    ['POST', '/api/admin/managed-mailboxes'],
    ['POST', base + '/' + id + '/attach'],
    ['POST', base + '/not-a-uuid/revoke'],
    ['POST', base + '/' + id + '/%72evoke'],
    ['POST', base + '//' + id + '/revoke'],
    ['POST', base + '/' + id + '/../revoke'],
    ['GET', base],
    ['HEAD', base + '/' + id],
  ])('refuses %s %s', (method, path) => {
    expect(matchAdminMachineRoute(method, path)).toBeNull();
  });

  it('allows a query string without changing route scope', () => {
    expect(matchAdminMachineRoute('GET', base + '/' + id + '?x=1')?.scope).toBe('mailboxes:status');
  });
});
