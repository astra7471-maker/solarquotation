// 구조물이 놓인 자리에서 케이블이 지나갈 길을 찾는다(도면 배치용).
//
// 도면의 도로는 줄과 나란하거나 직각이 아니라 비스듬히 나 있는 일이 많고, 도로 선을 그리는 방식도 도면마다 달라 그 선을 믿고 쓸 수 없다.
// 그래서 구조물이 비어 있는 자리만 본다.
//   줄 조각  같은 줄에서 통로(aisleMin 이상 빈 틈) 없이 이어진 구조물들
//   칸       보통의 줄 간격으로 위아래로 이어진 줄 조각의 묶음(스트링을 끊는 단위)
//   길       칸과 칸의 한가운데 선(양쪽 구조물까지 거리가 같은 자리). 각도가 어떻든 실제 통로·도로의 가운데에 온다
//   빈터     어느 구조물에서도 먼 넓은 자리(연못·빈 땅). 가로지르지 않고 구조물에서 OPEN_DIST 떨어진 가장자리를 따라 길을 둔다
//
// 좌표는 줄 방향이 x, 그 직각이 y 인 m.

import { bboxOf, scanX } from './geometry.js';

/** 빈터의 가장자리 길을 구조물에서 띄우는 거리 (m). 이 두 배보다 좁은 길은 한가운데 선 하나로 본다 */
export const OPEN_DIST = 10;
/** 한가운데가 구조물에서 이만큼 떨어져 있어야 빈터로 본다 (m). 부지 경계를 이 안쪽에서 따라 도는 빈터 가장자리는 경계 길과 겹치므로 두지 않는다 */
const OPEN_MIN = 15;
/** 칸 사이가 이보다 좁으면(구조물이 거의 맞붙었으면) 길로 보지 않는다 (m) */
const PASS_MIN = 1;
/** 길을 찾을 때 쓰는 칸 지도의 눈금 수. 단지가 크면 눈금이 커진다(1 km² 에서 약 0.9 m) */
const MAX_PIXELS = 1.2e6;

const OUT = -2;
const OPEN = -1;

const lowMedian = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1];
};
const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** 구간 목록에서 [a, b] 를 덜어 낸다(min 보다 짧은 조각은 버린다) */
function cutSpan(list, a, b, min) {
  const out = [];
  for (const [p, q] of list) {
    if (b <= p || a >= q) {
      out.push([p, q]);
      continue;
    }
    if (a - p >= min) out.push([p, a]);
    if (q - b >= min) out.push([b, q]);
  }
  return out;
}

class Sets {
  constructor(n) {
    this.p = Array.from({ length: n }, (_, i) => i);
  }
  find(i) {
    while (this.p[i] !== i) {
      this.p[i] = this.p[this.p[i]];
      i = this.p[i];
    }
    return i;
  }
  join(a, b) {
    a = this.find(a);
    b = this.find(b);
    if (a !== b) this.p[Math.max(a, b)] = Math.min(a, b);
    return a !== b;
  }
}

/** 줄(levels)을 통로가 없는 조각으로 나눈다 */
export function splitRuns(levels, aisleMin) {
  const runs = [];
  levels.forEach((L, k) => {
    let cur = null;
    for (const t of L.list) {
      if (cur && t.x0 - cur.x1 < aisleMin) {
        cur.list.push(t);
        if (t.x1 > cur.x1) cur.x1 = t.x1;
        if (t.d > cur.d) cur.d = t.d;
      } else {
        cur = { id: runs.length, k, y: L.y, x0: t.x0, x1: t.x1, d: t.d, list: [t] };
        runs.push(cur);
      }
    }
  });
  for (const r of runs) {
    r.lo = r.y - r.d / 2;
    r.hi = r.y + r.d / 2;
  }
  return runs;
}

/** 위아래로 마주 보는 줄 조각: 사이에 다른 구조물이 없는 구간이 있는 것끼리 { r: 아래, q: 위, o: 마주 본 길이, v: 빈 폭 } */
function facingPairs(runs, at) {
  const pairs = [];
  for (const r of runs) {
    let open = [[r.x0, r.x1]];
    for (let k = r.k + 1; k < at.length && open.length; k++) {
      for (const q of at[k]) {
        if (!open.length || q.x0 >= open[open.length - 1][1]) break;
        if (q.x1 <= open[0][0] || q.lo < r.hi - 0.05) continue;
        let o = 0;
        for (const [a, b] of open) o += Math.max(0, Math.min(b, q.x1) - Math.max(a, q.x0));
        if (o < 0.5) continue;
        pairs.push({ r, q, o, v: q.lo - r.hi });
        open = cutSpan(open, q.x0, q.x1, 0.5);
      }
    }
  }
  return pairs;
}

/**
 * 보통 줄 사이 빈 폭과, 줄 사이가 도로로 볼 만큼 넓은지 가리는 함수.
 * 단지 전체의 보통 값보다 뚜렷이 넓고, 그 자리 위아래 줄의 간격보다도 넓어야 도로다(줄 간격이 원래 넓은 구역을 도로로 잘못 보지 않게).
 */
function roadTest(pairs) {
  const main = pairs.filter((q) => q.v > 0.05 && q.o >= 0.3 * Math.min(q.r.x1 - q.r.x0, q.q.x1 - q.q.x0));
  const gRow = lowMedian(main.map((q) => q.v));
  const wide = (v, ref) => v >= ref + Math.max(2, 0.5 * ref);
  const up = new Map();
  const down = new Map();
  for (const q of pairs) {
    if (!up.has(q.r.id) || up.get(q.r.id).o < q.o) up.set(q.r.id, q);
    if (!down.has(q.q.id) || down.get(q.q.id).o < q.o) down.set(q.q.id, q);
  }
  const isRoad = (q) => {
    if (main.length < 2 || !wide(q.v, gRow)) return false;
    const a = down.get(q.r.id);
    const b = up.get(q.q.id);
    const ref = Math.min(a ? a.v : Infinity, b ? b.v : Infinity);
    return !Number.isFinite(ref) || wide(q.v, Math.max(gRow, ref));
  };
  const steps = main.filter((q) => !isRoad(q)).map((q) => q.q.y - q.r.y);
  return { gRow, isRoad, pitch: median(steps) };
}

/**
 * 칸: 위아래로 이어진 줄 조각의 묶음. 한 줄 조각은 위로 하나, 아래로 하나하고만 이어진다(가장 많이 마주 보는 것끼리).
 * 그래서 통로로 갈린 좌우는 다른 칸이 되고, 한 줄에 조각이 둘씩 들어오지 않는다. 스트링 몇 개가 안 되는 작은 칸은 맞닿은 칸에 붙인다.
 */
function cellsOf(runs, pairs, isRoad, minModules) {
  const list = pairs.filter((q) => !isRoad(q)).map((q) => ({ r: q.r.id, q: q.q.id, o: q.o }));
  list.sort((a, b) => b.o - a.o || a.r - b.r || a.q - b.q);
  const set = new Sets(runs.length);
  const up = new Uint8Array(runs.length);
  const down = new Uint8Array(runs.length);
  const len = (i) => runs[i].x1 - runs[i].x0;
  for (const c of list) {
    if (up[c.r] || down[c.q] || c.o < Math.max(1, 0.3 * Math.min(len(c.r), len(c.q)))) continue;
    up[c.r] = 1;
    down[c.q] = 1;
    set.join(c.r, c.q);
  }
  // 작은 칸부터, 가장 길게 맞닿은 칸에 붙인다
  const size = new Float64Array(runs.length);
  runs.forEach((r, i) => {
    size[set.find(i)] += r.list.reduce((s, t) => s + t.m, 0);
  });
  for (let pass = 0; pass < runs.length; pass++) {
    let small = -1;
    for (let i = 0; i < runs.length; i++) if (set.find(i) === i && size[i] < minModules && (small < 0 || size[i] < size[small])) small = i;
    if (small < 0) break;
    const by = new Map();
    for (const c of list) {
      const a = set.find(c.r);
      const b = set.find(c.q);
      if (a === b || (a !== small && b !== small)) continue;
      const other = a === small ? b : a;
      by.set(other, (by.get(other) || 0) + c.o);
    }
    let best = -1;
    for (const [c, o] of by) if (best < 0 || o > by.get(best) || (o === by.get(best) && c < best)) best = c;
    if (best < 0) {
      size[small] = Infinity; // 맞닿은 칸이 없는 외딴 조각: 그대로 둔다
      continue;
    }
    const sum = size[small] + size[best];
    set.join(small, best);
    size[set.find(small)] = sum;
  }
  const index = new Map();
  return runs.map((_, i) => {
    const root = set.find(i);
    if (!index.has(root)) index.set(root, index.size);
    return index.get(root);
  });
}

/**
 * 칸 지도: 눈금마다 가장 가까운 줄 조각(src)과 거리의 제곱(d2), 그 칸의 번호(lab — 부지 밖 OUT, 빈터 OPEN).
 * 가장 가까운 줄 조각을 이웃 눈금에서 물려받으며 두 번 훑는다(거리는 줄 조각의 네모까지 정확히 잰다).
 */
function labelMap(runs, cell, poly) {
  const bb = bboxOf(poly);
  const w = Math.max(1, bb.maxX - bb.minX);
  const h = Math.max(1, bb.maxY - bb.minY);
  const c = Math.max(0.5, Math.sqrt((w * h) / MAX_PIXELS));
  const nx = Math.ceil(w / c) + 2;
  const ny = Math.ceil(h / c) + 2;
  const x0 = (bb.minX + bb.maxX) / 2 - (nx * c) / 2;
  const y0 = (bb.minY + bb.maxY) / 2 - (ny * c) / 2;
  const src = new Int32Array(nx * ny).fill(-1);
  const d2 = new Float32Array(nx * ny).fill(Infinity);
  const X0 = Float64Array.from(runs, (r) => r.x0);
  const X1 = Float64Array.from(runs, (r) => r.x1);
  const Y0 = Float64Array.from(runs, (r) => r.lo);
  const Y1 = Float64Array.from(runs, (r) => r.hi);
  const put = (k, s, x, y) => {
    const dx = x < X0[s] ? X0[s] - x : x > X1[s] ? x - X1[s] : 0;
    const dy = y < Y0[s] ? Y0[s] - y : y > Y1[s] ? y - Y1[s] : 0;
    const d = dx * dx + dy * dy;
    if (d < d2[k]) {
      d2[k] = d;
      src[k] = s;
    }
  };
  const at = (v, o, m) => Math.max(0, Math.min(m - 1, Math.floor((v - o) / c)));
  for (let s = 0; s < runs.length; s++) {
    const i1 = at(X1[s], x0, nx);
    const j1 = at(Y1[s], y0, ny);
    for (let j = at(Y0[s], y0, ny); j <= j1; j++) for (let i = at(X0[s], x0, nx); i <= i1; i++) put(j * nx + i, s, x0 + (i + 0.5) * c, y0 + (j + 0.5) * c);
  }
  for (const dir of [1, -1]) {
    for (let jj = 0; jj < ny; jj++) {
      const j = dir > 0 ? jj : ny - 1 - jj;
      const y = y0 + (j + 0.5) * c;
      const row = j * nx;
      if (jj > 0) {
        const from = row - dir * nx;
        for (let i = 0; i < nx; i++) {
          const k = row + i;
          if (d2[k] === 0) continue;
          const x = x0 + (i + 0.5) * c;
          for (let g = i > 0 ? i - 1 : 0; g <= i + 1 && g < nx; g++) {
            const s = src[from + g];
            if (s >= 0 && s !== src[k]) put(k, s, x, y);
          }
        }
      }
      for (let i = 1; i < nx; i++) {
        const s = src[row + i - 1];
        if (s >= 0 && s !== src[row + i] && d2[row + i] > 0) put(row + i, s, x0 + (i + 0.5) * c, y);
      }
      for (let i = nx - 2; i >= 0; i--) {
        const s = src[row + i + 1];
        if (s >= 0 && s !== src[row + i] && d2[row + i] > 0) put(row + i, s, x0 + (i + 0.5) * c, y);
      }
    }
  }
  const lab = new Int32Array(nx * ny).fill(OUT);
  for (let j = 1; j < ny - 1; j++) {
    const hits = scanX(poly, y0 + (j + 0.5) * c);
    for (let q = 0; q + 1 < hits.length; q += 2) {
      const i0 = Math.max(1, Math.ceil((hits[q].v - x0) / c - 0.5));
      const i1 = Math.min(nx - 2, Math.floor((hits[q + 1].v - x0) / c - 0.5));
      for (let i = i0; i <= i1; i++) lab[j * nx + i] = cell[src[j * nx + i]];
    }
  }
  // 빈터: 구조물에서 OPEN_DIST 넘게 떨어진 눈금의 덩어리 가운데, 한가운데가 OPEN_MIN 넘게 떨어진 것
  const far = OPEN_DIST * OPEN_DIST;
  const seen = new Uint8Array(nx * ny);
  const stack = [];
  for (let k0 = 0; k0 < lab.length; k0++) {
    if (seen[k0] || lab[k0] === OUT || d2[k0] <= far) continue;
    const group = [];
    let top = 0;
    seen[k0] = 1;
    stack.push(k0);
    while (stack.length) {
      const k = stack.pop();
      group.push(k);
      if (d2[k] > top) top = d2[k];
      for (const m of [k - 1, k + 1, k - nx, k + nx]) {
        if (seen[m] || lab[m] === OUT || d2[m] <= far) continue;
        seen[m] = 1;
        stack.push(m);
      }
    }
    if (top >= OPEN_MIN * OPEN_MIN) for (const k of group) lab[k] = OPEN;
  }
  return { c, nx, ny, x0, y0, lab, d2, src, X0, X1, Y0, Y1 };
}

/**
 * 칸 지도에서 서로 다른 칸이 맞닿는 선을 따라가며 꺾은선으로 뽑는다.
 * 세 칸 이상이 만나는 자리와 부지 경계에 닿는 자리가 마디(node)다.
 */
function traceBorders(M) {
  const { c, nx, ny, x0, y0, lab, d2, src, X0, X1, Y0, Y1 } = M;
  const W = nx + 1;
  const E = new Uint8Array(W * (ny + 1)); // 모서리에서 1: 위로 가는 변, 2: 오른쪽으로 가는 변
  const differ = (a, b) => a !== OUT && b !== OUT && a !== b;
  for (let j = 1; j < ny; j++) {
    for (let i = 1; i < nx; i++) {
      const k = j * nx + i;
      if (lab[k] === OUT) continue;
      if (differ(lab[k - 1], lab[k])) E[j * W + i] |= 1;
      if (differ(lab[k - nx], lab[k])) E[j * W + i] |= 2;
    }
  }
  const touchesOut = (q) => {
    const i = q % W;
    const k = ((q - i) / W) * nx + i;
    return lab[k] === OUT || lab[k - 1] === OUT || lab[k - nx] === OUT || lab[k - nx - 1] === OUT;
  };
  // 모서리 q 에서 나가는 변: [건너편 모서리, 변이 적힌 모서리, 자리]
  const steps = (q) => {
    const out = [];
    if (E[q] & 1) out.push([q + W, q, 1]);
    if (E[q] & 2) out.push([q + 1, q, 2]);
    if (E[q - W] & 1) out.push([q - W, q - W, 1]);
    if (E[q - 1] & 2) out.push([q - 1, q - 1, 2]);
    return out;
  };
  const px = (q) => x0 + (q % W) * c;
  const py = (q) => y0 + Math.floor(q / W) * c;
  /** 변 하나가 말해 주는 길의 자리: 변의 가운데. 양쪽 구조물이 곧장 마주 보면 그 사이를 정확히 반으로 가른 자리 */
  const spot = (at, bit) => {
    const i = at % W;
    const j = (at - i) / W;
    const a = j * nx + i;
    const b = bit === 1 ? a - 1 : a - nx;
    let x = x0 + (bit === 1 ? i : i + 0.5) * c;
    let y = y0 + (bit === 1 ? j + 0.5 : j) * c;
    const open = lab[a] === OPEN || lab[b] === OPEN;
    const p = src[b];
    const q = src[a];
    if (!open) {
      if (bit === 1 && X1[p] <= X0[q] && y >= Math.max(Y0[p], Y0[q]) && y <= Math.min(Y1[p], Y1[q])) x = (X1[p] + X0[q]) / 2;
      else if (bit === 2 && Y1[p] <= Y0[q] && x >= Math.max(X0[p], X0[q]) && x <= Math.min(X1[p], X1[q])) y = (Y1[p] + Y0[q]) / 2;
    }
    return { x, y, d: (Math.sqrt(d2[a]) + Math.sqrt(d2[b])) / 2, open };
  };

  const nodes = [];
  const nodeId = new Map();
  const addNode = (q, rim) => {
    nodeId.set(q, nodes.length);
    nodes.push({ x: px(q), y: py(q), rim });
  };
  for (let q = W + 1; q < E.length; q++) {
    if (!(E[q] || E[q - W] & 1 || E[q - 1] & 2)) continue;
    const rim = touchesOut(q);
    if (rim || steps(q).length !== 2) addNode(q, rim);
  }
  const used = new Uint8Array(E.length);
  const chains = [];
  const walk = (start, first) => {
    const pts = [[px(start), py(start)]];
    const gap = [0];
    let nOpen = 0;
    let [q, at, bit] = first;
    const k = Math.floor(at / W) * nx + (at % W);
    const sides = [lab[k], lab[bit === 1 ? k - 1 : k - nx]];
    for (;;) {
      used[at] |= bit;
      const s = spot(at, bit);
      pts.push([s.x, s.y]);
      gap.push(s.d);
      if (s.open) nOpen++;
      if (nodeId.has(q)) break;
      const next = steps(q).find(([, a, b]) => !(used[a] & b));
      if (!next) break;
      [q, at, bit] = next;
    }
    pts.push([px(q), py(q)]);
    gap[0] = gap[1];
    gap.push(gap[gap.length - 1]);
    chains.push({ a: nodeId.get(start), b: nodeId.get(q), pts, gap, sides, open: nOpen * 2 > pts.length - 2 });
  };
  for (const q of [...nodeId.keys()]) for (const s of steps(q)) if (!(used[s[1]] & s[2])) walk(q, s);
  // 마디 없이 닫힌 고리(다른 칸 안에 들어앉은 칸, 한 칸 안의 빈터)
  for (let q = W + 1; q < E.length; q++) {
    for (const bit of [1, 2]) {
      if (!(E[q] & bit) || used[q] & bit) continue;
      if (!nodeId.has(q)) addNode(q, false);
      walk(q, [bit === 1 ? q + W : q + 1, q, bit]);
    }
  }
  return { nodes, chains };
}

/**
 * 곧은 선 a → b 가 구조물에서 room 넘게 떨어져 부지 안으로만 지나가면 그 선에서 구조물까지의 가장 가까운 거리, 아니면 -1 (칸 지도의 눈금으로 어림한다)
 */
function clearance(M, [ax, ay], [bx, by], room) {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / M.c));
  let near = Infinity;
  for (let i = 1; i < n; i++) {
    const x = ax + ((bx - ax) * i) / n;
    const y = ay + ((by - ay) * i) / n;
    const k = Math.floor((y - M.y0) / M.c) * M.nx + Math.floor((x - M.x0) / M.c);
    if (M.d2[k] < room * room || (M.lab[k] === OUT && Math.min(i, n - i) > 2)) return -1;
    if (M.d2[k] < near) near = M.d2[k];
  }
  return Math.sqrt(near);
}

/**
 * 길을 곧게 편다: 한가운데 선(빈터는 가장자리 선)은 줄 끝의 계단을 따라 꺾이지만 실제 도로와 케이블은 그 사이를 곧게 지난다.
 * 처음부터 차례로, 구조물에 닿지 않고 곧장 갈 수 있는 가장 먼 점까지 한 번에 잇는다(원래 선에서 off 넘게 벗어나지는 않는다).
 */
function pullTight(pts, gap, M, off) {
  const room = Math.max(0.5, Math.min(1.5, 0.35 * median(gap)));
  // 눈금마다 있는 점을 1.5 m 남짓마다 하나로 솎는다
  const at = [0];
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[at[at.length - 1]];
    if (Math.hypot(pts[i][0] - x, pts[i][1] - y) >= 1.5) at.push(i);
  }
  at.push(pts.length - 1);
  const reach = (i, j) => {
    const [ax, ay] = pts[at[i]];
    const [bx, by] = pts[at[j]];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-9) return false;
    for (let k = i + 1; k < j; k++) {
      const [x, y] = pts[at[k]];
      if (Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / len > off) return false;
      const t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len;
      if (t < -off || t > len + off) return false;
    }
    return clearance(M, pts[at[i]], pts[at[j]], room) >= 0;
  };
  const out = [pts[0]];
  for (let i = 0; i < at.length - 1; ) {
    let j = at.length - 1;
    while (j > i + 1 && !reach(i, j)) j--;
    out.push(pts[at[j]]);
    i = j;
  }
  return out;
}

/** 점 (x, y) 에서 부지 경계까지의 거리 */
function toEdge(poly, x, y) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y));
  }
  return best;
}

/** 꺾은선이 높이 y 를 지나는 x */
const crossX = (pts, y) => {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) out.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
  }
  return out;
};

/** 부지 경계와 이어지지 않은 길(고리)을, 줄 사이 빈 띠를 따라 가장 가까운 길에 잇는다 */
function tieLoose(nodes, chains, runs, poly, gRow) {
  const ties = [];
  const ringId = nodes.length;
  const set = new Sets(nodes.length + 1);
  nodes.forEach((n, i) => {
    if (n.rim) set.join(i, ringId);
  });
  for (const c of chains) set.join(c.a, c.b);
  const blocked = (y, a, b) => runs.some((r) => r.lo < y && r.hi > y && r.x1 > a + 0.01 && r.x0 < b - 0.01);
  const off = Math.max(0.1, Math.min(2, gRow / 2));
  const levels = [...new Set(runs.flatMap((r) => [r.hi + off, r.lo - off]).map((y) => Math.round(y * 100) / 100))].sort((a, b) => a - b);
  for (let guard = 0; guard <= chains.length; guard++) {
    const main = set.find(ringId);
    const first = chains.find((c) => set.find(c.a) !== main);
    if (!first) break;
    const root = set.find(first.a);
    const mine = chains.filter((c) => set.find(c.a) === root);
    const rest = chains.filter((c) => set.find(c.a) !== root);
    const ys = mine.flatMap((c) => c.pts.map((p) => p[1]));
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const all = levels.filter((y) => y > lo && y < hi);
    const step = Math.max(1, Math.floor(all.length / 60));
    let best = null;
    for (let q = 0; q < all.length; q += step) {
      const y = all[q];
      const to = rest.flatMap((c) => crossX(c.pts, y).map((x) => ({ x, node: c.a }))).concat(scanX(poly, y).map((h) => ({ x: h.v, node: ringId })));
      for (const x of mine.flatMap((c) => crossX(c.pts, y))) {
        for (const t of to) {
          const d = Math.abs(t.x - x);
          if ((best && d >= best.d) || blocked(y, Math.min(t.x, x), Math.max(t.x, x))) continue;
          best = { d, pts: [[x, y], [t.x, y]], node: t.node };
        }
      }
    }
    if (!best) {
      // 줄 사이로 나갈 자리가 없으면 가장 가까운 길까지 곧장 잇는다
      const seek = (p, a, b, node) => {
        const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2)) : 0;
        const q = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (!best || d < best.d) best = { d, pts: [p, q], node };
      };
      for (const c of mine) {
        for (const p of c.pts) {
          for (const o of rest) for (let i = 0; i + 1 < o.pts.length; i++) seek(p, o.pts[i], o.pts[i + 1], o.a);
          poly.forEach((a, i) => seek(p, a, poly[(i + 1) % poly.length], ringId));
        }
      }
    }
    ties.push({ pts: best.pts });
    set.join(root, best.node);
  }
  return ties;
}

/**
 * 길 찾기.
 * @param levels 줄 목록(아래에서 위로): { y, list: [{ x0, x1, y, d, m }] } — list 는 x0 오름차순
 * @param poly 부지 경계(구조물 바깥 둘레)
 * @param opts {{ aisleMin: number, minModules: number }}
 * @returns {{ runs, cell: number[], pitch: number, adjacent: object[], net: { nodes, chains, ties }, length: number }}
 *   cell[i] 는 줄 조각 i 의 칸 번호. net.chains { a, b, pts, w, open } 는 마디 a 에서 b 로 가는 꺾은선(w 는 선분마다 양쪽 구조물 사이의 빈 폭),
 *   net.ties 는 따로 떨어진 길을 잇는 선, length 는 길의 길이의 합(m). adjacent { a, b, len } 는 빈터 없이 맞닿은 두 칸과 맞닿은 길이
 */
export function findCorridors(levels, poly, { aisleMin, minModules }) {
  const runs = splitRuns(levels, aisleMin);
  const at = levels.map(() => []);
  for (const r of runs) at[r.k].push(r);
  const pairs = facingPairs(runs, at);
  const { gRow, isRoad, pitch } = roadTest(pairs);
  const cell = cellsOf(runs, pairs, isRoad, minModules);
  const M = labelMap(runs, cell, poly);
  const T = traceBorders(M);
  const chains = [];
  const adjacent = [];
  for (const c of T.chains) {
    const wide = 2 * median(c.gap);
    const pts = pullTight(c.pts, c.gap, M, c.open ? 8 : OPEN_MIN);
    let len = 0;
    for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (c.sides[0] >= 0 && c.sides[1] >= 0) adjacent.push({ a: c.sides[0], b: c.sides[1], len });
    if (T.nodes[c.a].rim && T.nodes[c.b].rim && (len < 5 || (c.open && pts.every(([x, y]) => toEdge(poly, x, y) <= OPEN_MIN)))) continue; // 부지 경계를 스치거나 경계 바로 안쪽을 따라 도는 자리
    if (!c.open && wide < PASS_MIN) continue;
    const w = pts.slice(1).map((q, i) => (c.open ? wide : Math.min(wide, 2 * Math.max(0, clearance(M, pts[i], q, 0)))));
    chains.push({ a: c.a, b: c.b, pts, len, w, open: c.open });
  }
  return {
    runs,
    cell,
    pitch: pitch || median(runs.map((r) => r.d)) + Math.max(1, gRow),
    adjacent,
    net: { nodes: T.nodes, chains, ties: tieLoose(T.nodes, chains, runs, poly, gRow) },
    length: chains.reduce((s, c) => s + c.len, 0),
  };
}

/**
 * 찾은 길을 도로망(RoadNet)에 올린다. 떨어진 구역이 여럿이면 구역마다 올린 뒤, 가장 가까운 자리끼리 곧은 선(link)으로 이어 모두 통하게 한다.
 * link 는 부지 밖을 지나는 케이블 길이라 도로로 세지 않고, 기기나 수배전반을 두지도 않는다.
 * @param rings 구역마다 부지 경계의 선 번호 목록(경계의 변과 같은 차례)
 * @param list 구역마다 findCorridors 가 찾은 길(net)
 */
export function addCorridors(net, rings, list) {
  let first = 0;
  list.forEach((C, i) => {
    addPart(net, rings[i], C, first);
    first += C.chains.length + 1;
  });
  linkParts(net, rings);
  return net;
}

/** 구역들을 가장 짧은 선으로 잇는다(가까운 것부터 하나씩) */
function linkParts(net, rings) {
  if (rings.length < 2) return;
  const boxes = rings.map((list) => bboxOf(list.flatMap((li) => [[net.lines[li].ax, net.lines[li].ay], [net.lines[li].bx, net.lines[li].by]])));
  const apart = (A, B) => Math.hypot(Math.max(0, A.minX - B.maxX, B.minX - A.maxX), Math.max(0, A.minY - B.maxY, B.minY - A.maxY));
  // 부지 경계끼리 가장 가까운 자리. 겹치지 않은 두 도형이므로 어느 한쪽의 꼭짓점에서 가장 가깝다
  const between = (i, j) => {
    let best = { d: Infinity };
    const seek = (from, to, flip) => {
      for (const li of from) {
        const { ax, ay } = net.lines[li];
        for (const lj of to) {
          const t = net.project(lj, ax, ay);
          const [x, y] = net.pointAt(lj, t);
          const d = Math.hypot(x - ax, y - ay);
          if (d < best.d) best = { d, ends: flip ? [[lj, t], [li, 0]] : [[li, 0], [lj, t]] };
        }
      }
    };
    seek(rings[i], rings[j], false);
    seek(rings[j], rings[i], true);
    return best;
  };
  const near = rings.map((_, i) => (i ? between(0, i) : null));
  for (let left = rings.length - 1; left > 0; left--) {
    let k = -1;
    near.forEach((q, i) => {
      if (q && (k < 0 || q.d < near[k].d)) k = i;
    });
    const [a, b] = near[k].ends.map(([li, t]) => net.attach(li, t));
    net.addLine(net.nx[a], net.ny[a], net.nx[b], net.ny[b], 'link', a, b);
    near[k] = null;
    near.forEach((q, i) => {
      if (!q || apart(boxes[k], boxes[i]) >= q.d) return;
      const c = between(k, i);
      if (c.d < q.d) near[i] = c;
    });
  }
}

/** 구역 하나의 길을 올린다. 한 길이 여러 선분으로 나뉘므로 선분마다 길 번호(chain)와 길 처음부터의 거리(s)를 적어 둔다. first 는 이 구역의 첫 번호 */
function addPart(net, ring, C, first) {
  const mark = (list, chain, loop) => {
    let s = 0;
    for (const li of list) {
      net.lines[li].chain = first + chain;
      net.lines[li].s = s;
      s += net.lines[li].len;
    }
    if (loop) for (const li of list) net.lines[li].loop = s;
  };
  mark(ring, 0, true);
  const nearest = (list, x, y) => {
    let best = null;
    for (const li of list) {
      const t = net.project(li, x, y);
      const [a, b] = net.pointAt(li, t);
      const d = Math.hypot(a - x, b - y);
      if (!best || d < best.d - 1e-9) best = { li, t, d };
    }
    return net.attach(best.li, best.t);
  };
  const ids = C.nodes.map(() => -1);
  const nodeAt = (i) => {
    const n = C.nodes[i];
    if (ids[i] < 0) ids[i] = n.rim ? nearest(ring, n.x, n.y) : net.addNode(n.x, n.y);
    return ids[i];
  };
  const all = [...ring];
  C.chains.forEach((c, k) => {
    const list = [];
    let a = nodeAt(c.a);
    for (let i = 1; i < c.pts.length; i++) {
      const b = i === c.pts.length - 1 ? nodeAt(c.b) : net.addNode(c.pts[i][0], c.pts[i][1]);
      if (a === b) continue;
      list.push(net.addLine(net.nx[a], net.ny[a], net.nx[b], net.ny[b], 'v', a, b));
      a = b;
    }
    mark(list, k + 1, c.a === c.b);
    all.push(...list);
  });
  for (const { pts } of C.ties) {
    const [a, b] = pts.map(([x, y]) => nearest(all, x, y));
    if (a !== b) all.push(net.addLine(net.nx[a], net.ny[a], net.nx[b], net.ny[b], 'h', a, b));
  }
}

/**
 * 줄이 만나는 길(acc.west·acc.east)과 기기가 놓인 길이 같으면, 구조물 T 에서 줄을 따라 그 길까지 간 뒤 길을 따라 기기까지 가는 거리.
 * 둘레를 한참 돌아야 하면(기기가 칸의 다른 쪽에 있으면) 그 길로 가지 않는다: 어레이 안을 곧장(가로 + 세로) 가는 거리의 두 배를 넘으면 null.
 * @returns {{ c, x: number, route: number } | null} c 는 줄이 나가는 교차점, x 는 구조물에서 나가는 끝
 */
export function alongCorridor(net, acc, dev, T) {
  const D = net.lines[dev.li];
  if (!D || D.chain === undefined) return null;
  const at = D.s + net.project(dev.li, dev.ax, dev.ay);
  let best = null;
  for (const c of [acc.west, acc.east]) {
    const L = c && net.lines[c.li];
    if (!L || L.chain !== D.chain) continue;
    let len = Math.abs(L.s + c.t - at);
    if (D.loop) len = Math.min(len, D.loop - len);
    const x = c.x <= (T.x0 + T.x1) / 2 ? T.x0 : T.x1;
    const route = Math.abs(x - c.x) + len;
    if (!best || route < best.route) best = { c, x, route };
  }
  const direct = Math.max(0, T.x0 - dev.ax, dev.ax - T.x1) + Math.abs(T.y - dev.ay);
  return best && best.route <= 2 * direct + 20 ? best : null;
}

/** 배선도와 DXF 에 그릴 길의 가운데 선: [x1, y1, x2, y2, 폭] 을 이어 붙인 목록 */
export function corridorLines(C) {
  const out = [];
  const add = (pts, wide) => {
    for (let i = 0; i + 1 < pts.length; i++) out.push(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wide(i));
  };
  for (const c of C.chains) add(c.pts, (i) => (c.open ? 3 : Math.max(1, Math.min(8, Number.isFinite(c.w[i]) ? c.w[i] - 1 : 3))));
  for (const t of C.ties) add(t.pts, () => 1);
  return out;
}
