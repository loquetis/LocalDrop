import dgram from 'node:dgram';
import type { DiscoveredPeer } from './types';

const DISCOVERY_PORT = 47821;
const MAGIC = 'LOCALDROP1';

export interface DiscoveryBeacon {
  magic: string;
  deviceId: string;
  name: string;
  port: number;
  fingerprint: string;
}

export class LanDiscovery {
  private socket: dgram.Socket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private peers = new Map<string, DiscoveredPeer>();

  constructor(
    private readonly getBeacon: () => DiscoveryBeacon,
    private readonly onPeers: (peers: DiscoveredPeer[]) => void,
  ) {}

  start(): void {
    if (this.socket) return;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = socket;
    socket.on('message', (msg, rinfo) => {
      try {
        const beacon = JSON.parse(msg.toString('utf8')) as DiscoveryBeacon;
        if (beacon.magic !== MAGIC || !beacon.deviceId) return;
        const self = this.getBeacon();
        if (beacon.deviceId === self.deviceId) return;
        this.peers.set(beacon.deviceId, {
          deviceId: beacon.deviceId,
          name: beacon.name,
          host: rinfo.address,
          port: beacon.port,
          fingerprint: beacon.fingerprint,
          lastSeenAt: Date.now(),
        });
        this.emit();
      } catch {
        // ignore
      }
    });
    socket.bind(DISCOVERY_PORT, () => {
      try {
        socket.setBroadcast(true);
      } catch {
        // some environments disallow broadcast
      }
    });
    this.timer = setInterval(() => this.broadcast(), 2500);
    this.broadcast();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.socket?.close();
    this.socket = null;
  }

  list(): DiscoveredPeer[] {
    const cutoff = Date.now() - 15000;
    return [...this.peers.values()].filter((peer) => peer.lastSeenAt >= cutoff);
  }

  private broadcast(): void {
    if (!this.socket) return;
    const payload = Buffer.from(JSON.stringify({ ...this.getBeacon(), magic: MAGIC }));
    this.socket.send(payload, DISCOVERY_PORT, '255.255.255.255');
    this.emit();
  }

  private emit(): void {
    this.onPeers(this.list());
  }
}
