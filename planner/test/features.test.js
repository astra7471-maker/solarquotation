// 실제 도면 없이 회전된 mm 도면을 직접 만들어 읽고 좌표를 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initSync, read_drawing, write_output } from '../src/dwg/pvcad_core.js';
import { readLayout } from '../src/dwg/read.js';
import { sampleSpec } from '../src/dwg/sample.js';
import { clone, DEFAULT_PARAMS, drawingToCad, evaluate, normalizeParams, registerDrawing } from '../src/engine/index.js';

initSync({ module: readFileSync(new URL('../wasm/pvcad_core_bg.wasm', import.meta.url)) });
const core = { read_drawing, write_output };
const read = spec => readLayout(core, write_output(undefined, JSON.stringify(spec)), '후보.dwg').data;

test('도면 후보는 고르기 전에는 계산에 들어가지 않고, 글자 원문을 저장하지 않는다', () => {
  const { spec } = sampleSpec({ unit: 'mm' });
  const mark = spec.items.find(q => q.t === 'text' && q.text.includes('인버터'));
  spec.items.push({ ...mark, layer: 'NOTE', text: '전기실 A', y: mark.y + 5000 });
  const d = read(spec);
  assert.equal(d.features.filter(q => q.kind === 'inv').length, 4);
  assert.equal(d.features.filter(q => q.kind === 'station').length, 1);
  assert.equal(d.features.filter(q => q.kind === 'road').length, 2);
  assert.ok(!JSON.stringify(d).includes('전기실 A'));
  const p = clone(DEFAULT_PARAMS);
  registerDrawing(d);
  p.site = { ...p.site, mode: 'drawing', drawing: { id: d.id } };
  p.inverter.placement = 'auto';
  p.station.count = 2;
  const cache = {}, first = evaluate(p, cache);
  const idx = kind => d.features.findIndex(q => q.kind === kind);
  const at = (q, k) => Math.hypot(q.x - d.features[idx(k)].p[0], q.y - d.features[idx(k)].p[1]) < 0.001;
  const [x, y] = drawingToCad(d, ...d.features[idx('inv')].p);
  assert.ok(Math.hypot(x - mark.x, y - mark.y) < 10);
  assert.ok(!first.devices.some(q => at(q, 'inv')));
  p.site.drawing.use = ['inv', 'station', 'road'].map(idx);
  const used = evaluate(p, cache);
  assert.ok(used.devices.some(q => at(q, 'inv')));
  assert.ok(used.stations.some(q => at(q, 'station')));
  assert.ok(used.site.roadGrid > first.site.roadGrid);
  assert.equal(used.devices.length, first.devices.length);
  assert.equal(used.cost.total, evaluate(normalizeParams(JSON.parse(JSON.stringify(p)))).cost.total);
  assert.ok(!used.warnings.some(w => w.level === 'error'));
  delete p.site.drawing.use;
  assert.equal(evaluate(p, cache).cost.total, first.cost.total);
});

test('관련 표기와 도로 선이 없으면 위치나 도로를 추측하지 않는다', () => {
  const { spec } = sampleSpec({});
  spec.items = spec.items.filter(t => !['ROAD', 'INVERTER'].includes(t.layer));
  assert.deepEqual(read(spec).features, []);
});
