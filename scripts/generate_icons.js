import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ICONS_DIR = path.resolve(__dirname, '..', 'public', 'icons');

// Build CRC32 table for valid PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgbaPixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter None
    rgbaPixels.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderShieldIcon(size, monochrome = false) {
  const pixels = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x - cx) / (size * 0.5);
      const ny = (y - cy) / (size * 0.5);
      const dist = Math.hypot(nx, ny);
      const idx = (y * size + x) * 4;

      // Shield silhouette in normalized coordinates
      const inShield =
        Math.abs(nx) < 0.56 &&
        ny > -0.56 &&
        ny < 0.62 &&
        (ny < 0.1 || Math.abs(nx) < 0.56 * (1 - (ny - 0.1) / 0.62));

      // Inner pulsing beacon circle
      const inBeacon = dist < 0.23;
      const inBeaconRing = dist >= 0.3 && dist <= 0.37;

      if (monochrome) {
        if (inShield && !inBeacon) {
          pixels[idx] = 255;
          pixels[idx + 1] = 255;
          pixels[idx + 2] = 255;
          pixels[idx + 3] = 255;
        } else {
          pixels[idx] = 0;
          pixels[idx + 1] = 0;
          pixels[idx + 2] = 0;
          pixels[idx + 3] = 0;
        }
        continue;
      }

      // Deep tactical obsidian background
      let r = 8;
      let g = 12;
      let b = 21;

      // Subtle outer radial glow
      if (dist < 0.92) {
        r = 12;
        g = 19;
        b = 34;
      }

      if (inShield) {
        r = 29;
        g = 78;
        b = 216; // police cobalt
      }

      if (inBeaconRing) {
        r = 244;
        g = 63;
        b = 94; // crimson pulse ring
      }

      if (inBeacon) {
        r = 225;
        g = 29;
        b = 72; // emergency crimson core
      }

      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }

  return encodePng(size, size, pixels);
}

fs.mkdirSync(ICONS_DIR, { recursive: true });
fs.writeFileSync(path.join(ICONS_DIR, 'icon-192.png'), renderShieldIcon(192, false));
fs.writeFileSync(path.join(ICONS_DIR, 'icon-512.png'), renderShieldIcon(512, false));
fs.writeFileSync(path.join(ICONS_DIR, 'apple-touch-icon.png'), renderShieldIcon(180, false));
fs.writeFileSync(path.join(ICONS_DIR, 'badge-72.png'), renderShieldIcon(72, true));

console.log('Generated PNG PWA icons in public/icons/');
