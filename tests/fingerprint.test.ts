import { afterEach, describe, expect, it } from 'vitest';
import { generateSelfSignedCert } from '../electron/core/certs';
import {
  fingerprintFromCertPem,
  fingerprintsMatch,
  normalizeFingerprint,
} from '../electron/core/fingerprint';
import { pinnedJson } from '../electron/core/tls-client';
import { startPeer } from './helpers';
import type { TransferServer } from '../electron/core/transfer-server';

const servers: TransferServer[] = [];

afterEach(async () => {
  while (servers.length) {
    await servers.pop()?.stop();
  }
});

describe('certificate fingerprint pinning', () => {
  it('computes a stable SHA-256 fingerprint from a PEM certificate', async () => {
    const bundle = await generateSelfSignedCert();
    const fingerprint = fingerprintFromCertPem(bundle.cert);
    expect(fingerprint).toHaveLength(64);
    expect(fingerprint).toBe(bundle.fingerprint);
    expect(fingerprintsMatch(fingerprint, bundle.fingerprint.toUpperCase())).toBe(true);
    expect(normalizeFingerprint('aa:bb')).toBe('aabb');
  });

  it('accepts a TLS connection when the pinned fingerprint matches', async () => {
    const peer = await startPeer('pin-ok');
    servers.push(peer.server);
    const response = await pinnedJson<{ ok: boolean; fingerprint: string }>(
      `https://127.0.0.1:${peer.server.port}/health`,
      peer.server.fingerprint,
    );
    expect(response.status).toBe(200);
    expect(response.data.ok).toBe(true);
    expect(fingerprintsMatch(response.data.fingerprint, peer.server.fingerprint)).toBe(true);
  });

  it('rejects a TLS connection when the pinned fingerprint does not match', async () => {
    const peer = await startPeer('pin-bad');
    servers.push(peer.server);
    const other = await generateSelfSignedCert();
    await expect(
      pinnedJson(`https://127.0.0.1:${peer.server.port}/health`, other.fingerprint),
    ).rejects.toThrow(/fingerprint mismatch/i);
  });
});
