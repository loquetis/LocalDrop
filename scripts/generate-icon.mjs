import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, paint) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = paint(x, y, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function dist(x, y, cx, cy) {
  return Math.hypot(x - cx, y - cy);
}

const image = png(512, (x, y, size) => {
  const nx = x / size;
  const ny = y / size;
  const cx = size / 2;
  const cy = size / 2;
  const r = dist(x, y, cx, cy);
  const radius = size * 0.46;
  if (r > radius) return [0, 0, 0, 0];

  const bg = [
    Math.round(196 + ny * 20),
    Math.round(92 + nx * 18),
    Math.round(38 + ny * 10),
    255,
  ];

  const inDrop =
    dist(x, y, cx, cy + size * 0.04) < size * 0.2 ||
    (y < cy && Math.abs(x - cx) < (cy - y) * 0.55 && y > size * 0.18);

  if (inDrop) return [255, 248, 238, 255];

  const house =
    x > size * 0.38 &&
    x < size * 0.62 &&
    y > size * 0.46 &&
    y < size * 0.66;
  const roof =
    y > size * 0.36 &&
    y < size * 0.48 &&
    Math.abs(x - cx) < (y - size * 0.34) * 1.15;
  if (house || roof) return [196, 92, 38, 255];

  return bg;
});

mkdirSync('build', { recursive: true });
writeFileSync('build/icon.png', image);
console.log('Wrote build/icon.png');
