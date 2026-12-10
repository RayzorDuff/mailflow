import { readFileSync } from 'fs';

const DEFAULT_META = Object.freeze({
  distribution: 'rootedops-downstream',
  displayName: 'MailFlow (RootedOps Downstream)',
  downstreamRelease: '4.5.3-rootedops.1',
  upstreamVersion: '4.5.3',
  upstreamSha: 'cb2dc40d7295db570a0c895afe8bf06f86730085',
  sourceRepository: 'https://github.com/RayzorDuff/mailflow',
  sourceBranch: 'downstream/rootedops',
  issuesUrl: 'https://github.com/RayzorDuff/mailflow/issues',
  upstreamRepository: 'https://github.com/maathimself/mailflow',
  license: 'AGPL-3.0',
});

const SHA_RE = /^[a-f0-9]{40}$/i;

export function loadDownstreamMeta() {
  for (const rel of ['../../downstream-release.json', '../../../downstream-release.json']) {
    try {
      const parsed = JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf-8'));
      return { ...DEFAULT_META, ...parsed };
    } catch {
      // Try next candidate path (container /app/downstream-release.json vs repo root).
    }
  }
  return { ...DEFAULT_META };
}

export function buildCorrespondingSourceUrl(meta, buildSha) {
  const repo = String(meta?.sourceRepository || DEFAULT_META.sourceRepository).replace(/\/+$/, '');
  const sha = String(buildSha || '').trim();
  if (SHA_RE.test(sha)) return `${repo}/tree/${sha}`;
  const branch = String(meta?.sourceBranch || DEFAULT_META.sourceBranch).replace(/^\/+/, '');
  return `${repo}/tree/${branch}`;
}

export function getDownstreamReleaseInfo(appVersion, buildSha = 'dev', meta = loadDownstreamMeta()) {
  const sha = String(buildSha || 'dev').trim() || 'dev';
  return {
    version: appVersion,
    sha,
    distribution: meta.distribution,
    displayName: meta.displayName,
    downstreamRelease: meta.downstreamRelease,
    upstreamVersion: meta.upstreamVersion,
    upstreamSha: meta.upstreamSha,
    sourceUrl: buildCorrespondingSourceUrl(meta, sha),
    issuesUrl: meta.issuesUrl,
    upstreamUrl: meta.upstreamRepository,
    license: meta.license,
  };
}
