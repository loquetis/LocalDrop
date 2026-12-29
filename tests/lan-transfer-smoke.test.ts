import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, LocalDropEngine } from '../electron/core/engine';
import { sha256File } from '../electron/core/integrity';
import { preferredLanAddress } from '../electron/core/network';
import { makeTempDir } from './helpers';

const engines: LocalDropEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    await engines.pop()?.stop();
  }
});

describe('two-instance LAN transfer with public servers off', () => {
  it('pairs over the LAN IP and completes a drop without third-party lookups', async () => {
    const getSpy = vi.spyOn(https, 'get');
    const lanHost = preferredLanAddress();

    const aliceRoot = await makeTempDir('localdrop-lan-alice-');
    const bobRoot = await makeTempDir('localdrop-lan-bob-');
    const alice = new LocalDropEngine(path.join(aliceRoot, 'data'), {
      ...defaultSettings(path.join(aliceRoot, 'vault')),
      deviceName: 'Alice LAN',
      port: 0,
      enableUpnp: false,
      enableDiscovery: false,
      enablePublicIpLookup: false,
    });
    const bob = new LocalDropEngine(path.join(bobRoot, 'data'), {
      ...defaultSettings(path.join(bobRoot, 'vault')),
      deviceName: 'Bob LAN',
      port: 0,
      enableUpnp: false,
      enableDiscovery: false,
      enablePublicIpLookup: false,
    });
    engines.push(alice, bob);
    await alice.start();
    await bob.start();

    expect(alice.settings.enablePublicIpLookup).toBe(false);
    expect(bob.settings.enablePublicIpLookup).toBe(false);
    expect(getSpy).not.toHaveBeenCalled();

    const invite = await alice.createInvite();
    expect(invite.host === lanHost || invite.host === '127.0.0.1' || alice.getStatus().lanAddresses.includes(invite.host)).toBe(
      true,
    );
    expect(invite.url).not.toMatch(/ipify|stun:/i);

    const paired = await bob.pairWithInvite(invite.url);
    expect(paired.fingerprint).toBe(alice.getStatus().fingerprint);
    bob.server?.updatePeerPolicy(alice.deviceId, 'auto');

    const source = path.join(aliceRoot, 'lan-photo.bin');
    const payload = Buffer.alloc(256 * 1024 + 2048, 7);
    fs.writeFileSync(source, payload);
    const sha256 = await sha256File(source);

    await alice.queueDrop(bob.deviceId, [source]);
    const delivered = await waitForFile(path.join(bobRoot, 'vault'), 'lan-photo.bin', 15000);
    expect(delivered).toBeTruthy();
    expect(await sha256File(delivered!)).toBe(sha256);
    expect(fs.readFileSync(delivered!).equals(payload)).toBe(true);
    expect(getSpy).not.toHaveBeenCalled();
  });
});

async function waitForFile(root: string, name: string, timeoutMs: number): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = findFile(root, name);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return findFile(root, name);
}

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
