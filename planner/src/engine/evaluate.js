// 배선안 하나를 끝까지 계산한다.
// 배치 → 스트링 묶음 → 현장 기기 → 수배전반 → 케이블 경로 → 트렌치 점유 → 굵기 → 물량·손실·비용

import { buildLayout } from './layout.js';
import { prepareRoutes } from './routes.js';
import { arrayMatches, drawingKey } from './drawing.js';
import { alongCorridor } from './corridors.js';
import { connectedGroups } from './connections.js';
import { buildGroups } from './grouping.js';
import { buildAnchors, placeStations } from './stations.js';
import { ROAD_KINDS, rowAccess, snapToRoad, substationTarget } from './devices.js';
import { pinLocations } from './features.js';
import { designFeeders, refineFeeders } from './mv.js';
import {
  CABLE_CATEGORIES,
  ampacityOf,
  circuitPerformance,
  familyOf,
  groupFactor,
  installOf,
  lossValuePerW,
  metalKgPerM,
  mvName,
  parallelFactor,
  resistanceAt,
  shortCircuitMinSize,
  sizeChain,
  sizeCircuit,
  trenchBanks,
  unitPrice,
} from './cables.js';
import { normalizeParams } from './defaults.js';
import { hostEcon } from './host.js';

export const CATEGORY_ORDER = ['dcString', 'dcMain', 'lv', 'mv'];

/**
 * 쓸 수 있는 굵기 종류 수를 제한한다(자재·시공 표준화).
 * 회로마다 필요한 최소 굵기는 이미 정해져 있으므로, 굵기를 몇 종류만 남기고 나머지 회로는
 * 남긴 굵기 중 바로 위 것으로 올린다. 어떤 굵기를 남길지는 케이블비(경제 굵기 모드면 손실비 포함)가
 * 가장 작아지도록 동적계획법으로 고른다.
 * @param list 회로 목록. 각 항목의 e(고른 굵기)를 바꿔 놓는다.
 * @param G {{spec, fam, ctx}} 케이블 구분 설정
 */
function standardize(list, G, tempC) {
  const K = Math.round(G.spec.maxSizes || 0);
  if (!(K > 0)) return;
  const ok = list.filter((q) => q.e.okAmp && q.e.okVd);
  const sizes = Array.from(new Set(ok.map((q) => q.e.s))).sort((a, b) => a - b);
  const m = sizes.length;
  if (m <= K) return;
  const idx = new Map(sizes.map((s, i) => [s, i]));
  const meters = new Float64Array(m);
  const lossCoef = new Float64Array(m); // 손실(W) = lossCoef × 도체저항(Ω/km)
  const econ = G.spec.mode === 'econ';
  for (const q of ok) {
    const i = idx.get(q.e.s);
    const k = q.c.kind === 'dc' ? 2 : 3;
    meters[i] += (k * q.e.n * q.oneWay + q.extra) * q.count;
    lossCoef[i] += (q.count * k * q.c.I * q.c.I * q.c.L) / 1000 / q.e.n;
  }
  const price = sizes.map((s) => G.ctx.price(s));
  const R = sizes.map((s) => resistanceAt(G.fam.sizes.find((z) => z.s === s).r20, G.fam.material, tempC));
  // i..j 번째 굵기를 쓰던 회로를 모두 j 번째 굵기로 통일했을 때의 비용
  const group = (i, j) => {
    let c = 0;
    for (let t = i; t <= j; t++) c += meters[t] * price[j] + (econ ? lossCoef[t] * R[j] * G.ctx.lossValue : 0);
    return c;
  };
  // dp[j][k] = 0..j 번째 굵기를 k 종류로 덮는 최소 비용 (j 번째 굵기는 반드시 남긴다)
  const dp = Array.from({ length: m }, () => new Float64Array(K + 1).fill(Infinity));
  const from = Array.from({ length: m }, () => new Int32Array(K + 1).fill(-1));
  for (let j = 0; j < m; j++) {
    dp[j][1] = group(0, j);
    for (let k = 2; k <= K; k++) {
      for (let i = 0; i < j; i++) {
        const v = dp[i][k - 1] + group(i + 1, j);
        if (v < dp[j][k]) {
          dp[j][k] = v;
          from[j][k] = i;
        }
      }
    }
  }
  let bestK = 1;
  for (let k = 2; k <= K; k++) if (dp[m - 1][k] < dp[m - 1][bestK]) bestK = k;
  const keep = new Array(m).fill(false);
  for (let j = m - 1, k = bestK; j >= 0 && k >= 1; k--) {
    keep[j] = true;
    j = from[j][k];
  }
  const topOf = new Array(m);
  let top = m - 1;
  for (let j = m - 1; j >= 0; j--) {
    if (keep[j]) top = j;
    topOf[j] = top;
  }
  for (const q of ok) {
    const t = sizes[topOf[idx.get(q.e.s)]];
    if (t !== q.e.s) q.e = sizeCircuit(q.c, G.fam, { ...q.spec, mode: 'fixed', size: t }, G.ctx);
  }
}

function memo(cache, kind, key, limit, fn) {
  if (!cache) return fn();
  const m = cache[kind] || (cache[kind] = new Map());
  if (m.has(key)) {
    const v = m.get(key);
    m.delete(key);
    m.set(key, v);
    return v;
  }
  const v = fn();
  m.set(key, v);
  while (m.size > limit) m.delete(m.keys().next().value);
  return v;
}

function emptyStat() {
  return { circuits: 0, circuitLen: 0, cableLen: 0, lossW: 0, vdMax: 0, vdSum: 0, failAmp: 0, failVd: 0, cost: 0, cuKg: 0, alKg: 0, gfMin: 1, gfSum: 0, inBankMax: 0 };
}

function emptyTrench() {
  return { dc: 0, lv: 0, mv: 0, total: 0, route: 0, lvRoute: 0, mvRoute: 0, shared: 0, maxDc: 0, maxLv: 0, maxMv: 0, maxLines: 0 };
}

/**
 * @param input 배선안 파라미터(일부만 줘도 됨)
 * @param cache 단계별 결과를 재사용할 객체. 같은 객체를 계속 넘기면 스윕·최적화가 빨라진다.
 */
export function evaluate(input, cache = null) {
  const t0 = Date.now();
  const lock=input?.station?.lock;
  if(lock&&(input.station.links?.length||input.station.dcLinks?.length)){
    const p=normalizeParams(input), opt=p.station.lock;
    if(opt?.mode===p.inverter.placement)return evaluateOnce(p,cache,opt);
  }
  if (input?.routing?.marks?.length && input?.inverter?.placement==='auto') return evaluateOnce(input,cache);
  if (input?.inverter?.placement !== 'auto') return evaluatePlacement(input, cache);
  cache ||= {};
  const start = evaluateOnce(input, cache);
  if (!start.devices.length) return start;
  let best = start;
  const consider = (r) => {
    if (!noMoreFailures(r, start)) return;
    if (r.cost.total < best.cost.total) best = r;
  };
  const central = start.params.inverter.type === 'central';
  const pinned = start.devices.some(q => q.fromDrawing);
  for (const placement of central || pinned ? ['roadside', 'center'] : ['roadside', 'center', 'station']) {
    consider(evaluatePlacement({ ...input, inverter: { ...input.inverter, placement } }, cache));
  }
  // 집전 회로의 m당 값을 낮춰 본 자리도 비교한다(트렌치를 다른 회로와 나누거나 굵기가 덜 드는 만큼).
  // 이 비율은 기기 자리를 고를 때만 쓰고, 평가는 매번 실제 경로·점유·단가로 한다.
  for (const weight of [0.75, 0.5]) consider(evaluateOnce(input, cache, { weight }));
  if (!start.site.drawing && !start.site.parcels) {
    // 양쪽 길로 나가기 쉽도록 도로 사이를 두 띠로 나눠서도 묶는다.
    consider(evaluateOnce(input, cache, { width: Math.ceil(start.params.layout.tablesPerBand / 2) }));
  }
  // 배치와 결선을 함께 가져온 경우에만 사용자가 정한 배정과 양극 실경로도 같은 조건으로 비교한다.
  if (arrayMatches(start.params)) {
    consider(evaluateOnce({ ...input, inverter: { ...input.inverter, placement: 'array' } }, cache));
  }
  best.placed = best.params.inverter.placement;
  best.params.inverter.placement = 'auto';
  best.ms = Date.now() - t0;
  return best;
}

// 트렌치 공유와 내부망 비용까지 합치면 DC 거리가 짧은 쪽이 더 비쌀 수도 있다.
// 필지는 발전소별 배정과 이웃 필지가 둑을 공유하는 원래 배치를 그대로 쓴다.
function evaluatePlacement(input, cache) {
  const r = evaluateOnce(input, cache);
  if (!r.atStation || r.site.parcels || !r.devices.length) return r;
  const old = evaluateOnce(input, cache, { roadAnchor: true });
  const best = r.cost.total <= old.cost.total && noMoreFailures(r, old) ? r : old;
  best.ms = r.ms + old.ms;
  return best;
}

function noMoreFailures(a, b) {
  return CATEGORY_ORDER.every((k) => a.stat[k].failAmp <= b.stat[k].failAmp && a.stat[k].failVd <= b.stat[k].failVd);
}

function evaluateOnce(input, cache, options = {}) {
  const t0 = Date.now();
  const p = normalizeParams(input);
  const econ = p.econ; // 배선안에 적힌 가정: 계산에는 견적기가 준 값을 얹어 쓰고, 결과에는 이것을 돌려준다
  // 손으로 고친 연결(station.lock)은 그때의 자동 배치에 매여 있으므로 그때의 가정 그대로 자리를 잡는다
  if (!options.mode) p.econ = hostEcon(p);
  const warnings = [];
  const cab = p.cables;
  const grp = cab.grouping;
  const isCentral = p.inverter.type === 'central';
  const atStation = !isCentral && p.inverter.placement === 'station';
  if (p.site.drawing?.mixed && p.inverter.placement !== 'array')
    throw new Error('혼합 직렬 결선과 설계 조건이 다릅니다. 어레이에서 다시 가져오세요.');
  if (input?.inverter?.placement === 'array' && p.inverter.placement !== 'array') {
    warnings.push({ level: 'warn', text: '편집기 결선과 설계 조건이 달라 도로변으로 다시 계산했습니다. 직렬 수·기기 대수·용량·선택 구역을 확인하세요.' });
  }

  const kL = JSON.stringify([
    p.site.mode,
    p.site.aspect,
    p.site.mode === 'polygon' ? p.site.polygon : null,
    p.site.mode === 'polygon' ? p.site.holes : null,
    p.site.capToTarget,
    p.layout,
    p.station.plants, p.station.sections,
    p.module.watt,
    p.module.length,
    p.module.width,
    p.table,
    drawingKey(p),
  ]);
  const layout = memo(cache, 'layout', kL, 6, () => buildLayout(p));
  // 도면 배치: 행 간격은 도면에서 잰 값이다(p 는 정리해 둔 사본이라 고쳐도 된다)
  if (layout.drawing) {
    p.layout.rowPitch = layout.pitch;
    // 도면의 용량이 설계 조건과 다르면 단위 발전소 수도 도면 용량으로 다시 센다(발전소 하나의 크기는 그대로)
    if(p.station.sections&&(layout.linked||layout.strings!==p.layout.designStrings))
      throw Error('개별 분할과 도면 스트링 수 불일치 · 설계 조건에서 분할 용량을 확인하세요.');
    if (layout.capOff && !p.station.sections && p.station.plants > 0 && p.layout.dcMWp > 0) {
      const nPlants = Math.max(1, Math.min(400, Math.ceil((layout.kwp / 1000 / p.layout.dcMWp) * p.station.plants - 1e-6)));
      if (nPlants !== p.station.plants) Object.assign(p.station, { plants: nPlants, count: nPlants, overrides: {} });
    }
  }
  if (layout.warn) warnings.push(...layout.warn);
  const dims = layout.dims;
  const tables = layout.tables;

  const stat = {};
  for (const c of CATEGORY_ORDER) stat[c] = emptyStat();

  if (tables.length === 0) {
    warnings.push({ level: 'error', text: '부지에 구조물이 하나도 들어가지 않습니다. 부지를 키우거나 이격 거리·행 간격을 줄이세요.' });
    return finish({ devices: [], stations: [], feeders: [], mvSegs: [], boq: [], trench: emptyTrench() });
  }
  if (dims.tableDepth > p.layout.rowPitch) {
    warnings.push({ level: 'warn', text: `행 간격 ${p.layout.rowPitch} m 가 구조물 투영 폭 ${dims.tableDepth.toFixed(1)} m 보다 좁아 행이 겹칩니다.` });
  }

  const kG = kL + JSON.stringify([p.inverter.type, isCentral ? p.inverter.combinerStrings : [p.inverter.ratedKw, p.inverter.dcAcRatio, p.inverter.count], options.width || 0]);
  const grouping = memo(cache, 'groups', kG, 6, () => buildGroups(p, layout, options.width));
  if (grouping.warn) warnings.push(...grouping.warn);

  // ── 케이블 구분별 설정과 기준 회로 ────────────────────────────────
  const lossVal = lossValuePerW(p.econ);
  const specOf = (cat) => {
    const spec = { ...cab[cat] };
    const fam = familyOf(spec.family, cat);
    spec.install = installOf(fam, spec.install);
    return { spec, fam, ctx: { tempC: cab.tempC, lossValue: lossVal, price: (s) => unitPrice(fam, s, p.econ, cab.priceOverrides, cab.priceBook) } };
  };
  const colCat = isCentral ? 'dcMain' : 'lv';
  const DC = specOf('dcString');
  const COL = specOf(colCat);
  const MV = specOf('mv');
  const Vdc = p.table.modulesPerString * p.module.vmp; // 배치에 담긴 dims.stringVmp 는 Vmp 만 고치면 옛 값이다
  const Idc = p.module.imp;
  const IdcDesign = 1.25 * p.module.isc;
  const Iac = (p.inverter.maxKva * 1000) / (Math.sqrt(3) * p.inverter.acVoltage);
  const colCircuit = (strings, L) =>
    isCentral
      ? { I: strings * Idc, Idesign: 1.25 * strings * p.module.isc, L, V: Vdc, kind: 'dc' }
      : { I: Iac, Idesign: Iac * (COL.spec.margin || 1), L, V: p.inverter.acVoltage, kind: 'ac3', pf: 1, breaker: Iac };
  const asMin = (spec) => ({ ...spec, mode: spec.mode === 'fixed' ? 'fixed' : 'min' });

  // 길이 1 m 기준 회로: 허용전류로 정해지는 최소 굵기와 그때의 m 당 전압강하·손실·단가.
  // 인버터 위치 최적화와 군집의 '긴 회로 벌점'에 쓴다.
  const gNominal = grp.auto ? groupFactor(colCat, Math.min(grp.lvPerTrench, 4), grp.spacing, COL.spec.install) : 1;
  const colPick = sizeCircuit(colCircuit(grouping.K, 1), COL.fam, { ...asMin(COL.spec), derate: COL.spec.derate * gNominal }, COL.ctx);
  const dcPick = sizeCircuit({ I: Idc, Idesign: IdcDesign, L: 1, V: Vdc, kind: 'dc' }, DC.fam, asMin(DC.spec), DC.ctx);
  const lossInc = p.econ.includeLoss ? lossVal : 0;
  const inst = p.econ.install;
  const instDc = inst.include ? inst.dcPerM : 0;
  const instCol = inst.include ? inst.lvPerM : 0;
  const unit = {
    // 스트링 1회로의 경로를 1 m 늘릴 때 드는 비용 (왕복 2가닥의 자재·포설 + 손실)
    dcPerM: (2 * (dcPick.unitPrice + instDc) + dcPick.lossW * lossInc) * cab.slack,
    // 집전 회로 1 m 의 비용 (도체 수 × 병렬의 자재·포설 + 손실) + 그 회로만을 위한 트렌치 1 m
    colPerM: (CABLE_CATEGORIES[colCat].conductors * colPick.n * (colPick.unitPrice + instCol) + colPick.lossW * lossInc) * cab.slack + (p.econ.includeTrench ? p.econ.trenchCost : 0),
  };

  if (layout.corridors && p.inverter.placement === 'auto') {
    const back = DC.spec.returnRun ? dims.stringSpan : 0;
    const known = [];
    unit.dcCost = (route) => {
      const k = Math.ceil(route / 10); // 10 m 눈금
      if (known[k] === undefined) {
        const L = k * 10 * cab.slack + DC.spec.endAllow;
        const e = sizeCircuit({ I: Idc, Idesign: IdcDesign, L: L + back / 2, V: Vdc, kind: 'dc' }, DC.fam, DC.spec, DC.ctx);
        known[k] = 2 * e.n * (e.unitPrice + instDc) * L + e.lossW * lossInc;
      }
      return known[k];
    };
    unit.key = [0, 10, 20, 40].map((k) => Math.round(unit.dcCost(k * 10))).join('_');
  }

  const roadAnchor = atStation && (options.roadAnchor || layout.parcels);
  const trial = { ...unit, colPerM: unit.colPerM * (options.weight || 1) - (options.share != null && p.econ.includeTrench ? (1 - options.share) * p.econ.trenchCost : 0) };
  const placeKey =
    atStation && !roadAnchor ? 's' : p.inverter.placement === 'center' ? 'c' : p.inverter.placement === 'auto' ? `a${trial.dcPerM}_${trial.colPerM}${trial.key ? `_${trial.key}` : ''}` : 'r';
  const ignorePins = roadAnchor && layout.selected?.some(f => f.kind === 'inv');
  const kA = `${kG}|${placeKey}${ignorePins ? '|station' : ''}`;
  const anchors = memo(cache, 'anchors', kA, 8, () => buildAnchors(roadAnchor ? { ...p, inverter: { ...p.inverter, placement: 'roadside' } } : p,
    ignorePins ? { ...layout, selected: layout.selected.filter(f => f.kind !== 'inv') } : layout, grouping, trial));

  // 수배전반까지 가는 케이블(집중 배치면 DC 스트링, 아니면 집전 케이블)이 허용전류로 정한
  // 최소 굵기 그대로 갈 수 있는 한계 길이. 이보다 길면 전압강하 때문에 굵기가 길이에 비례해
  // 커지므로, 군집을 나눌 때 긴 회로에 벌점을 준다.
  const kneePick = atStation ? dcPick : colPick;
  const kneeSpec = atStation ? DC.spec : COL.spec;
  const knee = kneePick.vdPct > 0 ? Math.min(2000, Math.max(30, (kneeSpec.vdLimit / kneePick.vdPct - kneeSpec.endAllow) / cab.slack)) : 300;
  const kneeKey = Math.round(knee / 10);
  const kS = `${kA}|${p.station.count}|${p.station.balanceTol}|${p.station.plants}|${kneeKey}`;
  const st = memo(cache, 'stations', kS, 96, () => placeStations(p, anchors, kneeKey * 10));

  // 도로 길이: 남북·동서 도로(부지 안쪽 구간)의 합과 부지 둘레(외곽 도로·울타리가 놓이는 선)
  const roads = { grid: 0, perim: 0 };
  for (const L of anchors.net.lines) if (L.kind === 'v' || L.kind === 'h' || L.kind === 'cad') roads.grid += L.len;
  if (anchors.isolated) warnings.push({ level: 'warn', text: `도면 도로 ${anchors.isolated}구간이 통로와 닿지 않아 제외했습니다. 연결선을 확인하세요.` });
  for (const ring of layout.rings || [layout.poly]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      roads.perim += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }

  // 이후 단계는 그래프에 노드를 더 걸기 때문에 복사본에서 작업한다.
  const net = anchors.net.clone();
  const subT = substationTarget(p.mv.substation, layout);
  const sub = snapToRoad(net, subT[0], subT[1]);

  const N = st.N;
  const stations = [];
  for (let s = 0; s < N; s++) {
    let node = st.loc[s];
    let manual = false;
    const ov = p.station.overrides[s];
    if (Array.isArray(ov) && ov.length === 2 && Number.isFinite(ov[0]) && Number.isFinite(ov[1])) {
      node = snapToRoad(net, ov[0], ov[1]).node;
      manual = true;
    }
    stations.push({ id: s, node, x: net.nx[node], y: net.ny[node], manual, devs: [], strings: 0, kwp: 0, kwAc: 0, kva: 0, colLen: 0, vdMv: 0, feeder: -1, order: -1 });
  }

  const nDev = anchors.devices.length;
  if (layout.selected?.length) {
    const pins = pinLocations(net, layout.selected, 'station', stations, ROAD_KINDS);
    for (const [i, pin] of pins) Object.assign(stations[i], pin);
    const inv = atStation ? 0 : anchors.devices.filter(d => d.fromDrawing).length;
    if (layout.selected.filter(f => f.kind !== 'road').length > pins.size + inv) {
      warnings.push({ level: 'warn', text: '도면에서 고른 자리 중 적용하지 못한 곳이 있습니다. 기기 대수 · 배치 · 수동 위치를 확인하세요.' });
    }
  }
  // 배치 캐시를 오염시키지 않고 간선·피더·공동 트렌치 계산 전에 소속을 확정한다.
  const connected=connectedGroups(p,layout,anchors.devices,st.assign,stations,atStation,grouping,warnings);
  const assignment=connected.assign;
  const devices = new Array(nDev);
  for (let i = 0; i < nDev; i++) {
    const a = connected.devices[i];
    const s = assignment[i];
    const S = stations[s];
    const kwp = layout.linked ? a.tables.reduce((s,t)=>s+t.series,0) * p.module.watt / 1000 : a.strings * dims.stringKwp;
    const kwAc = isCentral ? kwp / p.inverter.dcAcRatio : p.inverter.ratedKw;
    const kva = isCentral ? kwAc : p.inverter.maxKva;
    devices[i] = {
      id: i,
      x: atStation ? S.x : a.x,
      y: atStation ? S.y : a.y,
      ax: a.x,
      ay: a.y,
      fromDrawing: !atStation && !!a.fromDrawing,
      li: a.li,
      node: a.node,
      strings: a.strings,
      kwp,
      kwAc,
      kva,
      station: s,
      cell: a.cell,
      tables: a.tables,
      ...(a.origins?{origins:a.origins,baseTables:a.baseTables,baseStrings:a.baseStrings}:{}),
      vdDc: 0,
      dcLen: 0,
      dcMax: 0,
      vdCol: 0,
      colLen: 0,
      colSize: 0,
      colN: 0,
      colI: 0,
      colGroup: 1,
      colGf: 1,
    };
    S.devs.push(i);
    S.strings += a.strings;
    S.kwp += kwp;
    S.kwAc += kwAc;
    S.kva += kva;
  }
  // 인버터를 모듈 용량보다 훨씬 많이 넣은 경우(무효전력 여유로 대수를 늘린 단지): 내보내는 전력은 모듈 용량을 넘지 않으므로
  // 수배전반과 내부망이 받는 피상전력은 모듈 용량 × (최대 피상전력 ÷ 정격)까지로 본다. 대수가 모듈 용량에 맞으면 그대로다.
  if (!isCentral && p.inverter.ratedKw > 0) {
    const ratio = p.inverter.maxKva / p.inverter.ratedKw;
    for (const S of stations) if (S.kwAc > S.kwp * 1.05) S.kva = Math.min(S.kva, S.kwp * ratio);
  }

  const rules=prepareRoutes(p,net,devices,stations,sub,atStation,unit);
  const sd = rules?.sd || stations.map((S) => net.dijkstra(S.node));
  const subD = rules?.subD || net.dijkstra(sub.node);
  const walkCollector=(dev,fn)=>{
    if(!rules)return walk(sd[dev.station],dev.node,fn);
    const {nodes}=rules.paths[dev.id];
    for(let j=1;j<nodes.length;j++)fn(nodes[j-1],nodes[j]);
  };
  const nNodes = net.nodeCount;

  // 도로망 간선별 포설 회선 수 (저감계수, 트렌치 물량, 배선도 굵기 표시에 쓴다)
  const use = new Map();
  const edgeKey = (a, b) => (a < b ? a * nNodes + b : b * nNodes + a);
  const edge = (a, b) => {
    const key = edgeKey(a, b);
    let e = use.get(key);
    if (!e) {
      e = { a, b, len: Math.hypot(net.nx[a] - net.nx[b], net.ny[a] - net.ny[b]), dc: 0, lv: 0, mv: 0, pa: 0, pb: 0 };
      use.set(key, e);
    }
    return e;
  };
  const walk = (dj, node, fn) => {
    let u = node;
    let guard = nNodes + 1;
    while (dj.prev[u] >= 0 && guard-- > 0) {
      const v = dj.prev[u];
      fn(u, v);
      u = v;
    }
  };

  const boq = new Map();
  const book = (cat, fam, e, oneWay, extra, count, gf = 1, inBank = 1) => {
    const k = CABLE_CATEGORIES[cat].conductors;
    const cableLen = (k * e.n * oneWay + extra) * count;
    const sc = stat[cat];
    sc.circuits += count;
    sc.circuitLen += oneWay * count;
    sc.cableLen += cableLen;
    sc.lossW += e.lossW * count;
    sc.vdSum += e.vdPct * count;
    sc.gfSum += gf * count;
    if (gf < sc.gfMin) sc.gfMin = gf;
    if (inBank > sc.inBankMax) sc.inBankMax = inBank;
    if (e.vdPct > sc.vdMax) sc.vdMax = e.vdPct;
    if (!e.okAmp) sc.failAmp += count;
    if (!e.okVd) sc.failVd += count;
    const key = `${cat}|${fam.id}|${e.s}|${e.n}`;
    let r = boq.get(key);
    if (!r) {
      r = { cat, family: fam.id, type: fam.short, label: fam.label, material: fam.material, size: e.s, parallel: e.n, circuits: 0, circuitLen: 0, cableLen: 0, unitPrice: e.unitPrice };
      boq.set(key, r);
    }
    r.circuits += count;
    r.circuitLen += oneWay * count;
    r.cableLen += cableLen;
  };

  // 회로를 먼저 모아 두었다가, 굵기 종류 수 제한을 적용한 뒤 한꺼번에 집계한다.
  const pending = { dcString: [], col: [] };

  // ── DC 스트링 케이블 ─────────────────────────────────────────────
  const ret = !layout.linked && DC.spec.returnRun ? dims.stringSpan : 0;
  const dcPolys = []; // 어레이 안 경로 [x1,y1,x2,y2,x3,y3]
  const dcRows = []; // 집중 배치: 행을 따라 도로까지 [x1,y1,x2,y2]
  const dcPartials = []; // 집중 배치: 도로 진입점 ~ 첫 노드 [x1,y1,x2,y2,count]
  const dcInject = stations.map(() => new Map());
  for (let i = 0; i < nDev; i++) {
    const dev = devices[i];
    const dj = sd[dev.station];
    for (const m of dev.tables) {
      const T = tables[m.t];
      let route;
      if (layout.linked) {
        // 양극·음극을 따로 잰 합을 편도 등가 길이로 바꾼다. 기존 여장·단말은 아래에서 적용한다.
        route = m.run / 2;
        const x = (T.x0 + T.x1) / 2;
        dcPolys.push(x, T.y, dev.ax, T.y, dev.ax, dev.ay);
      } else if (!atStation) {
        const xt = dev.ax <= T.x0 ? T.x0 : dev.ax >= T.x1 ? T.x1 : dev.ax;
        // 기기가 비스듬한 외곽선 위에 있으면, 행을 따라 그 외곽선까지 나간 뒤 외곽선을 따라간다.
        let along = null;
        let bent = null;
        if (dev.li >= 0 && layout.corridors) {
          bent = alongCorridor(anchors.net, rowAccess(anchors.crossAt(T.y), T.x0, T.x1), dev, T);
        } else if (dev.li >= 0) {
          const acc = rowAccess(anchors.crossAt(T.y), T.x0, T.x1);
          const c = dev.ax <= (T.x0 + T.x1) / 2 ? acc.west : acc.east;
          if (c && c.li === dev.li) along = c;
        }
        if (bent) {
          route = bent.route;
          dcPolys.push(bent.x, T.y, bent.c.x, T.y, dev.ax, dev.ay);
        } else if (along) {
          route = Math.abs(xt - along.x) + Math.hypot(along.x - dev.ax, T.y - dev.ay);
          dcPolys.push(xt, T.y, along.x, T.y, dev.ax, dev.ay);
        } else {
          route = Math.abs(xt - dev.ax) + Math.abs(T.y - dev.ay);
          dcPolys.push(xt, T.y, dev.ax, T.y, dev.ax, dev.ay);
        }
      } else {
        const acc = rowAccess(anchors.crossAt(T.y), T.x0, T.x1);
        const w = net.distAt(dj.dist, acc.west.li, acc.west.t);
        const e = net.distAt(dj.dist, acc.east.li, acc.east.t);
        const Lw = T.x0 - acc.west.x + w.d;
        const Le = acc.east.x - T.x1 + e.d;
        const west = Lw <= Le;
        const hit = west ? w : e;
        const ac = west ? acc.west : acc.east;
        route = west ? Lw : Le;
        dcRows.push(west ? T.x0 : T.x1, T.y, ac.x, T.y);
        if (hit.ext > 1e-6 && hit.a !== hit.b) {
          dcPartials.push(ac.x, T.y, net.nx[hit.via], net.ny[hit.via], m.n);
          const ed = edge(hit.a, hit.b);
          if (hit.via === ed.a) ed.pa = Math.max(ed.pa, hit.ext);
          else ed.pb = Math.max(ed.pb, hit.ext);
        }
        const inj = dcInject[dev.station];
        inj.set(hit.via, (inj.get(hit.via) || 0) + m.n);
      }
      if (!Number.isFinite(route)) continue;
      const oneWay = (route + (T.hop || 0)) * cab.slack + DC.spec.endAllow; // hop: 도면에서 남는 모듈을 옆 칸과 이은 스트링이 건너간 거리
      const c = { I: Idc, Idesign: IdcDesign, L: oneWay + ret / 2, V: m.series ? m.series * p.module.vmp : Vdc, kind: 'dc' };
      const prev=layout.linked && cache?.unchanged?.get(m.t);
      const reusable=prev && prev.c.V===c.V && prev.c.I===c.I && prev.c.Idesign===c.Idesign && prev.c.L===c.L;
      if(reusable)cache.reused++;
      pending.dcString.push({ c, spec: DC.spec, e: reusable ? {...prev.e0} : sizeCircuit(c, DC.fam, DC.spec, DC.ctx), oneWay, extra: ret, count: m.n, gf: 1, inBank: 1, dev, table:m.t, source:m.source, series:m.series, leads:m.leads, polarity:m.polarity, route:route+(T.hop||0) });
      dev.dcLen += oneWay * m.n;
      if (oneWay > dev.dcMax) dev.dcMax = oneWay;
    }
  }
  if (atStation) {
    for (let s = 0; s < N; s++) {
      for (const [node, f] of dcInject[s]) walk(sd[s], node, (u, v) => (edge(u, v).dc += f));
    }
  }
  standardize(pending.dcString, DC, cab.tempC);
  for (const q of pending.dcString) {
    book('dcString', DC.fam, q.e, q.oneWay, q.extra, q.count);
    if (q.e.vdPct > q.dev.vdDc) q.dev.vdDc = q.e.vdPct;
  }

  // ── 집전 케이블: 인버터→변압기(저압 AC) 또는 접속반→인버터(DC 간선) ──
  // 1) 경로를 먼저 모두 깔아 간선별 회선 수를 센다.
  const stationEdges = stations.map(() => new Map());
  const colRoute = new Float64Array(nDev).fill(NaN);
  let unreachable = 0;
  if (!atStation) {
    for (let i = 0; i < nDev; i++) {
      const dev = devices[i];
      const s = dev.station;
      const route = rules?.paths[i].length ?? sd[s].dist[dev.node];
      if (!Number.isFinite(route)) {
        unreachable++;
        continue;
      }
      colRoute[i] = route;
      const local = stationEdges[s];
      walkCollector(dev, (u, v) => {
        edge(u, v).lv += 1;
        const key = u < v ? u * nNodes + v : v * nNodes + u;
        local.set(key, (local.get(key) || 0) + 1);
      });
    }
  }
  if (unreachable) warnings.push({ level: 'error', text: `도로망으로 수배전반에 닿지 못하는 기기가 ${unreachable}대 있습니다. 부지 형상을 확인하세요.` });

  // 2) 회로마다 가장 붐비는 구간의 회선 수로 저감계수를 정하고 굵기를 고른다.
  for (let i = 0; i < nDev; i++) {
    const dev = devices[i];
    const s = dev.station;
    let oneWay;
    let crowd = 1; // 이 회로가 지나는 구간 중 가장 많은 동반 회선 수
    if (atStation) {
      oneWay = p.station.lvAtStation;
      crowd = stations[s].devs.length;
    } else {
      if (!Number.isFinite(colRoute[i])) continue;
      oneWay = colRoute[i] * cab.slack + COL.spec.endAllow;
      walkCollector(dev, (u, v) => {
        const c = edge(u, v).lv;
        if (c > crowd) crowd = c;
      });
    }
    if (oneWay <= 0) continue;
    let gf = 1;
    let inBank = 1;
    if (grp.auto) {
      inBank = trenchBanks(crowd, grp.lvPerTrench).perBank;
      gf = groupFactor(colCat, inBank, grp.spacing, COL.spec.install);
    }
    const spec = gf === 1 ? COL.spec : { ...COL.spec, derate: COL.spec.derate * gf };
    const c = colCircuit(dev.strings, oneWay);
    pending.col.push({ c, spec, e: sizeCircuit(c, COL.fam, spec, COL.ctx), oneWay, extra: 0, count: 1, gf, inBank, dev });
    dev.colLen = oneWay;
    dev.colI = c.Idesign;
    dev.colGroup = inBank;
    dev.colGf = gf;
    stations[s].colLen += oneWay;
  }

  // ── 내부망(22.9kV) 집전 피더 ─────────────────────────────────────
  const Vmv = p.mv.voltageKv * 1000;
  const mvText = mvName(p.mv.voltageKv);
  const closed = p.mv.topology === 'loop';
  const kvaToA = (kva) => (kva * 1000) / (Math.sqrt(3) * Vmv);
  const d0 = stations.map((S) => subD.dist[S.node]);
  const dss = stations.map((_, i) => stations.map((T2) => sd[i].dist[T2.node]));
  const load = stations.map((S) => S.kva / 1000);
  const cap = p.mv.feederMaxMva;

  // 단락 전류를 견디는 최소 굵기
  const scMin = shortCircuitMinSize(MV.fam.material, p.mv.faultKa, p.mv.faultSec);
  const mvMinSize = Math.max(MV.spec.minSize, scMin);
  if (scMin > 0 && !MV.fam.sizes.some((z) => (!MV.spec.stdOnly || z.std) && z.s >= scMin - 1e-9)) {
    warnings.push({ level: 'error', text: `단락 전류 ${p.mv.faultKa} kA·${p.mv.faultSec} s 를 견디려면 ${Math.ceil(scMin)}㎟ 이상이 필요한데, 고른 ${mvText} 케이블 계열에 그런 굵기가 없습니다.` });
  }

  const taper = MV.spec.taper && MV.spec.mode !== 'fixed'; // 구간마다 굵기를 달리하는지
  const instMv = inst.include ? inst.mvPerM : 0;
  const termMv = inst.include ? inst.mvTerm : 0;
  const digCost = p.econ.includeTrench ? p.econ.trenchCost : 0;
  const feederCost = p.econ.feederCost || 0;
  const banksOf = (n, per) => (n > 0 ? (grp.auto ? trenchBanks(n, per).banks : 1) : 0);

  // 피더 묶음 하나를 놓아 본다: 구간마다의 경로·굵기와 비용. 고른 묶음만 나중에 통로에 적는다.
  const layFeeders = (routes) => {
    const runs = new Map(); // 간선마다 지나는 회선 수
    const picked = [];
    let cost = routes.length * feederCost;
    let failAmp = 0;
    let failVd = 0;

    // 1) 피더별 구간과 경로를 정하고 간선별 내부망 회선 수를 센다.
    const plan = routes.map((r, fi) => {
      const total = r.reduce((sum, i) => sum + stations[i].kva, 0);
      const nSeg = closed ? r.length + 1 : r.length;
      // 루프는 평상시 부하가 양쪽으로 반씩 나뉘는 지점에서 열어 둔다.
      let openAt = -1;
      if (closed) {
        let acc = 0;
        let best = Infinity;
        for (let m = 0; m <= r.length; m++) {
          const diff = Math.abs(2 * acc - total);
          if (diff < best) {
            best = diff;
            openAt = m;
          }
          if (m < r.length) acc += stations[r[m]].kva;
        }
      }
      const sumKva = (a, b) => {
        let v = 0;
        for (let j = a; j < b; j++) v += stations[r[j]].kva;
        return v;
      };
      const segs = [];
      for (let k = 0; k < nSeg; k++) {
        const from = k === 0 ? -1 : r[k - 1];
        const to = k < r.length ? r[k] : -1;
        let kvaDesign;
        let kvaOp;
        if (!closed) {
          kvaDesign = sumKva(k, r.length);
          kvaOp = kvaDesign;
        } else {
          kvaDesign = total;
          kvaOp = k < openAt ? sumKva(k, openAt) : k === openAt ? 0 : sumKva(openAt, k);
        }
        let route;
        let pathNodes;
        if (from < 0) {
          route = subD.dist[stations[to].node];
          pathNodes = net.pathTo(subD.prev, stations[to].node);
        } else if (to < 0) {
          route = subD.dist[stations[from].node];
          pathNodes = net.pathTo(subD.prev, stations[from].node);
        } else {
          route = sd[from].dist[stations[to].node];
          pathNodes = net.pathTo(sd[from].prev, stations[to].node);
        }
        if(to>=0 && rules?.via.has('mv'+to)){
          const alt=rules.mv(from,to);
          pathNodes=alt.nodes;route=alt.length;
        }
        for (let q = 1; q < pathNodes.length; q++) {
          const at = edgeKey(pathNodes[q - 1], pathNodes[q]);
          runs.set(at, (runs.get(at) || 0) + 1);
        }
        segs.push({ feeder: fi, k, from, to, kvaDesign, kvaOp, route, oneWay: route * cab.slack + MV.spec.endAllow, pathNodes });
      }
      return { r, fi, total, nSeg, openAt, segs };
    });

    // 2) 구간별 굵기. 한 줄로 이어진 피더는 끝까지의 전압강하 합으로 한도를 지킨다.
    //    루프(어느 쪽이 끊겨도 버텨야 한다)와 한 굵기로 통일하는 피더는 허용 전압강하를 (전류 × 길이) 비율로 구간에 나눠 준다.
    for (const F of plan) {
      const { segs } = F;
      const basisA = (g) => kvaToA(closed ? g.kvaDesign : g.kvaOp);
      const moment = segs.reduce((sum, g) => sum + basisA(g) * g.oneWay, 0) || 1;
      const chain = F.chain = !closed && taper && segs.length > 1;
      let picks = segs.map((g) => {
        let crowd = 1;
        for (let q = 1; q < g.pathNodes.length; q++) {
          const c = runs.get(edgeKey(g.pathNodes[q - 1], g.pathNodes[q]));
          if (c > crowd) crowd = c;
        }
        g.inBank = grp.auto ? trenchBanks(crowd, grp.mvPerTrench).perBank : 1;
        g.gf = grp.auto ? groupFactor('mv', g.inBank, grp.spacing, MV.spec.install) : 1;
        const share = (basisA(g) * g.oneWay) / moment;
        g.spec = { ...MV.spec, minSize: mvMinSize, derate: MV.spec.derate * g.gf, vdLimit: Math.max(1e-9, MV.spec.vdLimit * share) };
        g.c = { I: basisA(g), Idesign: kvaToA(g.kvaDesign) * (MV.spec.margin || 1), L: g.oneWay, V: Vmv, kind: 'ac3', pf: p.mv.pf };
        return chain ? null : sizeCircuit(g.c, MV.fam, g.spec, MV.ctx);
      });
      if (chain) {
        picks = sizeChain(segs, MV.fam, MV.ctx, MV.spec.vdLimit);
        segs.forEach((g, k) => (g.spec.vdLimit = picks[k].vdPct)); // 뒤에서 굵기 종류를 줄일 때도 이 구간의 전압강하가 지금보다 커지지 않게 한다
      } else if (!MV.spec.taper && picks.length) {
        const top = picks.reduce((a, b) => (b.s * b.n > a.s * a.n ? b : a));
        picks = picks.map(() => top);
      }
      segs.forEach((g, k) => picked.push({ c: g.c, spec: g.spec, e: picks[k], oneWay: g.oneWay, extra: 0, count: 1, gf: g.gf, inBank: g.inBank, seg: g }));
    }
    standardize(picked, MV, cab.tempC);
    for (const q of picked) q.seg.pick = q.e;

    // 3) 고른 굵기로 구간마다의 전류·전압강하·손실과, 수배전반마다 변전소부터의 전압강하(F.vd)를 낸다.
    for (const F of plan) {
      const { r, nSeg, openAt, segs } = F;
      for (const g of segs) {
        const e = g.pick;
        const sz = MV.fam.sizes.find((z) => z.s === e.s);
        const perf = circuitPerformance({ I: kvaToA(g.kvaOp), L: g.oneWay, V: Vmv, kind: 'ac3', pf: p.mv.pf }, MV.fam, sz, e.n, cab.tempC);
        const Idesign = kvaToA(g.kvaDesign) * (MV.spec.margin || 1);
        // 굵기를 통일했을 수 있으므로 이 구간의 저감계수로 허용전류를 다시 본다.
        const amp = ampacityOf(sz, MV.spec.install) * MV.spec.derate * g.gf * e.n * parallelFactor(e.n);
        g.size = e.s;
        g.parallel = e.n;
        g.I = kvaToA(g.kvaOp);
        g.Idesign = Idesign;
        g.vdPct = perf.vdPct;
        g.lossW = perf.lossW;
        g.okAmp = amp >= Idesign - 1e-9;
        g.okSc = !(scMin > 0) || e.s >= scMin - 1e-9;
        if (!g.okAmp || !g.okSc) failAmp++;
        cost += 3 * e.n * (g.oneWay * (e.unitPrice + instMv) + 2 * termMv) + g.lossW * lossInc;
      }
      F.vd = new Array(r.length).fill(0);
      let acc = 0;
      for (let k = 0; k < (closed ? openAt : nSeg); k++) F.vd[k] = acc += segs[k].vdPct;
      acc = 0;
      for (let k = nSeg - 1; closed && k > openAt; k--) F.vd[k - 1] = acc += segs[k].vdPct;
      F.far = Math.max(...F.vd);
      if (F.far > MV.spec.vdLimit + 1e-9) failVd++;
    }

    // 4) 이 묶음 때문에 더 파는 트렌치(저압·직류가 이미 지나는 통로는 늘어나는 열만)
    if (digCost) {
      for (const [at, n] of runs) {
        const a = Math.floor(at / nNodes);
        const b = at - a * nNodes;
        const e = use.get(at);
        const len = Math.hypot(net.nx[a] - net.nx[b], net.ny[a] - net.ny[b]);
        const own = rules?.isDuct(a, b) ? 1 : 0;
        const was = e ? Math.max(banksOf(e.lv, grp.lvPerTrench), banksOf(e.dc, grp.dcPerTrench)) : 0;
        const now = Math.max(was, banksOf(n, grp.mvPerTrench));
        cost += digCost * (len * (now - own) - (was > 0 ? len * (was - own) : e ? Math.min(len, e.pa + e.pb) : 0));
      }
    }
    return { plan, runs, cost, failAmp, failVd };
  };

  // 거리로 묶은 피더에서 시작해, 구간이 나르는 용량의 m당 값으로 다듬은 묶음이 실제로 더 싸면 그것을 쓴다.
  // 다듬을 때는 다른 회선과 한 트렌치를 쓰는 정도(저감계수)를 아직 모르므로, 모든 구간이 붐비는 경우와 변전소 앞만 붐비는 경우를 둘 다 본다.
  let mvBest = layFeeders(designFeeders({ sections: p.station.sections, d0, d: dss, load, cap, topology: p.mv.topology }));
  if (p.mv.topology !== 'radial') {
    const routes = mvBest.plan.map((F) => F.r);
    const block = []; // 개별 분할: 피더는 발전소를 넘지 않는다
    (p.station.sections || [{ stations: stations.length }]).forEach((b, k) => { for (let i = 0; i < b.stations; i++) block.push(k); });
    const groups = Array.from(new Set(block), (k) => routes.filter((r) => block[r[0]] === k)).filter((g) => g.length);
    for (const far of [grp.mvPerTrench, 1]) {
      const known = new Map();
      const perM = (mva, trunk) => {
        const n = trunk ? grp.mvPerTrench : far;
        const key = Math.round(mva * 100) * 100 + n;
        let v = known.get(key);
        if (v === undefined) {
          const I = kvaToA(mva * 1000);
          const gf = grp.auto ? groupFactor('mv', n, grp.spacing, MV.spec.install) : 1;
          const e = sizeCircuit({ I, Idesign: I * (MV.spec.margin || 1), L: 1, V: Vmv, kind: 'ac3', pf: p.mv.pf }, MV.fam, { ...MV.spec, minSize: mvMinSize, derate: MV.spec.derate * gf }, MV.ctx);
          v = (3 * e.n * (e.unitPrice + instMv) + e.lossW * lossInc) * cab.slack * (e.okAmp ? 1 : 10); // 전류를 못 견디는 묶음은 피한다
          known.set(key, v);
        }
        return v;
      };
      const next = layFeeders(groups.flatMap((g) => refineFeeders(g, { d0, d: dss, load, cap, closed, taper, perM, fixed: feederCost })));
      const fewer = mvBest.failAmp + mvBest.failVd - next.failAmp - next.failVd;
      if (next.failAmp <= mvBest.failAmp && next.failVd <= mvBest.failVd && (fewer > 0 || next.cost < mvBest.cost - 1)) mvBest = next;
    }
  }
  const { plan } = mvBest;
  for (const [at, n] of mvBest.runs) {
    const a = Math.floor(at / nNodes);
    edge(a, at - a * nNodes).mv += n;
  }

  const feeders = [];
  const mvSegs = [];
  for (const F of plan) {
    const { r, fi, total, openAt, segs, far } = F;
    for (const g of segs) {
      book('mv', MV.fam, { ...g.pick, vdPct: g.vdPct, lossW: g.lossW, okAmp: g.okAmp && g.okSc, okVd: true }, g.oneWay, 0, 1, g.gf, g.inBank);
      const pts = [];
      for (const nd of g.pathNodes) pts.push(net.nx[nd], net.ny[nd]);
      g.pts = pts;
      // 구간마다 보여 줄 한도: 피더 한도를 지금 전압강하의 비율로 나눈다. 구간 한도의 합이 피더 한도이고, 한도 대비 비율은 피더 끝의 비율과 같다
      if (F.chain && far > 0) g.limitPct = (g.vdPct * MV.spec.vdLimit) / far;
      for (const k of ['pathNodes', 'pick', 'spec', 'c']) delete g[k];
      mvSegs.push(g);
    }
    r.forEach((si, order) => Object.assign(stations[si], { feeder: fi, order, vdMv: F.vd[order] }));
    feeders.push({ id: fi, stations: r.slice(), kva: total, len: segs.reduce((sum, g) => sum + g.route, 0), vdPct: far, openAt });
  }
  stat.mv.vdMax = plan.reduce((m, F) => Math.max(m, F.far), 0);
  stat.mv.failVd = mvBest.failVd;

  standardize(pending.col, COL, cab.tempC);
  for (const q of pending.col) {
    book(colCat, COL.fam, q.e, q.oneWay, 0, 1, q.gf, q.inBank);
    q.dev.vdCol = q.e.vdPct;
    q.dev.colSize = q.e.s;
    q.dev.colN = q.e.n;
  }

  // ── 트렌치 물량 ─────────────────────────────────────────────────
  // 한 열에 넣을 수 있는 회선 수를 넘으면 옆에 트렌치를 한 열 더 판다고 본다.
  const trench = emptyTrench();
  const edges = [];
  for (const e of use.values()) {
    const lvB = banksOf(e.lv, grp.lvPerTrench);
    const mvB = banksOf(e.mv, grp.mvPerTrench);
    const dcB = banksOf(e.dc, grp.dcPerTrench);
    const partial = Math.min(e.len, e.pa + e.pb);
    const lines = Math.max(lvB, mvB, dcB);
    const existing=rules?.isDuct(e.a,e.b) && lines>0;
    if(existing)trench.reused=(trench.reused||0)+e.len;
    trench.lv += e.len * Math.max(0,lvB-(existing?1:0));
    trench.mv += e.len * Math.max(0,mvB-(existing?1:0));
    trench.dc += dcB > 0 ? e.len * (dcB-(existing?1:0)) : partial;
    if (lvB > 0) trench.lvRoute += e.len;
    if (mvB > 0) trench.mvRoute += e.len;
    if (lvB > 0 && mvB > 0) trench.shared += e.len;
    trench.route += lines > 0 ? e.len : partial;
    trench.total += lines > 0 ? e.len * (lines-(existing?1:0)) : partial;
    if (e.dc > trench.maxDc) trench.maxDc = e.dc;
    if (e.lv > trench.maxLv) trench.maxLv = e.lv;
    if (e.mv > trench.maxMv) trench.maxMv = e.mv;
    if (lines > trench.maxLines) trench.maxLines = lines;
    if (lines > 0) edges.push({ x1: net.nx[e.a], y1: net.ny[e.a], x2: net.nx[e.b], y2: net.ny[e.b], dc: e.dc, lv: e.lv, mv: e.mv, lines });
  }
  const lvByStation = stationEdges.map((m) => {
    const out = [];
    for (const [key, count] of m) {
      const a = Math.floor(key / nNodes);
      const b = key - a * nNodes;
      out.push(net.nx[a], net.ny[a], net.nx[b], net.ny[b], count);
    }
    return out;
  });

  // ── 경고 ────────────────────────────────────────────────────────
  if (layout.parcel && layout.parcel.cap < layout.parcel.need) {
    const sp = layout.parcel;
    warnings.push({ level: 'warn', text: `필지 하나에 구조물 ${sp.need}개가 필요한데 가로 ${sp.cols}개 × 세로 ${sp.rows}행 = ${sp.cap}개만 놓을 수 있습니다. 필지 가로·세로를 늘리세요.` });
  }
  if (layout.parcels && layout.parcels.length < layout.parcel.N) {
    warnings.push({ level: 'warn', text: `필지 ${layout.parcel.N}개 가운데 ${layout.parcels.length}개만 놓았습니다. 빠진 필지를 줄이세요.` });
  }
  if (p.site.mode === 'polygon' && layout.fitTables < layout.targetTables) {
    const fit = (layout.fitTables * dims.tableKwp) / 1000;
    warnings.push({ level: 'warn', text: `부지에 ${fit.toFixed(1)} MWp 만 들어갑니다(목표 ${p.layout.dcMWp} MWp). 부지를 키우거나 행 간격을 줄이세요.` });
  }
  if (p.station.count > nDev) {
    warnings.push({ level: 'warn', text: `수배전반 수(${p.station.count})가 현장 기기 수(${nDev})보다 많아 ${N}대로 계산했습니다.` });
  }
  for (const cat of CATEGORY_ORDER) {
    const sc = stat[cat];
    const name = cat === 'mv' ? mvText : CABLE_CATEGORIES[cat].label;
    if (sc.failAmp) {
      const why = cat === 'mv' && scMin > 0 ? '허용전류 또는 단락 강도' : cat === 'lv' ? '허용전류 또는 차단기 정격' : '허용전류';
      warnings.push({ level: 'error', text: `${name} ${sc.failAmp.toLocaleString()}회로가 ${why}를 만족하지 못합니다. 병렬 수 한도를 늘리거나 더 굵은 계열을 고르세요.` });
    }
    if (sc.failVd) {
      const what = cat === 'mv' ? '피더' : '회로';
      warnings.push({ level: 'warn', text: `${name} ${sc.failVd.toLocaleString()}${what}가 전압강하 한도 ${cab[cat].vdLimit}% 를 넘습니다.` });
    }
  }
  if (!isCentral) {
    const worst = stations.reduce((m, S) => Math.max(m, (S.kva * 1000) / (Math.sqrt(3) * p.inverter.acVoltage)), 0);
    if (worst > 6300) {
      warnings.push({ level: 'warn', code: 'lvBus', text: `수배전반 1대의 저압 모선 전류가 최대 ${Math.round(worst).toLocaleString()} A 입니다. 저압 차단기(ACB 6,300 A) 한도를 넘으므로 변압기·저압반을 나눠야 합니다.` });
    }
  }
  if (grp.auto && trench.maxLines >= 4) {
    const byCol = trench.maxLv / grp.lvPerTrench >= trench.maxDc / grp.dcPerTrench;
    const what = byCol ? `${CABLE_CATEGORIES[colCat].label} ${trench.maxLv}회선이` : `DC 스트링 ${trench.maxDc.toLocaleString()}회로가`;
    warnings.push({ level: 'warn', text: `한 구간에 ${what} 몰려 트렌치가 ${trench.maxLines}열 필요합니다. 수배전반을 더 나누거나 기기 배치를 바꾸면 줄어듭니다.` });
  }
  const over = feeders.filter((f) => f.kva / 1000 > p.mv.feederMaxMva + 1e-6).length;
  if (over) warnings.push({ level: 'warn', text: `수배전반 1대 용량이 피더 한도 ${p.mv.feederMaxMva} MVA 를 넘는 피더가 ${over}개 있습니다.` });

  return finish({ devices, stations, feeders, mvSegs, boq: Array.from(boq.values()), trench, edges, lvByStation, dcPolys, dcRows, dcPartials, sub, grouping:connected.grouping, scMin, unit, knee, roads });

  function finish(o) {
    const boqRows = o.boq;
    const ins = p.econ.install;
    const perM = { dcString: ins.dcPerM, dcMain: ins.lvPerM, lv: ins.lvPerM, mv: ins.mvPerM };
    const perTerm = { dcString: ins.dcTerm, dcMain: ins.lvTerm, lv: ins.lvTerm, mv: ins.mvTerm };
    let installAll = 0;
    for (const r of boqRows) {
      const fam = familyOf(r.family, r.cat);
      const kg = metalKgPerM(fam, r.size);
      r.cost = r.cableLen * r.unitPrice;
      r.cuKg = r.cableLen * kg.cu;
      r.alKg = r.cableLen * kg.al;
      // 포설비(가닥·m 당) + 단말 처리비(도체 끝 1개소 당, 회로마다 양 끝)
      r.install = r.cableLen * perM[r.cat] + r.circuits * CABLE_CATEGORIES[r.cat].conductors * r.parallel * 2 * perTerm[r.cat];
      installAll += r.install;
      const sc = stat[r.cat];
      sc.cost += r.cost;
      sc.cuKg += r.cuKg;
      sc.alKg += r.alKg;
    }
    boqRows.sort((a, b) => CATEGORY_ORDER.indexOf(a.cat) - CATEGORY_ORDER.indexOf(b.cat) || a.size - b.size || a.parallel - b.parallel);

    // 필지로 나눈 배치는 필지의 마지막 구조물에 스트링이 덜 얹힐 수 있어 스트링 수에서 용량을 잡는다
    const nStrings = layout.strings != null ? layout.strings : tables.length * p.table.stringsPerTable;
    const dcKwp = layout.linked ? layout.kwp : layout.strings != null ? nStrings * dims.stringKwp : tables.length * dims.tableKwp;
    const acKw = o.devices.reduce((s, d) => s + d.kwAc, 0);
    const totals = {
      dcKwp,
      acKw,
      dcAcRatio: acKw > 0 ? dcKwp / acKw : 0,
      nTables: layout.linked ? layout.siteExtra.drawing.tables : tables.length,
      nStrings,
      nDevices: o.devices.length,
      nStations: o.stations.length,
      nFeeders: o.feeders.length,
      stationKva: o.stations.length ? o.stations.reduce((s, S) => s + S.kva, 0) / o.stations.length : 0,
      stationKvaMax: o.stations.reduce((m, S) => Math.max(m, S.kva), 0),
      fitKwp: layout.fitTables * dims.tableKwp, // 부지에 들어갈 수 있는 최대 용량
      targetKwp: p.layout.dcMWp * 1000,
      areaHa: layout.area / 1e4,
      mwpPerHa: layout.area > 0 ? dcKwp / 1000 / (layout.area / 1e4) : 0,
      cableLen: 0,
      cableCost: 0,
      cuKg: 0,
      alKg: 0,
      lossW: 0,
      vdWorst: 0,
      onRoadDevices: o.devices.filter((d) => d.li >= 0).length, // 도로변에 놓인 기기 수
    };
    for (const c of CATEGORY_ORDER) {
      totals.cableLen += stat[c].cableLen;
      totals.cableCost += stat[c].cost;
      totals.cuKg += stat[c].cuKg;
      totals.alKg += stat[c].alKg;
      totals.lossW += stat[c].lossW;
      stat[c].vdAvg = stat[c].circuits ? stat[c].vdSum / stat[c].circuits : 0;
      stat[c].gfAvg = stat[c].circuits ? stat[c].gfSum / stat[c].circuits : 1;
    }
    for (const d of o.devices) {
      const v = d.vdDc + d.vdCol + (o.stations[d.station] ? o.stations[d.station].vdMv : 0);
      d.vdTotal = v;
      if (v > totals.vdWorst) totals.vdWorst = v;
    }
    totals.lossPct = acKw > 0 ? (totals.lossW / 1000 / acKw) * 100 : 0;
    totals.lossMWhYr = (totals.lossW / 1e6) * p.econ.lossHours;
    const lossNpv = totals.lossW * lossValuePerW(p.econ);
    const trenchAll = o.trench.total * p.econ.trenchCost;
    const stationAll = o.stations.reduce((s, S) => s + p.econ.stationFixed * 1e6 + S.kva * p.econ.transformerPerKva, 0);
    const cost = {
      cable: totals.cableCost,
      install: ins.include ? installAll : 0,
      trench: p.econ.includeTrench ? trenchAll : 0,
      station: p.econ.includeStation ? stationAll : 0,
      feeder: o.feeders.length * (p.econ.feederCost || 0), // 회선마다 드는 값(바깥 프로그램이 줄 때만)
      loss: p.econ.includeLoss ? lossNpv : 0,
      // 포함 여부와 상관없이 계산해 둔 값(참고 표시용)
      lossNpv,
      trenchAll,
      stationAll,
      installAll,
    };
    cost.capex = cost.cable + cost.install + cost.trench + cost.station + cost.feeder;
    cost.total = cost.capex + cost.loss;

    const tableDev = o.grouping ? o.grouping.tableGroup : new Int32Array(0);
    return {
      params: { ...p, econ },
      site: {
        poly: layout.poly,
        holes: layout.holes,
        bbox: layout.bbox,
        area: layout.area,
        roadsV: layout.roadsV,
        roadsH: layout.roadsH,
        roadGrid: o.roads ? o.roads.grid : 0,
        perim: o.roads ? o.roads.perim : 0,
        // 필지로 나눈 배치: 필지 사각형(어느 수배전반의 것인지 포함) · 빠진 필지 · 격자의 남는 자리 · 필지 크기 ·
        // 필지 사이 틈(둑·농로·배수로)의 위치와 폭 · 종류별 길이 합 · 울타리 길이. 아니면 parcels 가 null
        parcels: layout.parcels ? parcelsWithStation(layout.parcels, o.devices) : null,
        skipped: layout.skipped || [],
        empties: layout.empties || [],
        parcel: layout.parcel || null,
        grid: layout.parcels ? { cols: layout.nBands, rows: layout.nBlocks } : null,
        stripsV: layout.stripsV || null,
        stripsH: layout.stripsH || null,
        stripLen: layout.stripLen || null,
        fence: layout.fence || 0,
        // 도면 배치: 도면 요약(drawing) · 스트링이 걸친 조각 · 찾은 길 · 도면의 다른 선
        ...(layout.siteExtra || {}),
      },
      dims,
      tables,
      tableDev,
      trialOptions: options,
      stringsPerDevice: o.grouping ? o.grouping.K : 0,
      devices: o.devices,
      stations: o.stations,
      substation: o.sub ? { x: o.sub.x, y: o.sub.y } : null,
      feeders: o.feeders,
      mvSegs: o.mvSegs,
      edges: o.edges || [],
      lvByStation: o.lvByStation || [],
      dcPolys: o.dcPolys || [],
      dcRows: o.dcRows || [],
      dcPartials: o.dcPartials || [],
      collector: isCentral ? 'dcMain' : 'lv',
      mvKv: p.mv.voltageKv,
      mvName: mvName(p.mv.voltageKv),
      atStation,
      scMin: o.scMin || 0,
      unit: o.unit || null,
      knee: o.knee || 0,
      stat,
      boq: boqRows,
      trench: o.trench,
      totals,
      cost,
      warnings,
      ms: Date.now() - t0,
    };
    return out;
  }
}

/** 필지마다 그 필지의 발전소(수배전반) 번호를 붙인다 */
function parcelsWithStation(parcels, devices) {
  const st = new Map();
  for (const d of devices) if (d.cell !== undefined && !st.has(d.cell)) st.set(d.cell, d.station);
  return parcels.map((c) => ({ id: c.id, k: c.k, j: c.j, x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, tables: c.tables, station: st.has(c.id) ? st.get(c.id) : -1 }));
}
