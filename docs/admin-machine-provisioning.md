# Administrative machine provisioning

This optional feature lets a trusted provisioning tool manage explicitly granted
individual IMAP/SMTP assignments without storing an administrator's password or
browser session. It builds on managed individual mailboxes. It does not create
provider mailboxes, manage users or roles, read/send mail, or manage personal
connections. Upstream proposal #851 is awaiting maintainer feedback; this is a
fork implementation, not an accepted upstream API.

## Administrator setup

Open **Settings → Users → Machine provisioning credentials**. The API starts off.
Enable it with fresh password, authenticator or SSO confirmation according to the
existing sign-in policy. SSO confirmation uses the existing provider reauthentication
flow, counts once within ten minutes and requires provider `auth_time`; an enabled
local authenticator is also required when the normal confirmation flow asks for it.
The form can be revisited after that provider confirmation.

Create a named provisioning client. Choose each allowed operation and exact
recipients for future assignments (existing users, unused invitations or an exact
OIDC provider/issuer/subject). Optionally grant specific existing assignment IDs.
Recipient permission allows creating new assignments; it does not grant access
to other assignments for that user. A client can access only assignments it creates
or an administrator explicitly grants. No email/domain matching is performed.

The bearer secret is shown once. Keep it in the consuming tool's protected secret
store. MailFlow stores only its SHA-256 hash and never returns it again. The UI
keeps a newly issued secret in memory only and discards it on dismissal, leaving
the panel, a screen lock or user change. Do not put secrets in URLs or logs.
Credentials expire after 1, 7, 30 or 90 days (SSO-confirmed credentials: at most 30).

**Replace credential** requires fresh confirmation, revokes all old secrets for
that client and issues one replacement in the same transaction. Client ID,
assignment grants and idempotency receipts remain stable. Update the external
secret store immediately; there is no overlap period or recovery of a lost secret.

**Revoke client credentials** permanently stops that client's API access while
preserving its mailbox assignments and mail. Revoked clients cannot be re-enabled.
An administrator can explicitly grant their assignments to a new client; grants
held by an active client must be revoked first. **Disable** revokes every existing
machine credential. Re-enabling does not reactivate those old secrets. Demoting
the issuing administrator permanently revokes their clients; deleting that
administrator cascades their client records. Machine credentials are independent
service credentials after issuance: changing the issuer's password or MFA alone
does not revoke them. Revoke the client or disable the API as part of offboarding.

## Version 1 HTTP contract

Use TLS and `Authorization: Bearer mfam_<secret>`. Interactive cookies and ordinary
`mfat_` personal tokens cannot authorize these endpoints. Machine secrets cannot
access other routes or issue credentials, and never create an administrator session.
The exact method and path are required (no trailing slash or encoded aliases).
JSON request bodies are limited to 64 KiB; compressed bodies are not accepted.

| Method and path | Permission | JSON body |
| --- | --- | --- |
| `POST /api/machine/v1/managed-mailboxes` | `mailboxes:create` | `{target, configuration}` |
| `GET /api/machine/v1/managed-mailboxes/:id` | `mailboxes:status` | None |
| `POST /api/machine/v1/managed-mailboxes/:id/retry` | `mailboxes:retry` | `{}` |
| `POST /api/machine/v1/managed-mailboxes/:id/rotate` | `mailboxes:rotate` | `{configuration}` |
| `POST /api/machine/v1/managed-mailboxes/:id/revoke` | `mailboxes:revoke` | `{deleteCachedMail: true}` |

For every POST, send a unique `Idempotency-Key` containing 1–100 ASCII letters,
digits, dots, underscores, colons or hyphens. Reuse the exact key and JSON body
after a lost response. Canonical object-key ordering is ignored; changed content,
including credentials, conflicts with the old key (409). A key is client-wide and
cannot be reused for a different operation or assignment. MailFlow stores a keyed
fingerprint and sanitized receipt, not the submitted password/body. Receipts survive
credential replacement. Replays return the original receipt; GET returns current
status. In particular, replaying an old create cannot resurrect a revoked mailbox.
Each client retains up to 10,000 receipts; reaching the limit requires administrator
review and a new explicitly granted client, rather than silently forgetting retries.

Example creation body (synthetic data; substitute the administrator-approved UUID):

```json
{
  "target": {"userId": "11111111-1111-4111-8111-111111111111"},
  "configuration": {
    "name": "Individual mailbox",
    "email_address": "volunteer@example.test",
    "imap_host": "imap.example.test", "imap_port": 993,
    "smtp_host": "smtp.example.test", "smtp_port": 587, "smtp_tls": "STARTTLS",
    "auth_user": "volunteer@example.test", "auth_pass": "REPLACE_IN_SECRET_STORE"
  }
}
```

Other targets are `{inviteId}` and `{providerId, subject}`. The administrator grants
the issuer at issuance; a changed provider issuer requires administrator review.
Configuration follows the managed-mailbox UI: full non-secret connection settings
on rotation, omit passwords to keep stored values. MailFlow retains normal DNS,
SSRF, TLS, encryption and duplicate-account protections. Personal conflicts are
reported for administrator/owner reconciliation; no account is silently converted.

An existing explicitly approved user can receive an assignment immediately.
Invitation/OIDC assignments remain pending until completed normal admission and
MFA. Machine retry cannot claim them or invoke a public attachment/authentication
hook. Retrying one assignment never attaches other eligible assignments.

Responses contain only assignment ID, address, assignment/connection status,
account ID and a sanitized error category. No connection passwords or raw provider
errors are returned. Success is 201 for create, otherwise 200; a failed/blocked
provider attachment can still return an assignment status requiring correction.
401 denotes unusable credentials, 403 a route/scope/recipient denial, 404 an
assignment outside the grant or no longer present, 409 a conflict, 413 an oversized
body, 429 a rate limit (with `Retry-After`), and 503 temporary unavailability.
Validation errors use 400. Correct a refused operation before retrying with a new
key; a lost successful response should always retry its original key.

Authentication is rate-limited separately from human sign-in: failed guesses use
an IP budget, valid requests use credential and client budgets (300 requests per
five minutes each). Failed traffic does not consume a valid credential's budget.
Successful operations and replay receipts are audited using client/credential IDs,
never request bodies, secrets or credential hashes. Administrative lifecycle events
use the existing security log. Credential validity, API policy, issuer role, scope
and assignment grants are checked under transaction locks before operation commit;
revocation serializes with mutations. An operation already authorized and in flight
may complete before a concurrent revocation takes effect.

## Revocation, recovery and limits

Revoking an assignment explicitly deletes its local account/cache/scheduled messages
and clears stored mailbox credentials; it does not delete provider-hosted messages
or unrelated personal accounts. Client credential revocation instead stops machine
access and preserves assignments. Neither action revokes provider-side passwords,
recalls already downloaded data or invalidates other personal browser sessions.
See the [managed mailbox guide](managed-mailboxes.md).

Native setup/full backups include clients, grants and retry receipts, but exclude
all machine credentials as transient. Native restore removes existing credentials;
issue replacements with fresh administrator confirmation. Restored policy or client
metadata alone cannot authenticate a machine. Whole-database SQL dumps do contain
credential hashes: an external recovery system MUST clear
`admin_machine_credentials` before enabling network access, just as it clears
sessions and personal tokens. Do not start an externally restored image before
this cleanup. Review assignment offboarding decisions after an older snapshot and
reconcile provider state before retrying any operation. This is not an external
entitlement ledger or automatic provider reconciliation engine.

Human approval, provider account creation and external workflow orchestration
remain the consuming application's responsibility. Provider OAuth enhancements,
shared mailbox ownership, machine user/role administration and product-specific
adapters are outside this contribution.
