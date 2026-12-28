import https from 'node:https';
import { URL } from 'node:url';
import { assertFingerprint, fingerprintFromRawCert } from './fingerprint';

export interface PinnedRequestOptions {
  method?: string;
  headers?: Record<string, string | number>;
  body?: Buffer | string;
  timeoutMs?: number;
}

export interface PinnedResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
  fingerprint: string;
}

export function pinnedRequest(
  urlString: string,
  expectedFingerprint: string,
  options: PinnedRequestOptions = {},
): Promise<PinnedResponse> {
  const url = new URL(urlString);
  const body = options.body
    ? Buffer.isBuffer(options.body)
      ? options.body
      : Buffer.from(options.body)
    : undefined;

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: options.method ?? 'GET',
        headers: {
          ...(body ? { 'Content-Length': body.length } : {}),
          ...options.headers,
        },
        rejectUnauthorized: false,
        servername: url.hostname === '127.0.0.1' || url.hostname === '::1' ? 'localhost' : url.hostname,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
            fingerprint: expectedFingerprint,
          });
        });
      },
    );

    req.on('socket', (socket) => {
      socket.on('secureConnect', () => {
        try {
          const cert = (socket as typeof socket & { getPeerCertificate: () => { raw?: Buffer } }).getPeerCertificate();
          if (!cert?.raw) {
            req.destroy(new Error('Peer did not present a TLS certificate.'));
            return;
          }
          const actual = fingerprintFromRawCert(cert.raw);
          assertFingerprint(actual, expectedFingerprint);
        } catch (error) {
          req.destroy(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(options.timeoutMs ?? 30000, () => {
      req.destroy(new Error('Request timed out.'));
    });

    if (body) {
      req.write(body);
    }
    req.end();
  });
}

export async function pinnedJson<T>(
  urlString: string,
  expectedFingerprint: string,
  options: PinnedRequestOptions = {},
): Promise<{ status: number; data: T; fingerprint: string }> {
  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  };
  const response = await pinnedRequest(urlString, expectedFingerprint, { ...options, headers });
  let data: T;
  try {
    data = JSON.parse(response.body.toString('utf8') || 'null') as T;
  } catch {
    throw new Error(`Invalid JSON response (${response.status}).`);
  }
  return { status: response.status, data, fingerprint: response.fingerprint };
}
