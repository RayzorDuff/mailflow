# Installation and Upgrade Guide

This guide explains how any self-hosted operator can reproducibly build, run, and upgrade the `RayzorDuff/mailflow` downstream distribution from exact source revisions.

## Prerequisites

- Docker Engine with Buildx (Linux amd64 or arm64)
- PostgreSQL 16+
- Exact Git commit SHA from `downstream/rootedops` (never deploy floating `latest` or moving branch references in production)
- Immutable digest-pinned base images (`NODE_BASE` and `FRONTEND_BASE`) for reproducible production builds

## 1. Obtain Exact Corresponding Source

```sh
git clone https://github.com/RayzorDuff/mailflow.git mailflow-downstream
cd mailflow-downstream
git checkout <EXACT_DOWNSTREAM_SHA>
```

Verify downstream release metadata:

```sh
cat downstream-release.json
```

## 2. Build Matched Backend and Frontend Images

Always pass exact `BUILD_SHA`, `VITE_BUILD_SHA`, `APP_VERSION`, and pinned base digests so both containers report identical provenance in OCI labels and `/api/version`:

```sh
SHA="$(git rev-parse HEAD)"
RELEASE="$(node -p "require('./downstream-release.json').downstreamRelease")"
UPSTREAM_SHA="$(node -p "require('./downstream-release.json').upstreamSha")"
NODE_BASE="node@sha256:<PINNED_NODE_22_ALPINE_DIGEST>"
FRONTEND_BASE="caddy@sha256:<PINNED_CADDY_2_ALPINE_DIGEST>"

git archive "$SHA" | docker buildx build --load \
  --build-arg "NODE_BASE=$NODE_BASE" \
  --build-arg "BUILD_SHA=$SHA" \
  --build-arg "APP_VERSION=$RELEASE" \
  --label "org.opencontainers.image.version=$RELEASE" \
  --label "org.opencontainers.image.revision=$SHA" \
  --label "org.opencontainers.image.source=https://github.com/RayzorDuff/mailflow" \
  --label "org.opencontainers.image.licenses=AGPL-3.0" \
  --label "org.rootedops.mailflow.upstream-revision=$UPSTREAM_SHA" \
  -f backend/Dockerfile \
  -t "mailflow-downstream-backend:$RELEASE" -

git archive "$SHA" | docker buildx build --load \
  --build-arg "NODE_BASE=$NODE_BASE" \
  --build-arg "FRONTEND_BASE=$FRONTEND_BASE" \
  --build-arg "VITE_BUILD_SHA=$SHA" \
  --label "org.opencontainers.image.version=$RELEASE" \
  --label "org.opencontainers.image.revision=$SHA" \
  --label "org.opencontainers.image.source=https://github.com/RayzorDuff/mailflow" \
  --label "org.opencontainers.image.licenses=AGPL-3.0" \
  --label "org.rootedops.mailflow.upstream-revision=$UPSTREAM_SHA" \
  -f frontend/Dockerfile \
  -t "mailflow-downstream-frontend:$RELEASE" -
```

## 3. Configure and Run

Configure environment variables following `.env.example`:

- Set `SESSION_SECRET` (≥ 32 chars), `ENCRYPTION_KEY` (64 hex chars), `APP_URL`, `TRUST_PROXY_HOPS`, and database credentials (`DATABASE_URL` or `DB_*`).
- Optional: set `UPDATE_CHECK_DISABLED=true` in air-gapped or strictly pinned deployments (by default this downstream build checks `RayzorDuff/mailflow` releases rather than upstream).
- Start the matched backend and frontend containers together.
- Verify health and exact deployed version:

```sh
curl -fsS https://<your-mailflow-host>/api/health
curl -fsS https://<your-mailflow-host>/api/version
```

`/api/version` returns `version`, `sha`, `distribution`, `downstreamRelease`, `upstreamVersion`, `upstreamSha`, `sourceUrl`, and `license`.

## 4. Upgrading Between Releases

1. **Take an encrypted logical PostgreSQL backup** and record your current `ENCRYPTION_KEY` (stored separately from the dump).
2. **Verify rollback readiness** before replacing running containers.
3. **Build or pull the exact new matched backend + frontend pair** (verify both images share identical `org.opencontainers.image.revision`).
4. **Stop the previous pair, start the new pair**, and confirm `/api/health`, `/api/version`, and migrations (`schema_migrations`) succeed.
5. **If restoring from an external SQL dump**, clear transient tables (`user_sessions`, OAuth temporary state, and machine credential hashes) before re-enabling network traffic.
