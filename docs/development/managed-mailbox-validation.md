# Managed mailbox validation

This is a fork development candidate for individually assigned IMAP/SMTP
mailboxes. Upstream scope acceptance and permission to submit are still pending.
It has not been deployed or tested with live provider credentials.

## Revisions and review boundary

- Standalone runtime: `7b7c16e74596ec89f509ff024ff8e964666211f0`.
- Exact tested runtime tree: `82dc8d2e6418459c4500eff33f1cdbc67b2ae1c1`.
- Backend subtree: `538948cbbf6050f1f37a18f776eb58d87e8f8f7c`.
- Frontend subtree: `c3cdcef97079a6d32fbc4a71dfd68b08d1a6deb9`.
- Review baseline: upstream 4.5.2, `7e45632765b3cf342bdd6b5fae7ac10475093966`,
  pinned on `review/managed-mailboxes-upstream-4.5.2` without moving fork main.
- Original managed-mailbox extraction/design head
  `9057b3d8aec1de31ce1e06cc93d9b32ba54cf53c` remains an ancestor.
- Multiple-Google-client candidate `35b021c90c0fc0a2344060b9690cab69487138da`
  is not an ancestor or requirement of the standalone candidate.

Dependency security updates and their Archiver compatibility adjustment are
separate commits. The final compatible DOMPurify lockfile update addresses the
additional advisory found during this work; both full audits report zero findings.

The published Git trees were compared with the tested local trees. A subsequent
validation-document commit does not change either runtime subtree.

## Standalone acceptance

Node 22.23.5, UTC test timezone, disposable PostgreSQL 18.7, synthetic identities
and credentials, mocked provider/DNS/connection boundaries:

| Check | Result |
| --- | --- |
| Complete backend suite | 4,935 passed; three existing skips; 286 files passed, one skipped |
| Complete frontend suite | 4,875 passed; no skips; 550 suites |
| Backend and plugin-boundary lint | Passed |
| Frontend lint and production build | Passed |
| Full backend dependency audit | Zero findings |
| Full frontend dependency audit | Zero findings |
| All 11 supported locales | Coverage, translation uniqueness and hardcoded-copy checks passed |
| Patch whitespace validation | Passed |

No new managed-mailbox test is skipped in this acceptance. The backend skips are
the existing Microsoft placeholder cases and the existing Watch classification
case. PostgreSQL tests require `MAILFLOW_TEST_DATABASE_URL`; a run without that
variable is not PostgreSQL acceptance.

Twenty real-PostgreSQL managed-mailbox tests cover fresh migrations, existing
personal rows, exact recipient ownership, invitations, OIDC identities, required
MFA, concurrent/repeated attachment, conflict and configuration repair, encrypted
storage and redaction, rotation, revoke/removal, connection retry, and native
full backup/restore of pending, attached and revoked assignments. Separate OIDC
callback tests verify successful admission and incomplete-MFA/denied-admission
boundaries. Existing registration, account, OAuth and ownership suites also run.

The final correction regression first reproduced an account attaching without
starting its connection after blocked configuration was edited. The corrected
administrator update path resolves attachment before restarting the resulting
account; the focused test and complete backend suite pass. Its backend-only
change leaves the fully tested frontend subtree identical.

## Reproduce

Install the pinned dependencies with `npm ci` in backend and frontend. Use Node
22 and a disposable PostgreSQL instance whose test role can create/drop isolated
databases. Never point these tests at an application database. Set the test URL
explicitly before the complete backend run:

```sh
export TZ=UTC
: "${MAILFLOW_TEST_DATABASE_URL:?Set a disposable PostgreSQL test URL}"
npm --prefix backend test -- --maxWorkers=2
npm --prefix backend run lint
npm --prefix backend run lint:plugins
npm --prefix frontend test -- --test-concurrency=2
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix backend audit --json
npm --prefix frontend audit --json
git diff --check
```

The recorded run used an isolated embedded PostgreSQL process with no production
volumes, credentials, database or permanent application deployment. Provider
mocks establish application behavior, not live IMAP/SMTP acceptance.

## Separate Google-client compatibility candidate

Branch `test/managed-mailbox-google-compat`, runtime
`34b1bf92db532cd56eb2a220f3f8bcd7eedbc360`, tree
`932fb085b80710f92611956dcb77adba39632d14`, combines the independent feature with
the frozen Google-client candidate. OAuth conflict resolution retains both managed
mailbox conversion protection and exact original-client checks/row locking.
Neither source release branch was changed to create this compatibility branch.

The selected backend run covers `managedMailboxes`, `oidc.managed`, `oauth`,
`googleOAuth` and `accounts.oauthEdit`: 155 passed and two existing skips.
Frontend managed-onboarding/localization checks pass 2,234 tests; Google sign-in
and administrator built-in-provider checks pass another 32. Its frontend build
and backend lint also pass. These are selected compatibility checks, not a claim
that both complete suites were run on the combined branch.

## Remaining gates

- Review the migration, ownership restrictions, cached-mail deletion semantics,
  operator experience and translations before acceptance.
- Native matched container builds, OS scans, immutable publication and independent
  clean-host recovery remain deployment work; this report creates no image digest.
- Obtain separate approval for live-provider send/receive, connection renewal,
  credential rotation and offboarding acceptance. No real credentials were changed.
- Retain the original encryption key for restoration and review offboarding
  decisions before permitting an older snapshot to contact providers.
- Upstream maintainer agreement, contributor license review and operator approval
  are required before submission. No new upstream PR or issue comment was posted.

See the [administrator guide](../managed-mailboxes.md),
[implementation design](managed-mailbox-provisioning-design.md) and
[integration boundary](managed-mailbox-integration.md). The latter deliberately
leaves administrative machine authentication as a separate contribution.
