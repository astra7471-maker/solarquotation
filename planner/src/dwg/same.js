// 한 도면에 같은 어레이가 여러 번 그려져 있을 때(전체 배치도 + 부분 확대 시트 + 작업하다 남긴 사본) 한 벌만 고른다.
// 그대로 다 세면 용량이 2~3배가 되므로, 도면을 여는 순간 알아내야 한다.
//
// 구조물을 떨어진 구역(40 m)으로 묶고, 작은 구역을 큰 구역에 돌리고 밀어 맞대어 본다(fit). 다음 가운데 하나면 또 그린 도면으로 본다(sure).
//   가) 서로 겹치지 않는 둘 이상의 작은 구역이 저마다 큰 구역의 ‘한 자리에만’ 그대로 들어맞는다
//   나) 작은 구역들이 큰 구역을 겹치지 않고 빈틈없이 덮는다
// 반듯한 필지를 되풀이한 단지도 작은 필지가 큰 필지에 들어맞으므로, 반듯한(줄 × 칸이 꽉 찬) 구역과 서로 똑같은 구역은 증거로 치지 않는다.
// 시트 테두리(가로세로 비가 A 계열인 큰 네모)가 있으면 같은 시트 안의 구역끼리는 또 그린 것으로 보지 않는다.
// 증거 없이 똑같은 구역만 둘~넷 있을 때는 고르지 않고 알리기만 한다(sure: false).

const ZONE_GAP = 40; // 이보다 멀면 다른 구역 (m). 배선 계획이 구역을 나누는 거리와 같다
const SIDE_GAP = 12; // 이 안에 이웃 구조물이 없으면 그쪽이 트인 것으로 본다 (m)
const TOL = 0.5; // 맞댄 구조물 가운데끼리의 거리 (m)
const SIZE_TOL = 0.6; // 같은 구조물로 보는 길이·폭 차이 (m): 조금 돌아간 무리는 폭이 다르게 읽힌다
const FIT = 0.9; // 맞댔을 때 겹치는 모듈의 몫
const EXACT = 0.95; // 증거로 치는 부분 시트가 겹치는 몫
const EQUAL = 0.97; // 모듈 수의 비가 이보다 크면 같은 크기로 본다
const PART = 0.85; // 부분 시트로 치는 크기의 한도(큰 구역의 몫)
const FULL = 0.97; // 나)에서 덮어야 하는 몫
const EVIDENCE = 6; // 가)에서 밀면 어긋나는 구조물 수의 합
const MAX_ZONES = 80;
const MAX_WORK = 6e6; // 맞대기에 쓰는 조회 수의 한도(넘으면 판단하지 않는다). 1초 남짓
const SPOTS = 8; // 맞는 자리가 여럿일 때 남겨 두는 수

/** 구조물의 가운데. px·py 는 줄을 곧게 펴기 전의 자리(있으면 그것이 정확하다) */
const midX = (q) => (q.px === undefined ? q.x0 + q.len / 2 : q.px);
const midY = (q) => (q.py === undefined ? q.y : q.py);
const near = (a, b) =>
  a.n === b.n &&
  Math.abs(Math.max(a.len, a.depth) - Math.max(b.len, b.depth)) <= SIZE_TOL &&
  Math.abs(Math.min(a.len, a.depth) - Math.min(b.len, b.depth)) <= SIZE_TOL;
const cellKey = (gx, gy) => gx * 2097152 + gy;
const push = (map, key, v) => {
  const list = map.get(key);
  if (list) list.push(v);
  else map.set(key, [v]);
};
const sum = (list, of) => list.reduce((s, q, i) => s + of(q, i), 0);

/**
 * 시트 테두리로 볼 네모: 도면 축에 나란하고 가로세로 비가 A 계열(1.414, 안쪽 테두리까지 1.38~1.46)인 것.
 * 이어진 선 하나로 그린 것과 가로선 둘·세로선 둘로 그린 것을 모두 찾는다. 네 꼭짓점을 turn 으로 바꿔 돌려준다.
 */
export function sheetFrames(drawing, turn = (x, y) => [x, y]) {
  const hidden = new Set();
  (drawing.layers || []).forEach((l, i) => {
    if (l.off || l.frozen) hidden.add(i);
  });
  const E = 0.05;
  const found = new Map();
  const add = (x0, y0, x1, y1) => {
    const r = (x1 - x0) / (y1 - y0);
    if (x1 - x0 >= 40 && r >= 1.38 && r <= 1.46) found.set([x0, y0, x1, y1].map((v) => Math.round(v * 2)).join(), [x0, y0, x1, y1]);
  };
  const rows = new Map(); // 긴 가로선: 왼쪽 끝의 x(0.5 m 칸) → [x0, x1, y]
  const sides = new Map(); // 긴 세로선: x(0.5 m 칸) → [y0, y1, x]
  for (const path of drawing.paths || []) {
    const p = path.p;
    const n = p.length;
    if (path.k === 6 || hidden.has(path.l) || n < 4 || n > 40) continue;
    if (n >= 8 && (path.z || Math.hypot(p[0] - p[n - 2], p[1] - p[n - 1]) < E)) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < n; i += 2) {
        b[0] = Math.min(b[0], p[i]);
        b[1] = Math.min(b[1], p[i + 1]);
        b[2] = Math.max(b[2], p[i]);
        b[3] = Math.max(b[3], p[i + 1]);
      }
      let ok = true;
      for (let i = 0; ok && i < n; i += 2) ok = Math.min(p[i] - b[0], b[2] - p[i]) < E && Math.min(p[i + 1] - b[1], b[3] - p[i + 1]) < E;
      if (ok) {
        add(...b);
        continue;
      }
    }
    for (let i = 0; i + 3 < n; i += 2) {
      const dx = Math.abs(p[i + 2] - p[i]);
      const dy = Math.abs(p[i + 3] - p[i + 1]);
      if (dy < E && dx >= 40) push(rows, Math.round(Math.min(p[i], p[i + 2]) * 2), [Math.min(p[i], p[i + 2]), Math.max(p[i], p[i + 2]), p[i + 1]]);
      else if (dx < E && dy >= 27) push(sides, Math.round(p[i] * 2), [Math.min(p[i + 1], p[i + 3]), Math.max(p[i + 1], p[i + 3]), p[i]]);
    }
  }
  // 선 넷: 양 끝이 같은 가로선 둘과, 그 끝을 잇는 세로선 둘
  const around = (map, x) => [-1, 0, 1].flatMap((d) => map.get(Math.round(x * 2) + d) || []);
  const upright = (x, y0, y1) => around(sides, x).some((v) => Math.abs(v[2] - x) < E && v[0] < y0 + E && v[1] > y1 - E);
  let tries = 0;
  for (const list of rows.values()) {
    for (const h of list) {
      if (tries > 2e6) break;
      for (const g of around(rows, h[0])) {
        tries += 1;
        const r = (h[1] - h[0]) / (g[2] - h[2]);
        if (!(r >= 1.38 && r <= 1.46) || Math.abs(g[0] - h[0]) > E || Math.abs(g[1] - h[1]) > E) continue;
        if (upright(h[0], h[2], g[2]) && upright(h[1], h[2], g[2])) add(h[0], h[2], h[1], g[2]);
      }
    }
  }
  return Array.from(found.values(), ([x0, y0, x1, y1]) => ({ area: (x1 - x0) * (y1 - y0), p: [turn(x0, y0), turn(x1, y0), turn(x1, y1), turn(x0, y1)] }));
}

/** 구조물마다 그것을 품은 가장 큰 테두리의 번호(없으면 -1) */
function sheetOf(list, frames) {
  const order = frames.map((f, i) => [f, i]).sort((a, b) => b[0].area - a[0].area);
  return list.map((q) => {
    for (const [{ p: [a, b, , d] }, i] of order) {
      const along = (e) => ((midX(q) - a[0]) * (e[0] - a[0]) + (midY(q) - a[1]) * (e[1] - a[1])) / ((e[0] - a[0]) ** 2 + (e[1] - a[1]) ** 2);
      const u = along(b);
      const v = along(d);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return i;
    }
    return -1;
  });
}

/**
 * 같은 시트 안에서 가까운 구조물끼리 묶은 구역들(모듈이 많은 것부터)과, 구조물마다 트인 쪽(open).
 * open 의 자리: 1 오른쪽 · 2 위 · 4 왼쪽 · 8 아래
 */
function zonesOf(list, sheet) {
  const n = list.length;
  const open = new Uint8Array(n).fill(15);
  const beside = new Int32Array(n).fill(-1); // 오른쪽·위쪽 이웃: 구역이 얼마나 돌아가 있는지 재는 데 쓴다
  const above = new Int32Array(n).fill(-1);
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const grid = new Map();
  const seen = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const p = list[i];
    const gx0 = Math.floor(p.x0 / ZONE_GAP);
    const gx1 = Math.floor((p.x0 + p.len) / ZONE_GAP);
    const gy0 = Math.floor((p.y - p.depth / 2) / ZONE_GAP);
    const gy1 = Math.floor((p.y + p.depth / 2) / ZONE_GAP);
    for (let gx = gx0 - 1; gx <= gx1 + 1; gx++) {
      for (let gy = gy0 - 1; gy <= gy1 + 1; gy++) {
        for (const j of grid.get(cellKey(gx, gy)) || []) {
          if (seen[j] === i || sheet[i] !== sheet[j]) continue;
          seen[j] = i;
          const q = list[j];
          const dx = Math.max(p.x0 - (q.x0 + q.len), q.x0 - (p.x0 + p.len));
          const dy = Math.abs(p.y - q.y) - (p.depth + q.depth) / 2;
          if (Math.hypot(Math.max(0, dx), Math.max(0, dy)) > ZONE_GAP) continue;
          parent[find(i)] = find(j);
          if (dx > -1 && dx <= SIDE_GAP && -dy > 0.3 * Math.min(p.depth, q.depth)) {
            const [l, r] = p.x0 < q.x0 ? [i, j] : [j, i];
            open[l] &= ~1;
            open[r] &= ~4;
            if (beside[l] < 0 || list[r].x0 < list[beside[l]].x0) beside[l] = r;
          }
          if (dy > -1 && dy <= SIDE_GAP && -dx > 0.3 * Math.min(p.len, q.len)) {
            const [b, t] = p.y < q.y ? [i, j] : [j, i];
            open[b] &= ~2;
            open[t] &= ~8;
            if (above[b] < 0 || list[t].y < list[above[b]].y) above[b] = t;
          }
        }
      }
    }
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) push(grid, cellKey(gx, gy), i);
  }
  const by = new Map();
  for (let i = 0; i < n; i++) push(by, find(i), i);
  const zones = Array.from(by.values(), (ids) => {
    const z = { ids, sheet: sheet[ids[0]], m: 0, byN: new Map(), grid: new Map(), box: [Infinity, Infinity, -Infinity, -Infinity], turn: 0 };
    const turns = [];
    for (const i of ids) {
      const q = list[i];
      const x = midX(q);
      const y = midY(q);
      z.m += q.n;
      push(z.byN, q.n, i);
      push(z.grid, cellKey(Math.floor(x / 2), Math.floor(y / 2)), i);
      z.box = [Math.min(z.box[0], x), Math.min(z.box[1], y), Math.max(z.box[2], x), Math.max(z.box[3], y)];
      for (const [j, quarter] of [[beside[i], 0], [above[i], Math.PI / 2]]) {
        if (j < 0 || !near(q, list[j])) continue;
        const r = Math.atan2(midY(list[j]) - y, midX(list[j]) - x) - quarter;
        if (Math.abs(r) < 0.1) turns.push(r);
      }
    }
    z.turn = turns.length > 2 ? turns.sort((a, b) => a - b)[turns.length >> 1] : 0;
    return z;
  });
  return { zones: zones.sort((a, b) => b.m - a.m), open };
}

/** 반듯한 구역: 같은 크기의 구조물이 빈 곳 없이 줄 × 칸으로 놓인 것(표준 필지) */
function regular(list, z) {
  const first = list[z.ids[0]];
  if (!z.ids.every((i) => near(list[i], first))) return false;
  const c = Math.cos(z.turn);
  const s = Math.sin(z.turn);
  const lines = (of) => {
    const v = z.ids.map((i) => of(midX(list[i]), midY(list[i]))).sort((a, b) => a - b);
    return 1 + v.filter((a, i) => i && a - v[i - 1] > 1).length;
  };
  return lines((x, y) => x * c + y * s) * lines((x, y) => y * c - x * s) === z.ids.length;
}

/** 구역 W 에서 (x, y) 에 놓인 q 와 같은 구조물. 없으면 -1 */
function lookup(list, W, x, y, q, work) {
  work.n += 1;
  const gx1 = Math.floor((x + TOL) / 2);
  const gy1 = Math.floor((y + TOL) / 2);
  for (let gx = Math.floor((x - TOL) / 2); gx <= gx1; gx++) {
    for (let gy = Math.floor((y - TOL) / 2); gy <= gy1; gy++) {
      const cell = W.grid.get(cellKey(gx, gy));
      if (!cell) continue;
      for (const w of cell) {
        const p = list[w];
        const dx = midX(p) - x;
        const dy = midY(p) - y;
        if (dx * dx + dy * dy < TOL * TOL && near(q, p)) return w;
      }
    }
  }
  return -1;
}

/**
 * 구역 Z 를 r 만큼 돌린 채로 W 위에서 밀어 가며 맞는 자리를 모두 찾는다.
 * @returns {{ f:number, e:number, spots:number[][] } | null}
 *   f 겹치는 모듈의 몫(가장 잘 맞는 자리), e 다른 자리보다 더 맞는 구조물 수(0 이면 여러 자리에 들어맞는다),
 *   spots 맞는 자리마다 겹친 W 의 구조물들: W 의 트인 가장자리와 많이 맞닿는 자리부터
 */
function slide(list, open, Z, W, r, work) {
  const c = Math.cos(r);
  const s = Math.sin(r);
  const quarter = ((Math.round(r / (Math.PI / 2)) % 4) + 4) % 4;
  // 고르게 섞은 차례: 몇 개만 보고도 어긋난 자리를 버릴 수 있다
  const N = Z.ids.length;
  const step = [7919, 104729, 1299709].find((v) => N % v) || 1;
  const all = Z.ids.map((_, i) => {
    const id = Z.ids[(i * step) % N];
    const q = list[id];
    const o = open[id];
    return { q, x: midX(q) * c - midY(q) * s, y: midX(q) * s + midY(q) * c, o: ((o << quarter) | (o >> (4 - quarter))) & 15 };
  });
  const rim = all.filter((a) => a.o);
  const rimSum = sum(rim, (a) => a.q.n);
  const few = N > 64 ? all.slice(0, 24) : null;
  const fewSum = few && sum(few, (a) => a.q.n);
  const floor = N <= 64 ? 0.3 : 0.85; // 이만큼도 안 맞는 자리는 더 보지 않는다
  const pass = (group, total, sx, sy, want) => {
    let miss = 0;
    let hit = 0;
    let touch = 0;
    for (const a of group) {
      const w = lookup(list, W, a.x + sx, a.y + sy, a.q, work);
      if (w < 0) {
        miss += a.q.n;
        if (miss > (1 - want) * total) return null;
        continue;
      }
      hit += 1;
      const b = a.o & open[w];
      touch += (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1) + (b >> 3);
    }
    return { sx, sy, hit, f: 1 - miss / total, touch };
  };
  // 기준 구조물을 W 의 같은 종류 자리마다 얹어 본다. W 에 드문 종류부터 셋까지(기준이 하필 W 에 없는 것일 수 있다)
  const kinds = new Map();
  for (const a of all) {
    const k = `${a.q.n}:${Math.round(Math.max(a.q.len, a.q.depth))}`;
    if (!kinds.has(k)) kinds.set(k, { a, on: (W.byN.get(a.q.n) || []).filter((w) => near(a.q, list[w])) });
  }
  const anchors = Array.from(kinds.values()).filter((k) => k.on.length).sort((a, b) => a.on.length - b.on.length);
  if (anchors.length === 1) for (const a of [all[N >> 1], all[N >> 2]]) if (near(a.q, anchors[0].a.q)) anchors.push({ a, on: anchors[0].on });
  for (const { a, on } of anchors.slice(0, 3)) {
    const good = [];
    let top = 0;
    let second = Math.floor(floor * N);
    let looks = 0;
    let many = false;
    for (const w of on) {
      if (work.n > MAX_WORK) return null;
      const sx = midX(list[w]) - a.x;
      const sy = midY(list[w]) - a.y;
      if (few && !pass(few, fewSum, sx, sy, 0.65)) continue;
      if (N > 64 && rim.length < N) {
        // 가장자리만으로 먼저 거른다. 여러 자리에 들어맞는 것이 이미 드러났으면, 더 많이 맞닿는 자리만 끝까지 본다
        const edge = pass(rim, rimSum, sx, sy, floor - 0.05);
        if (!edge) continue;
        if (good.length >= SPOTS && (second >= N || looks >= 60) && edge.touch <= good[good.length - 1].touch) {
          many = true;
          continue;
        }
        looks += 1;
      }
      const at = pass(all, Z.m, sx, sy, floor);
      if (!at) continue;
      second = Math.max(second, Math.min(top, at.hit));
      top = Math.max(top, at.hit);
      if (at.f < FIT) continue;
      good.push(at);
      good.sort((p, q) => q.touch - p.touch || q.hit - p.hit);
      if (good.length > SPOTS) good.pop();
    }
    if (!good.length) continue;
    const f = Math.max(...good.map((g) => g.f));
    const spots = good.filter((g) => g.f >= f - 0.02).map((g) => all.map((b) => lookup(list, W, b.x + g.sx, b.y + g.sy, b.q, work)).filter((w) => w >= 0));
    return { f, e: many ? 0 : Math.max(0, top - second), spots };
  }
  return null;
}

/** 돌아간 각을 모를 때: 서로 먼 구조물 둘을 W 의 같은 종류 둘에 얹어 보고 각을 얻는다(구조물이 적은 구역에만 쓴다) */
function turnByPairs(list, Z, W, work) {
  const cx = (Z.box[0] + Z.box[2]) / 2;
  const cy = (Z.box[1] + Z.box[3]) / 2;
  const base = Z.ids
    .map((i) => ({ x: midX(list[i]), y: midY(list[i]), on: (W.byN.get(list[i].n) || []).filter((w) => near(list[i], list[w])) }))
    .filter((a) => a.on.length)
    .sort((a, b) => a.on.length - b.on.length || Math.hypot(b.x - cx, b.y - cy) - Math.hypot(a.x - cx, a.y - cy));
  let best = null;
  for (let k = 0; k < Math.min(4, base.length) && !best; k++) {
    const a = base[k];
    const away = (q) => Math.hypot(q.x - a.x, q.y - a.y);
    const b = base.reduce((m, q) => (away(q) > away(m) ? q : m), a);
    const far = away(b);
    if (far < 1 || a.on.length * b.on.length > 1e5) continue;
    for (const w1 of a.on) {
      const ux = midX(list[w1]);
      const uy = midY(list[w1]);
      for (const w2 of b.on) {
        const vx = midX(list[w2]) - ux;
        const vy = midY(list[w2]) - uy;
        if (Math.abs(Math.hypot(vx, vy) - far) > TOL) continue;
        if (work.n > MAX_WORK) return null;
        const r = Math.atan2(vy, vx) - Math.atan2(b.y - a.y, b.x - a.x);
        const c = Math.cos(r);
        const s = Math.sin(r);
        let miss = 0;
        for (const i of Z.ids) {
          const x = midX(list[i]) - a.x;
          const y = midY(list[i]) - a.y;
          if (lookup(list, W, ux + x * c - y * s, uy + x * s + y * c, list[i], work) < 0) miss += list[i].n;
          if (miss > (1 - FIT) * Z.m) break;
        }
        if (miss <= (1 - FIT) * Z.m && (!best || miss < best.miss)) best = { miss, r };
      }
    }
  }
  return best;
}

/** 구역 Z 를 W 에 맞대기. 들어맞지 않으면 null */
function fit(list, open, Z, W, same, work) {
  let could = 0;
  for (const [n, ids] of Z.byN) could += n * Math.min(ids.length, (W.byN.get(n) || []).length);
  if (could < FIT * Z.m) return null;
  if (same) {
    // 똑같은 구역은 거의 네 귀 가운데 하나를 맞추면 겹친다
    for (const [i, j] of [[0, 1], [2, 1], [0, 3], [2, 3]]) {
      const sx = W.box[i] - Z.box[i];
      const sy = W.box[j] - Z.box[j];
      let miss = 0;
      for (const k of Z.ids) {
        if (lookup(list, W, midX(list[k]) + sx, midY(list[k]) + sy, list[k], work) < 0) miss += list[k].n;
        if (miss > (1 - FIT) * Z.m) break;
      }
      if (miss <= (1 - FIT) * Z.m) return { f: 1 - miss / Z.m, e: 0, spots: [] };
    }
  }
  const r = W.turn - Z.turn;
  const got = (Math.abs(r) > 0.001 && slide(list, open, Z, W, r, work)) || slide(list, open, Z, W, 0, work);
  if (got) return got;
  const by = turnByPairs(list, Z, W, work);
  return by && slide(list, open, Z, W, by.r, work);
}

/**
 * 같은 어레이를 또 그린 부분을 빼고 한 벌만 남긴다.
 * @param list 구조물 [{ x0, y, len, depth, n }] (m, 행이 가로인 좌표)
 * @param frames sheetFrames 의 결과(같은 좌표)
 * @returns {{ keep:number[], sure:boolean, places:number, modules:number } | null}
 *   keep 구조물마다 1(씀) 또는 0, places 뺀 구역 수, modules 남은 모듈 수. 또 그린 것이 없으면 null
 */
export function oneOfEach(list, frames = []) {
  const first = pickOne(list, frames);
  if ((first && first.sure) || !frames.length) return first;
  // 큰 네모 하나가 여러 시트를 다 두르고 있으면 모두 한 시트로 보인다. 테두리 없이도 증거가 있는지 한 번 더 본다
  const again = pickOne(list, []);
  return again && again.sure ? again : first;
}

function pickOne(list, frames) {
  const { zones, open } = zonesOf(list, sheetOf(list, frames));
  const N = zones.length;
  if (N < 2 || N > MAX_ZONES) return null;
  const work = { n: 0 };
  const together = (i, j) => zones[i].sheet >= 0 && zones[i].sheet === zones[j].sheet; // 같은 시트
  const apart = (i, j) => zones[i].sheet !== zones[j].sheet; // 다른 시트
  const equal = (i, j) => zones[i].m >= EQUAL * zones[j].m && zones[j].m >= EQUAL * zones[i].m;
  const into = zones.map(() => []); // into[i] = i 를 품은 구역들 [{ j, f, e, spots }]
  const copies = (i, j) => into[i].some((r) => r.j === j && r.f >= EQUAL && equal(i, j));
  for (const same of [true, false]) {
    for (let i = N - 1; i >= 0; i--) {
      for (let j = 0; j < N; j++) {
        if (i === j || equal(i, j) !== same || zones[j].m < zones[i].m * EQUAL || together(i, j)) continue;
        // 똑같은 큰 구역이 여럿이면 그 가운데 하나에만 맞대어 본다
        if (!same && into[i].some((r) => r.j < j && copies(j, r.j))) continue;
        const r = fit(list, open, zones[i], zones[j], same, work);
        if (r) into[i].push({ j, ...r });
        if (work.n > MAX_WORK) return null;
      }
    }
  }

  // 똑같은 구역끼리의 무리. 시트에 든 것, 그 시트에 모듈이 많은 것, 큰 것부터
  const kin = zones.map((_, i) => into[i].filter((r) => equal(i, r.j)).map((r) => r.j));
  zones.forEach((_, i) => kin[i].forEach((j) => kin[j].includes(i) || kin[j].push(i)));
  const weight = zones.map((_, i) => sum(zones, (q, j) => (j === i || together(i, j) ? q.m : 0)));
  const before = (a, b) => (zones[b].sheet >= 0) - (zones[a].sheet >= 0) || weight[b] - weight[a] || a - b;
  const family = (i) => {
    const all = [i];
    for (let k = 0; k < all.length; k++) for (const j of kin[all[k]]) if (!all.includes(j)) all.push(j);
    return all.sort(before);
  };

  // 증거 찾기
  const plain = zones.map((z) => regular(list, z));
  const proven = new Set(); // 부분 시트로 나눠 또 그려진 큰 구역
  const used = new Set(); // 그 부분 시트들
  let tiled = false; // 반듯하거나 서로 똑같은 것까지 넣으면 빈틈없이 덮이는가(알리는 데만 쓴다)
  // 큰 것부터, 이미 덮은 데와 겹치지 않는 자리에 놓아 본다
  const cover = (j, parts, overlap) => {
    const taken = new Set();
    const ids = [];
    let covered = 0;
    let evidence = 0;
    for (const p of parts) {
      const spot = p.spots.find((hits) => hits.filter((w) => taken.has(w)).length <= overlap * hits.length);
      if (!spot) continue;
      for (const w of spot) {
        if (!taken.has(w)) covered += list[w].n;
        taken.add(w);
      }
      evidence += Math.min(10, p.e);
      ids.push(p.i);
    }
    return { ids, share: covered / zones[j].m, evidence };
  };
  for (let j = 0; j < N; j++) {
    const parts = [];
    for (let i = 0; i < N; i++) {
      const r = into[i].find((q) => q.j === j);
      if (r && r.f >= EXACT && zones[i].m <= PART * zones[j].m) parts.push({ i, ...r });
    }
    if (parts.length < 2) continue;
    parts.sort((a, b) => zones[b.i].m - zones[a.i].m);
    const twin = (i, k) => zones[i].m === zones[k].m && [[i, k], [k, i]].some(([a, b]) => into[a].some((r) => r.j === b && r.f > 0.995));
    const each = parts.filter((p, k) => !parts.slice(0, k).some((q) => twin(p.i, q.i)));
    const alone = each.filter((p) => p.e >= 1 && !plain[p.i]);
    // 가) 한 자리에만 들어맞는 것들. 시트가 테두리로 갈리면 일부만 확대한 것도 치고, 아니면 큰 구역을 거의 덮어야 한다. 나) 빈틈없이 덮는 것들
    const found = [
      [cover(j, alone.filter((p) => apart(p.i, j)), 0.05), EVIDENCE, 0],
      [cover(j, alone, 0.05), EVIDENCE, FIT],
      [cover(j, each, 0.15), 0, FULL],
    ].filter(([g, evidence, share]) => g.ids.filter((i) => !plain[i]).length >= 2 && g.evidence >= evidence && g.share >= share);
    if (found.length) proven.add(j);
    for (const [g] of found) g.ids.forEach((i) => used.add(i));
    if (!found.length) {
      const g = cover(j, parts, 0.05);
      if (g.ids.length >= 2 && g.share >= FULL && zones.every((_, i) => i === j || kin[j].includes(i) || g.ids.includes(i))) {
        tiled = true;
        g.ids.forEach((i) => used.add(i));
      }
    }
  }

  const sure = proven.size > 0;
  const label = new Int8Array(N); // 1 남김, -1 뺌, 0 아직
  if (sure) {
    const partOf = (i) => into[i].some((r) => !equal(i, r.j) && (apart(i, r.j) || (used.has(i) && proven.has(r.j)) || (r.e >= 3 && !plain[i])));
    // 전체 배치도: 더 큰 것의 일부가 아닌 것. 똑같은 것이 여럿이면 하나만 남기고, 그것과 같은 시트에 든 구역은 모두 남긴다
    for (const h of Array.from(proven).sort((a, b) => a - b)) {
      if (label[h] || partOf(h)) continue;
      const [first, ...rest] = family(h);
      label[first] = 1;
      rest.forEach((j) => (label[j] = together(first, j) ? 1 : -1));
      zones.forEach((_, j) => {
        if (!label[j] && together(first, j)) label[j] = 1;
      });
    }
    // 다른 시트에 또 그린 것: 큰 것의 일부, 똑같은 것
    for (let i = N - 1; i >= 0; i--) if (!label[i] && partOf(i)) label[i] = -1;
    for (let i = 0; i < N; i++) {
      if (label[i] || !kin[i].some((j) => apart(i, j))) continue;
      const all = family(i);
      const first = all.find((j) => label[j] === 1) ?? i;
      label[first] = 1;
      all.forEach((j) => {
        if (!label[j] && apart(first, j)) label[j] = -1;
      });
    }
    // 나머지: 들어맞는 데가 없는 큰 구역은 남기고, 작은 조각과 한 자리로 정해지지 않는 사본은 가장 가까운 구역을 따른다
    const kept = sum(zones, (z, i) => (label[i] === 1 ? z.m : 0));
    const gap = (i, j) => {
      const a = zones[i].box;
      const b = zones[j].box;
      return Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));
    };
    const rest = new Set();
    for (let i = 0; i < N; i++) {
      if (label[i]) continue;
      if (into[i].length || zones[i].m <= 0.02 * kept) rest.add(i);
      else label[i] = 1;
    }
    while (rest.size) {
      let best = null;
      for (const i of rest) for (let j = 0; j < N; j++) if (label[j] && (!best || gap(i, j) < best.d)) best = { i, j, d: gap(i, j) };
      label[best.i] = label[best.j];
      rest.delete(best.i);
    }
    // 어디에도 남지 않은 것이 없게: 뺀 구역마다 그것을 품은 구역이 남아 있어야 한다
    for (let i = 0; i < N; i++) {
      if (label[i] !== -1 || !into[i].length) continue;
      const all = [i];
      for (let k = 0; k < all.length; k++) for (const r of into[all[k]]) if (!all.includes(r.j)) all.push(r.j);
      if (!all.some((j) => label[j] === 1)) label[all.sort((a, b) => a - b)[0]] = 1;
    }
  } else {
    // 증거가 없을 때: 똑같은 구역이 둘~넷이거나, 다른 시트의 큰 구역에 그대로 들어맞는 것
    let classes = 0;
    for (let i = 0; i < N; i++) {
      if (label[i] || !kin[i].length) continue;
      const all = family(i);
      all.forEach((j) => (label[j] = 1));
      if (all.length > 4) continue;
      classes += 1;
      all.slice(1).forEach((j) => (label[j] = together(all[0], j) ? 1 : -1));
    }
    for (let i = N - 1; i >= 0; i--) {
      const inside = (r) => r.f >= EXACT && zones[i].m <= PART * zones[r.j].m && label[r.j] !== -1 && (apart(i, r.j) || (tiled && used.has(i)));
      if (into[i].some(inside)) label[i] = -1;
    }
    if (sum(zones, (z, i) => (label[i] === -1 ? z.m : 0)) < 0.2 * sum(zones, (z) => z.m) && classes < 2) return null;
  }
  if (!label.includes(-1)) return null;
  const keep = new Array(list.length).fill(1);
  zones.forEach((z, i) => label[i] === -1 && z.ids.forEach((k) => (keep[k] = 0)));
  return { keep, sure, places: label.filter((v) => v === -1).length, modules: sum(list, (q, i) => (keep[i] ? q.n : 0)) };
}
