import os from 'node:os';
import https from 'node:https';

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

export async function resolvePublicAddress(
  settings: { enablePublicIpLookup: boolean; manualPublicHost: string },
  lookup: (timeoutMs?: number) => Promise<string | null> = lookupPublicIp,
): Promise<string | null> {
  if (settings.manualPublicHost) return settings.manualPublicHost;
  if (!settings.enablePublicIpLookup) return null;
  return lookup();
}

export async function lookupPublicIp(timeoutMs = 3500): Promise<string | null> {
  const endpoints = ['https://api.ipify.org?format=json', 'https://api64.ipify.org?format=json'];
  for (const endpoint of endpoints) {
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
