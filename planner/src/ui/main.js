// 배선안 편집기: 배선안과 계산, 견적기와의 통신, 화면 조립.
// 견적기의 ‘배치도’ 탭 안에 들어가며, 저장과 공통 설계 조건·단가는 견적기가 맡는다(embed.js).

import {
  DEFAULT_PARAMS, HOST_DESIGN_PATHS, HOST_GCR_PATHS, HOST_PLANT_PATHS, HOST_SLACK_PATHS, HOST_TILT_PATHS, PARAMS_VERSION, SITE_PRESETS,
  applyHostDesign, applyHostPrices, clone, evaluate, exportPlan, familyOf, hostCatalog, hostElec, hostExport, hostGcr, hostPlants, hostSlack, hostTilt,
  migrateParams, normalizeParams, parcelMode, releaseHostElec, setPath, withPlan,
} from '../engine/index.js';
import { connectHost } from './embed.js';
import { toDxf } from './exporters.js';
import { parseBoundary } from './geoimport.js';
import { debounce, h, num, put } from './dom.js';
import { buildForm } from './form.js';
import { MapView, stationName } from './mapview.js';
import { SECTIONS, SERIES } from './schema.js';
import { setupLand } from './land.js';

const host = { link: null, design: null, prices: undefined, started: false, vars: null };

let uidSeq = 0;
const uid = () => `s${Date.now().toString(36)}${(uidSeq++).toString(36)}`;

const SEED_REV = 3; // 예시 묶음의 판. 2: 33kV 내부망 예시 추가, 3: 그 예시를 없앰(내부망은 22.9kV 만 다룬다)
const UI_REV = 2; // 화면 기본값의 판. 2: 배치도의 구역 색을 끈 채로 시작(고른 수배전반의 구역만 칠한다)
// 내부망 전압을 22.9kV 가 아닌 값(예전의 33kV 등)으로 저장한 안은 22.9kV 로 옮겨지므로 이름 끝에 붙여 알린다
const MOVED_229 = ' (22.9kV 로 옮김)';
const OLD_SEED_33 = /^(예시|배선안) D · 33kV 내부망$/; // 예전 예시 묶음에 있던, 예시 A 에서 전압만 33kV 로 바꾼 안의 이름
const movedTo229 = (raw) => Number(raw && raw.mv && raw.mv.voltageKv) > 0 && Math.abs(Number(raw.mv.voltageKv) - DEFAULT_PARAMS.mv.voltageKv) > 1e-9;

// 과거 기본안의 표시만 바꾼다. 저장 이름은 견적 반영안과 기존 파일 대조에 필요하다.
function wireLabel(name) {
  const title = String(name || '');
  return /^(?:예시|배선안) (A · 도로변 인버터|B · 어레이 내부 인버터|C · 인버터 위치 비용 최적)$/.test(title) ? `${title.split(' ')[1]}안` : title;
}

/** 처음 열었을 때 견줄 거리가 보이도록 넣어 두는 안 */
function seedScenarios() {
  const mk = (name, placement) => {
    const p = clone(DEFAULT_PARAMS);
    p.name = name;
    if (placement) p.inverter.placement = placement;
    return { id: uid(), params: p };
  };
  return [mk('A안'), mk('B안', 'center'), mk('C안', 'auto')];
}

const state = {
  scenarios: [],
  activeId: '',
  layers: { zones: false, dc: true, col: true, mv: true, devices: true, labels: true, parcels: true, under: true },
  open: { site: true, station: true, mv: true, cables: true },
  sel: null,
  drawings: {}, // 도면에서 가져온 배치(id → 배치)
};
const ui = { mapMode: 'select', toolsKey: '', onMapMode: null };
const cache = {}; // 배치·경로 계산에서 다시 쓰는 중간값
const done = new Map(); // 안의 id → { key: 그때의 조건, export: 물량 요약(계산하지 못했으면 null) }
let result = null;
let form = null;
let map = null;

const active = () => state.scenarios.find((s) => s.id === state.activeId) || state.scenarios[0];
const keyOf = (sc) => JSON.stringify(sc.params);

// ── 저장 ──────────────────────────────────────────────────────────
/** 견적 프로젝트에 저장해 둔 화면 상태를 되살린다 */
function restore(d) {
  // 도면 배치는 안을 정리하기 전에 등록해 둔다(등록되지 않은 도면을 가리키는 안은 자동 배치로 돌아간다)
  land.restoreDrawings(d);
  if (!d || !Array.isArray(d.scenarios) || !d.scenarios.length) return;
  // 손대지 않은 예시는 새 기본값으로 올리고, 고친 배선안은 저장했을 때의 계산 기준을 유지한다
  const seedText = new Map(seedScenarios().map((sc) => [sc.params.name, JSON.stringify(sc.params)]));
  const moved = new Set(); // 22.9kV 로 옮겨진 안
  state.scenarios = d.scenarios
    .filter((s) => s && s.params)
    // 예전 예시 묶음의 33kV 안은 22.9kV 로 옮겨 둘 까닭이 없으므로 뺀다(이름을 바꿔 둔 안은 남긴다)
    .filter((s) => !(movedTo229(s.params) && OLD_SEED_33.test(String(s.params.name || ''))))
    .map((s) => {
      const asNew = normalizeParams({ ...s.params, v: PARAMS_VERSION });
      const sc = { id: String(s.id || uid()), params: seedText.get(asNew.name) === JSON.stringify(asNew) ? asNew : stripNormalized(s.params) };
      if (movedTo229(s.params)) moved.add(sc);
      return sc;
    });
  if (moved.size) {
    // 옮기고 나니 목록의 다른 안과 똑같아진 안도 뺀다(전압만 바꿔 견주던 안)
    const body = (sc) => JSON.stringify({ ...sc.params, name: '' });
    const kept = new Set(state.scenarios.filter((sc) => !moved.has(sc)).map(body));
    state.scenarios = state.scenarios.filter((sc) => !moved.has(sc) || !kept.has(body(sc)));
  }
  state.activeId = String(d.activeId || '');
  for (const k of Object.keys(state.layers)) if (d.layers && typeof d.layers[k] === 'boolean') state.layers[k] = d.layers[k];
  // 구역 색을 기본으로 켜 두던 때의 저장본이면 한 번만 끈다(그 뒤로는 고른 대로 둔다)
  if ((Number(d.uiRev) || 1) < UI_REV) state.layers.zones = false;
  for (const [k, v] of Object.entries(d.open || {})) if (typeof v === 'boolean') state.open[k] = v;
}

function stripNormalized(params) {
  const p = normalizeParams(migrateParams(params));
  p.name = typeof params.name === 'string' && params.name.trim() ? params.name.slice(0, 60) : '이름 없는 안';
  if (movedTo229(params) && !p.name.endsWith(MOVED_229)) p.name = p.name.slice(0, 60 - MOVED_229.length) + MOVED_229;
  return p;
}

const snapshot = () => ({ seedRev: SEED_REV, uiRev: UI_REV, scenarios: state.scenarios, activeId: state.activeId, layers: state.layers, open: state.open, drawings: land.usedDrawings() });
const persist = debounce(() => {
  if (host.started) host.link.post('state', { state: clone(snapshot()) });
}, 400);

/** 견적기가 준 설계 조건과 단가표를 모든 배선안에 반영한다. 바뀐 것이 있으면 true */
function applyHost(seed) {
  let changed = false;
  for (const sc of state.scenarios) {
    if (host.design && applyHostDesign(sc.params, host.design, { seedStations: seed })) changed = true;
    if (host.prices !== undefined && applyHostPrices(sc.params, host.prices)) changed = true;
  }
  return changed || seed;
}

/** 견적기가 정하는 값이라 이 화면에 두지 않을 항목인지 */
function hostSets(path) {
  const d = host.design;
  if (!d) return false;
  return HOST_DESIGN_PATHS.includes(path) || (!!hostGcr(d) && HOST_GCR_PATHS.includes(path)) || (hostTilt(d) !== null && HOST_TILT_PATHS.includes(path)) || (hostSlack(d) !== null && HOST_SLACK_PATHS.includes(path)) || path in hostElec(d);
}
/** 보여 주되 고칠 수 없는 항목의 이유 */
function lockedHint(path) {
  if (path === 'station.balanceTol' && result && result.site.drawing && result.site.drawing.apart) return '떨어진 구역이 있는 도면에서는 구역에 맞춰 크기를 달리 나눕니다';
  if (host.design && hostPlants(host.design) > 0 && HOST_PLANT_PATHS.includes(path)) return '단위 발전소 수를 따릅니다(설계 조건)';
  return '';
}

// ── 안 바꾸기 · 만들기 ────────────────────────────────────────────
function editScenario(action, name) {
  const cur = active();
  if (action === 'copy') addScenarioFrom(cur.params, copyPlanName(cur.params.name));
  else if (action === 'rename' && typeof name === 'string' && name.trim()) {
    cur.params.name = name.trim().slice(0, 60);
    recompute();
  } else if (action === 'remove' && state.scenarios.length > 1) {
    const idx = state.scenarios.indexOf(cur);
    state.scenarios.splice(idx, 1);
    done.delete(cur.id);
    activate(state.scenarios[Math.max(0, idx - 1)].id);
  }
}

function activate(id) {
  if (!state.scenarios.some((s) => s.id === id)) return;
  state.activeId = id;
  state.sel = null;
  recompute();
}

function copyPlanName(name) {
  const used = new Set(state.scenarios.map((s) => wireLabel(s.params.name)));
  if (/^[A-Z]안$/.test(wireLabel(name))) for (const key of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!used.has(`${key}안`)) return `${key}안`;
  const base = `${name.slice(0, 50)} 복사`;
  let out = base;
  for (let n = 2; used.has(out); n++) out = `${base} ${n}`;
  return out;
}

function addScenarioFrom(params, name) {
  const p = clone(params);
  p.name = name.slice(0, 60);
  const sc = { id: uid(), params: p };
  state.scenarios.push(sc);
  activate(sc.id);
  return sc;
}

// ── 입력 변경과 계산 ──────────────────────────────────────────────
/** 값 하나를 바꾸고, 함께 달라져야 하는 값도 맞춘다 */
function change(p, path, value) {
  setPath(p, path, value);
  if (/^(site|layout|module|table|inverter)\.|^station\.(count|balanceTol)$/.test(path)) p.station.overrides = {};
  const m = /^cables\.(\w+)\.family$/.exec(path);
  if (m) {
    // 계열이 바뀌면 굵기 체계가 달라지므로 가까운 값으로 맞춘다
    const c = p.cables[m[1]];
    const fam = familyOf(c.family, m[1]);
    const sizes = fam.sizes.map((z) => z.s);
    c.size = sizes.reduce((a, b) => (Math.abs(b - c.size) < Math.abs(a - c.size) ? b : a));
    if (!sizes.includes(c.minSize)) c.minSize = sizes.find((s) => s >= c.minSize) || sizes[0];
    if (!fam.installs[c.install]) c.install = Object.keys(fam.installs)[0];
  }
  if (path === 'inverter.type' && value === 'central' && p.inverter.placement === 'station') p.inverter.placement = 'roadside';
}

function setParam(path, value) {
  const p = active().params;
  change(p, path, value);
  land.spread(path, value); // 공통 조건이면 다른 안에도 같은 값을
  if (path === 'mv.substation.preset' && value === 'custom' && result && result.substation) {
    p.mv.substation.x = Math.round(result.substation.x);
    p.mv.substation.y = Math.round(result.substation.y);
  }
  schedule();
}
const schedule = debounce(() => recompute(), 70);

function recompute() {
  const sc = active();
  try {
    result = evaluate(sc.params, cache);
    // 편집기 결선은 설계 조건이 달라지면 도로변으로 다시 계산한다
    if (sc.params.inverter.placement === 'array' && result.params.inverter.placement !== 'array') sc.params.inverter.placement = result.params.inverter.placement;
    el.fatal.hidden = true;
  } catch (err) {
    el.fatal.hidden = false;
    el.fatal.textContent = `계산 오류: ${err && err.message ? err.message : err} · 방금 바꾼 값을 되돌려 보세요`;
    return;
  }
  done.set(sc.id, { key: keyOf(sc), export: hostExport(result) });
  if (state.sel && state.sel.id >= (state.sel.type === 'station' ? result.stations : result.feeders).length) state.sel = null;
  form.sync();
  if (ui.toolsKey !== toolsKey()) renderTools();
  map.setSelection(state.sel);
  map.setResult(result);
  renderInspect();
  renderLegend();
  renderWarnings();
  persist();
  reportResult();
  land.onRecompute();
  comparePlans();
}

/** 지금 보고 있는 안의 물량 요약을 견적기에 알린다 */
const reportResult = debounce(() => {
  if (!result || done.get(state.activeId)?.key !== keyOf(active())) return;
  persist.flush();
  host.link.post('result', { id: state.activeId, export: exportPlan(active(), result) });
}, 120);

// ── 배선안 비교: 배치도가 보이는 동안 다른 안도 화면을 멈추지 않게 하나씩 계산해 견적기에 알린다 ──
const compare = { on: false, timer: 0, sent: '' };
function comparePlans() {
  clearTimeout(compare.timer);
  compare.timer = 0;
  if (!compare.on || !host.started) return;
  compare.timer = setTimeout(stepCompare, 250);
}
function stepCompare() {
  compare.timer = 0;
  if (!compare.on) return;
  const next = state.scenarios.find((sc) => done.get(sc.id)?.key !== keyOf(sc));
  if (next) {
    let out = null;
    try {
      out = hostExport(evaluate(next.params, cache));
    } catch {
      /* 계산하지 못한 안은 비워 둔다 */
    }
    done.set(next.id, { key: keyOf(next), export: out });
    compare.timer = setTimeout(stepCompare, 0);
  }
  const list = state.scenarios.map((sc) => {
    const hit = done.get(sc.id);
    const fresh = hit && hit.key === keyOf(sc);
    return { id: sc.id, name: sc.params.name, export: fresh ? hit.export : null, wait: !fresh };
  });
  const text = JSON.stringify(list);
  if (text === compare.sent) return;
  compare.sent = text;
  host.link.post('plans', { list });
}

// ── 뼈대 ──────────────────────────────────────────────────────────
const el = {
  params: h('div', { class: 'params-body', id: 'params' }),
  mapBox: h('div', { class: 'map', id: 'map' }),
  tools: h('div', { class: 'map-tools', id: 'map-tools' }),
  inspect: h('div', { class: 'inspect', id: 'inspect', hidden: true }),
  legend: h('div', { class: 'map-legend', id: 'map-legend', 'aria-label': '범례' }),
  warnings: h('div', { class: 'warnings', id: 'warnings', role: 'status', hidden: true }),
  fatal: h('div', { class: 'fatal', id: 'fatal', hidden: true, role: 'alert' }),
};

function mount() {
  const dxf = h('button', { type: 'button', class: 'btn small', id: 'dxf-save', text: 'DXF 저장', title: '부지·도로·구조물·전선 경로·기기 (단위 m. 도면을 가져왔으면 그 도면의 좌표와 단위)' });
  dxf.addEventListener('click', () => {
    if (result) host.link.post('save', { name: `${wireLabel(active().params.name).replace(/[\\/:*?"<>|]/g, '_')}_배치도.dxf`, text: toDxf(result, true), mime: 'application/dxf' });
  });
  document.getElementById('app').replaceChildren(
    el.fatal,
    h(
      'div',
      { class: 'work' },
      h('aside', { class: 'params', 'aria-label': '배치 조건' }, el.params),
      h('main', { class: 'mapcard', 'aria-label': '배치도' }, el.tools, el.mapBox, h('div', { class: 'map-foot' }, el.inspect, el.legend, el.warnings, dxf)),
    ),
  );
}

// ── 배치도 도구막대 ───────────────────────────────────────────────
// 도구막대를 다시 그려야 하는지 가리는 값: 필지로 나눈 배치인지, 집전 방식(저압 AC · DC 간선), 인버터를 수배전반 옆에 모았는지, 도면
const toolsKey = () => (result ? `${result.site.parcels ? 1 : 0}|${result.collector}|${result.atStation ? 1 : 0}|${result.site.drawing ? result.site.drawing.id : ''}` : '');

function renderTools() {
  const r = result;
  const central = !!(r && r.collector === 'dcMain');
  const parcels = !!(r && r.site.parcels);
  const drawnSite = !!(r && r.site.drawing);
  // 표시 단추는 범례를 겸한다: [켜고 끄는 것, 이름, 설명, 기호]
  const layers = [
    ['dc', 'DC 스트링', '스트링 → 인버터(접속반). 확대하면 행마다 나타납니다', 'ln'],
    ['col', central ? 'DC 간선' : '저압 AC', central ? '접속반 → 인버터' : '인버터 → 변압기', 'ln'],
    ['mv', '22.9kV', '수배전반 → 변전소', 'ln thick'],
  ];
  // 인버터를 수배전반 옆에 모은 안에는 따로 그릴 기기가 없다
  if (!(r && r.atStation)) layers.push(['devices', central ? '접속반' : '인버터', '', 'mk dv']);
  // 필지로 나눈 배치는 필지 하나가 곧 수배전반 하나의 구역이라 구역 색이 필요 없다
  if (!parcels) layers.push(['zones', '구역', '수배전반별 구역을 다른 색으로', 'mk zn']);
  layers.push(['labels', '이름', '수배전반(T01…)과 변전소(S/S) 이름', 'mk nm']);
  if (drawnSite && r.site.underlay && r.site.underlay.length) layers.push(['under', '도면 바탕', '가져온 도면의 다른 선', 'mk under']);
  if (parcels) layers.push(['parcels', '필지·둑', '필지 경계 · 둑 · 농로 · 배수로 · 빠진 필지', 'mk band']);
  // 필지로 나눈 배치에서는 부지 경계를 끌어 고치는 대신 필지를 하나씩 뺀다
  if ((ui.mapMode === 'site' && (parcels || drawnSite)) || (ui.mapMode === 'parcel' && !parcels)) {
    ui.mapMode = 'select';
    map.setMode('select');
  }
  ui.toolsKey = toolsKey();
  const chips = layers.map(([key, label, title, mark]) => {
    const on = !!state.layers[key];
    const color = SERIES[key] || (key === 'parcels' ? '--map-bund' : '');
    const b = h('button', { type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', title }, h('i', { class: mark, style: color ? { background: `var(${color})` } : null }), h('span', { text: label }));
    b.addEventListener('click', () => {
      state.layers[key] = !state.layers[key];
      map.setLayers({ [key]: state.layers[key] });
      renderTools();
      persist();
    });
    return b;
  });
  const editMode = parcels ? 'parcel' : 'site';
  const setMode = (mode) => {
    ui.mapMode = mode;
    map.setMode(mode);
    renderTools();
  };
  const edit = drawnSite
    ? null
    : h('button', {
        type: 'button',
        class: `chip sq${ui.mapMode === editMode ? ' on' : ''}`,
        id: parcels ? 'parcel-edit' : 'site-edit',
        'aria-pressed': ui.mapMode === editMode ? 'true' : 'false',
        text: parcels ? '필지 빼기' : '부지 편집',
        title: parcels ? '필지를 누르면 빠진 필지로, 다시 누르면 되살림 (모든 안에 적용)' : '꼭짓점 끌기 · 변 가운데를 끌면 꼭짓점 추가 · Delete 로 삭제 (모든 안에 적용)',
        onClick: () => setMode(ui.mapMode === editMode ? 'select' : editMode),
      });
  const zoom = (label, title, fn) => h('button', { type: 'button', class: 'chip sq', title, 'aria-label': title, text: label, onClick: fn });
  put(
    el.tools,
    h('div', { class: 'tool-group layers', role: 'group', 'aria-label': '표시' }, chips),
    h(
      'div',
      { class: 'tool-group' },
      ui.mapMode === 'site' ? h('button', { type: 'button', class: 'chip sq', id: 'hole-add', text: '제외 구역 추가', onClick: addHole }) : null,
      edit,
      land.toolButton(),
      h(
        'div',
        { class: 'tool-zoom', role: 'group', 'aria-label': '확대 · 축소' },
        zoom('−', '축소', () => ((map.userMoved = true), map.zoomBy(1 / 1.4))),
        zoom('+', '확대', () => ((map.userMoved = true), map.zoomBy(1.4))),
        zoom('맞춤', '부지 전체 보기', () => ((map.userMoved = false), map.fit())),
      ),
    ),
    land.toolHint(),
  );
  if (ui.onMapMode) ui.onMapMode();
}

/** 빠진 필지를 켜고 끈다(k 열, j 행). 땅은 모든 배선안이 함께 쓰므로 필지로 나눈 안에는 모두 적용한다. k 가 없으면 모두 되살린다 */
function toggleParcel(k, j) {
  const cur = active();
  const same = (q) => q[0] === k && q[1] === j;
  const was = (cur.params.layout.parcelSkip || []).some(same);
  const cols = result && result.site.grid ? result.site.grid.cols : 0;
  for (const sc of state.scenarios) {
    const p = sc.params;
    if (sc !== cur && !parcelMode(p)) continue;
    const list = k == null ? [] : (p.layout.parcelSkip || []).filter((q) => !same(q));
    if (k != null && !was) list.push([k, j]);
    p.layout.parcelSkip = list;
    // 격자의 가로 필지 수가 나중에 달라져 빠진 자리가 어긋나지 않게, 지금 수로 붙잡아 둔다
    if (list.length && !(p.layout.parcelCols > 0) && cols) p.layout.parcelCols = cols;
    p.station.overrides = {};
  }
  recompute();
}

/** 배치도 아래 줄: 고른 수배전반이나 피더 */
function renderInspect() {
  const sel = state.sel;
  const r = result;
  el.inspect.hidden = !sel || !r;
  el.legend.hidden = !el.inspect.hidden;
  if (el.inspect.hidden) return;
  const devName = r.collector === 'dcMain' ? '접속반' : '인버터';
  const bits = [];
  let reset = null;
  if (sel.type === 'station') {
    const S = r.stations[sel.id];
    bits.push(h('strong', { text: stationName(S.id) }), `${devName} ${num(S.devs.length)}대`, `${num(S.kva / 1000, 2)} MVA`);
    if (S.colLen > 0) bits.push(`${r.collector === 'dcMain' ? 'DC 간선' : '저압'} ${num(S.colLen / 1000, 2)} km`);
    if (S.feeder >= 0) bits.push(`F${S.feeder + 1}`);
    if (S.manual) {
      reset = h('button', {
        type: 'button',
        class: 'btn small',
        text: '자동 위치로',
        onClick: () => {
          delete active().params.station.overrides[S.id];
          recompute();
        },
      });
    }
  } else {
    const f = r.feeders[sel.id];
    bits.push(h('strong', { text: `F${f.id + 1}` }), ['S/S', ...f.stations.map(stationName)].join(' → ') + (r.params.mv.topology === 'loop' ? ' → S/S' : ''), `${num(f.kva / 1000, 1)} MVA`, `${num(f.len / 1000, 2)} km`);
  }
  put(el.inspect, h('span', { class: 'inspect-t' }, bits.map((b, i) => [i ? ' · ' : null, b])), reset, h('button', { type: 'button', class: 'hint-x', title: '선택 해제', 'aria-label': '선택 해제', text: '✕', onClick: () => select(null) }));
}

function select(sel) {
  state.sel = sel;
  map.setSelection(sel);
  renderInspect();
}

/** 배치도 아래 줄: 기호 범례. 선과 기기는 위의 표시 단추가 범례를 겸한다 */
function renderLegend() {
  const key = (cls, label, color) => h('span', { class: 'lg' }, h('i', { class: cls, style: color ? { background: `var(${color})` } : null }), label);
  const sp = result.site.parcels ? result.site.parcel : null;
  put(
    el.legend,
    key('mk st', '수배전반'),
    key('mk ss', '변전소'),
    // 필지로 나눈 배치: 필지 크기와 사이 틈의 종류, 빠진 필지
    sp ? [key('mk pc', `필지 ${num(sp.w, 0)} × ${num(sp.h, 0)} m`), key('mk band', `둑 ${num(sp.bund, 1)} m`, '--map-bund'), key('mk band', `농로 ${num(sp.road, 1)} m`, '--map-farm'), key('mk band', `배수로 ${num(sp.drain, 1)} m`, '--map-drain')] : null,
    sp && result.site.skipped.length ? key('mk gone', `빠진 필지 ${num(result.site.skipped.length)}`) : null,
  );
}

/** 배치도 아래 줄: 확인할 것. 글의 첫 문장만 적고 나머지는 title 에 둔다 */
function renderWarnings() {
  const list = result.warnings.filter((w) => w.code !== 'drawingCap').sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1));
  el.warnings.hidden = !list.length;
  put(
    el.warnings,
    list.slice(0, 2).map((w) => h('span', { class: `warn${w.level === 'error' ? ' err' : ''}`, title: w.text, text: w.text.split(/(?<=[다요])\.\s/)[0].replace(/\.$/, '') })),
    list.length > 2 ? h('span', { class: 'warn', title: list.slice(2).map((w) => w.text).join('\n'), text: `외 ${list.length - 2}건` }) : null,
  );
}

// ── 조건 패널의 특수 항목 ─────────────────────────────────────────
function siteShapeControl() {
  const sel = h('select', { id: 'f-site-shape' }, h('option', { value: 'auto', text: '자동 직사각형' }), Object.entries(SITE_PRESETS).map(([k, v]) => h('option', { value: k, text: `예시 · ${v.label}` })), h('option', { value: 'custom', text: '직접 그리기 · 좌표 입력' }));
  const coords = h('textarea', { id: 'f-site-coords', rows: '5', spellcheck: 'false', 'aria-label': '부지 경계 좌표', placeholder: 'x, y (m) 또는 위도, 경도\nKML · GeoJSON 내용' });
  const fileIn = h('input', { type: 'file', id: 'f-site-file', accept: '.kml,.json,.geojson,.txt,.csv', hidden: true, 'aria-label': '부지 경계 파일 열기' });
  const msg = h('p', { class: 'f-msg', role: 'status' });
  const applyBtn = h('button', { type: 'button', class: 'btn small', text: '적용' });
  const openBtn = h('button', { type: 'button', class: 'btn small', text: 'KML · GeoJSON 열기', onClick: () => fileIn.click() });
  const fitBtn = h('button', { type: 'button', class: 'btn small', text: '목표 용량에 맞게 크기 조절' });
  const box = h('details', { class: 'coords', id: 'site-coords-box' }, h('summary', { text: '경계 좌표' }), coords, h('div', { class: 'row' }, applyBtn, openBtn, fitBtn), fileIn, msg);

  const setSite = (patch) => {
    const p = active().params;
    Object.assign(p.site, patch);
    p.station.overrides = {};
    msg.textContent = '';
    recompute();
  };
  sel.addEventListener('change', () => {
    if (sel.value === 'auto') setSite({ mode: 'auto', preset: '' });
    else if (SITE_PRESETS[sel.value]) setSite({ mode: 'polygon', preset: sel.value, polygon: clone(SITE_PRESETS[sel.value].polygon), holes: [] });
    else {
      setSite({ mode: 'polygon', preset: 'custom', polygon: result ? result.site.poly.map((q) => [Math.round(q[0]), Math.round(q[1])]) : clone(SITE_PRESETS.lshape.polygon) });
      box.open = true;
    }
  });
  const applyText = (text) => {
    try {
      const { poly, holes, info } = parseBoundary(text);
      setSite({ mode: 'polygon', preset: 'custom', polygon: poly, holes });
      msg.textContent = info;
    } catch (err) {
      msg.textContent = err.message;
    }
  };
  applyBtn.addEventListener('click', () => applyText(coords.value));
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files && fileIn.files[0];
    fileIn.value = '';
    if (!f) return;
    try {
      applyText(await f.text());
    } catch {
      msg.textContent = '파일을 읽지 못했습니다';
    }
  });
  fitBtn.addEventListener('click', () => {
    const p = active().params;
    let poly = (p.site.polygon || result.site.poly).map((q) => [q[0], q[1]]);
    let holes = (p.site.holes || []).map((hole) => hole.map((q) => [q[0], q[1]]));
    for (let k = 0; k < 4; k++) {
      const trial = clone(p);
      Object.assign(trial.site, { mode: 'polygon', polygon: poly, holes, capToTarget: false });
      const r = evaluate(trial, cache);
      const ratio = (r.totals.targetKwp * 1.03) / Math.max(1, r.totals.fitKwp);
      if (Math.abs(ratio - 1) < 0.012) break;
      const f = Math.sqrt(ratio);
      poly = poly.map(([x, y]) => [x * f, y * f]);
      holes = holes.map((hole) => hole.map(([x, y]) => [x * f, y * f]));
    }
    const minX = Math.min(...poly.map((q) => q[0]));
    const minY = Math.min(...poly.map((q) => q[1]));
    const shift = (ring) => ring.map(([x, y]) => [Math.round(x - minX), Math.round(y - minY)]);
    setSite({ mode: 'polygon', preset: 'custom', polygon: shift(poly), holes: holes.map(shift) });
  });

  return {
    el: h('div', { class: 'f-custom' }, h('label', { class: 'f f-wide', for: 'f-site-shape' }, h('span', { class: 'f-l', text: '부지 형상' }), h('span', { class: 'f-c' }, sel)), box),
    sync() {
      const p = active().params;
      const poly = p.site.mode === 'polygon';
      sel.value = !poly ? 'auto' : SITE_PRESETS[p.site.preset] ? p.site.preset : 'custom';
      box.hidden = !poly;
      if (poly && document.activeElement !== coords && p.site.polygon) coords.value = p.site.polygon.map((q) => `${Math.round(q[0] * 10) / 10}, ${Math.round(q[1] * 10) / 10}`).join('\n');
      if (poly && result && result.totals.fitKwp) fitBtn.title = `지금 부지 최대 ${num(result.totals.fitKwp / 1000, 1)} MWp`;
    },
  };
}

/** 배치도 가운데에 네모난 제외 구역을 하나 만든다(만든 뒤 끌어서 모양과 위치를 고친다) */
function addHole() {
  if (!result) return;
  const p = active().params;
  const bb = result.site.bbox;
  const [cx, cy] = map.world(map.canvas.clientWidth / 2, map.canvas.clientHeight / 2);
  const w = Math.max(30, (bb.maxX - bb.minX) * 0.08);
  const hgt = Math.max(30, (bb.maxY - bb.minY) * 0.1);
  const x = Math.min(bb.maxX - w - 10, Math.max(bb.minX + 10, cx - w / 2));
  const y = Math.min(bb.maxY - hgt - 10, Math.max(bb.minY + 10, cy - hgt / 2));
  const hole = [[x, y], [x + w, y], [x + w, y + hgt], [x, y + hgt]].map((q) => q.map(Math.round));
  const poly = p.site.mode === 'polygon';
  Object.assign(p.site, {
    mode: 'polygon',
    preset: poly ? p.site.preset : 'custom',
    polygon: poly && p.site.polygon ? p.site.polygon : result.site.poly.map((q) => [Math.round(q[0]), Math.round(q[1])]),
    holes: (poly ? p.site.holes || [] : []).concat([hole]),
  });
  p.station.overrides = {};
  recompute();
}

const ringArea = (ring) => ring.reduce((a, q, i) => a + q[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * q[1], 0) / 2;

/** 제외 구역: 있을 때만 몇 곳인지와 지우는 단추를 보여 준다(더하기는 배치도의 ‘부지 편집’에서) */
function siteHolesControl() {
  const text = h('span');
  const wrap = h(
    'div',
    { class: 'f-readout hole-row' },
    text,
    h('button', {
      type: 'button',
      class: 'btn small',
      text: '지우기',
      onClick: () => {
        active().params.site.holes = [];
        recompute();
      },
    }),
  );
  return {
    el: wrap,
    sync() {
      const p = active().params;
      const holes = p.site.mode === 'polygon' ? p.site.holes || [] : [];
      wrap.hidden = parcelMode(p) || !holes.length; // 필지로 나눈 배치에서는 제외 구역 대신 필지를 뺀다
      const area = result && result.site.holes ? result.site.holes.reduce((sum, hole) => sum + Math.abs(ringArea(hole)), 0) / 1e4 : 0;
      text.textContent = `제외 구역 ${holes.length}곳 · ${num(area, 2)} ha`;
    },
  };
}

/** 빠진 필지: 있을 때만 몇 곳인지와 되살리는 단추를 보여 준다(고르기는 배치도의 ‘필지 빼기’에서) */
function parcelSkipControl() {
  const text = h('span');
  const wrap = h('div', { class: 'f-readout hole-row' }, text, h('button', { type: 'button', class: 'btn small', id: 'parcel-clear', text: '모두 되살리기', onClick: () => toggleParcel(null) }));
  return {
    el: wrap,
    sync() {
      const n = parcelMode(active().params) && result && result.site.parcels ? result.site.skipped.length : 0;
      wrap.hidden = !n;
      text.textContent = `빠진 필지 ${num(n)}곳`;
    },
  };
}

/** 손으로 옮긴 수배전반이 있을 때만: 몇 곳인지와 되돌리는 단추 */
function stationOverridesControl() {
  const text = h('span');
  const wrap = h(
    'div',
    { class: 'f-readout hole-row' },
    text,
    h('button', {
      type: 'button',
      class: 'btn small',
      text: '자동 위치로',
      onClick: () => {
        active().params.station.overrides = {};
        recompute();
      },
    }),
  );
  return {
    el: wrap,
    sync() {
      const n = Object.keys(active().params.station.overrides || {}).length;
      wrap.hidden = !n;
      text.textContent = `옮긴 수배전반 ${n}곳`;
    },
  };
}

// ── 견적기와의 통신 ───────────────────────────────────────────────
// 밖에서 시험해 볼 수 있는 값(AI 제안): 인버터 위치 · 수배전반 · 선로 구성 · 전선 종류와 굵기
const TRIAL_PATH = /^(inverter\.placement|station\.(count|balanceTol)|mv\.(topology|feederMaxMva|substation\.preset)|cables\.(dcString|lv|dcMain|mv)\.(family|mode|size|minSize|maxSizes|vdLimit))$/;

/** 견적기가 색 같은 CSS 변수(--이름: 값)를 주면 그대로 써서 바깥 화면과 같은 차림이 된다 */
function hostTheme(msg) {
  if (!msg || !msg.vars || typeof msg.vars !== 'object') return;
  const root = document.documentElement;
  const next = {};
  for (const [name, value] of Object.entries(msg.vars)) {
    // 이름은 이 화면이 쓰는 변수 꼴만, 값은 색·길이·글꼴 이름에 쓰이는 글자만 받는다
    if (/^--[a-z][a-z0-9-]{0,30}$/.test(name) && typeof value === 'string' && value.length <= 120 && /^[#%(),.'"\w\s가-힣-]+$/.test(value)) next[name] = value.trim();
  }
  for (const name of Object.keys(host.vars || {})) if (!(name in next)) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(next)) root.style.setProperty(name, value);
  host.vars = next;
}

const handlers = {
  init(msg) {
    if (host.started) return;
    host.started = true;
    hostTheme(msg);
    host.design = msg.design || null;
    host.prices = 'prices' in msg ? msg.prices : undefined;
    try {
      restore(msg.state);
    } catch {
      state.scenarios = [];
    }
    const fresh = !state.scenarios.length;
    if (fresh) state.scenarios = seedScenarios();
    if (!state.scenarios.some((s) => s.id === state.activeId)) state.activeId = state.scenarios[0].id;
    if (msg.drawing) land.takePlan(msg.drawing); // 1.9.8 까지 견적기 쪽에 저장하던 도면
    applyHost(fresh);
    boot();
  },
  design(msg) {
    if (!host.started) return;
    hostTheme(msg);
    let freed = false;
    if (msg.design) {
      for (const sc of state.scenarios) if (releaseHostElec(sc.params, host.design, msg.design)) freed = true;
      host.design = msg.design;
    }
    if ('prices' in msg) host.prices = msg.prices;
    if (applyHost(false) || freed) recompute();
    else form.sync(); // 값은 그대로여도 이 화면에 둘 입력이 달라졌을 수 있다(바깥에서 주던 값을 더는 안 주는 경우)
  },
  editPlan({ action, id, name }) {
    if (host.started && active().id === id) editScenario(action, name);
  },
  switchPlan({ id }) {
    if (!host.started) return;
    if (state.scenarios.some((s) => s.id === id)) activate(id);
    else reportResult();
  },
  // 배치도 탭이 보이는 동안만 다른 안도 계산한다
  watch({ on }) {
    compare.on = !!on;
    compare.sent = '';
    comparePlans();
  },
  // 반영하려는데 용량이 달라 ‘도면에 맞추기’를 눌렀을 때
  askAdopt() {
    if (host.started) land.adopt();
  },
  // 바깥 창에 끌어다 놓은 도면 파일
  openDrawing(msg) {
    if (host.started && msg.bytes) land.openBytes(new Uint8Array(msg.bytes), String(msg.name || '도면'));
  },
  // 견적에 반영해 둔 안을 바뀐 설계 조건으로 다시 계산한다. ref 는 물은 쪽이 붙인 표시로, 그대로 돌려준다
  eval(msg) {
    if (!host.started) return;
    const reply = (id, out) => host.link.post('evaluated', { id, ask: String(msg.id || ''), ref: msg.ref === undefined ? null : msg.ref, export: out });
    if (msg.plan) {
      let out = null;
      try {
        out = withPlan(msg.plan, (r, plan) => ({ ...hostExport(r), plan }), host);
      } catch {
        /* 기존 반영분 유지 */
      }
      reply(msg.id, out);
      return;
    }
    const sc = state.scenarios.find((s) => s.id === msg.id) || (msg.name ? state.scenarios.find((s) => s.params.name === msg.name) : null);
    let out = null;
    try {
      if (sc) out = exportPlan(sc, evaluate(sc.params, {}));
    } catch {
      /* 계산하지 못한 안 */
    }
    reply(sc ? sc.id : '', out);
  },
  // 지금 안에서 몇 가지를 바꿔 본 결과. save 면 그대로 새 안으로 만든다
  trial(msg) {
    const reply = (body) => host.link.post('trial', { ref: msg.ref, ...body });
    if (!host.started) return;
    try {
      const sc = msg.id ? state.scenarios.find((s) => s.id === msg.id) : active();
      if (!sc) throw new Error('없는 배선안');
      const p = clone(sc.params);
      for (const [path, value] of Object.entries(msg.patch || {})) {
        if (!TRIAL_PATH.test(path)) throw new Error(`바꿀 수 없는 값: ${path}`);
        if (lockedHint(path)) throw new Error(lockedHint(path));
        change(p, path, value);
      }
      const r = evaluate(p, {});
      if (!r.devices.length) throw new Error('배치할 수 없는 조건');
      const name = msg.name || copyPlanName(sc.params.name);
      p.name = name;
      const out = { base: sc.id, baseName: sc.params.name, name, notes: r.warnings.map((w) => w.text), export: { ...hostExport(r), name } };
      if (msg.save) out.id = addScenarioFrom(r.params, name).id;
      reply(out);
    } catch (e) {
      reply({ error: e.message });
    }
  },
};

// ── 시작 ──────────────────────────────────────────────────────────
function boot() {
  mount();
  map = new MapView(el.mapBox, {
    select,
    moveStation(id, x, y) {
      active().params.station.overrides[id] = [Math.round(x), Math.round(y)];
      recompute();
    },
    moveSub(x, y) {
      active().params.mv.substation = { preset: 'custom', x: Math.round(x), y: Math.round(y) };
      recompute();
    },
    editSite(poly, holes, end) {
      const p = active().params;
      Object.assign(p.site, { mode: 'polygon', preset: 'custom', polygon: poly, holes });
      p.station.overrides = {};
      if (end || (result && result.ms < 90)) recompute();
    },
    toggleParcel,
  });
  map.setLayers(state.layers);
  form = buildForm(el.params, SECTIONS, {
    params: () => active().params,
    result: () => result,
    set: setParam,
    custom: land.customs({ siteShape: siteShapeControl, siteHoles: siteHolesControl, parcelSkip: parcelSkipControl, stationOverrides: stationOverridesControl }),
    hidden: hostSets,
    locked: lockedHint,
    isOpen: (id) => !!state.open[id],
    setOpen: (id, open) => {
      if (!!state.open[id] === !!open) return;
      state.open[id] = open;
      persist();
    },
  });
  renderTools();
  recompute();
  land.afterBoot(el.params);
  // 배치도의 이름은 캔버스에 그린 글자라, 글꼴이 늦게 들어오면 다시 그린다
  if (document.fonts) {
    document.fonts.ready.then(() => map.draw());
    document.fonts.addEventListener('loadingdone', () => map.draw());
  }
  new MutationObserver(() => map.refreshTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  // 저장은 조금 모아서 하므로, 창을 닫거나 가릴 때는 밀린 저장을 바로 끝낸다
  window.addEventListener('pagehide', () => persist.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) persist.flush();
  });
}

const land = setupLand({
  state,
  host,
  sections: SECTIONS,
  active,
  recompute,
  persist,
  forget: () => done.clear(),
  renderTools,
  result: () => result,
  map: () => map,
  form: () => form,
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'F1' || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  host.link.post('manual');
});

host.link = connectHost(handlers);
host.link.post('ready', { catalog: hostCatalog() });

// 자동 점검에서 쓴다
window.__pv = {
  state,
  host,
  land,
  toDxf: (full) => toDxf(result, full),
  get map() {
    return map;
  },
  get result() {
    return result;
  },
};
