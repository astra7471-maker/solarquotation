// 배치와 전선 물량: 견적기의 설계 조건을 그대로 넘겨 화면 없이 계산해 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { A, E, scene, params, hostDesign, equip, nudge } from '../lib.mjs';
import { capturePlan, exportPlan, withPlan } from '../../planner/src/engine/basis.js';
import { drawingData } from '../../planner/src/engine/drawing.js';
import { crosses } from '../../planner/src/engine/routes.js';

const sum = (xs, key) => xs.reduce((a, b) => a + b[key], 0);
const failures = (r) => Object.values(r.stat).flatMap((q) => [q.failAmp, q.failVd]);

/* ── 개별 분할 ── */
const mixed = (extra = {}) => scene({ plantBy: 'custom', plantSizes: [10, 20, 30, 40], dcMWp: 100, ...extra });
function verify(d, cache) {
  const v = A.derive(d), sections = A.plantBlocks(d);
  assert.equal(A.blockIssue(d, sections), '');
  const r = E.evaluate(params(d), cache);
  assert.equal(r.totals.nStrings, v.strings);
  assert.equal(r.stations.length, v.stations);
  assert.equal(r.devices.length, sum(sections, 'devices'));
  let station = 0, device = 0;
  for (const b of sections) {
    const end = station + b.stations, stations = r.stations.slice(station, end), devices = r.devices.slice(device, device + b.devices);
    assert.equal(sum(devices, 'strings'), b.strings);
    assert.equal(sum(stations, 'strings'), b.strings);
    assert.ok(devices.every((x) => x.station >= station && x.station < end));
    assert.ok(sum(stations, 'kwp') <= b.mw * 1000 + 1e-7);
    for (const f of r.feeders) {
      const inside = f.stations.filter((i) => i >= station && i < end);
      if (inside.length) assert.equal(inside.length, f.stations.length);
    }
    station = end; device += b.devices;
  }
  return r;
}
test('개별 분할: 10+20+30+40 MWp 를 발전소마다 내림하고 배정과 피더를 섞지 않는다', () => {
  const d = mixed(), v = A.derive(d), cache = {};
  assert.deepEqual([v.strings, v.inverters, v.stations, v.dcMWp], [6006, 331, 17, 99.93984]);
  assert.deepEqual(A.plantBlocks(d).map((b) => b.inv), [33, 66, 99, 133]);
  verify(d, cache);
  verify(mixed({ plantSizes: [40, 20, 30, 10] }), cache);
  verify(mixed({ inv: 'central' }), {});
  verify(mixed({ plantSizes: [10.5, 89.5] }), {});
});
test('개별 분할: 잘못된 입력을 알리고, 단위별 분할로 돌아가면 깨끗해진다', () => {
  for (const plantSizes of [[], [100], [0, 100], [10, -1], [0.001, 99.999], [40, 40], [NaN, 5]]) assert.ok(A.blockIssue(mixed({ plantSizes }), A.plantBlocks(mixed({ plantSizes }))));
  const p = params(mixed());
  E.applyHostDesign(p, hostDesign(scene({ plantBy: 'unit', dcMWp: 10, unitMW: 1 })));
  assert.equal(p.station.sections, undefined);
  assert.equal(E.evaluate(p, {}).stations.length, 10);
});

/* ── 인버터 위치 ── */
test('비용 최적은 세 배치보다 비싸지지 않는다', () => {
  const cache = {}, costly = params(scene({ dcMWp: 5, mvaS: 3.3 }), 'auto');
  costly.econ.install.lvPerM = 1000000;
  assert.equal(E.evaluate(costly, cache).placed, 'station');
  for (const d of [scene({ dcMWp: 5, mvaS: 6.6 }), scene({ dcMWp: 10, plantBy: 'unit', unitMW: 1 })]) for (const factor of [0.7, 1, 1.5]) {
    const a = E.evaluate(params(d, 'auto', factor), cache);
    for (const mode of ['roadside', 'center', 'station']) {
      const r = E.evaluate(params(d, mode, factor), cache);
      if (!failures(r).some(Boolean)) assert.ok(a.cost.total <= r.cost.total);
    }
    assert.equal(a.atStation, a.placed === 'station');
    assert.equal(a.cost.total, E.evaluate(params(d, 'auto', factor)).cost.total);
  }
});
test('수배전반 자리: 조금씩 옮겨도 1% 넘게 싸지지 않는다', () => {
  const { before, after } = nudge(params(scene({ dcMWp: 5, mvaS: 6.6 }), 'station'));
  assert.ok(after.cost.total >= 0.99 * before.cost.total);
  assert.ok(failures(before).every((n) => n === 0));
});
test('등록 장비의 사양이 배치 계산까지 간다', () => {
  const d = scene({ dcMWp: 20, ...equip('LR8-66HYD-640M', '330KTL-H1') }), r = E.evaluate(params(d), {});
  assert.equal(r.totals.nDevices, A.derive(d).inverters);
  assert.equal(r.params.inverter.ratedKw, d.invKWs);
});

/* ── 견적에 반영해 둔 안 ── */
test('반영해 둔 안은 원래 안을 고치거나 지워도 같은 물량을 낸다', () => {
  const sc = { id: 'a', params: params(scene({ dcMWp: 3 })) }, first = E.evaluate(sc.params), kept = exportPlan(sc, first), saved = JSON.parse(JSON.stringify(kept.plan));
  sc.params.name = '수정'; sc.params.inverter.placement = 'center'; E.evaluate(sc.params);
  assert.deepEqual(withPlan(saved, E.hostExport), E.hostExport(first));
  assert.ok(withPlan(saved, (r) => r.devices.length, { design: hostDesign(scene({ dcMWp: 7 })) }) > first.devices.length);
  assert.deepEqual(saved, kept.plan);
});
test('반영해 둔 도면은 지금 도면과 섞이지 않고, 계산하다 멈춰도 지금 도면이 남는다', () => {
  const d = { id: 'base', mu: 1.1, mv: 2, t: Array.from({ length: 16 }, (_, j) => [0, 20, 1 + j * 9, 4, 52]).flat(), modules: 832 };
  const p = params(scene({ dcMWp: 0.53248, modPerStr: 26, modW: 640 }));
  E.registerDrawing(d); p.site.mode = 'drawing'; p.site.drawing = { id: d.id };
  const plan = capturePlan({ id: 'd', params: p });
  d.t[1] = 30;
  assert.equal(plan.drawing.t[1], 20);
  assert.throws(() => withPlan(plan, () => { throw new Error('멈춤'); }), /멈춤/);
  assert.equal(drawingData(d.id).t[1], 30);
  plan.drawing.id = 'mismatch';
  assert.throws(() => withPlan(plan, () => 1), /도면/);
});

/* ── ‘PV 배선 계획’에서 가져온 안: 손으로 바꾼 연결과 경로를 그대로 따른다 ── */
test('손으로 옮긴 기기 · 스트링 연결', () => {
  for (const { name, params: p, want } of JSON.parse(readFileSync(new URL('../fixtures/manual-links.json', import.meta.url), 'utf8'))) {
    const r = E.evaluate(p);
    assert.ok(!r.warnings.some((w) => w.code === 'staleLink'), name);
    assert.deepEqual({ strings: r.devices.map((d) => d.strings), station: r.devices.map((d) => d.station), cables: r.boq.map((b) => [b.cat, b.family, b.size, b.parallel, +b.cableLen.toFixed(3)]), trench: +r.trench.total.toFixed(3), total: Math.round(r.cost.total) }, want, name);
  }
});
test('손으로 적은 경유점 · 기존 관로 · 금지구역', () => {
  const p = params(scene({ dcMWp: 5 })), r = E.evaluate(p), d = r.devices[0], s = r.stations[d.station], xy = [d.x, d.y];
  const calc = (marks, strategy = 'short') => E.evaluate({ ...p, routing: { marks, strategy } });
  const a = calc([{ kind: 'pin', i: 0, xy }, { kind: 'duct', xy: [...xy, s.x, s.y] }], 'duct'), len = Math.hypot(d.x - s.x, d.y - s.y);
  assert.ok(Math.abs(a.trench.reused - len) < 1e-6);
  const block = { kind: 'block', xy: [35, 40, 45, 50] };
  assert.throws(() => calc([block, { kind: 'via', i: 0, xy: [40, 45] }]), (e) => e.xy[0] === 40);
  assert.throws(() => calc([block, { kind: 'duct', xy: [0, 45, 100, 45] }]), /중첩/);
  assert.ok(crosses([0, 45], [100, 45], block.xy));
});
