#!/usr/bin/env bash
# Audit downstream commits, active downstream docs, metadata, and app source for:
# 1. Accidental upstream GitHub cross-reference notifications or closing keywords
# 2. Organization-specific orchestration terms inside MailFlow application source
# 3. AGPL-3.0 LICENSE and downstream-release.json integrity
set -euo pipefail

BASE_REF="${1:-}"
HEAD_REF="${2:-HEAD}"

if [[ -z "$BASE_REF" && -f downstream-release.json ]]; then
  BASE_REF="$(node -p "require('./downstream-release.json').upstreamSha" 2>/dev/null || true)"
fi

if [[ -z "$BASE_REF" ]]; then
  echo "Usage: bash scripts/check-downstream-hygiene.sh <upstream-base-sha> [head-ref]" >&2
  exit 2
fi

fail=0
report_fail() {
  echo "HYGIENE FAIL: $1" >&2
  fail=1
}

echo "==> Checking LICENSE and downstream-release.json..."
if [[ ! -f LICENSE ]] || ! grep -q "GNU AFFERO GENERAL PUBLIC LICENSE" LICENSE; then
  report_fail "AGPL-3.0 LICENSE file missing or altered"
fi

if [[ ! -f downstream-release.json ]]; then
  report_fail "downstream-release.json missing"
else
  node -e '
    const m = require("./downstream-release.json");
    for (const k of ["distribution","downstreamRelease","upstreamVersion","upstreamSha","sourceRepository","upstreamRepository","license"]) {
      if (!m[k] || typeof m[k] !== "string") {
        console.error("Missing required metadata key:", k);
        process.exit(1);
      }
    }
    if (!/^[a-f0-9]{40}$/.test(m.upstreamSha)) {
      console.error("upstreamSha must be a 40-char hex SHA:", m.upstreamSha);
      process.exit(1);
    }
    if (m.license !== "AGPL-3.0") {
      console.error("Unexpected license:", m.license);
      process.exit(1);
    }
  ' || report_fail "downstream-release.json validation failed"
fi

echo "==> Checking commit messages in ${BASE_REF}..${HEAD_REF} for upstream notifications..."
commit_msgs="$(git log --format='%H %B' "${BASE_REF}..${HEAD_REF}")"
if printf '%s\n' "$commit_msgs" | grep -Eiq '(maathimself/mailflow#[0-9]+|github\.com/maathimself/mailflow/(issues|pull)/[0-9]+|(close[sd]?|fix(e[sd])?|resolve[sd]?)[[:space:]]+(maathimself/mailflow)?#[0-9]+)'; then
  report_fail "Commit messages in ${BASE_REF}..${HEAD_REF} contain forbidden upstream issue reference or closing keyword"
fi
if printf '%s\n' "$commit_msgs" | grep -Eq '(^|[[:space:](])#(97|836|851)([^0-9]|$)'; then
  report_fail "Commit messages contain bare historical upstream issue number (#97, #836, or #851)"
fi

echo "==> Checking active downstream documentation for upstream issue cross-references..."
doc_files=()
while IFS= read -r f; do
  [[ -n "$f" ]] && doc_files+=("$f")
done < <(git ls-files docs/downstream/ docs/managed-mailboxes.md docs/admin-machine-provisioning.md)

if [[ ${#doc_files[@]} -gt 0 ]]; then
  if grep -Eni '(maathimself/mailflow#[0-9]+|github\.com/maathimself/mailflow/(issues|pull)/[0-9]+)' "${doc_files[@]}"; then
    report_fail "Downstream docs contain active upstream issue/PR cross-reference links"
  fi
  if grep -En '(^|[[:space:](])#(97|836|851)([^0-9]|$)' "${doc_files[@]}"; then
    report_fail "Downstream docs contain bare historical upstream issue numbers (#97, #836, or #851)"
  fi
fi

echo "==> Checking application source for organization-specific orchestration leakage..."
if grep -Enri '(Dank Mushrooms|Rooted Psyche|OrgWorks)' backend/src/ frontend/src/ backend/migrations/ 2>/dev/null; then
  report_fail "Application source contains organization-specific terms (must remain organization-neutral)"
fi

echo "==> Checking ErrorBoundary and updateCheck target downstream repository..."
if grep -q 'github\.com/maathimself/mailflow' frontend/src/components/ErrorBoundary.jsx; then
  report_fail "ErrorBoundary.jsx still directs crash reports to upstream repository"
fi
if grep -q "UPDATE_CHECK_REPO || 'maathimself/mailflow'" backend/src/services/updateCheck.js; then
  report_fail "updateCheck.js still defaults UPDATE_CHECK_REPO to upstream repository"
fi

if [[ $fail -ne 0 ]]; then
  exit 1
fi
echo "DOWNSTREAM_HYGIENE_PASSED (${BASE_REF:0:8}..$(git rev-parse --short "$HEAD_REF"))"
