import crypto from 'node:crypto';
import { query, withTransaction } from './db.js';
import { deriveKey } from './encryption.js';
import { isUuid } from '../utils/uuid.js';
import { confirmationAllowed, normalizeTokenName } from './apiTokens.js';
import { createManagedMailbox, listManagedMailboxes, retryManagedMailbox, rotateManagedMailbox, revokeManagedMailbox, assignmentError } from './managedMailboxes.js';

export const MACHINE_SCOPES = ['mailboxes:create', 'mailboxes:status', 'mailboxes:retry', 'mailboxes:rotate', 'mailboxes:revoke'];
export const MACHINE_EXPIRIES = [1, 7, 30, 90];
export const machineError = assignmentError;
export const machineHash = token => crypto.createHash('sha256').update(token).digest('hex');
export const machineSecret = () => 'mfam_' + crypto.randomBytes(32).toString('base64url');
export const machineFormat = token => typeof token === 'string' && /^mfam_[A-Za-z0-9_-]{43}$/.test(token);
export function machineCredential(header) {
  if (typeof header !== 'string') return null;
  const match = /^Bearer[ \t]+(.*)$/i.exec(header);
  return match && match[1].trim().startsWith('mfam_') ? match[1].trim() : null;
}
const db = { query };
const safeClient = row => ({ id: row.id, name: row.name, scopes: row.scopes, targets: row.targets, revoked_at: row.revoked_at, created_at: row.created_at });
const safeCredential = row => ({ id: row.id, client_id: row.client_id, created_at: row.created_at, expires_at: row.expires_at, revoked_at: row.revoked_at, last_used_at: row.last_used_at });
export async function machineEnabled(client = db, lock = false) {
  const { rows } = await client.query("SELECT value FROM system_settings WHERE key='admin_machine_api_enabled'" + (lock ? ' FOR SHARE' : ''));
  return rows[0]?.value === 'true';
}
async function lockAdmin(client, userId) {
  const user = (await client.query('SELECT * FROM users WHERE id=$1 FOR SHARE', [userId])).rows[0];
  if (!user?.is_admin) throw machineError('Administrator access required', 403);
  return user;
}
async function confirmStillCurrent(client, confirmed, proof) {
  const settings = (await client.query("SELECT key,value FROM system_settings WHERE key IN ('internal_auth_disabled','mfa_enforcement') ORDER BY key FOR SHARE")).rows;
  const user = await lockAdmin(client, confirmed.id);
  const policy=Object.fromEntries(settings.map(r=>[r.key,r.value]));
  const expected=!user.password_hash||policy.internal_auth_disabled==='true'?'oidc':user.totp_enabled?'totp':policy.mfa_enforcement==='required'?null:'password';
  if (!['password','totp','oidc'].includes(proof.confirmedWith) || proof.confirmedWith!==expected) throw machineError('Fresh confirmation no longer satisfies sign-in policy',409);
  if (user.password_hash !== confirmed.password_hash || user.totp_enabled !== confirmed.totp_enabled || user.totp_secret !== confirmed.totp_secret || !confirmationAllowed(Object.fromEntries(settings.map(r => [r.key,r.value])), proof.confirmedWith)) {
    throw machineError('Sign-in policy or credentials changed; confirm again', 409);
  }
  if (proof.confirmedWith === 'oidc') {
    const p = proof.oidcProvider;
    const provider = (await client.query('SELECT * FROM oidc_providers WHERE id=$1 FOR SHARE', [p?.id])).rows[0];
    const identities = (await client.query('SELECT id FROM user_identities WHERE user_id=$1 AND provider_id=$2 FOR KEY SHARE', [user.id,p?.id])).rows;
    if (!provider?.enabled || provider.issuer_url !== p.issuerUrl || provider.client_id !== p.clientId || !identities.length) throw machineError('Single sign-on changed; confirm again', 409);
  }
  return user;
}
function expiry(days, proof) {
  if (!MACHINE_EXPIRIES.includes(days) || (proof.confirmedWith === 'oidc' && days > 30)) throw machineError('Choose an allowed credential lifetime');
  return new Date(Date.now() + days * 86400000);
}
async function targetsFor(client, targets) {
  if (!Array.isArray(targets) || targets.length > 100) throw machineError('Choose at most 100 explicit recipients');
  const result = [];
  for (const target of targets) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw machineError('Invalid recipient');
    const keys = ['userId','inviteId','providerId'].filter(k => target[k] != null);
    if (keys.length !== 1 || !isUuid(target[keys[0]])) throw machineError('Choose one exact recipient');
    if (target.userId) {
      if (!(await client.query('SELECT id FROM users WHERE id=$1 FOR SHARE',[target.userId])).rows.length) throw machineError('Recipient not found');
      result.push({userId:target.userId});
    } else if (target.inviteId) {
      if (!(await client.query('SELECT id FROM invites WHERE id=$1 AND used_at IS NULL AND expires_at>clock_timestamp() FOR SHARE',[target.inviteId])).rows.length) throw machineError('Unused invitation required');
      result.push({inviteId:target.inviteId});
    } else {
      const p = (await client.query('SELECT issuer_url FROM oidc_providers WHERE id=$1 AND enabled=true FOR SHARE',[target.providerId])).rows[0];
      if (!p || typeof target.subject !== 'string' || !target.subject.trim() || target.subject.length > 500) throw machineError('Exact enabled provider and subject required');
      result.push({providerId:target.providerId,issuer:p.issuer_url,subject:target.subject});
    }
  }
  return result;
}
async function newCredential(client, clientId, days, proof) {
  const token = machineSecret();
  const row = (await client.query('INSERT INTO admin_machine_credentials (client_id,token_hash,expires_at) VALUES ($1,$2,$3) RETURNING *',[clientId,machineHash(token),expiry(days,proof)])).rows[0];
  return { token, credential:safeCredential(row) };
}
export async function listMachineClients() {
  const clients = (await query('SELECT * FROM admin_machine_clients ORDER BY created_at DESC')).rows;
  const credentials = (await query('SELECT id,client_id,created_at,expires_at,revoked_at,last_used_at FROM admin_machine_credentials ORDER BY created_at DESC')).rows;
  const assignments = (await query('SELECT * FROM admin_machine_assignments')).rows;
  return clients.map(c => ({...safeClient(c),credentials:credentials.filter(k => k.client_id===c.id),assignmentIds:assignments.filter(a => a.client_id===c.id).map(a=>a.assignment_id)}));
}
export async function setMachinePolicy(confirmed, proof, enabled) {
  return withTransaction(async client => {
    await client.query("SELECT value FROM system_settings WHERE key='admin_machine_api_enabled' FOR UPDATE");
    if (enabled) await confirmStillCurrent(client,confirmed,proof);
    else await lockAdmin(client,confirmed.id);
    await client.query("UPDATE system_settings SET value=$1 WHERE key='admin_machine_api_enabled'",[enabled?'true':'false']);
  });
}
export async function issueMachineClient(confirmed, proof, input) {
  const {name,error} = normalizeTokenName(input.name);
  if (error) throw machineError(error);
  if (!Array.isArray(input.scopes) || !input.scopes.length || input.scopes.some(s=>!MACHINE_SCOPES.includes(s)) || new Set(input.scopes).size!==input.scopes.length) throw machineError('Choose explicit mailbox permissions');
  const ids=input.assignmentIds ?? [];
  if (!Array.isArray(ids) || ids.length>100 || ids.some(id=>!isUuid(id)) || new Set(ids).size!==ids.length) throw machineError('Choose explicit assignment IDs');
  return withTransaction(async client => {
    if (!(await machineEnabled(client,true))) throw machineError('Machine API is disabled',403);
    await confirmStillCurrent(client,confirmed,proof);
    // Serializes the issuance quota, without retaining a copy of sign-in credentials.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('machine-issuance:' || $1::text))",[confirmed.id]);
    if (Number((await client.query('SELECT count(*) FROM admin_machine_clients WHERE created_by=$1 AND revoked_at IS NULL',[confirmed.id])).rows[0].count)>=20) throw machineError('Revoke an existing client before creating another',409);
    const targets=await targetsFor(client,input.targets);
    if (!targets.length && !ids.length) throw machineError('At least one explicit recipient or assignment is required');
    const c=(await client.query('INSERT INTO admin_machine_clients (name,created_by,scopes,targets) VALUES ($1,$2,$3,$4) RETURNING *',[name,confirmed.id,JSON.stringify(input.scopes),JSON.stringify(targets)])).rows[0];
    for (const id of ids) {
      const prior=(await client.query('SELECT c.id,c.revoked_at FROM admin_machine_clients c JOIN admin_machine_assignments a ON a.client_id=c.id WHERE a.assignment_id=$1 FOR UPDATE OF c',[id])).rows[0];
      if (prior && !prior.revoked_at) throw machineError('Assignment is already granted to an active client',409);
      if (!(await client.query('SELECT id FROM managed_mailboxes WHERE id=$1 FOR UPDATE',[id])).rows.length) throw machineError('Assignment not found',404);
      const granted=await client.query(`INSERT INTO admin_machine_assignments (assignment_id,client_id) VALUES ($1,$2)
        ON CONFLICT (assignment_id) DO UPDATE SET client_id=EXCLUDED.client_id
        WHERE admin_machine_assignments.client_id=$3 RETURNING assignment_id`,[id,c.id,prior?.id??null]);
      if (!granted.rows.length) throw machineError('Assignment grant changed; review and retry',409);
    }
    return {...await newCredential(client,c.id,input.expiresInDays,proof),client:safeClient(c)};
  });
}
export async function replaceMachineCredential(confirmed, proof, clientId, days) {
  return withTransaction(async client => {
    if (!(await machineEnabled(client,true))) throw machineError('Machine API is disabled',403);
    await confirmStillCurrent(client,confirmed,proof);
    const c=(await client.query('SELECT * FROM admin_machine_clients WHERE id=$1 AND revoked_at IS NULL FOR UPDATE',[clientId])).rows[0];
    if (!c) throw machineError('Active client not found',404);
    await lockAdmin(client,c.created_by);
    await client.query('UPDATE admin_machine_credentials SET revoked_at=COALESCE(revoked_at,now()) WHERE client_id=$1',[c.id]);
    return {...await newCredential(client,c.id,days,proof),client:safeClient(c)};
  });
}
export async function revokeMachineClient(adminId, id) {
  return withTransaction(async client=>{
    await machineEnabled(client,true);await lockAdmin(client,adminId);
    await client.query('UPDATE admin_machine_clients SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1',[id]);
    await client.query('UPDATE admin_machine_credentials SET revoked_at=COALESCE(revoked_at,now()) WHERE client_id=$1',[id]);
  });
}
export async function lookupMachineCredential(token) {
  if (!(await machineEnabled())) return null;
  return (await query(`SELECT k.id,k.client_id FROM admin_machine_credentials k JOIN admin_machine_clients c ON c.id=k.client_id
    JOIN users u ON u.id=c.created_by WHERE k.token_hash=$1 AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp()
    AND c.revoked_at IS NULL AND u.is_admin=true`,[machineHash(token)])).rows[0]||null;
}
async function lockMachine(client, identity, scope) {
  if (!(await machineEnabled(client,true))) throw machineError('Invalid or expired machine credential',401);
  const owner=(await client.query('SELECT created_by FROM admin_machine_clients WHERE id=$1',[identity.client_id])).rows[0];
  if (!owner) throw machineError('Invalid or expired machine credential',401);
  await lockAdmin(client,owner.created_by);
  const c=(await client.query('SELECT * FROM admin_machine_clients WHERE id=$1 AND revoked_at IS NULL FOR UPDATE',[identity.client_id])).rows[0];
  const k=(await client.query('SELECT id FROM admin_machine_credentials WHERE id=$1 AND client_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE',[identity.id,identity.client_id])).rows[0];
  if (!c || !k) throw machineError('Invalid or expired machine credential',401);
  if (!c.scopes.includes(scope)) throw machineError('Machine permission denied',403);
  return c;
}
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value==='object' ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])) : value;
export function requestFingerprint(operation, body) {
  const key=deriveKey('admin-machine-request');
  if (!key) throw machineError('Credential encryption must be configured',503);
  return crypto.createHmac('sha256',key).update(JSON.stringify([operation,canonical(body)])).digest('hex');
}
const statusOf = row => ({id:row.id,email_address:row.email_address,status:row.status,account_id:row.account_id,connection_status:row.connection_status,last_error:row.last_error});
export async function machineOperation(identity, route, id, requestId, body = {}, ip = null) {
  const operation=route.scope+':'+(id||'new');
  if (route.method!=='GET' && (typeof requestId!=='string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(requestId))) throw machineError('An Idempotency-Key of 1–100 ASCII identifier characters is required');
  return withTransaction(async client=>{
    const c=await lockMachine(client,identity,route.scope);
    const fingerprint=route.method==='GET'?null:requestFingerprint(operation,body);
    if (fingerprint) {
      const old=(await client.query('SELECT * FROM admin_machine_requests WHERE client_id=$1 AND request_id=$2',[c.id,requestId])).rows[0];
      if (old) {
        if (old.operation!==operation || old.request_hash!==fingerprint) throw machineError('Idempotency key conflicts with an earlier operation',409);
        await client.query('UPDATE admin_machine_credentials SET last_used_at=now() WHERE id=$1',[identity.id]);
        await client.query('INSERT INTO auth_events (event_type,actor_username,ip,success) VALUES ($1,$2,$3,true)',['machine_request_replayed','machine:'+c.id+':'+identity.id,ip]);
        return old.response;
      }
      if (Number((await client.query('SELECT count(*) FROM admin_machine_requests WHERE client_id=$1',[c.id])).rows[0].count)>=10000) throw machineError('Client request receipt limit reached; administrator review required',409);
    }
    let assignmentId=id,effects=[];
    if (route.scope==='mailboxes:create') {
      const target=body.target;
      const allowed=c.targets.some(t=> target && (t.userId ? target.userId===t.userId && !target.inviteId && !target.providerId : t.inviteId ? target.inviteId===t.inviteId && !target.userId && !target.providerId : target.providerId===t.providerId && target.subject===t.subject && !target.userId && !target.inviteId));
      if (!allowed) throw machineError('Recipient is outside this client grant',403);
      if (target.providerId) {
        const current=(await client.query('SELECT issuer_url FROM oidc_providers WHERE id=$1 AND enabled=true FOR SHARE',[target.providerId])).rows[0];
        if (!c.targets.some(t=>t.providerId===target.providerId&&t.subject===target.subject&&t.issuer===current?.issuer_url)) throw machineError('Provider identity changed; administrator review required',403);
      }
      assignmentId=(await createManagedMailbox(null,target,body.configuration,client)).id;
      await client.query('INSERT INTO admin_machine_assignments (assignment_id,client_id) VALUES ($1,$2)',[assignmentId,c.id]);
      // Existing explicitly approved users may be assigned immediately, as in the admin UI.
      // Pending invitation/OIDC targets remain pending until completed normal authentication.
      await retryManagedMailbox(assignmentId,client);
    } else {
      if (!(await client.query('SELECT assignment_id FROM admin_machine_assignments WHERE assignment_id=$1 AND client_id=$2',[id,c.id])).rows.length) throw machineError('Assignment not found',404);
      if (route.scope==='mailboxes:retry') await retryManagedMailbox(id,client);
      if (route.scope==='mailboxes:rotate') {await rotateManagedMailbox(id,body.configuration,client);await retryManagedMailbox(id,client);}
      if (route.scope==='mailboxes:revoke') {
        if (body.deleteCachedMail!==true) throw machineError('Confirm deletion of local cached mail');
        effects=(await revokeManagedMailbox(id,client)).map(a=>({kind:'disconnect',accountId:a.id,userId:a.user_id}));
      }
    }
    const row=(await listManagedMailboxes(client,assignmentId)).find(m=>m.id===assignmentId);
    if (!row) throw machineError('Assignment not found',404);
    if (row.account_id && route.method!=='GET') effects.push({kind:'restart',accountId:row.account_id,userId:row.user_id});
    const result={result:statusOf(row),effects};
    if (fingerprint) await client.query('INSERT INTO admin_machine_requests (client_id,request_id,operation,request_hash,response) VALUES ($1,$2,$3,$4,$5)',[c.id,requestId,operation,fingerprint,result]);
    await client.query('UPDATE admin_machine_credentials SET last_used_at=now() WHERE id=$1',[identity.id]);
    await client.query('INSERT INTO auth_events (event_type,actor_username,ip,success) VALUES ($1,$2,$3,true)',['machine_'+route.scope.replace('mailboxes:','mailbox_'),'machine:'+c.id+':'+identity.id,ip]);
    return result;
  });
}
