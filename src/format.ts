export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatSpeed(bps: number): string {
  return `${formatBytes(bps)}/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s`;
}

export function formatFingerprint(fp: string): string {
  const hex = fp.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex;
}

export function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: 'Queued',
    'waiting-peer': 'Waiting for family',
    offered: 'Offered',
    'awaiting-accept': 'Needs your OK',
    transferring: 'Sending',
    paused: 'Paused',
    verifying: 'Checking files',
    completed: 'Delivered',
    failed: 'Needs retry',
    cancelled: 'Cancelled',
    rejected: 'Declined',
  };
  return labels[status] ?? status;
}
