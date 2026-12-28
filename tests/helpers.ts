import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TransferServer } from '../electron/core/transfer-server';
import { TransferClient } from '../electron/core/transfer-client';

export async function makeTempDir(prefix: string): Promise<string> {
  return fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function startPeer(name: string, policy: 'auto' | 'ask' = 'auto') {
  const root = await makeTempDir(`localdrop-${name}-`);
  const server = new TransferServer({
    dataDir: path.join(root, 'data'),
    vaultDir: path.join(root, 'vault'),
    port: 0,
    host: '127.0.0.1',
    deviceId: `${name}-id`,
    deviceName: name,
    chunkSize: 256 * 1024,
    defaultPolicy: policy,
  });
  await server.start();
  return { root, server };
}

export function clientFor(server: TransferServer, name: string): TransferClient {
  return new TransferClient({
    deviceId: `${name}-id`,
    deviceName: name,
    fingerprint: server.fingerprint,
    port: server.port,
    addresses: [{ host: '127.0.0.1', port: server.port }],
  });
}

export async function pairServers(inviter: TransferServer, joinerServer: TransferServer, joinerName: string) {
  const invite = inviter.createInvite('127.0.0.1');
  const client = clientFor(joinerServer, joinerName);
  const result = await client.pairWithInvite(invite.url);
  joinerServer.upsertPeer(result.peer);
  return result;
}
