# Managed mailbox integration boundary

This feature works through MailFlow's own administrator UI without an external
provisioning platform. Core assignment operations are reusable within the trusted
server process:

| Operation | Contract |
| --- | --- |
| `createManagedMailbox(actorId, target, configuration)` | Validate and encrypt a mailbox; target exactly one existing user, invitation, or stable provider identity. |
| `attachManagedMailboxes(userId)` | Internal completed-authentication hook; bind eligible pending targets and attach idempotently. Not a public admission/identity-verification API. |
| `rotateManagedMailbox(id, configuration)` | Update full non-secret configuration and any replacement credentials; omitted credentials remain stored. |
| `retryManagedMailbox(id)` | Retry a user-bound assignment. Pending identities still require completed normal authentication/MFA. |
| `revokeManagedMailbox(id)` | Revoke, erase stored configuration and remove its local account/cache; callers disconnect the returned account IDs. |

The built-in HTTP endpoints require an authenticated administrator session and
MailFlow's CSRF/screen-lock checks. Ordinary personal API tokens cannot access
them. Browser session cookies are not a machine-to-machine integration contract.
External software should not scrape/copy cookies, write MailFlow tables directly
or bypass normal admission/MFA by calling the internal authentication hook.

A narrowly scoped administrative machine API is implemented as a separate stacked
contribution in fork PR #3; see [machine provisioning](../admin-machine-provisioning.md).
The PR #2 baseline remains independent. That API uses its own bearer principal,
explicit grants and retry receipts, rather than this session HTTP interface.

The separate contribution
provides an explicit permission/lifetime/revocation/audit design. It is not a
prerequisite for the independently reviewable individual-mailbox feature.
Provider account creation, organization-specific approval/offboarding workflows
and reconciliation against an external directory remain responsibilities of the
external system. No such adapter is included in this contribution.
