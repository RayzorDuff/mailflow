// Local visual acceptance only. Vite's production entry does not include this fixture.
// Requests use the real API adapter against synthetic response contracts. No provider calls.
import React from 'react';
import { createRoot } from 'react-dom/client';
import AdminPanel from '../src/components/AdminPanel.jsx';
import { useStore } from '../src/store/index.js';
import { applyTheme } from '../src/themes.js';
import { i18nReady } from '../src/i18n.js';
import '../src/index.css';
const params = new URLSearchParams(location.search);
const user = { id: '11111111-1111-4111-8111-111111111111', username: 'Acceptance administrator', isAdmin: true };
let state = params.get('state') || 'populated';
const connection = { name: 'Volunteer mailbox', email_address: 'volunteer@example.invalid', imap_host: 'imap.example.invalid', imap_port: 993, smtp_host: 'smtp.example.invalid', smtp_port: 587, smtp_tls: 'STARTTLS', auth_user: 'volunteer@example.invalid' };
const rows = [{ id: '22222222-2222-4222-8222-222222222222', ...connection, user_id: user.id, state: 'active', status: 'attached', connection_status: 'synced', recipient_label: 'Synthetic volunteer', connection }];
window.fetch = async (url, opts = {}) => {
  const path = String(url).split('?')[0];
  let value = {};
  if (path === '/api/admin/managed-mailboxes') {
    if (state === 'loading') await new Promise(() => {});
    if (state === 'error') return new Response(JSON.stringify({ error: 'Synthetic network failure' }), { status: 503 });
    value = state === 'empty' ? [] : rows;
  } else if (path === '/api/admin/users') value = { users: [{ ...user, created_at: '2026-01-01T00:00:00Z', account_count: 1 }], total: 1 };
  else if (path === '/api/admin/invites') value = { invites: [], total: 0 };
  else if (path === '/api/admin/oidc') value = { providers: [] };
  else if (path === '/api/admin/settings') value = { settings: { registration_open: 'false' } };
  else if (path === '/api/admin/system-email') value = { config: null };
  else if (path === '/api/admin/machine-credentials') value = { enabled: true, reauth: 'password', scopes: ['mailboxes:create', 'mailboxes:status', 'mailboxes:rotate', 'mailboxes:revoke'], expiryChoices: [1, 7, 30, 90], clients: [{ id: '33333333-3333-4333-8333-333333333333', name: 'Synthetic provisioning tool', scopes: ['mailboxes:status'], targets: [{ userId: user.id }], assignmentIds: [rows[0].id], credentials: [{ id: '44444444-4444-4444-8444-444444444444', expires_at: '2027-01-01T00:00:00Z' }] }] };
  else if (path === '/api/admin/cleanup/policy') value = { policy: {} };
  else if (opts.method && opts.method !== 'GET') throw new Error('Mutations are disabled in this visual fixture');
  return new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
await i18nReady;
applyTheme(params.get('theme') || 'light');
useStore.setState({ user, accounts: [], showAdmin: true, adminTab: params.get('tab') || 'users', isLocked: false });
createRoot(document.getElementById('root')).render(<AdminPanel />);
