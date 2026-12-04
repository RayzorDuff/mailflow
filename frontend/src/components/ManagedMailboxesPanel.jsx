import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../utils/api.js';

const labels = {
  "title": "admin.managedMailboxes.title",
  "description": "admin.managedMailboxes.description",
  "recipient": "admin.managedMailboxes.recipient",
  "targetType": "admin.managedMailboxes.targetType",
  "existingUser": "admin.managedMailboxes.existingUser",
  "invitation": "admin.managedMailboxes.invitation",
  "federatedIdentity": "admin.managedMailboxes.federatedIdentity",
  "chooseRecipient": "admin.managedMailboxes.chooseRecipient",
  "subject": "admin.managedMailboxes.subject",
  "prepare": "admin.managedMailboxes.prepare",
  "edit": "admin.managedMailboxes.edit",
  "retry": "admin.managedMailboxes.retry",
  "revoke": "admin.managedMailboxes.revoke",
  "remove": "admin.managedMailboxes.remove",
  "removalNotice": "admin.managedMailboxes.removalNotice",
  "empty": "admin.managedMailboxes.empty",
  "pending": "admin.managedMailboxes.pending",
  "attached": "admin.managedMailboxes.attached",
  "blocked": "admin.managedMailboxes.blocked",
  "revoked": "admin.managedMailboxes.revoked",
  "conflict": "admin.managedMailboxes.conflict",
  "configurationError": "admin.managedMailboxes.configurationError",
  "keepCredentials": "admin.managedMailboxes.keepCredentials",
  "userNotice": "admin.managedMailboxes.userNotice",
  "managed": "admin.managedMailboxes.managed",
  "name": "admin.managedMailboxes.name",
  "email_address": "admin.managedMailboxes.email_address",
  "imap_host": "admin.managedMailboxes.imap_host",
  "imap_port": "admin.managedMailboxes.imap_port",
  "smtp_host": "admin.managedMailboxes.smtp_host",
  "smtp_port": "admin.managedMailboxes.smtp_port",
  "smtp_tls": "admin.managedMailboxes.smtp_tls",
  "auth_user": "admin.managedMailboxes.auth_user",
  "auth_pass": "admin.managedMailboxes.auth_pass",
  "smtp_auth_user": "admin.managedMailboxes.smtp_auth_user",
  "smtp_auth_pass": "admin.managedMailboxes.smtp_auth_pass",
  "paused": "admin.managedMailboxes.paused",
  "connectionFailed": "admin.managedMailboxes.connectionFailed",
  "synced": "admin.managedMailboxes.synced",
  "connecting": "admin.managedMailboxes.connecting",
  "refresh": "admin.managedMailboxes.refresh"
};

const EMPTY = { name: '', email_address: '', imap_host: '', imap_port: 993, smtp_host: '', smtp_port: 587, smtp_tls: 'STARTTLS', auth_user: '', auth_pass: '', smtp_auth_user: '', smtp_auth_pass: '' };
const inputStyle = { width: '100%', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--bg-secondary)', color: 'var(--text-primary)', boxSizing: 'border-box' };

async function recipientPages(fetchPage, key) {
  let result = [], total;
  do {
    const page = await fetchPage({ limit: 200, offset: result.length });
    if (!Array.isArray(page[key])) throw new Error('Invalid recipient list');
    result = result.concat(page[key]); total = Number(page.total);
    if (!page[key].length) break;
  } while (result.length < total);
  return result;
}
export default function ManagedMailboxesPanel({ requestConfirmation }) {
  const { t } = useTranslation();
  const text = key => t(labels[key]);
  const [rows, setRows] = useState([]);
  const [recipients, setRecipients] = useState({ users: [], invites: [], providers: [] });
  const [target, setTarget] = useState({ kind: 'userId', id: '', subject: '' });
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    Promise.all([api.admin.managedMailboxes.list(), recipientPages(api.admin.getUsers, 'users'), recipientPages(api.admin.getInvites, 'invites'), api.admin.oidc.getProviders()])
      .then(([mailboxes, users, invites, providers]) => {
        if (!Array.isArray(mailboxes) || !Array.isArray(providers)) throw new Error('Invalid managed mailbox response');
        if (active) { setRows(mailboxes); setRecipients({ users, invites, providers }); }
      }).catch(err => { if (active) setError(err.message); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [reload]);
  const update = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  const refresh = async () => { const data = await api.admin.managedMailboxes.list(); if (!Array.isArray(data)) throw new Error('Invalid managed mailbox response'); setRows(data); };
  const run = async (operation, rethrow = false) => {
    setBusy(true); setError('');
    try { await operation(); await refresh(); } catch (err) { setError(err.message); if (rethrow) throw err; }
    finally { setBusy(false); }
  };
  const save = async event => {
    event.preventDefault();
    await run(async () => {
      const configuration = { ...form, imap_port: Number(form.imap_port), smtp_port: Number(form.smtp_port) };
      if (editing && !configuration.auth_pass) delete configuration.auth_pass;
      if (editing && !configuration.smtp_auth_pass) delete configuration.smtp_auth_pass;
      if (editing) await api.admin.managedMailboxes.update(editing, configuration);
      else await api.admin.managedMailboxes.create({ [target.kind]: target.id, ...(target.kind === 'providerId' ? { subject: target.subject } : {}) }, configuration);
      setForm(EMPTY); setEditing(null);
    });
  };
  const options = target.kind === 'userId' ? recipients.users : target.kind === 'inviteId' ? recipients.invites.filter(i => !i.used_at && new Date(i.expires_at) > new Date()) : recipients.providers.filter(p => p.enabled);
  const remove = (row, destroy) => requestConfirmation({
    title: text(destroy ? 'remove' : 'revoke'), message: text('removalNotice'), confirmLabel: text(destroy ? 'remove' : 'revoke'),
    onConfirm: () => run(() => destroy ? api.admin.managedMailboxes.remove(row.id) : api.admin.managedMailboxes.revoke(row.id), true),
  });
  return <section aria-label={text('title')}>
    <h3>{text('title')}</h3>
    <button type="button" disabled={busy} onClick={() => run(async () => {})}>{text('refresh')}</button>
    <p>{text('description')}</p>
    {error && <div role="alert">{error} <button type="button" disabled={busy} onClick={() => { setError(''); setReload(n => n + 1); }}>{t('common.retry')}</button></div>}
    {rows.map(row => <div key={row.id} style={{ border: '1px solid var(--border)', padding: 12, marginBottom: 10, borderRadius: 8 }}>
      <strong>{row.name}</strong> — {row.email_address}
      <div>{text(row.status)} {row.connection_status && <>— {text(row.connection_status)}</>} {row.sync_error_code ? `(${row.sync_error_code})` : ''}</div>
      <div style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{text('recipient')}: {row.recipient_label || row.user_id || row.invite_id || `${row.issuer} / ${row.subject}`} {row.provider_id && <span>— {row.subject}</span>}</div>
      {row.last_error && <p>{text(row.last_error === 'conflict' ? 'conflict' : 'configurationError')}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {row.state === 'active' && <>
          <button type="button" disabled={busy} onClick={() => { setEditing(row.id); setForm({ ...EMPTY, ...row.connection, auth_pass: '', smtp_auth_pass: '' }); }}>{text('edit')}</button>
          <button type="button" disabled={busy} onClick={() => run(() => api.admin.managedMailboxes.retry(row.id))}>{text('retry')}</button>
          <button type="button" disabled={busy} onClick={() => remove(row, false)}>{text('revoke')}</button>
        </>}
        <button type="button" disabled={busy} onClick={() => remove(row, true)}>{text('remove')}</button>
      </div>
    </div>)}
    {!rows.length && !busy && <p>{text('empty')}</p>}
    <form onSubmit={save} style={{ display: 'grid', gap: 12, marginTop: 20 }}>
      <h4>{text(editing ? 'edit' : 'prepare')}</h4>
      {!editing && <>
        <label>{text('targetType')}<select style={inputStyle} value={target.kind} onChange={e => setTarget({ kind: e.target.value, id: '', subject: '' })}>
          <option value="userId">{text('existingUser')}</option><option value="inviteId">{text('invitation')}</option><option value="providerId">{text('federatedIdentity')}</option>
        </select></label>
        <label>{text('recipient')}<select style={inputStyle} required value={target.id} onChange={e => setTarget(previous => ({ ...previous, id: e.target.value }))}>
          <option value="">{text('chooseRecipient')}</option>
          {options.map(item => <option key={item.id} value={item.id}>{item.username || item.email || item.name}</option>)}
        </select></label>
        {target.kind === 'providerId' && <label>{text('subject')}<input style={inputStyle} required value={target.subject} onChange={e => setTarget(previous => ({ ...previous, subject: e.target.value }))} /></label>}
      </>}
      {['name', 'email_address', 'imap_host', 'imap_port', 'smtp_host', 'smtp_port', 'auth_user', 'auth_pass', 'smtp_auth_user', 'smtp_auth_pass'].map(key => <label key={key}>{text(key)}
        <input style={inputStyle} value={form[key]} readOnly={!!editing && key === 'email_address'}
          required={!['smtp_auth_user', 'smtp_auth_pass'].includes(key) && !(editing && key === 'auth_pass')}
          type={key.endsWith('_pass') ? 'password' : key.endsWith('_port') ? 'number' : 'text'}
          autoComplete={key.endsWith('_pass') ? 'new-password' : 'off'} onChange={e => update(key, e.target.value)} />
      </label>)}
      <label>{text('smtp_tls')}<select style={inputStyle} value={form.smtp_tls} onChange={e => update('smtp_tls', e.target.value)}><option value="STARTTLS">STARTTLS</option><option value="SSL">SSL/TLS</option></select></label>
      {editing && <p>{text('keepCredentials')}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" disabled={busy}>{t('common.save')}</button>
        {editing && <button type="button" disabled={busy} onClick={() => { setEditing(null); setForm(EMPTY); }}>{t('common.cancel')}</button>}
      </div>
    </form>
  </section>;
}
