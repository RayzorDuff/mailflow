import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../utils/api.js';
import { SignInResult } from './MicrosoftDeviceCode.jsx';
import {
  OAUTH_COMPACT_BUTTON_STYLE,
  OAUTH_INPUT_STYLE,
  OAUTH_PRIMARY_BUTTON_STYLE,
  OAUTH_SECONDARY_BUTTON_STYLE,
  OAuthField,
  OAuthMessage,
  OAuthSelect,
} from './GoogleOAuthAppForm.jsx';

// "Sign in with Google" inside Add account: Google's own page opens in a new tab, and the
// outcome comes back once the server has waited for the mailbox's first connection, as for
// Microsoft. onDone after the outcome; onCancel to go back.
export default function GoogleSignIn({ onSignedIn, onDone, onCancel }) {
  const { t } = useTranslation();
  const [clients, setClients] = useState(null);
  const [clientId, setClientId] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api.getGoogleClients().then(apps => {
      if (!active) return;
      if (!Array.isArray(apps) || apps.some(app => !app || typeof app.clientId !== 'string' || typeof app.label !== 'string')) throw new Error('Invalid Google application list');
      setClients(apps);
      setClientId(apps[0]?.clientId || '');
    }).catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [loadAttempt]);
  const [state, setState] = useState(null); // null | 'waiting' | { result } | { error }

  useEffect(() => {
    const handle = (e) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === 'oauth_success' && e.data?.provider === 'google') {
        const result = { accountId: e.data.accountId, email: e.data.email, connection: e.data.connection || 'connecting', code: e.data.code, error: e.data.detail };
        setState({ result });
        onSignedIn?.(result);
      } else if (e.data?.type === 'oauth_error') {
        setState({ error: e.data.error });
      }
    };
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one listener for the view's life

  const openGoogle = () => {
    setState('waiting');
    // A real anchor click, as for the other sign-ins: window.open is intercepted by some
    // browser extensions.
    const a = document.createElement('a');
    a.href = '/oauth/google?' + new URLSearchParams({ clientId });
    a.target = '_blank';
    a.rel = 'opener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const canContinue = !!clientId && state !== 'waiting';

  return (
    <div className="mf-signin-form">
      <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 14 }}>{t('googleSignIn.title')}</div>
      <div data-google-sign-in style={{ padding: 14, borderRadius: 8, background: 'var(--bg-elevated)', border: '1px solid var(--border)' }}>
        {state?.result ? (
          <SignInResult provider="google" result={state.result} onSignedIn={onSignedIn} onDone={onDone} onSignInAgain={() => setState(null)} />
        ) : (
          <>
            {state?.error && (
              <OAuthMessage tone="error" style={{ marginBottom: 12 }}>
                {t('accountErrors.signInFailed')}: {state.error}
              </OAuthMessage>
            )}
            {state === 'waiting' && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>{t('accountErrors.signInDialog.waitingGoogle')}</div>
            )}
            {(loadError || clients?.length === 0) && (
              <OAuthMessage
                tone="error"
                style={{ marginBottom: 12 }}
                action={(
                  <button
                    type="button"
                    onClick={() => { setLoadError(false); setClients(null); setClientId(''); setLoadAttempt(n => n + 1); }}
                    style={OAUTH_COMPACT_BUTTON_STYLE}
                  >
                    {t('common.retry')}
                  </button>
                )}
              >
                {t('accountErrors.signInFailed')}
              </OAuthMessage>
            )}
            {clients?.length === 1 && (
              <OAuthField label={t('googleSignIn.application')}>
                <div style={{ ...OAUTH_INPUT_STYLE, opacity: 0.9 }}>{clients[0].label}</div>
              </OAuthField>
            )}
            {clients?.length > 1 && (
              <OAuthField
                label={t('googleSignIn.application')}
                htmlFor="google-oauth-application"
                note={t('googleSignIn.applicationHint')}
              >
                <OAuthSelect
                  id="google-oauth-application"
                  value={clientId}
                  disabled={state === 'waiting'}
                  onChange={e => setClientId(e.target.value)}
                >
                  {clients.map(app => (
                    <option key={app.clientId} value={app.clientId} style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>
                      {app.label}
                    </option>
                  ))}
                </OAuthSelect>
              </OAuthField>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={openGoogle}
                disabled={!canContinue}
                style={{
                  ...OAUTH_PRIMARY_BUTTON_STYLE,
                  cursor: canContinue ? 'pointer' : 'not-allowed',
                  opacity: canContinue ? 1 : 0.6,
                }}
              >
                {t('accountErrors.signInDialog.continueGoogle')}
              </button>
              <button type="button" onClick={onCancel} style={OAUTH_SECONDARY_BUTTON_STYLE}>
                {t('common.cancel')}
              </button>
            </div>
          </>
        )}
      </div>
      <div style={{ marginTop: 14, fontSize: 11, color: 'var(--text-tertiary)', lineHeight: 1.6 }}>{t('googleSignIn.finePrint')}</div>
    </div>
  );
}
