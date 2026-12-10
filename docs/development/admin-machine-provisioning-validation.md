# Administrative machine provisioning validation

Fork contribution for upstream #851; maintainer feedback and upstream submission
approval remain pending. Review base is frozen managed-mailbox PR #2
`06a7d4397578e6a8c98ab5ee00195757e22faf27`. PR #1 is not an ancestor or dependency.
The initial development head `a4e39f6ad05d34be7c28f1a30be226e359bdec0f` is preserved
as an ancestor. No version change, pull-request merge, provider mutation, deployment or image
publication occurred.

## Source identity

Runtime: `b7cf2521ab27e93a20c72f6567b7e2d9bd0c53c4`.
Exact tested tree: `7474684ac36b6868b6a6130451b58b9a2374aa98`.
Backend subtree: `50b179bf01acfda6ac629b5ee1f503cc649a829b`.
Frontend subtree: `5490d736315051e309b5ea74ae78a351b6a9fd51`.

GitHub Git tree identities were compared against the locally tested source.
This validation document is a subsequent documentation-only commit; its backend
and frontend subtrees remain identical.

## Acceptance

Node 22.23.5, UTC, isolated disposable PostgreSQL 18.7; synthetic identities and
credentials, mocked DNS/provider connection boundaries. No live provider was used.

| Check | Result |
| --- | --- |
| Complete backend | 4,974 passed, three existing skips; 288 files passed, one skipped |
| Complete frontend | 4,896 passed; no skips; 551 suites |
| Machine allowlist and real PostgreSQL security suite | 39 passed, including 25 database/HTTP lifecycle tests |
| Final machine credential UI regressions | Seven passed |
| Backend, plugin-boundary and frontend lint | Passed |
| Frontend production build | Passed |
| All 11 locales | Coverage, uniqueness and hardcoded-copy checks passed |
| Complete backend and frontend npm dependency audits | Zero findings each |
| Patch whitespace checks | Passed |

No new machine or managed-mailbox security test was skipped. The three backend
skips are inherited Microsoft placeholder cases and the Watch classification
case. PostgreSQL tests require `MAILFLOW_TEST_DATABASE_URL`; a run without it is
not database acceptance. The full frontend suite was rerun after adding the final lock-transition guard.
Its seven component regressions include a late secret response arriving after
the browser locks and unlocks again; that response must remain undisclosed.
The backend subtree remains identical to its complete acceptance run.

The real-database suite exercises default-off migration/rerun, administrator
session/CSRF/screen-lock protection, fresh password/TOTP/SSO confirmation, one-use
SSO confirmation and bounded SSO lifetime, stale sign-in/provider/policy rejection,
hash-only persistence and response/audit/receipt redaction, cookie-free machine
requests, no fallback to cookies, personal token and unrelated-route denials,
exact routing, bounded JSON parsing, per-client rate limits, exact recipient and
assignment grants, pending invitation/OIDC admission, scoped single-assignment
retry, concurrent idempotent creation, conflicting replay, replacement with
preserved receipts, mailbox credential rotation, cached-mail and scheduled-message
deletion, personal-account preservation, expiry/API disable/admin demotion,
concurrent revoke/mutation, explicit regrant from a revoked client, failure after
commit followed by safe replay, and native backup/restore without credential
resurrection. Existing personal-token/authentication/ownership/registration/managed
mailbox tests also pass in the full suite.

## Separate compatibility candidate

Branch `test/admin-machine-google-compat`:
`06dd61ac8adcc74192daa9b5f8b3928cfc25a219`, tree
`cdda9b5d0a7c21bf590801b42b0b592b6edee2c6`.

It combines PR #3 with the preserved PR #1/#2 compatibility candidate
`34b1bf92db532cd56eb2a220f3f8bcd7eedbc360`; that existing branch and both independent
feature branches were left unchanged.

Selected compatibility acceptance: 194 backend tests passed, two existing skips;
2,279 frontend tests passed; backend lint and frontend build passed. Backend
selection includes `adminMachine`, `managedMailboxes`, `oidc.managed`, `oauth`,
`googleOAuth` and `accounts.oauthEdit`. Frontend selection includes machine
administration, Google sign-in, built-in-provider administration and all locale
checks. These are selected checks, not complete combined-suite or live-provider
acceptance.

## Reproduce and remaining gates

Install locked dependencies with `npm ci` in backend/frontend, use Node 22 and a
disposable PostgreSQL role that can create/drop isolated test databases:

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

Before coordinated release: review the exact combined source, run complete
combined regression suites/current audits and build matched native images with
reviewed provenance and final OS scans. Existing critical/high image findings in
the infrastructure release work are not cleared by npm audits. Validate populated
upgrade, native and external backup/restore, rollback/schema compatibility and
independent recovery using the combined images.

Native restoration deliberately excludes machine credentials. External SQL-dump
recovery MUST remove `admin_machine_credentials` before network activation,
alongside session/personal-token cleanup; previous recovery tooling must be
extended and accepted before these new tables enter that workflow. Reconcile
post-snapshot assignment revocations before enabling outbound provider access.
Do not treat restored client metadata or receipts as current external approval.

Immutable image publication/anonymous retrieval and all real Google/IMAP/SMTP
send/receive/renewal/rotation/offboarding tests need separate approval. Upstream
scope agreement, CLA/license review and explicit operator submission approval
remain gates. No contribution has been submitted upstream and CLA acceptance has
not been asserted.

See [operator/API contract](../admin-machine-provisioning.md) and
[security design](admin-machine-provisioning-design.md). External directory,
approval and workflow adapters remain outside this contribution.

