import crypto from 'node:crypto';
import { normalizeFingerprint } from './fingerprint';
import type { PairingTokenRecord, ParsedInvite } from './types';

export const PAIRING_TTL_MS = 10 * 60 * 1000;

export function generatePairingCode(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function generatePeerToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

export function createPairingToken(now = Date.now(), ttlMs = PAIRING_TTL_MS): PairingTokenRecord {
  return {
    code: generatePairingCode(),
    createdAt: now,
    expiresAt: now + ttlMs,
    used: false,
  };
}

export function validatePairingToken(
  record: PairingTokenRecord | null | undefined,
  provided: string,
  now = Date.now(),
): { ok: true } | { ok: false; reason: 'missing' | 'used' | 'expired' | 'mismatch' } {
  if (!record) {
    return { ok: false, reason: 'missing' };
  }
  if (record.used) {
    return { ok: false, reason: 'used' };
  }
  if (now > record.expiresAt) {
    return { ok: false, reason: 'expired' };
  }
  if (!provided || !safeEqual(record.code, provided)) {
    return { ok: false, reason: 'mismatch' };
  }
  return { ok: true };
}

export function formatHostForUrl(host: string): string {
  if (host.includes(':') && !host.startsWith('[')) {
    return `[${host}]`;
  }
  return host;
}

export function buildPairingInvite(opts: {
  host: string;
  port: number;
  fingerprint: string;
  code: string;
}): string {
  const host = formatHostForUrl(opts.host);
  const fp = normalizeFingerprint(opts.fingerprint);
  const params = new URLSearchParams({ fp, code: opts.code });
  return `https://${host}:${opts.port}/pair?${params.toString()}`;
}

export function parsePairingInvite(input: string): ParsedInvite {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Pairing invite is empty.');
  }

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('Pairing invite is not a valid URL.');
  }

  if (!url.pathname.replace(/\/+$/, '').endsWith('/pair') && url.pathname !== '/pair') {
    throw new Error('Pairing invite must point to /pair.');
  }

  const fingerprint = normalizeFingerprint(url.searchParams.get('fp') ?? '');
  const code = (url.searchParams.get('code') ?? '').trim();
  if (fingerprint.length !== 64) {
    throw new Error('Pairing invite is missing a SHA-256 fingerprint.');
  }
  if (!/^[a-f0-9]{32}$/i.test(code)) {
    throw new Error('Pairing invite is missing a valid pairing code.');
  }

  const port = url.port ? Number(url.port) : 443;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Pairing invite has an invalid port.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) {
    throw new Error('Pairing invite is missing a host.');
  }

  return { host, port, fingerprint, code };
}
