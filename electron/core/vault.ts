import fs from 'node:fs';
import path from 'node:path';
import { mimeFromPath, isMediaMime } from './mime';
import type { VaultItem } from './types';

export function listVaultItems(vaultDir: string): VaultItem[] {
  if (!fs.existsSync(vaultDir)) {
    return [];
  }
  const items: VaultItem[] = [];
  walk(vaultDir, vaultDir, items);
  return items.sort((a, b) => b.receivedAt - a.receivedAt);
}

function walk(root: string, current: string, items: VaultItem[]): void {
  const entries = fs.readdirSync(current, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const abs = path.join(current, entry.name);
    if (entry.isDirectory()) {
      walk(root, abs, items);
      continue;
    }
    if (!entry.isFile()) continue;
    const relativePath = path.relative(root, abs).split(path.sep).join('/');
    const parts = relativePath.split('/');
    const senderName = parts[0] ?? 'Family';
    const album = parts[1] ?? 'Inbox';
    const stat = fs.statSync(abs);
    const mime = mimeFromPath(abs);
    items.push({
      id: relativePath,
      senderId: senderName,
      senderName,
      relativePath,
      absolutePath: abs,
      size: stat.size,
      mime,
      receivedAt: stat.mtimeMs,
      album,
      isMedia: isMediaMime(mime),
    });
  }
}
