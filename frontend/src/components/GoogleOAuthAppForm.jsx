import { useTranslation } from 'react-i18next';
import ToggleRow from './SettingsToggleRow.jsx';

export const OAUTH_INPUT_STYLE = {
  width: '100%',
  padding: '9px 12px',
  background: 'var(--bg-tertiary)',
  border: '1px solid var(--border)',
  borderRadius: 7,
  color: 'var(--text-primary)',
  fontSize: 13,
  transition: 'border-color 0.15s',
  boxSizing: 'border-box',
};

export const OAUTH_MONO_INPUT_STYLE = {
  ...OAUTH_INPUT_STYLE,
  fontFamily: 'JetBrains Mono, monospace',
  fontSize: 12,
};

export const OAUTH_SELECT_STYLE = {
  ...OAUTH_INPUT_STYLE,
  appearance: 'none',
  WebkitAppearance: 'none',
  paddingRight: 34,
  cursor: 'pointer',
};

export const OAUTH_PRIMARY_BUTTON_STYLE = {
  padding: '8px 16px',
  background: 'var(--accent)',
  border: 'none',
  borderRadius: 8,
  color: 'var(--accent-text)',
  cursor: 'pointer',
  fontSize: 13,
  fontWeight: 500,
};

export const OAUTH_SECONDARY_BUTTON_STYLE = {
  padding: '8px 14px',
  background: 'transparent',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  fontSize: 13,
  fontWeight: 500,
};

export const OAUTH_COMPACT_BUTTON_STYLE = {
  padding: '6px 12px',
  background: 'transparent',
  border: '1px solid var(--border)',
  borderRadius: 7,
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 500,
};

export const OAUTH_COMPACT_DANGER_BUTTON_STYLE = {
  ...OAUTH_COMPACT_BUTTON_STYLE,
  color: 'var(--red)',
  borderColor: 'rgba(248,113,113,0.35)',
};

export function OAuthField({ label, htmlFor, required = false, note, style, children }) {
  return (
    <div style={{ marginBottom: 14, ...style }}>
      <label
        htmlFor={htmlFor}
        style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5, fontWeight: 500 }}
      >
        {label} {required && <span aria-hidden="true" style={{ color: 'var(--red)' }}>*</span>}
      </label>
      {children}
      {note && (
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 5, lineHeight: 1.5 }}>
          {note}
        </div>
      )}
    </div>
  );
}

export function OAuthStatusPill({ active, label }) {
  return (
    <span
      data-status={active ? 'on' : 'off'}
      style={{
        display: 'inline-block',
        fontSize: 11,
        padding: '3px 8px',
        borderRadius: 20,
        fontWeight: 500,
        whiteSpace: 'nowrap',
        background: active ? 'rgba(74,222,128,0.1)' : 'var(--bg-elevated)',
        color: active ? 'var(--green)' : 'var(--text-tertiary)',
        border: `1px solid ${active ? 'rgba(74,222,128,0.25)' : 'var(--border)'}`,
      }}
    >
      {label}
    </span>
  );
}

export function OAuthMessage({ tone = 'success', title, children, action, style }) {
  const isError = tone === 'error';
  const isWarning = tone === 'warning';
  const background = isError
    ? 'rgba(248,113,113,0.1)'
    : isWarning
      ? 'rgba(251,191,36,0.1)'
      : 'rgba(74,222,128,0.1)';
  const borderColor = isError
    ? 'rgba(248,113,113,0.3)'
    : isWarning
      ? 'rgba(251,191,36,0.35)'
      : 'rgba(74,222,128,0.2)';
  const color = isError
    ? 'var(--red)'
    : isWarning
      ? 'var(--text-secondary)'
      : 'var(--green)';

  return (
    <div
      role={isError ? 'alert' : isWarning ? 'note' : 'status'}
      style={{
        padding: '10px 12px',
        borderRadius: 8,
        fontSize: 13,
        lineHeight: 1.5,
        background,
        border: `1px solid ${borderColor}`,
        color,
        overflowWrap: 'anywhere',
        ...style,
      }}
    >
      {title && (
        <div style={{ fontSize: 12, fontWeight: 600, color: isWarning ? 'var(--amber)' : color, marginBottom: 4 }}>
          {title}
        </div>
      )}
      <div>{children}</div>
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function OAuthSelect({ id, value, disabled = false, onChange, children, style, ...props }) {
  return (
    <div style={{ position: 'relative' }}>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={onChange}
        style={{
          ...OAUTH_SELECT_STYLE,
          opacity: disabled ? 0.65 : 1,
          cursor: disabled ? 'not-allowed' : 'pointer',
          ...style,
        }}
        {...props}
      >
        {children}
      </select>
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{
          position: 'absolute',
          right: 11,
          top: '50%',
          transform: 'translateY(-50%)',
          color: 'var(--text-tertiary)',
          pointerEvents: 'none',
        }}
      >
        <polyline points="6 9 12 15 18 9" />
      </svg>
    </div>
  );
}

// Reusable Google OAuth application configuration form shared by both the
// default Gmail / Google Workspace app and additional Google applications.
export default function GoogleOAuthAppForm({
  idPrefix,
  dataForm,
  header,
  guide,
  values,
  onChange,
  showLabel = false,
  labelPlaceholder,
  clientIdReadOnly = false,
  clientIdNote,
  clientIdNotice,
  clientSecretRequired = true,
  clientSecretPlaceholder,
  clientSecretNote,
  redirectUriRequired = false,
  redirectUriEditable = true,
  redirectUriPlaceholder,
  redirectUriNote,
  showEnabledToggle = false,
  enabledLabel,
  enabledDesc,
  onSubmit,
  submitLabel,
  busy = false,
  busyLabel,
  secondaryAction,
  message,
}) {
  const { t } = useTranslation();

  const readOnlyInputStyle = {
    ...OAUTH_MONO_INPUT_STYLE,
    opacity: 0.78,
    cursor: 'not-allowed',
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.(e);
      }}
      noValidate
      data-google-oauth-form={dataForm}
    >
      {header}
      {guide}

      {showLabel && (
        <OAuthField
          label={t('mailSignIn.google.applicationLabel')}
          htmlFor={`${idPrefix}-label`}
          required
        >
          <input
            id={`${idPrefix}-label`}
            value={values.label || ''}
            disabled={busy}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder={labelPlaceholder}
            style={OAUTH_INPUT_STYLE}
          />
        </OAuthField>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <OAuthField
          label={t('admin.integrations.google.clientId')}
          htmlFor={`${idPrefix}-client-id`}
          required
          note={clientIdNote}
        >
          <input
            id={`${idPrefix}-client-id`}
            value={values.clientId || ''}
            readOnly={clientIdReadOnly}
            aria-readonly={clientIdReadOnly || undefined}
            disabled={busy}
            onChange={(e) => onChange({ clientId: e.target.value })}
            placeholder={t('admin.integrations.google.clientIdPh')}
            style={clientIdReadOnly ? readOnlyInputStyle : OAUTH_MONO_INPUT_STYLE}
          />
        </OAuthField>

        <OAuthField
          label={t('admin.integrations.google.clientSecret')}
          htmlFor={`${idPrefix}-client-secret`}
          required={clientSecretRequired}
          note={clientSecretNote}
        >
          <input
            id={`${idPrefix}-client-secret`}
            type="password"
            autoComplete="new-password"
            value={values.clientSecret || ''}
            disabled={busy}
            onChange={(e) => onChange({ clientSecret: e.target.value })}
            placeholder={clientSecretPlaceholder || t('admin.integrations.google.clientSecretPh')}
            style={OAUTH_MONO_INPUT_STYLE}
          />
        </OAuthField>
      </div>

      {clientIdNotice && <div style={{ marginBottom: 14 }}>{clientIdNotice}</div>}

      <OAuthField
        label={t('admin.integrations.google.redirectUri')}
        htmlFor={`${idPrefix}-redirect-uri`}
        required={redirectUriEditable && redirectUriRequired}
        note={redirectUriNote}
      >
        <input
          id={`${idPrefix}-redirect-uri`}
          value={values.redirectUri || ''}
          readOnly={!redirectUriEditable}
          aria-readonly={!redirectUriEditable || undefined}
          disabled={busy}
          onChange={redirectUriEditable ? (e) => onChange({ redirectUri: e.target.value }) : undefined}
          placeholder={redirectUriPlaceholder}
          style={redirectUriEditable ? OAUTH_MONO_INPUT_STYLE : { ...OAUTH_MONO_INPUT_STYLE, opacity: 0.85, cursor: 'default' }}
        />
      </OAuthField>

      {showEnabledToggle && (
        <div style={{ marginBottom: 14 }}>
          <ToggleRow
            label={enabledLabel}
            desc={enabledDesc}
            checked={!!values.enabled}
            onChange={(enabled) => onChange({ enabled })}
            disabled={busy}
          />
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
        <button
          type="submit"
          disabled={busy}
          style={{
            ...OAUTH_PRIMARY_BUTTON_STYLE,
            cursor: busy ? 'not-allowed' : 'pointer',
            opacity: busy ? 0.7 : 1,
          }}
        >
          {busy ? (busyLabel || t('common.saving')) : submitLabel}
        </button>

        {secondaryAction && (
          <button
            type="button"
            onClick={secondaryAction.onClick}
            disabled={busy || secondaryAction.disabled}
            style={{
              ...OAUTH_SECONDARY_BUTTON_STYLE,
              cursor: (busy || secondaryAction.disabled) ? 'not-allowed' : 'pointer',
              opacity: (busy || secondaryAction.disabled) ? 0.7 : 1,
            }}
          >
            {secondaryAction.label}
          </button>
        )}
      </div>

      {message?.text && (
        <OAuthMessage tone={message.tone || 'success'} style={{ marginTop: 12 }}>
          {message.text}
        </OAuthMessage>
      )}
    </form>
  );
}
