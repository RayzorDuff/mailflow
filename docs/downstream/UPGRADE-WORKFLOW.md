# Repeatable Upstream Upgrade Workflow

This document defines the controlled, repeatable procedure for rebasing the `downstream/rootedops` patch series onto a newer selected upstream MailFlow revision without mutating the currently accepted downstream release or automatically upgrading production.

## Core Principles

1. **`main` is a clean upstream mirror.** Never commit downstream changes to `main` and never merge `downstream/rootedops` into `main`.
2. **Exact revisions only.** Always select a specific upstream release tag or 40-character commit SHA.
3. **Isolated candidate workspace.** Always construct and test upgrades on a disposable candidate branch/worktree before updating `downstream/rootedops`.
4. **Preserve previous releases.** Retain prior Git commits, exported patch series, and source receipts untouched.
5. **Mandatory semantic review.** Never blindly take "ours" or "theirs" on security, authentication, OAuth, screen-lock, migration, or lockfile conflicts.
6. **No automatic production upgrades.** Promotion to any deployment requires explicit validation and operator approval.

---

## Automated Candidate Preparation (`scripts/downstream-upgrade.sh`)

Run the maintenance script from a clean repository clone with `upstream` (`https://github.com/maathimself/mailflow`) and `origin` (`https://github.com/RayzorDuff/mailflow`) configured:

```sh
bash scripts/downstream-upgrade.sh \
  --upstream-ref <TARGET_UPSTREAM_SHA_OR_TAG> \
  --release <NEW_DOWNSTREAM_RELEASE_E_G_4.5.4-rootedops.1> \
  --base-ref <CURRENT_UPSTREAM_SHA> \
  --downstream-ref downstream/rootedops \
  --out-dir /tmp/mailflow-upgrade-candidate
```

What the script performs:

1. **Verifies clean upstream mirror:** Confirms `<CURRENT_UPSTREAM_SHA>` is an ancestor of `<TARGET_UPSTREAM_SHA_OR_TAG>` (fast-forward check) without modifying `main` or `downstream/rootedops`.
2. **Preserves current patch series:** Exports `git format-patch` patches from `<CURRENT_UPSTREAM_SHA>..downstream/rootedops` into `<out-dir>/patches/` and writes the prior release receipt.
3. **Creates an isolated candidate worktree & disposable branch:** Checks out `<TARGET_UPSTREAM_SHA_OR_TAG>` on a new disposable branch (`candidate/<release>-<short-upstream>`).
4. **Detects upstream overlap before applying patches:** Lists every file changed in both `<CURRENT_UPSTREAM_SHA>..<TARGET_UPSTREAM_SHA>` and the downstream patch series, explicitly flagging high-risk areas:
   - Auth / session / screen-lock / CSRF / WebSocket / OIDC / OAuth (`backend/src/routes/auth.js`, `oauth.js`, `oidc.js`, `middleware/*`)
   - Managed-mailbox and machine-API routes/services (`managedMailboxes*`, `adminMachine*`, `ownership.js`, `backup.js`)
   - Database migrations (`backend/migrations/*` — check for numbering collisions with `0082`/`0083`!)
   - Package manifests and lockfiles (`backend/package*.json`, `frontend/package*.json`)
   - Shared UI (`AdminPanel.jsx`, `LoginPage.jsx`, `ErrorBoundary.jsx`, `locales/*.json`)
5. **Applies the maintained patch series (`git am --3way`)** one patch at a time. If any patch conflicts, the script leaves the candidate worktree ready for semantic resolution and records exact conflict paths in `upgrade-receipt.json`.
6. **Checks for superseded downstream changes:** Flags any dependency override or downstream patch that upstream may now cover natively so redundant downstream code can be retired.
7. **Updates candidate `downstream-release.json`** (when patches apply cleanly) and runs `scripts/check-downstream-hygiene.sh`.
8. **Generates structured artifacts:**
   - `<out-dir>/upgrade-receipt.json` (exact previous/target SHAs, patch list, overlap audit, conflict report, hygiene status)
   - `<out-dir>/image-build-manifest.json` (exact candidate SHA, release name, OCI labels, reproducible build commands)

---

## Mandatory Semantic Review Checklist

Before promoting any candidate branch to `downstream/rootedops`:

- [ ] **Migrations:** Verify upstream did not add a migration number colliding with `0082` or `0083` (and never renumber an already-deployed migration in place).
- [ ] **Security & authorization:** Re-verify `refuseLockedSession` on OAuth start/callback/replacement, `managed_mailbox_id` ownership guards, `mfam_` allowlist/rate-limits/transactions, and OIDC MFA admission.
- [ ] **Upstream feature overlap:** Check whether upstream introduced native support superseding any part of our patches; prefer upstream implementations when equivalent.
- [ ] **Dependencies & lockfiles:** Re-check upstream dependency versions against our remediations (e.g., `archiver`, `dompurify`, `ws`, `fast-xml-parser`). Regenerate lockfiles inside `node:22-alpine` and verify `npm audit --omit=dev` reports zero vulnerabilities in both backend and frontend.
- [ ] **Hygiene:** Run `bash scripts/check-downstream-hygiene.sh <TARGET_UPSTREAM_SHA> HEAD` and confirm zero upstream `#N` cross-references, zero closing keywords referencing upstream, and zero org-specific strings in application source.
- [ ] **Full acceptance suite:** Execute full Linux (`node:22-alpine`) + real PostgreSQL 16 backend Vitest, frontend Node tests, backend/plugin/frontend lint, Vite production build, all 11 locales, matched container release upgrade/backup/restore/rollback tests, Trivy exact-image scan, and isolated synthetic browser acceptance.
- [ ] **Fast-forward `main` & update `downstream/rootedops` non-force** only after all checks pass and operator review approves.
