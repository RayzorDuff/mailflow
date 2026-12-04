// Render test for Microsoft sign-in settings and MailFlow's built-in app (#674): what
// Settings > Email providers shows administrators in each state the server reports, the
// admin's switch for the shared app, and the add-account note for Outlook.com addresses.
//
// Same loader hooks as ProfileModal.render.test.js: node --test cannot parse JSX, and
// react-i18next is stubbed so t() returns its key.

import { test, beforeEach, afterEach } from 'node:test';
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
const Panel = (await import('./AdminPanel.jsx')).default;
const {useStore} = await import('../store/index.js');
let root;
beforeEach(()=>{
 useStore.setState({user:{id:'admin',isAdmin:true},accounts:[],adminTab:'users',showAdmin:true});
 api.admin.getSettings=async()=>({settings:{registration_open:'false'}});
 api.admin.getUsers=async()=>({users:[],total:0});api.admin.getInvites=async()=>({invites:[],total:0});api.admin.oidc.getProviders=async()=>({providers:[]});
 api.admin.managedMailboxes.list=async()=>[{id:'assignment',name:'Mailbox',email_address:'test@example.invalid',state:'active',status:'pending',connection:{}}];
});
afterEach(async()=>{if(root)await React.act(async()=>root.unmount());root=null;});
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
const click=el=>React.act(async()=>{el.focus();el.click();});
const key=(value,shiftKey=false)=>React.act(async()=>document.dispatchEvent(new window.KeyboardEvent('keydown',{key:value,shiftKey,bubbles:true,cancelable:true})));
async function render(){await React.act(async()=>{root=createRoot(document.getElementById('root'));root.render(React.createElement(Panel));});await click(button('admin.managedMailboxes.title'));}
test('mailbox confirmation has a dialog name, traps focus and restores the invoking button',async()=>{
 await render();const revoke=button('admin.managedMailboxes.revoke');await click(revoke);
 const dialog=document.querySelector('[role=dialog]');assert.ok(dialog);assert.equal(dialog.getAttribute('aria-label'),'admin.managedMailboxes.revoke');assert.equal(dialog.getAttribute('aria-modal'),'true');
 assert.equal(document.activeElement.textContent,'common.cancel');await key('Tab',true);assert.equal(document.activeElement.textContent,'admin.managedMailboxes.revoke');await key('Tab');assert.equal(document.activeElement.textContent,'common.cancel');
 await key('Escape');assert.equal(document.querySelector('[role=dialog]'),null);assert.equal(document.activeElement,revoke);
});
