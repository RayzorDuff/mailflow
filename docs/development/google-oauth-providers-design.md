# Multiple Google OAuth applications — development design

Upstream discussion: https://github.com/maathimself/mailflow/issues/836
Baseline: e52c5266b7969c467c2327791a7f33f4d4557626
Status: proposal for fork review; upstream agreement pending. No runtime changes.

## Existing code and reuse
- backend/src/services/oauthEnv.js: single Google environment configuration.
- backend/src/routes/integrations.js: encrypted settings, environment defaults, admin-only mutation, authenticated capability response.
- backend/src/services/microsoftOAuthClient.js: account-type client selection, original client identity on renewal.
- backend/migrations/0069_email_accounts_oauth_client.sql: provider-neutral oauth_client_id already present.
- backend/src/routes/oauth.js: Google authorization, callback, locked account upsert, encrypted tokens and refresh.
- backend/src/routes/oauth.clientIdentity.postgres.test.js: migration, legacy backfill and concurrent reauthorization tests.
- Reuse existing IMAP/SMTP refresh and connection infrastructure; no changes to OIDC login or Microsoft behavior.

## Candidate design (subject to upstream review)
1. Add named Google client configurations with immutable identifier, unique Google client ID, encrypted secret, redirect URI, enabled-for-new-connections flag and optional audience/domain metadata. Evaluate storage in existing integration configuration versus a small dedicated table. Do not change existing Microsoft configuration.
2. Treat legacy GOOGLE_* environment values and saved Google settings as one default configuration, following existing saved-settings precedence. Do not silently overwrite or discard credentials bound to existing accounts. Before replacing the default, preserve original configuration or require explicit reconnection for affected accounts.
3. Expose only eligible configuration IDs, labels and capabilities to authenticated users. No secrets or administrative settings in user response. No built-in Google client assumed. Google verification and consent rules remain external requirements.
4. Bind selected configuration ID, client ID, callback URI, session user, repair target, nonce/state and expiry at flow start. Validate callback against the original selection, current session, expected audience and verified mailbox identity. Reject replay, disabled/removed configuration and mismatched account repair. Never accept client secret or arbitrary token endpoint from a user.
5. Persist oauth_client_id on successful account creation/relink. Resolve refresh credentials by original client ID; do not fall back to a different client for known IDs. For legacy NULL rows, use the historical default only when available and bind after successful refresh. If original client cannot be established, require explicit reauthorization; do not claim all historical grants recoverable.
6. Guard refresh writes against concurrent relink, even when client ID is unchanged (compare credential/version snapshot). Clear backoff on successful relink, preserve existing account ID and data. Configuration deletion/rotation must identify impacted accounts; disabling new connections must not silently invalidate existing grants. Review in-flight callback and refresh behavior.
7. Extend existing Add Account and admin integration UI and localization. Review backup/export/import and secret redaction for any new persistence. No new dependency without agreement.

## Regression and acceptance matrix
- Existing single-client environment-only and saved-settings installs; defaults and deletion precedence.
- Two configured clients and two Google mailboxes under one user; different users remain isolated.
- Callback bound to initiating client and session; wrong client, wrong account, replay, expired state and configuration removal denied.
- Refresh each mailbox using its own client ID/secret; unknown client fails closed; no secret leakage.
- Legacy NULL binding after successful refresh; wrong historical default requires reconnect, no destructive migration.
- Concurrent refresh vs relink with same and different clients; stale result cannot overwrite new credentials.
- Disable new connections while existing grants remain usable; rotation and explicit removal have documented effects.
- Existing Microsoft, password-based mailboxes, OAuth repair and backup/restore unaffected.
- Run backend lint/tests, frontend lint/tests and actual PostgreSQL migration tests; run isolated real Google consent/IMAP/SMTP renewal with approved test clients after mocks pass.
- No production data or credentials in fixtures. No upstream PR until maintainer feedback and review.

## Out of scope
Administrative mailbox provisioning, shared mailboxes, domain-wide delegation, built-in shared Google app, identity provider changes. These are separate proposals.

## Implemented concurrency contract (2026-12-03)

Google authorization now uses the existing transient PostgreSQL `kv_store`.
Each tab has its own state, bound to provider, session ID, user ID, application,
callback and optional repair account for ten minutes. A single DELETE RETURNING
consumes it, including denial, before exchanging a code. Sessions, state, codes
and tokens are never included in release receipts. Restores discard pending
state, as the existing backup contract already requires.

Refresh rereads the owned mailbox from SQL, selects its persisted application,
and compares the original persisted ciphertext, client and owner at update.
Returned IMAP/SMTP state contains decrypted tokens; a subsequent refresh never
compares that plaintext against ciphertext. Same-owner calls are coalesced in
process. A credential/owner/provider/client change during exchange refuses the
write and requires the connection to retry with current state. No refresh falls
back from a missing original client to another application's secret.

Repair locks the owned row and rechecks provider, client and address. Add Account
cannot bypass original-client binding for an already-connected Google mailbox.
Disabled applications reject new consent but continue renewal and owned repair.
Unused additional applications support safe in-place Client ID correction and
explicit confirmed deletion (`DELETE /api/integrations/google/clients/:clientId`).
Applications with connected accounts reject Client ID replacement and deletion
with HTTP 409 (reporting the affected account count) under a shared/exclusive
PostgreSQL advisory lock serialized with OAuth callbacks. Administrators may
designate an enabled replacement application (`replacedByClientId` /
`PUT /api/integrations/google/default/replacement`) so affected users can
explicitly reauthorize (`?accountId=...&clientId=...&replaceClient=1`) while
preserving MailFlow account IDs, cached messages and settings; once all accounts
have reauthorized, the retiring additional application can be deleted.
Password/Microsoft configuration remains independently managed. Infrastructure/release
acceptance is tracked in RootedOps #180; managed provisioning remains separate in PR #2.
