# Supported Upstream Version and Compatibility Matrix

## Current Downstream Release

| Field | Value |
| --- | --- |
| Downstream release | `4.5.3-rootedops.1` |
| Downstream branch | `downstream/rootedops` (`RayzorDuff/mailflow`) |
| Upstream baseline version | MailFlow `4.5.3` (plus post-4.5.3 upstream commits) |
| Exact upstream commit | `cb2dc40d7295db570a0c895afe8bf06f86730085` |
| Upstream mirror branch | `main` (clean, fast-forward-only mirror; downstream changes are never merged into `main`) |
| Database migrations added | `0082_managed_mailboxes.sql`, `0083_admin_machine_credentials.sql` |
| Node.js runtime | Node 22 (`node:22-alpine`) |
| PostgreSQL | PostgreSQL 16+ (tested on PostgreSQL 16 and PostgreSQL 18) |

## Release Naming Convention

Downstream releases use exact semantic-plus-downstream identifiers:

```text
<upstream-semver>-rootedops.<revision>
```

Example: `4.5.3-rootedops.1` identifies the first RootedOps downstream release built on upstream MailFlow `4.5.3`. Every container image and `/api/version` response carries both `downstreamRelease` and exact upstream/downstream Git revisions so operators never rely on floating tags.

## Upgrade & Rollback Compatibility

| Scenario | Status | Notes |
| --- | --- | --- |
| Official upstream 4.5.1 / 4.5.2 / 4.5.3 → `4.5.3-rootedops.1` | **Supported** | Preserves existing users, accounts, signatures, and encrypted OAuth/IMAP credentials; applies migrations `0082` and `0083`. |
| Pre-binding rollback to official upstream baseline | **Supported (from pre-upgrade backup)** | Verified against pre-binding logical database copy; do not run an older official image against a database that has active multi-client OAuth bindings or managed mailbox rows without restoring the pre-upgrade backup. |
| Native setup/full backup & restore | **Supported** | Preserves encrypted managed mailbox assignments and machine client/grant/receipt metadata while excluding raw machine credentials (secrets are never resurrected from backup). |
| External SQL dump restore | **Supported with transient cleanup** | Clear sessions, temporary OAuth state, and machine credential hashes before enabling network access, and restore with the original `ENCRYPTION_KEY`. |
| Automatic upstream upgrades | **Not supported / Disabled by policy** | Downstream upgrades require explicit review, patch application, full validation, and a new versioned downstream release. |

## Immutable Historical Checkpoints

Superseded development reports, raw validation JSONs, and historical UI acceptance screenshots were removed from the active maintenance branch to keep the ongoing patch delta minimal. They remain immutably preserved in Git history:

| Historical Artifact | Exact Immutable Commit SHA |
| --- | --- |
| Validated combined 4.5.3 three-feature compatibility candidate | `35ba0433968ee42cefa4c4bed6601169a428908c` |
| Independent Google OAuth multi-app checkpoint (4.5.3) | `5c5675c98e613bae1c9d0649f17381d9439ea081` |
| Independent managed mailboxes checkpoint (4.5.3) | `153b6225110f5922cd09c69ea67d325522a5c86d` |
| Independent machine provisioning checkpoint (4.5.3) | `f306f2341924cb80600a358d92691bf8a26bbd8a` |
| Historical 4.5.2 managed-mailbox review baseline | `7e45632765b3cf342bdd6b5fae7ac10475093966` |
