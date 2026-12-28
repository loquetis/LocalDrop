import crypto from 'node:crypto';

export function normalizeFingerprint(fingerprint: string): string {
  return fingerprint.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
}

export function formatFingerprint(fingerprint: string): string {
  const hex = normalizeFingerprint(fingerprint);
  return hex.match(/.{1,4}/g)?.join(':') ?? hex;
}

export function fingerprintFromCertPem(certPem: string): string {
  const cert = new crypto.X509Certificate(certPem);
  return crypto.createHash('sha256').update(cert.raw).digest('hex');
}

export function fingerprintFromRawCert(raw: Buffer): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function fingerprintsMatch(actual: string, expected: string): boolean {
  const a = normalizeFingerprint(actual);
  const b = normalizeFingerprint(expected);
  if (a.length !== 64 || b.length !== 64) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function assertFingerprint(actual: string, expected: string): void {
  if (!fingerprintsMatch(actual, expected)) {
    throw new Error(
      `Certificate fingerprint mismatch. Expected ${normalizeFingerprint(expected)}, got ${normalizeFingerprint(actual)}.`,
    );
  }
}
