export const MIN_CHUNK_SIZE = 256 * 1024;
export const MAX_CHUNK_SIZE = 1024 * 1024;
export const DEFAULT_CHUNK_SIZE = 512 * 1024;

export function clampChunkSize(size: number): number {
  if (!Number.isFinite(size)) {
    return DEFAULT_CHUNK_SIZE;
  }
  return Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, Math.floor(size)));
}

export function chunkCount(fileSize: number, chunkSize: number): number {
  if (fileSize <= 0) {
    return 0;
  }
  return Math.ceil(fileSize / chunkSize);
}

export function chunkByteRange(
  fileSize: number,
  chunkSize: number,
  index: number,
): { start: number; end: number; length: number } {
  const total = chunkCount(fileSize, chunkSize);
  if (index < 0 || index >= total) {
    throw new Error(`Chunk index ${index} is out of range.`);
  }
  const start = index * chunkSize;
  const end = Math.min(fileSize, start + chunkSize);
  return { start, end, length: end - start };
}

export function missingChunks(totalChunks: number, completed: Iterable<number>): number[] {
  const done = new Set(completed);
  const missing: number[] = [];
  for (let i = 0; i < totalChunks; i++) {
    if (!done.has(i)) {
      missing.push(i);
    }
  }
  return missing;
}

export function bytesFromCompletedChunks(
  fileSize: number,
  chunkSize: number,
  completed: Iterable<number>,
): number {
  let bytes = 0;
  const total = chunkCount(fileSize, chunkSize);
  for (const index of completed) {
    if (index >= 0 && index < total) {
      bytes += chunkByteRange(fileSize, chunkSize, index).length;
    }
  }
  return Math.min(bytes, fileSize);
}
