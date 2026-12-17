// 견적기(1.9.5~)가 프로젝트에 저장한 도면 배치(plan)를 이 프로그램의 도면 배치(engine/drawing.js 의 registerDrawing 에 넣는 것)로 바꾼다.
//
// plan 의 모양: { key, name, rot(도), mod:[줄 방향, 그 직각], t:[서쪽 끝 x, 가운데 y, 길이, 남북 폭, 모듈 수, 단 수]×n,
//                tf:[도면 X, 도면 Y, 각(라디안), 1 m 의 도면 길이], bg:[[x, y, dx, dy, …](0.1 m 눈금의 정수)…],
//                one: 같은 어레이를 또 그린 부분이 있는지 보고 넣은 것인지(1.9.6~) }
// 두 프로그램 모두 줄이 가로, 배치의 왼쪽 아래가 원점이라 좌표는 그대로 쓴다(수배전반 자리를 끌어 옮겨 둔 값도 그대로 맞는다).

import { suggestPerString } from './arrays.js';

const r2 = (v) => Math.round(v * 100) / 100;

const mostCommon = (list) => {
  const freq = new Map();
  for (const v of list) freq.set(v, (freq.get(v) || 0) + 1);
  return [...freq].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] > a[0]) ? b : a), [0, 0])[0];
};

/** @returns {object | null} 쓸 수 없는 모양이면 null */
export function fromPlan(plan) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.t) || !plan.t.length || plan.t.length % 6 || !plan.t.every(Number.isFinite)) return null;
  const t = [];
  const counts = [];
  const tiers = [];
  let mu = 0;
  let mv = 0;
  for (let i = 0; i < plan.t.length; i += 6) {
    const [x0, y, len, dep, m, n] = plan.t.slice(i, i + 6);
    if (!(len > 0) || !(dep > 0) || !(m >= 1)) return null;
    t.push(r2(x0), r2(x0 + len), r2(y), r2(dep), Math.round(m));
    counts.push(Math.round(m));
    tiers.push(Math.max(1, Math.round(n) || 1));
  }
  const mod = Array.isArray(plan.mod) ? plan.mod.map(Number) : [];
  if (mod[0] > 0 && mod[1] > 0) [mu, mv] = mod;
  else {
    // 모듈 크기가 적혀 있지 않으면 첫 구조물에서 잰다
    mu = (plan.t[2] * tiers[0]) / counts[0];
    mv = plan.t[3] / tiers[0];
  }
  const tf = Array.isArray(plan.tf) && plan.tf.length === 4 && plan.tf.every(Number.isFinite) && plan.tf[3] > 0 ? plan.tf : null;
  const scale = tf ? 1 / tf[3] : 1;
  const lines = [];
  for (const q of Array.isArray(plan.bg) ? plan.bg : []) {
    if (!Array.isArray(q) || q.length < 4 || !q.every(Number.isFinite)) continue;
    const p = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i + 1 < q.length; i += 2) {
      x += q[i];
      y += q[i + 1];
      p.push(r2(x / 10), r2(y / 10));
    }
    lines.push(p);
  }
  return {
    id: String(plan.key || `d${counts.length}`).slice(0, 60),
    name: String(plan.name || '').slice(0, 120),
    t,
    mu,
    mv,
    tiers: mostCommon(tiers),
    rot: tf ? (tf[2] * 180) / Math.PI : Number(plan.rot) || 0,
    org: tf ? [tf[0], tf[1]] : [0, 0],
    scale,
    unit: Math.abs(scale - 0.001) < 1e-9 ? 'mm' : Math.abs(scale - 0.01) < 1e-9 ? 'cm' : 'm',
    modules: counts.reduce((s, n) => s + n, 0),
    stray: 0,
    suggest: suggestPerString(counts) || 0,
    common: mostCommon(counts),
    kind: 'module',
    one: plan.one ? 1 : 0,
    lines,
  };
}
