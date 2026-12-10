# Security and Validation

## Security Boundaries Preserved

Every downstream feature reuses MailFlow's existing security architecture rather than introducing parallel bypasses:

- **Google OAuth multi-application lifecycle:** Client Secrets are encrypted at rest with `ENCRYPTION_KEY` and never returned to browsers; in-use application deletion and Client ID mutation are blocked server-side with concurrency locking; replacement reauthorization requires explicit user consent and honors upstream screen-lock (`refuseLockedSession`) middleware.
- **Managed individual mailboxes:** Pending assignments never grant login admission or match by email/domain (exact user ID, unused invite, or exact OIDC provider/issuer/subject only); normal authentication and required MFA remain mandatory; host/DNS/SSRF and TLS policies apply to managed mailboxes identically to personal mailboxes; users cannot extract or overwrite managed connection credentials.
- **Scoped administrative machine credentials:** Distinct `mfam_` bearer tokens are SHA-256 hashed at rest, disclosed once in-memory (cleared on lock, account change, or close), excluded from native backups, bound to a strict method/path allowlist (`/api/machine/v1/managed-mailboxes`), rate-limited separately from browser sessions, and transactionally checked against exact recipient/assignment grants and keyed idempotency receipts.
- **AGPL-3.0 network notice safety:** `/api/version` and UI notices expose only public distribution metadata (`version`, `sha`, `upstreamVersion`, `upstreamSha`, public source repository URL, license) and never expose credentials, private deployment configuration, mailbox contents, or user data.

## Automated Validation Commands

Run inside Linux `node:22-alpine` with a real PostgreSQL 16+ instance:

```sh
# 1. Downstream hygiene (notification protection, org-neutrality, license/metadata)
bash scripts/check-downstream-hygiene.sh cb2dc40d7295db570a0c895afe8bf06f86730085 HEAD

# 2. Backend lint, plugin boundary lint, syntax, and full PostgreSQL Vitest suite
cd backend
npm ci
npm run lint
npm run lint:plugins
npm test

# 3. Frontend lint, production build, all 11 locales, and full Node test suite
cd ../frontend
npm ci
npm run lint
npm run build
npm test

# 4. Production dependency audits (zero findings required)
cd ../backend && npm audit --omit=dev
cd ../frontend && npm audit --omit=dev
```

## Vulnerability & Container Base Image Tracking

- **Application production dependencies:** Audited with `npm audit --omit=dev` inside `node:22-alpine`. Release `4.5.3-rootedops.1` achieves **0 backend / 0 frontend** production vulnerabilities by combining upstream 4.5.3 updates (`dompurify` 3.5.1, `ws` 8.23.1, `fast-xml-parser` 5.12.1) with `archiver@8.0.0` (`ZipArchive`).
- **Dev-only advisories:** Tracked separately from production runtime dependencies; devDependencies are excluded from the backend runtime image (`npm ci --omit=dev`) and only run during build/test.
- **Container base images:** Base-image OS packages (Alpine), Node's bundled `npm` CLI, and Caddy's compiled Go binary dependencies are scanned per exact built image with Trivy (`HIGH,CRITICAL`) and tracked as a separate base-image remediation/disposition gate before any registry publication or production promotion.
