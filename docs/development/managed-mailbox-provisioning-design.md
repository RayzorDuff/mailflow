# Administrator-managed mailbox provisioning — development design

Upstream discussion: https://github.com/maathimself/mailflow/issues/97
Related but intentionally separate: https://github.com/maathimself/mailflow/issues/390
Baseline: e52c5266b7969c467c2327791a7f33f4d4557626
Status: proposal for fork review; upstream open-source scope and architecture agreement pending. No runtime changes.

## Scope
Small self-hosted organizational deployments with individually assigned mailboxes. Admin can prepare an approved mailbox before the recipient's first OIDC login or attach it to an existing approved user. Keep personal mailbox connections independent. No shared-mailbox ACL or general admin impersonation. Initial implementation focuses on IMAP/SMTP credentials, not service-account delegation.

## Reuse
- backend/src/routes/accounts.js: validation, connection policy, encryption, ownership, initial IMAP connection. Extract shared creation service rather than bypass existing validations.
- backend/src/routes/oidc.js: verified identity, stable issuer/subject links, passwordless creation, session/MFA completion and connectAllForUser.
- backend/src/routes/admin.js: admin authentication, user management, invitation and audit patterns.
- Existing personal API tokens intentionally exclude admin/settings routes. Do not broaden those tokens or use copied browser cookies for automation.

## Candidate lifecycle (subject to upstream approval)
1. Represent an approved entitlement with opaque stable ID, exact OIDC issuer/subject and expected mailbox address, or explicit existing local user UUID already verified against identity; provider type, encrypted credentials, status and audit timestamps. Do not authorize by email equality alone. Pending identity entitlements must not create accounts or bypass normal OIDC admission/MFA. No raw credentials in invitation links, claims, API responses or logs.
2. Admin-only create/update/revoke operations using existing administrative session, CSRF, authorization and appropriate fresh-authentication controls. Separate narrowly scoped automation authentication design if needed; no grant to ordinary personal tokens.
3. Extract account creation logic preserving all host/port/TLS, DNS/SSRF, header, encryption and account ownership checks. Apply transaction/unique key for idempotency; use safe connection initiation after commit. Avoid duplicate or ambiguous mailbox association; existing personal mailbox with same address needs explicit reconciliation, never automatic conversion or replacement.
4. On completed authorized OIDC enrollment resolve exact issuer/subject, reconcile entitlement to local UUID, and attach mailbox before normal inbox display or show explicit pending/error status. Handle MFA completion, concurrent first login, retry and existing users. No admin grant from entitlement. Avoid background sync for unclaimed pending credentials.
5. Managed mailbox operations enforce ownership and management boundaries server-side, including edit, deletion, credential rotation, OAuth repair, exports and account aliases. Offboarding stops sync, revokes entitlement and prevents new access including existing sessions/API/cache paths; document cached-mail retention and explicit deletion policy. Do not delete provider mail or unrelated personal accounts. Review credential backup/restore and rollback.
6. Optional later Google delegated OAuth token broker only after explicit separate security review and upstream approval; no app-password generation, service-account grant or domain-wide delegation in this PR.

## Acceptance matrix
- Admin prepares mailbox for one approved identity; first authorized OIDC login shows mailbox and connects without another password.
- Existing user can receive mailbox without duplicate account; personal mailboxes remain intact.
- Wrong issuer/subject, same email from unrelated identity, unauthorized user/admin operation, replay and cross-user access denied.
- MFA and existing admission rules enforced; failed or incomplete login does not claim entitlement.
- Repeated provisioning and concurrent login result in one association; partial failure is retryable and auditable.
- Credentials encrypted; host policy and safe account response preserved; no secret disclosure to logs or clients.
- Managed credential rotation, revoke and offboarding; old sessions and API/cache access denied as appropriate; no unintended loss of personal accounts.
- Regression coverage for existing invitations, local login, OIDC, IMAP/SMTP, backup/restore; isolated synthetic test data only.

## Boundaries
No shared mailbox membership model (#390), no production deployment, no changes to Google OAuth configuration in this branch. Maintainer agreement required before implementation intended for upstream. Keep generic feature independent of any organization-specific provisioning script.
