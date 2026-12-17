// 도면에서 읽은 배치(구조물의 실제 자리)를 배선 계산이 쓰는 배치로 바꾼다.
//
// 도면 배치는 화면 쪽(ui/dwgimport.js)이 도면 파일에서 한 번 읽어 만들어 두는 것이고, 여기서는 그것을
//   1) 줄(같은 높이에 놓인 구조물)로 묶고
//   2) 구조물 바깥 둘레를 경계 이격만큼 띄운 선을 부지 경계(외곽 도로·울타리 자리)로 삼고(서로 멀리 떨어진 구역은 따로 두른다)
//   3) 구조물이 비어 있는 자리를 이어 단지 안의 길(통로·도로, 비스듬한 것도)을 찾고(corridors.js)
//   4) 길로 갈린 칸 안에서 스트링을 차례로 끊는다.
// 좌표는 줄 방향이 x(동서), 그 직각이 y(위가 북쪽)인 m 이다. 도면이 돌아가 있으면 읽을 때 줄이 가로가 되게 돌려 둔다.
//
// 도면 배치 한 건의 모양:
//   { id, name, t:[x0,x1,y,d,m, …], mu, mv, tiers, rot, org:[x,y], scale, unit, modules, stray, one, lines:[[x,y,…], …] }
//   t 는 구조물마다 다섯 값(동서 양 끝 x0·x1, 가운데 y, 남북 폭 d, 모듈 수 m). mu·mv 는 평면에서 본 모듈의 줄 방향 폭과 그 직각 길이.
//   rot 는 도면에서 줄 방향이 x 축과 이루던 각(도), org·scale 은 계산 좌표를 도면 좌표로 되돌릴 때 쓴다(drawingToCad).
//   one 은 같은 어레이를 또 그린 부분이 있는지 보고 정한 배치라는 표시(1), lines 는 도면의 다른 선(경계·도로 따위)으로, 배선도 바탕에 흐리게 그린다.
// 안(p.site.drawing)에는 { id, skip } 만 둔다. skip 은 쓰지 않을 구역의 번호(plotsOf 가 매긴 차례)다.

import { corridorLines, findCorridors } from './corridors.js';
import { bboxOf, pointInPolygon, polygonArea } from './geometry.js';

/**
 * 같은 줄에서 구조물 사이가 이보다 벌어지면 통로로 본다 (m). 견적기와 같은 값.
 * 실제 배치도 여러 장에서 구조물끼리의 틈은 대부분 1 m 이하이고 통로는 좁은 것도 1.5 ~ 2.5 m 였다.
 */
export const AISLE_MIN = 1.5;
/** 구조물 사이가 이보다 멀면 서로 떨어진 구역으로 본다 (m) */
export const PLOT_GAP = 50;
/** 바깥 둘레에서 이보다 좁게 파인 곳은 건너질러 비스듬한 선으로 편다 (m) */
const BRIDGE = 60;
const MAX_TABLES = 60000;
/** 인버터 한 대에 물린 모듈 용량이 정격의 이 배수를 넘으면 알린다(스트링 인버터가 흔히 허용하는 DC/AC 의 위쪽) */
const DCAC_WARN = 1.5;
/** 이보다 많은 구역으로 흩어진 도면은 구역마다 두르지 않고 하나로 두른다 */
const MAX_PARTS = 200;

const REG = new Map();

/** 읽어 둔 도면 배치를 등록한다(같은 id 면 바꿔 넣는다). 모양이 맞지 않으면 false */
export function registerDrawing(d) {
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id || !Array.isArray(d.t)) return false;
  const n = Math.floor(d.t.length / 5);
  if (n < 1 || n > MAX_TABLES || d.t.length !== n * 5) return false;
  for (let i = 0; i < n; i++) {
    const x0 = d.t[5 * i];
    const x1 = d.t[5 * i + 1];
    const y = d.t[5 * i + 2];
    const dep = d.t[5 * i + 3];
    const m = d.t[5 * i + 4];
    if (![x0, x1, y, dep, m].every(Number.isFinite) || !(x1 > x0) || !(dep > 0) || !(m >= 1)) return false;
  }
  if (!(d.mu > 0) || !(d.mv > 0)) return false;
  if (d.array && !validArray(d)) return false;
  if (d.features != null && (!Array.isArray(d.features) || !d.features.every(f =>
    f && ['inv', 'station', 'road'].includes(f.kind) && Array.isArray(f.p) && f.p.every(Number.isFinite) &&
    (f.kind === 'road' ? f.p.length >= 4 && f.p.length % 2 === 0 : f.p.length === 2)))) return false;
  REG.set(d.id, d);
  return true;
}

export function drawingData(id) {
  return REG.get(id) || null;
}

// 편집기에서 넘어온 직렬 수 합과 구조물의 모듈 합을 확인한다. 구형 자료는 공통 직렬 수를 사용한다.
// 스트링 한 줄은 [양극·음극 경로 합, 구조물 번호, x0, x1, y, 깊이, …] 순서다.
function validArray(d) {
  const { groups, series, watt, kw } = d.array;
  if (!Array.isArray(groups) || !groups.length || groups.length > 5000 || !Number.isInteger(series) || series < 2 || series > 60 ||
    ![watt, kw].every(Number.isFinite) || watt <= 0 || kw < 0) return false;
  let count = 0, modules = 0, max = 0;
  const { ports } = d.array;
  if (ports && (!Array.isArray(ports) || ports.length > 512 || ports.some(n=>!Number.isInteger(n)||n<0||n>512))) return false;
  for (let i = 4; i < d.t.length; i += 5) modules += d.t[i];
  for (const g of groups) {
    if (!g || ![g.x, g.y].every(Number.isFinite) || !Array.isArray(g.strings) || !g.strings.length) return false;
    for (const a of [g.channels,g.numbers,g.series]) if (a && (!Array.isArray(a) || a.length !== g.strings.length ||
      a.some(j=>!Number.isSafeInteger(j) || j<0))) return false;
    if(g.leads && (!Array.isArray(g.leads)||g.leads.length!==g.strings.length))return false;
    for (const [idx,row] of g.strings.entries()) {
      const ns = g.series?.[idx] ?? series;
      if (ns < 2 || ns > 60) return false;
      max = Math.max(max,ns);
      if (!Array.isArray(row) || row.length < 6 || row.length % 5 !== 1 || !row.every(Number.isFinite) || row[0] < 0) return false;
      const parts=g.leads?.[idx];
      if(parts!=null && (!Array.isArray(parts)||parts.length<2||!parts.every(v=>Number.isFinite(v)&&v>=0)||
        Math.abs(parts.reduce((a,v)=>a+v,0)-row[0])>1e-6))return false;
      for (let j = 1; j < row.length; j += 5) {
        if (!Number.isInteger(row[j]) || row[j] < 0 || row[j] >= d.t.length / 5 || row[j+2] <= row[j+1] || row[j+4] <= 0) return false;
      }
      count += ns;
    }
  }
  return max === series && count === modules && modules === d.modules;
}

export function mixedArray(a) {
  return !!a?.groups.some(g=>g.series?.some(n=>n!==a.series));
}

export function arrayMatches(p) {
  const sel = p.site.drawing, d = drawingMode(p) && REG.get(sel.id), a = d?.array;
  return !!a && !sel.skip?.length && !(sel.use || []).some(i => d.features?.[i]?.kind === 'inv') &&
    !p.station.plants && p.inverter.type === 'string' && p.inverter.count === a.groups.length &&
    p.table.modulesPerString === a.series && p.module.watt === a.watt && (!a.kw || a.kw === p.inverter.ratedKw) &&
    Math.abs(p.layout.dcMWp * 1e6 - d.modules * a.watt) < 1;
}

export function forgetDrawing(id) {
  REG.delete(id);
}

/** 이 안이 도면 배치를 쓰는가(가리키는 도면이 등록되어 있어야 한다) */
export function drawingMode(p) {
  return !!(p && p.site && p.site.mode === 'drawing' && p.site.drawing && REG.has(p.site.drawing.id));
}

/** 배치 계산을 다시 해야 하는지 가리는 표시(도면이나 쓰는 구역이 바뀌면 달라진다) */
export function drawingKey(p) {
  return drawingMode(p) ? `${p.site.drawing.id}|${(p.site.drawing.skip || []).join(',')}|${(p.site.drawing.use || []).join(',')}|${p.inverter.placement === 'array'}|${JSON.stringify(p.site.drawing.revisionGroups||null)}` : null;
}

/**
 * 도면 배치를 서로 떨어진 구역으로 나눈다(큰 것부터). 한 파일에 부지 여러 곳이 그려진 도면에서 쓸 곳을 고를 때 쓴다.
 * @returns {{ of: Int32Array, list: { modules: number, tables: number, x0: number, x1: number, y0: number, y1: number }[] }} of[i] 는 구조물 i 의 구역 번호
 */
const PLOTS = new WeakMap();
export function plotsOf(d) {
  if (PLOTS.has(d)) return PLOTS.get(d);
  const n = d.t.length / 5;
  const T = Array.from({ length: n }, (_, i) => ({ i, x0: d.t[5 * i], x1: d.t[5 * i + 1], y: d.t[5 * i + 2], h: d.t[5 * i + 3] / 2, m: d.t[5 * i + 4] }));
  // 같은 줄에서 가까이 붙은 구조물은 한 덩어리로 묶어 견줄 것을 줄인다
  T.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const bars = [];
  for (const t of T) {
    const b = bars[bars.length - 1];
    if (b && Math.abs(b.y - t.y) < 0.05 && t.x0 - b.x1 < PLOT_GAP && t.x0 >= b.x0) {
      b.x1 = Math.max(b.x1, t.x1);
      b.h = Math.max(b.h, t.h);
      b.list.push(t);
    } else bars.push({ x0: t.x0, x1: t.x1, y: t.y, h: t.h, list: [t] });
  }
  const up = bars.map((_, i) => i);
  const find = (i) => {
    while (up[i] !== i) {
      up[i] = up[up[i]];
      i = up[i];
    }
    return i;
  };
  const hMax = bars.reduce((m, b) => Math.max(m, b.h), 0);
  for (let i = 0; i < bars.length; i++) {
    const a = bars[i];
    for (let j = i + 1; j < bars.length && bars[j].y - a.y <= PLOT_GAP + 2 * hMax; j++) {
      const b = bars[j];
      const dx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1);
      const dy = Math.max(0, b.y - b.h - a.y - a.h);
      if (dx * dx + dy * dy <= PLOT_GAP * PLOT_GAP) up[Math.max(find(i), find(j))] = Math.min(find(i), find(j));
    }
  }
  const by = new Map();
  bars.forEach((b, i) => {
    const r = find(i);
    if (!by.has(r)) by.set(r, { modules: 0, tables: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, ids: [] });
    const g = by.get(r);
    for (const t of b.list) {
      g.modules += t.m;
      g.tables += 1;
      g.x0 = Math.min(g.x0, t.x0);
      g.x1 = Math.max(g.x1, t.x1);
      g.y0 = Math.min(g.y0, t.y - t.h);
      g.y1 = Math.max(g.y1, t.y + t.h);
      g.ids.push(t.i);
    }
  });
  const list = [...by.values()].sort((a, b) => b.modules - a.modules || a.y0 - b.y0 || a.x0 - b.x0);
  const of = new Int32Array(n);
  list.forEach((g, k) => {
    for (const i of g.ids) of[i] = k;
    delete g.ids;
  });
  const out = { of, list };
  PLOTS.set(d, out);
  return out;
}

/** 쓰지 않을 구역 목록을 다듬는다. 모두 빼면 쓸 것이 없으므로 아무것도 빼지 않은 것으로 본다 */
function cleanSkip(d, skip) {
  if (!Array.isArray(skip) || !skip.length) return [];
  const n = plotsOf(d).list.length;
  const out = [...new Set(skip.map(Number).filter((k) => Number.isInteger(k) && k >= 0 && k < n))].sort((a, b) => a - b);
  return out.length < n ? out : [];
}

/** 변수 정리(normalizeParams)에서 부른다: 도면 배치를 쓸 수 있으면 true, 아니면 도면 표시를 지우고 false */
export function keepDrawing(p) {
  if (p.site.mode === 'drawing' && p.site.drawing && typeof p.site.drawing === 'object' && REG.has(p.site.drawing.id)) {
    const id = String(p.site.drawing.id);
    const skip = cleanSkip(REG.get(id), p.site.drawing.skip);
    const {beforeMix,revisionGroups}=p.site.drawing;
    const use = p.site.drawing.use, features = REG.get(id).features || [];
    p.site.drawing = skip.length ? { id, skip } : { id };
    if(revisionGroups?.id===id && !skip.length && Array.isArray(revisionGroups.counts))p.site.drawing.revisionGroups=revisionGroups;
    if (mixedArray(REG.get(id).array)) {
      p.site.drawing.mixed=true;
      if(beforeMix && typeof beforeMix.name==='string' && ['auto','center','roadside','station'].includes(beforeMix.placement))
        p.site.drawing.beforeMix=beforeMix;
    }
    if (Array.isArray(use)) {
      const valid = [...new Set(use.filter(i => Number.isInteger(i) && i >= 0 && i < features.length))];
      if (valid.length) p.site.drawing.use = valid;
    }
    return true;
  }
  if (p.site.mode === 'drawing') p.site.mode = 'auto';
  p.site.drawing = null;
  return false;
}

/** 계산 좌표(m) → 도면 좌표(도면 단위). 도면 배치가 아니면 그대로 */
export function drawingToCad(d, x, y) {
  if (!d) return [x, y];
  const a = ((Number(d.rot) || 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const k = d.scale > 0 ? d.scale : 1;
  const org = Array.isArray(d.org) ? d.org : [0, 0];
  return [(x * c - y * s) / k + org[0], (x * s + y * c) / k + org[1]];
}

/**
 * 변전소 위치로 고른 방위(N·E·S·W 와 모서리)를 계산 좌표의 방위로 바꾼다.
 * 도면 배치는 줄이 가로가 되게 돌려 둔 것이라, 45° 넘게 돌린 도면에서는 화면 아래쪽이 남쪽이 아니다(90° 단위로 맞춘다).
 */
export function turnPreset(preset, rot) {
  const k = ((Math.round((Number(rot) || 0) / 90) % 4) + 4) % 4;
  for (const ring of [['N', 'E', 'S', 'W'], ['NE', 'SE', 'SW', 'NW']]) {
    const i = ring.indexOf(preset);
    if (i >= 0) return ring[(i + k) % 4];
  }
  return preset;
}

const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** 꺾은선에서 곧은 선과 eps 안으로만 벗어난 점을 덜어 낸다(양 끝은 남긴다) */
function simplify(pts, eps) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = pts[i];
    const [bx, by] = pts[j];
    const len = Math.hypot(bx - ax, by - ay);
    let worst = -1;
    let far = eps;
    for (let k = i + 1; k < j; k++) {
      const d = len > 0 ? Math.abs((pts[k][0] - ax) * (by - ay) - (pts[k][1] - ay) * (bx - ax)) / len : Math.hypot(pts[k][0] - ax, pts[k][1] - ay);
      if (d > far) {
        far = d;
        worst = k;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([i, worst], [worst, j]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * 구조물 바깥 둘레를 sb 만큼 띄운 부지 경계.
 * 줄마다의 왼쪽 끝과 오른쪽 끝을 이어 붙이고, 줄이 조금씩 밀리며 생기는 계단과 좁게 파인 곳은 건너질러 비스듬한 선으로 편다
 * (실제 부지 경계와 외곽 도로가 그렇게 난다). 좌우로 떨어진 구역도 줄 사이에서 이어져 하나의 도형이 된다.
 */
function outlineOf(levels, sb) {
  const L = [];
  for (const v of levels) {
    const last = L[L.length - 1];
    // 높이가 겹치는 줄(좌우 구역의 줄이 엇갈려 놓인 경우)은 한 단으로 합친다
    if (last && v.lo <= last.hi + 1e-6) {
      last.hi = Math.max(last.hi, v.hi);
      last.a = Math.min(last.a, v.a);
      last.b = Math.max(last.b, v.b);
    } else L.push({ lo: v.lo, hi: v.hi, a: v.a, b: v.b });
  }
  // side = 1 오른쪽, -1 왼쪽. x 에 side 를 곱해 두 쪽을 같은 식으로 다룬다(바깥이 +)
  const edge = (side) => {
    let pts = L.flatMap((v) => [[side * (side > 0 ? v.b : v.a), v.lo], [side * (side > 0 ? v.b : v.a), v.hi]]);
    for (let pass = 0; pass < 8; pass++) {
      const out = [];
      for (const q of pts) {
        while (out.length >= 2) {
          const [ax, ay] = out[out.length - 2];
          const [bx, by] = out[out.length - 1];
          if (Math.hypot(q[0] - ax, q[1] - ay) > BRIDGE || (q[0] - ax) * (by - ay) - (q[1] - ay) * (bx - ax) < 0) break;
          out.pop();
        }
        out.push(q);
      }
      const same = out.length === pts.length;
      pts = out;
      if (same) break;
    }
    return pts;
  };
  // 높이마다 가장자리의 x 를 재고, 반지름 sb 인 원을 굴려 바깥으로 띄운다(높이의 함수로 다루므로 선이 서로 꼬이지 않는다)
  const y0 = L[0].lo;
  const y1 = L[L.length - 1].hi;
  const n = Math.max(8, Math.min(20000, Math.ceil((y1 - y0 + 2 * sb) / Math.min(1, sb / 4))));
  const step = (y1 - y0 + 2 * sb) / n;
  const grow = (pts) => {
    const at = new Float64Array(n + 1).fill(-Infinity); // 높이 y0 - sb + i·step 의 가장자리
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[k + 1];
      const i0 = Math.max(0, Math.ceil((ay - y0 + sb) / step - 1e-9));
      const i1 = Math.min(n, Math.floor((by - y0 + sb) / step + 1e-9));
      for (let i = i0; i <= i1; i++) {
        const y = y0 - sb + i * step;
        const x = by - ay > 1e-9 ? ax + ((bx - ax) * Math.max(0, Math.min(1, (y - ay) / (by - ay)))) : Math.max(ax, bx);
        if (x > at[i]) at[i] = x;
      }
      // 눈금 사이의 모서리도 빠뜨리지 않는다
      for (const [x, y] of [pts[k], pts[k + 1]]) {
        const i = Math.max(0, Math.min(n, Math.round((y - y0 + sb) / step)));
        if (x > at[i]) at[i] = x;
      }
    }
    const r = Math.floor(sb / step + 1e-9);
    const out = [];
    for (let i = 0; i <= n; i++) {
      let best = -Infinity;
      for (let j = Math.max(0, i - r); j <= Math.min(n, i + r); j++) {
        if (at[j] === -Infinity) continue;
        const dy = (j - i) * step;
        const x = at[j] + Math.sqrt(Math.max(0, sb * sb - dy * dy));
        if (x > best) best = x;
      }
      if (best > -Infinity) out.push([best, y0 - sb + i * step]);
    }
    return simplify(out, Math.min(1.5, sb / 3));
  };
  const right = grow(edge(1));
  const left = grow(edge(-1)).map(([x, y]) => [-x, y]);
  return [...right, ...left.reverse()].filter((q, i, all) => i === 0 || Math.hypot(q[0] - all[i - 1][0], q[1] - all[i - 1][1]) > 0.01);
}

/** 두 도형이 겹치는가(한쪽이 다른 쪽 안에 들어 있는 경우도) */
function overlaps(P, Q) {
  const a = bboxOf(P);
  const b = bboxOf(Q);
  if (a.minX > b.maxX || b.minX > a.maxX || a.minY > b.maxY || b.minY > a.maxY) return false;
  if (pointInPolygon(P[0][0], P[0][1], Q) || pointInPolygon(Q[0][0], Q[0][1], P)) return true;
  const side = (o, d, q) => (d[0] - o[0]) * (q[1] - o[1]) - (d[1] - o[1]) * (q[0] - o[0]);
  for (let i = 0; i < P.length; i++) {
    const p0 = P[i];
    const p1 = P[(i + 1) % P.length];
    for (let j = 0; j < Q.length; j++) {
      const q0 = Q[j];
      const q1 = Q[(j + 1) % Q.length];
      if (side(p0, p1, q0) * side(p0, p1, q1) <= 0 && side(q0, q1, p0) * side(q0, q1, p1) <= 0) return true;
    }
  }
  return false;
}

/** 구조물 무리 하나의 줄(levels)과 부지 경계(poly). 같은 줄의 구조물은 높이를 줄의 평균에 맞춘다 */
function partOf(list, medD, sb) {
  for (const t of list) t.y = t.cy;
  list.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const levels = [];
  for (const t of list) {
    const L = levels[levels.length - 1];
    if (L && t.y - L.y0 <= 0.3 * medD) L.list.push(t);
    else levels.push({ y0: t.y, list: [t] });
  }
  for (const L of levels) {
    L.y = L.list.reduce((s, t) => s + t.y, 0) / L.list.length;
    L.d = Math.max(...L.list.map((t) => t.d));
    L.lo = L.y - L.d / 2;
    L.hi = L.y + L.d / 2;
    L.list.sort((a, b) => a.x0 - b.x0);
    L.a = L.list[0].x0;
    L.b = Math.max(...L.list.map((t) => t.x1));
    for (const t of L.list) t.y = L.y;
  }
  return { list, levels, poly: outlineOf(levels, sb), modules: list.reduce((s, t) => s + t.m, 0) };
}

/**
 * 부지를 구역마다 따로 두른다: 서로 PLOT_GAP 넘게 떨어진 구조물 무리마다 하나씩.
 * 두른 선이 겹치면(오목한 구역 안에 다른 구역이 들어앉은 경우 따위) 합쳐서 하나로 두른다. 모듈이 많은 것부터 돌려준다.
 */
function partsOf(groups, medD, sb) {
  if (groups.length > MAX_PARTS) return [partOf(groups.flat(), medD, sb)];
  const parts = groups.map((list) => partOf(list, medD, sb));
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (!overlaps(parts[i].poly, parts[j].poly)) continue;
      parts[i] = partOf(parts[i].list.concat(parts[j].list), medD, sb);
      parts.splice(j, 1);
      // 커진 구역이 앞에서 지나친 구역과 겹칠 수 있으므로 처음부터 다시 본다
      i = -1;
      break;
    }
  }
  return parts.sort((a, b) => b.modules - a.modules);
}

/** 모듈 수가 ps 의 배수인 구조물에 얹힌 모듈의 몫 (0 ~ 1) */
function shareOf(list, ps) {
  let hit = 0;
  let all = 0;
  for (const t of list) {
    all += t.m;
    if (ps > 0 && t.m % ps === 0) hit += t.m;
  }
  return all ? hit / all : 0;
}

/**
 * 칸 하나에서 스트링을 끊는 차례: { whole: 그 안에서 끊는 구조물들, rest: 이어서 끊는 구조물들 } (원소는 { t, rev }, rev 는 오른쪽 끝에서 세는가)
 *  - 스트링 몇 개로 딱 떨어지는 구조물이 많으면, 그런 구조물은 그 안에서 끊는다. 딱 떨어지지 않는 것만
 *    왼쪽 끝을 따라 올라갔다가 오른쪽 끝을 따라 내려오며 이어서 끊는다(비스듬한 도로 옆의 짧은 구조물들이 그렇다).
 *  - 아니면 남쪽 줄부터 줄마다 방향을 뒤집어 가며 모두 이어서 끊는다.
 * @param flipX 오른쪽에서 시작 · flipY 위쪽 줄에서 시작
 */
function cutOrder(rows, ps, flipX = 0, flipY = 0) {
  const ks = [...rows.keys()].sort((a, b) => (flipY ? b - a : a - b));
  const snake = [];
  let whole = 0;
  let all = 0;
  ks.forEach((k, i) => {
    const run = rows.get(k).sort((a, b) => a.x0 - b.x0);
    for (const t of run) {
      all += t.m;
      if (t.m % ps === 0) whole += t.m;
    }
    const rev = i % 2 === (flipX ? 0 : 1);
    for (const t of rev ? [...run].reverse() : run) snake.push({ t, rev });
  });
  if (whole * 3 < all) return { whole: [], rest: snake };
  const left = [];
  const right = [];
  for (const k of ks) {
    const run = rows.get(k);
    const mid = (run[0].x0 + run[run.length - 1].x1) / 2;
    for (const t of run) if (t.m % ps) ((t.x0 + t.x1) / 2 <= mid ? left : right).push(t);
  }
  const L = left.map((t) => ({ t, rev: false }));
  const R = right.map((t) => ({ t, rev: true }));
  return { whole: snake.filter((q) => q.t.m % ps === 0), rest: flipX ? [...R, ...L.reverse()] : [...L, ...R.reverse()] };
}

/**
 * 칸 끝에서 남는 모듈을 다음 칸으로 이어 가는 차례: 끝난 자리에서 가장 가까운 칸의 모서리로 옮겨 가며 모든 칸을 한 번씩 지난다.
 * 시작하는 칸과 모서리를 바꿔 가며 해 보고, 남는 모듈이 가장 적은 것(같으면 건너간 거리의 합이 짧은 것)을 쓴다.
 * 칸마다 딱 떨어져 이을 것이 없으면 원래 차례 그대로다.
 * @param nodes {{ c: 칸, m: 이어 끊는 모듈 수, ways: 차례[] }[]} ways 는 시작 모서리 네 가지의 이어 끊는 차례
 * @returns {{ c, rest: 차례, gap: 앞 칸의 끝에서 건너온 거리(m) }[]}
 */
function walkCells(nodes, ps) {
  const n = nodes.length;
  if (n < 2 || nodes.every((q) => q.m % ps === 0)) return nodes.map((q) => ({ c: q.c, rest: q.ways[0], gap: 0 }));
  const ends = nodes.map((q) => q.ways.map((way) => {
    const a = way[0];
    const b = way[way.length - 1];
    return [a.rev ? a.t.x1 : a.t.x0, a.t.y, b.rev ? b.t.x0 : b.t.x1, b.t.y];
  }));
  let best = null;
  const step = Math.max(1, Math.ceil((8 * n * n * n) / 2e7)); // 칸이 아주 많으면 시작하는 칸을 띄엄띄엄 해 본다
  for (let s = 0; s < n; s += step) {
    for (let w = 0; w < 4; w++) {
      const used = new Uint8Array(n);
      const path = [{ i: s, w, gap: 0 }];
      used[s] = 1;
      let carry = nodes[s].m % ps;
      let lost = 0;
      let far = 0;
      let [, , x, y] = ends[s][w];
      for (let left = n - 1; left > 0; left--) {
        let d = Infinity;
        let i = -1;
        let v = 0;
        for (let k = 0; k < n; k++) {
          if (used[k]) continue;
          for (let q = 0; q < 4; q++) {
            const e = ends[k][q];
            const g = Math.hypot(e[0] - x, e[1] - y);
            if (g < d) {
              d = g;
              i = k;
              v = q;
            }
          }
        }
        if (d > PLOT_GAP) {
          lost += carry;
          carry = 0;
        } else if (carry) far += d;
        path.push({ i, w: v, gap: d });
        used[i] = 1;
        carry = (carry + nodes[i].m) % ps;
        x = ends[i][v][2];
        y = ends[i][v][3];
      }
      lost += carry;
      if (!best || lost < best.lost || (lost === best.lost && far < best.far - 1e-6)) best = { path, lost, far };
    }
  }
  return best.path.map((q) => ({ c: nodes[q.i].c, rest: nodes[q.i].ways[q.w], gap: q.gap }));
}

/**
 * 도면 배치 → 계산용 배치(buildLayout 이 돌려주는 것과 같은 모양).
 * @param p 정리된 배선안 변수 · d0 tableDims(p)
 */
export function drawingLayout(p, d0) {
  const D = REG.get(p.site.drawing.id);
  const ps = Math.max(1, Math.round(p.table.modulesPerString));
  const sb = Math.max(1, Number(p.layout.setback) || 0);
  const plots = plotsOf(D);
  const skip = new Set(p.site.drawing.skip || []);
  const all = [];
  const byPlot = new Map();
  for (let i = 0; i < D.t.length / 5; i++) {
    const k = plots.of[i];
    if (skip.has(k)) continue;
    const t = { cadIndex: i, x0: D.t[5 * i], x1: D.t[5 * i + 1], y: 0, cy: D.t[5 * i + 2], d: D.t[5 * i + 3], m: Math.round(D.t[5 * i + 4]) };
    all.push(t);
    if (!byPlot.has(k)) byPlot.set(k, []);
    byPlot.get(k).push(t);
  }
  const N = all.length;
  const medD = median(all.map((t) => t.d));
  const medLen = median(all.map((t) => t.x1 - t.x0));

  // 1) 구역마다 줄(높이가 같은 구조물끼리)과 부지 경계  2) 단지 안의 길, 길로 갈린 칸
  const parts = partsOf([...byPlot.values()], medD, sb);
  const rings = parts.map((P) => P.poly);
  const bbox = bboxOf(rings.flat());
  for (const P of parts) P.C = findCorridors(P.levels, P.poly, { aisleMin: AISLE_MIN, minModules: 3 * ps });
  const pitch = parts[0].C.pitch; // 줄 간격은 가장 큰 구역의 것을 대표로 쓴다

  // 3) 칸마다 모듈을 세어 ps 장마다 한 스트링으로 끊는다(차례는 cutOrder). 구조물의 모듈 수가 직렬 수의 배수가 아니면
  //    스트링이 다음 구조물로 넘어가고(넘어간 스트링은 끝나는 구조물에 단다), 칸 끝에서 ps 장을 못 채운 모듈은
  //    같은 구역의 가까운 칸으로 이어 간다(차례는 walkCells). 건너간 거리(hop)는 그 스트링의 DC 케이블에 더한다.
  //    긴 구조물(스트링이 세 개 이상)은 스트링 자리마다 나눠 계산에 넣는다 — DC 케이블 길이가 구조물 끝이 아니라 스트링 자리에서 시작하게.
  const tiers = Math.max(1, Math.round(Number(D.tiers) || 1));
  const colsTyp = median(all.map((t) => Math.max(1, Math.round(t.m / tiers))));
  const byTier = tiers > 1 && colsTyp % ps === 0; // 스트링 하나가 한 단을 따라 눕는가(아니면 모든 단에 걸쳐 ps ÷ 단 열)
  const seat = byTier ? tiers : 1; // 같은 자리에 겹쳐 놓이는 스트링 수
  const cells = new Map();
  const cellsOf = []; // 구역마다의 칸 번호
  const adjacent = [];
  let cellAt = 0; // 칸과 줄의 번호는 구역을 이어 가며 매긴다
  let rowAt = 0;
  for (const { C, levels } of parts) {
    let top = 0;
    for (const r of C.runs) {
      const c = cellAt + C.cell[r.id];
      const k = rowAt + r.k;
      top = Math.max(top, C.cell[r.id] + 1);
      if (!cells.has(c)) cells.set(c, new Map());
      const rows = cells.get(c);
      if (!rows.has(k)) rows.set(k, []);
      for (const t of r.list) {
        t.band = c;
        t.row = k;
        t.pitch = C.pitch;
        rows.get(k).push(t);
      }
    }
    for (const e of C.adjacent) adjacent.push({ a: cellAt + e.a, b: cellAt + e.b, len: e.len });
    cellsOf.push([...cells.keys()].filter((c) => c >= cellAt));
    cellAt += top;
    rowAt += levels.length;
  }
  // 스트링마다 끝나는 자리만 계산에 쓰고, 앞 구조물에 걸친 조각과 남는 모듈은 그림에만 남긴다
  // structs: [x0, x1, y, d, 그 조각이 속한 스트링이 달린 tables 번호(남는 모듈이면 -1)] 을 이어 붙인 것
  const tables = [];
  const structs = [];
  const zoneOf = new Map([...cells.keys()].map((c) => [c, { cell: c, tables: [], strings: 0 }]));
  let leftover = 0;
  let strings = 0;
  let arrayM2 = 0;
  let hops = 0; // 칸을 건너가 이은 스트링 수
  let hopMax = 0;
  // q: 이어 가는 상태 { cum 이번 스트링에 모은 모듈, open 그 조각들(structs 에서 주인을 적을 자리), hop 칸을 건너간 거리 }
  const cut = (c, { t, rev }, q) => {
    const Z = zoneOf.get(c);
    const len = t.x1 - t.x0;
    arrayM2 += len * t.pitch;
    const n = Math.floor((q.cum + t.m) / ps);
    const end = (j) => ps - q.cum + j * ps; // 이 구조물에서 j 번째 스트링이 끝나는 모듈 번호
    // [a, b] 는 구조물 안에서 모듈을 센 구간(0 ~ t.m)
    const put = (a, b, count, hop) => {
      const x0 = rev ? t.x1 - (b / t.m) * len : t.x0 + (a / t.m) * len;
      const x1 = rev ? t.x1 - (a / t.m) * len : t.x0 + (b / t.m) * len;
      if (count > 0) {
        for (const i of q.open) structs[i] = tables.length;
        q.open = [];
        Z.tables.push(tables.length);
        Z.strings += count;
        const T = { x0, x1, y: t.y, d: t.d, n: count, band: c, col: 0, row: t.row, block: 0 };
        // 같은 구조물 안에서도 여러 스트링이 서로 다른 계산용 테이블에 배정된다.
        // 구조물에 온전히 속한 구간만 도면 개정 시의 회로 대응에 사용한다.
        if (t.m % ps === 0 && b-a===count*ps && !q.cum) T.cadPart=[t.cadIndex,rev?t.m-b:a,b-a];
        if (hop) T.hop = hop;
        tables.push(T);
        strings += count;
      } else if (x1 - x0 > 0.05) q.open.push(structs.push(x0, x1, t.y, t.d, -1) - 1);
    };
    let j = 0;
    let a = 0;
    if (q.hop > 0 && n > 0) {
      // 칸을 건너온 스트링은 케이블이 더 길므로 따로 단다
      put(0, end(0), 1, q.hop);
      hops += 1;
      hopMax = Math.max(hopMax, q.hop);
      q.hop = 0;
      a = end(0);
      j = 1;
    }
    if (n - j < 3) put(a, t.m, n - j);
    else {
      for (; j < n; j += seat) {
        const count = Math.min(seat, n - j);
        put(a, end(j + count - 1), count);
        a = end(j + count - 1);
      }
      put(a, t.m, 0);
    }
    q.cum = (q.cum + t.m) % ps;
  };
  const fresh = () => ({ cum: 0, open: [], hop: 0 });
  // 편집기에서 이어 온 안은 스트링을 다시 끊지 않는다. 한 스트링이 여러 구조물에 걸쳐도 한 회로다.
  let linked = null;
  if (p.inverter.placement === 'array' && arrayMatches(p)) {
    arrayM2 = all.reduce((s, t) => s + (t.x1 - t.x0) * t.pitch, 0);
    linked = D.array.groups.map(({ x, y, strings: rows, channels, numbers, series, leads }, id) => {
      const group = { id, cx: x, cy: y, strings: rows.length, tables: [] };
      for (const line of rows) {
        const [run, i, x0, x1, y, d] = line, { band, row } = all[i], t = tables.length;
        for (let k = 1; k < line.length; k += 5) structs.push(line[k+1], line[k+2], line[k+3], line[k+4], t);
        tables.push({ x0, x1, y, d, n: 1, band, col: 0, row, block: 0 });
        const j = group.tables.length;
        group.tables.push({ t, n: 1, run, leads:leads?.[j], polarity:D.array.polarity, series:series?.[j] ?? D.array.series, ports:D.array.ports, channel:channels?.[j] || 0, source:numbers?.[j] || j+1 });
        zoneOf.get(band).tables.push(t);
        zoneOf.get(band).strings++;
        strings++;
      }
      return group;
    });
  } else for (const list of cellsOf) {
    const nodes = [];
    for (const c of list) {
      const { whole, rest } = cutOrder(cells.get(c), ps);
      for (const one of whole) cut(c, one, fresh());
      if (rest.length) nodes.push({ c, m: rest.reduce((s, q) => s + q.t.m, 0), ways: [rest, ...[[1, 0], [0, 1], [1, 1]].map(([fx, fy]) => cutOrder(cells.get(c), ps, fx, fy).rest)] });
    }
    let q = fresh();
    for (const { c, rest, gap } of walkCells(nodes, ps)) {
      if (q.cum && gap > PLOT_GAP) {
        leftover += q.cum;
        q = fresh();
      } else if (q.cum) q.hop += gap;
      for (const one of rest) cut(c, one, q);
    }
    leftover += q.cum;
  }
  const zones = [...zoneOf.values()].filter((Z) => Z.tables.length);

  // 배선도와 DXF 에 그릴 길의 가운데 선: [x1, y1, x2, y2, 폭]
  const paths = parts.flatMap((P) => corridorLines(P.C.net));

  const tilt = ((Number(p.layout.tilt) || 0) * Math.PI) / 180;
  const kwp = linked ? D.modules * p.module.watt / 1000 : strings * d0.stringKwp;
  const dims = {
    ...d0,
    tableLen: tables.length ? median(tables.map((t) => t.x1 - t.x0)) : medLen,
    tableDepth: medD,
    tableKwp: tables.length ? kwp / tables.length : d0.tableKwp,
    stringSpan: Math.min(medLen, (byTier ? ps : ps / tiers) * D.mu),
    gcr: pitch > 0 ? medD / Math.max(0.2, Math.cos(tilt)) / pitch : d0.gcr,
  };

  const warn = [];
  const target = p.layout.dcMWp * 1000;
  // 설계 조건의 용량과 0.5% 넘게 다르면, 거기서 온 인버터 대수·발전소 수는 이 도면에 맞지 않는 수다(아래 drawingGroups 와 evaluate 에서 도면 용량으로 다시 잡는다)
  // (나눈 단지는 설계 조건이 발전소마다 스트링을 내림해 세므로, 발전소 수보다 적은 차이는 같은 것으로 본다)
  const want = linked ? strings : d0.stringKwp > 0 ? target / d0.stringKwp : strings;
  const slack = Math.max(0.005 * want, p.station.plants > 0 ? p.station.plants - 1 : 0) + 0.01;
  const capOff = target > 0 && Math.abs(strings - want) > slack;
  if (capOff) {
    // 화면은 이 차이를 머리 줄(도면 N / 설계 M)과 도면 안내 줄에 적는다 → 배치도 아래 줄에는 되풀이하지 않는다(code)
    warn.push({ level: 'warn', code: 'drawingCap', text: `도면 배치는 스트링 ${strings.toLocaleString()}개 · ${(kwp / 1000).toFixed(2)} MWp로, 설계 조건의 ${p.layout.dcMWp} MWp와 다릅니다. 배선 물량은 도면 기준입니다. ‘부지 · 어레이’의 ‘설계 조건을 도면에 맞추기’를 누르면 설계 조건이 도면을 따릅니다.` });
  }
  // 도면의 모듈과 설계 조건의 모듈이 같은 것인지: 줄 방향 크기는 폭(세로 설치)이나 길이(가로 설치)와 같아야 하고,
  // 그 직각은 기울인 만큼 줄어 그려졌을 수 있으므로 더 길 때만 다른 것으로 본다(4% 안의 차이는 같은 것으로 본다)
  const mw = Number(p.module.width) || 0;
  const ml = Number(p.module.length) || 0;
  const alike = (along, across) => Math.abs(D.mu - along) <= 0.04 * along && D.mv <= 1.04 * across;
  if (D.kind !== 'table' && mw > 0 && ml > 0 && !alike(mw, ml) && !alike(ml, mw)) {
    warn.push({ level: 'warn', text: `도면에 그려진 모듈(${D.mu.toFixed(3)} × ${D.mv.toFixed(3)} m)이 설계 조건의 모듈(${mw} × ${ml} m)과 크기가 다릅니다. 용량은 설계 조건의 모듈 출력 ${p.module.watt} Wp로 세므로, ‘설계 조건’ 탭의 ‘모듈 고르기’나 모듈 출력·길이·폭을 도면의 모듈에 맞추세요.` });
  }
  const used = plots.list.length - skip.size;
  if (used > 1) {
    warn.push({ level: 'warn', text: `배치가 서로 ${PLOT_GAP} m 넘게 떨어진 ${used}곳에 나뉘어 있습니다. 구역 사이 케이블은 가장 가까운 곳끼리 곧게 이은 길이입니다(실제 도로를 따라가면 더 깁니다). 한 단지가 아니거나 한 파일에 여러 장을 그린 도면이면 ‘부지 · 어레이’에서 쓸 곳만 고르세요.` });
  }
  if (leftover > 0) {
    warn.push({ level: 'warn', text: `스트링(${ps}직렬)을 이루지 못하고 남는 모듈이 ${leftover.toLocaleString()}장 있습니다. 직렬 수가 이 도면의 설계와 같은지 확인하세요.` });
  }

  return {
    poly: rings[0],
    rings, // 구역마다의 부지 경계(큰 것부터)
    apart: rings.length > 1, // 떨어진 구역이 여럿이면 수배전반을 구역에 맞춰 나눈다(apart.js)
    plotOfCell: cellsOf.flatMap((list, k) => list.map((c) => [c, k])), // [칸 번호, 그 칸이 든 구역(rings 와 같은 차례)]
    holes: [],
    bbox,
    area: rings.reduce((s, q) => s + Math.abs(polygonArea(q)), 0),
    dims,
    tables,
    roadsV: [],
    roadsH: [],
    corridors: parts.map((P) => P.C.net), // rings 와 같은 차례
    adjacent,
    nBands: zones.length,
    nBlocks: 1,
    targetTables: tables.length,
    fitTables: tables.length,
    strings,
    drawing: true,
    linked,
    selected: (p.site.drawing.use || []).map(i => D.features[i]),
    rot: Number(D.rot) || 0,
    kwp,
    capOff,
    pitch,
    zones,
    warn,
    siteExtra: {
      drawing: {
        id: D.id,
        name: String(D.name || ''),
        tables: N,
        modules: all.reduce((s, t) => s + t.m, 0),
        strings,
        perString: ps,
        series:linked?[...new Set(linked.flatMap(g=>g.tables.map(t=>t.series)))].sort((a,b)=>a-b):null,
        leftover,
        hops,
        hopMax,
        stray: Math.max(0, Math.round(Number(D.stray) || 0)),
        rot: Number(D.rot) || 0,
        pitch,
        depth: medD,
        len: medLen,
        cells: zones.length,
        apart: rings.length > 1,
        pathM: parts.reduce((s, P) => s + P.C.length, 0),
        plots: plots.list.map((g, k) => ({ modules: g.modules, w: g.x1 - g.x0, h: g.y1 - g.y0, x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2, on: !skip.has(k) })),
        kwp,
        capOff,
        arrayM2,
        setback: sb,
        unit: String(D.unit || 'm'),
        suggest: Math.max(0, Math.round(Number(D.suggest) || 0)),
        common: Math.max(0, Math.round(Number(D.common) || 0)),
        // 직렬 수로 딱 떨어지는 구조물의 몫(모듈 수 기준): 지금 직렬 수, 도면이 가리키는 직렬 수(suggest)
        fit: shareOf(all, ps),
        fitSuggest: shareOf(all, Math.round(Number(D.suggest) || 0)),
        kind: D.kind === 'table' ? 'table' : 'module',
      },
      rings,
      structs,
      paths,
      underlay: Array.isArray(D.lines) ? D.lines : [],
      features: D.features || [],
    },
  };
}

/**
 * 구조물 목록을 스트링 수가 같은(차이 1 이하) g 묶음으로 나눈다: 차지한 땅의 긴 쪽을 따라 반으로 가르기를 되풀이한다.
 * 땅이 비스듬하거나 세모꼴이어도 묶음이 저마다 뭉친 덩어리가 된다.
 * @param items {{ t: number, n: number }[]} 구조물 번호와 거기서 가져갈 스트링 수
 */
function splitEven(items, tables, g, out) {
  if (g <= 1) {
    out.push(items);
    return;
  }
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let total = 0;
  for (const q of items) {
    const T = tables[q.t];
    if (T.x0 < x0) x0 = T.x0;
    if (T.x1 > x1) x1 = T.x1;
    if (T.y < y0) y0 = T.y;
    if (T.y > y1) y1 = T.y;
    total += q.n;
  }
  const cx = (q) => (tables[q.t].x0 + tables[q.t].x1) / 2;
  const list = [...items];
  if (x1 - x0 >= y1 - y0) list.sort((a, b) => cx(a) - cx(b) || tables[a.t].y - tables[b.t].y);
  else list.sort((a, b) => tables[a.t].y - tables[b.t].y || cx(a) - cx(b));
  const half = g >> 1;
  let need = Math.round((total * half) / g);
  const low = [];
  const high = [];
  for (const q of list) {
    const take = Math.min(need, q.n);
    if (take > 0) low.push({ t: q.t, n: take });
    if (q.n > take) high.push({ t: q.t, n: q.n - take });
    need -= take;
  }
  splitEven(low, tables, half, out);
  splitEven(high, tables, g - half, out);
}

/**
 * 도면 배치의 스트링을 현장 기기(인버터·접속반) 단위로 묶는다.
 * 기기는 길을 건너지 않게 칸마다 나눠 단다. 기기 두어 대 몫이 안 되는 작은 칸은 가장 길게 맞닿은 옆 칸과 함께 다룬다.
 * 대수가 정해져 있으면 가장 많이 맡는 기기의 스트링 수가 가장 적어지게 칸에 나누고, 아니면 기기 한 대의 몫(K0)을 넘지 않게 칸마다 올림한다.
 * 단위 발전소로 나눈 단지는 발전소마다 크기가 같아야 하므로 칸을 따지지 않고 고르게 나눈다.
 * @param K0 기기 1대에 물리는 스트링 수(대수를 따로 정하지 않았을 때)
 */
export function drawingGroups(p, layout, K0) {
  const { tables } = layout;
  if (layout.linked) {
    const groups = layout.linked, tableGroup = new Int32Array(tables.length);
    for (const g of groups) for (const { t } of g.tables) tableGroup[t] = g.id;
    return { K: Math.max(...groups.map(g => g.strings)), stripW: 1, groups, tableGroup };
  }
  const total = layout.strings;
  const plants = p.station.plants > 0 ? p.station.plants : 0;
  let fixed = p.inverter.type === 'central' ? 0 : Math.round(Number(p.inverter.count) || 0);
  if (fixed > 0 && layout.capOff) {
    // 설계 조건과 같은 규칙(모듈 용량을 넘지 않는 최대 대수, 나눈 단지는 발전소마다)으로 도면 용량에서 다시 센다
    const n = plants || 1;
    fixed = n * Math.max(1, Math.floor(layout.kwp / n / Math.max(0.1, p.inverter.ratedKw) + 1e-9));
  }
  const nFixed = fixed > 0 ? Math.max(1, Math.min(fixed, total || 1)) : 0;
  const K = nFixed ? Math.max(1, Math.ceil(total / nFixed)) : Math.max(1, K0);
  const itemsOf = (list) => list.flatMap((Z) => Z.tables.map((t) => ({ t, n: tables[t].n })));
  const parts = [];
  if(total>0&&p.station.sections){
    const all=itemsOf(layout.zones);
    let i=0;
    for(const b of p.station.sections){
      const zone=[];
      let left=b.strings;
      while(left>0 && i<all.length){
        const a=all[i],take=Math.min(left,a.n);
        zone.push({t:a.t,n:take});left-=take;a.n-=take;
        if(!a.n)i++;
      }
      if(left)throw Error('도면의 스트링 수와 발전소 분할 불일치');
      splitEven(zone,tables,b.devices,parts);
    }
  } else if (total > 0 && plants) {
    const g = nFixed || Math.max(1, Math.ceil(total / K));
    if (g % plants === 0) {
      const each = [];
      splitEven(itemsOf(layout.zones), tables, plants, each);
      for (const one of each) splitEven(one, tables, g / plants, parts);
    } else splitEven(itemsOf(layout.zones), tables, g, parts);
  } else if (total > 0) {
    const areas = mergeZones(layout, 2.5 * K, nFixed || Infinity);
    const g = areas.map((A) => (nFixed ? 1 : Math.max(1, Math.ceil(A.strings / K))));
    if (nFixed) {
      for (let left = nFixed - areas.length; left > 0; left--) {
        let worst = 0;
        for (let i = 1; i < areas.length; i++) if (areas[i].strings / g[i] > areas[worst].strings / g[worst]) worst = i;
        g[worst] += 1;
      }
    }
    areas.forEach((A, i) => splitEven(itemsOf(A.zones), tables, Math.min(g[i], A.strings), parts));
  }

  // 변경 전 스트링이 물린 기기를 유지한다. 등록 도면과 규격, 전체 배정이 일치할 때만 사용한다.
  const saved=p.site.drawing?.revisionGroups;
  if(saved&&saved.id===p.site.drawing.id&&saved.series===p.table.modulesPerString&&
     !plants&&!p.site.drawing.skip?.length&&saved.watt===p.module.watt&&saved.kw===p.inverter.ratedKw&&
     nFixed&&Array.isArray(saved.counts)&&saved.counts.length===nFixed&&
     saved.counts.every(list=>Array.isArray(list)&&list.length>0&&list.length<=total)){
    const check=new Int32Array(tables.length);
    const restored=saved.counts.map(list=>list.map(pair=>{
      const [t,n]=Array.isArray(pair)?pair:[];
      if(!Number.isSafeInteger(t)||!tables[t]||!Number.isSafeInteger(n)||n<=0||n>tables[t].n)
        throw Error('도면 개정 회로 정보 확인');
      check[t]+=n;
      return {t,n};
    }));
    if(!tables.every((t,i)=>t.n===check[i]))throw Error('도면 개정 회로 수 확인');
    parts.splice(0,parts.length,...restored);
  }
  const groups = [];
  const tableGroup = new Int32Array(tables.length).fill(-1);
  for (const list of parts) {
    const grp = { id: groups.length, strings: 0, tables: list, cx: 0, cy: 0 };
    for (const { t, n } of list) {
      const T = tables[t];
      grp.strings += n;
      grp.cx += ((T.x0 + T.x1) / 2) * n;
      grp.cy += T.y * n;
      if (tableGroup[t] < 0 || n * 2 > T.n) tableGroup[t] = grp.id;
    }
    if (!grp.strings) continue;
    grp.cx /= grp.strings;
    grp.cy /= grp.strings;
    groups.push(grp);
  }
  // 길을 건너 스트링을 나누지 않으므로, 떨어진 칸이 많은데 대수가 모자라면 한 대에 몰린다
  const warn = [];
  const most = groups.reduce((m, g) => Math.max(m, g.strings), 0);
  const ratio = (most * layout.dims.stringKwp) / Math.max(0.1, Number(p.inverter.ratedKw) || 0);
  if (p.inverter.type !== 'central' && ratio > DCAC_WARN) {
    warn.push({ level: 'warn', text: `인버터 한 대에 스트링이 최대 ${most.toLocaleString()}개(DC/AC ${ratio.toFixed(2)})까지 몰립니다. 스트링을 길 건너 인버터에 나눠 물리지 않아 떨어진 칸마다 인버터가 한 대씩은 들어가기 때문입니다. ‘설계 조건’ 탭의 ‘인버터 대수’를 늘리거나 쓸 구역을 줄이세요.` });
  }
  return { K, stripW: 1, groups, tableGroup, warn };
}

/**
 * 작은 칸을 옆 칸과 묶는다: 스트링이 min 개가 안 되는 칸을 가장 길게 맞닿은 칸에 붙이고, 그래도 max 곳을 넘으면 가까운 것끼리 더 묶는다.
 * 맞닿은 칸이 없는(멀리 떨어진) 칸은 작아도 따로 둔다.
 */
function mergeZones(layout, min, max) {
  let list = layout.zones.map((Z) => {
    let sx = 0;
    let sy = 0;
    for (const t of Z.tables) {
      sx += ((layout.tables[t].x0 + layout.tables[t].x1) / 2) * layout.tables[t].n;
      sy += layout.tables[t].y * layout.tables[t].n;
    }
    return { zones: [Z], strings: Z.strings, sx, sy };
  });
  const join = (A, B) => {
    A.zones.push(...B.zones);
    A.strings += B.strings;
    A.sx += B.sx;
    A.sy += B.sy;
    list = list.filter((q) => q !== B);
  };
  const done = new Set();
  for (;;) {
    const small = list.filter((A) => A.strings < min && !done.has(A)).sort((a, b) => a.strings - b.strings)[0];
    if (!small) break;
    const mine = new Set(small.zones.map((Z) => Z.cell));
    let best = null;
    let long = 0;
    for (const B of list) {
      if (B === small) continue;
      const len = B.zones.reduce((s, Z) => s + layout.adjacent.reduce((q, e) => q + ((mine.has(e.a) && e.b === Z.cell) || (mine.has(e.b) && e.a === Z.cell) ? e.len : 0), 0), 0);
      if (len > long) {
        long = len;
        best = B;
      }
    }
    if (best) join(best, small);
    else done.add(small);
  }
  while (list.length > max) {
    const small = list.reduce((a, b) => (b.strings < a.strings ? b : a));
    const gap = (B) => Math.hypot(B.sx / B.strings - small.sx / small.strings, B.sy / B.strings - small.sy / small.strings);
    join(list.filter((B) => B !== small).reduce((a, b) => (gap(b) < gap(a) ? b : a)), small);
  }
  return list;
}
