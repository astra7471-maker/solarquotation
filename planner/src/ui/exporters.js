// 배치도를 DXF 로 내보내기

import { drawingData, drawingToCad } from '../engine/index.js';
import { stationName } from './mapview.js';

/**
 * 배선도를 DXF(R12 ASCII)로. 단위는 m, 원점은 부지 좌표 그대로.
 * @param full true 면 구조물과 DC 스트링 경로까지, false 면 부지·도로·집전·내부망·기기만
 */
export function toDxf(r, full = true) {
  const out = [];
  const w = (code, value) => out.push(String(code), String(value));
  const n = (v) => (Math.round(v * 1000) / 1000).toString();
  // 도면 배치: 계산 좌표(줄이 가로, m)를 가져온 도면의 좌표·단위로 되돌린다 → 원래 도면에 그대로 겹쳐 붙일 수 있다
  const D = r.site.drawing ? drawingData(r.site.drawing.id) : null;
  const at = D ? (x, y) => drawingToCad(D, x, y) : (x, y) => [x, y];
  const kLen = D && D.scale > 0 ? 1 / D.scale : 1;
  // 원래 도면에 붙였을 때 거기 있던 층(ROAD · TABLE 따위)과 섞이지 않게 층 이름 앞에 표시를 붙인다
  const nm = (layer) => (D ? `PVW_${layer}` : layer);
  const LAYERS = [
    ['SITE', 7],
    ['ROAD', 8],
    ['PARCEL', 32],
    ['PARCEL_OUT', 8],
    ['BUND', 42],
    ['DRAIN', 140],
    ['TABLE', 9],
    ['DC', 5],
    ['COLLECTOR', 30],
    ['MV', 3],
    ['DEVICE', 7],
    ['STATION', 7],
    ['SUBSTATION', 1],
    ['LABEL', 7],
  ];
  w(0, 'SECTION');
  w(2, 'TABLES');
  w(0, 'TABLE');
  w(2, 'LAYER');
  w(70, LAYERS.length);
  for (const [name, color] of LAYERS) {
    w(0, 'LAYER');
    w(2, nm(name));
    w(70, 0);
    w(62, color);
    w(6, 'CONTINUOUS');
  }
  w(0, 'ENDTAB');
  w(0, 'ENDSEC');
  w(0, 'SECTION');
  w(2, 'ENTITIES');
  const line = (layer, x1, y1, x2, y2) => {
    const a = at(x1, y1);
    const b = at(x2, y2);
    w(0, 'LINE');
    w(8, nm(layer));
    w(10, n(a[0]));
    w(20, n(a[1]));
    w(11, n(b[0]));
    w(21, n(b[1]));
  };
  const text = (layer, x, y, hgt, str) => {
    const q = at(x, y);
    w(0, 'TEXT');
    w(8, nm(layer));
    w(10, n(q[0]));
    w(20, n(q[1]));
    w(40, n(hgt * kLen));
    w(1, str);
    if (D && D.rot) w(50, n(D.rot));
  };
  const box = (layer, x, y, half) => {
    line(layer, x - half, y - half, x + half, y - half);
    line(layer, x + half, y - half, x + half, y + half);
    line(layer, x + half, y + half, x - half, y + half);
    line(layer, x - half, y + half, x - half, y - half);
  };

  // 부지 경계와 제외 구역 둘레
  for (const ring of r.site.rings || [r.site.poly, ...(r.site.holes || [])]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      line('SITE', a[0], a[1], b[0], b[1]);
    }
  }
  const bb = r.site.bbox;
  if (r.site.parcels) {
    // 필지로 나눈 배치: 필지 사이 틈(둑·농로·배수로)은 양쪽 가장자리 선으로, 필지는 사각형으로, 빠진 필지는 사각형에 X 표로
    const layerOf = { bund: 'BUND', road: 'ROAD', drain: 'DRAIN' };
    for (const g of r.site.stripsV) for (const x of g.w > 0 ? [g.at - g.w / 2, g.at + g.w / 2] : [g.at]) line(layerOf[g.kind], x, bb.minY, x, bb.maxY);
    for (const g of r.site.stripsH) for (const y of g.w > 0 ? [g.at - g.w / 2, g.at + g.w / 2] : [g.at]) line(layerOf[g.kind], bb.minX, y, bb.maxX, y);
    const rect = (layer, c) => {
      line(layer, c.x0, c.y0, c.x1, c.y0);
      line(layer, c.x1, c.y0, c.x1, c.y1);
      line(layer, c.x1, c.y1, c.x0, c.y1);
      line(layer, c.x0, c.y1, c.x0, c.y0);
    };
    for (const c of r.site.parcels) rect('PARCEL', c);
    for (const c of r.site.skipped) {
      rect('PARCEL_OUT', c);
      line('PARCEL_OUT', c.x0, c.y0, c.x1, c.y1);
      line('PARCEL_OUT', c.x0, c.y1, c.x1, c.y0);
    }
  } else if (r.site.drawing) {
    // 도면에서 찾은 길(통로·도로)의 가운데 선
    const q = r.site.paths || [];
    for (let i = 0; i + 4 < q.length; i += 5) line('ROAD', q[i], q[i + 1], q[i + 2], q[i + 3]);
  } else {
    for (const x of r.site.roadsV) line('ROAD', x, bb.minY, x, bb.maxY);
    for (const y of r.site.roadsH) line('ROAD', bb.minX, y, bb.maxX, y);
  }

  if (full) {
    const hd0 = r.dims.tableDepth / 2;
    const st = r.site.structs || []; // 도면 배치에서 다음 구조물의 스트링에 속한 조각과 남는 모듈
    const more = [];
    for (let i = 0; i + 4 < st.length; i += 5) more.push({ x0: st[i], x1: st[i + 1], y: st[i + 2], d: st[i + 3] });
    for (const T of r.tables.concat(more)) {
      const hd = T.d > 0 ? T.d / 2 : hd0;
      line('TABLE', T.x0, T.y - hd, T.x1, T.y - hd);
      line('TABLE', T.x1, T.y - hd, T.x1, T.y + hd);
      line('TABLE', T.x1, T.y + hd, T.x0, T.y + hd);
      line('TABLE', T.x0, T.y + hd, T.x0, T.y - hd);
    }
    const a = r.dcPolys;
    for (let i = 0; i < a.length; i += 6) {
      if (a[i] !== a[i + 2] || a[i + 1] !== a[i + 3]) line('DC', a[i], a[i + 1], a[i + 2], a[i + 3]);
      if (a[i + 2] !== a[i + 4] || a[i + 3] !== a[i + 5]) line('DC', a[i + 2], a[i + 3], a[i + 4], a[i + 5]);
    }
    const b = r.dcRows;
    for (let i = 0; i < b.length; i += 4) line('DC', b[i], b[i + 1], b[i + 2], b[i + 3]);
  }
  for (const e of r.edges) {
    if (e.dc > 0) line('DC', e.x1, e.y1, e.x2, e.y2);
    if (e.lv > 0) line('COLLECTOR', e.x1, e.y1, e.x2, e.y2);
  }
  for (const g of r.mvSegs) {
    for (let i = 2; i < g.pts.length; i += 2) line('MV', g.pts[i - 2], g.pts[i - 1], g.pts[i], g.pts[i + 1]);
    // 구간 가운데쯤에 피더·굵기 표기
    const mid = Math.max(0, Math.floor(g.pts.length / 4) * 2 - 2);
    if (g.pts.length >= 4) text('LABEL', (g.pts[mid] + g.pts[mid + 2]) / 2 + 2, (g.pts[mid + 1] + g.pts[mid + 3]) / 2 + 2, 3, `F${g.feeder + 1} ${g.size}SQ x${g.parallel}`);
  }
  const next = new Map();
  for (const d of r.devices) {
    if (!r.atStation) box('DEVICE', d.x, d.y, 1);
    const key=d.x+','+d.y, offset=next.get(key)||0;
    next.set(key,offset+1);
    if (full) text('LABEL', d.x+2, d.y-3-offset*2.6, 2,
      (r.collector==='dcMain'?'CB-':'INV-')+String(d.id+1).padStart(2,'0')+' / T'+String(d.station+1).padStart(2,'0'));
  }
  for (const S of r.stations) {
    box('STATION', S.x, S.y, 4);
    text('LABEL', S.x + 6, S.y + 5, 5, `${stationName(S.id)} ${(S.kva / 1000).toFixed(2)}MVA`);
  }
  if (r.substation) {
    box('SUBSTATION', r.substation.x, r.substation.y, 8);
    text('LABEL', r.substation.x + 10, r.substation.y - 14, 6, 'S/S');
  }
  w(0, 'ENDSEC');
  w(0, 'EOF');
  return out.join('\r\n') + '\r\n';
}
