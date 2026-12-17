// 예제 도면(모듈 배치도)을 만드는 명세. 시험(planner/test)과 화면 점검(tools/check.mjs)에서만 쓴다.
//
// 실제 배치도를 흉내 낸다: 2단 × 26열 구조물(모듈 52매 = 26직렬 2스트링)이 줄지어 있고, 왼쪽 경계가 비스듬해
// 줄 길이가 제각각이며(모자라는 자리는 반쪽 구조물 2단 × 13열), 가운데 도로로 두 구역이 나뉘고,
// 아래 구역에는 줄을 가로지르는 관리 통로가 있다. 인버터가 놓일 자리 네 곳이 "TR1 / 인버터 1~2" 처럼 적혀 있다
// (위 구역은 변압기 1 의 인버터 5대, 아래 구역은 변압기 2 의 인버터 4대).

/**
 * @param {object} [o]
 * @param {'mm'|'m'} [o.unit]
 * @param {number} [o.rotate] 도면 전체를 돌리는 각(도)
 * @param {boolean} [o.asBlocks] 모듈을 블록 삽입으로 그릴지
 * @param {number} [o.rows] 구역마다 줄 수(기본 10)
 * @param {number} [o.watt]
 * @returns {{ spec: object, modules: number }}
 */
export function sampleSpec(o = {}) {
  const unit = o.unit || 'mm';
  const k = unit === 'mm' ? 1000 : 1;
  const rot = ((o.rotate ?? 12) * Math.PI) / 180;
  const rows = o.rows || 10;
  const watt = o.watt || 640;
  const mu = 1.134; // 줄 방향 모듈 폭(m)
  const mv = 2.382 * Math.cos((20 * Math.PI) / 180); // 경사 20° 를 평면에서 본 길이
  const gap = 0.02;
  const pitch = 9.0;
  const ox = 235000;
  const oy = 412000; // 좌표가 큰 도면(TM 좌표)을 흉내 낸다
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const at = (u, v) => [(ox + u * c - v * s) * k, (oy + u * s + v * c) * k];
  const items = [];
  const blocks = [];
  if (o.asBlocks) {
    blocks.push({ name: 'PV_MODULE', items: [{ t: 'poly', layer: 'MODULE', pts: [(-mu / 2) * k, (-mv / 2) * k, (mu / 2) * k, (-mv / 2) * k, (mu / 2) * k, (mv / 2) * k, (-mu / 2) * k, (mv / 2) * k], closed: true }] });
  }
  let modules = 0;
  const addModule = (u, v) => {
    modules += 1;
    if (o.asBlocks) {
      const [x, y] = at(u, v);
      items.push({ t: 'insert', layer: 'MODULE', block: 'PV_MODULE', x, y, rot });
      return;
    }
    const pts = [];
    for (const [du, dv] of [[-mu / 2, -mv / 2], [mu / 2, -mv / 2], [mu / 2, mv / 2], [-mu / 2, mv / 2]]) pts.push(...at(u + du, v + dv));
    items.push({ t: 'poly', layer: 'MODULE', pts, closed: true });
  };
  const addTable = (u0, v, cols) => {
    for (let i = 0; i < cols; i += 1) {
      const u = u0 + mu / 2 + i * (mu + gap);
      addModule(u, v + (mv + gap) / 2);
      addModule(u, v - (mv + gap) / 2);
    }
  };
  const COLS = 26; // 구조물 한 대의 열 수
  const full = COLS * (mu + gap) - gap; // 구조물 길이(m)
  const half = (COLS / 2) * (mu + gap) - gap;
  const tableGap = 0.5; // 같은 줄의 구조물 사이(m)
  const aisle = 5; // 아래 구역의 관리 통로 폭(m)
  const road = 8; // 구역 사이 도로 폭(m)
  const right = 162; // 오른쪽 경계(곧다)
  const slant = 0.3; // 왼쪽 경계가 아래로 갈수록 오른쪽으로 들어오는 정도(줄 간격 1 m 당)
  const edge = [];
  let v = 0;
  for (let zone = 0; zone < 2; zone += 1) {
    for (let r = 0; r < rows; r += 1) {
      // 오른쪽 경계에서부터 왼쪽으로 채운다. 아래 구역은 오른쪽 두 대 다음에 통로를 둔다
      const left = 4 + slant * -v;
      let u = right - 3;
      let placed = 0;
      for (;;) {
        const need = full + (placed ? tableGap : 0) + (zone === 1 && placed === 2 ? aisle - tableGap : 0);
        if (u - need < left) break;
        u -= need;
        addTable(u, v, COLS);
        placed += 1;
      }
      // 남은 자리에 반쪽 구조물
      if (u - (half + tableGap) >= left) {
        u -= half + tableGap;
        addTable(u, v, COLS / 2);
      }
      edge.push([left - 3, v]);
      v -= pitch;
    }
    v -= road;
  }
  const top = pitch * 0.7;
  const bottom = v + road + pitch * 0.3;
  const boundary = [];
  const first = edge[0];
  const last = edge[edge.length - 1];
  for (const [u, w] of [[first[0] - slant * top, top], [right, top], [right, bottom], [last[0] + slant * (last[1] - bottom), bottom]]) boundary.push(...at(u, w));
  items.push({ t: 'poly', layer: 'SITE', pts: boundary, closed: true });
  // 도로: 위 구역의 마지막 줄과 아래 구역의 첫 줄 사이
  const roadV = -(rows - 1) * pitch - (pitch + road) / 2;
  for (const d of [-0.375 * road, 0.375 * road]) {
    items.push({ t: 'line', layer: 'ROAD', pts: [...at(4 + slant * -(roadV + d) - 3, roadV + d), ...at(right, roadV + d)] });
  }
  const [tx, ty] = at(0, top + 6);
  items.push({ t: 'text', layer: 'NOTE', x: tx, y: ty, h: 2.5 * k, rot, text: `예제 모듈 배치도 · 모듈 ${watt}W` });
  // 인버터 자리 표기: 줄과 줄 사이 빈 곳에 변압기 이름과 그 자리의 인버터 번호를 두 줄로 적는다
  const widthOf = (text, h) => [...text].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e7f ? h : ch === ' ' ? 0.35 * h : 0.62 * h), 0);
  const label = (u, w, text, h) => {
    const [x, y] = at(u - widthOf(text, h) / 2, w);
    items.push({ t: 'text', layer: 'INVERTER', x, y, h: h * k, rot, text });
  };
  const upper = -(Math.floor(rows / 2) - 0.5) * pitch;
  const lower = upper - rows * pitch - road;
  for (const [u, w, tr, range] of [[45, upper, 'TR1', '1~2'], [115, upper, 'TR1', '3~5'], [70, lower, 'TR2', '1~2'], [128, lower, 'TR2', '3~4']]) {
    label(u, w + 0.3, tr, 1.6);
    label(u, w - 1.9, `인버터 ${range}`, 1.6);
  }
  return {
    modules,
    spec: {
      format: 'dwg',
      version: 'AC1027',
      units: unit === 'mm' ? 4 : 6,
      layers: [
        { name: 'MODULE', color: 5 },
        { name: 'SITE', color: 7 },
        { name: 'ROAD', color: 8 },
        { name: 'NOTE', color: 2 },
        { name: 'INVERTER', color: 3 },
      ],
      style: { name: 'NOTE', font: 'malgun.ttf' },
      blocks,
      items,
    },
  };
}
