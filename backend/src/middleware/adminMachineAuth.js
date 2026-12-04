import express from 'express';
import { consume } from '../services/rateLimiter.js';
import { normalizeIp } from '../services/apiTokens.js';
import { logAuthEvent } from '../services/authEvents.js';
import { machineCredential, machineFormat, lookupMachineCredential, machineOperation } from '../services/adminMachineCredentials.js';
import { matchAdminMachineRoute } from '../services/adminMachineAllowlist.js';
import { discardBodyUpTo } from './bodyParsers.js';
import { query } from '../services/db.js';

export const MACHINE_BODY_LIMIT = 64 * 1024;
export async function adminMachineAuth(req,res,next) {
  const token=machineCredential(req.headers.authorization);
  const machinePath=/^\/api\/machine(?:\/|$)/.test(req.originalUrl.split('?')[0]);
  if (token===null && !machinePath) return next();
  res.set('Cache-Control','no-store');
  const refuse=(status,error,headers={})=>discardBodyUpTo(req,res,MACHINE_BODY_LIMIT,()=>res.set(headers).status(status).json({error}));
  try {
    const identity=token!==null&&machineFormat(token)?await lookupMachineCredential(token):null;
    const ip=normalizeIp(req.ip);
    if (!identity) {
      const budget=await consume('machine-failure:'+(ip||'unknown'),20,15*60000);
      if (!budget.limited) logAuthEvent('machine_auth_failed',{ip,success:false});
      return refuse(budget.limited?429:401,budget.limited?'Too many machine authentication attempts':'Invalid or expired machine credential',{'WWW-Authenticate':'Bearer realm="MailFlow machine"',...(budget.limited?{'Retry-After':String(Math.max(1,Math.ceil(budget.resetMs/1000)))}:{})});
    }
    const route=matchAdminMachineRoute(req.method,req.originalUrl);
    if (!route) return refuse(403,'Machine credentials cannot access this route');
    for (const key of ['machine-credential:'+identity.id,'machine-client:'+identity.client_id]) {
      const budget=await consume(key,300,5*60000);
      if (budget.limited) return refuse(429,'Machine request rate limit reached',{'Retry-After':String(Math.max(1,Math.ceil(budget.resetMs/1000)))});
    }
    if (Number(req.headers['content-length'])>MACHINE_BODY_LIMIT) return refuse(413,'Machine requests must not exceed 64 KB');
    req.machineCredential=Object.freeze({...identity,route});
    next();
  } catch {return refuse(503,'Machine authentication temporarily unavailable');}
}
export function mountAdminMachineApi(app) {
  // Global recognition prevents a machine secret + browser cookie reaching any other route.
  app.use(adminMachineAuth);
  const router=express.Router({caseSensitive:true,strict:true});
  router.use(express.json({limit:MACHINE_BODY_LIMIT,inflate:false}));
  router.use(async(req,res)=>{
    if (!req.machineCredential) return res.status(401).json({error:'Machine credential required'});
    const {route}=req.machineCredential;
    const match=req.originalUrl.split('?')[0].match(/managed-mailboxes\/([^/]+)/);
    try {
      const out=await machineOperation(req.machineCredential,route,match?.[1]||null,req.headers['idempotency-key'],req.body??{},normalizeIp(req.ip));
      const engine=req.app.get('imapManager');
      for (const effect of out.effects) {
        if (engine) {
          await engine.disconnectAccount(effect.accountId);
          if (effect.kind==='restart') {
            engine.clearConnectCooldown(effect.accountId);
            const account=(await query('SELECT * FROM email_accounts WHERE id=$1 AND enabled=true',[effect.accountId])).rows[0];
            if (account) engine.connectAccount(account).catch(()=>{});
          }
          engine.broadcast({type:'accounts_changed'},effect.userId);
        }
      }
      return res.status(route.scope==='mailboxes:create'?201:200).json(out.result);
    } catch(err) {
      logAuthEvent('machine_request_failed',{actorUsername:'machine:'+req.machineCredential.client_id,ip:normalizeIp(req.ip),success:false});
      return res.status(err.status|| (err.code==='23505'?409:503)).json({error:err.status?err.message:err.code==='23505'?'Assignment or operation conflicts with existing state':'Machine operation temporarily unavailable'});
    }
  });
  router.use((err,_req,res,next)=>{void next;res.status(err.type==='entity.too.large'?413:400).json({error:err.type==='entity.too.large'?'Machine requests must not exceed 64 KB':'Invalid machine request body'});});
  app.use('/api/machine/v1',router);
}
