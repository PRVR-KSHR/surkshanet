import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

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
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgbaPixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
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

function isInsideShield(nx, ny, scale = 1) {
  const x = nx / scale;
  const y = ny / scale;
  if (Math.abs(x) > 0.58 || y < -0.56 || y > 0.64) return false;
  if (y < 0.08) return true;
  const maxHalfWidth = 0.58 * (1 - (y - 0.08) / 0.62);
  return Math.abs(x) <= maxHalfWidth;
}

/**
 * Citizen = Red/White shield; Police = Blue shield.
 */
function renderRoleLauncherPng(size, role, { round = false, foregroundOnly = false } = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;

  const bgRgb = role === 'citizen' ? [153, 27, 27] : [15, 23, 42];
  const outerShieldRgb = role === 'citizen' ? [225, 29, 72] : [29, 78, 216]; // crimson vs police blue
  const innerShieldRgb = role === 'citizen' ? [255, 255, 255] : [147, 197, 253];
  const coreRgb = role === 'citizen' ? [225, 29, 72] : [255, 255, 255];

  const shieldScale = foregroundOnly ? 0.66 : 0.96;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x - cx) / (size * 0.5);
      const ny = (y - cy) / (size * 0.5);
      const dist = Math.hypot(nx, ny);
      const idx = (y * size + x) * 4;

      if (round && dist > 0.96) {
        pixels[idx + 3] = 0;
        continue;
      }

      const inOuterShield = isInsideShield(nx, ny, shieldScale);
      const inInnerShield = isInsideShield(nx, ny, shieldScale * 0.72);
      const inCoreDot = dist < (foregroundOnly ? 0.14 : 0.2);

      if (foregroundOnly) {
        if (!inOuterShield) {
          pixels[idx + 3] = 0;
          continue;
        }
        const rgb = inCoreDot ? coreRgb : inInnerShield ? innerShieldRgb : outerShieldRgb;
        pixels[idx] = rgb[0];
        pixels[idx + 1] = rgb[1];
        pixels[idx + 2] = rgb[2];
        pixels[idx + 3] = 255;
      } else {
        let rgb = bgRgb;
        if (inOuterShield) rgb = outerShieldRgb;
        if (inInnerShield) rgb = innerShieldRgb;
        if (inCoreDot) rgb = coreRgb;
        pixels[idx] = rgb[0];
        pixels[idx + 1] = rgb[1];
        pixels[idx + 2] = rgb[2];
        pixels[idx + 3] = 255;
      }
    }
  }

  return encodePng(size, size, pixels);
}

/**
 * Android status bar / foreground service small icon MUST be pure white on transparent.
 */
function renderStatusNotificationIcon(size = 96) {
  const pixels = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x - cx) / (size * 0.5);
      const ny = (y - cy) / (size * 0.5);
      const dist = Math.hypot(nx, ny);
      const idx = (y * size + x) * 4;

      const inShield = isInsideShield(nx, ny, 0.95);
      const cutCenter = dist < 0.19;
      if (inShield && !cutCenter) {
        pixels[idx] = 255;
        pixels[idx + 1] = 255;
        pixels[idx + 2] = 255;
        pixels[idx + 3] = 255;
      } else {
        pixels[idx + 3] = 0;
      }
    }
  }
  return encodePng(size, size, pixels);
}

function buildSirenWavBuffer() {
  const sampleRate = 22050;
  const durationSec = 2.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buf = Buffer.alloc(44 + numSamples * 2);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(numSamples * 2, 40);

  let phase = 0;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const lfo = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / 1.1));
    const freq = 700 + 520 * lfo;
    phase += (2 * Math.PI * freq) / sampleRate;
    const sample = Math.sin(phase) * 0.72 + Math.sin(phase * 2) * 0.14;
    const intSample = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
    buf.writeInt16LE(intSample, 44 + i * 2);
  }
  return buf;
}

export function generateAndroidAssetsForRole(role) {
  const androidDir = path.join(ROOT_DIR, `android-${role}`);
  const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');
  if (!fs.existsSync(resDir)) {
    return false;
  }

  const densities = [
    { name: 'mdpi', launcher: 48, fg: 108 },
    { name: 'hdpi', launcher: 72, fg: 162 },
    { name: 'xhdpi', launcher: 96, fg: 216 },
    { name: 'xxhdpi', launcher: 144, fg: 324 },
    { name: 'xxxhdpi', launcher: 192, fg: 432 },
  ];

  for (const d of densities) {
    const dir = path.join(resDir, `mipmap-${d.name}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'ic_launcher.png'),
      renderRoleLauncherPng(d.launcher, role, { round: false })
    );
    fs.writeFileSync(
      path.join(dir, 'ic_launcher_round.png'),
      renderRoleLauncherPng(d.launcher, role, { round: true })
    );
    fs.writeFileSync(
      path.join(dir, 'ic_launcher_foreground.png'),
      renderRoleLauncherPng(d.fg, role, { foregroundOnly: true })
    );
  }

  // Adaptive icon background color matching each role
  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  const bgHex = role === 'citizen' ? '#991B1B' : '#0F172A';
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${bgHex}</color>\n</resources>\n`,
    'utf8'
  );

  // Small notification icon (pure white silhouette on transparent)
  const drawableDir = path.join(resDir, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });
  fs.writeFileSync(
    path.join(drawableDir, 'ic_stat_suraksha.png'),
    renderStatusNotificationIcon(96)
  );

  // Police alarm sound for local notification channel
  if (role === 'police') {
    const rawDir = path.join(resDir, 'raw');
    fs.mkdirSync(rawDir, { recursive: true });
    fs.writeFileSync(path.join(rawDir, 'siren.wav'), buildSirenWavBuffer());
  }

  console.log(`[assets:${role}] Generated Android launcher icons (${role === 'citizen' ? 'Red/White' : 'Blue'} shield) and notification assets.`);
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  let any = false;
  for (const r of ['citizen', 'police']) {
    if (generateAndroidAssetsForRole(r)) any = true;
  }
  if (!any) {
    console.log('No android-citizen or android-police directories found yet. Run cap sync/add first.');
  }
}
