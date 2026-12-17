// 재기(bench.mjs)와 실험에서 함께 쓰는 것: 화면 없이, 화면과 같은 조건으로 배선을 계산한다.
//   import { A, scene, run } from './lib.mjs';
//   const r = run(scene({ dcMWp: 40, mvaS: 6.6 }), 'station');      // r.cost.total = 총비용(원). 견적과 같은 단가로 센다
// ENGINE 환경 변수로 다른 엔진 사본(index.js 경로)을 줄 수 있다.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'app', 'src', f), 'utf8');

/** 바깥 화면의 계산 함수(화면 없이 쓸 수 있는 것만) */
export const A = new Function('lsGet', 'document', ['04-engine.js', '19-equip.js'].map(src).join('\n')
  + '\nreturn { derive, plantBlocks, blockIssue, gcrOf, tiltSpec, equipElec, EQUIP_SEED, equipSeedRows };')(() => null, { addEventListener() {} });

const enginePath = process.env.ENGINE ? resolve(process.env.ENGINE) : join(root, 'planner', 'src', 'engine', 'index.js');
/** 배선 엔진 */
export const E = await import(pathToFileURL(enginePath).href);

const bench = JSON.parse(readFileSync(join(root, 'tools', 'bench', 'input.json'), 'utf8'));
export const DESIGN0 = bench.design; // 새 프로젝트의 설계 조건
export const PRICES = bench.prices; // 프로그램이 배치 화면에 넘기는 단가: 케이블 단가표(2026-12 시세) · 트렌치 1 m · 피더 한 회선

/** 설계 조건 → 배선 엔진에 넘기는 값. app/src/18-wiring.js 의 wireDesign() 과 같다 */
export function hostDesign(d, V = A.derive(d)) {
  const str = d.inv !== 'central';
  return {
    strings: V.strings, dcMWp: V.plants ? V.dcMWp : +d.dcMWp, moduleW: +d.modW, moduleL: +d.modL, moduleWd: +d.modWd,
    modulesPerString: Math.max(1, Math.round(+d.modPerStr || 26)), modulesPerTable: +d.tblFixed,
    inverterType: str ? 'string' : 'central', inverterKw: V.invKW, dcAcRatio: 1,
    combinerStrings: Math.max(1, Math.round(+d.strPerCB || 24)), gcr: A.gcrOf(d), tilt: A.tiltSpec(d).tilt,
    inverters: str ? V.inverters : 0, plants: V.plants, sections:A.plantBlocks(d), slack: 1 + d.cableSlack / 100, stationMva: str ? +d.mvaS : +d.mvaC,
    ...A.equipElec(d, V.invKW),
  };
}
/** 장면: 새 프로젝트에서 설계 조건 몇 개만 바꾼 것. 예) scene({ dcMWp: 40, plantBy: 'unit', unitMW: 1 }) */
export const scene = (patch = {}) => ({ ...DESIGN0, ...patch });

/** 장비 목록에 미리 등록된 모델을 고른 것과 같은 설계 조건. 예) scene({ dcMWp: 20, ...equip('LR8-66HYD-640M', 'SUN2000-330KTL-H1') }) */
export function equip(mod, inv) {
  const all = A.EQUIP_SEED.flatMap((g) => A.equipSeedRows(g).map((x) => ({ ...x, kind: g.kind })));
  const pick = (kind, name) => { const x = all.find((q) => q.kind === kind && q.name.includes(name)); if (!x) throw new Error('등록되지 않은 모델: ' + name); return x; };
  const out = {};
  if (mod) { const x = pick('mod', mod); Object.assign(out, { modName: x.name, modW: x.w, modL: x.l, modWd: x.wd, modVmp: x.vmp, modImp: x.imp, modIsc: x.isc, modVoc: x.voc, modVsys: x.vsys, modFuse: x.fuse, modAlpha: x.al, modBeta: x.be, modGamma: x.ga }); }
  if (inv) { const x = pick('inv', inv); Object.assign(out, { invName: x.name, inv: 'string', invKWs: x.kw, invKva: x.kva, invVac: x.vac, invVmin: x.vmin, invVmax: x.vmax, invVdc: x.vdc, invEff: x.eff, invPar: x.par, invMppt: x.mppt, invInputs: x.inputs, invMaxI: x.maxI, invMaxIsc: x.maxIsc }); }
  return out;
}

/** 장면 + 인버터 배치 → 배선안의 입력(params). 배치: 'roadside' 도로변 · 'center' 어레이 내부 · 'auto' 비용 최적 · 'station' 수배전반 옆 */
export function params(d, placement = 'roadside', trench = 1) {
  const p = E.clone(E.DEFAULT_PARAMS);
  p.inverter.placement = placement;
  E.applyHostDesign(p, hostDesign(d), { seedStations: true });
  E.applyHostPrices(p, { ...PRICES, trench: PRICES.trench * trench });
  return p;
}
export const run = (d, placement, trench) => E.evaluate(params(d, placement, trench), {});

/** 수배전반을 하나씩 네 방향으로 옮겨 보고 총비용이 줄면 받아들인다(더 줄지 않을 때까지, 많아야 rounds 바퀴). 자리에 남은 여지를 재는 데만 쓴다 */
export function nudge(p, rounds = 3, steps = [25, 50, 100, 200]) {
  const cache = {}, r0 = E.evaluate(p, cache), ov = {};
  let cur = r0, best = r0.cost.total;
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let s = 0; s < r0.stations.length; s++) {
      const S = cur.stations[s];
      let pick = null;
      for (const step of steps) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const q = E.clone(p), at = [S.x + dx * step, S.y + dy * step];
        q.station.overrides = { ...ov, [s]: at };
        const r = E.evaluate(q, cache);
        if (r.cost.total < best - 1e4) { best = r.cost.total; pick = [at, r]; }
      }
      if (pick) { ov[s] = pick[0]; cur = pick[1]; moved = true; }
    }
    if (!moved) break;
  }
  return { before: r0, after: cur };
}
