export type IncomingPolicy = 'auto' | 'ask';

export type TransferStatus =
  | 'queued'
  | 'waiting-peer'
  | 'offered'
  | 'awaiting-accept'
  | 'transferring'
  | 'paused'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected';

export interface TrustedPeer {
  id: string;
  name: string;
  fingerprint: string;
  peerToken: string;
  addresses: Array<{ host: string; port: number }>;
  policy: IncomingPolicy;
  pairedAt: number;
  lastSeenAt: number | null;
  online: boolean;
}

export interface TransferProgress {
  dropId: string;
  direction: 'outgoing' | 'incoming';
  peerId: string;
  peerName: string;
  status: TransferStatus;
  files: Array<{ id: string; relativePath: string; size: number; bytesTransferred: number }>;
  totalBytes: number;
  transferredBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface VaultItem {
  id: string;
  senderId: string;
  senderName: string;
  relativePath: string;
  absolutePath: string;
  size: number;
  mime: string;
  receivedAt: number;
  album: string;
  isMedia: boolean;
}

export interface HistoryEntry {
  id: string;
  dropId: string;
  direction: 'outgoing' | 'incoming';
  peerId: string;
  peerName: string;
  fileCount: number;
  totalBytes: number;
  status: TransferStatus;
  startedAt: number;
  finishedAt: number | null;
  error?: string;
}

export interface AppSettings {
  deviceName: string;
  port: number;
  vaultPath: string;
  chunkSize: number;
  enableUpnp: boolean;
  enableDiscovery: boolean;
  enablePublicIpLookup: boolean;
  manualPublicHost: string;
}

export interface ServerStatus {
  running: boolean;
  port: number;
  fingerprint: string;
  lanAddresses: string[];
  publicAddress: string | null;
  upnpMapped: boolean;
  deviceId: string;
  deviceName: string;
}

export interface IncomingOffer {
  dropId: string;
  peerId: string;
  peerName: string;
  files: Array<{ id: string; relativePath: string; size: number; sha256: string; mime: string }>;
  totalBytes: number;
}

export interface PairingInvite {
  url: string;
  host: string;
  port: number;
  fingerprint: string;
  code: string;
  expiresAt: number;
  qrDataUrl: string;
  lanUrl: string;
  publicUrl: string | null;
}

export interface DiscoveredPeer {
  deviceId: string;
  name: string;
  host: string;
  port: number;
  fingerprint: string;
  lastSeenAt: number;
}

export interface AppSnapshot {
  status: ServerStatus;
  settings: AppSettings;
  peers: TrustedPeer[];
  transfers: TransferProgress[];
  history: HistoryEntry[];
  offers: IncomingOffer[];
  discovered: DiscoveredPeer[];
  vault: VaultItem[];
}
