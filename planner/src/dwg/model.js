// 읽어 들인 도면(JSON)을 계산용 모델로 바꾼다.
//
// - 도면에서 "같은 크기 직사각형"을 모아 묶음(class)으로 만든다. 모듈 배치도라면 모듈이 가장 많은 묶음이다.
// - 모듈 크기에 맞는 길이 단위(m / mm / cm)를 고른다.
// - 좌표를 "도면 가운데를 원점으로 한 m"로 바꾼다. 큰 좌표(TM 좌표, mm 도면)에서 생기는 오차를 피하려는 것이다.

export const UNIT_SCALE = { m: 1, mm: 0.001, cm: 0.01 };

/** $INSUNITS 값 → 단위 이름 */
export function unitOfInsunits(code) {
  return { 4: 'mm', 5: 'cm', 6: 'm' }[code] || null;
}

/**
 * 점 열이 직사각형이면 { cx, cy, long, short, ang } 를, 아니면 null 을 돌려준다.
 * ang 은 긴 변의 방향(0 ~ π).
 */
export function rectOfPath(p, closed) {
  let n = p.length >> 1;
  if (n < 4 || n > 9) return null;
  const span = Math.abs(p[0] - p[4]) + Math.abs(p[1] - p[5]) + Math.abs(p[2] - p[0]) + Math.abs(p[3] - p[1]);
  const eps = span * 1e-7;
  // 처음 점으로 되돌아와 끝나는 열린 폴리라인도 닫힌 것으로 본다
  if (Math.abs(p[0] - p[2 * n - 2]) <= eps && Math.abs(p[1] - p[2 * n - 1]) <= eps) n -= 1;
  else if (!closed) return null;
  if (n < 4) return null;
  // 겹친 점과 한 직선 위의 점을 덜어 낸다
  const xs = [];
  const ys = [];
  for (let i = 0; i < n; i += 1) {
    const x = p[2 * i];
    const y = p[2 * i + 1];
    const k = xs.length;
    if (k && Math.abs(x - xs[k - 1]) <= eps && Math.abs(y - ys[k - 1]) <= eps) continue;
    xs.push(x);
    ys.push(y);
  }
  if (xs.length > 4) {
    for (let pass = 0; pass < 2 && xs.length > 4; pass += 1) {
      for (let i = 0; i < xs.length && xs.length > 4; i += 1) {
        const k = xs.length;
        const ax = xs[(i + k - 1) % k];
        const ay = ys[(i + k - 1) % k];
        const bx = xs[(i + 1) % k];
        const by = ys[(i + 1) % k];
        const cross = (xs[i] - ax) * (by - ay) - (ys[i] - ay) * (bx - ax);
        if (Math.abs(cross) <= 1e-6 * ((bx - ax) ** 2 + (by - ay) ** 2)) {
          xs.splice(i, 1);
          ys.splice(i, 1);
          i -= 1;
        }
      }
    }
  }
  if (xs.length !== 4) return null;
  const e0x = xs[1] - xs[0];
  const e0y = ys[1] - ys[0];
  const e1x = xs[2] - xs[1];
  const e1y = ys[2] - ys[1];
  const e2x = xs[3] - xs[2];
  const e2y = ys[3] - ys[2];
  const a = Math.hypot(e0x, e0y);
  const b = Math.hypot(e1x, e1y);
  if (!(a > 0) || !(b > 0)) return null;
  const big = Math.max(a, b);
  // 마주 보는 변이 같고(평행사변형) 이웃한 변이 직각
  if (Math.hypot(e0x + e2x, e0y + e2y) > 0.01 * big) return null;
  if (Math.abs(e0x * e1x + e0y * e1y) > 0.02 * a * b) return null;
  let ang = a >= b ? Math.atan2(e0y, e0x) : Math.atan2(e1y, e1x);
  ang = ((ang % Math.PI) + Math.PI) % Math.PI;
  return { cx: (xs[0] + xs[1] + xs[2] + xs[3]) / 4, cy: (ys[0] + ys[1] + ys[2] + ys[3]) / 4, long: big, short: Math.min(a, b), ang };
}

/** 블록 삽입 하나가 차지하는 직사각형(블록의 범위 상자를 변환한 것) */
export function rectOfInsert(bbox, m) {
  const w = bbox[2] - bbox[0];
  const h = bbox[3] - bbox[1];
  if (!(w > 0) || !(h > 0)) return null;
  const ex = [m[0] * w, m[1] * w];
  const ey = [m[2] * h, m[3] * h];
  const lx = Math.hypot(ex[0], ex[1]);
  const ly = Math.hypot(ey[0], ey[1]);
  if (!(lx > 0) || !(ly > 0)) return null;
  if (Math.abs(ex[0] * ey[0] + ex[1] * ey[1]) > 0.02 * lx * ly) return null;
  const mx = (bbox[0] + bbox[2]) / 2;
  const my = (bbox[1] + bbox[3]) / 2;
  let ang = lx >= ly ? Math.atan2(ex[1], ex[0]) : Math.atan2(ey[1], ey[0]);
  ang = ((ang % Math.PI) + Math.PI) % Math.PI;
  return { cx: m[0] * mx + m[2] * my + m[4], cy: m[1] * mx + m[3] * my + m[5], long: Math.max(lx, ly), short: Math.min(lx, ly), ang };
}

const LOG_STEP = Math.log(1.012);

/**
 * 같은 크기 직사각형 묶음을 만든다(도면 단위 그대로).
 * 닫힌 사각 폴리라인과, 블록 삽입(블록 범위 상자) 두 가지에서 찾는다.
 * @param {object} drawing 읽어 들인 도면
 * @param {{ hidden?: Set<number> }} [opts] 빼고 볼 레이어 번호
 */
export function rectClasses(drawing, opts = {}) {
  const hidden = opts.hidden || new Set();
  const byKey = new Map();
  const classes = [];

  function classFor(prefix, long, short) {
    const ql = Math.round(Math.log(long) / LOG_STEP);
    const qs = Math.round(Math.log(short) / LOG_STEP);
    for (let dl = -1; dl <= 1; dl += 1) {
      for (let ds = -1; ds <= 1; ds += 1) {
        const found = byKey.get(`${prefix}|${ql + dl}|${qs + ds}`);
        if (found) return found;
      }
    }
    const cls = { id: classes.length, source: prefix === 'P' ? 'path' : 'block', block: prefix === 'P' ? null : prefix.slice(2), count: 0, dup: 0, long: 0, short: 0, items: [], layers: new Map(), seen: new Set() };
    byKey.set(`${prefix}|${ql}|${qs}`, cls);
    classes.push(cls);
    return cls;
  }

  function add(prefix, rect, layer) {
    if (!rect || !(rect.short > 0) || rect.long / rect.short > 400) return;
    const cls = classFor(prefix, rect.long, rect.short);
    // 같은 자리에 겹쳐 그려진 도형은 한 번만 센다
    const e = rect.short * 0.05;
    const key = `${Math.round(rect.cx / e)}:${Math.round(rect.cy / e)}`;
    if (cls.seen.has(key)) {
      cls.dup += 1;
      return;
    }
    cls.seen.add(key);
    cls.items.push(rect);
    cls.count += 1;
    cls.layers.set(layer, (cls.layers.get(layer) || 0) + 1);
  }

  for (const path of drawing.paths) {
    if (hidden.has(path.l)) continue;
    const n = path.p.length >> 1;
    if (n < 4 || n > 9) continue;
    add('P', rectOfPath(path.p, path.z), path.l);
  }
  for (const ins of drawing.inserts || []) {
    if (hidden.has(ins.l)) continue;
    const block = drawing.blocks[ins.n];
    if (!block || !block.bbox) continue;
    add(`B:${block.name}`, rectOfInsert(block.bbox, ins.m), ins.l);
  }

  for (const cls of classes) {
    delete cls.seen;
    const longs = cls.items.map((r) => r.long).sort((a, b) => a - b);
    const shorts = cls.items.map((r) => r.short).sort((a, b) => a - b);
    cls.long = longs[longs.length >> 1];
    cls.short = shorts[shorts.length >> 1];
  }
  return classes.filter((c) => c.count >= 2).sort((a, b) => b.count - a.count);
}

/** 이 크기(m)가 태양광 모듈 하나로 볼 만한가. 경사 때문에 평면에서 짧아진 것까지 감안한다 */
export function looksLikeModule(longM, shortM) {
  return longM >= 1.2 && longM <= 2.75 && shortM >= 0.6 && shortM <= 1.45 && longM / shortM >= 1.2;
}

/** 이 크기(m)가 구조물(모듈 여러 장을 얹은 한 대)로 볼 만한가 */
export function looksLikeTable(longM, shortM) {
  return longM >= 4 && longM <= 150 && shortM >= 1.2 && shortM <= 9 && longM / shortM >= 1.8;
}

/**
 * 모듈(또는 구조물)로 볼 묶음과 길이 단위를 고른다.
 * 모듈 크기 사각형이 가장 많은 묶음을 고르되, 구조물 묶음이 훨씬 넓은 면적을 덮으면
 * (모듈 사각형은 상세도에만 있는 경우) 구조물 묶음을 고른다.
 * @returns {{ cls, unit: string, kind: 'module'|'table' } | null}
 */
export function pickModuleClass(classes, insunits) {
  const hint = unitOfInsunits(insunits);
  let bestModule = null;
  let bestTable = null;
  for (const cls of classes) {
    for (const unit of ['m', 'mm', 'cm']) {
      const s = UNIT_SCALE[unit];
      const L = cls.long * s;
      const S = cls.short * s;
      const bonus = unit === hint ? 1.05 : unit === 'cm' ? 0.5 : 1;
      if (cls.count >= 8 && looksLikeModule(L, S)) {
        const score = cls.count * bonus;
        if (!bestModule || score > bestModule.score) bestModule = { cls, unit, kind: 'module', score, area: cls.count * L * S };
      }
      if (cls.count >= 3 && looksLikeTable(L, S)) {
        const score = cls.count * L * S * bonus;
        if (!bestTable || score > bestTable.score) bestTable = { cls, unit, kind: 'table', score, area: cls.count * L * S };
      }
    }
  }
  if (bestModule && bestTable && bestTable.unit === bestModule.unit && bestTable.area > 3 * bestModule.area) return bestTable;
  return bestModule || bestTable;
}

/** 모듈을 찾지 못했을 때: 도면 크기로 단위를 어림한다(부지 한 변이 2만 단위를 넘으면 mm) */
export function guessUnitByExtent(drawing) {
  const hint = unitOfInsunits(drawing.units);
  const xs = [];
  const ys = [];
  const step = Math.max(1, Math.floor(drawing.paths.length / 20000));
  for (let i = 0; i < drawing.paths.length; i += step) {
    const p = drawing.paths[i].p;
    xs.push(p[0]);
    ys.push(p[1]);
  }
  if (xs.length < 2) return hint || 'm';
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const q = (v, t) => v[Math.min(v.length - 1, Math.floor(v.length * t))];
  const span = Math.max(q(xs, 0.95) - q(xs, 0.05), q(ys, 0.95) - q(ys, 0.05));
  if (span > 20000) return 'mm';
  return hint === 'mm' && span > 5000 ? 'mm' : 'm';
}

/**
 * 좌표를 "원점을 옮긴 m"로 바꾼다(도면 객체와 묶음을 그 자리에서 고친다).
 * 그 뒤로는 도면·묶음·삽입 변환이 모두 m 이다. 되돌릴 때: 도면 좌표 = 값 / scale + origin
 * @param {object} drawing 읽어 들인 도면
 * @param {string} unit 'm' | 'mm' | 'cm'
 * @param {object[]} [classes] rectClasses 의 결과(도면 단위)
 */
export function normalize(drawing, unit, classes = []) {
  const scale = UNIT_SCALE[unit];
  // 멀리 떨어진 도형에 끌려가지 않게 가운데값을 원점으로
  const xs = [];
  const ys = [];
  const step = Math.max(1, Math.floor(drawing.paths.length / 50000));
  for (let i = 0; i < drawing.paths.length; i += step) {
    const p = drawing.paths[i].p;
    xs.push(p[0]);
    ys.push(p[1]);
  }
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const origin = xs.length ? [Math.round(xs[xs.length >> 1]), Math.round(ys[ys.length >> 1])] : [0, 0];
  const model = { drawing, unit, scale: 1, origin: [0, 0] };
  transform(model, classes, origin, scale);
  model.unit = unit;
  return model;
}

/** 길이 단위를 바꾼다(이미 정리된 모델을 다시 잰다) */
export function rescale(model, classes, unit) {
  const k = UNIT_SCALE[unit] / model.scale;
  if (k !== 1) transform(model, classes, [0, 0], k);
  model.unit = unit;
  return model;
}

// 모든 좌표에 (값 - shift) × k 를 적용한다
function transform(model, classes, shift, k) {
  const { drawing } = model;
  const [sx, sy] = shift;
  for (const path of drawing.paths) {
    const p = path.p;
    let minx = Infinity;
    let miny = Infinity;
    let maxx = -Infinity;
    let maxy = -Infinity;
    for (let i = 0; i < p.length; i += 2) {
      const x = (p[i] - sx) * k;
      const y = (p[i + 1] - sy) * k;
      p[i] = x;
      p[i + 1] = y;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
    }
    path.bb = [minx, miny, maxx, maxy];
  }
  for (const t of drawing.texts) {
    t.x = (t.x - sx) * k;
    t.y = (t.y - sy) * k;
    t.h *= k;
  }
  for (const ins of drawing.inserts || []) {
    const m = ins.m;
    m[0] *= k;
    m[1] *= k;
    m[2] *= k;
    m[3] *= k;
    m[4] = (m[4] - sx) * k;
    m[5] = (m[5] - sy) * k;
  }
  for (const cls of classes) {
    cls.long *= k;
    cls.short *= k;
    for (const r of cls.items) {
      r.cx = (r.cx - sx) * k;
      r.cy = (r.cy - sy) * k;
      r.long *= k;
      r.short *= k;
    }
  }
  // 도면 좌표 = 모델 좌표 / scale + origin 이 계속 성립하게
  model.origin = [model.origin[0] + sx / model.scale, model.origin[1] + sy / model.scale];
  model.scale *= k;
}

/** 모델 좌표(m) → 도면 좌표 */
export function toDrawing(model, x, y) {
  return [x / model.scale + model.origin[0], y / model.scale + model.origin[1]];
}

/** MTEXT 서식 코드를 걷어 낸 글자 */
export function plainText(s) {
  return String(s)
    .replace(/\\P/g, ' ')
    .replace(/\\[ACFHQTWfacfhqtw][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\S([^;]*);/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/%%[uUoOcCdDpP]/g, '')
    .trim();
}

/**
 * 구조물 외곽만 그려진 도면: 구조물 사각형을 "단 × 열" 모듈로 나눈다(모듈 사이 틈은 없는 것으로).
 * 줄 방향은 구조물의 긴 변이다.
 */
export function expandTables(items, tiers, cols) {
  const out = [];
  const nt = Math.max(1, Math.round(tiers));
  const nc = Math.max(1, Math.round(cols));
  for (const r of items) {
    const c = Math.cos(r.ang);
    const s = Math.sin(r.ang);
    const mu = r.long / nc;
    const mv = r.short / nt;
    // 모듈의 긴 변 방향: 열 폭이 단 높이보다 길면 줄 방향 그대로, 아니면 직각
    const ang = mu >= mv ? r.ang : (r.ang + Math.PI / 2) % Math.PI;
    for (let i = 0; i < nc; i += 1) {
      for (let j = 0; j < nt; j += 1) {
        const u = -r.long / 2 + (i + 0.5) * mu;
        const v = -r.short / 2 + (j + 0.5) * mv;
        out.push({ cx: r.cx + u * c - v * s, cy: r.cy + u * s + v * c, long: Math.max(mu, mv), short: Math.min(mu, mv), ang });
      }
    }
  }
  return out;
}

/** 구조물 한 대의 단·열 수 어림(세로로 세운 모듈 기준: 평면 높이 약 2.2 m, 폭 약 1.15 m) */
export function guessTableGrid(longM, shortM) {
  return { tiers: Math.max(1, Math.round(shortM / 2.2)), cols: Math.max(1, Math.round(longM / 1.15)) };
}
