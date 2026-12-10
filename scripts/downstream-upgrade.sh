#!/usr/bin/env bash
# Repeatable upstream upgrade workflow for RayzorDuff/mailflow downstream releases.
#
# Creates an isolated candidate worktree and disposable branch at a selected exact
# upstream revision, exports the current patch series, audits upstream overlaps,
# applies the patches with 3-way merge, runs downstream hygiene checks, and emits
# a structured upgrade receipt + image build manifest without mutating main or the
# currently accepted downstream branch.
set -euo pipefail

UPSTREAM_REF=""
NEW_RELEASE=""
BASE_REF=""
DOWNSTREAM_REF="HEAD"
CANDIDATE_BRANCH=""
OUT_DIR=""
KEEP_WORKTREE=0
FETCH_UPSTREAM=0

usage() {
  cat <<'EOF'
Usage: bash scripts/downstream-upgrade.sh \
  --upstream-ref <exact-sha-or-tag> \
  --release <new-downstream-release> \
  [--base-ref <current-upstream-sha>] \
  [--downstream-ref <current-downstream-ref>] \
  [--branch <candidate-branch-name>] \
  [--out-dir <output-directory>] \
  [--fetch] \
  [--keep-worktree]
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --upstream-ref) UPSTREAM_REF="$2"; shift 2 ;;
    --release) NEW_RELEASE="$2"; shift 2 ;;
    --base-ref) BASE_REF="$2"; shift 2 ;;
    --downstream-ref) DOWNSTREAM_REF="$2"; shift 2 ;;
    --branch) CANDIDATE_BRANCH="$2"; shift 2 ;;
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    --fetch) FETCH_UPSTREAM=1; shift ;;
    --keep-worktree) KEEP_WORKTREE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ -n "$UPSTREAM_REF" && -n "$NEW_RELEASE" ]] || { usage >&2; exit 2; }

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

if [[ $FETCH_UPSTREAM -eq 1 ]]; then
  echo "==> Fetching upstream tags and main..."
  git fetch upstream main --tags
fi

if [[ -z "$BASE_REF" && -f downstream-release.json ]]; then
  BASE_REF="$(node -p "require('./downstream-release.json').upstreamSha")"
fi
[[ -n "$BASE_REF" ]] || { echo "Unable to determine --base-ref" >&2; exit 2; }

BASE_SHA="$(git rev-parse "${BASE_REF}^{commit}")"
TARGET_SHA="$(git rev-parse "${UPSTREAM_REF}^{commit}")"
PREV_DOWNSTREAM_SHA="$(git rev-parse "${DOWNSTREAM_REF}^{commit}")"
TARGET_SHORT="${TARGET_SHA:0:8}"

if ! git merge-base --is-ancestor "$BASE_SHA" "$TARGET_SHA"; then
  echo "ERROR: Current upstream base $BASE_SHA is not an ancestor of target $TARGET_SHA." >&2
  echo "Verify the clean upstream mirror before continuing." >&2
  exit 1
fi

if git show-ref --verify --quiet refs/heads/main; then
  MAIN_SHA="$(git rev-parse main^{commit})"
  if ! git merge-base --is-ancestor "$MAIN_SHA" "$TARGET_SHA"; then
    echo "ERROR: Local main ($MAIN_SHA) has diverged from upstream target ($TARGET_SHA)." >&2
    exit 1
  fi
fi

if [[ -z "$CANDIDATE_BRANCH" ]]; then
  CANDIDATE_BRANCH="candidate/${NEW_RELEASE}-${TARGET_SHORT}"
fi

if [[ -z "$OUT_DIR" ]]; then
  OUT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mailflow-upgrade-${NEW_RELEASE}-XXXXXX")"
else
  mkdir -p "$OUT_DIR"
fi
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
PATCH_DIR="$OUT_DIR/patches"
WORKTREE_DIR="$OUT_DIR/worktree"
mkdir -p "$PATCH_DIR"

cleanup() {
  if [[ $KEEP_WORKTREE -eq 0 && -d "$WORKTREE_DIR" ]]; then
    git -C "$REPO_ROOT" worktree remove --force "$WORKTREE_DIR" >/dev/null 2>&1 || true
    git -C "$REPO_ROOT" branch -D "$CANDIDATE_BRANCH" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "==> Exporting current downstream patch series (${BASE_SHA:0:8}..${PREV_DOWNSTREAM_SHA:0:8})..."
git format-patch --output-directory "$PATCH_DIR" "${BASE_SHA}..${PREV_DOWNSTREAM_SHA}" >/dev/null
PATCH_COUNT="$(ls -1 "$PATCH_DIR"/*.patch 2>/dev/null | wc -l | tr -d ' ')"
echo "    Exported $PATCH_COUNT patches to $PATCH_DIR"

echo "==> Computing upstream delta and overlap audit (${BASE_SHA:0:8}..${TARGET_SHORT})..."
UPSTREAM_COMMITS_COUNT="$(git rev-list --count "${BASE_SHA}..${TARGET_SHA}")"
git diff --name-only "${BASE_SHA}..${TARGET_SHA}" | sort > "$OUT_DIR/upstream-changed-files.txt"
git diff --name-only "${BASE_SHA}..${PREV_DOWNSTREAM_SHA}" | sort > "$OUT_DIR/downstream-changed-files.txt"
comm -12 "$OUT_DIR/upstream-changed-files.txt" "$OUT_DIR/downstream-changed-files.txt" > "$OUT_DIR/overlapping-files.txt"
OVERLAP_COUNT="$(wc -l < "$OUT_DIR/overlapping-files.txt" | tr -d ' ')"
echo "    Upstream commits ahead: $UPSTREAM_COMMITS_COUNT"
echo "    Overlapping files requiring semantic check: $OVERLAP_COUNT"
if [[ "$OVERLAP_COUNT" -gt 0 ]]; then
  sed 's/^/      - /' "$OUT_DIR/overlapping-files.txt"
fi

# Check for migration number collisions with downstream migrations 0082/0083
git diff --name-only "${BASE_SHA}..${TARGET_SHA}" -- backend/migrations/ > "$OUT_DIR/upstream-new-migrations.txt" || true

echo "==> Creating isolated candidate worktree on disposable branch $CANDIDATE_BRANCH at $TARGET_SHORT..."
if git show-ref --verify --quiet "refs/heads/$CANDIDATE_BRANCH"; then
  echo "ERROR: Candidate branch $CANDIDATE_BRANCH already exists." >&2
  exit 1
fi
git worktree add -b "$CANDIDATE_BRANCH" "$WORKTREE_DIR" "$TARGET_SHA" >/dev/null

APPLY_STATUS="clean"
FAILED_PATCH=""
CONFLICT_FILES=""

echo "==> Applying $PATCH_COUNT downstream patches with 3-way merge..."
for p in "$PATCH_DIR"/*.patch; do
  pname="$(basename "$p")"
  if git -C "$WORKTREE_DIR" am --3way "$p" >/dev/null 2>&1; then
    echo "    [APPLIED]  $pname"
  else
    APPLY_STATUS="conflict"
    FAILED_PATCH="$pname"
    CONFLICT_FILES="$(git -C "$WORKTREE_DIR" diff --name-only --diff-filter=U || true)"
    echo "    [CONFLICT] $pname" >&2
    if [[ -n "$CONFLICT_FILES" ]]; then
      printf '%s\n' "$CONFLICT_FILES" | sed 's/^/      ! /' >&2
    fi
    KEEP_WORKTREE=1
    break
  fi
done

HYGIENE_STATUS="skipped_due_to_conflict"
CANDIDATE_SHA=""

if [[ "$APPLY_STATUS" == "clean" ]]; then
  TARGET_UPSTREAM_VER="$(node -p "require('$WORKTREE_DIR/backend/package.json').version")"
  echo "==> Updating candidate downstream-release.json ($NEW_RELEASE on upstream $TARGET_UPSTREAM_VER @ $TARGET_SHORT)..."
  node -e '
    const fs = require("fs");
    const p = process.argv[1];
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    m.downstreamRelease = process.argv[2];
    m.upstreamVersion = process.argv[3];
    m.upstreamSha = process.argv[4];
    fs.writeFileSync(p, JSON.stringify(m, null, 2) + "\n");
  ' "$WORKTREE_DIR/downstream-release.json" "$NEW_RELEASE" "$TARGET_UPSTREAM_VER" "$TARGET_SHA"

  if ! git -C "$WORKTREE_DIR" diff --quiet -- downstream-release.json; then
    git -C "$WORKTREE_DIR" add downstream-release.json
    git -C "$WORKTREE_DIR" commit -m "chore(release): prepare downstream candidate ${NEW_RELEASE} on upstream ${TARGET_SHORT}" >/dev/null
  fi

  CANDIDATE_SHA="$(git -C "$WORKTREE_DIR" rev-parse HEAD)"
  echo "==> Running downstream hygiene audit on candidate ($CANDIDATE_SHA)..."
  if (cd "$WORKTREE_DIR" && bash scripts/check-downstream-hygiene.sh "$TARGET_SHA" HEAD); then
    HYGIENE_STATUS="passed"
  else
    HYGIENE_STATUS="failed"
  fi
fi

echo "==> Writing upgrade receipt and image build manifest to $OUT_DIR..."
node -e '
  const fs = require("fs");
  const readLines = f => fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean) : [];
  const overlaps = readLines(process.argv[1]);
  const securitySensitiveRe = /^(backend\/migrations\/|backend\/package|frontend\/package|backend\/src\/(routes\/(auth|oauth|oidc|managedMailboxes|adminMachineCredentials|integrations|accounts)|middleware\/|services\/(managedMailboxes|adminMachine|googleOAuth|ownership|backup|websocket)))/;
  const flaggedSecurityOverlaps = overlaps.filter(f => securitySensitiveRe.test(f));

  const receipt = {
    generatedAt: new Date().toISOString(),
    previousUpstreamSha: process.argv[2],
    previousDownstreamSha: process.argv[3],
    targetUpstreamSha: process.argv[4],
    upstreamCommitsAhead: Number(process.argv[5]),
    candidateRelease: process.argv[6],
    candidateBranch: process.argv[7],
    candidateSha: process.argv[8] || null,
    patchCount: Number(process.argv[9]),
    applyStatus: process.argv[10],
    failedPatch: process.argv[11] || null,
    conflictFiles: process.argv[12] ? process.argv[12].split("\n").filter(Boolean) : [],
    overlappingFiles: overlaps,
    securitySensitiveOverlaps: flaggedSecurityOverlaps,
    upstreamNewMigrations: readLines(process.argv[13]),
    hygieneStatus: process.argv[14],
    worktreeRetained: process.argv[15] === "1",
    productionAutoUpgrade: false
  };
  fs.writeFileSync(process.argv[16], JSON.stringify(receipt, null, 2) + "\n");

  const manifest = {
    release: process.argv[6],
    candidateSha: process.argv[8] || null,
    upstreamSha: process.argv[4],
    sourceRepository: "https://github.com/RayzorDuff/mailflow",
    license: "AGPL-3.0",
    ociLabels: {
      "org.opencontainers.image.version": process.argv[6],
      "org.opencontainers.image.revision": process.argv[8] || "<PENDING_CONFLICT_RESOLUTION>",
      "org.opencontainers.image.source": "https://github.com/RayzorDuff/mailflow",
      "org.opencontainers.image.licenses": "AGPL-3.0",
      "org.rootedops.mailflow.upstream-revision": process.argv[4]
    },
    buildArgs: {
      backend: {
        NODE_BASE: "<PINNED_NODE_22_ALPINE_DIGEST>",
        BUILD_SHA: process.argv[8] || "<PENDING_CONFLICT_RESOLUTION>",
        APP_VERSION: process.argv[6]
      },
      frontend: {
        NODE_BASE: "<PINNED_NODE_22_ALPINE_DIGEST>",
        FRONTEND_BASE: "<PINNED_CADDY_2_ALPINE_DIGEST>",
        VITE_BUILD_SHA: process.argv[8] || "<PENDING_CONFLICT_RESOLUTION>"
      }
    }
  };
  fs.writeFileSync(process.argv[17], JSON.stringify(manifest, null, 2) + "\n");
' \
  "$OUT_DIR/overlapping-files.txt" \
  "$BASE_SHA" \
  "$PREV_DOWNSTREAM_SHA" \
  "$TARGET_SHA" \
  "$UPSTREAM_COMMITS_COUNT" \
  "$NEW_RELEASE" \
  "$CANDIDATE_BRANCH" \
  "$CANDIDATE_SHA" \
  "$PATCH_COUNT" \
  "$APPLY_STATUS" \
  "$FAILED_PATCH" \
  "$CONFLICT_FILES" \
  "$OUT_DIR/upstream-new-migrations.txt" \
  "$HYGIENE_STATUS" \
  "$KEEP_WORKTREE" \
  "$OUT_DIR/upgrade-receipt.json" \
  "$OUT_DIR/image-build-manifest.json"

echo "Upgrade receipt:       $OUT_DIR/upgrade-receipt.json"
echo "Image build manifest:  $OUT_DIR/image-build-manifest.json"
echo "Status: apply=$APPLY_STATUS hygiene=$HYGIENE_STATUS"
if [[ "$APPLY_STATUS" != "clean" || "$HYGIENE_STATUS" != "passed" ]]; then
  exit 1
fi
