// 도면 배치에서 길을 찾고, 칸마다 스트링과 인버터를 나누는 부분을 시험한다.
// 배치는 여기서 바로 만든다(실제 사업 도면은 쓰지 않는다).
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_PARAMS, clone, normalizeParams } from '../src/engine/defaults.js';
import { PLOT_GAP, drawingKey, drawingLayout, drawingToCad, forgetDrawing, plotsOf, registerDrawing } from '../src/engine/drawing.js';
import { tableDims } from '../src/engine/layout.js';
import { evaluate } from '../src/engine/evaluate.js';

const MU = 1.153; // 모듈 하나의 줄 방향 길이(틈 포함)
const DEP = 4.5;
const WATT = 640;

/** [x0, 열 수, y] 목록 → 도면 배치(2단). 열 수는 13 의 배수가 아니어도 된다 */
function drawing(id, list, more = {}) {
  const t = [];
  let modules = 0;
  for (const [x0, cols, y] of list) {
    t.push(x0, x0 + cols * MU, y, DEP, cols * 2);
    modules += cols * 2;
  }
  const d = { id, name: id, t, mu: 1.134, mv: 2.238, tiers: 2, rot: 0, org: [0, 0], scale: 1, unit: 'm', modules, stray: 0, lines: [], suggest: 26, common: 52, kind: 'module', ...more };
  assert.ok(registerDrawing(d), id);
  return d;
}
function params(d, patch = {}) {
  const p = clone(DEFAULT_PARAMS);
  p.site.mode = 'drawing';
  p.site.drawing = { id: d.id };
  p.module.watt = WATT;
  p.table.modulesPerString = 26;
  p.layout.dcMWp = (d.modules * WATT) / 1e6;
  for (const [k, v] of Object.entries(patch)) {
    const keys = k.split('.');
    let o = p;
    for (const key of keys.slice(0, -1)) o = o[key];
    o[keys[keys.length - 1]] = v;
  }
  return p;
}
/** 한 줄을 [a, b] 에 구조물로 채운다: 26열짜리를 놓다가 끝에 남는 자리는 짝수 열로 잘라 넣는다 */
function fill(out, a, b, y) {
  let x = a;
  while (b - x >= 26 * MU) {
    out.push([x, 26, y]);
    x += 26 * MU + 0.5;
  }
  const rest = Math.floor((b - x) / MU / 2) * 2;
  if (rest >= 2) out.push([x, rest, y]);
}

// 비스듬한 도로(폭 9 m, 줄과 60°)로 갈린 단지: 행 간격 9 m · 24줄 · 동서 260 m
const SLOPE = Math.tan(Math.PI / 6); // y 1 m 에 x 가 벌어지는 양
const roadX = (y) => 90 + y * SLOPE;
const HALF = 9 / 2 / Math.cos(Math.PI / 6); // 줄 방향으로 잰 도로 폭의 절반
const slanted = (() => {
  const list = [];
  for (let k = 0; k < 24; k++) {
    const y = k * 9;
    // 도로 왼쪽은 도로 쪽 끝을 맞추고, 오른쪽은 도로에서 시작한다
    const left = [];
    fill(left, 0, roadX(y) - HALF, y);
    const gap = roadX(y) - HALF - Math.max(...left.map(([x, c]) => x + c * MU));
    for (const q of left) list.push([q[0] + gap, q[1], y]);
    fill(list, roadX(y) + HALF, 260, y);
  }
  return drawing('비스듬한 길', list);
})();

const inside = (poly, x, y) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
};
const corners = (T) => [[T.x0, T.y - T.d / 2], [T.x1, T.y - T.d / 2], [T.x1, T.y + T.d / 2], [T.x0, T.y + T.d / 2]];
const piecesOf = (r) => {
  const out = r.tables.map((T) => ({ x0: T.x0, x1: T.x1, y: T.y, d: T.d }));
  for (let i = 0; i < r.site.structs.length; i += 5) out.push({ x0: r.site.structs[i], x1: r.site.structs[i + 1], y: r.site.structs[i + 2], d: r.site.structs[i + 3] });
  return out;
};

test('길: 줄에 비스듬한 도로의 한가운데 선을 찾는다', () => {
  const r = evaluate(params(slanted), {});
  const D = r.site.drawing;
  assert.equal(D.cells, 2);
  // 도로는 북쪽 끝까지 24줄(207 m)을 60° 로 지난다: 길이 약 240 m
  const len = (23 * 9) / Math.cos(Math.PI / 6);
  assert.ok(D.pathM > 0.95 * len && D.pathM < 1.15 * len, `길 ${D.pathM.toFixed(0)} m (도로 ${len.toFixed(0)} m)`);
  let worst = 0;
  for (let i = 0; i < r.site.paths.length; i += 5) {
    for (const [x, y] of [[r.site.paths[i], r.site.paths[i + 1]], [r.site.paths[i + 2], r.site.paths[i + 3]]]) {
      if (y < 0 || y > 23 * 9) continue; // 부지 경계에 붙는 양 끝
      worst = Math.max(worst, Math.abs(x - roadX(y)) * Math.cos(Math.PI / 6));
    }
  }
  assert.ok(worst < 1.5, `도로 가운데에서 ${worst.toFixed(2)} m 벗어남`);
});

test('길: 케이블이 비스듬한 도로를 따라가고 구조물을 가로지르지 않는다', () => {
  const r = evaluate(params(slanted, { 'station.count': 1 }), {});
  const pieces = piecesOf(r);
  let slantLen = 0;
  for (const e of r.edges) {
    const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    if (len > 1 && Math.abs(e.x2 - e.x1) > 0.2 * len && Math.abs(e.y2 - e.y1) > 0.2 * len) {
      const [mx, my] = [(e.x1 + e.x2) / 2, (e.y1 + e.y2) / 2];
      if (Math.abs(mx - roadX(my)) < 3) slantLen += len;
    }
    for (let s = 0.05; s < 1; s += 0.05) {
      const x = e.x1 + s * (e.x2 - e.x1);
      const y = e.y1 + s * (e.y2 - e.y1);
      assert.ok(!pieces.some((T) => x > T.x0 + 0.1 && x < T.x1 - 0.1 && Math.abs(y - T.y) < T.d / 2 - 0.1), `구조물 위 (${x.toFixed(1)}, ${y.toFixed(1)})`);
    }
  }
  assert.ok(slantLen > 50, `비스듬한 도로로 간 케이블 길 ${slantLen.toFixed(0)} m`);
});

test('길: 인버터는 길을 건너지 않게 칸마다 나뉘고, 대수는 설계 조건 그대로다', () => {
  const n = Math.floor((slanted.modules * WATT) / 1000 / 320);
  const r = evaluate(params(slanted, { 'inverter.count': n, 'inverter.ratedKw': 320 }), {});
  assert.equal(r.devices.length, n);
  for (const d of r.devices) assert.equal(new Set(d.tables.map((m) => r.tables[m.t].band)).size, 1, `인버터 ${d.id}`);
  const load = r.devices.map((d) => d.strings);
  assert.ok(Math.max(...load) - Math.min(...load) <= 6, `인버터별 스트링 ${Math.min(...load)}~${Math.max(...load)}`);
  assert.equal(load.reduce((a, b) => a + b, 0), r.site.drawing.strings);
});

test('길: ‘비용 최적’ 위치는 도로변·어레이 내부보다 비싸지 않다', () => {
  for (const patch of [{}, { 'station.count': 1 }, { 'station.count': 2, 'inverter.count': 12 }, { 'inverter.type': 'central' }]) {
    const run = (pl) => evaluate(params(slanted, { ...patch, 'inverter.placement': pl }), {});
    const [road, center, auto] = [run('roadside'), run('center'), run('auto')];
    const fails = (r) => Object.values(r.stat).reduce((s, c) => s + c.failAmp + c.failVd, 0);
    for (const r of [road, center]) if (fails(r) <= fails(auto)) assert.ok(auto.cost.total <= r.cost.total + 1, `${JSON.stringify(patch)}: 자동 ${(auto.cost.total / 1e8).toFixed(3)}억 · ${r.params.inverter.placement} ${(r.cost.total / 1e8).toFixed(3)}억`);
    assert.equal(auto.params.inverter.placement, 'auto', '고른 방식과 관계없이 안의 선택은 그대로다');
    assert.ok(['auto', 'roadside', 'center'].includes(auto.placed));
  }
  // 같은 변수를 캐시로 다시 계산해도 같은 답이 나온다
  const cache = {};
  const p = params(slanted, { 'inverter.placement': 'auto', 'station.count': 1 });
  assert.equal(evaluate(p, cache).cost.total, evaluate(p, cache).cost.total);
  assert.equal(p.inverter.placement, 'auto');
});

test('길: DC 스트링이 부지 둘레를 한 바퀴 돌지 않는다', () => {
  // 도로가 서쪽 경계의 중간에서 시작해 비스듬히 올라간다. 오른쪽 칸의 아래 줄들은 서쪽이 부지 경계지만 위 줄들은 서쪽이 이 도로라서,
  // 서쪽 경계에 놓인 인버터와 ‘같은 길’로 이어지는 끝은 동쪽(부지를 한 바퀴 도는 쪽)뿐이다
  const list = [];
  for (let k = 0; k < 24; k++) {
    const y = k * 9;
    const x = (y - 60) * 1.5;
    if (x > 30) fill(list, 0, x - 8, y);
    fill(list, Math.max(0, x + 8), 320, y);
  }
  const d = drawing('모퉁이에서 시작하는 길', list);
  for (const placement of ['roadside', 'auto', 'center']) {
    const r = evaluate(params(d, { 'inverter.placement': placement }), {});
    for (const dev of r.devices) {
      const far = Math.max(...dev.tables.map((m) => {
        const T = r.tables[m.t];
        return Math.max(0, T.x0 - dev.ax, dev.ax - T.x1) + Math.abs(T.y - dev.ay);
      }));
      assert.ok(dev.dcMax <= 2.2 * far + 80, `${placement} 인버터 ${dev.id}: 스트링 ${dev.dcMax.toFixed(0)} m, 곧은 거리 ${far.toFixed(0)} m`);
    }
  }
  forgetDrawing(d.id);
});

test('길: 한가운데 빈터는 가로지르지 않고 둘레로 돌며, 바깥 길과 이어진다', () => {
  const list = [];
  for (let k = 0; k < 20; k++) {
    const y = k * 9;
    if (k >= 6 && k <= 13) {
      fill(list, 0, 95, y);
      fill(list, 185, 280, y);
    } else fill(list, 0, 280, y);
  }
  const d = drawing('가운데 빈터', list);
  const r = evaluate(params(d), {});
  // 빈터 한가운데 40 m 안으로는 길이 지나지 않는다
  for (let i = 0; i < r.site.paths.length; i += 5) {
    const [x1, y1, x2, y2] = r.site.paths.slice(i, i + 4);
    for (let s = 0; s <= 1; s += 0.1) {
      const x = x1 + s * (x2 - x1);
      const y = y1 + s * (y2 - y1);
      assert.ok(!(x > 120 && x < 160 && y > 72 && y < 100), `빈터를 가로지르는 길 (${x.toFixed(0)}, ${y.toFixed(0)})`);
    }
  }
  assert.ok(r.site.drawing.pathM > 100, '빈터 가장자리의 길');
  assert.deepEqual(r.warnings.filter((w) => w.level === 'error'), []);
  assert.ok(r.devices.every((q) => Number.isFinite(q.colLen)), '모든 인버터가 수배전반까지 이어진다');
  forgetDrawing(d.id);
});

test('배치: 부지 경계가 모든 구조물을 이격만큼 감싼다', () => {
  for (const setback of [3, 8]) {
    const r = evaluate(params(slanted, { 'layout.setback': setback }), {});
    for (const T of piecesOf(r)) for (const [x, y] of corners(T)) assert.ok(inside(r.site.poly, x, y), `경계 밖 구조물 (${x.toFixed(1)}, ${y.toFixed(1)})`);
    // 남쪽 끝 구조물에서 이격만큼 떨어져 있다
    assert.ok(Math.abs(r.site.bbox.minY - (-DEP / 2 - setback)) < 0.6, `남쪽 이격 ${(-DEP / 2 - r.site.bbox.minY).toFixed(2)} m`);
  }
});

test('스트링: 칸 끝에서 남는 모듈은 옆 칸과 이어 만들고, 모듈을 두 번 세지 않는다', () => {
  // 짧은 구조물이 섞인 배치(26열 · 짝수 열 자투리)
  const L = drawingLayout(normalizeParams(params(slanted)), tableDims(normalizeParams(params(slanted))));
  const mods = new Map();
  for (let i = 0; i < slanted.t.length; i += 5) {
    const [x0, x1, y] = [slanted.t[i], slanted.t[i + 1], slanted.t[i + 2]];
    const side = (x0 + x1) / 2 < roadX(y) ? 'a' : 'b';
    mods.set(side, (mods.get(side) || 0) + slanted.t[i + 4]);
  }
  assert.equal(mods.size, 2);
  assert.equal(L.strings, Math.floor(slanted.modules / 26), '남는 모듈이 한 스트링보다 적다');
  assert.equal(L.tables.reduce((s, T) => s + T.n, 0), L.strings);
  assert.equal(L.siteExtra.drawing.leftover, slanted.modules - 26 * L.strings);
  const apart = [...mods.values()].reduce((s, m) => s + Math.floor(m / 26), 0); // 칸마다 따로 끊을 때
  if (apart < L.strings) assert.ok(L.siteExtra.drawing.hops > 0);
  // 같은 줄의 조각이 겹치지 않는다
  const rows = new Map();
  const add = (x0, x1, y) => {
    const k = y.toFixed(2);
    if (!rows.has(k)) rows.set(k, []);
    rows.get(k).push([x0, x1]);
  };
  for (const T of L.tables) add(T.x0, T.x1, T.y);
  for (let i = 0; i < L.siteExtra.structs.length; i += 5) add(L.siteExtra.structs[i], L.siteExtra.structs[i + 1], L.siteExtra.structs[i + 2]);
  for (const list of rows.values()) {
    list.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < list.length; i++) assert.ok(list[i + 1][0] >= list[i][1] - 1e-6, '조각이 겹친다');
  }
});

test('스트링: 옆 칸으로 건너간 거리만큼 그 스트링의 직류 케이블이 길어진다', () => {
  // 폭 6 m 길을 사이에 둔 두 칸: 왼쪽은 14장, 오른쪽은 12장이 남아 길을 건너 한 스트링이 된다
  const list = [];
  for (let k = 0; k < 6; k++) {
    list.push([0, 26, k * 9], [26 * MU + 6, 26, k * 9]);
  }
  list.push([0, 7, 6 * 9], [26 * MU + 6, 6, 6 * 9]);
  const d = drawing('길 건너 잇기', list);
  const p = params(d, { 'inverter.count': 2 });
  const cache = {};
  const r = evaluate(p, cache);
  const D = r.site.drawing;
  assert.equal(D.modules, 12 * 52 + 14 + 12);
  assert.equal(D.strings, 25);
  assert.equal(D.leftover, 0);
  assert.equal(D.hops, 1);
  const T = r.tables.find((q) => q.hop);
  assert.ok(T && T.n === 1 && Math.abs(T.hop - D.hopMax) < 1e-9 && T.hop >= 6 && T.hop < 50, `건너간 거리 ${T && T.hop}`);
  // 길 건너 조각도 같은 스트링으로 적힌다
  const at = r.tables.indexOf(T);
  const mates = [];
  for (let i = 0; i < r.site.structs.length; i += 5) if (r.site.structs[i + 4] === at) mates.push(r.site.structs[i]);
  assert.ok(mates.length >= 1 && mates.some((x) => (x < 26 * MU + 3) !== (T.x0 < 26 * MU + 3)));
  // 건너간 거리를 0 으로 놓고 다시 계산하면 그 거리 × 여유만큼 짧아진다
  const hop = T.hop;
  T.hop = 0;
  const flat = evaluate(p, cache);
  assert.ok(Math.abs(r.stat.dcString.circuitLen - flat.stat.dcString.circuitLen - hop * r.params.cables.slack) < 1e-6, `${r.stat.dcString.circuitLen - flat.stat.dcString.circuitLen} · ${hop}`);
  forgetDrawing(d.id);
});

test('스트링: 50 m 넘게 떨어진 곳으로는 잇지 않는다', () => {
  const list = [];
  for (let k = 0; k < 6; k++) list.push([0, 26, k * 9], [100, 26, k * 9]);
  list.push([0, 7, 6 * 9], [100, 6, 6 * 9]);
  const d = drawing('멀리 떨어진 두 곳', list);
  const D = evaluate(params(d, { 'inverter.count': 2 }), {}).site.drawing;
  assert.equal(D.strings, 24);
  assert.equal(D.leftover, 26);
  assert.equal(D.hops, 0);
  forgetDrawing(d.id);
});

test('스트링: 긴 구조물은 스트링 자리마다 나눠 거리를 잰다', () => {
  // 130열 × 2단(260장 = 26직렬 10스트링) 구조물 한 줄에 하나씩 8줄
  const d = drawing('긴 구조물', Array.from({ length: 8 }, (_, k) => [0, 130, k * 9]), { common: 260 });
  const r = evaluate(params(d, { 'inverter.placement': 'center' }), {});
  assert.equal(r.site.drawing.strings, 80);
  assert.equal(r.site.drawing.leftover, 0);
  assert.equal(r.tables.length, 40, '자리마다 두 스트링(위 단 · 아래 단)');
  assert.ok(r.tables.every((T) => T.n === 2 && Math.abs(T.x1 - T.x0 - 26 * MU) < 0.01));
  assert.equal(r.devices.reduce((s, q) => s + q.strings, 0), 80);
  forgetDrawing(d.id);
});

test('직렬 수: 구조물에 맞는 직렬 수의 몫을 알려 준다', () => {
  // 구조물이 30직렬로만 떨어진다(30열 × 2단)
  const d = drawing('서른 직렬', Array.from({ length: 40 }, (_, k) => [(k % 4) * 36, 30, Math.floor(k / 4) * 9]), { suggest: 30, common: 60 });
  const D = evaluate(params(d), {}).site.drawing;
  assert.equal(D.fit, 0);
  assert.equal(D.fitSuggest, 1);
  const E = evaluate(params(d, { 'table.modulesPerString': 30 }), {}).site.drawing;
  assert.equal(E.fit, 1);
  assert.equal(E.leftover, 0);
  assert.equal(E.strings, 80);
  forgetDrawing(d.id);
});

test('구역: 50 m 넘게 떨어진 배치를 나눠 알리고, 고른 곳만 쓴다', () => {
  const list = [];
  for (let k = 0; k < 10; k++) fill(list, 0, 130, k * 9);
  const big = list.length;
  for (let k = 0; k < 6; k++) fill(list, 130 + PLOT_GAP + 20, 130 + PLOT_GAP + 20 + 64, k * 9);
  const d = drawing('두 곳', list);
  const { of, list: plots } = plotsOf(d);
  assert.equal(plots.length, 2);
  assert.ok(plots[0].modules > plots[1].modules, '큰 것부터');
  assert.equal(plots[0].modules + plots[1].modules, d.modules);
  assert.ok([...of].every((k, i) => k === (i < big ? 0 : 1)));
  const both = evaluate(params(d), {});
  assert.ok(both.warnings.some((w) => /50 m 넘게 떨어진 2곳/.test(w.text)));
  assert.deepEqual(both.site.drawing.plots.map((q) => q.on), [true, true]);
  const one = evaluate(params(d, { 'site.drawing': { id: d.id, skip: [1] } }), {});
  assert.equal(one.site.drawing.modules, plots[0].modules);
  assert.equal(one.site.drawing.strings, Math.floor(plots[0].modules / 26));
  assert.deepEqual(one.site.drawing.plots.map((q) => q.on), [true, false]);
  assert.ok(!one.warnings.some((w) => /떨어진/.test(w.text)));
  assert.ok(one.site.bbox.maxX < 130 + PLOT_GAP, '뺀 구역은 부지에 들어가지 않는다');
  assert.notEqual(drawingKey(params(d)), drawingKey(params(d, { 'site.drawing': { id: d.id, skip: [1] } })));
  // 모두 빼거나 없는 번호를 적으면 아무것도 빼지 않은 것으로 본다
  assert.deepEqual(normalizeParams(params(d, { 'site.drawing': { id: d.id, skip: [0, 1] } })).site.drawing, { id: d.id });
  assert.deepEqual(normalizeParams(params(d, { 'site.drawing': { id: d.id, skip: [7, 'x', 1, 1] } })).site.drawing, { id: d.id, skip: [1] });
  forgetDrawing(d.id);
});

test('구역: 떨어진 구역은 따로 두르고, 가장 가까운 곳끼리 이어 준다', () => {
  const GAP = 200;
  const list = [];
  for (let k = 0; k < 10; k++) fill(list, 0, 130, k * 9);
  for (let k = 0; k < 10; k++) fill(list, 130 + GAP, 130 + GAP + 130, k * 9);
  for (let k = 0; k < 10; k++) fill(list, 0, 130, 81 + GAP + k * 9);
  const d = drawing('세 곳', list);
  for (const placement of ['roadside', 'center', 'auto']) {
    const r = evaluate(params(d, { 'inverter.placement': placement, 'station.count': 3 }), {});
    const alone = evaluate(params(d, { 'inverter.placement': placement, 'station.count': 1, 'site.drawing': { id: d.id, skip: [1, 2] } }), {});
    assert.equal(r.site.rings.length, 3);
    // 울타리와 부지 넓이는 구역 세 곳의 합이지, 전체를 크게 두른 것이 아니다
    assert.ok(Math.abs(r.site.perim - 3 * alone.site.perim) < 1, `${r.site.perim} / ${alone.site.perim}`);
    assert.ok(Math.abs(r.site.area - 3 * alone.site.area) < 30, `${r.site.area} / ${alone.site.area}`);
    // 기기와 수배전반은 구역 안에 있다(구역 사이를 잇는 선 위에는 두지 않는다)
    const near = ([x, y]) => r.site.rings.some((q) => inside(q, x, y) || q.some(([ax, ay], i) => {
      const [bx, by] = q[(i + 1) % q.length];
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      return Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y) < 0.1;
    }));
    for (const q of [...r.devices, ...r.stations]) assert.ok(near([q.x, q.y]), `${placement} ${q.x}, ${q.y}`);
    // 수배전반이 구역마다 하나씩이면 저압은 구역을 건너지 않고, 22.9kV 만 두 번 건넌다(경계 사이 거리만큼씩)
    const cross = r.edges.filter((e) => !near([(e.x1 + e.x2) / 2, (e.y1 + e.y2) / 2]));
    assert.ok(cross.length > 0 && cross.every((e) => e.mv > 0 && !e.lv && !e.dc), placement);
    const span = cross.reduce((sum, e) => sum + Math.hypot(e.x2 - e.x1, e.y2 - e.y1), 0);
    const gap = GAP - 2 * r.site.drawing.setback;
    assert.ok(span > 1.8 * gap && span < 2.2 * GAP, `${placement} ${span}`);
  }
  forgetDrawing(d.id);
});

test('구역: 오목한 구역 안에 들어앉은 구역은 하나로 두른다', () => {
  const list = [];
  for (let k = 0; k < 40; k++) {
    const y = k * 9;
    if (k < 6) fill(list, 0, 400, y);
    else {
      fill(list, 0, 60, y);
      if (k >= 18 && k < 22) fill(list, 180, 270, y);
      fill(list, 340, 400, y);
    }
  }
  const d = drawing('오목', list);
  assert.equal(plotsOf(d).list.length, 2);
  const r = evaluate(params(d), {});
  assert.equal(r.site.rings.length, 1);
  assert.equal(r.site.drawing.modules, d.modules);
  for (const T of piecesOf(r)) for (const [x, y] of corners(T)) assert.ok(inside(r.site.poly, x, y));
  forgetDrawing(d.id);
});

test('인버터: 떨어진 칸이 대수보다 많아 한 대에 몰리면 알린다', () => {
  // 큰 구역 하나와 작은 구역 셋: 네 곳에 인버터 네 대면 큰 구역의 한 대에 몰린다
  const list = [];
  for (let k = 0; k < 12; k++) fill(list, 0, 130, k * 9);
  for (let q = 0; q < 3; q++) for (let k = 0; k < 2; k++) fill(list, 250 + q * 120, 250 + q * 120 + 31, k * 9);
  const d = drawing('큰 곳 하나와 작은 곳 셋', list);
  const warned = (count) => evaluate(params(d, { 'inverter.count': count, 'inverter.ratedKw': 300 }), {}).warnings.filter((w) => /몰립니다/.test(w.text));
  assert.equal(warned(4).length, 1);
  assert.match(warned(4)[0].text, /DC\/AC \d\.\d\d/);
  assert.equal(warned(12).length, 0);
  forgetDrawing(d.id);
});

test('변전소: 90° 돌아간 도면에서도 ‘남측 중앙’은 도면의 남쪽이다', () => {
  const list = [];
  for (let k = 0; k < 10; k++) fill(list, 0, 200, k * 9);
  // 줄 방향이 도면의 x 축과 이루던 각 → 도면에서 남쪽이 계산 좌표의 어느 쪽인가
  const sideOf = (rot, preset) => {
    const d = drawing(`돌린 도면 ${rot}`, list, { rot });
    const r = evaluate(params(d, { 'mv.substation': { preset, x: 0, y: 0 } }), {});
    const { minX, maxX, minY, maxY } = r.site.bbox;
    const near = { left: r.substation.x - minX, right: maxX - r.substation.x, bottom: r.substation.y - minY, top: maxY - r.substation.y };
    forgetDrawing(d.id);
    return Object.keys(near).reduce((a, b) => (near[b] < near[a] ? b : a));
  };
  assert.equal(sideOf(0, 'S'), 'bottom');
  assert.equal(sideOf(12, 'S'), 'bottom');
  assert.equal(sideOf(90, 'S'), 'left');
  assert.equal(sideOf(90, 'N'), 'right');
  assert.equal(sideOf(90, 'E'), 'bottom');
  assert.equal(sideOf(-80, 'S'), 'right');
  // 되돌려 보면 정말 남쪽이다: 변전소의 도면 y 가 배치 한가운데보다 작다
  const d = drawing('돌린 도면', list, { rot: 90 });
  const r = evaluate(params(d), {});
  const b = r.site.bbox;
  assert.ok(drawingToCad(d, r.substation.x, r.substation.y)[1] < drawingToCad(d, (b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2)[1] - 50);
  forgetDrawing(d.id);
});

test('모듈: 설계 조건의 모듈과 크기가 다르면 알린다', () => {
  const warned = (patch) => evaluate(params(slanted, patch), {}).warnings.some((w) => /크기가 다릅니다/.test(w.text));
  assert.equal(warned({ 'module.width': 1.134, 'module.length': 2.382 }), false, '기울여 짧게 그려진 것은 같은 모듈이다');
  assert.equal(warned({ 'module.width': 1.303, 'module.length': 2.384 }), true);
  assert.equal(warned({ 'module.width': 1.134, 'module.length': 2.0 }), true, '도면의 모듈이 더 길다');
});
