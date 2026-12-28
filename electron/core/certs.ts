import fs from 'node:fs';
import path from 'node:path';
import { generate } from 'selfsigned';
import { fingerprintFromCertPem } from './fingerprint';

export interface CertBundle {
  key: string;
  cert: string;
  fingerprint: string;
}

export async function generateSelfSignedCert(): Promise<CertBundle> {
  const pems = await generate([{ name: 'commonName', value: 'LocalDrop' }], {
    notAfterDate: new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000),
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true, clientAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 2, value: 'localdrop.local' },
          { type: 7, ip: '127.0.0.1' },
        ],
      },
    ],
  });
  return {
    key: pems.private,
    cert: pems.cert,
    fingerprint: fingerprintFromCertPem(pems.cert),
  };
}

export async function loadOrCreateCerts(certDir: string): Promise<CertBundle> {
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    const key = fs.readFileSync(keyPath, 'utf8');
    const cert = fs.readFileSync(certPath, 'utf8');
    return { key, cert, fingerprint: fingerprintFromCertPem(cert) };
  }
  fs.mkdirSync(certDir, { recursive: true });
  const bundle = await generateSelfSignedCert();
  fs.writeFileSync(keyPath, bundle.key, { mode: 0o600 });
  fs.writeFileSync(certPath, bundle.cert, { mode: 0o644 });
  return bundle;
}
