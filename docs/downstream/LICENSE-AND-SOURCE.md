# License Compliance and AGPL-3.0 Corresponding Source

## License and Attribution

MailFlow is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. This downstream distribution:

- Preserves MailFlow's verbatim [`LICENSE`](../../LICENSE) (AGPL-3.0), [`LICENSE-COMMERCIAL`](../../LICENSE-COMMERCIAL), copyright notices, and upstream project attribution (`https://github.com/maathimself/mailflow`).
- Distributes all downstream modifications under AGPL-3.0.
- Clearly distinguishes downstream builds (`MailFlow (RootedOps Downstream)`, version `4.5.3-rootedops.1`) from official upstream MailFlow releases in `/api/version`, `Settings → About`, the sign-in screen footer, error fallback guidance, and container OCI labels.

## AGPL-3.0 Section 13 (Remote Network Interaction)

Under AGPL-3.0 Section 13, users who interact remotely with a modified version over a computer network must receive a prominent opportunity to obtain the Corresponding Source for that exact deployed version.

This distribution fulfills Section 13 through multiple user-accessible surfaces:

1. **Sign-in screen (`LoginPage.jsx`):** Every unauthenticated visitor sees `MailFlow (RootedOps Downstream) · AGPL-3.0 · Corresponding source` linking directly to `https://github.com/RayzorDuff/mailflow`.
2. **Settings → About (`AdminPanel.jsx`):** Every authenticated user (not only administrators) can view the exact running downstream release (`4.5.3-rootedops.1`), upstream base (`4.5.3` + SHA), backend and frontend build SHAs, license (`AGPL-3.0`), and a direct **Corresponding source** link pointing to the exact Git tree (`https://github.com/RayzorDuff/mailflow/tree/<BUILD_SHA>` when built with a 40-character SHA).
3. **Unauthenticated version endpoint (`GET /api/version`):** Returns exact `version`, `sha`, `downstreamRelease`, `upstreamVersion`, `upstreamSha`, `sourceUrl`, `issuesUrl`, `upstreamUrl`, and `license`.

## What Is Included in Corresponding Source

Cloning `https://github.com/RayzorDuff/mailflow` at the exact commit SHA reported by `GET /api/version` provides the complete Corresponding Source for the modified MailFlow application:

- Full backend and frontend application source (`backend/src/`, `frontend/src/`)
- Database migrations (`backend/migrations/`)
- Package manifests and reproducible lockfiles (`backend/package*.json`, `frontend/package*.json`)
- Container build files and Caddy proxy configuration (`backend/Dockerfile`, `frontend/Dockerfile`, `frontend/caddy/`)
- Downstream metadata (`downstream-release.json`), upgrade tooling (`scripts/`), and documentation (`docs/`)

## What Is Never Published or Exposed

Corresponding source covers the modified MailFlow program and its build/installation definitions only. It **never** includes or exposes:

- Production secrets (`SESSION_SECRET`, `ENCRYPTION_KEY`, OAuth Client Secrets, database passwords, machine credentials)
- Private deployment inventory, hostnames, TLS private keys, or infrastructure credentials
- User mailbox contents, credentials, authentication state, or personal data
