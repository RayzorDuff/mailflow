import { describe, expect, it } from 'vitest';
import { ZipArchive } from 'archiver';
import { inflateRawSync } from 'node:zlib';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function zip(append) {
  const archive = new ZipArchive({ zlib: { level: 6 } });
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    archive.on('data', chunk => chunks.push(chunk));
    archive.on('error', reject); archive.on('end', () => resolve(Buffer.concat(chunks)));
  });
  append(archive); await archive.finalize(); return completed;
}
function entries(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let pos = bytes.readUInt32LE(end + 16);
  const result = {};
  for (let n = 0; n < bytes.readUInt16LE(end + 10); n++) {
    expect(bytes.readUInt32LE(pos)).toBe(0x02014b50);
    const nameLen = bytes.readUInt16LE(pos + 28), extra = bytes.readUInt16LE(pos + 30), comment = bytes.readUInt16LE(pos + 32);
    const name = bytes.subarray(pos + 46, pos + 46 + nameLen).toString();
    const local = bytes.readUInt32LE(pos + 42);
    const offset = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const compressed = bytes.subarray(offset, offset + bytes.readUInt32LE(pos + 20));
    result[name] = (bytes.readUInt16LE(pos + 10) === 8 ? inflateRawSync(compressed) : compressed).toString();
    pos += 46 + nameLen + extra + comment;
  }
  return result;
}
describe('Archiver 8 compatibility for attachment ZIP downloads', () => {
  it('writes complete ZIP members from attachment buffers', async () => {
    const output = await zip(archive => {
      archive.append(Buffer.from('invoice content'), { name: 'invoice.txt' });
      archive.append(Buffer.from('second content'), { name: 'second.txt' });
    });
    expect(entries(output)).toEqual({ 'invoice.txt': 'invoice content', 'second.txt': 'second content' });
  });
  it('keeps glob matching compatible with the patched minimatch dependency', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mailflow-zip-'));
    try {
      await writeFile(join(dir, 'keep.txt'), 'selected'); await writeFile(join(dir, 'skip.csv'), 'excluded');
      const output = await zip(archive => archive.glob('*.txt', { cwd: dir }));
      expect(entries(output)).toEqual({ 'keep.txt': 'selected' });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
