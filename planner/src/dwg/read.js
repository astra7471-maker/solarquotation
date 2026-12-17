// 도면(DWG · DXF) → 배선 계산이 쓰는 도면 배치(engine/drawing.js 의 registerDrawing 에 넣는 것).
//
// 도면 해석과 "모듈 → 구조물 → 줄" 정리는 「태양광 어레이 그리기」의 것을 그대로 쓴다(model.js · arrays.js).
// 여기서는 그 결과를 줄 방향이 가로(x)가 되게 돌려, 구조물마다 [양 끝 x0·x1, 가운데 y, 남북 폭, 모듈 수]로 적는다.
// 같은 어레이를 전체 배치도와 확대도에 또 그린 도면이면 한 벌만 남긴 배치를 함께 준다(견적기와 같은 판단: same.js).
// 화면(DOM)을 쓰지 않으므로 시험에서도 그대로 돌린다.

import { expandTables, guessTableGrid, looksLikeModule, normalize, pickModuleClass, rectClasses, rectOfPath } from './model.js';
import { ARRAY_DEFAULTS, buildField, orientationGroups, suggestPerString } from './arrays.js';
import { oneOfEach, sheetFrames } from './same.js';
import { drawingToCad, PLOT_GAP } from '../engine/drawing.js';

/** 구조물로 묶는 기준: 어레이 그리기의 기본값 그대로(붙어 있다고 보는 틈 0.12 m · 줄을 끊는 틈 2.5 m) */
export const READ_OPTS = { gapTol: ARRAY_DEFAULTS.gapTol, rowBreak: ARRAY_DEFAULTS.rowBreak, rowJump: 0, rowAxis: 'auto' };
/** 다른 크기의 사각형 묶음을 같은 모듈로 보는 크기 차이: 긴 변은 경사가 다르면 평면에서 짧아지므로 넉넉히, 짧은 변은 좁게 본다(견적기와 같은 값) */
const LONG_TOL = 0.15;
const SHORT_TOL = 0.06;
/** 이보다 적은 모듈의 무리는 범례나 상세도로 본다 (장) */
const FEW = 4;
/** 배선도 바탕에 깔 도면 선의 한도(선분 수). 넘으면 큰 도형부터 담는다 */
export const UNDERLAY_SEGMENTS = 5000;

// 이름은 후보를 찾을 때만 본다. 글자 표기는 삽입점 한 곳이며, 번호 범위를 대수로 늘리지 않는다.
export function drawingFeatures(drawing, others, turn, x0, y0, width, height) {
  const layer = i => drawing.layers[i]?.name || '';
  const kind = s => /인버터|(?:^|[^A-Z])INV(?:ERTER)?(?![A-Z])/i.test(s) ? 'inv'
    : /수배전반|전기실|변압기|(?:^|[^A-Z])(?:SWGR|SWITCHGEAR|STATION|TRANSFORMER|TR)(?![A-Z])/i.test(s) ? 'station' : '';
  const features = [], seen = new Set();
  const point = (k, x, y, source) => {
    if (!k) return;
    const [a, b] = turn(x, y), p = [r2(a - x0), r2(b - y0)];
    if (!p.every(Number.isFinite) || p[0] < -PLOT_GAP || p[0] > width + PLOT_GAP || p[1] < -PLOT_GAP || p[1] > height + PLOT_GAP) return;
    const key = k + p.join(',');
    if (!seen.has(key)) features.push({ kind: k, p, source });
    seen.add(key);
  };
  for (const t of drawing.inserts || []) {
    const k = kind(drawing.blocks[t.n]?.name) || kind(layer(t.l));
    if (k) point(k, t.m[4], t.m[5], 'block');
  }
  for (const path of others) {
    const k = kind(layer(path.l));
    const rect = k && !path.b && rectOfPath(path.p, path.z);
    if (rect) point(k, rect.cx, rect.cy, 'rect');
  }
  for (const t of drawing.texts || []) {
    const k = kind(t.s);
    // 인버터 층의 TR 번호는 그 인버터가 속한 변압기일 수 있다.
    if (k === 'station' && kind(layer(t.l)) === 'inv') continue;
    point(k, t.x, t.y, 'text');
  }
  return features;
}

const r2 = (v) => Math.round(v * 100) / 100;

export function hashOf(text) {
  // FNV-1a 32비트 두 벌(앞에서부터 · 뒤에서부터). 같은 도면을 다시 열었는지 가리는 표시로만 쓴다
  let a = 0x811c9dc5;
  let b = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - i), 0x01000193);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export const mostCommon = (list) => {
  const freq = new Map();
  for (const v of list) freq.set(v, (freq.get(v) || 0) + 1);
  let best = 0;
  let top = -1;
  for (const [v, n] of freq) {
    if (n > top || (n === top && v > best)) {
      best = v;
      top = n;
    }
  }
  return best;
};

/**
 * 배치에 넣을 모듈 묶음들: 고른 묶음에, 크기가 조금 다른 모듈 묶음(경사나 모듈이 다른 구조물)에서 같은 자리에 겹쳐 그려지지 않은 것을 더한다.
 * @returns {{ sets: { cls: object, items: object[] }[], other: number }} other 는 모듈 꼴이지만 크기가 뚜렷이 달라 넣지 않은 사각형의 수
 */
function moduleSets(classes, base) {
  const cell = base.short;
  const taken = new Map();
  const put = (m) => {
    const k = `${Math.floor(m.cx / cell)}:${Math.floor(m.cy / cell)}`;
    if (taken.has(k)) taken.get(k).push(m);
    else taken.set(k, [m]);
  };
  const near = (m) => {
    const gx = Math.floor(m.cx / cell);
    const gy = Math.floor(m.cy / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const q of taken.get(`${gx + dx}:${gy + dy}`) || []) if (Math.abs(q.cx - m.cx) < 0.4 * cell && Math.abs(q.cy - m.cy) < 0.4 * cell) return true;
      }
    }
    return false;
  };
  base.items.forEach(put);
  const sets = [{ cls: base, items: base.items }];
  let other = 0;
  for (const c of classes) {
    if (c === base || c.count < 8 || !looksLikeModule(c.long, c.short)) continue;
    if (Math.abs(c.long / base.long - 1) > LONG_TOL || Math.abs(c.short / base.short - 1) > SHORT_TOL) {
      other += c.count;
      continue;
    }
    const fresh = c.items.filter((m) => !near(m));
    if (fresh.length < 8) continue;
    fresh.forEach(put);
    sets.push({ cls: c, items: fresh });
  }
  return { sets, other };
}

/**
 * 묶어 둔 구조물을 F 의 줄 방향이 가로가 되게 놓는다. 방향이 다른 무리는 자리는 그대로 두고 가로로 곧게 놓는다(직각으로 놓인 것은 길이와 폭을 바꾼다).
 * @returns 구조물마다 { x0·x1 양 끝, y 가운데, d 남북 폭, m 모듈 수, tiers 단 수, askew 비스듬히 놓인 것인지, of 무리 번호, px·py 곧게 놓기 전의 가운데 }.
 *          차례는 F 가 무엇이든 같다
 */
export function tablesAlong(fields, F, sources = null) {
  const ca = Math.cos(F.alpha);
  const sa = Math.sin(F.alpha);
  const list = [];
  fields.forEach(({ f }, of) => {
    let turn = f.alpha - F.alpha;
    while (turn > Math.PI / 2) turn -= Math.PI;
    while (turn <= -Math.PI / 2) turn += Math.PI;
    const deg = Math.abs((turn * 180) / Math.PI);
    const swap = deg > 45;
    const askew = (swap ? 90 - deg : deg) > 3;
    const cf = Math.cos(f.alpha);
    const sf = Math.sin(f.alpha);
    // 그 무리의 줄 방향 좌표 → 도면 좌표 → 기준 방향 좌표
    const place = (u, v) => {
      const x = u * cf - v * sf;
      const y = u * sf + v * cf;
      return [x * ca + y * sa, -x * sa + y * ca];
    };
    for (const seg of f.segments) {
      const mid = (seg.u0 + seg.u1) / 2;
      const [cx, cy] = place(mid, seg.vc); // 줄 조각의 가운데는 제자리에 두고, 그 안의 구조물은 한 줄에 놓는다
      for (const T of seg.tables) {
        if (sources) sources.push(T);
        const du = (T.u0 + T.u1) / 2 - mid;
        const dv = T.vc - seg.vc;
        const s = turn > 0 ? 1 : -1;
        const x = swap ? cx - s * dv : cx + du;
        const y = swap ? cy + s * du : cy + dv;
        const w = swap ? T.v1 - T.v0 : T.u1 - T.u0;
        const h = swap ? T.u1 - T.u0 : T.v1 - T.v0;
        const [px, py] = place((T.u0 + T.u1) / 2, T.vc);
        list.push({ x0: x - w / 2, x1: x + w / 2, y, d: h, m: T.count, tiers: swap ? T.cols.length : T.tiers.length, askew, of, px, py });
      }
    }
  });
  return list;
}

/** 또 그린 어레이를 찾는 쪽(same.js)이 받는 모양 */
const forSame = (q) => ({ x0: q.x0, y: q.y, len: q.x1 - q.x0, depth: q.d, n: q.m, px: q.px, py: q.py });

/**
 * 도면 배치 한 건을 적는다: 배치의 왼쪽 아래를 원점으로 옮기고, 어레이 둘레의 선만 바탕으로 남긴다.
 * @param list 구조물 [{ x0, x1, y, d, m }]
 * @param paths 도면의 다른 선 [{ p: [x, y, …], z: 닫힌 도형인지 }]. 구조물과 같은 좌표(줄이 가로, m)
 * @param base {{ name, mu, mv, tiers, alpha, rot, scale, unit, stray, kind, at(x, y): number[] }} at 은 이 좌표를 도면 좌표로 되돌린다
 * @returns {{ data: object, dropped: number, width: number, height: number }} dropped 는 한도를 넘어 바탕에 담지 못한 선의 수
 */
export function compose(list, paths, base) {
  let U0 = Infinity;
  let V0 = Infinity;
  let U1 = -Infinity;
  let V1 = -Infinity;
  for (const q of list) {
    if (q.x0 < U0) U0 = q.x0;
    if (q.y - q.d / 2 < V0) V0 = q.y - q.d / 2;
    if (q.x1 > U1) U1 = q.x1;
    if (q.y + q.d / 2 > V1) V1 = q.y + q.d / 2;
  }
  const t = [];
  for (const q of [...list].sort((a, b) => a.y - b.y || a.x0 - b.x0)) t.push(r2(q.x0 - U0), r2(q.x1 - U0), r2(q.y - V0), r2(q.d), q.m);
  const counts = list.map((q) => q.m);

  // 배선도 바탕: 어레이에서 먼 것(표제란 따위)은 빼고, 한도 안에서 큰 것부터 담는다
  const near = 0.5 * Math.max(U1 - U0, V1 - V0) + 100;
  const cand = [];
  for (const { p, z, road } of paths) {
    const q = [];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i + 1 < p.length; i += 2) {
      const x = p[i] - U0;
      const y = p[i + 1] - V0;
      q.push(r2(x), r2(y));
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (z && q.length >= 6) q.push(q[0], q[1]);
    const ext = Math.max(x1 - x0, y1 - y0);
    if (ext < 1) continue;
    if (x1 < -near || y1 < -near || x0 > U1 - U0 + near || y0 > V1 - V0 + near) continue;
    cand.push({ q, ext, road });
  }
  cand.sort((a, b) => b.ext - a.ext);
  const lines = [];
  const features = base.getFeatures?.(U0, V0, U1 - U0, V1 - V0) || [];
  let segs = 0;
  let dropped = 0;
  for (const c of cand) {
    const n = c.q.length / 2 - 1;
    if (segs + n > UNDERLAY_SEGMENTS) {
      dropped += 1;
      continue;
    }
    segs += n;
    lines.push(c.q);
    if (c.road) features.push({ kind: 'road', p: c.q, source: 'line' });
  }

  return {
    data: {
      id: `d${list.length}-${hashOf(JSON.stringify([t, r2(base.alpha * 1000), r2(base.mu), r2(base.mv)]))}` + (features.length ? '-' + hashOf(JSON.stringify(features)) : ''),
      features,
      name: base.name,
      t,
      mu: Math.round(base.mu * 1000) / 1000,
      mv: Math.round(base.mv * 1000) / 1000,
      tiers: base.tiers,
      rot: base.rot,
      // 계산 좌표 (0, 0) 이 도면에서 어디인지와 도면 단위 1 의 길이(m): 결과를 도면 좌표로 되돌릴 때 쓴다
      org: base.at(U0, V0),
      scale: base.scale,
      unit: base.unit,
      modules: counts.reduce((s, n) => s + n, 0),
      stray: base.stray,
      suggest: suggestPerString(counts),
      common: mostCommon(counts),
      kind: base.kind,
      one: 1, // 같은 어레이를 또 그린 부분이 있는지 보고 정한 배치(다시 열 때 또 묻지 않는다)
      lines,
    },
    dropped,
    width: U1 - U0,
    height: V1 - V0,
  };
}

/**
 * @param core {{ read_drawing(bytes: Uint8Array, options: string): string }} 도면 해석기
 * @param bytes 도면 파일의 내용
 * @param name 파일 이름(화면에 보여 줄 때만 쓴다)
 * @param opts {{ tiers?: number, cols?: number }} 구조물 외곽만 그려진 도면에서 구조물 한 대의 단·열 수. 없으면 크기로 어림한다
 * @returns {{ data: object, info: object, copies: object | null }} data 는 도면 배치, info 는 읽은 내용의 요약. 읽지 못하면 까닭을 적은 Error 를 던진다.
 *   copies 는 같은 어레이를 또 그린 도면일 때 { sure, places: 뺀 구역 수, one, all } (one 은 한 벌만, all 은 모두 쓴 { data, info }), 아니면 null.
 *   또 그린 것이 틀림없으면(sure) data·info 는 한 벌만 쓴 것이다
 */
export function readLayout(core, bytes, name, opts = {}) {
  const drawing = JSON.parse(core.read_drawing(bytes, ''));
  const classes = rectClasses(drawing);
  const pick = pickModuleClass(classes, drawing.units);
  if (!pick) throw new Error('모듈(또는 구조물)로 볼 만한 같은 크기의 사각형을 찾지 못했습니다. 모듈이 그려진 배치도인지 확인하세요.');
  const model = normalize(drawing, pick.unit, classes);
  const cls = pick.cls;
  let grid = null;
  let picked;
  if (pick.kind === 'table') {
    // 구조물 외곽만 그려진 도면: 구조물을 단 × 열 모듈로 나눠 센다
    grid = guessTableGrid(cls.long, cls.short);
    if (opts.tiers > 0) grid.tiers = Math.max(1, Math.round(opts.tiers));
    if (opts.cols > 0) grid.cols = Math.max(1, Math.round(opts.cols));
    picked = { sets: [{ cls, items: expandTables(cls.items, grid.tiers, grid.cols) }], other: 0 };
  } else picked = moduleSets(classes, cls);

  // 모듈 묶음마다, 방향마다 구조물로 묶는다
  const fields = [];
  let stray = 0;
  for (const { items } of picked.sets) {
    const og = orientationGroups(items);
    stray += og.stray || 0;
    for (const g of og.groups) {
      const f = g.ids.length >= FEW ? buildField(items, g.ids, g.ang, READ_OPTS) : null;
      if (f && f.tables.length) fields.push({ f, modules: g.ids.length });
      else stray += g.ids.length;
    }
  }
  if (!fields.length) throw new Error('도면의 모듈을 구조물로 묶지 못했습니다.');
  fields.sort((a, b) => b.modules - a.modules);

  // 바탕에 깔 선: 모듈 사각형이 아닌 도면의 선
  const others = drawing.paths.filter((path) => {
    const p = path.p;
    if (!p || p.length < 4) return false;
    if (p.length > 18) return true;
    const rc = rectOfPath(p, path.z);
    return !(rc && picked.sets.some((s) => s.cls.source === 'path' && Math.abs(rc.long - s.cls.long) <= 0.03 * s.cls.long && Math.abs(rc.short - s.cls.short) <= 0.03 * s.cls.short));
  });
  const turner = ({ alpha }) => {
    const ca = Math.cos(alpha);
    const sa = Math.sin(alpha);
    return (x, y) => [x * ca + y * sa, -x * sa + y * ca];
  };
  /** F 의 줄 방향이 가로가 되게 놓은 구조물 목록 → { data, info } */
  const result = (list, F) => {
    const turn = turner(F);
    const ca = Math.cos(F.alpha);
    const sa = Math.sin(F.alpha);
    const paths = underlayPaths(drawing, others, turn);
    const { data, dropped, width, height } = compose(list, paths, {
      name: String(name || '').slice(0, 120),
      mu: F.mu,
      mv: F.mv,
      tiers: mostCommon(list.map((q) => q.tiers)),
      alpha: F.alpha,
      rot: Math.round(((F.alpha * 180) / Math.PI) * 1000) / 1000,
      scale: model.scale,
      unit: model.unit,
      stray,
      kind: pick.kind,
      getFeatures: (...args) => drawingFeatures(drawing, others, turn, ...args),
      at: (x, y) => [model.origin[0] + (x * ca - y * sa) / model.scale, model.origin[1] + (x * sa + y * ca) / model.scale],
    });
    return {
      data,
      info: {
        format: String(drawing.format || '').toUpperCase(),
        version: String(drawing.version || ''),
        shapes: drawing.paths.length,
        kind: pick.kind,
        grid,
        sizes: picked.sets.length, // 함께 넣은 모듈 묶음 수(크기가 조금 다른 모듈)
        other: picked.other,
        skewed: list.reduce((s, q) => s + (q.askew ? 1 : 0), 0),
        truncated: !!drawing.truncated,
        xrefs: (drawing.xrefs || []).length,
        tables: list.length,
        modules: data.modules,
        stray: data.stray,
        underlay: data.lines.length,
        underlayDropped: dropped,
        width,
        height,
      },
    };
  };

  const main = fields[0].f; // 모듈이 가장 많은 방향: 이 방향이 가로가 되게 돌린다
  const list = tablesAlong(fields, main);
  const all = result(list, main);
  const once = oneOfEach(list.map(forSame), sheetFrames(drawing, turner(main)));
  if (!once) return { ...all, copies: null };
  // 확대도를 돌려 그린 도면에서는 남긴 한 벌의 방향이 다를 수 있다: 남은 구조물에서 모듈이 가장 많은 방향으로 다시 놓는다
  const per = fields.map(() => 0);
  list.forEach((q, i) => {
    if (once.keep[i]) per[q.of] += q.m;
  });
  const k = per.indexOf(Math.max(...per));
  const one = result((k ? tablesAlong(fields, fields[k].f) : list).filter((_, i) => once.keep[i]), fields[k].f);
  return { ...(once.sure ? one : all), copies: { sure: once.sure, places: once.places, one, all } };
}

/**
 * 프로젝트에 저장돼 있던 도면 배치에 같은 어레이가 또 그려져 있는지 본다(도면 파일이 없어도 된다. 시트 테두리는 저장하지 않으므로 구조물의 자리만으로 찾는다).
 * @returns {{ sure: boolean, places: number, one: { data: object }, all: { data: object } } | null}
 */
export function copiesIn(data) {
  const list = [];
  for (let i = 0; i < data.t.length; i += 5) {
    const [x0, x1, y, d, m] = data.t.slice(i, i + 5);
    list.push({ x0, x1, y, d, m });
  }
  const once = oneOfEach(list.map(forSame));
  if (!once) return null;
  const base = { ...data, alpha: ((Number(data.rot) || 0) * Math.PI) / 180, at: (x, y) => drawingToCad(data, x, y) };
  // 저장된 전체 배치에서 한 벌만 다시 남길 때도 후보를 새 원점으로 옮긴다.
  const features = data.features || [], roads = new Set(features.filter(f => f.kind === 'road').map(f => f.p.join()));
  base.getFeatures = (x, y, w, h) => features.filter(f => f.kind !== 'road')
    .map(f => ({ ...f, p: [r2(f.p[0] - x), r2(f.p[1] - y)] }))
    .filter(({ p }) => p[0] >= -PLOT_GAP && p[0] <= w + PLOT_GAP && p[1] >= -PLOT_GAP && p[1] <= h + PLOT_GAP);
  const { data: one } = compose(list.filter((_, i) => once.keep[i]), (data.lines || []).map((p) => ({ p, z: false, road: roads.has(p.join()) })), base);
  return { sure: once.sure, places: once.places, one: { data: one }, all: { data } };
}

export function underlayPaths(drawing, others, turn) {
  return others.map((path) => {
    const p = [];
    for (let i = 0; i + 1 < path.p.length; i += 2) p.push(...turn(path.p[i], path.p[i + 1]));
    const road = /도로|농로|진입로|(?:^|[^A-Z])(?:ROAD|ROADWAY|ACCESS_RD)(?![A-Z])/i.test(drawing.layers[path.l]?.name || '');
    return { p, z: path.z, road };
  });
}
