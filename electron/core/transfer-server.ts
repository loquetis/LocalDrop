import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { loadOrCreateCerts, type CertBundle } from './certs';
import { DEFAULT_CHUNK_SIZE, chunkByteRange, chunkCount, clampChunkSize } from './chunking';
import { assertChunkIntegrity, assertFileIntegrity } from './integrity';
import { ensureDir, readJsonFile, writeJsonFile } from './json-store';
import { fingerprintsMatch, normalizeFingerprint } from './fingerprint';
import {
  buildPairingInvite,
  createPairingToken,
  generatePeerToken,
  validatePairingToken,
} from './pairing';
import { resolveSafePath, vaultRelativePath } from './paths';
import { safeEqual } from './pairing';
import type {
  DropManifest,
  FileEntry,
  FileManifest,
  IncomingOffer,
  IncomingPolicy,
  PairingTokenRecord,
  PeerAddress,
  TrustedPeer,
} from './types';

export interface TransferServerOptions {
  dataDir: string;
  vaultDir: string;
  host?: string;
  port?: number;
  deviceId: string;
  deviceName: string;
  chunkSize?: number;
  defaultPolicy?: IncomingPolicy;
  onIncomingOffer?: (offer: IncomingOffer) => Promise<'accept' | 'reject' | 'ask'>;
  onPeersChanged?: () => void;
  onDropUpdated?: (manifest: DropManifest) => void;
  onVaultChanged?: () => void;
}

interface PairRequestBody {
  code: string;
  deviceId: string;
  name: string;
  fingerprint: string;
  port: number;
  addresses?: PeerAddress[];
}

interface OfferBody {
  dropId: string;
  files: FileEntry[];
  chunkSize?: number;
}

export class TransferServer {
  readonly dataDir: string;
  readonly vaultDir: string;
  readonly deviceId: string;
  deviceName: string;
  chunkSize: number;
  defaultPolicy: IncomingPolicy;

  private options: TransferServerOptions;
  private certs!: CertBundle;
  private server: https.Server | null = null;
  private wss: WebSocketServer | null = null;
  private sockets = new Map<string, Set<WebSocket>>();
  private peers: TrustedPeer[] = [];
  private pairing: PairingTokenRecord | null = null;
  private pendingOffers = new Map<string, { offer: IncomingOffer; resolve: (value: 'accept' | 'reject') => void }>();
  private chunkWrites = 0;
  private listenPort = 0;

  constructor(options: TransferServerOptions) {
    this.options = options;
    this.dataDir = options.dataDir;
    this.vaultDir = options.vaultDir;
    this.deviceId = options.deviceId;
    this.deviceName = options.deviceName;
    this.chunkSize = clampChunkSize(options.chunkSize ?? DEFAULT_CHUNK_SIZE);
    this.defaultPolicy = options.defaultPolicy ?? 'ask';
  }

  get fingerprint(): string {
    return this.certs.fingerprint;
  }

  get port(): number {
    return this.listenPort;
  }

  getCerts(): CertBundle {
    return this.certs;
  }

  getPeers(): TrustedPeer[] {
    return this.peers.map((peer) => ({ ...peer, addresses: [...peer.addresses] }));
  }

  getPeer(peerId: string): TrustedPeer | undefined {
    return this.peers.find((peer) => peer.id === peerId);
  }

  getChunkWriteCount(): number {
    return this.chunkWrites;
  }

  async start(): Promise<void> {
    ensureDir(this.dataDir);
    ensureDir(this.vaultDir);
    ensureDir(path.join(this.dataDir, 'drops'));
    this.certs = await loadOrCreateCerts(path.join(this.dataDir, 'certs'));
    this.peers = readJsonFile<TrustedPeer[]>(path.join(this.dataDir, 'peers.json'), []);
    this.pairing = readJsonFile<PairingTokenRecord | null>(path.join(this.dataDir, 'pairing.json'), null);

    this.server = https.createServer({ key: this.certs.key, cert: this.certs.cert }, (req, res) => {
      this.handleHttp(req, res).catch((error) => {
        if (!res.headersSent) {
          this.sendJson(res, 500, { error: error instanceof Error ? error.message : 'Server error' });
        } else {
          res.end();
        }
      });
    });

    this.wss = new WebSocketServer({ server: this.server, path: '/ws' });
    this.wss.on('connection', (socket, req) => this.handleSocket(socket, req));

    const host = this.options.host ?? '0.0.0.0';
    const port = this.options.port ?? 0;
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(port, host, () => resolve());
    });
    const address = this.server.address();
    this.listenPort = typeof address === 'object' && address ? address.port : port;
  }

  async stop(): Promise<void> {
    for (const set of this.sockets.values()) {
      for (const socket of set) {
        socket.close();
      }
    }
    this.sockets.clear();
    await new Promise<void>((resolve) => {
      this.wss?.close(() => resolve());
      if (!this.wss) resolve();
    });
    await new Promise<void>((resolve, reject) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close((error) => (error ? reject(error) : resolve()));
    });
    this.server = null;
    this.wss = null;
  }

  createInvite(host: string): { url: string; code: string; fingerprint: string; expiresAt: number } {
    this.pairing = createPairingToken();
    writeJsonFile(path.join(this.dataDir, 'pairing.json'), this.pairing);
    return {
      url: this.inviteUrlForHost(host),
      code: this.pairing.code,
      fingerprint: this.certs.fingerprint,
      expiresAt: this.pairing.expiresAt,
    };
  }

  inviteUrlForHost(host: string): string {
    if (!this.pairing) {
      throw new Error('Create a pairing invite first.');
    }
    return buildPairingInvite({
      host,
      port: this.listenPort,
      fingerprint: this.certs.fingerprint,
      code: this.pairing.code,
    });
  }

  upsertPeer(peer: TrustedPeer): void {
    const index = this.peers.findIndex((item) => item.id === peer.id || fingerprintsMatch(item.fingerprint, peer.fingerprint));
    if (index >= 0) {
      this.peers[index] = { ...this.peers[index], ...peer, policy: peer.policy ?? this.peers[index].policy };
    } else {
      this.peers.push(peer);
    }
    this.persistPeers();
    this.options.onPeersChanged?.();
  }

  updatePeerPolicy(peerId: string, policy: IncomingPolicy): void {
    const peer = this.peers.find((item) => item.id === peerId);
    if (!peer) throw new Error('Unknown family member.');
    peer.policy = policy;
    this.persistPeers();
    this.options.onPeersChanged?.();
  }

  removePeer(peerId: string): void {
    this.peers = this.peers.filter((peer) => peer.id !== peerId);
    this.persistPeers();
    this.options.onPeersChanged?.();
  }

  markPeerSeen(peerId: string, address?: PeerAddress): void {
    const peer = this.peers.find((item) => item.id === peerId);
    if (!peer) return;
    peer.lastSeenAt = Date.now();
    peer.online = true;
    if (address) {
      const exists = peer.addresses.some((item) => item.host === address.host && item.port === address.port);
      if (!exists) peer.addresses.unshift(address);
    }
    this.persistPeers();
  }

  markPeerOffline(peerId: string): void {
    const peer = this.peers.find((item) => item.id === peerId);
    if (!peer) return;
    peer.online = false;
    this.persistPeers();
    this.options.onPeersChanged?.();
  }

  resolveOffer(dropId: string, decision: 'accept' | 'reject'): void {
    const pending = this.pendingOffers.get(dropId);
    if (!pending) return;
    pending.resolve(decision);
    this.pendingOffers.delete(dropId);
  }

  getDrop(dropId: string): DropManifest | null {
    return this.readManifest(dropId);
  }

  listDrops(): DropManifest[] {
    const root = path.join(this.dataDir, 'drops');
    if (!fs.existsSync(root)) return [];
    return fs
      .readdirSync(root)
      .map((dropId) => this.readManifest(dropId))
      .filter((item): item is DropManifest => Boolean(item));
  }

  private persistPeers(): void {
    writeJsonFile(path.join(this.dataDir, 'peers.json'), this.peers);
  }

  private manifestPath(dropId: string): string {
    return path.join(this.dataDir, 'drops', dropId, 'manifest.json');
  }

  private readManifest(dropId: string): DropManifest | null {
    return readJsonFile<DropManifest | null>(this.manifestPath(dropId), null);
  }

  private writeManifest(manifest: DropManifest): void {
    manifest.updatedAt = Date.now();
    writeJsonFile(this.manifestPath(manifest.dropId), manifest);
    this.options.onDropUpdated?.(manifest);
  }

  private authenticate(req: http.IncomingMessage): TrustedPeer | null {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : urlToken(req.url);
    if (!token) return null;
    return this.peers.find((peer) => safeEqual(peer.peerToken, token)) ?? null;
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `https://127.0.0.1:${this.listenPort}`);
    if (req.method === 'GET' && url.pathname === '/health') {
      this.sendJson(res, 200, {
        ok: true,
        deviceId: this.deviceId,
        name: this.deviceName,
        fingerprint: this.certs.fingerprint,
        port: this.listenPort,
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/pair') {
      const fp = url.searchParams.get('fp') ?? this.certs.fingerprint;
      const code = url.searchParams.get('code') ?? '';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pairingHtml(this.deviceName, fp, code));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/pair') {
      await this.handlePair(req, res);
      return;
    }

    const peer = this.authenticate(req);
    if (!peer) {
      this.sendJson(res, 401, { error: 'Trusted pairing required.' });
      return;
    }
    this.markPeerSeen(peer.id);

    if (req.method === 'POST' && url.pathname === '/api/drops') {
      await this.handleOffer(req, res, peer);
      return;
    }

    const dropMatch = url.pathname.match(/^\/api\/drops\/([^/]+)$/);
    if (req.method === 'GET' && dropMatch) {
      const manifest = this.readManifest(dropMatch[1]);
      if (!manifest || manifest.peerId !== peer.id) {
        this.sendJson(res, 404, { error: 'Drop not found.' });
        return;
      }
      this.sendJson(res, 200, manifest);
      return;
    }

    const chunkMatch = url.pathname.match(/^\/api\/drops\/([^/]+)\/files\/([^/]+)\/chunks\/(\d+)$/);
    if (req.method === 'PUT' && chunkMatch) {
      await this.handleChunk(req, res, peer, chunkMatch[1], chunkMatch[2], Number(chunkMatch[3]));
      return;
    }

    const completeMatch = url.pathname.match(/^\/api\/drops\/([^/]+)\/complete$/);
    if (req.method === 'POST' && completeMatch) {
      await this.handleComplete(res, peer, completeMatch[1]);
      return;
    }

    const cancelMatch = url.pathname.match(/^\/api\/drops\/([^/]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      this.handleCancel(res, peer, cancelMatch[1]);
      return;
    }

    this.sendJson(res, 404, { error: 'Not found.' });
  }

  private async handlePair(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = (await readJson(req)) as PairRequestBody;
    const result = validatePairingToken(this.pairing, body.code ?? '');
    if (!result.ok) {
      this.sendJson(res, 403, { error: `Pairing rejected: ${result.reason}.` });
      return;
    }
    if (!body.deviceId || !body.fingerprint || !body.name || !body.port) {
      this.sendJson(res, 400, { error: 'Pairing request is incomplete.' });
      return;
    }

    this.pairing = { ...this.pairing!, used: true };
    writeJsonFile(path.join(this.dataDir, 'pairing.json'), this.pairing);

    const peerToken = generatePeerToken();
    const addresses = Array.isArray(body.addresses) ? body.addresses : [];
    if (body.port) {
      const remote = req.socket.remoteAddress?.replace('::ffff:', '') ?? '127.0.0.1';
      addresses.unshift({ host: remote, port: body.port });
    }

    const peer: TrustedPeer = {
      id: body.deviceId,
      name: body.name,
      fingerprint: normalizeFingerprint(body.fingerprint),
      peerToken,
      addresses,
      policy: this.defaultPolicy,
      pairedAt: Date.now(),
      lastSeenAt: Date.now(),
      online: true,
    };
    this.upsertPeer(peer);

    this.sendJson(res, 200, {
      ok: true,
      peerToken,
      deviceId: this.deviceId,
      name: this.deviceName,
      fingerprint: this.certs.fingerprint,
      port: this.listenPort,
    });
  }

  private async handleOffer(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    peer: TrustedPeer,
  ): Promise<void> {
    const body = (await readJson(req)) as OfferBody;
    if (!body.dropId || !Array.isArray(body.files) || body.files.length === 0) {
      this.sendJson(res, 400, { error: 'Drop offer is incomplete.' });
      return;
    }

    for (const file of body.files) {
      resolveSafePath(this.vaultDir, vaultRelativePath(peer.name, file.relativePath));
    }

    let manifest = this.readManifest(body.dropId);
    if (!manifest) {
      const chunkSize = clampChunkSize(body.chunkSize ?? this.chunkSize);
      manifest = {
        dropId: body.dropId,
        peerId: peer.id,
        peerName: peer.name,
        direction: 'incoming',
        chunkSize,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'offered',
        files: body.files.map((file) => toFileManifest(file, chunkSize)),
      };
      this.writeManifest(manifest);
    }

    if (manifest.status === 'rejected' || manifest.status === 'cancelled') {
      this.sendJson(res, 409, { error: 'Drop was rejected or cancelled.', manifest });
      return;
    }

    if (manifest.status === 'offered' || manifest.status === 'awaiting-accept') {
      const offer: IncomingOffer = {
        dropId: manifest.dropId,
        peerId: peer.id,
        peerName: peer.name,
        files: body.files,
        totalBytes: body.files.reduce((sum, file) => sum + file.size, 0),
      };
      const decision = await this.decideOffer(peer, offer);
      if (decision === 'reject') {
        manifest.status = 'rejected';
        this.writeManifest(manifest);
        this.sendJson(res, 403, { error: 'Drop rejected.', manifest });
        return;
      }
      manifest.status = 'transferring';
      this.writeManifest(manifest);
    }

    this.sendJson(res, 200, { status: manifest.status, manifest });
  }

  private async decideOffer(peer: TrustedPeer, offer: IncomingOffer): Promise<'accept' | 'reject'> {
    if (peer.policy === 'auto') {
      return 'accept';
    }
    if (this.options.onIncomingOffer) {
      const result = await this.options.onIncomingOffer(offer);
      if (result === 'accept' || result === 'reject') {
        return result;
      }
    }
    return new Promise((resolve) => {
      this.pendingOffers.set(offer.dropId, { offer, resolve });
      const manifest = this.readManifest(offer.dropId);
      if (manifest) {
        manifest.status = 'awaiting-accept';
        this.writeManifest(manifest);
      }
    });
  }

  private async handleChunk(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    peer: TrustedPeer,
    dropId: string,
    fileId: string,
    index: number,
  ): Promise<void> {
    const manifest = this.readManifest(dropId);
    if (!manifest || manifest.peerId !== peer.id) {
      this.sendJson(res, 404, { error: 'Drop not found.' });
      return;
    }
    if (manifest.status !== 'transferring' && manifest.status !== 'paused') {
      this.sendJson(res, 409, { error: `Drop is ${manifest.status}.` });
      return;
    }
    const file = manifest.files.find((item) => item.fileId === fileId);
    if (!file) {
      this.sendJson(res, 404, { error: 'File not found in drop.' });
      return;
    }

    const expected = chunkByteRange(file.size, file.chunkSize, index);
    const body = await readBody(req, expected.length + 16);
    if (body.length !== expected.length) {
      this.sendJson(res, 400, { error: 'Chunk size mismatch.' });
      return;
    }
    const headerHash = String(req.headers['x-chunk-sha256'] ?? '');
    try {
      if (!headerHash) {
        throw new Error('Missing chunk SHA-256 header.');
      }
      assertChunkIntegrity(body, headerHash);
    } catch (error) {
      this.sendJson(res, 400, { error: error instanceof Error ? error.message : 'Chunk integrity failed.' });
      return;
    }

    if (file.completedChunks.includes(index)) {
      this.sendJson(res, 200, { ok: true, duplicate: true, manifest });
      return;
    }

    const partialPath = this.partialPath(dropId, file);
    ensureDir(path.dirname(partialPath));
    const handle = await fs.promises.open(partialPath, fs.existsSync(partialPath) ? 'r+' : 'w+');
    try {
      await handle.write(body, 0, body.length, expected.start);
    } finally {
      await handle.close();
    }

    file.completedChunks.push(index);
    file.completedChunks.sort((a, b) => a - b);
    file.bytesReceived = file.completedChunks.reduce(
      (sum, chunkIndex) => sum + chunkByteRange(file.size, file.chunkSize, chunkIndex).length,
      0,
    );
    manifest.status = 'transferring';
    this.chunkWrites += 1;
    this.writeManifest(manifest);
    this.sendJson(res, 200, { ok: true, manifest });
  }

  private async handleComplete(res: http.ServerResponse, peer: TrustedPeer, dropId: string): Promise<void> {
    const manifest = this.readManifest(dropId);
    if (!manifest || manifest.peerId !== peer.id) {
      this.sendJson(res, 404, { error: 'Drop not found.' });
      return;
    }

    manifest.status = 'verifying';
    this.writeManifest(manifest);

    try {
      for (const file of manifest.files) {
        const total = chunkCount(file.size, file.chunkSize);
        if (file.completedChunks.length !== total) {
          throw new Error(`File ${file.relativePath} is missing chunks.`);
        }
        const partialPath = this.partialPath(dropId, file);
        if (file.size === 0) {
          ensureDir(path.dirname(partialPath));
          if (!fs.existsSync(partialPath)) {
            fs.writeFileSync(partialPath, Buffer.alloc(0));
          }
        }
        await assertFileIntegrity(partialPath, file.sha256);
        const destRel = vaultRelativePath(peer.name, file.relativePath, new Date(manifest.createdAt));
        const dest = resolveSafePath(this.vaultDir, destRel);
        ensureDir(path.dirname(dest));
        await fs.promises.rename(partialPath, dest);
        file.verified = true;
      }
      manifest.status = 'completed';
      this.writeManifest(manifest);
      this.options.onVaultChanged?.();
      this.sendJson(res, 200, { ok: true, manifest });
    } catch (error) {
      manifest.status = 'failed';
      this.writeManifest(manifest);
      this.sendJson(res, 400, { error: error instanceof Error ? error.message : 'Verification failed.' });
    }
  }

  private handleCancel(res: http.ServerResponse, peer: TrustedPeer, dropId: string): void {
    const manifest = this.readManifest(dropId);
    if (!manifest || manifest.peerId !== peer.id) {
      this.sendJson(res, 404, { error: 'Drop not found.' });
      return;
    }
    manifest.status = 'cancelled';
    this.writeManifest(manifest);
    this.sendJson(res, 200, { ok: true, manifest });
  }

  private partialPath(dropId: string, file: FileManifest): string {
    const safeName = file.fileId.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.dataDir, 'drops', dropId, 'partials', `${safeName}.partial`);
  }

  private handleSocket(socket: WebSocket, req: http.IncomingMessage): void {
    const peer = this.authenticate(req);
    if (!peer) {
      socket.close(4401, 'unauthorized');
      return;
    }
    const set = this.sockets.get(peer.id) ?? new Set<WebSocket>();
    set.add(socket);
    this.sockets.set(peer.id, set);
    this.markPeerSeen(peer.id);
    socket.send(JSON.stringify({ type: 'hello', deviceId: this.deviceId, name: this.deviceName }));
    socket.on('close', () => {
      set.delete(socket);
      if (set.size === 0) {
        this.markPeerOffline(peer.id);
      }
    });
    socket.on('message', (raw) => {
      try {
        const message = JSON.parse(String(raw)) as { type?: string };
        if (message.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', at: Date.now() }));
        }
      } catch {
        // ignore malformed messages
      }
    });
  }

  broadcast(peerId: string, payload: unknown): void {
    const set = this.sockets.get(peerId);
    if (!set) return;
    const data = JSON.stringify(payload);
    for (const socket of set) {
      if (socket.readyState === socket.OPEN) {
        socket.send(data);
      }
    }
  }

  private sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }
}

function toFileManifest(file: FileEntry, chunkSize: number): FileManifest {
  return {
    fileId: file.id,
    relativePath: file.relativePath,
    size: file.size,
    sha256: file.sha256,
    chunkSize,
    completedChunks: [],
    bytesReceived: 0,
    verified: false,
  };
}

function urlToken(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url, 'https://localdrop.local').searchParams.get('token');
  } catch {
    return null;
  }
}

async function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) {
      throw new Error('Request body too large.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const body = await readBody(req, 2 * 1024 * 1024);
  return JSON.parse(body.toString('utf8') || '{}');
}

function pairingHtml(deviceName: string, fingerprint: string, code: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>LocalDrop pairing</title>
<style>
body{font-family:Georgia,serif;background:#f6efe6;color:#3b2a22;padding:40px;}
.card{max-width:560px;margin:auto;background:#fffaf4;padding:28px;border-radius:18px;box-shadow:0 10px 30px rgba(80,40,20,.08)}
code{word-break:break-all}
</style></head>
<body><div class="card">
<h1>Pair with ${escapeHtml(deviceName)}</h1>
<p>Open LocalDrop on this computer and paste the invite, or confirm the fingerprint below.</p>
<p><strong>Fingerprint</strong><br><code>${escapeHtml(fingerprint)}</code></p>
<p><strong>Code</strong><br><code>${escapeHtml(code)}</code></p>
</div></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
}
