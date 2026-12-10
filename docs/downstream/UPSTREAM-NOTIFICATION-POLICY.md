# Upstream Notification Protection Policy

This downstream distribution respects upstream MailFlow's product scope decisions and prevents routine downstream maintenance from generating unsolicited cross-reference notifications in `maathimself/mailflow`.

## Mandatory Rules for All Downstream Maintenance

1. **No upstream issue/PR auto-links in new commits, PRs, comments, or docs:**
   - Never write `maathimself/mailflow#NNN`, `https://github.com/maathimself/mailflow/issues/NNN`, or `https://github.com/maathimself/mailflow/pull/NNN` in commit messages, PR descriptions, PR comments, release notes, or active documentation.
   - Never use GitHub closing keywords (`Closes`, `Fixes`, `Resolves`) referencing any upstream repository or issue.
   - When historical provenance is helpful, use neutral plain text (e.g., *"upstream MailFlow 4.5.3 baseline `cb2dc40d`"* or *"declined upstream feature direction"*), or link exclusively to downstream `RayzorDuff/mailflow` issues/PRs.
2. **Target only approved downstream repositories for automated/routine writes:**
   - Never run automated comments, issue creation, PR submission, or release notifications against `maathimself/mailflow`.
   - Any informational communication to upstream requires explicit, separate operator approval.
3. **Preserve historical Git commits without rewriting:**
   - Older published historical commits and historical branches are preserved as immutable records and are not force-pushed or rewritten.
   - All new commits on `downstream/rootedops` are audited before push using `scripts/check-downstream-hygiene.sh`.
4. **Error UI and update checks point downstream:**
   - Frontend crash recovery (`ErrorBoundary.jsx`) directs users to `github.com/RayzorDuff/mailflow/issues`.
   - Default `UPDATE_CHECK_REPO` in `backend/src/services/updateCheck.js` targets `RayzorDuff/mailflow` (not `maathimself/mailflow`).

## Automated Enforcement

Run before pushing any commit or opening/updating a downstream PR:

```sh
bash scripts/check-downstream-hygiene.sh <UPSTREAM_BASE_SHA> HEAD
```

## GitHub Fork-Network Visibility Limitations

Operators and maintainers should be aware of platform behaviors that **cannot** be suppressed from inside a GitHub fork:

- **Fork network graph & commit visibility:** Because `RayzorDuff/mailflow` is a public GitHub fork of `maathimself/mailflow`, GitHub's network graph links the repositories, and commits pushed to the fork are addressable by SHA within the shared GitHub object network.
- **Unqualified `#NNN` references:** Even inside a fork, writing bare `#NNN` in a commit message that is later inspected on upstream's commit viewer (or copied into an upstream comment) can visually render as an issue link on the viewing repository. Downstream commits therefore avoid bare upstream issue numbers completely.
- **Historical cross-references:** Any cross-reference created on earlier historical PRs or commits before this policy took effect remains in GitHub's historical timeline and is not altered by later downstream commits.
- **Default PR target on GitHub UI:** GitHub's web UI defaults new pull requests from a fork to target the upstream repository's `main` branch. Always explicitly select `RayzorDuff/mailflow` (`main`) as the base repository and verify `--repo RayzorDuff/mailflow` when using `gh`.
