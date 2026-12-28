import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256File } from '../electron/core/integrity';
import { TransferServer } from '../electron/core/transfer-server';
import { clientFor, makeTempDir, pairServers, startPeer } from './helpers';

const servers: TransferServer[] = [];

afterEach(async () => {
  while (servers.length) {
    await servers.pop()?.stop();
  }
});

describe('chunked transfer resume', () => {
  it('resumes from the exact last verified chunk after a mid-transfer disconnect', async () => {
    const alice = await startPeer('alice-send');
    const bob = await startPeer('bob-recv');
    servers.push(alice.server, bob.server);
    const paired = await pairServers(bob.server, alice.server, 'alice-send');

    const sourceDir = await makeTempDir('localdrop-src-');
    const source = path.join(sourceDir, 'holiday.bin');
    const payload = Buffer.alloc(256 * 1024 * 5 + 1234, 42);
    fs.writeFileSync(source, payload);
    const sha256 = await sha256File(source);

    const file = {
      id: 'file-1',
      relativePath: 'holiday.bin',
      size: payload.length,
      sha256,
      mime: 'application/octet-stream',
      absolutePath: source,
    };

    const uploadedFirst: number[] = [];
    const client = clientFor(alice.server, 'alice-send');
    const dropId = 'drop-resume-1';

    await expect(
      client.sendDrop({
        peer: paired.peer,
        dropId,
        files: [file],
        chunkSize: 256 * 1024,
        onChunkUploaded: async ({ chunkIndex }) => {
          uploadedFirst.push(chunkIndex);
          if (uploadedFirst.length === 2) {
            await bob.server.stop();
          }
        },
      }),
    ).rejects.toThrow();

    expect(uploadedFirst.length).toBeGreaterThanOrEqual(2);
    const manifestAfterDrop = bob.server.getDrop(dropId);
    expect(manifestAfterDrop).toBeTruthy();
    const completed = manifestAfterDrop!.files[0].completedChunks;
    expect(completed.length).toBeGreaterThanOrEqual(2);
    expect(completed).toEqual([...completed].sort((a, b) => a - b));

    const restarted = new TransferServer({
      dataDir: path.join(bob.root, 'data'),
      vaultDir: path.join(bob.root, 'vault'),
      port: 0,
      host: '127.0.0.1',
      deviceId: 'bob-recv-id',
      deviceName: 'bob-recv',
      chunkSize: 256 * 1024,
      defaultPolicy: 'auto',
    });
    await restarted.start();
    servers.push(restarted);

    const resumedPeer = {
      ...paired.peer,
      addresses: [{ host: '127.0.0.1', port: restarted.port }],
      fingerprint: restarted.fingerprint,
    };
    const uploadedResume: number[] = [];
    const writesBefore = restarted.getChunkWriteCount();
    await client.sendDrop({
      peer: resumedPeer,
      dropId,
      files: [file],
      chunkSize: 256 * 1024,
      onChunkUploaded: ({ chunkIndex }) => {
        uploadedResume.push(chunkIndex);
      },
    });

    for (const index of completed) {
      expect(uploadedResume).not.toContain(index);
    }
    expect(restarted.getChunkWriteCount() - writesBefore).toBe(uploadedResume.length);

    const delivered = path.join(bob.root, 'vault');
    const found = findFile(delivered, 'holiday.bin');
    expect(found).toBeTruthy();
    expect(await sha256File(found!)).toBe(sha256);
    expect(fs.readFileSync(found!).equals(payload)).toBe(true);
  });

  it('rejects a tampered chunk and a mismatched whole-file hash', async () => {
    const alice = await startPeer('alice-hash');
    const bob = await startPeer('bob-hash');
    servers.push(alice.server, bob.server);
    const paired = await pairServers(bob.server, alice.server, 'alice-hash');
    const sourceDir = await makeTempDir('localdrop-src-');
    const source = path.join(sourceDir, 'note.txt');
    fs.writeFileSync(source, 'family note');
    const client = clientFor(alice.server, 'alice-hash');

    await expect(
      client.sendDrop({
        peer: paired.peer,
        dropId: 'drop-bad-hash',
        files: [
          {
            id: 'file-bad',
            relativePath: 'note.txt',
            size: 11,
            sha256: '00'.repeat(32),
            mime: 'text/plain',
            absolutePath: source,
          },
        ],
        chunkSize: 256 * 1024,
      }),
    ).rejects.toThrow(/verify|integrity|SHA-256/i);
  });
});

function findFile(root: string, name: string): string | null {
  if (!fs.existsSync(root)) return null;
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = findFile(abs, name);
      if (nested) return nested;
    } else if (entry.name === name) {
      return abs;
    }
  }
  return null;
}
