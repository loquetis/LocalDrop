import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Buffer, sha256File, verifyChunk, verifyFileIntegrity } from '../electron/core/integrity';
import { makeTempDir } from './helpers';

describe('SHA-256 integrity checks', () => {
  it('hashes buffers and files consistently', async () => {
    const dir = await makeTempDir('localdrop-hash-');
    const file = path.join(dir, 'photo.bin');
    const payload = Buffer.from('full-resolution-family-photo');
    fs.writeFileSync(file, payload);
    expect(sha256Buffer(payload)).toBe(await sha256File(file));
    expect(verifyChunk(payload, sha256Buffer(payload))).toBe(true);
    expect(verifyChunk(payload, sha256Buffer(Buffer.from('tampered')))).toBe(false);
    expect(await verifyFileIntegrity(file, sha256Buffer(payload))).toBe(true);
  });

  it('fails whole-file verification after a silent byte change', async () => {
    const dir = await makeTempDir('localdrop-hash-');
    const file = path.join(dir, 'video.bin');
    fs.writeFileSync(file, Buffer.alloc(4096, 7));
    const original = await sha256File(file);
    fs.writeFileSync(file, Buffer.alloc(4096, 8));
    expect(await verifyFileIntegrity(file, original)).toBe(false);
  });
});
