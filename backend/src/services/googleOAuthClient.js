// Pure client selection for Google mailbox OAuth. This deliberately does not
// read settings or expose secrets to clients; callers supply server-side configs.
// A disabled app remains available for existing grants, but not new consent.
export function selectGoogleClient(configs, clientId, { forNewConnection = false } = {}) {
  if (typeof clientId !== 'string' || !clientId.trim()) return null;
  const matches = configs.filter(config => config.clientId === clientId);
  if (matches.length !== 1) return null;
  const config = matches[0];
  if (!config.clientSecret || !config.redirectUri) return null;
  if (forNewConnection && config.enabled === false) return null;
  return config;
}

// Only accounts predating per-account client binding may use the legacy default.
// A known but removed client must never fall through to another app's secret.
export function googleRefreshClient(account, configs, legacyClientId) {
  return selectGoogleClient(configs, account.oauth_client_id ?? legacyClientId);
}
