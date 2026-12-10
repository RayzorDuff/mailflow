// Render test for Microsoft sign-in settings and MailFlow's built-in app (#674): what
// Settings > Email providers shows administrators in each state the server reports, the
// admin's switch for the shared app, and the add-account note for Outlook.com addresses.
//
// Same loader hooks as ProfileModal.render.test.js: node --test cannot parse JSX, and
// react-i18next is stubbed so t() returns its key.

import { test, describe, afterEach } from 'node:test';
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
const GoogleSignIn = (await import('./GoogleSignIn.jsx')).default;
const SignInAgainDialog = (await import('./SignInAgainDialog.jsx')).default;
let root;
afterEach(async () => { if (root) await React.act(async () => root.unmount()); root = null; });
const button = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
const click = el => React.act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
async function render() {
  await React.act(async () => { root = createRoot(document.getElementById('root')); root.render(React.createElement(GoogleSignIn)); });
}
describe('Google application selection', () => {
  test('shows organization labels and sends the selected client identity', async () => {
    api.getGoogleClients = async () => [{ clientId: 'personal', label: 'Personal Gmail' }, { clientId: 'workspace', label: 'Workspace Gmail' }];
    await render();
    const select = document.querySelector('select');
    assert.deepEqual([...select.options].map(o => o.textContent), ['Personal Gmail', 'Workspace Gmail']);
    await React.act(async () => { select.value = 'workspace'; select.dispatchEvent(new window.Event('change', { bubbles: true })); });
    let destination;
    const original = window.HTMLAnchorElement.prototype.click;
    window.HTMLAnchorElement.prototype.click = function () { destination = new URL(this.href); };
    try { await click(button('accountErrors.signInDialog.continueGoogle')); }
    finally { window.HTMLAnchorElement.prototype.click = original; }
    assert.equal(destination.searchParams.get('clientId'), 'workspace');
    assert.equal(destination.pathname, '/oauth/google');
    assert.equal(button('accountErrors.signInDialog.continueGoogle').disabled, true);
  });
  test('retries an API failure without selecting an implicit fallback', async () => {
    let attempts = 0;
    api.getGoogleClients = async () => { if (++attempts === 1) throw new Error('Unavailable'); return [{ clientId: 'personal', label: 'Personal Gmail' }]; };
    await render();
    assert.ok(document.querySelector('[role=alert]'));
    assert.equal(button('accountErrors.signInDialog.continueGoogle').disabled, true);
    await click(button('common.retry'));
    assert.equal(button('accountErrors.signInDialog.continueGoogle').disabled, false);
    assert.ok(document.body.textContent.includes('Personal Gmail'));
    assert.equal(attempts, 2);
  });
  test('rejects a malformed application list', async () => {
    api.getGoogleClients = async () => ({ error: 'bad response' });
    await render(); assert.ok(document.querySelector('[role=alert]'));
    assert.equal(button('accountErrors.signInDialog.continueGoogle').disabled, true);
  });
  test('offers retry when no enabled applications are available', async () => {
    api.getGoogleClients = async () => [];
    await render(); assert.ok(button('common.retry'));
    assert.equal(button('accountErrors.signInDialog.continueGoogle').disabled, true);
  });
  test('SignInAgainDialog offers explicit replacement reauthorization when configured by admin', async () => {
    api.getGoogleAccountReplacement = async () => ({
      currentLabel: 'Legacy Workspace',
      replacement: { clientId: 'replacement-client', label: 'New Workspace' },
    });
    await React.act(async () => {
      root = createRoot(document.getElementById('root'));
      root.render(React.createElement(SignInAgainDialog, {
        account: { id: '22222222-2222-4222-8222-222222222222', email_address: 'member@example.invalid', oauth_provider: 'google' },
        onClose: () => {},
      }));
    });
    await React.act(async () => {});
    assert.ok(document.body.textContent.includes('googleSignIn.replacementTitle'));
    let destination;
    const original = window.HTMLAnchorElement.prototype.click;
    window.HTMLAnchorElement.prototype.click = function () { destination = new URL(this.href); };
    try { await click(button('googleSignIn.reauthorizeWith')); }
    finally { window.HTMLAnchorElement.prototype.click = original; }
    assert.equal(destination.pathname, '/oauth/google');
    assert.equal(destination.searchParams.get('accountId'), '22222222-2222-4222-8222-222222222222');
    assert.equal(destination.searchParams.get('clientId'), 'replacement-client');
    assert.equal(destination.searchParams.get('replaceClient'), '1');
  });
});
