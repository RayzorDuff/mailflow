# Machine provisioning native acceptance review

Historical published PR #3 `bd9d1988051c0a3ef176eaf28cf7c0e43d018612` was
recovered cleanly. The screen-lock fix `b7cf2521` and final acceptance report
`bd9d1988` were already committed. No implementation was restarted, and no
historical acceptance file was rewritten. The old expiry label used Intl unit
formatting with the browser's locale; this review corrects it to `appLocale()`.

Corrected application revision: `c60e2a7dd20031b5514d0b6d38fce9bb887a8ff8`.
Backend tree: `50b179bf01acfda6ac629b5ee1f503cc649a829b`.
Frontend src tree: `5fb9b8c9aae717f7b0ca80da2bd1f9802acc4cf4`.
Subsequent acceptance documentation and the test-only interval wrapper do not
change backend or frontend/src trees. The corrected PR #2 is an ancestor and the
PR #3 review diff contains only the third contribution. PR #1 is unchanged.

## Targeted corrections

- Read the actual `{ providers: [...] }` OIDC envelope, validate all dependency
  contracts and report localized, actionable failures without raw response text.
- Reuse the corrected mailbox panel's existing MailFlow settings conventions,
  global focus ring, responsive cards/controls and theme tokens.
- Disable operations with incomplete/stale inventory. Refresh/Retry reload all
  dependencies; a successful mutation stays successful if refresh fails. A newly
  issued secret remains available once in memory when only that refresh fails.
  Creation clears its selected form after success, so refreshing never reissues it.
- Invalidate pending disclosure synchronously on store lock/account/closing
  transitions, including lock and unlock batched into one React render. Clear
  passwords/TOTP/secrets, guard late responses and discard them after unmount.
- Move keyboard focus to one-time disclosure and return it to the heading on
  Done. Use MailFlow's application language for expiry day units.
- Confirm before globally disabling and revoking credentials, in addition to the
  existing per-client revocation confirmation. These actions preserve mailbox
  assignments. Named confirmation dialogs contain focus, support Escape while
  idle, and restore the invoking control.
- Confine the fourth settings tab's horizontal scrolling to the tab strip; the
  actual phone browser previously scrolled the entire content sideways. Corrected
  section and ancestor scroll widths equal their client widths at 390px.

No machine service, authorization middleware, endpoint, migration, scope,
transaction, idempotency receipt or security test was changed by these corrections.
The backend tree is exactly the historical validated PR #3 backend tree. No
organization-specific behavior or release-version changes were introduced.

## Verification

Node 22.23.5, UTC, disposable PostgreSQL 18.7 (server timezone UTC), synthetic
identities and mocked provider boundaries:

| Check | Result |
| --- | --- |
| Complete backend | 4,974 passed; three inherited skips |
| Complete frontend | 4,932 passed; zero skipped/cancelled |
| Machine administration component regressions | 21 passed |
| Both provisioning panels and actual settings dialog keyboard regressions | 41 passed |
| Original route/database machine security regressions | Preserved; all 39 checks, including 25 real PostgreSQL/HTTP lifecycle tests, pass in the full backend suite |
| Backend, plugin-boundary and frontend lint | Passed |
| Production frontend build | Passed |
| All 11 locales | Passed within the complete frontend suite |
| Complete backend/frontend npm audits | Zero findings each |

Reproduction uses the test-only interval wrapper described in
[mailbox acceptance](mailbox-native-acceptance/README.md). Forced-exit exploratory
frontend summaries were discarded because totals were inconsistent. The accepted
runs drain all workers normally. Overlapping combined backend runs initially hit
5-second limits in inherited image-compression tests; serial full acceptance is
reported separately in the final PR summaries, without changing those tests.

## Browser evidence

The actual AdminPanel, production component sources, CSS, themes, translations
and API adapter were rendered with synthetic fetch responses in the isolated
fixture inherited from PR #2. No live machine credential was issued. Screenshots
show no synthetic or live passwords, TOTP codes or bearer secrets.

- [Light theme](mailbox-native-acceptance/machine-light.jpg)
- [Dark theme](mailbox-native-acceptance/machine-dark.jpg)
- [Phone light](mailbox-native-acceptance/machine-mobile-light.jpg)
- [Phone dark](mailbox-native-acceptance/machine-mobile-dark.jpg)
- [Revocation confirmation](mailbox-native-acceptance/machine-revoke-confirmation-light.jpg)

Browser keyboard inspection verified Cancel receives focus, Shift+Tab reaches
Revoke, Tab wraps, Escape dismisses, and focus returns to the invoking Revoke
button. The panel uses the same settings conventions as Users & Invites, System
Email, Single Sign-On, Email providers and personal API credentials.

## Native and release gates

Test3 has no accessible host/browser route from this session, as confirmed by the
operator. The OIDC contract defect was reproduced from the actual backend/API
structure; Test3's precise responses, authentication/proxy routing and matched
image revisions are unverified. Follow the single
[Test3 operator handoff](mailbox-native-acceptance/README.md#consolidated-test3-operator-handoff).
This is isolated rendered UI acceptance, not native Test3 image/provider acceptance.

Matched immutable images, OS scans, populated upgrade/backup/restore/rollback,
independent clean-host recovery, and separately approved live provider
send/receive/renewal/offboarding remain release gates. External SQL recovery must
still clear machine credentials before network activation. Upstream maintainer
agreement, CLA review and explicit submission approval remain pending. No PR was
merged, no image published, no production deployment performed and no upstream
contribution/comment submitted.
