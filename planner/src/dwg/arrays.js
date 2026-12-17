// 모듈 → 구조물(붙어 있는 모듈 묶음) → 줄 → 블록(도로로 갈린 구획)
//
// 좌표는 모두 m. 모듈은 평면에서 본 직사각형 { cx, cy, long, short, ang } 이다(ang = 긴 변의 방향).
// 계산은 "줄 방향을 u, 그 직각을 v 로 하는 좌표"에서 한다. 도면이 돌아가 있어도 같은 방식으로 풀린다.

export const ARRAY_DEFAULTS = {
  gapTol: 0.12, // 이 간격(m) 안으로 붙어 있으면 같은 구조물로 본다
  rowBreak: 2.5, // 같은 줄에서 구조물 사이가 이보다 벌어지면(m) 다른 줄 조각으로 본다
  rowJump: 0, // 같은 블록으로 볼 줄 사이 간격(m). 0 이면 보통 줄 간격의 2배
  rowAxis: 'auto', // 줄 방향: 'auto' | 'long'(모듈 긴 변 방향) | 'short'
};

/** 각도 묶기: 긴 변 방향이 같은(±3°) 모듈끼리 한 무리로 */
function orientationGroups(modules) {
  const bins = new Array(180).fill(0);
  const binOf = (m) => ((Math.round((m.ang * 180) / Math.PI) % 180) + 180) % 180;
  for (const m of modules) bins[binOf(m)] += 1;
  const left = new Set(modules.map((_, i) => i));
  const groups = [];
  for (let pass = 0; pass < 8 && left.size; pass += 1) {
    let peak = 0;
    for (let b = 1; b < 180; b += 1) if (bins[b] > bins[peak]) peak = b;
    if (!bins[peak]) break;
    const ids = [];
    let sx = 0;
    let sy = 0;
    for (const i of left) {
      const b = binOf(modules[i]);
      const d = Math.min((b - peak + 180) % 180, (peak - b + 180) % 180);
      if (d <= 3) {
        ids.push(i);
        sx += Math.cos(2 * modules[i].ang);
        sy += Math.sin(2 * modules[i].ang);
      }
    }
    for (const i of ids) {
      left.delete(i);
      bins[binOf(modules[i])] -= 1;
    }
    if (ids.length) groups.push({ ids, ang: Math.atan2(sy, sx) / 2 });
  }
  return { groups, stray: left.size };
}

const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1];
};

class UnionFind {
  constructor(n) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i += 1) this.p[i] = i;
  }
  find(i) {
    const p = this.p;
    while (p[i] !== i) {
      p[i] = p[p[i]];
      i = p[i];
    }
    return i;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p[ra] = rb;
  }
}

/**
 * 한 방향 무리의 모듈을 구조물 → 줄 → 줄 조각 → 블록으로 정리한다.
 *   구조물  붙어 있는 모듈 묶음(단과 열로 정리)
 *   줄      v 가 같은 구조물들
 *   줄 조각 통로(rowBreak 보다 넓은 틈) 없이 이어진 구조물들. 스트링을 꿰는 단위다
 *   블록    위아래로 이웃한 줄 조각끼리 이어진 덩어리(도로로 갈린 구획)
 * 좌표는 줄 방향을 u, 그 직각을 v 로 한다(alpha = u 축이 도면 x 축과 이루는 각).
 */
function buildField(modules, ids, ang, opts) {
  const mL = median(ids.map((i) => modules[i].long));
  const mS = median(ids.map((i) => modules[i].short));
  const c0 = Math.cos(ang);
  const s0 = Math.sin(ang);
  // 긴 변 방향을 x' 로 하는 좌표
  const px = new Float64Array(ids.length);
  const py = new Float64Array(ids.length);
  ids.forEach((id, k) => {
    const m = modules[id];
    px[k] = m.cx * c0 + m.cy * s0;
    py[k] = -m.cx * s0 + m.cy * c0;
  });

  // 붙어 있는 모듈끼리 잇는다
  const tol = opts.gapTol;
  const cell = Math.max(mL, mS) + tol + 0.01;
  const grid = new Map();
  const keyOf = (x, y) => `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
  for (let k = 0; k < ids.length; k += 1) {
    const key = keyOf(px[k], py[k]);
    const list = grid.get(key);
    if (list) list.push(k);
    else grid.set(key, [k]);
  }
  const uf = new UnionFind(ids.length);
  for (let k = 0; k < ids.length; k += 1) {
    const gx = Math.floor(px[k] / cell);
    const gy = Math.floor(py[k] / cell);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const list = grid.get(`${gx + dx}:${gy + dy}`);
        if (!list) continue;
        for (const j of list) {
          if (j <= k) continue;
          const ax = Math.abs(px[j] - px[k]);
          const ay = Math.abs(py[j] - py[k]);
          const alongX = ay <= 0.3 * mS && ax >= 0.9 * mL && ax <= mL + tol;
          const alongY = ax <= 0.3 * mL && ay >= 0.9 * mS && ay <= mS + tol;
          if (alongX || alongY) uf.union(k, j);
        }
      }
    }
  }
  const comp = new Map();
  for (let k = 0; k < ids.length; k += 1) {
    const r = uf.find(k);
    const list = comp.get(r);
    if (list) list.push(k);
    else comp.set(r, [k]);
  }

  // 줄 방향: 구조물이 길게 뻗은 쪽
  let vote = 0;
  for (const list of comp.values()) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const k of list) {
      if (px[k] < x0) x0 = px[k];
      if (px[k] > x1) x1 = px[k];
      if (py[k] < y0) y0 = py[k];
      if (py[k] > y1) y1 = py[k];
    }
    const ex = x1 - x0 + mL;
    const ey = y1 - y0 + mS;
    if (Math.abs(ex - ey) > 0.05 * Math.max(ex, ey)) vote += (ex > ey ? 1 : -1) * list.length;
  }
  let alongLong = vote >= 0;
  if (opts.rowAxis === 'long') alongLong = true;
  if (opts.rowAxis === 'short') alongLong = false;
  let alpha = alongLong ? ang : ang + Math.PI / 2;
  // u 가 오른쪽(또는 위)을 향하게 (-90°, 90°] 로
  alpha = Math.atan2(Math.sin(alpha), Math.cos(alpha));
  if (alpha > Math.PI / 2 + 1e-9) alpha -= Math.PI;
  if (alpha <= -Math.PI / 2 + 1e-9) alpha += Math.PI;
  const ca = Math.cos(alpha);
  const sa = Math.sin(alpha);
  const mu = alongLong ? mL : mS;
  const mv = alongLong ? mS : mL;

  const mods = ids.map((id) => {
    const m = modules[id];
    return { id, u: m.cx * ca + m.cy * sa, v: -m.cx * sa + m.cy * ca };
  });

  // 구조물: 단(v 가 같은 줄)과 그 안의 모듈 순서
  const tables = [];
  for (const list of comp.values()) {
    const sorted = list.map((k) => mods[k]).sort((a, b) => b.v - a.v || a.u - b.u);
    const tiers = [];
    for (const m of sorted) {
      const tier = tiers[tiers.length - 1];
      if (tier && Math.abs(tier[0].v - m.v) <= 0.5 * mv) tier.push(m);
      else tiers.push([m]);
    }
    for (const tier of tiers) tier.sort((a, b) => a.u - b.u);
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const m of sorted) {
      if (m.u < u0) u0 = m.u;
      if (m.u > u1) u1 = m.u;
      if (m.v < v0) v0 = m.v;
      if (m.v > v1) v1 = m.v;
    }
    tables.push({ tiers, count: sorted.length, u0: u0 - mu / 2, u1: u1 + mu / 2, v0: v0 - mv / 2, v1: v1 + mv / 2, vc: (v0 + v1) / 2, uc: (u0 + u1) / 2 });
  }

  // 줄 조각: v 가 같고 통로 없이 이어진 구조물들. 위(v 큰 쪽)부터
  tables.sort((a, b) => b.vc - a.vc || a.u0 - b.u0);
  const lanes = [];
  for (const t of tables) {
    const lane = lanes[lanes.length - 1];
    if (lane && Math.abs(lane.vRef - t.vc) <= 0.5 * (t.v1 - t.v0)) lane.tables.push(t);
    else lanes.push({ vRef: t.vc, tables: [t] });
  }
  const segments = [];
  const gapsU = [];
  for (const [li, lane] of lanes.entries()) {
    lane.tables.sort((a, b) => a.u0 - b.u0);
    let seg = null;
    for (const t of lane.tables) {
      const gap = seg ? t.u0 - seg.u1 : 0;
      if (seg && gap > 0) gapsU.push(gap);
      if (!seg || gap > opts.rowBreak) {
        const prev = seg;
        seg = { tables: [], u0: t.u0, u1: t.u1, v0: t.v0, v1: t.v1, above: [], below: [], row: li, left: null, right: null };
        if (prev) {
          // 같은 줄에서 통로를 사이에 둔 이웃
          prev.right = { seg, gap };
          seg.left = { seg: prev, gap };
        }
        segments.push(seg);
      }
      seg.tables.push(t);
      t.seg = seg;
      seg.u1 = Math.max(seg.u1, t.u1);
      seg.v0 = Math.min(seg.v0, t.v0);
      seg.v1 = Math.max(seg.v1, t.v1);
    }
  }
  for (const seg of segments) seg.vc = (seg.v0 + seg.v1) / 2;
  tables.forEach((t, i) => {
    t.id = i;
    // 열: u 가 같은 모듈끼리(윗단부터)
    const cols = new Map();
    t.tiers.forEach((tier, ti) => {
      for (const m of tier) {
        m.tier = ti;
        m.table = t;
        const key = Math.round((m.u - t.u0) / mu - 0.5);
        const col = cols.get(key);
        if (col) col.push(m);
        else cols.set(key, [m]);
      }
    });
    t.cols = [...cols.entries()].sort((a, b) => a[0] - b[0]).map(([, col]) => col);
  });

  // 위아래 이웃: u 범위가 겹치는 줄 조각 가운데 가장 가까운 것까지의 간격
  const byV = [...segments].sort((a, b) => b.vc - a.vc);
  const depth = median(tables.map((t) => t.v1 - t.v0));
  const reach = 40; // 이보다 먼 것은 이웃으로 보지 않는다(m)
  const gapsV = [];
  for (let i = 0; i < byV.length; i += 1) {
    const a = byV[i];
    let nearest = Infinity;
    for (let j = i + 1; j < byV.length; j += 1) {
      const b = byV[j];
      const gap = a.v0 - b.v1;
      if (gap > reach) break;
      if (gap < -0.25 * depth) continue;
      const overlap = Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0);
      if (overlap <= 0) continue;
      const g = Math.max(gap, 0);
      a.below.push({ seg: b, gap: g, overlap });
      b.above.push({ seg: a, gap: g, overlap });
      if (g < nearest) nearest = g;
    }
    if (nearest < Infinity) gapsV.push(nearest);
  }
  const gapV = median(gapsV);

  // 블록: 바로 이웃한 줄끼리(통로를 건너지 않고) 이어진 줄 조각 묶음. 스트링은 블록 안에서만 엮는다
  const jump = opts.rowJump > 0 ? opts.rowJump : Math.max(2 * gapV, gapV + 3);
  const index = new Map(segments.map((seg, i) => [seg, i]));
  const uf2 = new UnionFind(segments.length);
  for (const a of segments) {
    for (const link of a.below.concat(a.above)) {
      const need = Math.min(3 * mu, 0.5 * Math.min(a.u1 - a.u0, link.seg.u1 - link.seg.u0));
      link.ok = link.gap <= jump && link.overlap >= need;
      if (link.ok) uf2.union(index.get(a), index.get(link.seg));
    }
    // 같은 줄의 통로 건너편도, 줄 사이를 넘는 것만큼 가까우면 같은 블록으로 본다
    for (const link of [a.left, a.right]) {
      if (!link) continue;
      link.ok = link.gap <= jump;
      if (link.ok) uf2.union(index.get(a), index.get(link.seg));
    }
  }
  const blockMap = new Map();
  segments.forEach((seg, i) => {
    const r = uf2.find(i);
    const list = blockMap.get(r);
    if (list) list.push(seg);
    else blockMap.set(r, [seg]);
  });
  const blocks = [...blockMap.values()].map((segs) => {
    segs.sort((a, b) => b.vc - a.vc || a.u0 - b.u0);
    // 블록 안의 줄(같은 높이의 조각들)
    const rows = [];
    for (const seg of segs) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row[0].vc - seg.vc) <= 0.5 * depth) row.push(seg);
      else rows.push([seg]);
    }
    for (const row of rows) row.sort((a, b) => a.u0 - b.u0);
    return { rows, vc: segs[0].vc, u0: Math.min(...segs.map((x) => x.u0)) };
  });
  blocks.sort((a, b) => b.vc - a.vc || a.u0 - b.u0);
  blocks.forEach((block, bi) => {
    block.id = bi;
    block.rows.forEach((row, ri) => {
      for (const seg of row) {
        seg.block = bi;
        seg.lane = ri;
      }
    });
  });
  return { alpha, mu, mv, mods, tables, segments, blocks, lanes: lanes.length, gapU: median(gapsU), gapV, depth, jump };
}

/** 구조물 모듈 수에서 직렬 수를 고른다: 가장 흔한 구조물을 나머지 없이 나누는 수 중 16~34 범위의 가장 큰 수 */
export function suggestPerString(tableCounts) {
  const freq = new Map();
  for (const c of tableCounts) freq.set(c, (freq.get(c) || 0) + c);
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  for (const c of ranked.slice(0, 3)) {
    for (let n = 34; n >= 16; n -= 1) if (c % n === 0) return n;
  }
  return 26;
}

export { buildField, orientationGroups };
