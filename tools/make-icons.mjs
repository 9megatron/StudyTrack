/**
 * Генерация иконок PWA без внешних зависимостей.
 *
 * Рисунок: тёмный скруглённый квадрат и кольцо прогресса (270°) — та же
 * метафора, что и шкалы в интерфейсе.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '..', 'web', 'icons');

const BG = [20, 26, 34];
const TRACK = [43, 54, 68];
const ACCENT = [74, 222, 128];

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function inRoundedRect(x, y, size, radius) {
  const r = radius;
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

/** Отрисовать иконку с суперсэмплингом. */
function renderIcon(size, { maskable = false } = {}) {
  const S = 3;
  const px = Buffer.alloc(size * size * 4);
  const center = size / 2;
  const outer = size * (maskable ? 0.29 : 0.345);
  const inner = size * (maskable ? 0.19 : 0.235);
  const radius = maskable ? size * 0.5 : size * 0.22;
  const startAngle = -Math.PI / 2;
  const sweep = (Math.PI * 3) / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let covered = 0;

      for (let sy = 0; sy < S; sy += 1) {
        for (let sx = 0; sx < S; sx += 1) {
          const px0 = x + (sx + 0.5) / S;
          const py0 = y + (sy + 0.5) / S;
          let color = null;

          if (maskable || inRoundedRect(px0, py0, size, radius)) {
            const dx = px0 - center;
            const dy = py0 - center;
            const dist = Math.hypot(dx, dy);

            if (dist <= outer && dist >= inner) {
              let angle = Math.atan2(dy, dx) - startAngle;
              while (angle < 0) angle += Math.PI * 2;
              color = angle <= sweep ? ACCENT : TRACK;
            } else {
              color = BG;
            }
          }

          if (color) {
            r += color[0];
            g += color[1];
            b += color[2];
            covered += 1;
          }
        }
      }

      const samples = S * S;
      const idx = (y * size + x) * 4;
      if (covered > 0) {
        px[idx] = Math.round(r / covered);
        px[idx + 1] = Math.round(g / covered);
        px[idx + 2] = Math.round(b / covered);
        px[idx + 3] = Math.round((255 * covered) / samples);
      } else {
        px[idx + 3] = 0;
      }
    }
  }

  return encodePng(size, size, px);
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="StudyTrack">
  <rect width="512" height="512" rx="112" fill="#141a22"/>
  <circle cx="256" cy="256" r="150" fill="none" stroke="#2b3644" stroke-width="58"/>
  <path d="M256 106a150 150 0 1 1-106 256" fill="none" stroke="#4ade80" stroke-width="58" stroke-linecap="round"/>
</svg>
`;

mkdirSync(OUT, { recursive: true });

writeFileSync(resolve(OUT, 'icon-192.png'), renderIcon(192));
writeFileSync(resolve(OUT, 'icon-512.png'), renderIcon(512));
writeFileSync(resolve(OUT, 'icon-maskable-512.png'), renderIcon(512, { maskable: true }));
writeFileSync(resolve(OUT, 'icon.svg'), SVG, 'utf8');

console.log('Иконки записаны в', OUT);
