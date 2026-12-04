import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomBytes} from 'node:crypto';
import {promises as dns} from 'node:dns';
import pg from 'pg';
import express from 'express';
import bcrypt from 'bcryptjs';
import {authenticator} from 'otplib';
import {Readable,Writable} from 'node:stream';
import {gunzipSync} from 'node:zlib';
const h=vi.hoisted(()=>({pool:null,engine:{disconnectAccount:vi.fn(async()=>{}),clearConnectCooldown:vi.fn(),connectAccount:vi.fn(async()=>true),broadcast:vi.fn()},sessions:0}));
vi.mock('./db.js',()=>({pool:{query:(...a)=>h.pool.query(...a),connect:(...a)=>h.pool.connect(...a)},query:(...a)=>h.pool.query(...a),withTransaction:async fn=>{const c=await h.pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}}));
vi.mock('../index.js',()=>({imapManager:h.engine}));
import {recordOidcConfirmation} from './oidcConfirmation.js';
import {runMigrations} from './migrations.js';
import {issueMachineClient,machineOperation,MACHINE_SCOPES,setMachinePolicy,replaceMachineCredential,revokeMachineClient,lookupMachineCredential} from './adminMachineCredentials.js';
import {matchAdminMachineRoute} from './adminMachineAllowlist.js';
import {mountApiAuth} from '../middleware/apiChain.js';
import credentialRoutes from '../routes/adminMachineCredentials.js';
import {createManagedMailbox,attachManagedMailboxes} from './managedMailboxes.js';
import {encrypt,decrypt} from './encryption.js';
import {writeBackup,restoreBackup} from './backup.js';
const URL=process.env.MAILFLOW_TEST_DATABASE_URL;
const config={name:'Individual',email_address:'assigned@example.test',imap_host:'imap.example.test',imap_port:993,smtp_host:'smtp.example.test',smtp_port:587,smtp_tls:'STARTTLS',auth_user:'assigned@example.test',auth_pass:'private-imap-password',smtp_auth_pass:'private-smtp-password'};
const nativeFetch=globalThis.fetch;
const basePath='/api/machine/v1/managed-mailboxes';
describe.skipIf(!URL)('Machine provisioning on PostgreSQL and the production auth chain',()=>{
 let admin,actor,owner,other,user,server,base,invite,provider;
 const database='mailflow_machine_'+randomBytes(4).toString('hex');
 beforeAll(async()=>{
  vi.stubEnv('ENCRYPTION_KEY','cd'.repeat(32));vi.stubEnv('ALLOW_PRIVATE_IMAP_HOSTS','false');
  vi.spyOn(dns,'lookup').mockResolvedValue([{address:'93.184.216.34',family:4}]);
  admin=new pg.Client({connectionString:URL});await admin.connect();await admin.query('CREATE DATABASE '+database);
  const url=new globalThis.URL(URL);url.pathname='/'+database;h.pool=new pg.Pool({connectionString:url.toString()});
  await runMigrations();await runMigrations();
  const app=express();app.set('imapManager',h.engine);
  mountApiAuth(app,(req,_res,next)=>{h.sessions++;req.session={userId:req.get('x-user'),username:'admin',locked:req.get('x-locked')==='yes',...(h.confirmation?{oidcConfirmation:{...h.confirmation}}:{}),cookie:{},destroy:cb=>cb(),save:cb=>cb()};next();});
  app.use('/api/admin/machine-credentials',credentialRoutes);
  app.get('/api/accounts',(req,res)=>res.json({browser:req.session?.userId??null}));
  app.use((err,_req,res,next)=>{void err;void next;res.status(500).json({error:'Test application error'});});
  await new Promise(r=>{server=app.listen(0,'127.0.0.1',r);});base='http://127.0.0.1:'+server.address().port;
 });
 afterAll(async()=>{if(server)await new Promise(r=>server.close(r));await h.pool?.end();await admin?.query('DROP DATABASE IF EXISTS '+database);await admin?.end();vi.restoreAllMocks();vi.unstubAllEnvs();});
 beforeEach(async()=>{
  await h.pool.query('TRUNCATE users CASCADE');await h.pool.query('DELETE FROM oidc_providers');await h.pool.query('DELETE FROM system_settings');
  await h.pool.query("INSERT INTO system_settings(key,value) VALUES ('admin_machine_api_enabled','false'),('mfa_enforcement','off'),('internal_auth_disabled','false')");
  [actor,owner,other]=(await h.pool.query("INSERT INTO users(username,is_admin,password_hash) VALUES ('admin',true,$1),('owner',false,NULL),('other',false,NULL) RETURNING id",[bcrypt.hashSync('test-password',4)])).rows.map(r=>r.id);
  user=(await h.pool.query('SELECT * FROM users WHERE id=$1',[actor])).rows[0];
  invite=(await h.pool.query("INSERT INTO invites(email,token,created_by,expires_at) VALUES ('invited@example.test','synthetic-invite',$1,now()+interval '1 hour') RETURNING *",[actor])).rows[0];
  provider=(await h.pool.query("INSERT INTO oidc_providers(name,slug,issuer_url,client_id,client_secret) VALUES ('Example','example','https://id.example.test','client','secret') RETURNING *")).rows[0];
  h.sessions=0;h.confirmation=null;vi.clearAllMocks();
 });
 const proof={confirmedWith:'password'};
 const enable=()=>setMachinePolicy(user,proof,true);
 const issue=async(extra={})=>{await enable();return issueMachineClient(user,proof,{name:'Provisioner',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7,...extra});};
 const identity=c=>({id:c.credential.id,client_id:c.client.id});
 const route=(scope,id)=>matchAdminMachineRoute(scope==='status'?'GET':'POST',basePath+(id?'/'+id+(scope==='status'?'':'/'+scope):''));
 const op=(c,scope,id,key='request-1',body={})=>machineOperation(identity(c),route(scope,id),id,key,body);
 const create=(c,key='request-1',configuration=config,target={userId:owner})=>op(c,'create',null,key,{target,configuration});
 const request=(path,token,method='GET',body,headers={})=>nativeFetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 it('migrates default-off and preserves personal account schema',async()=>{
  expect((await h.pool.query("SELECT value FROM system_settings WHERE key='admin_machine_api_enabled'")).rows[0].value).toBe('false');
  expect((await h.pool.query("SELECT version FROM schema_migrations WHERE version='0083_admin_machine_credentials'")).rows).toHaveLength(1);
  await expect(issueMachineClient(user,proof,{name:'Client',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7})).rejects.toMatchObject({status:403});
 });
 it('requires administrator session, CSRF and fresh password confirmation for issuance and policy enable',async()=>{
  const path='/api/admin/machine-credentials';
  expect((await request(path,null,'POST',{}, {'x-user':actor})).status).toBe(403);
  expect((await request(path,null,'POST',{}, {'x-user':owner,'X-Requested-With':'MailFlow'})).status).toBe(403);
  expect((await request(path+'/policy',null,'PUT',{enabled:true,password:'wrong'},{'x-user':actor,'X-Requested-With':'MailFlow'})).status).toBe(400);
  const enabled=await request(path+'/policy',null,'PUT',{enabled:true,password:'test-password'},{'x-user':actor,'X-Requested-With':'MailFlow'});expect(enabled.status).toBe(200);
  expect((await request(path,null,'POST',{name:'Client',scopes:['mailboxes:create'],targets:[{userId:owner}],expiresInDays:7,password:'test-password'},{'x-user':actor,'X-Requested-With':'MailFlow'})).status).toBe(201);
  expect((await request(path,null,'GET',undefined,{'x-user':actor,'x-locked':'yes'})).status).toBe(423);
 });
 it('stores only credential hashes and redacts all status/list responses and audit records',async()=>{
  const c=await issue();const rows=await h.pool.query('SELECT token_hash FROM admin_machine_credentials');expect(rows.rows[0].token_hash).not.toContain(c.token);expect(rows.rows[0].token_hash).toHaveLength(64);
  const made=await create(c);const status=await op(c,'status',made.result.id);
  const list=await request('/api/admin/machine-credentials',null,'GET',undefined,{'x-user':actor});
  const response=JSON.stringify([made,status,await list.json(),(await h.pool.query('SELECT * FROM auth_events')).rows,(await h.pool.query('SELECT * FROM admin_machine_requests')).rows]);
  for(const secret of [c.token,config.auth_pass,config.smtp_auth_pass,'enc:v1:'])expect(response).not.toContain(secret);
 });
 it('uses no browser session or cookie fallback and denies unrelated and personal-token routes',async()=>{
  const c=await issue();h.sessions=0;
  const response=await request(basePath,c.token,'POST',{target:{userId:owner},configuration:config},{'Idempotency-Key':'http-create','x-user':actor});expect(response.status).toBe(201);expect(response.headers.get('set-cookie')).toBeNull();expect(h.sessions).toBe(0);
  expect((await request('/api/accounts',c.token,'GET',undefined,{'x-user':actor})).status).toBe(403);
  expect((await request('/api/admin/machine-credentials',c.token,'GET',undefined,{'x-user':actor})).status).toBe(403);
  expect((await request(basePath,'mfam_bad','POST',{}, {'x-user':actor})).status).toBe(401);
  expect((await request(basePath,'mfat_'+'a'.repeat(43),'POST',{}, {'x-user':actor})).status).toBe(401);
  expect((await request(basePath,null,'POST',{}, {'x-user':actor})).status).toBe(401);expect(h.sessions).toBe(0);
  expect((await request('/api/accounts','proxy-jwt','GET',undefined,{'x-user':owner})).status).toBe(200);expect(h.sessions).toBe(1);
 });
 it('enforces exact route spelling and the 64 KB parser limit before session handling',async()=>{
  const c=await issue();
  for(const suffix of ['/', '//', '/not-an-id/revoke'])expect((await request(basePath+suffix,c.token,'POST',{})).status).toBe(403);
  expect((await request(basePath,c.token,'POST',{data:'x'.repeat(70000)},{'Idempotency-Key':'large'})).status).toBe(413);
  expect(h.sessions).toBe(0);
 });
 it('enforces per-client scope and explicit recipient/assignment grants',async()=>{
  const a=await issue(),b=await issue({name:'Other client',targets:[{userId:other}]});
  await expect(create(a,'wrong',config,{userId:other})).rejects.toMatchObject({status:403});
  const made=await create(a);await expect(op(b,'status',made.result.id)).rejects.toMatchObject({status:404});
  const read=await issue({name:'Read only',scopes:['mailboxes:status'],targets:[{userId:owner}]});
  await expect(create(read,'no-scope')).rejects.toMatchObject({status:403});
 });
 it('does not attach other eligible assignments during an authorized retry/create',async()=>{
  const unrelated=await createManagedMailbox(actor,{userId:owner},{...config,email_address:'other-assignment@example.test'});
  const c=await issue();await create(c);
  expect((await h.pool.query('SELECT managed_mailbox_id FROM email_accounts')).rows).not.toContainEqual({managed_mailbox_id:unrelated.id});
 });
 it('makes duplicate/concurrent creation idempotent and rejects changed secrets or operations under the same key',async()=>{
  const c=await issue();const [a,b]=await Promise.all([create(c),create(c)]);expect(a).toEqual(b);expect((await h.pool.query('SELECT id FROM email_accounts')).rows).toHaveLength(1);
  await expect(create(c,'request-1',{...config,auth_pass:'different'})).rejects.toMatchObject({status:409});
  await expect(op(c,'retry',a.result.id,'request-1',{})).rejects.toMatchObject({status:409});
 });
 it('keeps idempotency across replacement credentials and rejects the old secret',async()=>{
  const c=await issue();const made=await create(c);
  const replacement=await replaceMachineCredential(user,proof,c.client.id,7);
  expect(await lookupMachineCredential(c.token)).toBeNull();expect(await create(replacement)).toEqual(made);
 });
 it('rotates managed credentials in place, omits old passwords from status and preserves personal mail',async()=>{
  const c=await issue();const made=await create(c);const id=made.result.id,accountId=made.result.account_id;
  await h.pool.query("INSERT INTO email_accounts(user_id,name,email_address) VALUES ($1,'Personal','personal@example.test')",[owner]);
  const body={configuration:{...config,auth_pass:'rotated-password'}};
  await op(c,'rotate',id,'rotate-1',body);await op(c,'rotate',id,'rotate-1',body);
  expect(decrypt((await h.pool.query('SELECT auth_pass FROM email_accounts WHERE id=$1',[accountId])).rows[0].auth_pass)).toBe('rotated-password');
  expect((await h.pool.query('SELECT id FROM email_accounts')).rows).toHaveLength(2);
 });
 it('requires explicit cached-mail deletion, revokes only the assigned account and never resurrects it on replay',async()=>{
  const c=await issue();const a=await create(c),id=a.result.id;
  await h.pool.query("INSERT INTO messages(account_id,uid,folder,subject) VALUES ($1,1,'INBOX','Cached')",[a.result.account_id]);
  await h.pool.query("INSERT INTO scheduled_messages(user_id,account_id,client_key,send_at,due_at) VALUES ($1,$2,gen_random_uuid(),now()+interval '1 day',now()+interval '1 day')",[owner,a.result.account_id]);
  await h.pool.query("INSERT INTO email_accounts(user_id,name,email_address) VALUES ($1,'Personal','personal@example.test')",[owner]);
  await expect(op(c,'revoke',id,'revoke-1',{})).rejects.toMatchObject({status:400});
  const revoked=await op(c,'revoke',id,'revoke-1',{deleteCachedMail:true});expect(revoked.result.status).toBe('revoked');expect((await h.pool.query('SELECT id FROM scheduled_messages')).rows).toHaveLength(0);
  expect((await h.pool.query('SELECT id FROM messages')).rows).toHaveLength(0);expect((await h.pool.query('SELECT email_address FROM email_accounts')).rows).toEqual([{email_address:'personal@example.test'}]);
  await create(c);expect((await h.pool.query('SELECT email_address FROM email_accounts')).rows).toHaveLength(1);
  expect((await h.pool.query('SELECT configuration FROM managed_mailboxes WHERE id=$1',[id])).rows[0].configuration).toBeNull();
 });
 it('refuses expired/revoked credentials and API disable cannot be undone by reenabling',async()=>{
  const c=await issue();await h.pool.query("UPDATE admin_machine_credentials SET expires_at=now()-interval '1 second' WHERE id=$1",[c.credential.id]);
  await expect(create(c)).rejects.toMatchObject({status:401});
  const second=await issue();await setMachinePolicy(user,{},false);await enable();await expect(create(second)).rejects.toMatchObject({status:401});
 });
 it('permanently revokes clients after administrator demotion',async()=>{
  const c=await issue();await h.pool.query('UPDATE users SET is_admin=false WHERE id=$1',[actor]);await h.pool.query('UPDATE users SET is_admin=true WHERE id=$1',[actor]);
  expect(await lookupMachineCredential(c.token)).toBeNull();await expect(create(c)).rejects.toMatchObject({status:401});
 });
 it('rechecks confirmation and policy after password/role/policy changes',async()=>{
  await enable();await h.pool.query("UPDATE users SET password_hash='changed' WHERE id=$1",[actor]);
  await expect(issueMachineClient(user,proof,{name:'Client',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7})).rejects.toMatchObject({status:409});
  await h.pool.query('UPDATE users SET password_hash=$1 WHERE id=$2',[user.password_hash,actor]);await h.pool.query("UPDATE system_settings SET value='required' WHERE key='mfa_enforcement'");
  await expect(issueMachineClient(user,proof,{name:'Client',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7})).rejects.toMatchObject({status:409});
 });
 it('requires current TOTP confirmation for an administrator using MFA',async()=>{
  const secret=authenticator.generateSecret();await h.pool.query('UPDATE users SET totp_enabled=true,totp_secret=$1 WHERE id=$2',[encrypt(secret),actor]);
  await h.pool.query("UPDATE system_settings SET value='true' WHERE key='admin_machine_api_enabled'");
  const body={name:'MFA client',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7,password:'test-password'};
  const headers={'x-user':actor,'X-Requested-With':'MailFlow'};
  expect((await request('/api/admin/machine-credentials',null,'POST',body,headers)).status).toBe(400);
  expect((await request('/api/admin/machine-credentials',null,'POST',{...body,totpCode:authenticator.generate(secret)},headers)).status).toBe(201);
 });
 it('keeps invitation and stable OIDC assignments pending without inferring authentication',async()=>{
  const c=await issue({targets:[{inviteId:invite.id},{providerId:provider.id,subject:'approved-subject'}]});
  const pending=await create(c,'invite',config,{inviteId:invite.id});expect(pending.result.status).toBe('pending');
  await h.pool.query('UPDATE invites SET used_by=$1,used_at=now() WHERE id=$2',[owner,invite.id]);
  expect((await op(c,'retry',pending.result.id,'retry-pending')).result.status).toBe('pending');
  const federated=await create(c,'oidc',{...config,email_address:'oidc@example.test'},{providerId:provider.id,subject:'approved-subject'});expect(federated.result.status).toBe('pending');
  await h.pool.query("UPDATE oidc_providers SET issuer_url='https://changed.example.test' WHERE id=$1",[provider.id]);
  await expect(create(c,'issuer-change',{...config,email_address:'later@example.test'},{providerId:provider.id,subject:'approved-subject'})).rejects.toMatchObject({status:403});
 });
 it('consumes fresh SSO confirmation once and bounds its credential lifetime',async()=>{
  await enable();await h.pool.query('UPDATE users SET password_hash=NULL WHERE id=$1',[actor]);
  await h.pool.query("INSERT INTO user_identities(user_id,provider_id,issuer,subject) VALUES ($1,$2,'https://id.example.test','admin-subject')",[actor,provider.id]);
  const session={};recordOidcConfirmation(session,actor,provider);h.confirmation=session.oidcConfirmation;
  const body={name:'SSO client',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:30},headers={'x-user':actor,'X-Requested-With':'MailFlow'};
  const first=await request('/api/admin/machine-credentials',null,'POST',body,headers);expect(first.status).toBe(201);
  expect((await request('/api/admin/machine-credentials',null,'POST',body,headers)).status).toBe(400);
  recordOidcConfirmation(session,actor,provider);h.confirmation=session.oidcConfirmation;
  expect((await request('/api/admin/machine-credentials',null,'POST',{...body,expiresInDays:90},headers)).status).toBe(400);
  expect((await h.pool.query('SELECT id FROM admin_machine_credentials')).rows).toHaveLength(1);
 });
 it('replays a committed mutation after a connection effect fails without duplicating its mailbox',async()=>{
  const c=await issue(),body={target:{userId:owner},configuration:config},headers={'Idempotency-Key':'lost-response'};
  h.engine.disconnectAccount.mockRejectedValueOnce(new Error('Synthetic connection effect failure'));
  expect((await request(basePath,c.token,'POST',body,headers)).status).toBe(503);
  const retried=await request(basePath,c.token,'POST',body,headers);expect(retried.status).toBe(201);
  expect((await h.pool.query('SELECT id FROM email_accounts')).rows).toHaveLength(1);
 });
 it('accepts explicit existing assignment grants but prevents another client claiming them',async()=>{
  const m=await createManagedMailbox(actor,{userId:owner},config);await attachManagedMailboxes(owner);
  const c=await issue({targets:[],assignmentIds:[m.id]});expect((await op(c,'status',m.id)).result.id).toBe(m.id);
  await expect(issue({name:'Conflict',targets:[],assignmentIds:[m.id]})).rejects.toMatchObject({status:409});
 });
 it('allows an administrator to regrant a revoked client assignment without restoring old authority',async()=>{
  const old=await issue();const made=await create(old);await revokeMachineClient(actor,old.client.id);
  const next=await issue({name:'Replacement client',targets:[],assignmentIds:[made.result.id]});
  expect((await op(next,'status',made.result.id)).result.id).toBe(made.result.id);
  await expect(op(old,'status',made.result.id)).rejects.toMatchObject({status:401});
 });
 it('serializes revocation with an already authenticated concurrent operation',async()=>{
  const c=await issue();const blocker=await h.pool.connect();await blocker.query('BEGIN');await blocker.query('SELECT id FROM admin_machine_clients WHERE id=$1 FOR UPDATE',[c.client.id]);
  const racing=create(c);
  await blocker.query('UPDATE admin_machine_clients SET revoked_at=now() WHERE id=$1',[c.client.id]);await blocker.query('COMMIT');blocker.release();
  await expect(racing).rejects.toMatchObject({status:401});expect((await h.pool.query('SELECT id FROM managed_mailboxes')).rows).toHaveLength(0);
 });
 it('revoking a client preserves mailboxes but stops subsequent operations',async()=>{
  const c=await issue();await create(c);await revokeMachineClient(actor,c.client.id);
  expect(await lookupMachineCredential(c.token)).toBeNull();await expect(create(c)).rejects.toMatchObject({status:401});expect((await h.pool.query('SELECT id FROM email_accounts')).rows).toHaveLength(1);
 });
 it('requires idempotency keys, rejects malformed JSON and applies a shared per-client rate budget',async()=>{
  const c=await issue();
  expect((await request(basePath,c.token,'POST',{target:{userId:owner},configuration:config})).status).toBe(400);
  const malformed=await nativeFetch(base+basePath,{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json','Idempotency-Key':'malformed'},body:'{bad-json-private-password'});expect(malformed.status).toBe(400);expect(await malformed.text()).not.toContain('bad-json-private-password');
  await h.pool.query("INSERT INTO kv_store(key,value,expires_at) VALUES ($1,'300',now()+interval '5 minutes') ON CONFLICT(key) DO UPDATE SET value='300',expires_at=EXCLUDED.expires_at",['rl:machine-client:'+c.client.id]);
  const limited=await request(basePath,c.token,'POST',{}, {'Idempotency-Key':'limited'});expect(limited.status).toBe(429);expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
 });
 it('refuses stale SSO providers and missing confirmation proof at the issuance transaction',async()=>{
  await enable();
  await expect(issueMachineClient(user,{}, {name:'No proof',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7})).rejects.toMatchObject({status:409});
  await h.pool.query('UPDATE users SET password_hash=NULL WHERE id=$1',[actor]);user=(await h.pool.query('SELECT * FROM users WHERE id=$1',[actor])).rows[0];
  await h.pool.query("INSERT INTO user_identities(user_id,provider_id,issuer,subject) VALUES ($1,$2,'https://id.example.test','admin-subject')",[actor,provider.id]);
  const oidcProof={confirmedWith:'oidc',oidcProvider:{id:provider.id,issuerUrl:provider.issuer_url,clientId:provider.client_id}};
  await h.pool.query("UPDATE oidc_providers SET client_id='changed-client' WHERE id=$1",[provider.id]);
  await expect(issueMachineClient(user,oidcProof,{name:'SSO client',scopes:MACHINE_SCOPES,targets:[{userId:owner}],expiresInDays:7})).rejects.toMatchObject({status:409});
 });
 it('native backup restores assignment grants and receipts without resurrecting any machine credential',async()=>{
  const c=await issue();const made=await create(c);const chunks=[];const out=new Writable({write(chunk,_enc,cb){chunks.push(chunk);cb();}}),client=await h.pool.connect();
  try {await writeBackup(client,{scope:'full',appVersion:'4.5.2',out});const backup=Buffer.concat(chunks),plain=gunzipSync(backup).toString();expect(plain).not.toContain(c.token);expect(plain).not.toContain(config.auth_pass);
   await revokeMachineClient(actor,c.client.id);await restoreBackup(client,Readable.from([backup]));
   expect((await h.pool.query('SELECT id FROM admin_machine_credentials')).rows).toHaveLength(0);expect(await lookupMachineCredential(c.token)).toBeNull();
   expect((await h.pool.query('SELECT assignment_id FROM admin_machine_assignments')).rows[0].assignment_id).toBe(made.result.id);expect((await h.pool.query('SELECT request_id FROM admin_machine_requests')).rows).toHaveLength(1);
  }finally{client.release();}
 });
});
