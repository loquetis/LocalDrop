import { describe, expect, it } from 'vitest';
import {
  buildPairingInvite,
  createPairingToken,
  parsePairingInvite,
  validatePairingToken,
} from '../electron/core/pairing';
import { startPeer } from './helpers';

describe('pairing token validation', () => {
  it('builds and parses a pairing invite', () => {
    const url = buildPairingInvite({
      host: '192.168.1.20',
      port: 47820,
      fingerprint: 'ab'.repeat(32),
      code: 'cd'.repeat(16),
    });
    expect(url).toContain('https://192.168.1.20:47820/pair?');
    const parsed = parsePairingInvite(url);
    expect(parsed.host).toBe('192.168.1.20');
    expect(parsed.port).toBe(47820);
    expect(parsed.fingerprint).toBe('ab'.repeat(32));
    expect(parsed.code).toBe('cd'.repeat(16));
  });

  it('accepts a fresh unused pairing token', () => {
    const record = createPairingToken(1_000, 5_000);
    expect(validatePairingToken(record, record.code, 2_000)).toEqual({ ok: true });
  });

  it('rejects mismatched, expired, used, and missing tokens', () => {
    const record = createPairingToken(1_000, 5_000);
    expect(validatePairingToken(record, '00'.repeat(16), 2_000)).toEqual({ ok: false, reason: 'mismatch' });
    expect(validatePairingToken(record, record.code, 7_000)).toEqual({ ok: false, reason: 'expired' });
    expect(validatePairingToken({ ...record, used: true }, record.code, 2_000)).toEqual({
      ok: false,
      reason: 'used',
    });
    expect(validatePairingToken(null, record.code, 2_000)).toEqual({ ok: false, reason: 'missing' });
  });

  it('pairs two live relays and refuses a reused invite code', async () => {
    const alice = await startPeer('alice');
    const bob = await startPeer('bob');
    try {
      const invite = alice.server.createInvite('127.0.0.1');
      const client = (await import('../electron/core/transfer-client')).TransferClient;
      const bobClient = new client({
        deviceId: 'bob-id',
        deviceName: 'bob',
        fingerprint: bob.server.fingerprint,
        port: bob.server.port,
        addresses: [{ host: '127.0.0.1', port: bob.server.port }],
      });
      const first = await bobClient.pairWithInvite(invite.url);
      bob.server.upsertPeer(first.peer);
      expect(first.peer.fingerprint).toBe(alice.server.fingerprint);
      expect(alice.server.getPeers()).toHaveLength(1);
      expect(bob.server.getPeers()).toHaveLength(1);

      await expect(bobClient.pairWithInvite(invite.url)).rejects.toThrow(/used|Pairing/i);
      expect(invite.code).toHaveLength(32);
    } finally {
      await alice.server.stop();
      await bob.server.stop();
    }
  });
});
