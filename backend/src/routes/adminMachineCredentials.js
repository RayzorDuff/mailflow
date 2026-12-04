import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { uuidParam } from '../utils/uuid.js';
import { confirmReauth, reauthFor, reauthState, userForReauth } from '../services/apiTokenReauth.js';
import { machineEnabled, listMachineClients, issueMachineClient, replaceMachineCredential, revokeMachineClient, setMachinePolicy, MACHINE_EXPIRIES, MACHINE_SCOPES } from '../services/adminMachineCredentials.js';
import { logAuthEvent } from '../services/authEvents.js';
import { normalizeIp } from '../services/apiTokens.js';
const router=Router();
router.use(requireAdmin);
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.param('id',uuidParam('id'));
router.get('/',async(req,res)=>{
  const user=await userForReauth(req.session.userId),reauth=await reauthFor(user);
  res.json({enabled:await machineEnabled(),clients:await listMachineClients(),scopes:MACHINE_SCOPES,expiryChoices:MACHINE_EXPIRIES.filter(d=>reauth!=='oidc'||d<=30),...await reauthState(req,user,reauth)});
});
async function change(req,res,operation) {
  try {
    const user=await userForReauth(req.session.userId);
    if (!user) return res.status(403).json({error:'Administrator access required'});
    const disabling=operation==='policy'&&req.body?.enabled===false;
    let proof={};
    if (!disabling) {
      proof=await confirmReauth(req,user,await reauthFor(user));
      if (proof.refusal) return res.status(proof.refusal.status).set(proof.refusal.headers??{}).json(proof.refusal.body);
    }
    let result;
    if (operation==='policy') {
      if (typeof req.body?.enabled!=='boolean') return res.status(400).json({error:'Boolean enabled policy required'});
      await setMachinePolicy(user,proof,req.body.enabled);result={ok:true};
    } else if(operation==='issue') result=await issueMachineClient(user,proof,req.body??{});
    else result=await replaceMachineCredential(user,proof,req.params.id,req.body?.expiresInDays);
    logAuthEvent('machine_credential_'+operation,{userId:user.id,username:user.username,ip:normalizeIp(req.ip),success:true});
    res.status(operation==='policy'?200:201).json(result);
  } catch(err) {res.status(err.status||(err.code==='23505'?409:503)).json({error:err.status?err.message:err.code==='23505'?'Assignment is already granted to another client':'Machine credential operation temporarily unavailable'});}
}
router.put('/policy',(req,res)=>change(req,res,'policy'));
router.post('/',(req,res)=>change(req,res,'issue'));
router.post('/:id/rotate',(req,res)=>change(req,res,'rotate'));
router.delete('/:id',async(req,res)=>{
  await revokeMachineClient(req.session.userId,req.params.id);
  logAuthEvent('machine_credential_revoked',{userId:req.session.userId,ip:normalizeIp(req.ip),success:true});
  res.json({ok:true});
});
export default router;
