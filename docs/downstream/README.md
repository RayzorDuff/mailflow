# MailFlow — RootedOps Downstream Distribution

`RayzorDuff/mailflow` (`downstream/rootedops`) is an independently maintained, AGPL-3.0 downstream distribution of MailFlow for self-hosted operators who require multi-application Google OAuth management, administrator-managed individual mailboxes, and scoped administrative machine provisioning credentials on top of upstream MailFlow.

> **Clear separation from official upstream MailFlow:** This distribution is maintained independently of the official MailFlow project (`https://github.com/maathimself/mailflow`). Upstream declined the managed-mailbox and administrative machine-provisioning direction as out of scope for the official project. Do **not** report issues, request support, or submit bug reports for this downstream build to upstream MailFlow.

---

## Feature Inventory

All downstream capabilities are organization-neutral and maintained as a small, auditable patch series directly on top of a clean upstream mirror (`main`):

1. **Multiple Google OAuth Applications & Lifecycle Management**
   - Configure multiple named Google OAuth clients alongside the default environment-configured client (`Settings → Administration → Email providers`).
   - Shared configuration form with consistent styling, light/dark theme support, and responsive layouts.
   - Add, edit labels, rotate Client Secrets (stored encrypted; never returned to the browser), safely correct Client IDs on unused apps, disable/re-enable new connections without invalidating existing grants, and delete unused apps after confirmation.
   - Associated account counts and backend-enforced protection against deleting or mutating Client IDs on in-use apps.
   - Explicit replacement-client designation and user reauthorization preserving existing MailFlow account IDs, cached mail, and preferences under screen-lock and concurrency protection.

2. **Administrator-Managed Individual Mailbox Provisioning** (`docs/managed-mailboxes.md`)
   - Prepare individual IMAP/SMTP accounts under `Settings → Users` for existing users, unused invitations, or exact OIDC `(provider, issuer, subject)` identities while keeping personal accounts independently managed.
   - Migration `0082_managed_mailboxes.sql`: pending assignments, account links, uniqueness constraints, and race-safe conflict guards.
   - Credential rotation, retry, explicit revocation (with local cache/scheduled-message deletion confirmation), and server-enforced ownership restrictions preventing end users from overwriting or deleting managed connection credentials.
   - Full encryption at rest, SSRF/DNS/TLS policy enforcement, OIDC + MFA attachment gating, and native setup/full backup support.

3. **Scoped Administrative Machine Provisioning API** (`docs/admin-machine-provisioning.md`)
   - Opt-in scoped bearer credentials (`mfam_`) managed under `Settings → Users → Machine provisioning credentials` for external self-hosted provisioning tools — without copying administrator browser cookies or accessing the database directly.
   - Migration `0083_admin_machine_credentials.sql`: clients, SHA-256 hashed secrets (disclosed once, never logged, cleared on lock/account switch), exact recipient/assignment grants, and keyed idempotency receipts.
   - Five versioned endpoints under `/api/machine/v1/managed-mailboxes` behind strict method/path allowlists, separate rate limits, and transactional scope enforcement.
   - Machine credentials cannot access mail content, sending, personal settings, user/role management, or browser sessions.

4. **Production Dependency Remediation & Digest-Pinned Builds**
   - Minimal production dependency fixes on top of upstream (e.g., `archiver@8.0.0` with `ZipArchive` API and Linux `node:22-alpine` lockfiles yielding zero backend and zero frontend `npm audit --omit=dev` findings).
   - Parameterized `NODE_BASE` and `FRONTEND_BASE` build arguments in both Dockerfiles for immutable digest-pinned builds.

---

## Documentation Map

| Guide | Purpose |
| --- | --- |
| [Compatibility Matrix](COMPATIBILITY.md) | Supported upstream version, migrations, rollback boundaries, and historical checkpoints |
| [Installation & Upgrade](INSTALL-AND-UPGRADE.md) | Reproducible source/container builds, OCI metadata, backup/restore, and upgrades |
| [Repeatable Upstream Upgrade Workflow](UPGRADE-WORKFLOW.md) | Maintaining and rebasing the downstream patch series onto new upstream releases |
| [Security & Validation](SECURITY-AND-VALIDATION.md) | Test suites, dependency audits, base-image CVE tracking, and security boundaries |
| [License & Corresponding Source](LICENSE-AND-SOURCE.md) | AGPL-3.0 obligations, Section 13 remote-network notice, and exact source retrieval |
| [Upstream Notification Policy](UPSTREAM-NOTIFICATION-POLICY.md) | Preventing unnecessary upstream cross-reference notifications and fork-network limits |
| [Managed Mailboxes Guide](../managed-mailboxes.md) | Administrator reference for managed individual mailboxes |
| [Machine Provisioning Guide](../admin-machine-provisioning.md) | Administrator and API reference for scoped machine credentials |

---

## Support Expectations & Issue Reporting

- **Bug reports & downstream questions:** Open an issue in [`RayzorDuff/mailflow/issues`](https://github.com/RayzorDuff/mailflow/issues) with your `GET /api/version` output (`version`, `sha`, `upstreamVersion`, `upstreamSha`) and sanitized reproduction steps.
- **Security vulnerabilities in downstream patches:** Do not post credentials, tokens, mailbox data, or private deployment details in public issues; follow `SECURITY.md` principles and report privately to the downstream maintainer.
- **Support level:** Provided on a best-effort community basis under AGPL-3.0 without warranty. Upstream MailFlow maintainers are not responsible for supporting this downstream build.
