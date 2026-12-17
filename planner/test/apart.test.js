// 떨어진 구역이 여럿인 도면 배치에서 수배전반을 나누고 대수를 고르는 부분을 시험한다.
// 배치는 여기서 바로 만든다(실제 사업 도면은 쓰지 않는다).
import test from 'node:test';
import assert from 'node:assert/strict';

import { BUS_MAX_A, cheapestCount, withinLimits } from '../src/engine/apart.js';
import { DEFAULT_PARAMS, clone } from '../src/engine/defaults.js';
import { forgetDrawing, registerDrawing } from '../src/engine/drawing.js';
import { evaluate } from '../src/engine/evaluate.js';
import { hostExport } from '../src/engine/host.js';

const MU = 1.153;
const LEN = 26 * MU + 0.5;
const WATT = 640;

/** [왼쪽 x, 아래 y, 줄 수, 줄마다 구조물 수] 목록 → 구역이 그만큼인 도면 배치(구조물 하나 = 2단 × 26열 = 2스트링) */
function field(id, blocks) {
  const t = [];
  for (const [x0, y0, rows, cols] of blocks) {
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) t.push(x0 + k * LEN, x0 + k * LEN + 26 * MU, y0 + r * 9, 4.5, 52);
  }
  const modules = (t.length / 5) * 52;
  assert.ok(registerDrawing({ id, name: id, t, mu: 1.134, mv: 2.238, tiers: 2, rot: 0, org: [0, 0], scale: 1, unit: 'm', modules, stray: 0, lines: [], suggest: 26, common: 52, kind: 'module' }), id);
  const mw = (modules * WATT) / 1e6;
  return (patch = {}) => {
    const p = clone(DEFAULT_PARAMS);
    p.site.mode = 'drawing';
    p.site.drawing = { id };
    p.module.watt = WATT;
    p.table.modulesPerString = 26;
    p.layout.dcMWp = mw;
    p.inverter.count = Math.floor((mw * 1000) / p.inverter.ratedKw);
    for (const [k, v] of Object.entries(patch)) {
      const keys = k.split('.');
      const last = keys.pop();
      keys.reduce((o, key) => o[key], p)[last] = v;
    }
    return p;
  };
}
const busAmps = (p, S) => (S.kva * 1000) / (Math.sqrt(3) * p.inverter.acVoltage);

// 크기가 서로 다른 네 곳(약 2.7 · 1.3 · 0.7 · 0.4 MWp)이 400 ~ 700 m 떨어져 있다
const BLOCKS = [
  [0, 0, 16, 5],
  [700, 0, 10, 4],
  [0, 600, 7, 3],
  [650, 560, 6, 2],
];
/** 기기가 있는 구역의 번호 */
const blockAt = (q) => BLOCKS.findIndex(([x, y, rows, cols]) => q.x > x - 60 && q.x < x + cols * LEN + 60 && q.y > y - 60 && q.y < y + rows * 9 + 60);

test('수배전반: 구역마다 한 대면 구역을 건너 물리지 않고, 크기는 구역을 따른다', () => {
  const make = field('네 곳', BLOCKS);
  for (const placement of ['roadside', 'center', 'auto']) {
    const r = evaluate(make({ 'inverter.placement': placement, 'station.count': 4 }), {});
    assert.equal(r.stations.length, 4);
    assert.ok(r.site.drawing.apart);
    for (const S of r.stations) {
      const at = new Set(S.devs.map((i) => blockAt(r.devices[i])));
      assert.equal(at.size, 1, `${placement}: 한 수배전반이 구역 ${[...at]} 에 걸쳤다`);
      assert.equal(blockAt(S), [...at][0], `${placement}: 수배전반이 제 구역 밖에 있다`);
    }
    const kva = r.stations.map((S) => S.kva).sort((a, b) => b - a);
    assert.ok(kva[0] > 2 * kva[3], `${placement}: ${kva}`);
    // 바깥 프로그램에는 크기가 서로 다르다고 알린다(1기 용량을 가장 큰 값이 아니라 평균으로 잡게)
    assert.equal(hostExport(r).station.apart, true);
  }
  forgetDrawing('네 곳');
});

test('수배전반: 떨어진 구역에서는 대수를 늘려도 비용이 튀지 않는다', () => {
  const make = field('네 곳', BLOCKS);
  const cache = {};
  const lv = [];
  for (let n = 1; n <= 8; n++) lv.push(evaluate(make({ 'station.count': n }), cache).stat.lv.circuitLen);
  // 한 대 늘렸을 때 저압 케이블이 도리어 길어지지 않는다(굵기 벌점 때문에 생기는 작은 차이만 허용)
  for (let i = 1; i < lv.length; i++) assert.ok(lv[i] <= lv[i - 1] * 1.03, `${i} → ${i + 1}대: ${Math.round(lv[i - 1])} → ${Math.round(lv[i])} m`);
  assert.ok(lv[3] < 0.35 * lv[0], `${Math.round(lv[0])} → ${Math.round(lv[3])} m`);
  // 앞의 대수에서 구한 것을 이어 쓰므로, 따로 계산한 것과 같아야 한다
  for (const n of [2, 5]) assert.equal(evaluate(make({ 'station.count': n }), {}).stat.lv.circuitLen, lv[n - 1]);
  forgetDrawing('네 곳');
});

test('수배전반: 평균이 한도 안이면 어느 것도 저압 모선 6,300 A 를 넘지 않는다', () => {
  // 약 14 MWp 한 곳과 1 MWp 한 곳: 거리만 보면 큰 곳에 한두 대로 몰린다
  const make = field('큰 곳과 작은 곳', [
    [0, 0, 42, 10],
    [900, 0, 8, 4],
  ]);
  const cache = {};
  const p0 = make();
  const least = Math.ceil((p0.inverter.count * p0.inverter.maxKva * 1000) / (Math.sqrt(3) * p0.inverter.acVoltage) / BUS_MAX_A);
  assert.ok(least >= 2, `${least}`);
  for (let n = least; n <= least + 4; n++) {
    const p = make({ 'station.count': n });
    const r = evaluate(p, cache);
    const each = r.stations.map((S) => S.devs.length);
    assert.equal(each.reduce((a, b) => a + b, 0), r.devices.length);
    assert.ok(Math.min(...each) >= 1);
    const worst = Math.max(...r.stations.map((S) => busAmps(p, S)));
    const even = Math.ceil(r.devices.length / n); // 고르게 나눠도 이만큼은 물려야 한다
    assert.ok(worst <= BUS_MAX_A || Math.max(...each) === even, `${n}대: ${Math.round(worst)} A · ${each}`);
  }
  forgetDrawing('큰 곳과 작은 곳');
});

test('수배전반: 한 곳으로 이어진 도면과 나눈 단지는 원래대로 고르게 나눈다', () => {
  const one = field('한 곳', [[0, 0, 30, 6]]);
  const r = evaluate(one({ 'station.count': 3 }), {});
  assert.equal(r.site.drawing.apart, false);
  assert.ok(!('apart' in hostExport(r).station));
  const n = r.stations.map((S) => S.devs.length);
  const avg = r.devices.length / 3;
  assert.ok(Math.max(...n) <= Math.max(Math.ceil(avg), Math.floor(avg * 1.1)) && Math.min(...n) >= Math.floor(avg * 0.9), `${n}`);
  forgetDrawing('한 곳');

  const make = field('네 곳', BLOCKS);
  const q = evaluate(make({ 'station.plants': 4, 'station.count': 4, 'inverter.count': 16 }), {});
  assert.deepEqual(q.stations.map((S) => S.devs.length), [4, 4, 4, 4]);
  assert.ok(!('apart' in hostExport(q).station));
  forgetDrawing('네 곳');
});

test('수배전반 대수: 총비용이 가장 낮은 대수를 찾는다', () => {
  const make = field('네 곳', BLOCKS);
  for (const placement of ['roadside', 'station']) {
    const cache = {};
    const run = (n) => {
      const r = evaluate(make({ 'inverter.placement': placement, 'station.count': n }), cache);
      return { total: r.cost.total, ok: withinLimits(r) };
    };
    const all = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, ...run(i + 1) }));
    const low = all.reduce((a, b) => ((b.ok !== a.ok ? b.ok : b.total < a.total) ? b : a));
    assert.ok(low.n > 1 && low.n < 10, `${placement} ${low.n}`);
    assert.ok(all[0].total > 1.3 * low.total, `${placement}: 한 대로 두면 크게 비싸다(${Math.round(all[0].total / 1e6)} / ${Math.round(low.total / 1e6)})`);
    for (const from of [1, low.n, 8]) assert.equal(cheapestCount(run, from, { max: 10 }).n, low.n, `${placement} ${from}대에서 시작`);
  }
  forgetDrawing('네 곳');
});

test('수배전반 대수: 찾는 차례와 멈추는 조건', () => {
  const bowl = (low) => (n) => ({ total: (n - low) ** 2, ok: true });
  assert.equal(cheapestCount(bowl(7), 3, { max: 80 }).n, 7);
  assert.equal(cheapestCount(bowl(2), 9, { max: 80 }).n, 2);
  assert.equal(cheapestCount(bowl(50), 3, { max: 12 }).n, 12);
  assert.equal(cheapestCount(bowl(1), 1, { max: 1 }).n, 1);
  // 두 번까지는 나빠져도 더 가 본다
  const bump = (n) => ({ total: { 1: 10, 2: 11, 3: 12, 4: 6 }[n] || 20 + n, ok: true });
  assert.equal(cheapestCount(bump, 1, { max: 80 }).n, 4);
  // 한도를 넘는 대수는 싸도 고르지 않는다. 모두 넘으면 가장 싼 것
  assert.equal(cheapestCount((n) => ({ total: n, ok: n >= 4 }), 2, { max: 80 }).n, 4);
  assert.equal(cheapestCount((n) => ({ total: n, ok: false }), 3, { max: 80 }).n, 1);
  // 시간이 다 됐으면 시작한 대수 그대로
  let calls = 0;
  const slow = (n) => {
    calls += 1;
    return { total: 100 - n, ok: true };
  };
  assert.equal(cheapestCount(slow, 5, { max: 80, until: Date.now() - 1 }).n, 5);
  assert.equal(calls, 1);
});
