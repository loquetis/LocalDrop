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

export type TransferDirection = 'outgoing' | 'incoming';

export interface FileEntry {
  id: string;
  relativePath: string;
  size: number;
  sha256: string;
  mime: string;
}

export interface FileManifest {
  fileId: string;
  relativePath: string;
  size: number;
  sha256: string;
  chunkSize: number;
  completedChunks: number[];
  bytesReceived: number;
  verified: boolean;
}

export interface DropManifest {
  dropId: string;
  peerId: string;
  peerName: string;
  direction: TransferDirection;
  files: FileManifest[];
  chunkSize: number;
  createdAt: number;
  updatedAt: number;
  status: TransferStatus;
}

export interface TrustedPeer {
  id: string;
  name: string;
  fingerprint: string;
  peerToken: string;
  addresses: PeerAddress[];
  policy: IncomingPolicy;
  pairedAt: number;
  lastSeenAt: number | null;
  online: boolean;
}

export interface PeerAddress {
  host: string;
  port: number;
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

export interface ParsedInvite {
  host: string;
  port: number;
  fingerprint: string;
  code: string;
}

export interface PairingTokenRecord {
  code: string;
  expiresAt: number;
  used: boolean;
  createdAt: number;
}

export interface TransferProgress {
  dropId: string;
  direction: TransferDirection;
  peerId: string;
  peerName: string;
  status: TransferStatus;
  files: Array<{
    id: string;
    relativePath: string;
    size: number;
    bytesTransferred: number;
  }>;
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
  direction: TransferDirection;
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
  files: FileEntry[];
  totalBytes: number;
}

export interface DiscoveredPeer {
  deviceId: string;
  name: string;
  host: string;
  port: number;
  fingerprint: string;
  lastSeenAt: number;
}
