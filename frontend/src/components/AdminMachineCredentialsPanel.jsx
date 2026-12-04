import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../utils/api.js';
import { useStore } from '../store/index.js';
import { appLocale, formatDay } from '../utils/formatDate.js';
import { mailboxRows, providerRows, recipientPages, provisioningError } from '../utils/provisioningResponses.js';
import { settings, buttonStyle } from './provisioningStyles.js';

const scopeLabels = {
  'mailboxes:create': 'admin.managedMailboxes.prepare',
  'mailboxes:status': 'admin.managedMailboxes.refresh',
  'mailboxes:retry': 'admin.managedMailboxes.retry',
  'mailboxes:rotate': 'admin.managedMailboxes.edit',
  'mailboxes:revoke': 'admin.managedMailboxes.revoke',
};
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
function machineData(value) {
  if (!value || typeof value.enabled !== 'boolean' || !strings(value.scopes)
    || !value.scopes.every(scope => scope in scopeLabels)
    || !['password', 'totp', 'totpSetup', 'oidc'].includes(value.reauth)
    || !Array.isArray(value.expiryChoices) || !value.expiryChoices.length
    || !value.expiryChoices.every(day => Number.isSafeInteger(day) && day > 0)
    || (value.reauth === 'oidc' && (!Array.isArray(value.oidc?.providers) || !value.oidc.providers.every(p => typeof p?.slug === 'string' && typeof p.name === 'string')))
    || !Array.isArray(value.clients) || !value.clients.every(client => typeof client?.id === 'string' && typeof client.name === 'string'
      && strings(client.scopes) && Array.isArray(client.targets) && client.targets.every(target => target && typeof target === 'object')
      && strings(client.assignmentIds) && Array.isArray(client.credentials) && client.credentials.every(c => typeof c?.id === 'string' && typeof c.expires_at === 'string'))) throw new Error('machine response');
  return value;
}

export default function AdminMachineCredentialsPanel({ requestConfirmation }) {
  const { t } = useTranslation();
  const userId = useStore(s => s.user?.id), locked = useStore(s => s.isLocked);
  const [data, setData] = useState(null), [options, setOptions] = useState({ users: [], invites: [], providers: [], assignments: [] });
  const [name, setName] = useState(''), [scopes, setScopes] = useState([]), [users, setUsers] = useState([]), [invites, setInvites] = useState([]), [assignments, setAssignments] = useState([]);
  const [provider, setProvider] = useState(''), [subject, setSubject] = useState(''), [days, setDays] = useState(30);
  const [password, setPassword] = useState(''), [totpCode, setTotp] = useState(''), [secret, setSecret] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(true), [loaded, setLoaded] = useState(false), [reload, setReload] = useState(0);
  const alive = useRef(true), generation = useRef(0), readyRef = useRef(false), secretRef = useRef(null), titleRef = useRef(null);
  const ready = loaded && !busy && !locked;
  readyRef.current = ready;
  useEffect(() => {
    alive.current = true; generation.current++;
    // Synchronous subscription also sees lock/unlock transitions React batches
    // into one render. A pre-lock response must never disclose a new secret.
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (state.isLocked !== previous.isLocked || state.user?.id !== previous.user?.id || (previous.showAdmin && !state.showAdmin)) {
        generation.current++; readyRef.current = false;
        setSecret(''); setPassword(''); setTotp(''); setLoaded(false); setReload(n => n + 1);
      }
    });
    return () => { alive.current = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (secret) secretRef.current?.focus();
  }, [secret]);
  useEffect(() => {
    let active = true;
    if (locked) { setBusy(false); return; }
    setBusy(true); setLoaded(false); setError('');
    const checked = async (promise, key) => {
      try { return await promise; }
      catch (cause) { throw Object.assign(new Error(key, { cause }), { status: cause.status, messageKey: key }); }
    };
    Promise.all([
      checked(api.get('/admin/machine-credentials').then(machineData), 'admin.machineCredentials.loadError'),
      checked(recipientPages(api.admin.getUsers, 'users'), 'admin.managedMailboxes.recipientsError'),
      checked(recipientPages(api.admin.getInvites, 'invites'), 'admin.managedMailboxes.recipientsError'),
      checked(api.admin.oidc.getProviders().then(providerRows), 'admin.managedMailboxes.providersError'),
      checked(api.admin.managedMailboxes.list().then(mailboxRows), 'admin.managedMailboxes.inventoryError'),
    ]).then(([next, userList, inviteList, providers, mailboxes]) => {
      if (!active) return;
      setData(next); setLoaded(true);
      setOptions({ users: userList, invites: inviteList.filter(i => !i.used_at && new Date(i.expires_at) > new Date()), providers: providers.filter(p => p.enabled), assignments: mailboxes });
      setDays(previous => next.expiryChoices.includes(previous) ? previous : next.expiryChoices[0]);
    }).catch(err => { if (active) setError(provisioningError(err, err.messageKey || 'admin.machineCredentials.loadError')); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [reload, locked, userId]);
  const refresh = () => { readyRef.current = false; setLoaded(false); setBusy(true); setReload(n => n + 1); };
  const proof = () => ({ password, totpCode });
  const run = async (operation, rethrow = false) => {
    if (!readyRef.current) return;
    const started = generation.current;
    readyRef.current = false; setBusy(true); setError(''); setNotice(''); setSecret('');
    try {
      const result = await operation();
      if (!alive.current || started !== generation.current || useStore.getState().isLocked || useStore.getState().user?.id !== userId) return;
      if (result?.token) setSecret(result.token);
      // The mutation committed. Refresh is a separate read with a separate error.
      setNotice('admin.managedMailboxes.mutationSaved'); refresh();
    } catch (err) {
      const key = provisioningError(err, 'admin.managedMailboxes.mutationError');
      if (alive.current && started === generation.current) { setError(key); setLoaded(false); setBusy(false); }
      if (rethrow) throw new Error(t(key), { cause: err });
    } finally { if (alive.current && started === generation.current) { setPassword(''); setTotp(''); } }
  };
  const selected = e => Array.from(e.target.selectedOptions, o => o.value);
  const create = event => {
    event.preventDefault();
    run(async () => {
      const result = await api.post('/admin/machine-credentials', {
        name, scopes, targets: [...users.map(userId => ({ userId })), ...invites.map(inviteId => ({ inviteId })), ...(provider ? [{ providerId: provider, subject }] : [])],
        assignmentIds: assignments, expiresInDays: days, ...proof(),
      });
      if (alive.current) { setName(''); setScopes([]); setUsers([]); setInvites([]); setAssignments([]); setProvider(''); setSubject(''); }
      return result;
    });
  };
  const confirmRevoke = client => requestConfirmation({
    title: t('admin.machineCredentials.revokeClient'), message: t('admin.machineCredentials.revokeNotice'), confirmLabel: t('admin.apiTokens.revokeButton'),
    onConfirm: () => run(() => api.delete('/admin/machine-credentials/' + client.id), true),
  });
  const policy = () => data.enabled ? requestConfirmation({
    title: t('admin.machineCredentials.disable'), message: t('admin.machineCredentials.disableNotice'), confirmLabel: t('admin.machineCredentials.disable'),
    onConfirm: () => run(() => api.put('/admin/machine-credentials/policy', { enabled: false, ...proof() }), true),
  }) : run(() => api.put('/admin/machine-credentials/policy', { enabled: true, ...proof() }));
  const button = (label, action, disabled = !ready, primary = false) => <button type="button" style={buttonStyle(primary, disabled)} disabled={disabled} onClick={action}>{t(label)}</button>;
  return <section aria-label={t('admin.machineCredentials.title')} aria-busy={busy}>
    <div style={settings.card}>
      <h3 style={settings.title} ref={titleRef} tabIndex={-1}>{t('admin.machineCredentials.title')}</h3>
      <p style={settings.description}>{t('admin.machineCredentials.description')}</p>
      {button('admin.managedMailboxes.refresh', refresh, busy || locked)}
    </div>
    {busy && <p role="status" style={settings.notice}>{t('common.loading')}</p>}
    {notice && <p role="status" style={settings.notice}>{t(notice)}</p>}
    {error && <div role="alert" style={settings.error}><p>{t(error)}</p>{button('common.retry', refresh, busy || locked)}</div>}
    {secret && !locked && <div role="status" tabIndex={-1} ref={secretRef} style={settings.card}>
      <p style={settings.description}>{t('admin.apiTokens.secretWarning')}</p>
      <code style={{ overflowWrap: 'anywhere', display: 'block', marginBottom: 12 }}>{secret}</code>
      {button('common.done', () => { setSecret(''); titleRef.current?.focus(); }, false)}
    </div>}
    {data && <>
      <div style={settings.card}>
        <h4 style={settings.title}>{t(data.enabled ? 'admin.machineCredentials.enabled' : 'admin.machineCredentials.disabled')}</h4>
        <fieldset disabled={!ready} style={{ ...settings.fieldset, display: 'grid', gap: 14 }}>
          {data.reauth === 'password' && <label style={settings.label}>{t('admin.apiTokens.passwordLabel')}<input style={settings.input} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>}
          {(data.reauth === 'totp' || data.oidc?.totpToo) && <label style={settings.label}>{t('admin.apiTokens.totpLabel')}<input style={settings.input} inputMode="numeric" autoComplete="one-time-code" value={totpCode} onChange={e => setTotp(e.target.value)} /></label>}
          {data.reauth === 'totpSetup' && <p style={settings.notice}>{t('admin.apiTokens.totpSetupNotice')}</p>}
          {data.reauth === 'oidc' && <div><p style={settings.description}>{t('admin.apiTokens.reauthOidcHint')}</p>{data.oidc.providers.map(p => <a key={p.slug} style={{ ...settings.secondary, display: 'block', marginBottom: 8 }} aria-disabled={!ready} tabIndex={ready ? 0 : -1} onClick={event => { if (!ready) event.preventDefault(); }} href={`/auth/oidc/${encodeURIComponent(p.slug)}/start?action=reauth`}>{t('admin.apiTokens.reauthOidcButton', { provider: p.name })}</a>)}</div>}
        </fieldset>
        <div style={{ ...settings.actions, marginTop: 14 }}>{button(data.enabled ? 'admin.machineCredentials.disable' : 'admin.machineCredentials.enable', policy, !ready || (!data.enabled && data.reauth === 'totpSetup'), true)}</div>
      </div>
      <form onSubmit={create} style={settings.card}>
        <h4 style={settings.title}>{t('admin.apiTokens.createButton')}</h4>
        <fieldset disabled={!ready} style={{ ...settings.fieldset, display: 'grid', gap: 14 }}>
          <label style={settings.label}>{t('admin.apiTokens.nameLabel')}<input style={settings.input} required maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
          <fieldset style={{ border: '1px solid var(--border)', borderRadius: 7, padding: 12 }}><legend style={settings.label}>{t('admin.apiTokens.scopesLabel')}</legend>
            {data.scopes.map(scope => <label key={scope} style={{ ...settings.label, display: 'flex', gap: 8, padding: '5px 0' }}><input type="checkbox" checked={scopes.includes(scope)} onChange={e => setScopes(old => e.target.checked ? [...old, scope] : old.filter(s => s !== scope))} />{t(scopeLabels[scope])}</label>)}
          </fieldset>
          <p style={settings.description}>{t('admin.machineCredentials.grantsNotice')}</p>
          <div style={settings.grid}>
            <label style={settings.label}>{t('admin.managedMailboxes.existingUser')}<select style={settings.input} multiple value={users} onChange={e => setUsers(selected(e))}>{options.users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}</select></label>
            <label style={settings.label}>{t('admin.managedMailboxes.invitation')}<select style={settings.input} multiple value={invites} onChange={e => setInvites(selected(e))}>{options.invites.map(i => <option key={i.id} value={i.id}>{i.email}</option>)}</select></label>
            <label style={settings.label}>{t('admin.managedMailboxes.federatedIdentity')}<select style={settings.input} value={provider} onChange={e => setProvider(e.target.value)}><option value="">{t('admin.machineCredentials.none')}</option>{options.providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {provider && <label style={settings.label}>{t('admin.managedMailboxes.subject')}<input style={settings.input} required value={subject} onChange={e => setSubject(e.target.value)} /></label>}
            <label style={settings.label}>{t('admin.machineCredentials.existingAssignments')}<select style={settings.input} multiple value={assignments} onChange={e => setAssignments(selected(e))}>{options.assignments.map(m => <option key={m.id} value={m.id}>{m.email_address} — {m.recipient_label} ({m.id})</option>)}</select></label>
            <label style={settings.label}>{t('admin.apiTokens.expiryLabel')}<select style={settings.input} value={days} onChange={e => setDays(Number(e.target.value))}>{data.expiryChoices.map(d => <option key={d} value={d}>{new Intl.NumberFormat(appLocale(), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(d)}</option>)}</select></label>
          </div>
        </fieldset>
        <div style={{ ...settings.actions, marginTop: 16 }}><button type="submit" style={buttonStyle(true, !ready || !data.enabled || data.reauth === 'totpSetup')} disabled={!ready || !data.enabled || data.reauth === 'totpSetup'}>{t('admin.apiTokens.createButton')}</button></div>
      </form>
      <h4 style={settings.title}>{t('admin.machineCredentials.clients')}</h4>
      {data.clients.map(client => <div key={client.id} style={{ ...settings.card, opacity: loaded ? 1 : 0.6 }}>
        <strong style={settings.title}>{client.name}</strong><p style={settings.meta}>{client.id}</p>
        <p style={settings.meta}>{client.scopes.map(s => t(scopeLabels[s])).join(', ')}</p>
        <p style={settings.meta}>{t('admin.machineCredentials.recipientGrants')}: {client.targets.map(target => options.users.find(u => u.id === target.userId)?.username || options.invites.find(i => i.id === target.inviteId)?.email || [target.providerId, target.issuer, target.subject].filter(Boolean).join(' / ') || target.userId || target.inviteId).join(', ')}</p>
        <p style={settings.meta}>{t('admin.machineCredentials.existingAssignments')}: {client.assignmentIds.join(', ')}</p>
        {client.credentials.map(c => <p key={c.id} style={settings.meta}>{c.id} — {t('admin.apiTokens.expiresAt', { date: formatDay(c.expires_at) })} {c.revoked_at && t('admin.managedMailboxes.revoked')}</p>)}
        {!client.revoked_at && <div style={settings.actions}>
          {button('admin.machineCredentials.replace', () => run(() => api.post('/admin/machine-credentials/' + client.id + '/rotate', { expiresInDays: days, ...proof() })), !ready || !data.enabled)}
          {button('admin.machineCredentials.revokeClient', () => confirmRevoke(client))}
        </div>}
        {client.revoked_at && <p style={settings.meta}>{t('admin.managedMailboxes.revoked')}</p>}
      </div>)}
    </>}
  </section>;
}
