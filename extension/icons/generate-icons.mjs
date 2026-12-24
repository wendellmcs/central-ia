// Gera os ícones PNG da extensão (16/32/48/128) sem dependências externas.
// Uso: node extension/icons/generate-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = dirname(fileURLToPath(import.meta.url));

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Cores da identidade visual (as mesmas do tema claro em dashboard.css).
const FUNDO = [185, 58, 15];
const PAPEL = [247, 246, 243];

const noFundo = (x, y) => Math.hypot(Math.max(Math.abs(x) - 0.27, 0), Math.max(Math.abs(y) - 0.27, 0)) <= 0.22;
// Estrela de quatro pontas; o expoente mais cheio que o do astroide mantém a forma legível em 16 px.
const naEstrela = (x, y, raio) => Math.abs(x / raio) ** 0.72 + Math.abs(y / raio) ** 0.72 <= 1;

function drawIcon(size) {
  const amostras = 8;
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let fundo = 0;
      let papel = 0;
      for (let i = 0; i < amostras * amostras; i += 1) {
        const x = (px + ((i % amostras) + 0.5) / amostras) / size - 0.5;
        const y = (py + (Math.floor(i / amostras) + 0.5) / amostras) / size - 0.5;
        if (!noFundo(x, y)) continue;
        fundo += 1;
        if (naEstrela(x + 0.06, y - 0.05, 0.33) || naEstrela(x - 0.25, y + 0.25, 0.14)) papel += 1;
      }
      if (!fundo) continue;
      const p = (py * size + px) * 4;
      for (let c = 0; c < 3; c += 1) rgba[p + c] = Math.round(FUNDO[c] + (PAPEL[c] - FUNDO[c]) * (papel / fundo));
      rgba[p + 3] = Math.round((fundo / amostras ** 2) * 255);
    }
  }
  return encodePng(size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const file = join(OUT_DIR, `icon${size}.png`);
  writeFileSync(file, drawIcon(size));
  console.log(`gerado icon${size}.png`);
}
