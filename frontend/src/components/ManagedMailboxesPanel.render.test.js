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
const { createRoot } = await import('react-dom/client');
const { api } = await import('../utils/api.js');
const Panel = (await import('./ManagedMailboxesPanel.jsx')).default;
let root,created,updated,retried,revoked,confirmed,rows;
const targetId='11111111-1111-4111-8111-111111111111';
const connection={name:'Team',email_address:'team@example.test',imap_host:'imap.example.test',imap_port:993,smtp_host:'smtp.example.test',smtp_port:587,smtp_tls:'STARTTLS',auth_user:'team@example.test'};
beforeEach(()=>{
 created=[];updated=[];retried=[];revoked=[];confirmed=null;rows=[];
 api.admin.getUsers=async()=>({users:[{id:targetId,username:'Volunteer'}],total:1});
 api.admin.getInvites=async()=>({invites:[],total:0});api.admin.oidc.getProviders=async()=>[];
 api.admin.managedMailboxes={list:async()=>rows,create:async(...data)=>created.push(data),update:async(...data)=>updated.push(data),retry:async id=>retried.push(id),revoke:async id=>revoked.push(id),remove:async()=>{}};
});
afterEach(async()=>{if(root)await React.act(async()=>root.unmount());root=null;});
async function render(){await React.act(async()=>{root=createRoot(document.getElementById('root'));root.render(React.createElement(Panel,{requestConfirmation:value=>{confirmed=value;}}));});}
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
const click=element=>React.act(async()=>element.dispatchEvent(new window.MouseEvent('click',{bubbles:true})));
async function change(element,value){await React.act(async()=>{
 const prototype=element.tagName==='SELECT'?window.HTMLSelectElement.prototype:window.HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(prototype,'value').set.call(element,value);
 element.dispatchEvent(new window.Event(element.tagName==='SELECT'?'change':'input',{bubbles:true}));
});}
const field=key=>[...document.querySelectorAll('label')].find(label=>label.textContent==='admin.managedMailboxes.'+key)?.querySelector('input');
const submit=()=>React.act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
describe('Administrator-managed mailboxes',()=>{
 test('prepares an individual mailbox through the administrator API',async()=>{
  await render();await change(document.querySelectorAll('select')[1],targetId);
  for(const [key,value] of Object.entries({...connection,auth_pass:'one-time-password'}))if(key!=='smtp_tls')await change(field(key),String(value));
  await submit();assert.equal(created.length,1);assert.deepEqual(created[0][0],{userId:targetId});assert.equal(created[0][1].auth_pass,'one-time-password');
  assert.equal(field('auth_pass').value,'');
 });
 test('editing never receives a stored password and omits blank credentials on save',async()=>{
  rows=[{id:'assignment',name:'Team',email_address:connection.email_address,state:'active',status:'attached',connection,user_id:targetId}];
  await render();await click(button('admin.managedMailboxes.edit'));
  assert.equal(field('auth_pass').value,'');assert.equal(field('email_address').readOnly,true);
  await submit();assert.equal(updated.length,1);assert.equal('auth_pass' in updated[0][1],false);assert.equal('smtp_auth_pass' in updated[0][1],false);
 });
 test('revocation explicitly confirms local-cache removal before calling the API',async()=>{
  rows=[{id:'assignment',name:'Team',email_address:connection.email_address,state:'active',status:'attached',connection,user_id:targetId}];
  await render();await click(button('admin.managedMailboxes.revoke'));assert.equal(revoked.length,0);assert.ok(confirmed.message.includes('removalNotice'));
  await React.act(async()=>confirmed.onConfirm());assert.deepEqual(revoked,['assignment']);
 });
 test('shows connection and attachment failures and offers retry',async()=>{
  rows=[{id:'assignment',name:'Team',email_address:connection.email_address,state:'active',status:'blocked',last_error:'conflict',connection,user_id:targetId}];
  await render();assert.ok(document.body.textContent.includes('admin.managedMailboxes.conflict'));
  await click(button('admin.managedMailboxes.retry'));assert.deepEqual(retried,['assignment']);
 });
 test('failed initial loading offers a retry without losing the form',async()=>{
  api.admin.managedMailboxes.list=async()=>{throw new Error('Temporary failure');};await render();assert.ok(document.querySelector('[role=alert]'));
  api.admin.managedMailboxes.list=async()=>[];await click(button('common.retry'));assert.equal(document.querySelector('[role=alert]'),null);
 });
 test('a failed destructive operation rejects confirmation and leaves the assignment visible',async()=>{
  rows=[{id:'assignment',name:'Team',email_address:connection.email_address,state:'active',status:'attached',connection,user_id:targetId}];
  api.admin.managedMailboxes.revoke=async()=>{throw new Error('Temporary failure');};
  await render();await click(button('admin.managedMailboxes.revoke'));
  await React.act(async()=>assert.rejects(()=>confirmed.onConfirm(),/Temporary failure/));
  assert.ok(document.querySelector('[role=alert]').textContent.includes('Temporary failure'));
  assert.ok(document.body.textContent.includes(connection.email_address));
 });

});
