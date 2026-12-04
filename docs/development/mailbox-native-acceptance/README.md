# Managed mailbox native acceptance corrections

## Recovery and evidence boundaries

The recovered PR #2, PR #3 and both integration worktrees were clean. Historical
PR #2 `06a7d4397578e6a8c98ab5ee00195757e22faf27`, PR #3
`bd9d1988051c0a3ef176eaf28cf7c0e43d018612`, two-feature
`34b1bf92db532cd56eb2a220f3f8bcd7eedbc360` and three-feature
`06dd61ac8adcc74192daa9b5f8b3928cfc25a219` remain in history.
PR #1 `35b021c90c0fc0a2344060b9690cab69487138da` was not changed.

PR #3 already committed its lock-transition correction in `b7cf2521` and
acceptance report in `bd9d1988`. The report identifies 4,974 backend / 4,896
frontend passes. Its day label used Intl unit formatting, but the locale argument
was still `undefined` (browser language), rather than MailFlow's `appLocale()`.
These historical counts are preserved, not presented as acceptance of later fixes.

## Reproduced response defect

`GET /api/admin/managed-mailboxes` returns an array. `GET /api/admin/oidc`
returns `{ "providers": [] }`, including when no providers are configured.
`api.admin.oidc.getProviders()` returns that envelope unchanged. The established
Single Sign-On panel reads `.providers`. Both provisioning panels instead expected
an array; their tests incorrectly mocked an array and concealed the mismatch.
Passing the actual OIDC envelope reproduces PR #2's generic “Invalid managed
mailbox response” before the correction. No managed-mailbox endpoint change is
required. Users and invitations have separate paginated `{ users|invites, total }`
contracts; their totals and rows are now checked, including truncated pagination.
Revoked assignments legitimately have `connection: null` and remain displayable.

This is a verified source/contract reproduction. Test3 network captures,
authentication state, reverse-proxy routing and matched frontend/backend image
revisions were unavailable. The operator confirmed there is no direct Test3
access from this session. A source diagnosis does not prove Test3's precise HTTP
responses or image provenance. See the consolidated handoff below.

## UI and state corrections

Inventory and recipient/provider results are tracked separately. Loading,
retrieval failure, successful empty and populated inventory are distinct. A
provider/recipient error does not discard successful mailbox results or pretend
an inventory retrieval failure is empty. Both Retry and Refresh reload all four
dependencies. Stale or incomplete data disables all mutations, including delayed
confirmation callbacks. Responses and raw backend errors are not printed to the
operator. Messages are translated in all eleven supported locales.

A successful mutation clears the saved mailbox form/passwords and records success
before reloading. Refresh failure cannot turn a committed operation into a failed
confirmation or enable duplicate writes. An unconfirmed mutation requires status
refresh before another attempt.

The shared provisioning styles copy AdminPanel/ApiTokensSection conventions:
15px section headings, 12px labels, 13px inputs/buttons, existing card borders,
secondary/primary colors and theme tokens. There was no missing stylesheet:
Tailwind's existing base reset makes unstyled headings and buttons particularly
visible. Global `:focus-visible` remains active; inputs do not suppress its ring.
Forms use implicitly associated labels, disabled fieldsets, wrapping actions and
an adaptive grid. Existing AccountForm includes personal preferences and OAuth
flows, so embedding it would broaden the feature; its existing field conventions
are reused instead.

## Rendered browser evidence

`frontend/fixtures/provisioning.html` mounts the actual AdminPanel and production
ManagedMailboxesPanel with the real CSS, theme implementation, translations and
API adapter. The fixture supplies synthetic fetch responses, never provider
connections; non-GET mutations are disabled. Vite's production entry excludes it.
Open it through an isolated Vite development preview, select Users → Managed
mailboxes. Query `state=loading|error|empty|populated` and `theme=light|dark`.
`frontend/fixtures/mobile.html` embeds the same shell in a 390×844 browser frame.

Actual browser inspection compared Users & Invites, System Email, Single Sign-On
and Email providers. Desktop and phone light/dark layouts were inspected. The
phone section's measured scrollWidth equals clientWidth (353px), and keyboard Tab
moves from Refresh to Edit with a 2px focus ring. Editing and keyboard traversal
through the phone mailbox form were inspected. Screenshots contain only reserved
synthetic addresses, no mailbox passwords or provisioning credentials.

- [Populated light](managed-populated-light.jpg)
- [Populated dark](managed-populated-dark.jpg)
- [Failed retrieval](managed-error-light.jpg)
- [Successful empty inventory](managed-empty-light.jpg)
- [Loading](managed-loading-dark.jpg)
- [Phone light](managed-mobile-light.jpg)
- [Phone form / keyboard focus](managed-mobile-form-light.jpg)
- [Phone dark](managed-mobile-dark.jpg)
- [Users reference](reference-users-light.jpg)
- [SSO reference](reference-sso-light.jpg)

This is rendered isolated application acceptance, not a Test3 deployment or live
provider acceptance.

## Consolidated Test3 operator handoff

No new image publication or deployment was performed by this contribution.
For the existing Test3 acceptance stack, have the host Codex session:

1. Identify its exact compose project and running frontend/backend containers.
   Preserve existing recovery inputs, evidence and other stacks. Record image IDs,
   immutable repository digests and OCI revision labels with read-only Docker
   inspection. Confirm both images were built from the same compatibility source.
2. In the authenticated synthetic administrator browser, open Network, refresh
   Managed mailboxes and inspect these four GETs: `/api/admin/managed-mailboxes`,
   `/api/admin/users?limit=200&offset=0`, `/api/admin/invites?limit=200&offset=0`,
   `/api/admin/oidc`. Follow recipient pagination if needed. Record status,
   Content-Type, whether JSON is an array/object, top-level keys and array counts.
   Do not share cookies, authorization headers, secrets, subjects or raw bodies.
3. Expected contracts: mailbox array; users/invites objects with their named arrays
   and numeric `total`; OIDC object with `providers` array. Distinguish 401/403/423
   from HTML/proxy fallback, 404 route mismatch and 5xx/network failure. Inspect
   proxy route and backend logs only if these differ; redact sensitive contents.
4. Once separately preparing a corrected isolated matched build, use the exact
   refreshed compatibility revision from the final PR report. Do not overwrite the
   original acceptance images or snapshots. Recheck light/dark and phone layouts,
   keyboard navigation, empty/populated/error/retry states, synthetic assignment,
   rotation and revocation; verify an unrelated personal mailbox is preserved.
   Simulate inventory refresh failure after a committed write and verify that only
   the refresh is retried. Keep original credentials out of screenshots and logs.
5. Record native send/receive/renewal, matched image OS scans, backup/restore and
   rollback as separate release gates. Do not merge, publish images, deploy
   production, or submit upstream as part of this handoff.

## Corrected candidate validation

Accepted PR #2 application revision: `e3242c85` (complete source identity is
recorded by the report and PR description). Complete backend: **4,935 passed**,
three inherited skips; complete frontend: **4,895 passed**, no skips. This includes
19 mailbox-panel regressions and the actual settings confirmation keyboard test.
The backend is unchanged from the historical validated PR #2 candidate.

Node **22.23.5**, UTC and disposable PostgreSQL **18.7**, with server timezone UTC;
no live provider credentials or connections. Setting only the Node timezone while
leaving PostgreSQL in local time first caused an unrelated date assertion; that
run is excluded. The corrected full backend run passed.

The unmodified frontend test command leaves jsdom background intervals alive in
some inherited tests. Node's `--test-force-exit` produced inconsistent, truncated
totals and those exploratory summaries are excluded. Accepted runs use the
following test-only preload, which preserves interval timing/callbacks and removes
only their process keepalive reference. All tests complete and all workers drain
normally, with zero skipped or cancelled frontend tests. It is not imported by the
application or production build:

```sh
cd frontend
TZ=UTC node --import ./fixtures/unref-background-intervals.mjs --test --test-concurrency=4
npm run lint
npm run build
npm audit --json
```

For backend reproduction, use `MAILFLOW_TEST_DATABASE_URL` for a disposable role
allowed to create/drop isolated databases, with PostgreSQL timezone UTC. Never use
an application database. Run `npm --prefix backend test -- --maxWorkers=2`, backend
lint/plugin-boundary lint and the complete npm audit. Both dependency audits have
zero findings; no dependency inputs were changed by these UI corrections.

The shared Users tab strip now confines horizontal overflow to its own navigation
row, including the fourth PR #3 tab. Provisioning confirmations opt into the
existing SignInAgainDialog keyboard convention: named modal dialog, Cancel
focused first, Tab/Shift+Tab contained, Escape dismissal while idle, focus returned
to the invoking control. Other settings confirmations retain their existing
behavior. A rendered browser check verified that the machine panel and all of its
ancestors have no horizontal overflow at 390px after the tab-strip correction.

Full compatibility results and final documentation-only candidate identities are
recorded in the updated draft PR descriptions. The earlier validation document
remains the immutable historical acceptance record, not a claim that its original
UI was accepted on Test3.
