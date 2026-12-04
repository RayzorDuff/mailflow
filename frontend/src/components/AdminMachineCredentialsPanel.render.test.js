// Render test for Microsoft sign-in settings and MailFlow's built-in app (#674): what
// Settings > Email providers shows administrators in each state the server reports, the
// admin's switch for the shared app, and the add-account note for Outlook.com addresses.
//
// Same loader hooks as ProfileModal.render.test.js: node --test cannot parse JSX, and
// react-i18next is stubbed so t() returns its key.

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { transform } from 'sucrase';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('react-i18next/dist/es/index.js') || url.endsWith('/react-i18next')) {
      return { format: 'module', shortCircuit: true, source: [
        'export const useTranslation = () => ({ t: (k) => k, i18n: { language: "en", changeLanguage: () => {} } });',
        'export const initReactI18next = { type: "3rdParty", init: () => {} };',
        'export const Trans = ({ children }) => children ?? null;',
        'export const I18nextProvider = ({ children }) => children ?? null;',
        'export default { useTranslation, initReactI18next };',
      ].join('\n') };
    }
    if (url.endsWith('.json')) {
      return { format: 'module', shortCircuit: true, source: `export default ${readFileSync(new URL(url), 'utf8')}` };
    }
    const shimViteEnv = (code) => code.replaceAll('import.meta.env', 'globalThis.__VITE_ENV__');
    if (url.endsWith('.jsx')) {
      const out = transform(readFileSync(new URL(url), 'utf8'), { transforms: ['jsx'], jsxRuntime: 'automatic', filePath: url });
      return { format: 'module', shortCircuit: true, source: shimViteEnv(out.code) };
    }
    if (url.startsWith('file:') && url.endsWith('.js')) {
      const code = readFileSync(new URL(url), 'utf8');
      if (code.includes('import.meta.env')) return { format: 'module', shortCircuit: true, source: shimViteEnv(code) };
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<div id="root"></div>', { url: 'https://mail.example.invalid', pretendToBeVisual: true });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
  CustomEvent: dom.window.CustomEvent, Node: dom.window.Node, Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.__VITE_ENV__ = { MODE: 'test', DEV: false, PROD: true };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });

const React = await import('react');
const i18next = (await import('i18next')).default;
const {useStore} = await import('../store/index.js');
const { createRoot } = await import('react-dom/client');
const { api } = await import('../utils/api.js');
const Panel=(await import('./AdminMachineCredentialsPanel.jsx')).default;
let root,data,calls,confirmed;
const userId='11111111-1111-4111-8111-111111111111';
beforeEach(()=>{
 calls=[];confirmed=null;i18next.language='en';useStore.setState({user:{id:userId,isAdmin:true},isLocked:false,showAdmin:true});
 data={enabled:false,clients:[],scopes:['mailboxes:create','mailboxes:status'],expiryChoices:[1,7,30,90],reauth:'password'};
 api.get=async()=>data;api.post=async(path,body)=>{calls.push({path,body});return {token:'mfam_one-time-secret'};};
 api.put=async(path,body)=>{calls.push({path,body});data={...data,enabled:body.enabled};return {ok:true};};
 api.delete=async(path)=>{calls.push({path});return {ok:true};};
 api.admin.getUsers=async()=>({users:[{id:userId,username:'Approved user'}],total:1});api.admin.getInvites=async()=>({invites:[],total:0});
 api.admin.oidc.getProviders=async()=>({providers:[]});api.admin.managedMailboxes.list=async()=>[];
});
afterEach(async()=>{if(root)await React.act(async()=>root.unmount());root=null;});
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
const click=el=>React.act(async()=>el.dispatchEvent(new window.MouseEvent('click',{bubbles:true})));
async function render(){await React.act(async()=>{root=createRoot(document.getElementById('root'));root.render(React.createElement(Panel,{requestConfirmation:value=>{confirmed=value;}}));});}
async function change(el,value){await React.act(async()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new window.Event('input',{bubbles:true}));});}
const submit=()=>React.act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
describe('Machine credential administration',()=>{
 test('is default-off and enabling carries fresh confirmation without issuing a credential',async()=>{
  await render();assert.equal(button('admin.apiTokens.createButton').disabled,true);
  await change(document.querySelector('input[type=password]'),'fresh-password');await click(button('admin.machineCredentials.enable'));
  assert.deepEqual(calls,[{path:'/admin/machine-credentials/policy',body:{enabled:true,password:'fresh-password',totpCode:''}}]);
  assert.equal(document.querySelector('input[type=password]').value,'');
 });
 test('issues only explicitly selected grants and reveals the secret once without browser storage',async()=>{
  data.enabled=true;await render();await change(document.querySelector('input[maxlength]'),'Trusted tool');
  const select=document.querySelector('select[multiple]');await React.act(async()=>{select.options[0].selected=true;select.dispatchEvent(new window.Event('change',{bubbles:true}));});
  await click(document.querySelector('input[type=checkbox]'));await change(document.querySelector('input[type=password]'),'fresh-password');await submit();
  assert.deepEqual(calls[0].body.targets,[{userId}]);assert.deepEqual(calls[0].body.scopes,['mailboxes:create']);
  assert.ok(document.body.textContent.includes('mfam_one-time-secret'));assert.equal(document.querySelector('input[type=password]').value,'');assert.equal(localStorage.length,0);
  await click(button('common.done'));assert.ok(!document.body.textContent.includes('mfam_one-time-secret'));
 });
 test('clears a newly issued secret on screen lock',async()=>{
  data.enabled=true;await render();await submit();assert.ok(document.querySelector('code'));
  await React.act(async()=>useStore.setState({isLocked:true}));assert.equal(document.querySelector('code'),null);
 });
 test('never displays a late issuance response after the browser locks',async()=>{
  data.enabled=true;let resolve;api.post=()=>new Promise(r=>{resolve=r;});await render();
  await React.act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  await React.act(async()=>useStore.setState({isLocked:true}));await React.act(async()=>resolve({token:'mfam_late-secret'}));assert.equal(document.querySelector('code'),null);
 });
 test('does not reveal an in-flight secret after locking and unlocking again',async()=>{
  data.enabled=true;let resolve;api.post=()=>new Promise(r=>{resolve=r;});await render();
  await React.act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  await React.act(async()=>useStore.setState({isLocked:true}));await React.act(async()=>useStore.setState({isLocked:false}));
  await React.act(async()=>resolve({token:'mfam_before-lock-secret'}));assert.equal(document.querySelector('code'),null);
 });
 test('replacement requires fresh proof and keeps a client identity',async()=>{
  data.enabled=true;data.clients=[{id:'client',name:'Provisioner',scopes:[],targets:[],assignmentIds:[],credentials:[]}];await render();
  await change(document.querySelector('input[type=password]'),'fresh');await click(button('admin.machineCredentials.replace'));
  assert.equal(calls[0].path,'/admin/machine-credentials/client/rotate');assert.equal(calls[0].body.password,'fresh');
 });
 test('revocation confirms credential-only removal and keeps a failed confirmation open',async()=>{
  data.enabled=true;data.clients=[{id:'client',name:'Provisioner',scopes:[],targets:[],assignmentIds:[],credentials:[]}];await render();
  await click(button('admin.machineCredentials.revokeClient'));assert.equal(calls.length,0);assert.equal(confirmed.message,'admin.machineCredentials.revokeNotice');
  api.delete=async()=>{throw new Error('Temporary failure');};await React.act(async()=>{await assert.rejects(confirmed.onConfirm(),/mutationError/);});assert.ok(document.querySelector('[role=alert]'));
 });
});

test('the native OIDC envelope loads machine options',async()=>{
 await render();assert.equal(document.querySelector('[role=alert]'),null);assert.ok(button('admin.machineCredentials.enable'));
});
for (const [name,breakResponse,key] of [
 ['machine',()=>{api.get=async()=>({enabled:true});},'loadError'],
 ['provider',()=>{api.admin.oidc.getProviders=async()=>[];},'providersError'],
 ['recipient',()=>{api.admin.getUsers=async()=>({users:null,total:0});},'recipientsError'],
 ['inventory',()=>{api.admin.managedMailboxes.list=async()=>({mailboxes:[]});},'inventoryError'],
 ['unauthorized',()=>{api.get=async()=>{throw Object.assign(new Error('sensitive server data'),{status:401});};},'accessError'],
]) test('invalid '+name+' response is localized and retryable',async()=>{
 breakResponse();await render();assert.ok(document.querySelector('[role=alert]').textContent.includes(key));assert.ok(!document.body.textContent.includes('sensitive server data'));assert.equal(document.querySelector('form'),null);
});
test('retry reloads every dependency and enables fresh controls',async()=>{
 api.get=async()=>{throw new Error('unavailable');};await render();api.get=async()=>data;await click(button('common.retry'));assert.equal(document.querySelector('[role=alert]'),null);assert.equal(button('admin.machineCredentials.enable').disabled,false);
});
test('a successful issuance keeps its one-time secret when the inventory refresh fails',async()=>{
 data.enabled=true;await render();api.post=async(path,body)=>{calls.push({path,body});api.admin.managedMailboxes.list=async()=>{throw new Error('unavailable');};return {token:'mfam_committed-once'};};
 await submit();assert.ok(document.querySelector('code').textContent.includes('mfam_committed-once'));assert.ok(document.querySelector('[role=alert]'));assert.ok(document.body.textContent.includes('mutationSaved'));assert.equal(button('admin.apiTokens.createButton').disabled,true);
 await submit();assert.equal(calls.length,1);assert.equal(document.querySelector('input[maxlength]').value,'');
});
test('an atomic lock and unlock invalidates a pending response before React renders',async()=>{
 data.enabled=true;let resolve;api.post=()=>new Promise(r=>{resolve=r;});await render();await submit();
 await React.act(async()=>{useStore.setState({isLocked:true});useStore.setState({isLocked:false});});
 await React.act(async()=>resolve({token:'mfam_batched-lock-secret'}));assert.equal(document.querySelector('code'),null);
});
test('account switching discards a pending credential response',async()=>{
 data.enabled=true;let resolve;api.post=()=>new Promise(r=>{resolve=r;});await render();await submit();
 await React.act(async()=>useStore.setState({user:{id:'another-user',isAdmin:true}}));await React.act(async()=>resolve({token:'mfam_old-user-secret'}));assert.equal(document.querySelector('code'),null);
});
test('unmounting discards a pending credential response',async()=>{
 data.enabled=true;let resolve;api.post=()=>new Promise(r=>{resolve=r;});await render();await submit();await React.act(async()=>root.unmount());root=null;
 await React.act(async()=>resolve({token:'mfam_after-unmount'}));assert.ok(!document.body.textContent.includes('mfam_after-unmount'));
});
test('expiry units follow the app language rather than the English browser',async()=>{
 i18next.language='fr';await render();assert.ok([...document.querySelectorAll('option')].some(o=>o.textContent==='1 jour'||o.textContent==='1 jour'));assert.ok(![...document.querySelectorAll('option')].some(o=>o.textContent==='1 day'));
});
test('disabling requires confirmation before revoking all credentials',async()=>{
 data.enabled=true;await render();await click(button('admin.machineCredentials.disable'));assert.equal(calls.length,0);assert.equal(confirmed.message,'admin.machineCredentials.disableNotice');await React.act(async()=>confirmed.onConfirm());assert.equal(calls[0].body.enabled,false);
});
test('a committed client revocation does not reject confirmation on refresh failure',async()=>{
 data.enabled=true;data.clients=[{id:'client',name:'Provisioner',scopes:[],targets:[],assignmentIds:[],credentials:[]}];await render();await click(button('admin.machineCredentials.revokeClient'));
 api.delete=async()=>{api.get=async()=>{throw new Error('unavailable');};return {ok:true};};await React.act(async()=>confirmed.onConfirm());assert.ok(document.querySelector('[role=alert]'));assert.ok(document.body.textContent.includes('mutationSaved'));assert.equal(button('admin.machineCredentials.revokeClient').disabled,true);
});
