# Scoped administrative machine credentials

Proposal: https://github.com/maathimself/mailflow/issues/851 (maintainer feedback pending).
Dependency: managed individual mailbox assignments, fork PR #2, pinned at 06a7d4397578e6a8c98ab5ee00195757e22faf27.
This is a separate fork contribution; no change to personal API token authority or to interactive administrative authentication.

## Security contract

Follow the reviewed patterns in upstream #617/#664/#732: default-off opt-in, fresh administrator confirmation for issuance, cryptographically random credentials shown once, hash-only persistence, finite expiry, explicit revocation, rate and body-size limits, exact method/path allowlists and sanitized auditing. Use a distinct machine principal, not a fabricated administrator session. Recognized invalid credentials must fail closed without cookie fallback. Preserve proxy compatibility for unrelated authorization headers. Never grant personal tokens administrative routes or machine credentials personal mail routes.

Initial permissions are limited to creating, reading status of, retrying, rotating and revoking managed mailbox assignments. Restrict each credential to explicit authorized assignment/recipient boundaries; enforce scope in the transaction, not only in middleware. Define stable external request identifiers and reject inconsistent replay. Recheck credential validity and policy at mutation time; serialize revocation and concurrent mutations. No arbitrary user creation, role grants, mailbox content, sending, personal account management or direct invocation of the completed-authentication hook. Pending identities still require normal admission and MFA.

Reuse PR #2 managed mailbox services with explicit actor attribution and existing connection policy, encryption and ownership checks. Do not introduce provider account creation or organization-specific logic. Design restore behavior to prevent resurrecting revoked credentials or assignments; document recovery requirements before outbound operations resume.

## Acceptance

- Separate service credential issuance/revocation UI or reviewed existing admin extension; fresh confirmation and policy-change race tests.
- Default-off, invalid/expired/revoked/wrong-scope and cross-boundary denials; no cookie fallback; exact-route tests including all unrelated routes.
- Synthetic lifecycle create/status/retry/rotate/revoke, duplicate and conflicting retries, concurrent revoke/mutation, no secret leakage, personal account preservation, normal authentication/MFA.
- PostgreSQL migrations and restore classification, backup/recovery and credential revocation review.
- Versioned minimal HTTP contract with synthetic examples; no provider-specific adapter in this contribution.
- Full regression, lint/build and dependency audit on accepted candidate; separate compatibility checks with PR #1.

## Implemented model

Migration 0083 adds named clients with immutable explicit scopes/recipient grants,
hashed expiring credentials, single-client assignment grants and keyed retry receipts.
The API uses a distinct `mfam_` bearer principal before body/session middleware and
never constructs a browser or administrator session. Client-wide transaction locks
serialize receipt lookup, authorization and managed mailbox changes; shared policy
and issuer locks serialize disable/demotion. Credential replacement revokes old
secrets atomically while retaining the client's grant/receipt namespace. An admin
may explicitly transfer assignments from an irrevocably revoked client to a new one.

The administrator interface extends Users. Fresh confirmation reuses existing
password/TOTP/SSO confirmation and rechecks the current role, sign-in snapshot,
provider/identity and policy at issuance. Service credentials remain independent
after issuance; issuer password/MFA changes alone do not revoke them. Demotion,
client revocation, API disable, expiry and deletion do. Native backup excludes all
machine credentials and preserves clients/grants/receipts; external SQL-dump
recovery must remove credentials before network activation.

PR #2 services accept an optional transaction client in this contribution. Retry
is restricted to its specific assignment; otherwise a machine operation could
attach other pending assignments for that same user. Normal login attachment
retains its existing all-eligible-assignment behavior. These changes occur only
on PR #3; frozen PR #2 is unchanged.

See [operator and HTTP contract](../admin-machine-provisioning.md). This is runtime
fork implementation with regression coverage, not maintainer approval. Do not merge, deploy or submit upstream without separate operator approval. Keep PR #1 and #2 frozen.
