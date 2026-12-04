import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import pg from 'pg';
import express from 'express';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import {gunzipSync} from 'node:zlib';
const h=vi.hoisted(()=>({pool:null,engine:{disconnectAccount:vi.fn(async()=>{}),clearConnectCooldown:vi.fn(),connectAccount:vi.fn(async()=>true),connectAllForUser:vi.fn(),broadcast:vi.fn()}}));
vi.mock('./db.js',()=>({
 pool:{query:(...a)=>h.pool.query(...a),connect:(...a)=>h.pool.connect(...a)},
 query:(...a)=>h.pool.query(...a),
 withTransaction:async fn=>{const c=await h.pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}},
}));
vi.mock('../index.js',()=>({imapManager:h.engine}));
import {runMigrations} from './migrations.js';
import {encrypt,decrypt,isEncrypted} from './encryption.js';
import {createManagedMailbox,attachManagedMailboxes,listManagedMailboxes,rotateManagedMailbox,revokeManagedMailbox,retryManagedMailbox} from './managedMailboxes.js';
import managedRoutes from '../routes/managedMailboxes.js';
import accountRoutes from '../routes/accounts.js';
import authRoutes from '../routes/auth.js';
import {Readable,Writable} from 'node:stream';
import {writeBackup,restoreBackup} from './backup.js';
const ADMIN_URL=process.env.MAILFLOW_TEST_DATABASE_URL;
const config={name:'Organization',email_address:'assigned@example.test',imap_host:'imap.example.test',imap_port:993,smtp_host:'smtp.example.test',smtp_port:587,smtp_tls:'STARTTLS',auth_user:'assigned@example.test',auth_pass:'private-imap-password',smtp_auth_user:'smtp-user',smtp_auth_pass:'private-smtp-password'};
const realFetch=globalThis.fetch;

describe.skipIf(!ADMIN_URL)('Managed individual mailboxes on PostgreSQL',()=>{
 let admin,owner,other,actor,invite,provider,server,base;
 const sessions=new Map();
 const database='mailflow_managed_'+randomBytes(4).toString('hex');
 beforeAll(async()=>{
  vi.stubEnv('ENCRYPTION_KEY','ab'.repeat(32));vi.stubEnv('ALLOW_PRIVATE_IMAP_HOSTS','false');
  vi.spyOn(dns,'lookup').mockResolvedValue([{address:'93.184.216.34',family:4}]);
  admin=new pg.Client({connectionString:ADMIN_URL});await admin.connect();await admin.query(`CREATE DATABASE ${database}`);
  const url=new URL(ADMIN_URL);url.pathname='/'+database;h.pool=new pg.Pool({connectionString:url.toString()});
  await runMigrations();await runMigrations();
  const app=express();app.use(express.json());app.set('imapManager',h.engine);
  app.use((req,_res,next)=>{const sid=req.get('x-user')||'login';if(!sessions.has(sid))sessions.set(sid,{userId:req.get('x-user'),username:'admin'});req.session=sessions.get(sid);req.session.destroy=cb=>cb();req.session.regenerate=cb=>{delete req.session.userId;cb();};req.session.save=cb=>cb();req.apiToken=req.get('x-token')==='yes'?{}:undefined;next();});
  app.use('/managed',managedRoutes);app.use('/accounts',accountRoutes);app.use('/auth',authRoutes);
  await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',resolve);});base=`http://127.0.0.1:${server.address().port}`;
 });
 afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));await h.pool?.end();await admin?.query(`DROP DATABASE IF EXISTS ${database}`);await admin?.end();vi.restoreAllMocks();vi.unstubAllEnvs();});
 beforeEach(async()=>{
  sessions.clear();
  await h.pool.query('TRUNCATE users CASCADE');await h.pool.query('DELETE FROM oidc_providers');await h.pool.query('DELETE FROM system_settings');
  [actor,owner,other]=(await h.pool.query("INSERT INTO users (username,is_admin) VALUES ('admin',true),('owner',false),('other',false) RETURNING id")).rows.map(r=>r.id);
  invite=(await h.pool.query("INSERT INTO invites (email,token,created_by,expires_at) VALUES ('invite@example.test',$1,$2,now()+interval '1 hour') RETURNING id,token",[randomBytes(32).toString('hex'),actor])).rows[0];
  provider=(await h.pool.query("INSERT INTO oidc_providers (name,slug,issuer_url,client_id,client_secret) VALUES ('Example','example','https://id.example.test','client','secret') RETURNING id")).rows[0];
  h.engine.connectAccount.mockClear();h.engine.connectAllForUser.mockClear();h.engine.disconnectAccount.mockClear();
 });
 const request=(path,user=actor,method='GET',body,extra={})=>realFetch(base+path,{method,headers:{'x-user':user,'Content-Type':'application/json',...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const accounts=async()=> (await h.pool.query('SELECT * FROM email_accounts ORDER BY created_at')).rows;
 const prepare=async target=> (await createManagedMailbox(actor,target,config)).id;

 it('migrates existing/fresh schemas without changing existing account columns',async()=>{
  const versions=await h.pool.query("SELECT version FROM schema_migrations WHERE version='0082_managed_mailboxes'");expect(versions.rows).toHaveLength(1);
  expect((await h.pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='email_accounts' AND column_name='managed_mailbox_id'")).rows).toHaveLength(1);
 });
 it('assigns an encrypted individual mailbox and redacts stored credentials',async()=>{
  const response=await request('/managed',actor,'POST',{target:{userId:owner},configuration:config});expect(response.status).toBe(201);
  const value=await response.text();expect(value).not.toContain('private-imap-password');expect(value).not.toContain('private-smtp-password');expect(value).not.toContain('enc:v1:');
  expect(JSON.parse(value).status).toBe('attached');
  const [a]=await accounts();expect(a.user_id).toBe(owner);expect(isEncrypted(a.auth_pass)).toBe(true);expect(decrypt(a.auth_pass)).toBe(config.auth_pass);
  const m=(await h.pool.query('SELECT * FROM managed_mailboxes')).rows[0];expect(isEncrypted(m.configuration.auth_pass)).toBe(true);expect(h.engine.connectAccount).toHaveBeenCalledTimes(1);
 });
 it('rejects ordinary users, personal tokens and missing authentication',async()=>{
  expect((await request('/managed',other)).status).toBe(403);
  expect((await request('/managed',actor,'GET',undefined,{'x-token':'yes'})).status).toBe(403);
  expect((await request('/managed','')).status).toBe(401);
  expect((await request('/managed',other,'POST',{target:{userId:owner},configuration:config})).status).toBe(403);
 });
 it('prepares an invitation without creating a mailbox or matching email alone',async()=>{
  const id=await prepare({inviteId:invite.id});await attachManagedMailboxes(other);expect(await accounts()).toHaveLength(0);
  await h.pool.query('UPDATE invites SET used_by=$1,used_at=now() WHERE id=$2',[owner,invite.id]);
  await attachManagedMailboxes(owner);expect((await accounts())[0].managed_mailbox_id).toBe(id);
  await h.pool.query('DELETE FROM invites WHERE id=$1',[invite.id]);expect(await accounts()).toHaveLength(1);
 });
 it('refuses cancelled, used and expired invitations',async()=>{
  await h.pool.query("UPDATE invites SET expires_at=now()-interval '1 second' WHERE id=$1",[invite.id]);
  await expect(prepare({inviteId:invite.id})).rejects.toMatchObject({status:409});
  await h.pool.query('DELETE FROM invites WHERE id=$1',[invite.id]);await expect(prepare({inviteId:invite.id})).rejects.toMatchObject({status:409});
 });
 it('binds pending federation to exact issuer/provider/subject, not email',async()=>{
  await prepare({providerId:provider.id,subject:'stable-subject'});
  await h.pool.query('INSERT INTO user_identities (user_id,provider_id,issuer,subject,email) VALUES ($1,$2,$3,$4,$5)',[other,provider.id,'https://id.example.test','wrong-subject',config.email_address]);
  await attachManagedMailboxes(other);expect(await accounts()).toHaveLength(0);
  await h.pool.query('INSERT INTO user_identities (user_id,provider_id,issuer,subject,email) VALUES ($1,$2,$3,$4,$5)',[owner,provider.id,'https://id.example.test','stable-subject','unrelated@example.test']);
  await attachManagedMailboxes(owner);expect((await accounts())[0].user_id).toBe(owner);
 });
 it('does not claim a pending federated assignment after issuer configuration changes',async()=>{
  await prepare({providerId:provider.id,subject:'stable-subject'});
  await h.pool.query('INSERT INTO user_identities (user_id,provider_id,issuer,subject) VALUES ($1,$2,$3,$4)',[owner,provider.id,'https://id.example.test','stable-subject']);
  await h.pool.query("UPDATE oidc_providers SET issuer_url='https://other.example.test' WHERE id=$1",[provider.id]);
  await attachManagedMailboxes(owner);expect(await accounts()).toHaveLength(0);
 });
 it('attaches once across concurrent/repeated onboarding and allows multiple mailboxes',async()=>{
  await prepare({userId:owner});await Promise.all([attachManagedMailboxes(owner),attachManagedMailboxes(owner),attachManagedMailboxes(owner)]);
  expect(await accounts()).toHaveLength(1);
  await createManagedMailbox(actor,{userId:owner},{...config,email_address:'second@example.test'});await attachManagedMailboxes(owner);
  expect(await accounts()).toHaveLength(2);
 });
 it('reports conflicts without converting or changing a personal mailbox',async()=>{
  await h.pool.query('INSERT INTO email_accounts (user_id,name,email_address,auth_pass) VALUES ($1,$2,$3,$4)',[owner,'Personal',config.email_address,'original-personal-ciphertext']);
  const id=await prepare({userId:owner});await attachManagedMailboxes(owner);
  expect((await listManagedMailboxes())[0]).toMatchObject({id,status:'blocked',last_error:'conflict'});
  expect((await accounts())[0]).toMatchObject({name:'Personal',auth_pass:'original-personal-ciphertext',managed_mailbox_id:null});
  await h.pool.query('DELETE FROM email_accounts');await retryManagedMailbox(id);expect((await accounts())[0].managed_mailbox_id).toBe(id);
 });
 it('serializes personal creation against managed attachment without duplicates',async()=>{
  await prepare({userId:owner});
  await Promise.allSettled([attachManagedMailboxes(owner),h.pool.query('INSERT INTO email_accounts (user_id,name,email_address) VALUES ($1,$2,$3)',[owner,'Personal',config.email_address])]);
  expect(await accounts()).toHaveLength(1);
 });
 it('rotates encrypted credentials while keeping IDs, preferences and cached mail',async()=>{
  const id=await prepare({userId:owner});await attachManagedMailboxes(owner);const [original]=await accounts();
  await h.pool.query("UPDATE email_accounts SET name='My label',color='#ffffff' WHERE id=$1",[original.id]);
  await rotateManagedMailbox(id,{...config,auth_pass:'rotated-password'});
  const [current]=await accounts();expect(current).toMatchObject({id:original.id,name:'My label',color:'#ffffff'});expect(decrypt(current.auth_pass)).toBe('rotated-password');
  const omitted={...config};delete omitted.auth_pass;delete omitted.smtp_auth_pass;await rotateManagedMailbox(id,omitted);
  expect(decrypt((await accounts())[0].auth_pass)).toBe('rotated-password');
 });
 it('connects a newly attached mailbox after an administrator corrects blocked configuration',async()=>{
  const id=await prepare({userId:owner});
  await h.pool.query(`UPDATE managed_mailboxes SET configuration=jsonb_set(configuration,'{imap_host}','"127.0.0.1"') WHERE id=$1`,[id]);
  await attachManagedMailboxes(owner);expect(await accounts()).toHaveLength(0);expect((await listManagedMailboxes())[0].status).toBe('blocked');
  const result=await request('/managed/'+id,actor,'PUT',{configuration:{...config,auth_pass:'corrected-password'}});
  expect(result.status).toBe(200);const [account]=await accounts();expect(account.managed_mailbox_id).toBe(id);
  expect(h.engine.connectAccount).toHaveBeenCalledTimes(1);expect(h.engine.connectAccount.mock.calls[0][0].id).toBe(account.id);
 });
 it('enforces managed restrictions on user edits/deletion and cross-user reads',async()=>{
  await prepare({userId:owner});await attachManagedMailboxes(owner);const [a]=await accounts();
  expect((await request('/accounts/'+a.id,other,'PUT',{name:'Stolen'})).status).toBe(404);
  expect((await request('/accounts/'+a.id,owner,'DELETE')).status).toBe(403);
  const result=await request('/accounts/'+a.id,owner,'PUT',{name:'My label',auth_pass:'replacement',auth_user:'attacker',imap_host:'127.0.0.1',managed_mailbox_id:null});expect(result.status).toBe(200);
  const [current]=await accounts();expect(current.name).toBe('My label');expect(current.auth_user).toBe(config.auth_user);expect(decrypt(current.auth_pass)).toBe(config.auth_pass);expect(current.imap_host).toBe(config.imap_host);
 });
 it('revokes access and local data only, leaving personal mailboxes intact',async()=>{
  const id=await prepare({userId:owner});await attachManagedMailboxes(owner);const [managed]=await accounts();
  await h.pool.query("INSERT INTO email_accounts (user_id,name,email_address) VALUES ($1,'Personal','personal@example.test')",[owner]);
  await h.pool.query("INSERT INTO messages (account_id,uid,folder,subject) VALUES ($1,1,'INBOX','Cached message')",[managed.id]);
  expect((await request('/managed/'+id+'/revoke',actor,'POST',{})).status).toBe(400);
  expect((await request('/managed/'+id+'/revoke',actor,'POST',{deleteCachedMail:true})).status).toBe(200);
  expect(await accounts()).toHaveLength(1);expect((await accounts())[0].email_address).toBe('personal@example.test');
  expect((await h.pool.query('SELECT COUNT(*) FROM messages WHERE account_id=$1',[managed.id])).rows[0].count).toBe('0');
  expect((await request('/accounts/'+managed.id+'/folders',owner)).status).toBe(404);
  await attachManagedMailboxes(owner);expect(await accounts()).toHaveLength(1);expect(h.engine.disconnectAccount).toHaveBeenCalledWith(managed.id);
  expect((await h.pool.query('SELECT configuration FROM managed_mailboxes WHERE id=$1',[id])).rows[0].configuration).toBeNull();
  expect((await request('/managed/'+id,actor,'DELETE',{deleteCachedMail:true})).status).toBe(200);
 });
 it('rejects invalid hosts, plaintext SMTP and encryption-less preparation',async()=>{
  await expect(createManagedMailbox(actor,{userId:owner},{...config,imap_host:'127.0.0.1'})).rejects.toMatchObject({status:400});
  await expect(createManagedMailbox(actor,{userId:owner},{...config,smtp_tls:'NONE'})).rejects.toMatchObject({status:400});
  await expect(createManagedMailbox(actor,{userId:owner},{...config,auth_pass:'enc:v1:injected'})).rejects.toMatchObject({status:400});
 });
 it('requires existing MFA enrollment before invitation attachment on registration',async()=>{
  await prepare({inviteId:invite.id});await h.pool.query("INSERT INTO system_settings (key,value) VALUES ('mfa_enforcement','required')");
  const response=await request('/auth/register','', 'POST',{username:'recipient',password:'a-strong-test-password',inviteToken:invite.token});
  expect(response.status).toBe(200);expect(await response.json()).toMatchObject({requiresMFAEnrollment:true});expect(await accounts()).toHaveLength(0);expect(h.engine.connectAllForUser).not.toHaveBeenCalled();
  const pending=(await listManagedMailboxes())[0];await retryManagedMailbox(pending.id);expect(await accounts()).toHaveLength(0);
 });
 it('attaches after successful ordinary invitation registration',async()=>{
  await prepare({inviteId:invite.id});
  const response=await request('/auth/register','', 'POST',{username:'recipient',password:'a-strong-test-password',inviteToken:invite.token});
  expect(response.status).toBe(200);const body=await response.json();expect((await accounts())[0].user_id).toBe(body.user.id);
 });
 it('attaches only after the required TOTP challenge succeeds',async()=>{
  const secret=authenticator.generateSecret();
  await h.pool.query('UPDATE users SET password_hash=$1,totp_enabled=true,totp_secret=$2 WHERE id=$3',[bcrypt.hashSync('password',4),encrypt(secret),owner]);
  await prepare({userId:owner});
  const login=await request('/auth/login','', 'POST',{username:'owner',password:'password'});
  expect(await login.json()).toMatchObject({requiresTOTP:true});expect(await accounts()).toHaveLength(0);
  const bad=await request('/auth/2fa/challenge','', 'POST',{code:'not-a-code'});expect(bad.status).toBe(401);expect(await accounts()).toHaveLength(0);
  const good=await request('/auth/2fa/challenge','', 'POST',{code:authenticator.generate(secret)});expect(good.status).toBe(200);expect((await accounts())[0].user_id).toBe(owner);
 });
 it('round-trips pending, attached and revoked assignments through native backup/restore',async()=>{
  const attached=await prepare({userId:owner});await attachManagedMailboxes(owner);const account=(await accounts())[0];
  const pending=(await createManagedMailbox(actor,{inviteId:invite.id},{...config,email_address:'pending@example.test'})).id;
  const revoked=(await createManagedMailbox(actor,{userId:other},{...config,email_address:'revoked@example.test'})).id;await revokeManagedMailbox(revoked);
  const chunks=[];const out=new Writable({write(chunk,_encoding,callback){chunks.push(chunk);callback();}});
  const client=await h.pool.connect();
  try {
   await writeBackup(client,{scope:'full',appVersion:'4.5.2',out});
   const backup=Buffer.concat(chunks);const plain=gunzipSync(backup).toString();expect(plain).not.toContain(config.auth_pass);expect(plain).not.toContain(config.smtp_auth_pass);
   await h.pool.query('DELETE FROM managed_mailboxes');await restoreBackup(client,Readable.from([backup]));
   const restored=await listManagedMailboxes();expect(restored.find(m=>m.id===pending).status).toBe('pending');expect(restored.find(m=>m.id===revoked).status).toBe('revoked');
   const live=(await accounts()).find(a=>a.managed_mailbox_id===attached);expect(live.id).toBe(account.id);expect(decrypt(live.auth_pass)).toBe(config.auth_pass);
  } finally {client.release();}
 });

 it('reports connection failure without exposing server text and retries the original mailbox',async()=>{
  const id=await prepare({userId:owner});await attachManagedMailboxes(owner);const [a]=await accounts();
  await h.pool.query("UPDATE email_accounts SET sync_error='private server response',sync_error_code='connection' WHERE id=$1",[a.id]);
  const response=await request('/managed');const value=await response.text();expect(value).not.toContain('private server response');expect(JSON.parse(value)[0].connection_status).toBe('connectionFailed');
  expect((await request('/managed/'+id+'/retry',actor,'POST',{})).status).toBe(200);expect(h.engine.disconnectAccount).toHaveBeenCalledWith(a.id);expect(h.engine.connectAccount.mock.calls.at(-1)[0].id).toBe(a.id);
 });

});
