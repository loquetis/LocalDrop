import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../electron/core/engine';
import { resolvePublicAddress } from '../electron/core/network';

describe('public IP lookup setting', () => {
  it('is off by default and does not call public lookup providers', async () => {
    const settings = defaultSettings('/tmp/vault');
    expect(settings.enablePublicIpLookup).toBe(false);
    const lookup = vi.fn(async () => '203.0.113.10');
    await expect(resolvePublicAddress(settings, lookup)).resolves.toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('uses the same automatic lookup when the setting is on', async () => {
    const lookup = vi.fn(async () => '203.0.113.10');
    await expect(
      resolvePublicAddress({ enablePublicIpLookup: true, manualPublicHost: '' }, lookup),
    ).resolves.toBe('203.0.113.10');
    expect(lookup).toHaveBeenCalledOnce();
  });
});
