// Settings conventions shared by the provisioning panels, copied from AdminPanel
// and ApiTokensSection. Theme tokens and the global focus-visible ring remain authoritative.
export const settings = {
  card: { background: 'var(--bg-secondary)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 24px', marginBottom: 20, minWidth: 0, overflowWrap: 'anywhere' },
  title: { fontSize: 15, fontWeight: 600, margin: '0 0 8px' },
  description: { fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6, margin: '0 0 16px' },
  label: { display: 'block', fontSize: 12, color: 'var(--text-secondary)', minWidth: 0 },
  input: { display: 'block', width: '100%', padding: '9px 12px', background: 'var(--bg-tertiary)', border: '1px solid var(--border)', borderRadius: 7, color: 'var(--text-primary)', fontSize: 13, boxSizing: 'border-box', marginTop: 5 },
  secondary: { padding: '8px 16px', background: 'var(--bg-tertiary)', border: '1px solid var(--border)', borderRadius: 7, color: 'var(--text-secondary)', fontSize: 13, cursor: 'pointer' },
  primary: { padding: '8px 16px', background: 'var(--accent)', border: '1px solid var(--accent)', borderRadius: 7, color: 'var(--accent-text)', fontSize: 13, fontWeight: 500, cursor: 'pointer' },
  actions: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 14 },
  fieldset: { border: 0, padding: 0, margin: 0, minWidth: 0 },
  error: { padding: '10px 14px', background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.3)', borderRadius: 8, color: 'var(--red)', fontSize: 13, marginBottom: 16 },
  notice: { padding: '10px 14px', background: 'var(--bg-tertiary)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-secondary)', fontSize: 13, marginBottom: 16 },
  meta: { fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6, overflowWrap: 'anywhere' },
};
export const buttonStyle = (primary, disabled) => ({ ...settings[primary ? 'primary' : 'secondary'], ...(disabled ? { opacity: 0.6, cursor: 'not-allowed' } : {}) });
