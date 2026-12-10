import { describe, it, expect } from 'vitest';
import {
  loadDownstreamMeta,
  buildCorrespondingSourceUrl,
  getDownstreamReleaseInfo,
} from './downstreamMeta.js';

describe('downstreamMeta', () => {
  it('loads canonical downstream release metadata', () => {
    const meta = loadDownstreamMeta();
    expect(meta.distribution).toBe('rootedops-downstream');
    expect(meta.downstreamRelease).toBe('4.5.3-rootedops.1');
    expect(meta.upstreamVersion).toBe('4.5.3');
    expect(meta.upstreamSha).toMatch(/^[a-f0-9]{40}$/);
    expect(meta.sourceRepository).toBe('https://github.com/RayzorDuff/mailflow');
    expect(meta.upstreamRepository).toBe('https://github.com/maathimself/mailflow');
    expect(meta.license).toBe('AGPL-3.0');
  });

  it('links exact corresponding source commit when BUILD_SHA is a 40-char SHA', () => {
    const meta = loadDownstreamMeta();
    const sha = 'a'.repeat(40);
    expect(buildCorrespondingSourceUrl(meta, sha)).toBe(
      `https://github.com/RayzorDuff/mailflow/tree/${sha}`
    );
  });

  it('falls back to downstream branch URL for non-SHA dev builds', () => {
    const meta = loadDownstreamMeta();
    expect(buildCorrespondingSourceUrl(meta, 'dev')).toBe(
      'https://github.com/RayzorDuff/mailflow/tree/downstream/rootedops'
    );
  });

  it('returns additive version payload preserving version and sha fields', () => {
    const sha = 'b'.repeat(40);
    const info = getDownstreamReleaseInfo('4.5.3-rootedops.1', sha);
    expect(info.version).toBe('4.5.3-rootedops.1');
    expect(info.sha).toBe(sha);
    expect(info.distribution).toBe('rootedops-downstream');
    expect(info.sourceUrl).toBe(`https://github.com/RayzorDuff/mailflow/tree/${sha}`);
    expect(info.issuesUrl).toBe('https://github.com/RayzorDuff/mailflow/issues');
    expect(info.license).toBe('AGPL-3.0');
  });
});
