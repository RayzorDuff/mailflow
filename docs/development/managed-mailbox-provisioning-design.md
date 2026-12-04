# Administrator-managed individual mailbox provisioning

Upstream request: https://github.com/maathimself/mailflow/issues/97
Shared mailbox scope, excluded: https://github.com/maathimself/mailflow/issues/390
Baseline: upstream 4.5.2, `7e45632765b3cf342bdd6b5fae7ac10475093966`.
Status: implemented in the fork for review; maintainer acceptance and upstream
submission remain separate. Existing shared password-mailbox insertion and
validation at `9057b3d8` are preserved and reused.

## Scope and experience

Ordinary self-hosted administrators prepare individual IMAP/SMTP mailboxes from
Users settings. Approved recipients receive them through existing user IDs,
registration invitations or exact OIDC identities. The recipient's personal
mailboxes remain independent. No external organization management software,
provider account-creation API, Google-specific capability, shared mailbox ACL,
impersonation or new machine-authentication system is required.

User/admin guide: [Managed mailboxes](../managed-mailboxes.md).

## Persistence and identity

Migration 0082 adds `managed_mailboxes` and nullable unique
`email_accounts.managed_mailbox_id`. An active pending record targets exactly one
existing user, unused invitation, or configured provider + exact issuer/subject.
Credentials are encrypted with the existing installation key before persistence;
public responses project only non-secret connection fields.

Only completed authentication/MFA claims pending invitation/federated targets.
Invitation authority is its one-use registration capability and `used_by`, not
email equality. Federated matching requires the exact provider, issuer and subject,
with the provider still enabled and configured for that issuer. No domain-based
or mutable-attribute attachment rule is added. Existing OIDC admission and
second-factor decisions execute before the attachment hook.

The registration path uses existing second-factor prompts for a managed recipient
before elevating their session; LoginPage supports the same prompts after either
registration or login. Non-managed registration retains existing behavior.

Once authenticated, the recipient is bound to their MailFlow user ID. A row lock
and savepoint permit attachment failure to preserve that binding for safe admin
retry. Administrator retry does not turn an invitation consumed before MFA into
an authenticated claim. One failed assignment does not replace a personal account
or abort another assignment's attachment.

## Conflict and concurrency model

Assignments have stable IDs. Per-target address uniqueness, row locking and the
unique account reference make attachment idempotent. A PostgreSQL write guard
serializes conflicting mailbox-address operations across managed, personal and
OAuth creation. Existing personal duplicates remain untouched. The guard prevents
a new managed account from silently replacing a personal one, including races.

Normal self-service editing ignores managed identity/credential/connection fields;
normal account removal and OAuth conversion refuse managed accounts. Existing
user-owned aliases, sending, cached reads and preferences retain their usual
ownership checks. Administrative operations cannot read a recipient's messages.
Revocation deletes only the managed local account, whose normal foreign keys
remove cached/scheduled data; ordinary ownership checks then reject further
requests from existing sessions and API tokens. IMAP teardown and generation
checks stop active/queued synchronization. A managed reconnect rereads its current
owned/enabled row so a stale queued connection cannot resurrect deleted access
or reuse rotated credentials.

Credential updates preserve account ID, cache and user preferences, update the
managed connection fields and disconnect/reconnect using current state. Provider
password changes, already-in-flight SMTP operations and historical-backup
revocation reconciliation remain outside the local assignment API.

## Interfaces and security

Existing administrator sessions, database-backed admin checks, MFA, CSRF header
protection and screen-lock gates apply. Personal API tokens do not admit any new
admin path. Operations use existing Express, PostgreSQL, encryption, validation,
connection policy, pinned DNS/SSRF protections, synchronization and security-event
mechanisms. Managed SMTP requires TLS, and no managed TLS-verification bypass is
exposed. No new dependency or external service is needed for assignment handling.

`GET/POST /api/admin/managed-mailboxes`, `PUT/DELETE /:id`, and
`POST /:id/retry` / `/:id/revoke` support the built-in UI. Destructive operations
require explicit `deleteCachedMail: true`; failures retain the existing
confirmation dialog. Stored passwords/ciphertext and raw provider error text are
not returned. Rotation accepts full non-secret configuration plus replacement
passwords; omitted passwords retain prior values. Targets/addresses are immutable:
use an explicitly reviewed removal/new assignment to change the recipient/address.

Reusable server-side operations are in `services/managedMailboxes.js`. A separate
[external integration note](managed-mailbox-integration.md) documents the current
authentication boundary; this contribution does not invent broad service tokens.

## Backup, compatibility and limitations

The existing backup classification/foreign-key ordering includes assignments.
Native full backup/restore tests verify encrypted pending/attached/revoked state,
identity linkage and original account IDs. The installation encryption key is
required. Older snapshots may predate subsequent revocations; restoring one
requires reviewing offboarding before outbound service is enabled, as with other
restored account configuration. No external entitlement ledger is introduced.

The implementation is independent of the separate multi-Google-client feature.
An isolated compatibility merge preserves both sets of ownership/client checks;
its focused regression/build evidence is recorded separately, never by changing
the first feature's accepted branch. Dependency remediation is separately
reviewable and retains existing editor/DOM packages. No production/provider
acceptance is implied by mocked or isolated PostgreSQL tests.

## Upstream review

The original issue was discussed and scope feedback is pending. This fork work
is not maintainer approval. Contribution preparation must retain the repository's
license/attribution, follow its PR template, and obtain the operator's approval
for submission/CLA decisions. No upstream PR or new upstream issue comment is
part of this work. Shared mailboxes, provider-specific provisioning, domain-wide
delegation, contact synchronization and organization orchestration stay excluded.
