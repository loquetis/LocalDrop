import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mimeFromPath } from './mime';
import { sha256File } from './integrity';
import { sanitizeRelativePath } from './paths';
import type { FileEntry } from './types';

export interface LocalFileRef {
  absolutePath: string;
  relativePath: string;
}

export async function collectLocalFiles(inputPaths: string[]): Promise<LocalFileRef[]> {
  const results: LocalFileRef[] = [];
  for (const input of inputPaths) {
    const stat = await fs.promises.stat(input);
    if (stat.isDirectory()) {
      const rootName = path.basename(input);
      await walkDir(input, rootName, results);
    } else if (stat.isFile()) {
      results.push({
        absolutePath: input,
        relativePath: sanitizeRelativePath(path.basename(input)),
      });
    }
  }
  return results;
}

async function walkDir(dir: string, prefix: string, results: LocalFileRef[]): Promise<void> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const rel = sanitizeRelativePath(`${prefix}/${entry.name}`);
    if (entry.isDirectory()) {
      await walkDir(abs, rel, results);
    } else if (entry.isFile()) {
      results.push({ absolutePath: abs, relativePath: rel });
    }
  }
}

export async function toFileEntries(files: LocalFileRef[]): Promise<Array<FileEntry & { absolutePath: string }>> {
  const entries: Array<FileEntry & { absolutePath: string }> = [];
  for (const file of files) {
    const stat = await fs.promises.stat(file.absolutePath);
    entries.push({
      id: crypto.randomUUID(),
      relativePath: file.relativePath,
      size: stat.size,
      sha256: await sha256File(file.absolutePath),
      mime: mimeFromPath(file.relativePath),
      absolutePath: file.absolutePath,
    });
  }
  return entries;
}
