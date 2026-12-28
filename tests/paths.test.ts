import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PathTraversalError,
  isPathInsideRoot,
  resolveSafePath,
  sanitizeRelativePath,
  vaultRelativePath,
} from '../electron/core/paths';

describe('safe path sanitization', () => {
  const root = path.resolve('/tmp/localdrop-vault');

  it('keeps ordinary nested media paths', () => {
    expect(sanitizeRelativePath('Vacation/beach.jpg')).toBe('Vacation/beach.jpg');
    expect(resolveSafePath(root, 'Vacation/beach.jpg')).toBe(path.join(root, 'Vacation', 'beach.jpg'));
  });

  it('rejects parent-directory traversal', () => {
    expect(() => sanitizeRelativePath('../secret.txt')).toThrow(PathTraversalError);
    expect(() => sanitizeRelativePath('photos/../../etc/passwd')).toThrow(PathTraversalError);
    expect(() => sanitizeRelativePath('..\\..\\Windows\\notepad.exe')).toThrow(PathTraversalError);
    expect(() => resolveSafePath(root, 'album/../../../etc/passwd')).toThrow(PathTraversalError);
  });

  it('rejects absolute paths and null bytes', () => {
    expect(() => sanitizeRelativePath('/etc/passwd')).toThrow(PathTraversalError);
    expect(() => sanitizeRelativePath('C:\\Windows\\notepad.exe')).toThrow(PathTraversalError);
    expect(() => sanitizeRelativePath('ok\0.jpg')).toThrow(PathTraversalError);
  });

  it('keeps resolved vault files inside the vault root', () => {
    const safe = resolveSafePath(root, vaultRelativePath('Mom', 'album/pic.jpg', new Date('2026-12-28')));
    expect(isPathInsideRoot(root, safe)).toBe(true);
    expect(safe.includes('Mom')).toBe(true);
    expect(isPathInsideRoot(root, path.join(root, '..', 'outside.txt'))).toBe(false);
  });
});
