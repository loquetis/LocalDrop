import dgram from 'node:dgram';
import http from 'node:http';
import { URL } from 'node:url';
import { preferredLanAddress } from './network';

export interface UpnpMapping {
  mapped: boolean;
  externalIp: string | null;
}

export async function mapUpnpPort(port: number, description = 'LocalDrop'): Promise<UpnpMapping> {
  try {
    const location = await discoverGateway(2500);
    if (!location) return { mapped: false, externalIp: null };
    const service = await findWanService(location);
    if (!service) return { mapped: false, externalIp: null };
    await soap(service, 'AddPortMapping', {
      NewRemoteHost: '',
      NewExternalPort: String(port),
      NewProtocol: 'TCP',
      NewInternalPort: String(port),
      NewInternalClient: service.localAddress,
      NewEnabled: '1',
      NewPortMappingDescription: description,
      NewLeaseDuration: '0',
    });
    let externalIp: string | null = null;
    try {
      const xml = await soap(service, 'GetExternalIPAddress', {});
      externalIp = xml.match(/<NewExternalIPAddress>([^<]+)<\/NewExternalIPAddress>/)?.[1] ?? null;
    } catch {
      externalIp = null;
    }
    return { mapped: true, externalIp };
  } catch {
    return { mapped: false, externalIp: null };
  }
}

interface WanService {
  controlUrl: string;
  serviceType: string;
  localAddress: string;
}

function discoverGateway(timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const message = Buffer.from(
      [
        'M-SEARCH * HTTP/1.1',
        'HOST: 239.255.255.250:1900',
        'MAN: "ssdp:discover"',
        'MX: 2',
        'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1',
        '',
        '',
      ].join('\r\n'),
    );
    const timer = setTimeout(() => {
      socket.close();
      resolve(null);
    }, timeoutMs);
    socket.on('message', (msg) => {
      const text = msg.toString('utf8');
      const location = text.match(/LOCATION:\s*(.+)/i)?.[1]?.trim();
      if (location) {
        clearTimeout(timer);
        socket.close();
        resolve(location);
      }
    });
    socket.bind(() => {
      socket.send(message, 1900, '239.255.255.250');
    });
  });
}

async function findWanService(location: string): Promise<WanService | null> {
  const xml = await httpGet(location);
  const serviceType =
    xml.match(/<serviceType>(urn:schemas-upnp-org:service:WANIPConnection:\d)<\/serviceType>/)?.[1] ??
    xml.match(/<serviceType>(urn:schemas-upnp-org:service:WANPPPConnection:\d)<\/serviceType>/)?.[1];
  const controlPath = xml.match(/<controlURL>([^<]+)<\/controlURL>/)?.[1];
  if (!serviceType || !controlPath) return null;
  const base = new URL(location);
  const controlUrl = new URL(controlPath, base).toString();
  return { controlUrl, serviceType, localAddress: preferredLanAddress() };
}

function soap(service: WanService, action: string, args: Record<string, string>): Promise<string> {
  const body = `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${service.serviceType}">
      ${Object.entries(args)
        .map(([key, value]) => `<${key}>${value}</${key}>`)
        .join('')}
    </u:${action}>
  </s:Body>
</s:Envelope>`;
  const url = new URL(service.controlUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPAction: `"${service.serviceType}#${action}"`,
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 4000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('UPnP SOAP timeout')));
    req.end(body);
  });
}

function httpGet(urlString: string): Promise<string> {
  const url = new URL(urlString);
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 4000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('UPnP description timeout')));
  });
}
