import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../utils/api.js';
import { useStore } from '../store/index.js';
import { formatDay } from '../utils/formatDate.js';
const style={width:'100%',padding:8,border:'1px solid var(--border)',borderRadius:6,background:'var(--bg-secondary)',color:'var(--text-primary)'};
const scopeLabels={'mailboxes:create':'admin.managedMailboxes.prepare','mailboxes:status':'admin.managedMailboxes.refresh','mailboxes:retry':'admin.managedMailboxes.retry','mailboxes:rotate':'admin.managedMailboxes.edit','mailboxes:revoke':'admin.managedMailboxes.revoke'};
async function pages(fetchPage,key) {
  let result=[],page;
  do {page=await fetchPage({limit:200,offset:result.length});result=result.concat(page[key]);} while(page[key].length&&result.length<page.total);
  return result;
}
export default function AdminMachineCredentialsPanel({requestConfirmation}) {
  const {t}=useTranslation();
  const userId=useStore(s=>s.user?.id),locked=useStore(s=>s.isLocked);
  const [data,setData]=useState(null),[options,setOptions]=useState({users:[],invites:[],providers:[],assignments:[]});
  const [name,setName]=useState(''),[scopes,setScopes]=useState([]),[users,setUsers]=useState([]),[invites,setInvites]=useState([]),[assignments,setAssignments]=useState([]);
  const [provider,setProvider]=useState(''),[subject,setSubject]=useState(''),[days,setDays]=useState(30);
  const [password,setPassword]=useState(''),[totpCode,setTotp]=useState(''),[secret,setSecret]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(true);
  const alive=useRef(true),generation=useRef(0);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{generation.current++;setSecret('');setPassword('');setTotp('');},[locked,userId]);
  const load=async()=>{
    const [next,userList,inviteList,providers,mailboxes]=await Promise.all([api.get('/admin/machine-credentials'),pages(api.admin.getUsers,'users'),pages(api.admin.getInvites,'invites'),api.admin.oidc.getProviders(),api.admin.managedMailboxes.list()]);
    if(alive.current){setData(next);setOptions({users:userList,invites:inviteList.filter(i=>!i.used_at&&new Date(i.expires_at)>new Date()),providers:providers.filter(p=>p.enabled),assignments:mailboxes});}
  };
  useEffect(()=>{load().catch(e=>setError(e.message)).finally(()=>setBusy(false));},[]);
  const proof=()=>({password,totpCode});
  const run=async(operation,rethrow=false)=>{
    const started=generation.current;
    setBusy(true);setError('');setSecret('');
    try {const result=await operation();if(alive.current&&started===generation.current&&result?.token&&!useStore.getState().isLocked&&useStore.getState().user?.id===userId)setSecret(result.token);await load();}
    catch(e){if(alive.current)setError(e.message);if(rethrow)throw e;}
    finally{if(alive.current){setPassword('');setTotp('');setBusy(false);}}
  };
  const selected=e=>Array.from(e.target.selectedOptions,o=>o.value);
  const create=event=>{
    event.preventDefault();
    run(()=>api.post('/admin/machine-credentials',{name,scopes,targets:[...users.map(userId=>({userId})),...invites.map(inviteId=>({inviteId})),...(provider?[{providerId:provider,subject}]:[])],assignmentIds:assignments,expiresInDays:days,...proof()}));
  };
  const confirmRevoke=client=>requestConfirmation({title:t('admin.machineCredentials.revokeClient'),message:t('admin.machineCredentials.revokeNotice'),confirmLabel:t('admin.apiTokens.revokeButton'),onConfirm:()=>run(()=>api.delete('/admin/machine-credentials/'+client.id),true)});
  return <section aria-label={t('admin.machineCredentials.title')}>
    <h3>{t('admin.machineCredentials.title')}</h3><p>{t('admin.machineCredentials.description')}</p>
    {error&&<p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={()=>run(async()=>{})}>{t('admin.managedMailboxes.refresh')}</button>
    {secret&&<div role="status"><p>{t('admin.apiTokens.secretWarning')}</p><code style={{overflowWrap:'anywhere',display:'block'}}>{secret}</code><button type="button" onClick={()=>setSecret('')}>{t('common.done')}</button></div>}
    {data&&<>
      <p>{data.enabled?t('admin.machineCredentials.enabled'):t('admin.machineCredentials.disabled')}</p>
      <div style={{display:'grid',gap:10}}>
        {data.reauth==='password'&&<label>{t('admin.apiTokens.passwordLabel')}<input style={style} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>}
        {(data.reauth==='totp'||data.oidc?.totpToo)&&<label>{t('admin.apiTokens.totpLabel')}<input style={style} inputMode="numeric" autoComplete="one-time-code" value={totpCode} onChange={e=>setTotp(e.target.value)}/></label>}
        {data.reauth==='totpSetup'&&<p>{t('admin.apiTokens.totpSetupNotice')}</p>}
        {data.reauth==='oidc'&&<div><p>{t('admin.apiTokens.reauthOidcHint')}</p>{data.oidc?.providers.map(p=><a key={p.slug} style={{display:'block'}} href={`/auth/oidc/${p.slug}/start?action=reauth`}>{t('admin.apiTokens.reauthOidcButton',{provider:p.name})}</a>)}</div>}
        <button type="button" disabled={busy||(!data.enabled&&data.reauth==='totpSetup')} onClick={()=>run(()=>api.put('/admin/machine-credentials/policy',{enabled:!data.enabled,...proof()}))}>{data.enabled?t('admin.machineCredentials.disable'):t('admin.machineCredentials.enable')}</button>
        <form onSubmit={create} style={{display:'grid',gap:10}}>
          <label>{t('admin.apiTokens.nameLabel')}<input style={style} required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>
          <fieldset><legend>{t('admin.apiTokens.scopesLabel')}</legend>{data.scopes.map(scope=><label key={scope} style={{display:'block'}}><input type="checkbox" checked={scopes.includes(scope)} onChange={e=>setScopes(old=>e.target.checked?[...old,scope]:old.filter(s=>s!==scope))}/>{t(scopeLabels[scope])}</label>)}</fieldset>
          <p>{t('admin.machineCredentials.grantsNotice')}</p>
          <label>{t('admin.managedMailboxes.existingUser')}<select style={style} multiple value={users} onChange={e=>setUsers(selected(e))}>{options.users.map(u=><option key={u.id} value={u.id}>{u.username}</option>)}</select></label>
          <label>{t('admin.managedMailboxes.invitation')}<select style={style} multiple value={invites} onChange={e=>setInvites(selected(e))}>{options.invites.map(i=><option key={i.id} value={i.id}>{i.email}</option>)}</select></label>
          <label>{t('admin.managedMailboxes.federatedIdentity')}<select style={style} value={provider} onChange={e=>setProvider(e.target.value)}><option value="">{t('admin.machineCredentials.none')}</option>{options.providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {provider&&<label>{t('admin.managedMailboxes.subject')}<input style={style} required value={subject} onChange={e=>setSubject(e.target.value)}/></label>}
          <label>{t('admin.machineCredentials.existingAssignments')}<select style={style} multiple value={assignments} onChange={e=>setAssignments(selected(e))}>{options.assignments.map(m=><option key={m.id} value={m.id}>{m.email_address} — {m.recipient_label} ({m.id})</option>)}</select></label>
          <label>{t('admin.apiTokens.expiryLabel')}<select style={style} value={days} onChange={e=>setDays(Number(e.target.value))}>{data.expiryChoices.map(d=><option key={d} value={d}>{new Intl.NumberFormat(undefined,{style:'unit',unit:'day',unitDisplay:'long'}).format(d)}</option>)}</select></label>
          <button type="submit" disabled={busy||!data.enabled||data.reauth==='totpSetup'}>{t('admin.apiTokens.createButton')}</button>
        </form>
      </div>
      <h4>{t('admin.machineCredentials.clients')}</h4>
      {data.clients.map(client=><div key={client.id} style={{border:'1px solid var(--border)',padding:12,marginBottom:10,overflowWrap:'anywhere'}}>
        <strong>{client.name}</strong> — {client.id}<p>{client.scopes.map(s=>t(scopeLabels[s])).join(', ')}</p>
        <p>{t('admin.machineCredentials.recipientGrants')}: {client.targets.map(target=>options.users.find(u=>u.id===target.userId)?.username||options.invites.find(i=>i.id===target.inviteId)?.email||[target.providerId,target.issuer,target.subject].filter(Boolean).join(' / ')||target.userId||target.inviteId).join(', ')}</p>
        <p>{t('admin.machineCredentials.existingAssignments')}: {client.assignmentIds.join(', ')}</p>
        {client.credentials.map(c=><p key={c.id}>{c.id} — {t('admin.apiTokens.expiresAt',{date:formatDay(c.expires_at)})} {c.revoked_at&&t('admin.managedMailboxes.revoked')}</p>)}
        {!client.revoked_at&&<><button type="button" disabled={busy||!data.enabled} onClick={()=>run(()=>api.post('/admin/machine-credentials/'+client.id+'/rotate',{expiresInDays:days,...proof()}))}>{t('admin.machineCredentials.replace')}</button><button type="button" disabled={busy} onClick={()=>confirmRevoke(client)}>{t('admin.machineCredentials.revokeClient')}</button></>}
        {client.revoked_at&&<p>{t('admin.managedMailboxes.revoked')}</p>}
      </div>)}
    </>}
  </section>;
}
