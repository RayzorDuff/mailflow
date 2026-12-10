# First custom release: security disposition

Reviewed 2026-12-03. Upstream `7e45632765b3cf342bdd6b5fae7ac10475093966`
(4.5.2) was merged separately. Its six commits after the original fork baseline
cover counts, draft autosave and versioning; its dependency manifests contain no
remediation for the reported advisories.

The dependency remediation is a separate commit from OAuth changes. No force
upgrade or advisory waiver was used. Both `npm audit --omit=dev` and full
`npm audit` report zero findings for both components after remediation. This is
an npm advisory result, not a scan of an unbuilt container image or a guarantee
against undisclosed defects. Repeat the audits at the operator's final revision.

| Area | Remediation and compatibility review |
| --- | --- |
| cross-spawn | Lockfile update to patched 7.1.x. GHSA-ghv9-86vm-4v8m concerns Windows batch execution; production Linux exposure differs, but the dependency was updated rather than waived. |
| ws | Update to patched 8.23.x; GHSA-37g9-w4hg-h9qr affects automatic pong response buffering and is relevant to the backend's WebSocket server. |
| fast-xml-parser | Update within major 5 above 5.12.0 for GHSA-474x-hrwr-fgx4 and GHSA-7cfw-w2rf-f3jc. |
| archiver/glob/minimatch | Archiver 8 removes the old archiver-utils/zip-stream chain; migrate the attachment ZIP route to `ZipArchive`. Apply a reviewed minimatch 11 override under readdir-glob. ZIP member decompression and glob selection regression tests verify both paths. |
| i18next | Patched major 26 release; existing localization/render checks retained. |
| React Router | Major 7.18.7 upgrade is required by the reported advisories; no patched major 6 release was available in the audit. MailFlow uses BrowserRouter, Routes, Route and Navigate; production compilation and full frontend regression are acceptance gates. |
| Development/build dependencies | Compatible lockfile updates clear ESLint, Vitest, Vite, cross-spawn, Electron and other transitive findings. Frontend tar is overridden to patched major 8. Only vulnerable minimatch majors 7–11 are overridden; old majors with different callable APIs remain on their own maintained versions. |

Primary advisory references:
- https://github.com/advisories/GHSA-ghv9-86vm-4v8m
- https://github.com/advisories/GHSA-37g9-w4hg-h9qr
- https://github.com/advisories/GHSA-474x-hrwr-fgx4
- https://github.com/advisories/GHSA-7cfw-w2rf-f3jc
- https://github.com/advisories/GHSA-3g3m-2fjr-6pw4
- https://github.com/advisories/GHSA-g3hv-75wg-m249
- https://github.com/advisories/GHSA-c859-jr93-m5j4
- https://github.com/advisories/GHSA-6jcc-5g8w-32mx
- https://github.com/advisories/GHSA-wrjc-x8rr-h8h6
- https://github.com/advisories/GHSA-337j-9hxr-rhxg
- https://github.com/advisories/GHSA-7m2v-44vx-v55w
- https://github.com/advisories/GHSA-x8j4-g9rr-8j87
- https://github.com/advisories/GHSA-7c32-79xj-j3jp

Desktop/mobile packaging is outside this web-container release. Its dependency
API overrides require a separate packaging acceptance run before publishing
native applications. Do not use this release's web build as native-app evidence.

GPL-3.0 source and notices remain present. Any distributed custom images must
identify this fork and exact corresponding source, retaining upstream copyright
and license materials; no CLA or upstream public submission is made by this work.
