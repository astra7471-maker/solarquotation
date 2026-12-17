// 시험에 쓰는 합성 배치도의 명세(실제 사업 도면이 아니다): 같은 어레이를 전체 배치도 한 장과 확대도 세 장에 또 그린 도면.
// 시트마다 테두리(가로세로 비 1.414)가 있고, 어레이는 경계가 들쭉날쭉한 18줄(2단 × 26열과 2단 × 13열)이다. 견적기의 예제 도면(tools/dwg/make-sample.mjs)과 같은 모양이다.

const MU = 1.134;
const MV = 2.382 * Math.cos((20 * Math.PI) / 180);
const GAP = 0.02;
const FULL = 26 * (MU + GAP) + 0.5;
/** 줄마다 [왼쪽에서 비운 칸, 2단 × 26열 구조물 수, 그 오른쪽 2단 × 13열 구조물 수] */
const ROWS = [[1, 2, 0], [1, 2, 1], [1, 3, 0], [0, 4, 0], [0, 4, 0], [0, 4, 1], [0, 3, 1], [0, 3, 0], [0, 4, 0], [0, 4, 1], [1, 3, 1], [1, 3, 0], [1, 3, 1], [2, 2, 1], [2, 2, 0], [2, 1, 1], [2, 1, 1], [3, 1, 0]];

/**
 * @param o {{ rot?: number, partRot?: number, parts?: number, whole?: number, frames?: boolean, outline?: boolean }}
 *   rot 전체 배치도에서 어레이가 돌아간 각(도), partRot 확대도에서의 각(없으면 rot 과 같다 — 확대도를 종이에 맞춰 돌려 그린 도면),
 *   parts 확대도 세 장을 몇 벌 그릴지, whole 전체 배치도를 몇 장 그릴지, frames 시트 테두리를 그릴지,
 *   outline 모듈 대신 구조물의 외곽만 그릴지(2단 × 26열인 것만)
 * @returns {{ spec: object, modules: number, total: number, centers: number[][] }} modules 는 한 벌의 모듈 수, total 은 도면에 그린 수,
 *   centers 는 첫 전체 배치도의 모듈 가운데(도면 좌표, mm)
 */
export function sheetsSpec({ rot = 8, partRot = rot, parts = 1, whole = 1, frames = true, outline = false } = {}) {
  const K = 1000;
  const items = [];
  const centers = [];
  const sheet = (X, Y, w, u0, v0, from, to, deg, keep) => {
    const h = w / Math.SQRT2;
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    if (frames) items.push({ t: 'poly', layer: 'SHEET', pts: [X, Y, X + w, Y, X + w, Y + h, X, Y + h].map((v) => v * K), closed: true });
    let n = 0;
    const place = (u, v) => [(X + u * c - v * s) * K, (Y + u * s + v * c) * K];
    ROWS.forEach(([skip, big, small], r) => {
      if (r < from || r >= to) return;
      for (let t = 0; outline && t < big; t++) {
        const [u, v, hl, hd] = [u0 + (skip + t) * FULL + (26 * (MU + GAP) - GAP) / 2, v0 + r * 9, (26 * (MU + GAP) - GAP) / 2, MV + GAP / 2];
        items.push({ t: 'poly', layer: 'MODULE', pts: [[-hl, -hd], [hl, -hd], [hl, hd], [-hl, hd]].flatMap(([a, b]) => place(u + a, v + b)), closed: true });
        if (keep) centers.push(place(u, v));
        n += 52;
      }
      for (let t = 0; !outline && t < big + small; t++) {
        for (let i = 0; i < (t < big ? 26 : 13); i++) {
          for (const side of [1, -1]) {
            const u = u0 + (skip + t) * FULL + MU / 2 + i * (MU + GAP);
            const v = v0 + r * 9 + (side * (MV + GAP)) / 2;
            const [x, y] = place(u, v);
            items.push({ t: 'insert', layer: 'MODULE', block: 'PV_MODULE', x, y, rot: a });
            if (keep) centers.push([x, y]);
            n += 1;
          }
        }
      }
    });
    return n;
  };
  let modules = 0;
  let total = 0;
  for (let k = 0; k < whole; k++) {
    modules = sheet(0, k * 400, 400, 130, 35, 0, 18, rot, k === 0);
    total += modules;
  }
  for (let k = 0; k < parts; k++) [[0, 6], [6, 12], [12, 18]].forEach(([from, to], i) => (total += sheet(600 + i * 300, k * 300, 260, 70, 45 - from * 9, from, to, partRot, false)));
  const half = [(-MU / 2) * K, (-MV / 2) * K, (MU / 2) * K, (-MV / 2) * K, (MU / 2) * K, (MV / 2) * K, (-MU / 2) * K, (MV / 2) * K];
  return {
    spec: {
      format: 'dwg',
      version: 'AC1027',
      units: 4,
      layers: [{ name: 'MODULE', color: 5 }, { name: 'SHEET', color: 7 }],
      style: { name: 'NOTE', font: 'malgun.ttf' },
      blocks: [{ name: 'PV_MODULE', items: [{ t: 'poly', layer: 'MODULE', pts: half, closed: true }] }],
      items,
    },
    modules,
    total,
    centers,
  };
}
