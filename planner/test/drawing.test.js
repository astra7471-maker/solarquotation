// 도면(DWG)에서 가져온 배치로 배선을 계산하는 길 전체를 시험한다: 도면 만들기 → 읽기 → 배치 → 계산.
// 도면은 「태양광 어레이 그리기」의 예제 도면 명세로 그 자리에서 만든다(실제 사업 도면은 쓰지 않는다).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { initSync, read_drawing, write_output } from '../src/dwg/pvcad_core.js';
import { sampleSpec } from '../src/dwg/sample.js';
import { copiesIn, readLayout } from '../src/dwg/read.js';
import { fromPlan } from '../src/dwg/plan.js';
import { DEFAULT_PARAMS, clone, normalizeParams } from '../src/engine/defaults.js';
import { drawingData, drawingMode, drawingToCad, forgetDrawing, registerDrawing } from '../src/engine/drawing.js';
import { evaluate } from '../src/engine/evaluate.js';
import { hostExport } from '../src/engine/host.js';
import { parcelMode } from '../src/engine/layout.js';
import { sheetsSpec } from './sheets.mjs';

initSync({ module: readFileSync(new URL('../wasm/pvcad_core_bg.wasm', import.meta.url)) });
const core = { read_drawing, write_output };

const WATT = 640;
const sample = sampleSpec({});
const bytes = write_output(undefined, JSON.stringify(sample.spec));
const { data, info } = readLayout(core, bytes, '예제 배치도.dwg');
registerDrawing(data);

function params(patch = {}) {
  const p = clone(DEFAULT_PARAMS);
  p.site.mode = 'drawing';
  p.site.drawing = { id: data.id };
  p.module.watt = WATT;
  p.table.modulesPerString = 26;
  p.layout.dcMWp = (sample.modules * WATT) / 1e6;
  for (const [k, v] of Object.entries(patch)) {
    const keys = k.split('.');
    let o = p;
    for (const key of keys.slice(0, -1)) o = o[key];
    o[keys[keys.length - 1]] = v;
  }
  return p;
}

test('도면: 예제 도면의 모듈을 빠짐없이 읽어 구조물로 묶는다', () => {
  assert.equal(info.format, 'DWG');
  assert.equal(info.kind, 'module');
  assert.equal(info.modules, sample.modules);
  assert.equal(info.stray, 0);
  assert.equal(data.t.length, info.tables * 5);
  let sum = 0;
  for (let i = 0; i < info.tables; i++) {
    const m = data.t[5 * i + 4];
    assert.ok(m === 52 || m === 26, `구조물의 모듈 수 ${m}`);
    assert.ok(data.t[5 * i + 1] > data.t[5 * i], '구조물 길이');
    sum += m;
  }
  assert.equal(sum, sample.modules);
  assert.equal(data.tiers, 2);
  assert.ok(Math.abs(data.rot - 12) < 0.05, `줄 방향 ${data.rot}°`);
  assert.equal(data.suggest, 26);
  assert.equal(data.common, 52);
  assert.ok(Math.abs(data.mu - 1.134) < 0.01 && Math.abs(data.mv - 2.238) < 0.02, `모듈 ${data.mu} × ${data.mv}`);
  // 글자(표제란·주기)는 담지 않는다
  assert.ok(!JSON.stringify(data).includes('예제 모듈 배치도'));
});

test('도면: 계산 좌표를 도면 좌표로 되돌리면 그 자리에 모듈이 있다(뒤집히거나 어긋나지 않는다)', () => {
  // 예제 도면의 모듈 중심(도면 좌표, mm)
  const cents = [];
  for (const it of sample.spec.items) {
    if (it.t !== 'poly' || it.layer !== 'MODULE') continue;
    let x = 0;
    let y = 0;
    for (let i = 0; i < 8; i += 2) {
      x += it.pts[i] / 4;
      y += it.pts[i + 1] / 4;
    }
    cents.push([x, y]);
  }
  assert.equal(cents.length, sample.modules);
  let worst = 0;
  for (let i = 0; i < info.tables; i++) {
    const [x0, x1, y] = [data.t[5 * i], data.t[5 * i + 1], data.t[5 * i + 2]];
    // 구조물 가운데는 위·아래 단 사이의 틈이다: 가장 가까운 모듈 중심까지 모듈 길이의 절반 남짓
    const [cx, cy] = drawingToCad(data, (x0 + x1) / 2, y);
    let best = Infinity;
    for (const q of cents) best = Math.min(best, Math.hypot(q[0] - cx, q[1] - cy));
    worst = Math.max(worst, best);
  }
  assert.ok(worst < 1400, `구조물 가운데에서 가장 가까운 모듈까지 ${worst.toFixed(0)} mm`);
  // 왼쪽 경계가 비스듬하다: 북쪽 줄이 남쪽 줄보다 왼쪽에서 시작하고, 오른쪽 끝은 줄마다 같다
  const rows = new Map();
  for (let i = 0; i < info.tables; i++) {
    const y = Math.round(data.t[5 * i + 2] * 10) / 10;
    const r = rows.get(y) || { a: Infinity, b: -Infinity };
    r.a = Math.min(r.a, data.t[5 * i]);
    r.b = Math.max(r.b, data.t[5 * i + 1]);
    rows.set(y, r);
  }
  const ys = [...rows.keys()].sort((a, b) => a - b);
  assert.equal(ys.length, 20);
  assert.ok(rows.get(ys[ys.length - 1]).a < rows.get(ys[0]).a - 20, '북쪽 줄이 더 길다');
  for (const y of ys) assert.ok(Math.abs(rows.get(y).b - rows.get(ys[0]).b) < 0.5, '오른쪽 끝이 가지런하다');
});

test('도면: 그려진 자리 그대로 스트링을 나누고 배선을 계산한다', () => {
  const r = evaluate(params(), {});
  const D = r.site.drawing;
  assert.equal(D.id, data.id);
  assert.equal(D.tables, info.tables);
  assert.equal(D.modules, sample.modules);
  assert.equal(D.leftover, 0);
  assert.equal(D.strings, sample.modules / 26);
  assert.equal(D.cells, 3, '구역 사이 도로와 아래 구역의 관리 통로로 나뉜 칸');
  assert.ok(D.pathM > 100, `안쪽 길 ${D.pathM}`);
  assert.ok(Math.abs(D.pitch - 9) < 0.05, `행 간격 ${D.pitch}`);
  assert.equal(r.totals.nStrings, D.strings);
  assert.ok(Math.abs(r.totals.dcKwp - (sample.modules * WATT) / 1000) < 1e-6);
  assert.equal(r.params.layout.rowPitch, D.pitch);
  // 구조물: 스트링이 달린 것 + 조각만 얹힌 것 = 도면의 구조물
  assert.equal(r.tables.length + r.site.structs.length / 5, info.tables);
  assert.equal(r.tables.reduce((s, T) => s + T.n, 0), D.strings);
  for (let t = 0; t < r.tables.length; t++) assert.ok(r.tableDev[t] >= 0, `구조물 ${t} 이 어느 인버터에도 물리지 않았다`);
  assert.equal(r.devices.reduce((s, d) => s + d.strings, 0), D.strings);
  assert.ok(r.devices.every((d) => d.strings > 0));
  assert.ok(r.stations.length >= 1 && r.feeders.length >= 1);
  assert.equal(r.stat.dcString.circuits, D.strings);
  assert.equal(r.stat.lv.circuits, r.devices.length);
  assert.ok(r.trench.total > 0 && r.cost.cable > 0);
  assert.deepEqual(r.warnings.filter((w) => w.level === 'error'), []);
  assert.ok(!r.warnings.some((w) => /설계 조건의/.test(w.text)), '용량이 같으면 다르다는 경고가 없다');
  // 부지 경계는 구조물을 모두 감싼다
  for (const T of r.tables) {
    assert.ok(T.x0 >= r.site.bbox.minX && T.x1 <= r.site.bbox.maxX && T.y >= r.site.bbox.minY && T.y <= r.site.bbox.maxY);
  }
  // 케이블 경로는 부지 안에 있다
  for (const e of r.edges) {
    for (const [x, y] of [[e.x1, e.y1], [e.x2, e.y2]]) assert.ok(x >= r.site.bbox.minX - 1e-6 && x <= r.site.bbox.maxX + 1e-6 && y >= r.site.bbox.minY - 1e-6 && y <= r.site.bbox.maxY + 1e-6);
  }
  const x = hostExport(r);
  assert.equal(x.site.mode, 'drawing');
  assert.ok(x.site.arrayM2 > 0 && x.site.arrayM2 < x.site.areaM2);
  assert.equal(x.counts.strings, D.strings);
  assert.ok(Number.isFinite(r.cost.total));
});

test('도면: 크기가 조금 다른 모듈과 방향이 다른 구조물도 빠뜨리지 않는다', () => {
  // 예제 도면(12° 돌아간 mm 도면)의 동쪽에 구조물을 더 그린다. u·v 는 예제의 줄 방향과 그 직각 좌표(m)
  const rot = (12 * Math.PI) / 180;
  const at = (u, v) => [(235000 + u * Math.cos(rot) - v * Math.sin(rot)) * 1000, (412000 + u * Math.sin(rot) + v * Math.cos(rot)) * 1000];
  const spec = JSON.parse(JSON.stringify(sample.spec));
  const rect = (u, v, w, h) => spec.items.push({ t: 'poly', layer: 'MODULE', pts: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].flatMap(([a, b]) => at(u + a, v + b)), closed: true });
  // 1) 경사가 달라 평면에서 10% 짧게 그려진 모듈: 2단 × 26열 세 대
  const mv = 2.382 * Math.cos((20 * Math.PI) / 180);
  for (let k = 0; k < 3; k++) for (let i = 0; i < 26; i++) for (const s of [-1, 1]) rect(190 + i * 1.154, -k * 9 + s * 0.46 * mv, 1.134, 0.9 * mv);
  // 2) 직각으로 놓인 구조물 두 대(세로로 긴 2 × 13)
  for (let k = 0; k < 2; k++) for (let i = 0; i < 13; i++) for (const s of [-1, 1]) rect(250 + k * 12 + s * (mv + 0.02) / 2, -i * 1.154, mv, 1.134);
  // 3) 크기가 뚜렷이 다른 사각형(범례 따위)은 세지 않는다
  for (let i = 0; i < 10; i++) rect(200 + i * 3, 40, 1.9, 1.0);
  const { data: d, info: q } = readLayout(core, write_output(undefined, JSON.stringify(spec)), '섞인 배치도.dwg');
  assert.equal(d.modules, sample.modules + 3 * 52 + 2 * 26);
  assert.equal(q.sizes, 2);
  assert.equal(q.stray, 0);
  assert.equal(q.other, 10);
  assert.equal(q.skewed, 0, '직각은 비스듬한 것이 아니다');
  assert.ok(Math.abs(d.rot - 12) < 0.01, '모듈이 가장 많은 방향에 맞춘다');
  const t = Array.from({ length: d.t.length / 5 }, (_, i) => d.t.slice(5 * i, 5 * i + 5));
  // 직각으로 놓인 것은 가로 4.5 m · 세로 15 m 쯤의 좁고 긴 자리로 남는다
  const tall = t.filter(([x0, x1, , dep]) => dep > 14 && x1 - x0 < 5);
  assert.equal(tall.reduce((s, e) => s + e[4], 0), 52);
  // 서로 겹치는 구조물이 없다
  for (let i = 0; i < t.length; i++) {
    for (let j = i + 1; j < t.length; j++) {
      const [a0, a1, ay, ad] = t[i];
      const [b0, b1, by, bd] = t[j];
      assert.ok(Math.min(a1, b1) - Math.max(a0, b0) < 0.02 || Math.min(ay + ad / 2, by + bd / 2) - Math.max(ay - ad / 2, by - bd / 2) < 0.02, `${i} ${j}`);
    }
  }
  // 계산까지 된다
  registerDrawing(d);
  const r = evaluate(params({ 'site.drawing': { id: d.id }, 'layout.dcMWp': (d.modules * WATT) / 1e6 }), {});
  assert.equal(r.site.drawing.modules, d.modules);
  assert.ok(r.cost.total > 0);
  forgetDrawing(d.id);
});

test('견적기 도면: 프로젝트에 저장된 배치를 같은 자리·같은 도면 좌표로 옮긴다', () => {
  // 견적기(1.9.5~)의 저장 모양: [서쪽 끝, 가운데 y, 길이, 남북 폭, 모듈 수, 단 수] · tf [X, Y, 각, 1 m 의 도면 길이] · bg 는 0.1 m 눈금의 이은 값
  const t = [];
  for (let k = 0; k < 6; k++) for (let i = 0; i < 4; i++) t.push(i * 31, 2.25 + k * 9, 30, 4.5, 52, 2);
  const turn = 0.2;
  const plan = { v: 1, key: 'd1234abcd', name: '배치.dwg', rot: 11.46, mod: [1.134, 2.238], modules: 24 * 52, t, tf: [1000, 2000, turn, 1000], bg: [[0, 0, 1200, 0, 0, 500]] };
  const d = fromPlan(plan);
  assert.ok(registerDrawing(d));
  assert.equal(d.id, 'd1234abcd');
  assert.equal(d.t.length, 24 * 5);
  assert.deepEqual(d.t.slice(0, 5), [0, 30, 2.25, 4.5, 52]);
  assert.equal(d.modules, 24 * 52);
  assert.equal(d.suggest, 26);
  assert.equal(d.unit, 'mm');
  assert.deepEqual(d.lines, [[0, 0, 120, 0, 120, 50]]);
  // 도면 좌표로 되돌리는 식이 견적기의 것과 같다
  for (const [x, y] of [[0, 0], [31, 2.25], [120, 50]]) {
    const [X, Y] = drawingToCad(d, x, y);
    assert.ok(Math.abs(X - (1000 + 1000 * (x * Math.cos(turn) - y * Math.sin(turn)))) < 1e-6);
    assert.ok(Math.abs(Y - (2000 + 1000 * (x * Math.sin(turn) + y * Math.cos(turn)))) < 1e-6);
  }
  const p = clone(DEFAULT_PARAMS);
  Object.assign(p.site, { mode: 'drawing', drawing: { id: d.id } });
  p.table.modulesPerString = 26;
  p.layout.dcMWp = (d.modules * p.module.watt) / 1e6;
  const r = evaluate(p, {});
  assert.equal(r.site.drawing.tables, 24);
  assert.equal(r.totals.nStrings, 48);
  // 모양이 맞지 않으면 쓰지 않는다
  for (const bad of [null, {}, { ...plan, t: t.slice(1) }, { ...plan, t: [0, 0, -1, 4, 52, 2] }, { ...plan, t: [0, 0, 30, 4, 'x', 2] }]) assert.equal(fromPlan(bad), null);
  forgetDrawing(d.id);
});

const readSheets = (o) => {
  const S = sheetsSpec(o);
  return { S, ...readLayout(core, write_output(undefined, JSON.stringify(S.spec)), '시트.dwg') };
};
/** 구조물 가운데를 도면 좌표로 되돌렸을 때, 전체 배치도의 모듈 가운데에서 가장 멀리 벗어난 거리 (m) */
const awayFrom = (d, centers) => {
  let worst = 0;
  for (let i = 0; i < d.t.length; i += 5) {
    const [x, y] = drawingToCad(d, (d.t[i] + d.t[i + 1]) / 2, d.t[i + 2]);
    let best = Infinity;
    for (const c of centers) best = Math.min(best, Math.abs(c[0] - x) + Math.abs(c[1] - y));
    worst = Math.max(worst, best / 1000);
  }
  return worst;
};
const rowsOf = (d) => new Set(Array.from({ length: d.t.length / 5 }, (_, i) => Math.round(d.t[5 * i + 2] * 10))).size;

test('또 그린 도면: 전체 배치도와 확대도로 나눠 그린 어레이는 한 벌만 쓰고, 모두 쓸 수도 있다', () => {
  for (const o of [{}, { frames: false }, { parts: 2 }]) {
    const { S, data: d, info: q, copies } = readSheets(o);
    const label = JSON.stringify(o);
    assert.ok(copies && copies.sure, label);
    assert.equal(d.modules, S.modules, label);
    assert.equal(q.modules, S.modules, label);
    assert.equal(copies.one.data, d, label);
    assert.equal(copies.all.data.modules, S.total, label);
    assert.equal(copies.places, o.parts === 2 ? 6 : 3, label);
    assert.notEqual(copies.all.data.id, d.id, label);
    assert.ok(d.one === 1 && copies.all.data.one === 1, '다시 열 때 또 묻지 않는다');
    // 남은 것은 전체 배치도의 구조물이고, 도면 좌표로 되돌려도 그 자리다
    assert.equal(rowsOf(d), 18, label);
    assert.ok(awayFrom(d, S.centers) < 2, `${label} ${awayFrom(d, S.centers)}`);
    assert.equal(Math.min(...Array.from({ length: d.t.length / 5 }, (_, i) => d.t[5 * i])), 0);
    // 계산: 한 벌이 모두 쓴 것보다 작고, 스트링 수는 한 벌의 것이다
    for (const x of [d, copies.all.data]) registerDrawing(x);
    const run = (x) => evaluate(params({ 'site.drawing': { id: x.id }, 'layout.dcMWp': (x.modules * WATT) / 1e6 }), {});
    const [r1, r2] = [run(d), run(copies.all.data)];
    assert.equal(r1.totals.nStrings, S.modules / 26, label);
    assert.ok(r1.cost.total < r2.cost.total / 1.5, `${label} ${r1.cost.total} ${r2.cost.total}`);
    for (const x of [d, copies.all.data]) forgetDrawing(x.id);
  }
});

test('또 그린 도면: 확대도를 종이에 맞춰 돌려 그렸어도 남긴 한 벌은 제 방향대로 놓인다', () => {
  for (const o of [{ partRot: 0 }, { partRot: 0, parts: 2 }, { partRot: 30, parts: 2 }, { rot: 98, partRot: 0, parts: 2 }]) {
    const { S, data: d, info: q, copies } = readSheets(o);
    const label = JSON.stringify(o);
    assert.ok(copies && copies.sure, label);
    assert.equal(d.modules, S.modules, label);
    assert.equal(q.skewed, 0, label);
    assert.equal(rowsOf(d), 18, label);
    const want = o.rot || 8;
    assert.ok(Math.abs(((((d.rot - want) % 180) + 270) % 180) - 90) < 0.05, `${label} ${d.rot}°`);
    assert.ok(awayFrom(d, S.centers) < 2, `${label} ${awayFrom(d, S.centers)}`);
  }
});

test('또 그린 도면: 저장돼 있던 배치에서도 도면 파일 없이 같은 한 벌을 찾는다', () => {
  const { S, data: d, copies } = readSheets({});
  const all = copies.all.data;
  const got = copiesIn(all);
  assert.ok(got && got.sure);
  assert.equal(got.all.data, all);
  const one = got.one.data;
  assert.equal(one.modules, S.modules);
  assert.equal(one.t.length, d.t.length);
  // 같은 줄의 구조물은 차례가 바뀔 수 있다(저장본의 좌표는 cm 로 반올림돼 있다)
  const flat = ({ t }) => Array.from({ length: t.length / 5 }, (_, i) => t.slice(5 * i, 5 * i + 5)).sort((p, q) => Math.round(p[2]) - Math.round(q[2]) || p[0] - q[0]).flat();
  flat(one).forEach((v, i) => assert.ok(Math.abs(v - flat(d)[i]) < 0.021, `${i}: ${v} ${flat(d)[i]}`));
  assert.ok(awayFrom(one, S.centers) < 2);
  assert.deepEqual([one.mu, one.mv, one.rot, one.scale, one.unit, one.kind, one.tiers, one.common, one.suggest], [d.mu, d.mv, d.rot, d.scale, d.unit, d.kind, d.tiers, d.common, d.suggest]);
  assert.ok(registerDrawing(one));
  forgetDrawing(one.id);
  // 견적기가 저장한 모양에서 옮긴 것도 마찬가지다. 견적기가 이미 보고 넣은 것(1.9.6~)은 표시가 따라온다
  const t = [];
  for (let i = 0; i < all.t.length; i += 5) t.push(all.t[i], all.t[i + 2], all.t[i + 1] - all.t[i], all.t[i + 3], all.t[i + 4], 2);
  const plan = { v: 1, key: 'd1234abcd', name: '배치.dwg', rot: all.rot, mod: [all.mu, all.mv], modules: all.modules, t, tf: [...all.org, (all.rot * Math.PI) / 180, 1 / all.scale], bg: [] };
  const from = fromPlan(plan);
  assert.equal(from.one, 0);
  assert.equal(copiesIn(from).one.data.modules, S.modules);
  assert.ok(awayFrom(copiesIn(from).one.data, S.centers) < 2);
  assert.equal(fromPlan({ ...plan, one: 1 }).one, 1);
});

test('또 그린 도면: 한 번만 그린 도면은 그대로 두고, 똑같은 배치가 둘뿐이면 빼지 않고 알리기만 한다', () => {
  assert.equal(readLayout(core, bytes, '예제 배치도.dwg').copies, null);
  assert.equal(copiesIn(data), null);
  const { S, data: d, copies } = readSheets({ whole: 2, parts: 0 });
  assert.equal(copies.sure, false);
  assert.equal(d.modules, S.total);
  assert.equal(copies.one.data.modules, S.modules);
  assert.equal(copies.all.data, d);
});

test('또 그린 도면: 구조물 외곽만 그린 시트도 한 벌만 쓰고, 한 대의 단 × 열을 고쳐 다시 세도 같다', () => {
  const S = sheetsSpec({ outline: true });
  const b = write_output(undefined, JSON.stringify(S.spec));
  const g = readLayout(core, b, '외곽.dwg');
  assert.equal(g.info.kind, 'table');
  assert.ok(g.copies && g.copies.sure);
  assert.deepEqual([g.data.modules, g.copies.all.data.modules], [S.modules, S.total]);
  assert.ok(awayFrom(g.data, S.centers) < 1);
  const h = readLayout(core, b, '외곽.dwg', { tiers: 1, cols: 24 });
  assert.deepEqual([h.data.modules, h.copies.all.data.modules], [(S.modules / 52) * 24, (S.total / 52) * 24]);
});

test('도면: 설계 조건의 용량과 다르면 알리고, 직렬 수가 맞지 않으면 남는 모듈을 알린다', () => {
  const r = evaluate(params({ 'layout.dcMWp': 20 }), {});
  assert.ok(r.warnings.some((w) => /설계 조건의 20 MWp와 다릅니다/.test(w.text)));
  assert.equal(r.totals.nStrings, sample.modules / 26, '물량은 도면 기준');
  const r2 = evaluate(params({ 'table.modulesPerString': 28 }), {});
  assert.ok(r2.site.drawing.leftover > 0);
  assert.ok(r2.warnings.some((w) => /남는 모듈/.test(w.text)));
  assert.equal(r2.site.drawing.suggest, 26);
});

test('도면: 설계 조건의 용량과 다르면 인버터·발전소 수를 도면 용량으로 다시 잡는다', () => {
  const strings = sample.modules / 26;
  const kwp = (sample.modules * WATT) / 1000;
  // 100 MWp 설계(인버터 333대)에 2.6 MWp 도면을 넣은 경우
  const r = evaluate(params({ 'layout.dcMWp': 100, 'inverter.count': 333, 'inverter.ratedKw': 300, 'station.count': 2 }), {});
  assert.equal(r.site.drawing.capOff, true);
  assert.equal(r.devices.length, Math.floor(kwp / 300));
  assert.equal(hostExport(r).site.drawing.capOff, true);
  assert.equal(hostExport(r).site.drawing.strings, strings);
  // 2 MW 단위 발전소 10곳(20 MWp)이던 설계: 발전소 하나의 크기는 그대로 두고 수만 줄인다
  const u = evaluate(params({ 'layout.dcMWp': 20, 'station.plants': 10, 'station.count': 10, 'inverter.count': 60, 'inverter.ratedKw': 300 }), {});
  const n = Math.ceil(kwp / 1000 / 2 - 1e-6);
  assert.equal(u.stations.length, n);
  assert.equal(u.devices.length, n * Math.floor(kwp / n / 300));
  // 용량이 같으면 설계 조건의 대수를 그대로 쓴다
  const same = evaluate(params({ 'inverter.count': 10 }), {});
  assert.equal(same.site.drawing.capOff, false);
  assert.equal(same.devices.length, 10);
  // 나눈 단지: 설계 조건이 발전소마다 스트링을 내림해 3곳 × 51개(153개)로 셌어도 도면(155개)과 같은 것으로 본다
  const k = 3;
  const floorKwp = k * Math.floor(strings / k) * 26 * WATT;
  const p = params({ 'layout.dcMWp': floorKwp / 1e6, 'station.plants': k, 'station.count': k, 'inverter.count': 9 });
  const q = evaluate(p, {});
  assert.equal(q.site.drawing.capOff, false);
  assert.ok(!q.warnings.some((w) => /다릅니다/.test(w.text)));
  assert.equal(q.devices.length, 9);
  assert.equal(q.totals.nStrings, strings);
});

test('도면: 인버터 대수·배치 방식·센트럴·단위 발전소에서도 계산된다', () => {
  const n = 9;
  const r = evaluate(params({ 'inverter.count': n }), {});
  assert.equal(r.devices.length, n);
  for (const placement of ['center', 'roadside', 'auto', 'station']) {
    const q = evaluate(params({ 'inverter.placement': placement }), {});
    assert.equal(q.totals.nStrings, sample.modules / 26, placement);
    assert.deepEqual(q.warnings.filter((w) => w.level === 'error'), [], placement);
  }
  const c = evaluate(params({ 'inverter.type': 'central', 'inverter.placement': 'roadside' }), {});
  assert.equal(c.collector, 'dcMain');
  assert.equal(c.totals.nStrings, sample.modules / 26);
  const p = params({ 'station.plants': 3, 'station.count': 3, 'inverter.count': 9 });
  assert.equal(parcelMode(p), false, '도면 배치는 필지로 나누지 않는다');
  const u = evaluate(p, {});
  assert.equal(u.site.parcels, null);
  assert.equal(u.stations.length, 3);
  assert.deepEqual(u.stations.map((S) => S.devs.length), [3, 3, 3]);
});

test('도면: 등록되지 않은 도면을 가리키는 안은 자동 배치로 돌아간다', () => {
  const p = params();
  assert.equal(drawingMode(p), true);
  assert.equal(normalizeParams(p).site.mode, 'drawing');
  assert.deepEqual(normalizeParams(p).site.drawing, { id: data.id });
  const q = params();
  q.site.drawing = { id: '없는-도면' };
  assert.equal(drawingMode(q), false);
  const n = normalizeParams(q);
  assert.equal(n.site.mode, 'auto');
  assert.equal(n.site.drawing, null);
  // 도면을 쓰지 않는 안에는 도면 자리가 비어 있다
  assert.equal(normalizeParams(clone(DEFAULT_PARAMS)).site.drawing, null);
  assert.equal(evaluate(clone(DEFAULT_PARAMS), {}).site.drawing, undefined);
});

test('도면: 모양이 맞지 않는 배치는 등록하지 않는다', () => {
  assert.equal(registerDrawing(null), false);
  assert.equal(registerDrawing({ id: 'x', t: [0, 1, 0, 1], mu: 1, mv: 2 }), false);
  assert.equal(registerDrawing({ id: 'x', t: [5, 1, 0, 1, 52], mu: 1, mv: 2 }), false);
  assert.equal(registerDrawing({ id: 'x', t: [0, 30, 0, 4.5, 52], mu: 0, mv: 2 }), false);
  assert.equal(registerDrawing({ id: 'x', t: [0, 30, 0, 4.5, 52], mu: 1.134, mv: 2.24 }), true);
  assert.ok(drawingData('x'));
  forgetDrawing('x');
  assert.equal(drawingData('x'), null);
});

test('도면: 구조물 외곽만 그려진 도면은 단 × 열로 나눠 센다', () => {
  // 30 × 4.5 m 구조물 4대씩 6줄(행 간격 9 m), m 단위
  const items = [];
  for (let r = 0; r < 6; r++) {
    for (let k = 0; k < 4; k++) {
      const x = 1000 + k * 30.5;
      const y = 2000 + r * 9;
      items.push({ t: 'poly', layer: 'TABLE', pts: [x, y, x + 30, y, x + 30, y + 4.5, x, y + 4.5], closed: true });
    }
  }
  const spec = { format: 'dwg', version: 'AC1027', units: 6, layers: [{ name: 'TABLE', color: 5 }], style: { name: 'NOTE', font: 'malgun.ttf' }, blocks: [], items };
  const b = write_output(undefined, JSON.stringify(spec));
  const got = readLayout(core, b, '외곽.dwg', { tiers: 2, cols: 26 });
  assert.equal(got.info.kind, 'table');
  assert.equal(got.info.tables, 24);
  assert.equal(got.info.modules, 24 * 52);
  assert.deepEqual(got.info.grid && [got.info.grid.tiers, got.info.grid.cols], [2, 26]);
  assert.ok(registerDrawing(got.data));
  const p = params({ 'layout.dcMWp': (24 * 52 * WATT) / 1e6 });
  p.site.drawing = { id: got.data.id };
  const r = evaluate(p, {});
  assert.equal(r.totals.nStrings, 48);
  assert.equal(r.site.drawing.kind, 'table');
  assert.ok(Math.abs(r.site.drawing.pitch - 9) < 0.05);
  forgetDrawing(got.data.id);
});
