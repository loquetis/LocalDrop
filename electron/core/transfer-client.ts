import fs from 'node:fs';
import { chunkByteRange, chunkCount, missingChunks } from './chunking';
import { sha256Buffer } from './integrity';
import { parsePairingInvite } from './pairing';
import { pinnedJson, pinnedRequest } from './tls-client';
import type { DropManifest, FileEntry, ParsedInvite, PeerAddress, TrustedPeer } from './types';

export interface LocalSendFile extends FileEntry {
  absolutePath: string;
}

export interface PairResult {
  peer: TrustedPeer;
  remote: {
    deviceId: string;
    name: string;
    fingerprint: string;
    port: number;
    peerToken: string;
  };
}

export class TransferClient {
  constructor(
    private readonly local: {
      deviceId: string;
      deviceName: string;
      fingerprint: string;
      port: number;
      addresses: PeerAddress[];
    },
  ) {}

  async pairWithInvite(invite: string): Promise<PairResult> {
    const parsed = parsePairingInvite(invite);
    return this.pair(parsed);
  }

  async pair(parsed: ParsedInvite): Promise<PairResult> {
    const { status, data } = await pinnedJson<{
      ok?: boolean;
      error?: string;
      peerToken: string;
      deviceId: string;
      name: string;
      fingerprint: string;
      port: number;
    }>(`https://${hostPort(parsed.host, parsed.port)}/api/pair`, parsed.fingerprint, {
      method: 'POST',
      body: JSON.stringify({
        code: parsed.code,
        deviceId: this.local.deviceId,
        name: this.local.deviceName,
        fingerprint: this.local.fingerprint,
        port: this.local.port,
        addresses: this.local.addresses,
      }),
    });
    if (status !== 200 || !data.peerToken) {
      throw new Error(data.error ?? 'Pairing failed.');
    }
    const peer: TrustedPeer = {
      id: data.deviceId,
      name: data.name,
      fingerprint: data.fingerprint,
      peerToken: data.peerToken,
      addresses: [{ host: parsed.host, port: parsed.port }],
      policy: 'ask',
      pairedAt: Date.now(),
      lastSeenAt: Date.now(),
      online: true,
    };
    return {
      peer,
      remote: data,
    };
  }

  async health(peer: TrustedPeer): Promise<boolean> {
    for (const address of peer.addresses) {
      try {
        const { status } = await pinnedJson<{ ok: boolean }>(
          `https://${hostPort(address.host, address.port)}/health`,
          peer.fingerprint,
          { timeoutMs: 2500 },
        );
        if (status === 200) return true;
      } catch {
        // try next address
      }
    }
    return false;
  }

  async sendDrop(opts: {
    peer: TrustedPeer;
    dropId: string;
    files: LocalSendFile[];
    chunkSize: number;
    shouldAbort?: () => boolean;
    shouldPause?: () => boolean;
    onProgress?: (info: { fileId: string; bytesTransferred: number; chunkIndex: number }) => void;
    onChunkUploaded?: (info: { fileId: string; chunkIndex: number }) => void | Promise<void>;
  }): Promise<DropManifest> {
    const address = await this.pickAddress(opts.peer);
    const base = `https://${hostPort(address.host, address.port)}`;
    const auth = { Authorization: `Bearer ${opts.peer.peerToken}` };

    const offer = await pinnedJson<{ error?: string; manifest: DropManifest }>(`${base}/api/drops`, opts.peer.fingerprint, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        dropId: opts.dropId,
        chunkSize: opts.chunkSize,
        files: opts.files.map(({ absolutePath: _absolutePath, ...file }) => file),
      }),
      timeoutMs: 10 * 60 * 1000,
    });
    if (offer.status !== 200) {
      throw new Error(offer.data.error ?? 'Peer did not accept the drop.');
    }

    let manifest = offer.data.manifest;
    for (const file of opts.files) {
      const remoteFile = manifest.files.find((item) => item.fileId === file.id);
      if (!remoteFile) {
        throw new Error(`Peer manifest is missing ${file.relativePath}.`);
      }
      const total = chunkCount(file.size, remoteFile.chunkSize);
      const todo = missingChunks(total, remoteFile.completedChunks);
      const handle = file.size > 0 ? await fs.promises.open(file.absolutePath, 'r') : null;
      try {
        for (const index of todo) {
          while (opts.shouldPause?.()) {
            await delay(200);
            if (opts.shouldAbort?.()) {
              throw new Error('Transfer cancelled.');
            }
          }
          if (opts.shouldAbort?.()) {
            throw new Error('Transfer cancelled.');
          }
          const range = chunkByteRange(file.size, remoteFile.chunkSize, index);
          const buffer = Buffer.alloc(range.length);
          if (handle) {
            await handle.read(buffer, 0, range.length, range.start);
          }
          const hash = sha256Buffer(buffer);
          const put = await pinnedRequest(
            `${base}/api/drops/${opts.dropId}/files/${file.id}/chunks/${index}`,
            opts.peer.fingerprint,
            {
              method: 'PUT',
              headers: {
                ...auth,
                'Content-Type': 'application/octet-stream',
                'X-Chunk-SHA256': hash,
              },
              body: buffer,
              timeoutMs: 60000,
            },
          );
          if (put.status !== 200) {
            throw new Error(`Chunk upload failed (${put.status}): ${put.body.toString('utf8')}`);
          }
          await opts.onChunkUploaded?.({ fileId: file.id, chunkIndex: index });
          const transferred = Math.min(file.size, (index + 1) * remoteFile.chunkSize);
          opts.onProgress?.({ fileId: file.id, bytesTransferred: transferred, chunkIndex: index });
        }
      } finally {
        await handle?.close();
      }
    }

    const complete = await pinnedJson<{ error?: string; manifest: DropManifest }>(
      `${base}/api/drops/${opts.dropId}/complete`,
      opts.peer.fingerprint,
      { method: 'POST', headers: auth, timeoutMs: 120000 },
    );
    if (complete.status !== 200) {
      throw new Error(complete.data.error ?? 'Peer could not verify the drop.');
    }
    return complete.data.manifest;
  }

  async fetchManifest(peer: TrustedPeer, dropId: string): Promise<DropManifest> {
    const address = await this.pickAddress(peer);
    const { status, data } = await pinnedJson<DropManifest & { error?: string }>(
      `https://${hostPort(address.host, address.port)}/api/drops/${dropId}`,
      peer.fingerprint,
      { headers: { Authorization: `Bearer ${peer.peerToken}` } },
    );
    if (status !== 200) {
      throw new Error(data.error ?? 'Could not load drop manifest.');
    }
    return data;
  }

  async cancelDrop(peer: TrustedPeer, dropId: string): Promise<void> {
    const address = await this.pickAddress(peer);
    await pinnedJson(
      `https://${hostPort(address.host, address.port)}/api/drops/${dropId}/cancel`,
      peer.fingerprint,
      { method: 'POST', headers: { Authorization: `Bearer ${peer.peerToken}` } },
    );
  }

  private async pickAddress(peer: TrustedPeer): Promise<PeerAddress> {
    for (const address of peer.addresses) {
      try {
        const { status } = await pinnedJson<{ ok: boolean }>(
          `https://${hostPort(address.host, address.port)}/health`,
          peer.fingerprint,
          { timeoutMs: 2500 },
        );
        if (status === 200) return address;
      } catch {
        // try next
      }
    }
    throw new Error(`${peer.name} is offline or unreachable.`);
  }
}

function hostPort(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
