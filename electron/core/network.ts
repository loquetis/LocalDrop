import os from 'node:os';
import https from 'node:https';

/** Same public IP services LocalDrop 1.0.0 queried, in the same order. */
export const PUBLIC_IP_LOOKUP_ENDPOINTS = [
  'https://api.ipify.org?format=json',
  'https://api64.ipify.org?format=json',
] as const;

export function listLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }
  return [...new Set(addresses)];
}

export function preferredLanAddress(): string {
  return listLanAddresses()[0] ?? '127.0.0.1';
}

/**
 * LocalDrop uses TLS/WSS, not WebRTC. The equivalent of RTCPeerConnection
 * iceServers is always empty: v1.0.0 never contacted STUN or TURN.
 * Public IP discovery, when enabled, uses lookupPublicIp() instead.
 */
export function iceServersForPublicLookup(_usePublicServers: boolean): [] {
  return [];
}

export function stunUrlsForPublicLookup(usePublicServers: boolean): string[] {
  return iceServersForPublicLookup(usePublicServers);
}

export async function lookupPublicIp(timeoutMs = 3500): Promise<string | null> {
  for (const endpoint of PUBLIC_IP_LOOKUP_ENDPOINTS) {
    try {
      const ip = await fetchJsonIp(endpoint, timeoutMs);
      if (ip) return ip;
    } catch {
      // try next endpoint
    }
  }
  return null;
}

function fetchJsonIp(url: string, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { ip?: string };
          resolve(parsed.ip ?? null);
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Public IP lookup timed out.'));
    });
  });
}
