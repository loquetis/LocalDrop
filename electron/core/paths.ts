import path from 'node:path';

const WINDOWS_DRIVE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC = /^\\\\/;

export class PathTraversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathTraversalError';
  }
}

export function sanitizeFileName(name: string): string {
  const trimmed = name.replace(/\0/g, '').trim();
  const base = trimmed.replace(/[<>:"|?*]/g, '_').replace(/^\.+$/, '_');
  if (!base || base === '.' || base === '..') {
    return 'unnamed';
  }
  return base.slice(0, 180);
}

export function sanitizeRelativePath(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    throw new PathTraversalError('Path is empty.');
  }
  if (input.includes('\0')) {
    throw new PathTraversalError('Path contains a null byte.');
  }

  const unified = input.replace(/\\/g, '/').trim();
  if (!unified) {
    throw new PathTraversalError('Path is empty.');
  }
  if (unified.startsWith('/') || WINDOWS_DRIVE.test(input) || WINDOWS_UNC.test(input) || path.isAbsolute(input)) {
    throw new PathTraversalError('Absolute paths are not allowed.');
  }

  const parts = unified.split('/').filter((part) => part.length > 0 && part !== '.');
  if (parts.length === 0) {
    throw new PathTraversalError('Path is empty after sanitization.');
  }
  if (parts.some((part) => part === '..')) {
    throw new PathTraversalError('Path traversal is not allowed.');
  }

  const sanitized = parts.map((part) => sanitizeFileName(part)).join('/');
  if (!sanitized || sanitized.split('/').some((part) => part === '..')) {
    throw new PathTraversalError('Path traversal is not allowed.');
  }
  return sanitized;
}

export function resolveSafePath(rootDir: string, relativePath: string): string {
  const safeRelative = sanitizeRelativePath(relativePath);
  const root = path.resolve(rootDir);
  const resolved = path.resolve(root, ...safeRelative.split('/'));
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new PathTraversalError('Resolved path escapes the vault root.');
  }
  return resolved;
}

export function isPathInsideRoot(rootDir: string, candidate: string): boolean {
  try {
    const root = path.resolve(rootDir);
    const resolved = path.resolve(candidate);
    const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
    return resolved === root || resolved.startsWith(rootWithSep);
  } catch {
    return false;
  }
}

export function albumFolderName(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function vaultRelativePath(senderName: string, relativePath: string, date = new Date()): string {
  const sender = sanitizeFileName(senderName) || 'Family';
  const album = albumFolderName(date);
  const safe = sanitizeRelativePath(relativePath);
  return `${sender}/${album}/${safe}`;
}
