import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../utils/api.js';
import { mailboxRows, providerRows, recipientPages, provisioningError } from '../utils/provisioningResponses.js';
import { settings, buttonStyle } from './provisioningStyles.js';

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
  const [inventory, setInventory] = useState('loading');
  const [dependencies, setDependencies] = useState('loading');
  const [inventoryError, setInventoryError] = useState('');
  const [dependencyError, setDependencyError] = useState('');
  const [notice, setNotice] = useState('');
  const ready = !busy && inventory === 'ready' && dependencies === 'ready';
  const readyRef = useRef(false);
  readyRef.current = ready;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setBusy(true); setInventory('loading'); setDependencies('loading');
    setInventoryError(''); setDependencyError('');
    const inventoryLoad = api.admin.managedMailboxes.list().then(mailboxRows).then(mailboxes => {
      if (active) { setRows(mailboxes); setInventory('ready'); }
    }).catch(err => { if (active) { setInventory('failed'); setInventoryError(provisioningError(err, 'admin.managedMailboxes.inventoryError')); } });
    const recipientLoad = Promise.all([
      recipientPages(api.admin.getUsers, 'users'), recipientPages(api.admin.getInvites, 'invites'),
      api.admin.oidc.getProviders().then(providerRows).catch(err => { throw Object.assign(new Error('providers'), { status: err.status, dependency: 'providers' }); }),
    ]).then(([users, invites, providers]) => {
      if (active) { setRecipients({ users, invites, providers }); setDependencies('ready'); }
    }).catch(err => { if (active) {
      setDependencies('failed'); setDependencyError(provisioningError(err, err.dependency === 'providers' ? 'admin.managedMailboxes.providersError' : 'admin.managedMailboxes.recipientsError'));
    } });
    Promise.all([inventoryLoad, recipientLoad]).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [reload]);
  const update = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  const refresh = () => { readyRef.current = false; setBusy(true); setReload(n => n + 1); };
  const run = async (operation, rethrow = false) => {
    if (!readyRef.current) return;
    readyRef.current = false; setBusy(true); setError(''); setNotice('');
    try {
      await operation();
      if (!alive.current) return;
      // The write has committed. A subsequent refresh failure must never be
      // reported as a failed write (especially inside a confirmation dialog).
      setForm(EMPTY); setEditing(null);
      setNotice('admin.managedMailboxes.mutationSaved'); refresh();
    } catch (err) {
      if (alive.current) { setError(provisioningError(err, 'admin.managedMailboxes.mutationError')); setInventory('failed'); setBusy(false); }
      if (rethrow) throw new Error(t(provisioningError(err, 'admin.managedMailboxes.mutationError')), { cause: err });
    }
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
  return <section aria-label={text('title')} aria-busy={busy}>
    <div style={settings.card}><h3 style={settings.title}>{text('title')}</h3>
    <p style={settings.description}>{text('description')}</p>
    <button type="button" style={buttonStyle(false, busy)} disabled={busy} onClick={refresh}>{text('refresh')}</button></div>
    {busy && <p role="status" style={settings.notice}>{t('common.loading')}</p>}
    {notice && <p role="status" style={settings.notice}>{t(notice)}</p>}
    {(inventoryError || dependencyError) && <div role="alert" style={settings.error}>
      {inventoryError && <p>{t(inventoryError)}</p>}{dependencyError && <p>{t(dependencyError)}</p>}
      <button type="button" style={buttonStyle(false, busy)} disabled={busy} onClick={refresh}>{t('common.retry')}</button>
    </div>}
    {error && <div role="alert" style={settings.error}>{t(error)}</div>}
    {rows.map(row => <div key={row.id} style={{ ...settings.card, opacity: inventory === 'ready' ? 1 : 0.6 }}>
      <strong style={settings.title}>{row.name}</strong> — {row.email_address}
      <div style={settings.meta}>{text(row.status)} {row.connection_status && <>— {text(row.connection_status)}</>}</div>
      <div style={settings.meta}>{text('recipient')}: {row.recipient_label || row.user_id || row.invite_id || `${row.issuer} / ${row.subject}`} {row.provider_id && <span>— {row.subject}</span>}</div>
      {row.last_error && <p>{text(row.last_error === 'conflict' ? 'conflict' : 'configurationError')}</p>}
      <div style={{ ...settings.actions, marginTop: 12 }}>
        {row.state === 'active' && <>
          <button type="button" style={buttonStyle(false, !ready)} disabled={!ready} onClick={() => { setEditing(row.id); setForm({ ...EMPTY, ...row.connection, auth_pass: '', smtp_auth_pass: '' }); }}>{text('edit')}</button>
          <button type="button" style={buttonStyle(false, !ready)} disabled={!ready} onClick={() => run(() => api.admin.managedMailboxes.retry(row.id))}>{text('retry')}</button>
          <button type="button" style={buttonStyle(false, !ready)} disabled={!ready} onClick={() => remove(row, false)}>{text('revoke')}</button>
        </>}
        <button type="button" style={buttonStyle(false, !ready)} disabled={!ready} onClick={() => remove(row, true)}>{text('remove')}</button>
      </div>
    </div>)}
    {!rows.length && inventory === 'ready' && <p style={settings.notice}>{text('empty')}</p>}
    <form onSubmit={save} style={settings.card}>
      <h4 style={settings.title}>{text(editing ? 'edit' : 'prepare')}</h4>
      <fieldset disabled={!ready} style={{ ...settings.fieldset, ...settings.grid }}>
      {!editing && <>
        <label style={settings.label}>{text('targetType')}<select style={settings.input} value={target.kind} onChange={e => setTarget({ kind: e.target.value, id: '', subject: '' })}>
          <option value="userId">{text('existingUser')}</option><option value="inviteId">{text('invitation')}</option><option value="providerId">{text('federatedIdentity')}</option>
        </select></label>
        <label style={settings.label}>{text('recipient')}<select style={settings.input} required value={target.id} onChange={e => setTarget(previous => ({ ...previous, id: e.target.value }))}>
          <option value="">{text('chooseRecipient')}</option>
          {options.map(item => <option key={item.id} value={item.id}>{item.username || item.email || item.name}</option>)}
        </select></label>
        {target.kind === 'providerId' && <label style={settings.label}>{text('subject')}<input style={settings.input} required value={target.subject} onChange={e => setTarget(previous => ({ ...previous, subject: e.target.value }))} /></label>}
      </>}
      {['name', 'email_address', 'imap_host', 'imap_port', 'smtp_host', 'smtp_port', 'auth_user', 'auth_pass', 'smtp_auth_user', 'smtp_auth_pass'].map(key => <label key={key} style={settings.label}>{text(key)}
        <input style={settings.input} value={form[key]} readOnly={!!editing && key === 'email_address'}
          required={!['smtp_auth_user', 'smtp_auth_pass'].includes(key) && !(editing && key === 'auth_pass')}
          type={key.endsWith('_pass') ? 'password' : key.endsWith('_port') ? 'number' : 'text'}
          autoComplete={key.endsWith('_pass') ? 'new-password' : 'off'} onChange={e => update(key, e.target.value)} />
      </label>)}
      <label style={settings.label}>{text('smtp_tls')}<select style={settings.input} value={form.smtp_tls} onChange={e => update('smtp_tls', e.target.value)}><option value="STARTTLS">STARTTLS</option><option value="SSL">SSL/TLS</option></select></label>
      {editing && <p>{text('keepCredentials')}</p>}
      </fieldset>
      <div style={{ ...settings.actions, marginTop: 16 }}>
        <button type="submit" style={buttonStyle(true, !ready)} disabled={!ready}>{t('common.save')}</button>
        {editing && <button type="button" style={buttonStyle(false, !ready)} disabled={!ready} onClick={() => { setEditing(null); setForm(EMPTY); }}>{t('common.cancel')}</button>}
      </div>
    </form>
  </section>;
}
