# MailFlow native acceptance corrections — final report

PR #2 and PR #3 remain separate fork drafts. PR #1 is frozen and unchanged.
All original published candidates and validation records remain in Git history.
No feature implementation was restarted, release version changed, PR merged,
image published, production deployment performed or upstream contribution made.

## Recovered work

Every recovered worktree was clean. PR #3 already contained the final lock
transition correction (`b7cf2521`) and acceptance report (`bd9d1988`). Its day-unit
label used browser-locale Intl formatting; this review completed the application
locale correction and expanded the late-response protections. The original
4,974 backend / 4,896 frontend acceptance is preserved as historical evidence.

## Verified defect and corrected behavior

The managed mailbox endpoint returns an array. The OIDC administrator endpoint
returns `{ providers: [...] }`, unchanged by its frontend API adapter. Both new
panels expected the latter to be an array; the component mocks repeated that
wrong assumption. The actual envelope reproduces the generic “Invalid managed
mailbox response” even with a valid empty mailbox response. Users/invitations
have separate paginated envelopes. Both panels now validate the distinct contracts.

Inventory loading, retrieval failure, successful empty and populated states are
separate. Provider/recipient failures identify the failed dependency. Refresh and
Retry reload all dependencies, stale/incomplete data disables writes, and delayed
confirmation callbacks cannot operate against stale state. A committed mutation
stays successful when its refresh fails. Only refreshing is offered in that state;
saved mailbox passwords are cleared, and one-time machine disclosure remains
available in memory until Done, lock, account change or closing.

There was no missing stylesheet: MailFlow's existing base reset made the unstyled
headings/buttons especially apparent. The panels now follow AdminPanel and
ApiTokensSection's existing typography, cards, labels, inputs, primary/secondary
buttons, theme tokens and focus rings. Forms adapt to phone width. Existing
AccountForm also owns personal/OAuth behavior, so its conventions were reused
without importing unrelated user flows. The Users tab strip owns horizontal
scrolling. Provisioning confirmations follow the existing SignInAgainDialog
keyboard pattern: named dialog, focus containment, Escape and focus restoration.

PR #3 also validates dependency states, confirms global credential revocation,
uses the selected application language for expiry units, focuses one-time
credential disclosure, and invalidates late responses synchronously across even
batched lock/unlock transitions. Account switching and unmounting are covered.
Its authorization architecture, backend source, migration and 39 security checks
are unchanged.

## Complete regression acceptance

| Candidate | Backend passed | Inherited backend skips | Frontend passed | Frontend skipped/cancelled |
| --- | ---: | ---: | ---: | ---: |
| PR #2 | 4,935 | 3 | 4,895 | 0 |
| PR #3 | 4,974 | 3 | 4,932 | 0 |
| PR #1 + #2 | 4,973 | 3 | 4,901 | 0 |
| PR #1 + #2 + #3 | 5,012 | 3 | 4,938 | 0 |

All four candidates passed backend/plugin/frontend lint, production frontend
build and complete backend/frontend dependency audits. All eight audits returned
**zero findings**. All eleven locale checks pass in the complete frontend suites.
The PR #3 backend includes all 39 machine route/database checks, with 25 real
PostgreSQL/HTTP lifecycle tests. The targeted UI acceptance has 19 mailbox-panel,
21 machine-panel and one actual settings confirmation keyboard regression.
Existing real PostgreSQL tests verify unrelated personal-mailbox preservation.

Accepted test runtime revisions (subsequent changes are documentation, screenshots
and the test-only preload; backend and frontend/src trees were compared):

| Candidate | Tested runtime SHA |
| --- | --- |
| PR #2 | `e3242c85b32ba1bfefa1d0c96bf41add1aca91df` |
| PR #3 | `c60e2a7dd20031b5514d0b6d38fce9bb887a8ff8` |
| Two-feature compatibility | `b3eb863aec8e3a8adfc4ff9eb87252331d2f141d` |
| Three-feature compatibility | `ee325327d0df2c702fa9caa9719a009e675a2ecd` |

The final draft PR descriptions record exact published heads including evidence.
[Structured results](native-acceptance-results.json) record accepted source trees,
counts and log SHA-256 values, plus all 24 lint/build/audit exit codes.

Node 22.23.5, UTC, disposable PostgreSQL 18.7 and synthetic/mocked provider
boundaries were used. PostgreSQL's server timezone is also UTC. Accepted frontend
runs use the documented test-only interval preload to let completed jsdom workers
drain; callbacks/timing are unchanged. Forced-exit exploratory summaries with
inconsistent totals are excluded. Concurrent full backend runs initially hit
inherited image-compression timeouts; both combined suites passed in serial
without modifying those tests or their timeout limits.

## Rendered visual acceptance

Actual production component sources were rendered in the actual MailFlow
AdminPanel with real CSS, themes, translations and API adapter, against synthetic
fetch responses in an isolated browser fixture. Users & Invites, System Email,
Single Sign-On, Email providers and mailbox configuration styles were compared.
Light/dark themes, a 390px phone viewport, form wrapping, focus rings and modal
keyboard behavior were inspected. Corrected panels and their content ancestors
have no horizontal overflow on the phone. No credentials appear in screenshots.

| Mailbox light | Mailbox dark |
| --- | --- |
| ![Light mailbox panel](mailbox-native-acceptance/managed-populated-light.jpg) | ![Dark mailbox panel](mailbox-native-acceptance/managed-populated-dark.jpg) |

[Loading/error/empty/populated and responsive screenshots](mailbox-native-acceptance/README.md#rendered-browser-evidence)
· [Machine UI review and screenshots](admin-machine-native-acceptance.md#browser-evidence).

## Remaining native and release gates

The operator confirmed there is no direct Test3 host/browser route available to
this session. Test3's exact responses, image revision matching, proxy routing and
authentication state therefore remain unverified. The source/contract defect is
reproduced; this report does not present that as a captured Test3 network trace.

Use the [single Test3 Codex handoff](mailbox-native-acceptance/README.md#consolidated-test3-operator-handoff)
to capture sanitized response shapes and running image identities, protect the
original acceptance/recovery stack, and prepare any separately authorized matched
isolated build. It includes native synthetic assignment/rotation/revocation,
personal-mailbox preservation and committed-write refresh-failure checks.

Matched image OS scans, populated upgrade/backup/restore/rollback, independent
clean-host recovery and separately approved real provider send/receive/renewal
and offboarding remain release gates. External SQL recovery must clear machine
credentials before network activation. Upstream maintainer agreement, CLA review
and explicit submission approval remain pending. Upstream #97 and #851 remain
open; no upstream comment or contribution was submitted.
