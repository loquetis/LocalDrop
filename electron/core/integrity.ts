import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';

export function sha256Buffer(data: Buffer | Uint8Array | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex');
}

export function verifyChunk(data: Buffer, expectedSha256: string): boolean {
  const actual = sha256Buffer(data);
  if (actual.length !== expectedSha256.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expectedSha256.toLowerCase(), 'hex'));
  } catch {
    return actual === expectedSha256.toLowerCase();
  }
}

export function assertChunkIntegrity(data: Buffer, expectedSha256: string): void {
  if (!verifyChunk(data, expectedSha256)) {
    throw new Error('Chunk SHA-256 integrity check failed.');
  }
}

export async function verifyFileIntegrity(filePath: string, expectedSha256: string): Promise<boolean> {
  const actual = await sha256File(filePath);
  return actual === expectedSha256.toLowerCase();
}

export async function assertFileIntegrity(filePath: string, expectedSha256: string): Promise<void> {
  const ok = await verifyFileIntegrity(filePath, expectedSha256);
  if (!ok) {
    throw new Error('Whole-file SHA-256 integrity check failed.');
  }
}
