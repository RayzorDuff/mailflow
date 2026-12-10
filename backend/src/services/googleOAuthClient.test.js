import { describe, expect, it } from 'vitest';
import { googleRefreshClient, selectGoogleClient } from './googleOAuthClient.js';

const personal = { clientId: 'personal', clientSecret: 'personal-secret', redirectUri: 'https://example.test/oauth/google/callback' };
const work = { clientId: 'work', clientSecret: 'work-secret', redirectUri: 'https://example.test/oauth/google/callback' };

describe('Google OAuth client selection', () => {
  it('selects the original client independently of the default', () => {
    expect(googleRefreshClient({ oauth_client_id: 'work' }, [personal, work], 'personal')).toBe(work);
    expect(googleRefreshClient({ oauth_client_id: 'personal' }, [personal, work], 'work')).toBe(personal);
  });
  it('uses the legacy default only for unbound accounts', () => {
    expect(googleRefreshClient({ oauth_client_id: null }, [personal, work], 'work')).toBe(work);
    expect(googleRefreshClient({}, [personal, work], 'personal')).toBe(personal);
    expect(googleRefreshClient({ oauth_client_id: 'removed' }, [personal, work], 'personal')).toBeNull();
    expect(googleRefreshClient({ oauth_client_id: '' }, [personal, work], 'personal')).toBeNull();
  });
  it('rejects missing and ambiguous client identities', () => {
    expect(selectGoogleClient([personal], 'unknown')).toBeNull();
    expect(selectGoogleClient([personal, { ...personal, clientSecret: 'other' }], 'personal')).toBeNull();
    expect(selectGoogleClient([personal], null)).toBeNull();
  });
  it('does not select incomplete configurations', () => {
    expect(selectGoogleClient([{ ...personal, clientSecret: '' }], 'personal')).toBeNull();
    expect(selectGoogleClient([{ ...personal, redirectUri: '' }], 'personal')).toBeNull();
  });
  it('can withdraw new consent without breaking existing grants', () => {
    const disabled = { ...work, enabled: false };
    expect(selectGoogleClient([personal, disabled], 'work', { forNewConnection: true })).toBeNull();
    expect(googleRefreshClient({ oauth_client_id: 'work' }, [personal, disabled], 'personal')).toBe(disabled);
  });
});
