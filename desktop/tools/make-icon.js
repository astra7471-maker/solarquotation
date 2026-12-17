'use strict';
/* 프로그램 아이콘(모듈 셀 격자 + 해)을 코드로 그려 build/icon.png, build/icon.ico 로 저장합니다. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BLUE = [29, 85, 196], SUN = [233, 155, 12], WHITE = [255, 255, 255];

function sample(x, y) { // 256 단위 좌표의 색 [r,g,b,a]
  let c = [0, 0, 0, 0];
  const over = (col, a) => { const oa = c[3]; const na = a + oa * (1 - a); if (na <= 0) return; c = [0, 1, 2].map(i => (col[i] * a + c[i] * oa * (1 - a)) / na).concat(na); };
  const rx = 10, ry = 34, rw = 236, rh = 188, rr = 26;
  const inRect = (() => {
    if (x < rx || x > rx + rw || y < ry || y > ry + rh) return false;
    const cx = Math.min(Math.max(x, rx + rr), rx + rw - rr), cy = Math.min(Math.max(y, ry + rr), ry + rh - rr);
    return (x - cx) ** 2 + (y - cy) ** 2 <= rr * rr;
  })();
  if (inRect) {
    over(BLUE, 1);
    const lw = 5;
    if ([69, 128, 187].some(v => Math.abs(x - v) <= lw) || [96.7, 159.3].some(v => Math.abs(y - v) <= lw)) over(WHITE, 0.72);
  }
  const d = Math.hypot(x - 210, y - 46);
  if (d <= 42) over(WHITE, 1);
  if (d <= 32) over(SUN, 1);
  return c;
}

function render(n) {
  const ss = 4, buf = Buffer.alloc(n * n * 4);
  for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const c = sample((px + (sx + 0.5) / ss) * 256 / n, (py + (sy + 0.5) / ss) * 256 / n);
      r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
    }
    const i = (py * n + px) * 4;
    buf[i] = a ? Math.round(r / a) : 0; buf[i + 1] = a ? Math.round(g / a) : 0; buf[i + 2] = a ? Math.round(b / a) : 0;
    buf[i + 3] = Math.round(a / (ss * ss) * 255);
  }
  return buf;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
function png(n, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((n * 4 + 1) * n);
  for (let y = 0; y < n; y++) rgba.copy(raw, y * (n * 4 + 1) + 1, y * n * 4, (y + 1) * n * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const sizes = [256, 64, 48, 32, 24, 16];
const pngs = sizes.map(n => png(n, render(n)));
const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = Buffer.concat(sizes.map((n, i) => {
  const e = Buffer.alloc(16);
  e[0] = n >= 256 ? 0 : n; e[1] = n >= 256 ? 0 : n; e[2] = 0; e[3] = 0;
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12);
  offset += pngs[i].length; return e;
}));
const outDir = path.join(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([head, dir, ...pngs]));
fs.writeFileSync(path.join(outDir, 'icon.png'), pngs[0]);
console.log('build/icon.ico', sizes.join(','));
