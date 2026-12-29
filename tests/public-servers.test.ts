import https from 'node:https';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, LocalDropEngine } from '../electron/core/engine';
import {
  iceServersForPublicLookup,
  lookupPublicIp,
  PUBLIC_IP_LOOKUP_ENDPOINTS,
  stunUrlsForPublicLookup,
} from '../electron/core/network';
import { makeTempDir } from './helpers';

const engines: LocalDropEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    await engines.pop()?.stop();
  }
});

describe('public server opt-in', () => {
  it('defaults public servers off and never advertises STUN URLs', () => {
    const settings = defaultSettings('/tmp/localdrop-vault');
    expect(settings.enablePublicIpLookup).toBe(false);
    expect(iceServersForPublicLookup(settings.enablePublicIpLookup)).toEqual([]);
    expect(stunUrlsForPublicLookup(settings.enablePublicIpLookup)).toEqual([]);
    expect(stunUrlsForPublicLookup(true)).toEqual([]);
    expect(JSON.stringify(iceServersForPublicLookup(false))).not.toMatch(/stun:|turn:/i);
  });

  it('does not look up a public IP or contact ipify when the setting is off', async () => {
    const getSpy = vi.spyOn(https, 'get');
    const root = await makeTempDir('localdrop-offline-lookup-');
    const engine = new LocalDropEngine(path.join(root, 'data'), {
      ...defaultSettings(path.join(root, 'vault')),
      port: 0,
      enableUpnp: false,
      enableDiscovery: false,
    });
    engines.push(engine);
    await engine.start();

    expect(engine.settings.enablePublicIpLookup).toBe(false);
    expect(getSpy).not.toHaveBeenCalled();
    expect(engine.getStatus().publicAddress).toBeNull();

    const invite = await engine.createInvite();
    expect(invite.host).toBe(engine.getStatus().lanAddresses[0] ?? '127.0.0.1');
    expect(invite.url).toContain(invite.host);
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('uses a manual public host without contacting third-party servers when lookup is off', async () => {
    const getSpy = vi.spyOn(https, 'get');
    const root = await makeTempDir('localdrop-manual-host-');
    const engine = new LocalDropEngine(path.join(root, 'data'), {
      ...defaultSettings(path.join(root, 'vault')),
      port: 0,
      enableUpnp: false,
      enableDiscovery: false,
      enablePublicIpLookup: false,
      manualPublicHost: 'drop.example.family',
    });
    engines.push(engine);
    await engine.start();

    expect(getSpy).not.toHaveBeenCalled();
    expect(engine.getStatus().publicAddress).toBe('drop.example.family');
    const invite = await engine.createInvite();
    expect(invite.publicUrl).toContain('drop.example.family');
  });

  it('matches v1.0.0 public IP detection when the setting is on', async () => {
    expect([...PUBLIC_IP_LOOKUP_ENDPOINTS]).toEqual([
      'https://api.ipify.org?format=json',
      'https://api64.ipify.org?format=json',
    ]);

    const requested: string[] = [];
    vi.spyOn(https, 'get').mockImplementation(((url: string, _opts: unknown, cb: (res: EventEmitter) => void) => {
      requested.push(String(url));
      const req = new EventEmitter() as EventEmitter & { destroy: (error?: Error) => void };
      req.destroy = () => undefined;
      const res = new EventEmitter();
      queueMicrotask(() => {
        cb(res);
        res.emit('data', Buffer.from(JSON.stringify({ ip: '203.0.113.40' })));
        res.emit('end');
      });
      return req as unknown as ReturnType<typeof https.get>;
    }) as typeof https.get);

    await expect(lookupPublicIp()).resolves.toBe('203.0.113.40');
    expect(requested).toEqual(['https://api.ipify.org?format=json']);

    requested.length = 0;
    const root = await makeTempDir('localdrop-online-lookup-');
    const engine = new LocalDropEngine(path.join(root, 'data'), {
      ...defaultSettings(path.join(root, 'vault')),
      port: 0,
      enableUpnp: false,
      enableDiscovery: false,
      enablePublicIpLookup: true,
    });
    engines.push(engine);
    await engine.start();

    expect(requested[0]).toBe('https://api.ipify.org?format=json');
    expect(engine.getStatus().publicAddress).toBe('203.0.113.40');
    const invite = await engine.createInvite();
    expect(invite.publicUrl).toContain('203.0.113.40');
    expect(iceServersForPublicLookup(true)).toEqual([]);
  });

  it('falls back to api64.ipify.org when the first v1.0.0 lookup fails', async () => {
    const requested: string[] = [];
    vi.spyOn(https, 'get').mockImplementation(((url: string, _opts: unknown, cb: (res: EventEmitter) => void) => {
      requested.push(String(url));
      const req = new EventEmitter() as EventEmitter & { destroy: (error?: Error) => void };
      req.destroy = () => undefined;
      if (String(url).includes('api64.ipify.org')) {
        const res = new EventEmitter();
        queueMicrotask(() => {
          cb(res);
          res.emit('data', Buffer.from(JSON.stringify({ ip: '2001:db8::40' })));
          res.emit('end');
        });
      } else {
        queueMicrotask(() => req.emit('error', new Error('offline')));
      }
      return req as unknown as ReturnType<typeof https.get>;
    }) as typeof https.get);

    await expect(lookupPublicIp()).resolves.toBe('2001:db8::40');
    expect(requested).toEqual([
      'https://api.ipify.org?format=json',
      'https://api64.ipify.org?format=json',
    ]);
  });

  it('applies the toggle to new lookups without restarting the relay', async () => {
    const getSpy = vi.spyOn(https, 'get').mockImplementation(((_url: string, _opts: unknown, cb: (res: EventEmitter) => void) => {
      const req = new EventEmitter() as EventEmitter & { destroy: (error?: Error) => void };
      req.destroy = () => undefined;
      const res = new EventEmitter();
      queueMicrotask(() => {
        cb(res);
        res.emit('data', Buffer.from(JSON.stringify({ ip: '198.51.100.20' })));
        res.emit('end');
      });
      return req as unknown as ReturnType<typeof https.get>;
    }) as typeof https.get);

    const root = await makeTempDir('localdrop-toggle-');
    const engine = new LocalDropEngine(path.join(root, 'data'), {
      ...defaultSettings(path.join(root, 'vault')),
      port: 0,
      enableUpnp: false,
      enableDiscovery: false,
    });
    engines.push(engine);
    await engine.start();
    const port = engine.getStatus().port;
    const fingerprint = engine.getStatus().fingerprint;
    expect(getSpy).not.toHaveBeenCalled();

    await engine.applySettings({ ...engine.settings, enablePublicIpLookup: true });
    expect(engine.getStatus().port).toBe(port);
    expect(engine.getStatus().fingerprint).toBe(fingerprint);
    expect(engine.getStatus().running).toBe(true);
    expect(engine.getStatus().publicAddress).toBe('198.51.100.20');
    expect(getSpy).toHaveBeenCalled();

    getSpy.mockClear();
    await engine.applySettings({ ...engine.settings, enablePublicIpLookup: false, manualPublicHost: '' });
    expect(engine.getStatus().port).toBe(port);
    expect(engine.getStatus().fingerprint).toBe(fingerprint);
    expect(engine.getStatus().publicAddress).toBeNull();
    expect(getSpy).not.toHaveBeenCalled();
  });
});
