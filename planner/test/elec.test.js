// 모듈 · 인버터 전기 사양이 배선 계산에 바로, 그리고 서로 맞게 들어가는지 시험한다.
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_PARAMS, clone, setPath } from '../src/engine/defaults.js';
import { evaluate } from '../src/engine/evaluate.js';
import { applyHostDesign, hostElec, releaseHostElec } from '../src/engine/host.js';

const sig = (r) => JSON.stringify([r.cost, r.totals, r.boq, r.stat, r.mvSegs.map((m) => [m.size, m.parallel, m.oneWay]), r.warnings.map((w) => w.text)]);
const leaves = (o, path = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, path + k + '.') : [[path + k, v]]));

test('값 하나만 고쳐도 저장해 둔 중간 계산이 남지 않는다(모든 숫자 · 켬 끔 변수)', () => {
  for (const patch of [{}, { 'inverter.placement': 'station' }, { 'inverter.placement': 'auto' }, { 'inverter.type': 'central' }]) {
    const p0 = clone(DEFAULT_PARAMS);
    p0.layout.dcMWp = 12;
    p0.station.count = 3;
    for (const [k, v] of Object.entries(patch)) setPath(p0, k, v);
    const cache = {};
    evaluate(p0, cache);
    let n = 0;
    for (const [path, v] of leaves(p0)) {
      const t = typeof v === 'number' ? (v ? v * 0.8 : 2) : typeof v === 'boolean' ? !v : undefined;
      if (t === undefined) continue;
      const p = clone(p0);
      setPath(p, path, t);
      evaluate(p0, cache);
      assert.equal(sig(evaluate(p, cache)), sig(evaluate(p, {})), `${JSON.stringify(patch)} ${path} ${v} → ${t}`);
      n++;
    }
    assert.ok(n > 60, `변수 ${n}개`);
  }
});

test('모듈 사양은 Pmax = Vmp × Imp 로 맞물린다', () => {
  assert.deepEqual(hostElec({ moduleW: 640, moduleVmp: 43.5 }), { 'module.vmp': 43.5, 'module.imp': 14.71, 'module.isc': 15.63 });
  assert.deepEqual(hostElec({ moduleW: 640, moduleImp: 16 }), { 'module.imp': 16, 'module.vmp': 40, 'module.isc': 17.01 });
  assert.deepEqual(hostElec({ moduleW: 640, moduleVmp: 43.5, moduleImp: 14.8, moduleIsc: 15.5 }), { 'module.vmp': 43.5, 'module.imp': 14.8, 'module.isc': 15.5 });
  assert.deepEqual(hostElec({ moduleW: 640, moduleIsc: 15.5 }), { 'module.isc': 15.5 });
  assert.deepEqual(hostElec({ moduleW: 640 }), {});
});

test('적었다 지운 사양은 어림값으로 돌아간다', () => {
  const p = clone(DEFAULT_PARAMS);
  const base = { dcMWp: 20, moduleW: 640, inverterType: 'string', inverterKw: 300 };
  applyHostDesign(p, base);
  const before = clone(p);
  const given = { ...base, moduleVmp: 40, inverterAcV: 690, inverterMaxKva: 310 };
  applyHostDesign(p, given);
  assert.deepEqual([p.module.vmp, p.module.imp, p.inverter.acVoltage, p.inverter.maxKva], [40, 16, 690, 310]);
  assert.equal(releaseHostElec(p, given, base), true);
  applyHostDesign(p, base);
  assert.deepEqual(p.module, before.module);
  assert.deepEqual([p.inverter.acVoltage, p.inverter.maxKva], [before.inverter.acVoltage, before.inverter.maxKva]);
  assert.equal(releaseHostElec(p, base, base), false, '받던 것이 없으면 배선안의 값을 건드리지 않는다');
  // 출력이 다른 모듈로 바꾸면서 지워도 두 번 비례시키지 않는다
  applyHostDesign(p, given);
  const next = { ...base, moduleW: 700 };
  releaseHostElec(p, given, next);
  applyHostDesign(p, next);
  assert.ok(Math.abs(p.module.imp - (DEFAULT_PARAMS.module.imp * 700) / DEFAULT_PARAMS.module.watt) < 0.011, String(p.module.imp));
});

test('단가를 조금씩 이어서 고쳐도 비용 최적 위치를 처음부터 다시 고른 것과 같다', () => {
  for (const [mw, st] of [[6, 2], [20, 4]]) {
    const p = clone(DEFAULT_PARAMS);
    p.layout.dcMWp = mw;
    p.station.count = st;
    p.inverter.placement = 'auto';
    const won = p.econ.trenchCost;
    const cache = {}; // 화면처럼 앞서 계산한 것을 기억한 채로
    for (let i = -30; i < 30; i++) {
      p.econ.trenchCost = won * 1.004 ** i;
      assert.equal(sig(evaluate(p, cache)), sig(evaluate(p, {})), `${mw} MWp · 트렌치 ${Math.round(p.econ.trenchCost)} 원/m`);
    }
  }
});

test('무엇을 적었다가 무엇으로 바꾸든 처음부터 그 조건으로 시작한 것과 같다', () => {
  const base = { dcMWp: 20, moduleW: 640, inverterType: 'string', inverterKw: 300 };
  const fresh = (hd) => { const p = clone(DEFAULT_PARAMS); applyHostDesign(p, hd, { seedStations: true }); return p; };
  const designs = [];
  for (const moduleW of [640, 650, 725])
    for (const spec of [{}, { moduleVmp: 41.2 }, { moduleIsc: 16.45 }, { moduleVmp: 44.6, moduleImp: 14.5, moduleIsc: 15.3 }])
      for (const inv of [{}, { inverterKw: 110, inverterMaxKva: 121, inverterAcV: 380 }]) designs.push({ ...base, moduleW, ...spec, ...inv });
  for (const a of designs) for (const b of designs) {
    const q = fresh(a);
    releaseHostElec(q, a, b);
    applyHostDesign(q, b);
    const r = fresh(b);
    for (const k of ['vmp', 'imp', 'isc', 'watt']) assert.ok(Math.abs(q.module[k] - r.module[k]) < 0.0151, `${k} ${q.module[k]} / ${r.module[k]} · ${JSON.stringify([a, b])}`);
    assert.ok(Math.abs(q.inverter.maxKva - r.inverter.maxKva) <= 1 && q.inverter.acVoltage === r.inverter.acVoltage, `${q.inverter.maxKva} / ${r.inverter.maxKva} · ${JSON.stringify([a, b])}`);
  }
});
