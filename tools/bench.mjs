// 재기: 고치기 전(기준값)과 지금을 같은 장면으로 비교한다.   node tools/bench.mjs [--quick] [--save]
//   --quick  수배전반 옮겨 보기(3번 표)를 건너뛴다      --save  지금 값을 기준값(tools/bench/baseline.json)으로 적는다
// 금액은 배선 총비용(케이블 + 포설 + 트렌치 + 피더 + 수배전반), 억원. 견적이 배치 화면에 넘기는 단가로 센다.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { E, equip, nudge, params, root, run, scene } from './lib.mjs';

const quick = process.argv.includes('--quick'), save = process.argv.includes('--save');
const file = join(root, 'tools', 'bench', 'baseline.json');
const was = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const now = { place: {}, auto: {}, nudge: {}, pair: {} };
const eok = (v) => v / 1e8, pct = (a, b) => ((a / b - 1) * 100), f2 = (v) => v.toFixed(2), sg = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' %';
const pad = (s, n) => { s = String(s); let w = 0; for (const c of s) w += c.charCodeAt(0) > 0x2e7f || /[가-힣]/.test(c) ? 2 : 1; return s + ' '.repeat(Math.max(1, n - w)); };

const SCENES = [];
for (const mw of [5, 10, 20, 40, 60, 100]) for (const mva of [3.3, 6.6]) SCENES.push([`${mw} MWp · ${mva} MVA`, { dcMWp: mw, mvaS: mva }]);
SCENES.push(['1 MW × 20곳 · 110 kW', { dcMWp: 20, plantBy: 'unit', unitMW: 1, invKWs: 110 }], ['1 MW × 40곳 · 300 kW', { dcMWp: 40, plantBy: 'unit', unitMW: 1 }], ['2 MW × 20곳 · 300 kW', { dcMWp: 40, plantBy: 'unit', unitMW: 2 }]);
const PLACES = [['roadside', '도로변'], ['center', '어레이 내부'], ['auto', '비용 최적'], ['station', '수배전반 옆']];

console.log('── 1. 인버터 배치별 총비용(억원) · 괄호는 기준값과의 차이 ──');
console.log(pad('', 24) + PLACES.map((q) => pad(q[1], 20)).join(''));
const tot = {}, tot0 = {};
for (const [name, patch] of SCENES) {
  const row = now.place[name] = {};
  for (const [k] of PLACES) { row[k] = Math.round(run(scene(patch), k).cost.total); tot[k] = (tot[k] || 0) + row[k]; tot0[k] = (tot0[k] || 0) + ((was.place || {})[name] || {})[k]; }
  console.log(pad(name, 24) + PLACES.map(([k]) => { const o = ((was.place || {})[name] || {})[k]; return pad(f2(eok(row[k])) + (o && o !== row[k] ? ` (${sg(pct(row[k], o))})` : ''), 20); }).join(''));
}
console.log(pad('합', 24) + PLACES.map(([k]) => pad(f2(eok(tot[k])) + (tot0[k] && tot0[k] !== tot[k] ? ` (${sg(pct(tot[k], tot0[k]))})` : ''), 20)).join(''));

console.log('\n── 2. ‘비용 최적’이 나머지 세 배치보다 비싼 경우(트렌치 단가 0.7 ~ 4배) ──');
{
  let n = 0, worse = 0, max = 0, sum = 0, low = 0; const at = [];
  for (const [name, patch] of SCENES) for (const k of [0.7, 1, 1.5, 2, 3, 4]) {
    const c = Object.fromEntries(PLACES.map(([q]) => [q, run(scene(patch), q, k).cost.total])), o = Math.min(c.roadside, c.center, c.station);
    n++; sum += c.auto; low += Math.min(c.auto, o);
    if (c.auto > o * 1.00001) { worse++; const v = pct(c.auto, o); if (v > max) max = v; at.push(`${name} ×${k} ${sg(v)}`); }
  }
  now.auto = { n, worse, max: +max.toFixed(2), sum: Math.round(sum), low: Math.round(low) };
  const o = was.auto || {};
  console.log(`${n}가지 가운데 ${worse}가지 · 가장 크게 ${max.toFixed(1)} %${o.n ? `   (기준값 ${o.worse}가지 · ${o.max.toFixed(1)} %)` : ''}`);
  console.log(`‘비용 최적’ 합 ${f2(eok(sum))}억${o.sum && o.sum !== now.auto.sum ? ` (${sg(pct(sum, o.sum))})` : ''} · 네 배치 가운데 가장 싼 것의 합 ${f2(eok(low))}억`);
  if (at.length) console.log('  ' + at.slice(0, 12).join('\n  ') + (at.length > 12 ? `\n  … 모두 ${at.length}가지` : ''));
}

if (!quick) {
  console.log('\n── 3. 수배전반을 조금씩 옮기면 더 줄어드는 정도(작을수록 자리가 좋다) ──');
  for (const [name, patch] of SCENES.filter(([, q]) => q.dcMWp <= 40 && q.plantBy !== 'unit')) {
    const row = now.nudge[name] = {};
    for (const [k] of PLACES) { const { before, after } = nudge(params(scene(patch), k)); row[k] = +pct(after.cost.total, before.cost.total).toFixed(2); }
    const o = (was.nudge || {})[name] || {};
    console.log(pad(name, 24) + PLACES.map(([k, t]) => pad(`${t} ${row[k].toFixed(1)} %` + (o[k] !== undefined && Math.abs(o[k] - row[k]) >= 0.05 ? ` (전 ${o[k].toFixed(1)})` : ''), 28)).join(''));
  }
}

console.log('\n── 4. 등록 장비 짝마다의 총비용(20 MWp · 도로변) ──');
for (const m of ['LR8-66HYD-640M', 'JKM640N-78HL4-BDV', 'JKM660N-66QL6-BDV', 'NEG21C.20 725W']) for (const i of ['506KTL-H3', '330KTL-H1', '110KTL-M2']) {
  const k = `${m} + ${i}`, won = now.pair[k] = Math.round(run(scene({ dcMWp: 20, gridKV: '22.9', ...equip(m, i) }), 'roadside').cost.total), o = (was.pair || {})[k];
  console.log(pad(k, 32) + f2(eok(won)) + '억' + (o && o !== won ? ` (${sg(pct(won, o))})` : ''));
}

console.log('\n── 5. 첫 계산 시간(100 MWp · 6.6 MVA, 가운데 값) ──');
console.log(PLACES.map(([k, t]) => { const p = params(scene({ dcMWp: 100 }), k), ms = [0, 1, 2, 3, 4].map(() => { const t0 = performance.now(); E.evaluate(p, {}); return performance.now() - t0; }).sort((a, b) => a - b); return `${t} ${ms[2].toFixed(0)} ms`; }).join(' · '));

if (save) { writeFileSync(file, JSON.stringify(now, null, 1)); console.log('\n기준값으로 적었습니다: tools/bench/baseline.json'); }
