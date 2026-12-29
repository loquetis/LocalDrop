import crypto from 'node:crypto';
import path from 'node:path';
import QRCode from 'qrcode';
import { DEFAULT_CHUNK_SIZE, clampChunkSize } from './chunking';
import { collectLocalFiles, toFileEntries, type LocalFileRef } from './files';
import { ensureDir, readJsonFile, writeJsonFile } from './json-store';
import { listLanAddresses, lookupPublicIp, preferredLanAddress } from './network';
import { parsePairingInvite } from './pairing';
import { TransferClient, type LocalSendFile } from './transfer-client';
import { TransferServer } from './transfer-server';
import { LanDiscovery } from './discovery';
import { mapUpnpPort } from './upnp';
import { listVaultItems } from './vault';
import type {
  AppSettings,
  DiscoveredPeer,
  HistoryEntry,
  IncomingOffer,
  PairingInvite,
  ServerStatus,
  TransferProgress,
  TrustedPeer,
} from './types';

interface QueuedDrop {
  dropId: string;
  peerId: string;
  files: LocalSendFile[];
  chunkSize: number;
  status: TransferProgress['status'];
  transferredBytes: number;
  totalBytes: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
  paused: boolean;
  cancelled: boolean;
}

export interface EngineEvents {
  onStatus?: (status: ServerStatus) => void;
  onPeers?: (peers: TrustedPeer[]) => void;
  onTransfers?: (transfers: TransferProgress[]) => void;
  onHistory?: (history: HistoryEntry[]) => void;
  onVault?: () => void;
  onOffer?: (offer: IncomingOffer) => void;
  onDiscovered?: (peers: DiscoveredPeer[]) => void;
}

export class LocalDropEngine {
  readonly dataDir: string;
  settings: AppSettings;
  server: TransferServer | null = null;
  deviceId: string;

  private events: EngineEvents;
  private client: TransferClient | null = null;
  private discovery: LanDiscovery | null = null;
  private queue: QueuedDrop[] = [];
  private history: HistoryEntry[] = [];
  private incoming: TransferProgress[] = [];
  private offers: IncomingOffer[] = [];
  private discovered: DiscoveredPeer[] = [];
  private publicAddress: string | null = null;
  private upnpMapped = false;
  private upnpExternalIp: string | null = null;
  private resumeTimer: NodeJS.Timeout | null = null;
  private sending = new Set<string>();
  private speed = new Map<string, { bytes: number; at: number; bps: number }>();

  constructor(dataDir: string, settings: AppSettings, events: EngineEvents = {}) {
    this.dataDir = dataDir;
    this.settings = settings;
    this.events = events;
    ensureDir(dataDir);
    const identityPath = path.join(dataDir, 'identity.json');
    const identity = readJsonFile<{ deviceId: string }>(identityPath, { deviceId: crypto.randomUUID() });
    this.deviceId = identity.deviceId;
    writeJsonFile(identityPath, identity);
    this.queue = readJsonFile<QueuedDrop[]>(path.join(dataDir, 'queue.json'), []);
    this.history = readJsonFile<HistoryEntry[]>(path.join(dataDir, 'history.json'), []);
  }

  async start(): Promise<void> {
    ensureDir(this.settings.vaultPath);
    this.server = new TransferServer({
      dataDir: path.join(this.dataDir, 'server'),
      vaultDir: this.settings.vaultPath,
      port: this.settings.port,
      deviceId: this.deviceId,
      deviceName: this.settings.deviceName,
      chunkSize: this.settings.chunkSize,
      onIncomingOffer: async (offer) => {
        const peer = this.server?.getPeer(offer.peerId);
        if (peer?.policy === 'auto') return 'accept';
        this.offers = [...this.offers.filter((item) => item.dropId !== offer.dropId), offer];
        this.events.onOffer?.(offer);
        this.upsertIncoming(offer, 'awaiting-accept');
        return 'ask';
      },
      onPeersChanged: () => this.events.onPeers?.(this.getPeers()),
      onDropUpdated: (manifest) => {
        if (manifest.direction !== 'incoming') return;
        const totalBytes = manifest.files.reduce((sum, file) => sum + file.size, 0);
        const transferredBytes = manifest.files.reduce((sum, file) => sum + file.bytesReceived, 0);
        this.upsertIncoming(
          {
            dropId: manifest.dropId,
            peerId: manifest.peerId,
            peerName: manifest.peerName,
            files: manifest.files.map((file) => ({
              id: file.fileId,
              relativePath: file.relativePath,
              size: file.size,
              sha256: file.sha256,
              mime: 'application/octet-stream',
            })),
            totalBytes,
          },
          manifest.status,
          transferredBytes,
        );
        if (manifest.status === 'completed' || manifest.status === 'failed' || manifest.status === 'cancelled') {
          this.pushHistory({
            id: crypto.randomUUID(),
            dropId: manifest.dropId,
            direction: 'incoming',
            peerId: manifest.peerId,
            peerName: manifest.peerName,
            fileCount: manifest.files.length,
            totalBytes,
            status: manifest.status,
            startedAt: manifest.createdAt,
            finishedAt: Date.now(),
          });
        }
      },
      onVaultChanged: () => this.events.onVault?.(),
    });
    await this.server.start();
    this.settings.port = this.server.port;
    this.client = new TransferClient({
      deviceId: this.deviceId,
      deviceName: this.settings.deviceName,
      fingerprint: this.server.fingerprint,
      port: this.server.port,
      addresses: listLanAddresses().map((host) => ({ host, port: this.server!.port })),
    });

    await this.refreshPublicAddress();

    if (this.settings.enableUpnp) {
      const mapped = await mapUpnpPort(this.server.port);
      this.upnpMapped = mapped.mapped;
      this.upnpExternalIp = mapped.externalIp;
      if (mapped.externalIp) this.publicAddress = mapped.externalIp;
    } else {
      this.upnpMapped = false;
      this.upnpExternalIp = null;
    }

    if (this.settings.enableDiscovery) {
      this.discovery = new LanDiscovery(
        () => ({
          magic: 'LOCALDROP1',
          deviceId: this.deviceId,
          name: this.settings.deviceName,
          port: this.server?.port ?? this.settings.port,
          fingerprint: this.server?.fingerprint ?? '',
        }),
        (peers) => {
          this.discovered = peers;
          this.events.onDiscovered?.(peers);
        },
      );
      this.discovery.start();
    }

    this.resumeTimer = setInterval(() => {
      void this.tickQueue();
    }, 2500);
    this.emitStatus();
    this.events.onPeers?.(this.getPeers());
    this.emitTransfers();
    this.events.onHistory?.(this.history);
    void this.tickQueue();
  }

  async stop(): Promise<void> {
    if (this.resumeTimer) clearInterval(this.resumeTimer);
    this.resumeTimer = null;
    this.discovery?.stop();
    this.discovery = null;
    await this.server?.stop();
    this.server = null;
    this.client = null;
  }

  getStatus(): ServerStatus {
    return {
      running: Boolean(this.server),
      port: this.server?.port ?? this.settings.port,
      fingerprint: this.server?.fingerprint ?? '',
      lanAddresses: listLanAddresses(),
      publicAddress: this.publicAddress,
      upnpMapped: this.upnpMapped,
      deviceId: this.deviceId,
      deviceName: this.settings.deviceName,
    };
  }

  getPeers(): TrustedPeer[] {
    return this.server?.getPeers() ?? [];
  }

  getTransfers(): TransferProgress[] {
    const outgoing = this.queue.map((drop) => this.toProgress(drop));
    return [...outgoing, ...this.incoming].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getHistory(): HistoryEntry[] {
    return this.history;
  }

  getOffers(): IncomingOffer[] {
    return this.offers;
  }

  getDiscovered(): DiscoveredPeer[] {
    return this.discovered;
  }

  getVault() {
    return listVaultItems(this.settings.vaultPath);
  }

  async createInvite(): Promise<PairingInvite> {
    if (!this.server) throw new Error('Relay is not running.');
    const lanHost = preferredLanAddress();
    const host = this.upnpMapped && this.publicAddress ? this.publicAddress : lanHost;
    const invite = this.server.createInvite(host);
    const lanUrl = this.server.inviteUrlForHost(lanHost);
    const publicUrl =
      this.publicAddress && this.publicAddress !== lanHost
        ? this.server.inviteUrlForHost(this.publicAddress)
        : null;
    const qrDataUrl = await QRCode.toDataURL(invite.url, { margin: 1, width: 280 });
    return {
      ...invite,
      host,
      port: this.server.port,
      qrDataUrl,
      lanUrl,
      publicUrl,
    };
  }

  async pairWithInvite(invite: string): Promise<TrustedPeer> {
    if (!this.client || !this.server) throw new Error('Relay is not running.');
    parsePairingInvite(invite);
    const result = await this.client.pairWithInvite(invite);
    this.server.upsertPeer(result.peer);
    this.events.onPeers?.(this.getPeers());
    return result.peer;
  }

  updatePeerPolicy(peerId: string, policy: TrustedPeer['policy']): void {
    this.server?.updatePeerPolicy(peerId, policy);
  }

  removePeer(peerId: string): void {
    this.server?.removePeer(peerId);
  }

  resolveOffer(dropId: string, decision: 'accept' | 'reject'): void {
    this.server?.resolveOffer(dropId, decision);
    this.offers = this.offers.filter((offer) => offer.dropId !== dropId);
  }

  async queueDrop(peerId: string, inputPaths: string[]): Promise<TransferProgress> {
    const peer = this.server?.getPeer(peerId);
    if (!peer) throw new Error('Choose a trusted family member first.');
    const collected: LocalFileRef[] = await collectLocalFiles(inputPaths);
    if (collected.length === 0) throw new Error('No files found to send.');
    const files = await toFileEntries(collected);
    const drop: QueuedDrop = {
      dropId: crypto.randomUUID(),
      peerId,
      files,
      chunkSize: clampChunkSize(this.settings.chunkSize || DEFAULT_CHUNK_SIZE),
      status: 'queued',
      transferredBytes: 0,
      totalBytes: files.reduce((sum, file) => sum + file.size, 0),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      paused: false,
      cancelled: false,
    };
    this.queue.unshift(drop);
    this.persistQueue();
    this.emitTransfers();
    void this.tickQueue();
    return this.toProgress(drop);
  }

  pauseDrop(dropId: string): void {
    const drop = this.queue.find((item) => item.dropId === dropId);
    if (!drop) return;
    drop.paused = true;
    drop.status = 'paused';
    drop.updatedAt = Date.now();
    this.persistQueue();
    this.emitTransfers();
  }

  resumeDrop(dropId: string): void {
    const drop = this.queue.find((item) => item.dropId === dropId);
    if (!drop) return;
    drop.paused = false;
    drop.cancelled = false;
    drop.status = 'queued';
    drop.error = undefined;
    drop.updatedAt = Date.now();
    this.persistQueue();
    this.emitTransfers();
    void this.tickQueue();
  }

  async cancelDrop(dropId: string): Promise<void> {
    const drop = this.queue.find((item) => item.dropId === dropId);
    if (!drop) return;
    drop.cancelled = true;
    drop.status = 'cancelled';
    drop.updatedAt = Date.now();
    const peer = this.server?.getPeer(drop.peerId);
    if (peer && this.client) {
      try {
        await this.client.cancelDrop(peer, dropId);
      } catch {
        // peer may be offline
      }
    }
    this.persistQueue();
    this.emitTransfers();
  }

  retryDrop(dropId: string): void {
    this.resumeDrop(dropId);
  }

  async applySettings(next: AppSettings): Promise<void> {
    const restart =
      next.port !== this.settings.port ||
      next.vaultPath !== this.settings.vaultPath ||
      next.enableUpnp !== this.settings.enableUpnp ||
      next.enableDiscovery !== this.settings.enableDiscovery;
    const refreshAddress =
      next.enablePublicIpLookup !== this.settings.enablePublicIpLookup ||
      next.manualPublicHost !== this.settings.manualPublicHost;
    this.settings = next;
    if (this.server) {
      this.server.deviceName = next.deviceName;
      this.server.chunkSize = clampChunkSize(next.chunkSize);
    }
    if (restart) {
      await this.stop();
      await this.start();
    } else {
      if (refreshAddress) {
        await this.refreshPublicAddress();
        if (this.upnpMapped && this.upnpExternalIp) {
          this.publicAddress = this.upnpExternalIp;
        }
      }
      this.emitStatus();
    }
  }

  private async refreshPublicAddress(): Promise<void> {
    if (this.settings.enablePublicIpLookup) {
      this.publicAddress = this.settings.manualPublicHost || (await lookupPublicIp());
    } else if (this.settings.manualPublicHost) {
      this.publicAddress = this.settings.manualPublicHost;
    } else {
      this.publicAddress = null;
    }
  }

  private async tickQueue(): Promise<void> {
    for (const drop of this.queue) {
      if (drop.cancelled || drop.paused || drop.status === 'completed') continue;
      if (this.sending.has(drop.dropId)) continue;
      void this.sendQueued(drop);
    }
  }

  private async sendQueued(drop: QueuedDrop): Promise<void> {
    if (!this.client || !this.server) return;
    const peer = this.server.getPeer(drop.peerId);
    if (!peer) {
      drop.status = 'failed';
      drop.error = 'Family member is no longer trusted.';
      this.persistQueue();
      this.emitTransfers();
      return;
    }
    this.sending.add(drop.dropId);
    drop.status = 'transferring';
    drop.updatedAt = Date.now();
    this.emitTransfers();
    try {
      const online = await this.client.health(peer);
      if (!online) {
        drop.status = 'waiting-peer';
        drop.error = `${peer.name} is offline. The drop will resume automatically.`;
        drop.updatedAt = Date.now();
        this.persistQueue();
        this.emitTransfers();
        return;
      }
      await this.client.sendDrop({
        peer,
        dropId: drop.dropId,
        files: drop.files,
        chunkSize: drop.chunkSize,
        shouldAbort: () => drop.cancelled,
        shouldPause: () => drop.paused,
        onProgress: ({ fileId, bytesTransferred }) => {
          const file = drop.files.find((item) => item.id === fileId);
          if (file) {
            const others = drop.files
              .filter((item) => item.id !== fileId)
              .reduce((sum, item) => sum + item.size, 0);
            drop.transferredBytes = Math.min(drop.totalBytes, others + bytesTransferred);
          }
          drop.updatedAt = Date.now();
          this.noteSpeed(drop);
          this.emitTransfers();
        },
      });
      drop.status = 'completed';
      drop.transferredBytes = drop.totalBytes;
      drop.error = undefined;
      drop.updatedAt = Date.now();
      this.pushHistory({
        id: crypto.randomUUID(),
        dropId: drop.dropId,
        direction: 'outgoing',
        peerId: peer.id,
        peerName: peer.name,
        fileCount: drop.files.length,
        totalBytes: drop.totalBytes,
        status: 'completed',
        startedAt: drop.createdAt,
        finishedAt: Date.now(),
      });
    } catch (error) {
      if (drop.cancelled) {
        drop.status = 'cancelled';
      } else if (drop.paused) {
        drop.status = 'paused';
      } else {
        drop.status = 'waiting-peer';
        drop.error = error instanceof Error ? error.message : 'Transfer interrupted.';
      }
      drop.updatedAt = Date.now();
    } finally {
      this.sending.delete(drop.dropId);
      this.persistQueue();
      this.emitTransfers();
    }
  }

  private upsertIncoming(
    offer: IncomingOffer,
    status: TransferProgress['status'],
    transferredBytes = 0,
  ): void {
    const existing = this.incoming.find((item) => item.dropId === offer.dropId);
    const progress: TransferProgress = {
      dropId: offer.dropId,
      direction: 'incoming',
      peerId: offer.peerId,
      peerName: offer.peerName,
      status,
      files: offer.files.map((file) => ({
        id: file.id,
        relativePath: file.relativePath,
        size: file.size,
        bytesTransferred: status === 'completed' ? file.size : transferredBytes,
      })),
      totalBytes: offer.totalBytes,
      transferredBytes: status === 'completed' ? offer.totalBytes : transferredBytes,
      speedBps: 0,
      etaSeconds: null,
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    this.incoming = [progress, ...this.incoming.filter((item) => item.dropId !== offer.dropId)];
    this.emitTransfers();
  }

  private toProgress(drop: QueuedDrop): TransferProgress {
    const peer = this.server?.getPeer(drop.peerId);
    const speed = this.speed.get(drop.dropId)?.bps ?? 0;
    const remaining = Math.max(0, drop.totalBytes - drop.transferredBytes);
    return {
      dropId: drop.dropId,
      direction: 'outgoing',
      peerId: drop.peerId,
      peerName: peer?.name ?? 'Family',
      status: drop.status,
      files: drop.files.map((file) => ({
        id: file.id,
        relativePath: file.relativePath,
        size: file.size,
        bytesTransferred: drop.status === 'completed' ? file.size : 0,
      })),
      totalBytes: drop.totalBytes,
      transferredBytes: drop.transferredBytes,
      speedBps: speed,
      etaSeconds: speed > 0 ? Math.round(remaining / speed) : null,
      error: drop.error,
      createdAt: drop.createdAt,
      updatedAt: drop.updatedAt,
    };
  }

  private noteSpeed(drop: QueuedDrop): void {
    const now = Date.now();
    const prev = this.speed.get(drop.dropId);
    if (!prev) {
      this.speed.set(drop.dropId, { bytes: drop.transferredBytes, at: now, bps: 0 });
      return;
    }
    const dt = (now - prev.at) / 1000;
    if (dt >= 0.4) {
      const bps = Math.max(0, (drop.transferredBytes - prev.bytes) / dt);
      this.speed.set(drop.dropId, { bytes: drop.transferredBytes, at: now, bps });
    }
  }

  private persistQueue(): void {
    writeJsonFile(path.join(this.dataDir, 'queue.json'), this.queue);
  }

  private pushHistory(entry: HistoryEntry): void {
    this.history = [entry, ...this.history].slice(0, 500);
    writeJsonFile(path.join(this.dataDir, 'history.json'), this.history);
    this.events.onHistory?.(this.history);
  }

  private emitStatus(): void {
    this.events.onStatus?.(this.getStatus());
  }

  private emitTransfers(): void {
    this.events.onTransfers?.(this.getTransfers());
  }
}

export function defaultSettings(vaultPath: string): AppSettings {
  return {
    deviceName: hostnameSafe(),
    port: 47820,
    vaultPath,
    chunkSize: DEFAULT_CHUNK_SIZE,
    enableUpnp: true,
    enableDiscovery: true,
    enablePublicIpLookup: false,
    manualPublicHost: '',
  };
}

function hostnameSafe(): string {
  try {
    return process.env.COMPUTERNAME || process.env.HOSTNAME || 'Family PC';
  } catch {
    return 'Family PC';
  }
}

