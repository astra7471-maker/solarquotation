/* ───────────── ② 배치 · 전선 ─────────────
   배치와 전선 경로를 계산하는 화면(wiring/index.html)을 ‘배치도’ 탭 안에 띄우고, 고른 배선안의 전선 물량을 견적의 케이블 행과 물량 변수로 옮긴다.
   오른쪽 칸에는 지금 보는 안을 반영했을 때의 전선 물량과 금액을 견적과 같은 단가로 적는다.
   두 화면이 주고받는 메시지는 planner/src/ui/embed.js 에 적어 두었다. */
const Wire = { frame: null, ready: false, failed: false, bg: false, watch: false, timer: 0, syncTimer: 0, noSync: '', projId: '', sentKey: '',
  priceKey: '', prices: null, catalog: [], last: null, lastId: '', plans: [], savedJson: null, drop: null, asks: new Map(), askNo: 0 };

/* 배치 화면의 케이블 계열 → 견적기 선종·재질과 공식 단가 계열('' 이면 견적기 공식 없음) */
const WIRE_FAMILY = {
  'pv-cu': { type: 'H1Z2Z2-K', mat: 'Cu', build: 'solar' },
  'dc-fcv-cu': { type: 'F-CV', mat: 'Cu', build: 'lv' },
  'lv-cu': { type: 'TFR-CV', mat: 'Cu', build: 'lv' },
  'lv-al': { type: 'TFR-CV', mat: 'Al', build: 'lv' },
  'mv-cu': { type: 'CNCV-W', mat: 'Cu', build: 'mv' },
  'mv-al': { type: 'TR-CNCE-W', mat: 'Al', build: 'mv' },
};
const WIRE_NAMES = { dcString: 'DC 케이블 (공급·포설)', dcMain: 'DC 간선 케이블', lv: 'AC 저압 케이블', mv: 'MV 케이블' };
const WIRE_CLASSES = ['dclv', 'aclv', 'acmv'];

// 과거 기본안의 표시만 바꾼다. 저장 이름은 견적 반영안과 기존 파일 대조에 필요하다.
function wireLabel(name) {
  const title = String(name || '');
  return /^(?:예시|배선안) (A · 도로변 인버터|B · 어레이 내부 인버터|C · 인버터 위치 비용 최적)$/.test(title) ? title.split(' ')[1] + '안' : title;
}
function wireOn(d) { return d && d.wire && d.wire.on ? d.wire : null; }
function wireRow(it) { return !!(it && it.cable && it.cable.wire); }   // 배선안이 만든 케이블 행
/* 내보내는 산출근거. 배선안을 반영해 두면 트렌치 길이는 배치에서 오므로 기본 문구를 그렇게 바꿔 적는다 */
function itemBasis(it) {
  const w = wireOn(S.P.design), auto = it.q == null || it.q === '';
  return w && w.trenchM >= 0 && auto && it.f === 'trenchM' && it.basis === '설비용량 × MW당 길이' ? '배선 계획' : it.basis || '';
}
function wireFreeItems(items) {
  return (items || []).filter(it => !wireRow(it)).map(it => {
    if (!it.wireOff) return it;
    const o = Object.assign({}, it, { on: true }); delete o.wireOff; return o;
  });
}
function wireWhen(at) {
  const t = new Date(+at || 0), z = n => String(n).padStart(2, '0');
  return isFinite(t.getTime()) && +at ? (t.getMonth() + 1) + '월 ' + t.getDate() + '일 ' + z(t.getHours()) + ':' + z(t.getMinutes()) : '';
}

/* 수배전반 수를 처음 잡을 때 쓰는 스테이션 용량. 안을 반영해 두었으면 입력값이 그 안의 1기 용량으로 바뀌어 있으므로
   반영하기 전 값을 넘긴다(반영한 뒤에 직접 고쳤으면 고친 값) */
function wireSeedMva(d) {
  const k = d.inv === 'central' ? 'mvaC' : 'mvaS', w = wireOn(d);
  return w && w.mvaKey === k && w.prevMva != null && +d[k] === +w.mva ? +w.prevMva : +d[k];
}
/* 배치 화면과 함께 쓰는 설계 조건. 견적기가 정하고 배치 화면에는 입력이 없다 */
function wireDesign(d = S.P.design, V = S.R.V) {
  const str = d.inv !== 'central';
  // 끝의 equipElec: 고른(또는 직접 적은) 모듈·인버터의 전기 사양. 적어 둔 것만 넘기므로, 적지 않은 견적은 넘기는 값이 전과 같다
  return Object.assign({
    // 나눈 단지는 발전소마다 내림한 뒤의 실제 모듈 용량을 넘긴다(스트링 수가 견적과 같아지도록)
    strings: V.strings, dcMWp: V.plants ? V.dcMWp : +d.dcMWp, moduleW: +d.modW, moduleL: +d.modL, moduleWd: +d.modWd,
    modulesPerString: Math.max(1, Math.round(+d.modPerStr || 26)), modulesPerTable: +d.tblFixed,
    inverterType: str ? 'string' : 'central', inverterKw: V.invKW, dcAcRatio: 1,
    combinerStrings: Math.max(1, Math.round(+d.strPerCB || 24)),
    gcr: gcrOf(d),                            // 지면피복률: 행 간격이 여기서 정해져 부지면적 식과 같은 땅에 깔린다
    tilt: tiltSpec(d).tilt,                   // 모듈 경사각: 구조물의 투영 폭
    inverters: str ? V.inverters : 0,         // 스트링 인버터 대수: 원가 내역의 인버터 수와 같은 대수로 묶는다
    plants: V.plants, ...(d.plantBy === 'custom' ? { sections: plantBlocks(d) } : {}),
    slack: wireSlack(d),                      // 케이블 여장률: 경로 길이에 곱하는 값
    stationMva: wireSeedMva(d),               // 처음 만들 때(또는 한 발전소로 되돌릴 때) 수배전반 수를 잡는 데만 쓴다
  }, equipElec(d, V.invKW));
}
/* 케이블 여장률(%) → 경로 길이에 곱하는 값. 0~50% */
function wireSlack(d) { const v = d.cableSlack === '' || d.cableSlack == null ? 5 : +d.cableSlack; return 1 + Math.min(50, Math.max(0, isFinite(v) ? v : 5)) / 100; }
/* 반영한 안이 지금 설계 조건의 것인지 견주는 열쇠. 1.9.8 까지의 열쇠와 같은 모양이라 예전에 반영해 둔 견적이 까닭 없이 다시 계산되지 않는다 */
function wireDesignKey(P = S.P) {
  const o = wireDesign(P.design, derive(P.design));
  delete o.strings; if (!o.sections) delete o.stationMva;
  return JSON.stringify(o);
}
/* 다른 판이 열쇠에 넣던 값을 뺀다 */
function wireKeyNow(w) {
  if (!w || typeof w.key !== 'string' || !w.key) return w;
  try {
    const o = JSON.parse(w.key);
    for (const k of ['strings', 'protection', 'drawing']) delete o[k];
    return Object.assign({}, w, { key: JSON.stringify(o) });
  } catch (e) { return w; }
}
function wireStale() { const w = wireOn(S.P.design); return !!w && w.key !== wireDesignKey(); }
function wireSameParams(a, b) {   // 속성 순서만 다른 안은 같은 안으로 본다
  const text = p => JSON.stringify(p, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(n => [n, v[n]])) : v);
  return text(a) === text(b);
}
function wireFp(x) {
  return JSON.stringify([x.name, x.counts.stations, x.counts.feeders, Math.round(x.trench.totalM), x.mv.kv,
    x.cables.map(c => [c.cat, c.family, c.size, c.parallel, Math.round(c.conductorM)])]);
}
/* 필지(경지정리 구획)로 나눈 배치이면 필지 수, 아니면 0 */
function wireParcels(x) { return x && x.site && +x.site.parcels > 0 ? Math.round(+x.site.parcels) : 0; }
function wireExportOk(x) { return !!(x && x.v === 1 && x.counts && x.trench && x.mv && Array.isArray(x.cables)); }
/* 견적에 옮길 만한 물량인지(전선과 수배전반이 있다) */
function wireFull(x) { return wireExportOk(x) && x.cables.length > 0 && +x.counts.stations > 0; }
/* 받은 물량이 지금 설계 조건으로 계산한 것인지(배치 화면이 다시 계산하는 사이에 온 옛 답을 걸러 낸다) */
function wireFits(x) {
  const d = S.P.design, V = S.R.V, str = d.inv !== 'central';
  if (d.plantBy === 'custom' && blockIssue(d, plantBlocks(d))) return false;
  if (JSON.stringify(x?.station?.sections || null) !== JSON.stringify(plantBlocks(d))) return false;
  if (!x || !x.capacity || !x.inverter) return true;   // 견줄 값이 없으면 막지 않는다
  const mw = +wireDesign().dcMWp || 0;
  if (mw >= 0.5 && mw <= 500 && Math.abs((+x.capacity.targetKwp || 0) - mw * 1000) > 0.51) return false;   // 배치 화면이 받는 범위(0.5~500 MW) 안에서만 견준다
  if (x.counts.strings !== V.strings) return false;
  if (((x.station && +x.station.plants) || 0) !== (V.plants <= 400 ? V.plants : 400)) return false;   // 발전소로 나눈 수
  if ((x.inverter.type === 'central') === str) return false;
  if (str && Math.abs((+x.inverter.ratedKw || 0) - V.invKW) > 0.01) return false;
  if (str && +x.counts.inverters !== V.inverters && +x.counts.strings >= V.inverters) return false;
  return true;
}

/* 지금 설계 조건으로 계산했는데 부지가 모자라(또는 도면이라) 스트링 수가 설계와 다른가 */
function wireShort(x) {
  return !!(x && x.capacity) && Math.abs((+x.capacity.targetKwp || 0) - (+wireDesign().dcMWp || 0) * 1000) <= 0.51 && x.counts.strings !== S.R.V.strings;
}
/* 배치한 양이 설계 조건과 다르면 그 차이를 적은 글, 같으면 ''. 다를 때는 원가를 견주지 않는다(용량이 다른 두 값이 섞인다) */
function wireGap(x) {
  const D = x && x.site && x.site.drawing;
  if (D) return D.capOff ? `도면 ${fmt(D.kwp / 1000, 2)} / 설계 ${fmt(S.R.V.dcMWp, 2)} MWp` : '';
  return wireShort(x) ? `배치 ${fmt(x.counts.strings)} / 설계 ${fmt(S.R.V.strings)}스트링` : '';
}

/* 케이블 단가 설정(예상·목표·판매처)에 따른 m당 단가 — cableItemQuote 와 같은 규칙 */
function cableRunOf(p) {
  const cfg = cableCfg();
  if (cfg.pick === 'target') return { run: p.target, how: '목표' };
  const sel = CABLE_SELLERS.find(x => x[0] === cfg.seller);
  if (sel && sel[2]) { const b = p.bySeller.find(x => x.ch === sel[2][0] && x.mk === sel[2][1]); if (b) return { run: b.price, how: sel[1] }; }
  return { run: p.price, how: '예상' };
}
/* 배치가 정하는 물량(트렌치 m · 피더 회선)이 1 늘 때 직접 원가가 느는 값(원). 배치 화면이 자리와 회선을 견적의 단가로 고르게 한다.
   수량을 직접 적은 행은 배치가 바뀌어도 그대로이므로 세지 않는다. step: 올림이 든 산식도 고르게 재도록 한 번에 늘려 보는 양 */
function wireRate(keys, step) {
  const V = S.R.V, more = Object.assign({}, V);
  keys.forEach(k => { more[k] += step; });
  return Math.max(0, Math.round(S.P.items.reduce((a, it) => {
    if (!it.on || it.cable || (it.q != null && it.q !== '')) return a;
    try { return a + (autoQty(it, more) - autoQty(it, V)) * (+it.p || 0) / step; } catch (e) { return a; }
  }, 0)));
}
/* 견적기의 케이블 단가 공식으로 배치 화면의 계열·굵기별 단심 1m 단가표를 만든다.
   p 는 단가, cu·al 은 그 가운데 동·알루미늄 시세에 비례하는 부분. */
function wirePrices() {
  const month = cableMonth(), m = cableMarketOf(month), cfg = cableCfg();
  const trench = wireRate(['trenchM'], 1e4), feeder = wireRate(['feeders', 'mvPanels'], 10);
  const key = m && Wire.catalog.length ? [month, cfg.pick, cfg.seller, m.Cu, m.Al, m.FX, Wire.catalog.length, trench, feeder].join('|') : '';
  if (!key) { Wire.priceKey = ''; Wire.prices = null; return null; }
  if (key === Wire.priceKey) return Wire.prices;
  const K = CABLE_K, items = {};
  let how = '예상';
  Wire.catalog.forEach(f => {
    const map = WIRE_FAMILY[f.id]; if (!map || !map.build) return;
    const al = map.mat === 'Al';
    (f.sizes || []).forEach(area => {
      area = +area; if (!(area > 0)) return;
      const p = cablePriceSet({ family: map.build, type: map.type, al, cores: 1, area }, month);
      if (!p || !(p.price > 0)) return;
      const r = cableRunOf(p); how = r.how;
      const cond = area * (al ? K.densityAl : K.densityCu) * 1e-3 * wonPerKg(m, al);
      const neut = map.build === 'mv' ? (al ? K.neutralAl : K.neutralCu) * area * K.densityCu * 1e-3 * wonPerKg(m, false) : 0;
      const k = cond + neut > 0 ? p.metalWon / (cond + neut) * (r.run / p.price) : 0;
      items[f.id + '|' + area] = { p: Math.round(r.run), cu: Math.round((al ? neut : cond + neut) * k), al: Math.round((al ? cond : 0) * k) };
    });
  });
  Wire.priceKey = key;
  Wire.prices = Object.keys(items).length ? { cu0: wonPerKg(m, false), al0: wonPerKg(m, true), label: month.slice(0, 7) + ' 시세 · ' + how, trench, feeder, items } : null;
  return Wire.prices;
}

/* ── 틀: 탭 밖에 두고 보였다 숨겼다 한다 ──
   탭을 열지 않았는데 다시 계산할 일이 생기면(wireSync) 화면 밖에 둔 채로 불러온다(bg). */
function wireShow(on) {
  const box = $('#wireBox'), side = $('#wireSide');
  box.parentElement.classList.toggle('wire-main', !!on);
  side.hidden = !on;
  if (on) {
    Wire.bg = false; box.classList.remove('bg');
    if (!Wire.frame || Wire.projId !== S.P.id) wireLoad(false);
  }
  box.hidden = !on && !Wire.bg;
  if (Wire.watch !== !!on) { Wire.watch = !!on; wirePost('watch', { on: Wire.watch }); }
  if (on) wirePaint();
}
function wireLoad(bg) {
  const box = $('#wireBox');
  wireAsksOff('배치 화면 다시 여는 중');
  Object.assign(Wire, { ready: false, failed: false, bg: !!bg, projId: S.P.id, sentKey: '', last: null, lastId: '', plans: [], savedJson: null });
  box.classList.toggle('bg', !!bg); box.hidden = false;
  box.textContent = '';
  const f = document.createElement('iframe');
  f.title = '배치도'; f.src = 'wiring/index.html?embed=1';
  box.appendChild(f);
  Wire.frame = f;
  // 한동안 답이 없으면 화면 파일이 없는 것으로 보고 알려 준다
  clearTimeout(Wire.timer);
  Wire.timer = setTimeout(() => {
    if (Wire.frame !== f || Wire.ready) return;
    Wire.failed = true;
    wireAsksOff('배치 화면을 열지 못했습니다');
    if (S.tab === 'wiring' || S.tab === 'elec') renderPanel();
  }, 8000);
}

/* 배치 화면이 견적기와 같은 차림으로 보이게 지금 색을 넘긴다: 배치 화면의 변수 ← 견적기의 변수 */
const WIRE_VARS = { '--surface': '--surface', '--surface-2': '--surface-2', '--inset': '--sunken', '--ink': '--ink', '--ink-2': '--ink-2', '--ink-3': '--ink-3',
  '--line': '--line', '--line-2': '--line-2', '--accent': '--accent', '--on-accent': '--accent-ink', '--crit': '--bad', '--warn': '--warn', '--r': '--r', '--r-sm': '--r-sm' };
function wireVars() {
  const out = {};
  try {
    const cs = getComputedStyle(document.documentElement);
    Object.keys(WIRE_VARS).forEach(k => { const v = cs.getPropertyValue(WIRE_VARS[k]).trim(); if (v) out[k] = v; });
  } catch (e) { /* 무시 */ }
  return out;
}

function wirePost(type, body, transfer) {
  if (!Wire.ready || Wire.projId !== S.P.id || !Wire.frame || !Wire.frame.contentWindow) return false;
  Wire.frame.contentWindow.postMessage(Object.assign({ pvcp: 1, type }, body), '*', transfer || []);
  return true;
}
function wireSend(kind) {
  if (!Wire.ready || Wire.projId !== S.P.id) return;
  const design = wireDesign(), prices = wirePrices(), vars = wireVars();
  design.dcMWpSet = +S.P.design.dcMWp;   // 설비용량 칸에 적힌 값(‘설계 조건을 도면에 맞추기’가 견준다 · 반영 여부를 가리는 열쇠에는 들지 않는다)
  const key = JSON.stringify(design) + '|' + Wire.priceKey + '|' + JSON.stringify(vars);
  if (kind !== 'init' && key === Wire.sentKey) return;
  Wire.sentKey = key;
  const body = { design, prices, vars };
  if (kind !== 'init') { wirePost('design', body); return; }
  body.state = (S.P.wiring && S.P.wiring.state) || null;
  body.drawing = wirePlanOf(S.P);
  wirePost('init', body);
  if (Wire.watch) wirePost('watch', { on: true });
}
/* 배치 화면에 묻고 답을 기다린다(51-exchange.js 가 쓴다) */
function wireAsk(type, body) {
  return new Promise((done, fail) => {
    const ref = 'ask' + (++Wire.askNo);
    const timer = setTimeout(() => wireAnswer({ ref, error: '배치 화면 응답 없음' }), 45000);
    Wire.asks.set(ref, m => { clearTimeout(timer); if (m.error) fail(new Error(m.error)); else done(m); });
    if (!wirePost(type, Object.assign({}, body, { ref }))) wireAnswer({ ref, error: '배치 화면 준비 전' });
  });
}
function wireAnswer(m) { const f = Wire.asks.get(m.ref); if (f) { Wire.asks.delete(m.ref); f(m); } }
function wireAsksOff(why) { Array.from(Wire.asks.keys()).forEach(ref => wireAnswer({ ref, error: why })); }

const WIRE_ON = {
  manual: () => pvManual(),
  adopt: m => wireAdopt(m),                                   // 설계 조건을 도면에 맞추기(20-drawing.js)
  save: m => saveFile(String(m.name || '배치도.dxf'), String(m.text || ''), String(m.mime || 'application/dxf')),
  trial: m => wireAnswer(m),
  ready(m) {
    Wire.catalog = Array.isArray(m.catalog) ? m.catalog.filter(f => f && typeof f.id === 'string' && Array.isArray(f.sizes)) : [];
    Wire.ready = true; Wire.failed = false; Wire.priceKey = '';
    wireSend('init');
    wireSyncSoon();
  },
  state(m) {
    if (!m.state || typeof m.state !== 'object' || !Array.isArray(m.state.scenarios)) return;
    const json = JSON.stringify(m.state), first = Wire.savedJson === null;
    if (json === Wire.savedJson) return;
    Wire.savedJson = json;
    if (!S.P.wiring) S.P.wiring = { state: null };
    S.P.wiring.state = m.state;
    if (S.P.wiring.drawing && m.state.drawings && Object.keys(m.state.drawings).length) delete S.P.wiring.drawing;   // 견적기가 저장한 도면 배치는 이제 state 안에 있다
    if (first) return;   // 탭을 열기만 해서 온 첫 상태는 저장을 일으키지 않는다
    S.P.updatedAt = Date.now(); if (S.P.sample) S.P.sample = false; S.edited = true;
    Store.schedule(S.P);
  },
  result(m) {
    if (!wireExportOk(m.export)) return;
    Wire.last = m.export; Wire.lastId = String(m.id || '');
    if (S.tab === 'wiring') wirePaint();
    if (Wire.drop) setTimeout(wireDropSend, 0);   // 첫 계산을 마쳤다: 기다리던 도면을 넘긴다
  },
  plans(m) {
    Wire.plans = (Array.isArray(m.list) ? m.list : []).filter(q => q && q.id);
    if (S.tab === 'wiring') wirePaint();
  },
  evaluated(m) {
    if (Wire.asks.has(m.ref)) { wireAnswer(m); return; }
    // 반영해 둔 안을 바뀐 설계 조건으로 다시 계산한 답
    const key = wireDesignKey(), x = m.export;
    if (!wireStale() || m.ref !== key) return;   // 그사이 설계 조건이 또 바뀌었으면 다음 답을 기다린다
    if (!wireFull(x) || !wireFits(x)) {
      Wire.noSync = S.P.id + '|' + key;   // 그 안이 없어졌거나 계산하지 못했다: 손으로 다시 반영하게 알린다
      if (S.tab === 'wiring') wirePaint(); else if (S.tab === 'elec') renderPanel();
      return;
    }
    wireAutoApply(x, String(m.id || ''));
  },
};
window.addEventListener('message', e => {
  if (!Wire.frame || e.source !== Wire.frame.contentWindow) return;
  const m = e.data;
  if (!m || m.pvcp !== 1 || !S.P || Wire.projId !== S.P.id) return;
  if (Object.prototype.hasOwnProperty.call(WIRE_ON, m.type)) WIRE_ON[m.type](m);
});
/* 설계 조건이나 케이블 단가 설정이 바뀌면 배치 화면에도 알린다 */
function paintWiring() { wireSend('design'); wireSyncSoon(); }

/* ── 설계 조건이 바뀌면 반영해 둔 안을 다시 계산해 자동으로 다시 반영한다 ──
   (다시 계산한 답이 오기 전까지는 계산 엔진이 용량에 비례해 환산한 값을 쓴다) */
function wireStuck() { return wireStale() && (Wire.noSync === S.P.id + '|' + wireDesignKey() || (Wire.failed && Wire.projId === S.P.id)); }
function wireSyncSoon() {
  clearTimeout(Wire.syncTimer); Wire.syncTimer = 0;
  if (!wireStale() || wireStuck()) return;
  Wire.syncTimer = setTimeout(wireSync, 700);   // 값을 고치는 동안에는 기다렸다가 한 번만
}
function wireSync() {
  Wire.syncTimer = 0;
  if (!S.P || !wireStale() || wireStuck()) return;
  if (!Wire.frame || Wire.projId !== S.P.id) { wireLoad(S.tab !== 'wiring'); return; }   // 준비되면(ready) 다시 온다
  if (!Wire.ready) return;
  wireSend('design');
  const w = wireOn(S.P.design);
  wirePost('eval', { id: String(w.id || ''), name: w.name, plan: w.plan, ref: wireDesignKey() });
}
function wireAutoApply(x, id) {
  const h = Hist.p, pending = !!(h && h.timer), was = Hist.quiet;
  Hist.quiet = true;
  try {
    wireReapply(S.P, x, id);
    recompute();
    S.P.updatedAt = Date.now(); if (S.P.sample) S.P.sample = false; S.edited = true;
    Store.schedule(S.P);
  } finally { Hist.quiet = was; }
  // 실행 취소 이력에서는 설계 조건을 고친 단계에 함께 묶는다(되돌리면 고치기 전으로 가고, 다시 반영과 다투지 않는다)
  if (h && !pending && h.pid === S.P.id) h.base = histSnap('p');
  if (S.tab === 'design') paint(); else if (S.tab === 'wiring') { paint(); wirePaint(); } else renderPanel();
  // ‘되돌리기’가 붙은 알림이 떠 있으면 덮지 않고 그 뒤에 이어 적는다(도면·모듈을 바꾼 바로 뒤에 되돌릴 수 있게)
  const act = $('.toast:not([hidden]) .toast-act');
  if (act) act.previousElementSibling.textContent += ' · 배선안 재계산';
  else toast(`${wireLabel(S.P.design.wire.name)} 재계산`);
}

/* 떨어진 구역에 맞춰 나눠 수배전반 크기가 서로 다른 안인가. 그런 안은 스테이션 1기 용량을 평균으로 잡는다:
   원가를 ‘기수 × 1기 용량’으로 셈하므로, 가장 큰 곳에 맞추면 작은 스테이션까지 그 용량으로 세게 된다 */
function wireUneven(x) { return !!(x && x.station && x.station.apart) && +x.counts.stations > 1; }
/* 지금 쓰는 스테이션 용량이 그런 안을 반영한 평균값인가(반영한 뒤에 직접 고쳤으면 아니다) */
function wireAvgMva(d) { const w = wireOn(d); return !!(w && w.avg && +d[w.mvaKey] === +w.mva); }

/* ── 안을 반영했을 때의 견적 ── */
function wireCopy() { return Object.assign({}, S.P, { items: clone(S.P.items), design: clone(S.P.design) }); }
/* 안 x 를 반영한 견적 사본 P 와 그 계산 R */
function wireTry(x, id) {
  const P = wireCopy();
  wireReapply(P, x, id);
  return { P, R: compute(P) };
}
/* 전선 물량과 금액: 규격마다 가닥 길이 · m 단가 · 전선값, 그리고 포설비 · 접속재 · 트렌치 */
function wireBill({ P, R }) {
  const out = { rows: [], km: 0, wire: 0, lay: 0, acc: 0, trench: 0, trenchKm: R.V.trenchM / 1000, cost: R.cost };
  P.items.forEach(it => {
    const r = R.rows[it.id]; if (!it.on || !r) return;
    if (wireRow(it)) {
      const c = it.cable, runs = Math.max(1, +(/×\s*(\d+)\s*$/.exec(c.size) || [])[1] || 1), p = +it.p || 0;
      const lay = p > 0 ? Math.min(1, (+c.lay || 0) / p) : 0, km = r.qty * runs / 1000;   // lay: 단가에서 포설비가 차지하는 몫
      const row = { cat: String(c.wk || '').split('|')[0], name: [c.type, c.mat, c.size.replace(/^1C\s*/, '').replace(/\s*×\s*\d+\s*$/, '')].join(' '), km, unit: p * (1 - lay) / runs, amt: r.amt * (1 - lay),
        tip: `${it.name} ${c.size} · ${fmt(r.qty)} m × ${fmtUnitPrice(p)}원` };
      out.rows.push(row);
      out.km += km; out.wire += row.amt; out.lay += r.amt * lay;
    } else if (it.acc && WIRE_CLASSES.includes(it.acc.cls || 'aclv')) out.acc += r.amt;
    else if (!it.cable && /\btrenchM\b/.test(String(it.f || ''))) out.trench += r.amt;
  });
  out.all = out.wire + out.lay + out.acc + out.trench;
  return out;
}

/* ── 화면 ── */
function renderWiring() {
  return `<div class="wire-bar"><div class="wire-plans" id="wirePlans"></div><p class="wire-state" id="wireInfo" role="status"></p>
    <label class="wire-slack" title="경로 길이에 더하는 여유 · 모든 전선 · 단말 처리 별도">케이블 여장률 ${unitInp('design.cableSlack', '%', 1)}</label>
    <div class="wire-acts" id="wireActs"></div></div>`;
}
/* 배치 화면의 새 결과나 조건이 왔을 때 위 띠와 오른쪽 칸을 다시 쓴다(입력하는 중인 칸은 그대로 둔다) */
function wirePaint() {
  const bar = $('#wirePlans'), side = $('#wireSide'); if (!bar) return;
  const x = Wire.projId === S.P.id ? Wire.last : null, fit = x && wireFull(x), now = fit ? wireTry(x, Wire.lastId) : null;
  const a = document.activeElement, focus = a && a.matches('[data-wire-choice]');
  if (!$('#scn-rename')) {
    bar.innerHTML = wirePlanTabs();
    if (focus) $('#scenarios [aria-selected=true]')?.focus({ preventScroll: true });
    wireVisiblePlan();
  }
  const w = wireOn(S.P.design), [text, warn, tip] = wireStateOf(), diff = now ? now.R.cost - S.R.cost : 0;
  const same = !!(w && x) && !wireStale() && wireIsApplied(x) && Math.abs(diff) < 1, gap = fit ? wireGap(x) : '';
  $('#wireInfo').className = 'wire-state' + (warn ? ' warn' : '');
  $('#wireInfo').title = tip || '';
  $('#wireInfo').innerHTML = `<span>${text}</span>` + (gap ? `<span class="wire-short">${gap}</span>` : now ? `<span class="wire-diff" title="직접 원가: 지금 견적 → 이 안을 반영한 견적">직접 원가 ${same || Math.abs(diff) < 5e5 ? `<b>${fmtFixed(now.R.cost / 1e8, 2)}억원</b>`
    : `${fmtFixed(S.R.cost / 1e8, 2)} → <b>${fmtFixed(now.R.cost / 1e8, 2)}억원</b> <i class="${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '+' : '−'}${fmtFixed(Math.abs(diff) / 1e8, 2)}</i>`}</span>` : '');
  $('#wireActs').innerHTML = (w ? '<button type="button" class="btn" data-act="wireClear">반영 해제</button>' : '') +
    `<button type="button" class="btn primary" data-act="wireApply" ${fit && !same ? '' : 'disabled'}>${same ? '견적 반영됨' : '견적에 반영'}</button>`;
  side.innerHTML = now ? wireSideHtml(x, wireBill(now)) : `<p class="wire-wait">${Wire.failed ? '배치 화면 파일을 찾지 못했습니다' : x ? '배치할 수 없는 조건' : '계산 중'}</p>`;
}
function wireSideHtml(x, b) {
  const eok = v => fmtFixed(v / 1e8, 2), km = v => fmtFixed(v, v < 10 ? 2 : 1);
  const central = x.inverter.type === 'central', np = wireParcels(x), gap = wireGap(x), mw = +x.capacity.dcKwp / 1000;
  const tile = (k, v, u, tip) => `<div${tip ? ` title="${esc(tip)}"` : ''}><dt>${k}</dt><dd>${v}<small>${u}</small></dd></div>`;
  const body = [['dcString', 'DC 스트링'], ['dcMain', 'DC 간선'], ['lv', '저압 AC'], ['mv', '22.9kV']].map(([cat, label]) => {
    const rows = b.rows.filter(r => r.cat === cat); if (!rows.length) return '';
    const sum = k => rows.reduce((a, r) => a + r[k], 0);
    return `<tr class="g"><th scope="rowgroup">${label}</th><td class="n">${km(sum('km'))}</td><td></td><td class="n">${eok(sum('amt'))}</td></tr>` +
      rows.map(r => `<tr title="${esc(r.tip)}"><td>${esc(r.name)}</td><td class="n">${km(r.km)}</td><td class="n">${fmt(r.unit)}</td><td class="n">${eok(r.amt)}</td></tr>`).join('');
  }).join('');
  const line = (k, v, amt, cls) => `<tr${cls ? ` class="${cls}"` : ''}><td>${k}</td><td class="n">${v}</td><td></td><td class="n">${amt}</td></tr>`;
  return `<dl class="wire-tiles">${[
      central ? tile('접속반', fmt(x.counts.combiners), '면') : tile('인버터', fmt(x.counts.inverters), '대'),
      tile('수배전반', fmt(x.counts.stations), '대'), tile('피더', fmt(x.counts.feeders), '회선'),
      tile('부지', fmtFixed(+x.site.areaM2 / 1e4, 1), 'ha', np ? `필지 ${fmt(np)}곳` : '어레이 · 도로 · 이격'),
    ].join('')}</dl>
    <table class="wire-tbl"><caption>전선 물량 · 금액</caption>
      <thead><tr><th>규격</th><th class="n" title="가닥 길이 합 · 교류는 3가닥">길이 km</th><th class="n">원/m</th><th class="n">억원</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot>${line('전선값', km(b.km), eok(b.wire), 'sum')}${line('포설비', '', eok(b.lay))}${gap ? '' : line('접속재', '', eok(b.acc))}${line('트렌치', km(b.trenchKm), eok(b.trench))}
        <tr class="sum all"><td>합계</td><td class="n" colspan="2">${mw > 0 ? fmtFixed((b.all - (gap ? b.acc : 0)) / 1e8 / mw, 2) + '억원/MWp' : ''}</td><td class="n">${eok(b.all - (gap ? b.acc : 0))}</td></tr></tfoot></table>
    ${wirePlansHtml(b, !gap)}`;
}
/* 배선안 비교: 안마다 같은 견적에 반영했을 때의 전선과 원가 */
function wirePlansHtml(now, cost) {
  if (Wire.plans.length < 2) return '';
  const body = Wire.plans.map(q => {
    const cur = q.id === Wire.lastId, b = cur ? now : q.export && wireFull(q.export) ? wireBill(wireTry(q.export, q.id)) : null;
    const cell = (v, dec) => `<td class="n">${b ? fmtFixed(v, dec) : q.wait ? '…' : '–'}</td>`;
    return `<tr class="pick" data-wire-choice="${esc(q.id)}" ${cur ? 'aria-current="true"' : ''}><td>${esc(wireLabel(q.name))}</td>${cell(b && b.km, 1)}${cell(b && b.wire / 1e8, 2)}${cell(b && b.trenchKm, 1)}${cost ? cell(b && b.cost / 1e8, 2) : ''}</tr>`;
  }).join('');
  return `<table class="wire-tbl wire-cmp"><caption>배선안 비교</caption>
    <thead><tr><th>안</th><th class="n">전선 km</th><th class="n">전선값 억</th><th class="n">트렌치 km</th>${cost ? '<th class="n">직접 원가 억</th>' : ''}</tr></thead><tbody>${body}</tbody></table>`;
}
/* 지금 보는 안이 견적에 반영해 둔 그 안인지(조건까지 같은지) */
function wireIsApplied(x) {
  const w = wireOn(S.P.design);
  return !!w && w.id === Wire.lastId && w.fp === wireFp(x) && (!w.plan || wireSameParams(w.plan.params, x.plan?.params));
}
/* 반영 상태: [문구, 경고인지, 자세한 값] */
function wireStateOf() {
  const w = wireOn(S.P.design), x = Wire.projId === S.P.id ? Wire.last : null;
  if (!w && S.P.design.wireOld33) return ['33kV 안 해제됨 · 평균 길이 기준', true, '내부망은 22.9kV 만 다룹니다. 안을 골라 다시 반영하세요'];
  if (!w) return ['반영 전 · 평균 길이 기준', false, '견적의 전선 · 트렌치 길이는 스트링당 · 인버터당 · MW당 평균값'];
  const name = esc(wireLabel(w.name)), tip = `${wireLabel(w.name)} 반영 ${wireWhen(w.at)}`;
  if (wireStale()) return wireStuck() ? [`${name} 다시 반영 필요`, true, '설계 조건이 바뀐 뒤 이 안을 다시 계산하지 못했습니다'] : [`${name} 재계산 중`, true, tip];
  return [`${name} 반영${x && !wireIsApplied(x) ? ' · 지금 보는 안과 다름' : ''}`, false, tip];
}

function wirePlanTabs() {
  const state = S.P.wiring?.state, w = wireOn(S.P.design);
  if (!Wire.ready || Wire.projId !== S.P.id || !state?.scenarios.length) return '';
  const tabs = state.scenarios.map(sc => {
    const name = wireLabel(sc.params.name), on = state.activeId === sc.id, used = w && w.id === sc.id;
    return `<button type="button" role="tab" class="scn-name${used ? ' used' : ''}" data-wire-choice="${esc(sc.id)}" title="${esc(name)}${used ? ' · 견적에 반영한 안' : ''}" aria-selected="${on}" tabindex="${on ? 0 : -1}">${esc(name)}</button>`;
  }).join('');
  return `<div id="scenarios" role="tablist" aria-label="배선안">${tabs}</div>
    <div id="scn-acts" data-current="${esc(state.activeId)}" role="group" aria-label="배선안 편집">
      <button type="button" class="scn-act" data-wire-change="rename" title="이름 바꾸기 (F2)">이름</button>
      <button type="button" class="scn-act" data-wire-change="copy">복제</button>
      ${state.scenarios.length > 1 ? '<button type="button" class="scn-act" data-wire-change="remove">삭제</button>' : ''}
    </div>`;
}
function wireVisiblePlan() {
  const tabs = $('#scenarios'), on = $('#scenarios [aria-selected=true]');
  if (!tabs || !on) return;
  const d = on.getBoundingClientRect(), b = tabs.getBoundingClientRect();
  if (d.right > b.right) tabs.scrollLeft += d.right - b.right;
  if (d.left < b.left) tabs.scrollLeft -= b.left - d.left;
}
function wireEditName(id) {
  const current = $('#scenarios [aria-selected=true]');
  if (!current || current.dataset.wireChoice !== id) return;
  const input = document.createElement('input'), name = current.textContent;
  input.setAttribute('aria-label', '배선안 이름'); input.id = 'scn-rename';
  input.maxLength = 60; input.value = name;
  let editing = true;
  const finish = save => {
    if (!editing) return;
    editing = false;
    const value = input.value.trim();
    input.replaceWith(current);
    if (save && value && value !== name) wirePost('editPlan', { id, action: 'rename', name: value });
  };
  input.onkeydown = e => {
    e.stopPropagation();
    if (!e.isComposing && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); finish(e.key === 'Enter'); current.focus({ preventScroll: true }); }
  };
  input.onblur = () => finish(true);
  current.replaceWith(input); input.focus(); input.select();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-wire-choice],[data-wire-change]');
  if (!b || S.tab !== 'wiring') return;
  const action = b.dataset.wireChange, id = $('#scn-acts')?.dataset.current;
  if (!action) { if (b.dataset.wireChoice !== id) wirePost('switchPlan', { id: b.dataset.wireChoice }); return; }
  if (action === 'rename') { wireEditName(id); return; }
  if (action === 'remove' && !b.classList.contains('armed')) {
    b.classList.add('armed'); b.textContent = '삭제 확인';
    setTimeout(() => { b.classList.remove('armed'); b.textContent = '삭제'; }, 3500); return;
  }
  wirePost('editPlan', { id, action });
});
document.addEventListener('keydown', e => {
  if (e.isComposing || !e.target.matches('#scenarios [data-wire-choice]')) return;
  if (e.key === 'F2') { e.preventDefault(); wireEditName(e.target.dataset.wireChoice); return; }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const tabs = $$('#scenarios [data-wire-choice]'), i = tabs.indexOf(e.target);
  const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  tabs[j].focus(); tabs[j].click();
});

/* 전선 물량 · 단가 탭 위의 한 줄: 길이를 어디서 가져왔는지 */
function wireBanner() {
  const d = S.P.design, w = wireOn(d), [text, warn, tip] = wireStateOf(), V = S.R.V;
  const more = w ? ` · MV 스테이션 ${fmt(V.stations)}기(1기${wireAvgMva(d) ? ' 평균' : ''} ${fmt(V.stationMVA, 1)} MVA) · 피더 ${fmt(V.feeders)}회선 · 트렌치 ${fmt(V.trenchM / 1000, 1)} km` : '';
  return `<div class="banner${warn ? ' warn' : ''}"><span title="${esc(tip)}">배선안 ${text}${more}</span><span class="banner-acts">
    ${d.wireOld33 ? '<button type="button" class="btn sm" data-act="wireOld33Ok">알림 닫기</button>' : ''}<button type="button" class="btn sm" data-tab="wiring">배치도</button>${w ? '<button type="button" class="btn sm" data-act="wireClear">반영 해제</button>' : ''}</span></div>`;
}

/* ── 반영: 배선안의 물량 → 케이블 행 · 스테이션·피더 수 · 트렌치 ── */
function wireRowsOf(x) {
  const out = new Map();
  x.cables.forEach(c => {
    const fam = WIRE_FAMILY[c.family] || { type: String(c.type || ''), mat: c.material === 'Al' ? 'Al' : 'Cu', build: '' };
    const dc = c.cat === 'dcString' || c.cat === 'dcMain', mv = c.cat === 'mv';
    const runs = dc ? 1 : 3;   // DC 는 가닥 길이로, 교류는 3가닥 한 조의 길이로 적는다
    const size = '1C ' + String(+c.size) + '㎟' + (runs > 1 ? ' × ' + runs : '');
    const key = [c.cat, fam.type, fam.mat, size].join('|');
    let r = out.get(key);
    if (!r) {
      r = { key, cat: c.cat, cls: dc ? 'dclv' : mv ? 'acmv' : 'aclv', volt: dc ? 'DC 1.5kV' : mv ? 'AC 22.9kV' : 'AC 0.6/1kV',
        type: fam.type, mat: fam.mat, size, runs, len: 0, unit: +c.unitPrice || 0, lay: (+c.installPerM || 0) * runs, formula: !!fam.build };
      out.set(key, r);
    }
    r.len += dc ? +c.conductorM || 0 : +c.setM || 0;
  });
  return Array.from(out.values());
}
/* 다시 반영할 때 이어받을 것: 배선안이 만든 행(번호·이름·공종·공급처·마진·포함 여부·자리와 사용자가 고친 단가),
   사용자가 고친 스테이션 용량. 반영을 걷어 내기 전에 떠 둔다. */
function wireKeepOf(P) {
  const d = P.design, w = wireOn(d), rows = [];
  P.items.forEach((it, i) => {
    const k = it.cable && it.cable.wire && it.cable.wk ? 'c|' + it.cable.wk : '';
    if (k) rows.push({ k, it, prev: i > 0 ? P.items[i - 1].id : null });
  });
  const mva = w && w.mvaKey && w.mva != null && isFinite(+d[w.mvaKey]) && +d[w.mvaKey] !== +w.mva ? { key: w.mvaKey, v: d[w.mvaKey] } : null;
  return { rows, mva };
}
/* 반영 전 상태로: 배선안의 행을 지우고, 꺼 둔 평균값 행을 켜고, 스테이션 용량을 되돌린다 */
function wireUndoIn(P) {
  const d = P.design, w = wireOn(d);
  P.items = P.items.filter(it => !wireRow(it));
  P.items.forEach(it => { if (it.wireOff) { it.on = true; delete it.wireOff; } });
  if (w && w.mvaKey && w.prevMva != null) d[w.mvaKey] = w.prevMva;
  delete d.wire;
}
/* 내부망은 22.9kV 만 다룬다. 예전 버전에서 33kV 안을 반영해 둔 견적은 불러올 때 그 반영(33kV 케이블 행 · ‘33kV 사양 추가분’ 행 ·
   스테이션·피더 수 · 트렌치)을 걷어 내 평균값 가정으로 돌려놓고, 그렇게 했다는 표시(wireOld33)를 남긴다. 안을 다시 반영하면 표시는 없어진다. */
function wireDrop33(P) {
  const d = P.design, w = d && d.wire, n = P.items.length;
  P.items = P.items.filter(it => !it.wx);                       // 33kV 사양 추가분
  if (!(w && typeof w === 'object' && +w.mvKv > 25.8) && P.items.length === n) return false;
  wireUndoIn(P);
  d.wireOld33 = 1;
  return true;
}
/* 배선안의 물량 x 를 프로젝트 P 에 반영한다. P 는 반영 전 상태여야 한다.
   keep: 걷어 내기 전에 떠 둔 것(wireKeepOf) · id: 그 안의 번호(다시 계산을 물을 때 쓴다) */
function wireApplyTo(P, x, keep, id) {
  const d = P.design, V = derive(d);
  const old = new Map(); ((keep && keep.rows) || []).forEach(r => old.set(r.k, r.it));
  // 스테이션 수가 달라지면 1기 용량도 따라간다: 인버터가 가장 많이 물린 스테이션의 정격 합을 덮는 값(0.1 MVA 올림).
  // 사용자가 고쳐 둔 용량은 그대로 둔다. 나눈 단지는 발전소마다 정해지므로(계산 엔진) 입력값을 건드리지 않는다.
  const n = Math.max(1, Math.round(+x.counts.stations)), split = V.plants > 0, mvaKey = split ? '' : d.inv === 'central' ? 'mvaC' : 'mvaS', prevMva = mvaKey ? d[mvaKey] : null;
  // 인버터를 모듈 용량보다 더 넣은 경우(무효전력 여유)에는 그 스테이션의 모듈 용량 ÷ 설계 역률까지만 본다
  const pf = Math.min(1, pos(d.pf, 0.95)), floor = Math.min(V.acKW, V.dcKW / pf) / n;
  let kwMax = x.station && +x.station.kwMax > 0 ? +x.station.kwMax : floor;
  if (x.station && +x.station.kwpMax > 0) kwMax = Math.min(kwMax, +x.station.kwpMax / pf);
  const uneven = !split && wireUneven(x);   // 크기가 서로 다르면 평균(floor)
  kwMax = uneven ? floor : Math.max(kwMax, floor);
  const mva = Math.ceil(kwMax / 100 - 1e-9) / 10;
  if (mvaKey) d[mvaKey] = keep && keep.mva && keep.mva.key === mvaKey ? keep.mva.v : mva;
  delete d.wireOld33;
  const np = wireParcels(x), s = x.site || {}, m = v => (+v > 0 ? Math.round(+v) : 0);
  d.wire = { on: true, id: String(id || ''), name: String(x.name || '').slice(0, 60), at: Date.now(), stations: n, feeders: Math.max(1, Math.round(+x.counts.feeders || 1)),
    trenchM: Math.max(0, Math.round(+x.trench.totalM || 0)), baseWp: V.dcWp, key: wireDesignKey(P), fp: wireFp(x), mvaKey, prevMva, mva, avg: uneven ? 1 : 0,
    areaM2: m(s.areaM2), perimM: m(s.perimM), roadGridM: m(s.roadGridM),   // 배치한 땅(어레이 + 도로·이격) · 부지 둘레 · 남북·동서 도로 길이(필지 배치면 필지에 맞닿은 농로 길이)
    parcels: np, fenceM: np ? m(s.fenceM) : 0, drainM: np ? m(s.drainM) : 0 };   // 필지로 나눈 배치: 필지 수, 필지 묶음마다 두른 울타리 길이, 필지에 맞닿은 배수로 길이
  // 반영한 안을 나중에 고치거나 지워도 견적의 배치가 바뀌지 않도록 조건을 함께 보존한다
  if (x.plan) d.wire.plan = x.plan;
  // 같은 행을 다시 만들 때: 번호·이름·공종·공급처·마진·포함 여부를 이어받고, 사용자가 고친 단가는 그대로 둔다
  const inherit = (it, k) => {
    const auto = it.p, o = old.get(k);
    if (o) {
      it.id = o.id; it.name = o.name; it.vendor = o.vendor || ''; it.on = o.on !== false; it.tag = o.tag || '';
      if (P.cats.some(c => c.id === o.cat)) it.cat = o.cat;
      if (hasMg(o)) it.mg = o.mg;
      if (o.wp != null && Math.abs((+o.p || 0) - (+o.wp || 0)) > 1e-9) { it.p = o.p; if (o.src) it.src = o.src; else delete it.src; }
    }
    it.wp = auto;   // 자동으로 매긴 단가(이 값과 다르면 사용자가 고친 것)
    return it;
  };
  // 평균값 가정으로 잡던 케이블 행은 끄고(해제하면 다시 켜진다), 배선안의 행을 넣는다
  P.items.forEach(it => { if (it.cable && it.on && WIRE_CLASSES.includes(cableClass(it.cable))) { it.on = false; it.wireOff = 1; } });
  const month = cableMonth();
  wireRowsOf(x).forEach(r => {
    const same = P.items.filter(it => it.cable && cableClass(it.cable) === r.cls);
    const def = ELEC_CLASSES.find(c => c.id === r.cls);
    const cat = same.length ? same[same.length - 1].cat : (P.cats.some(c => c.id === def.cat) ? def.cat : P.cats[0].id);
    const it = attachCable({ id: uid('w'), cat, name: WIRE_NAMES[r.cat] || def.name + ' 케이블', unit: 'm', q: null, cur: 'KRW', p: 0, on: true, tag: '', vendor: '' },
      { cls: r.cls, volt: r.volt, type: r.type, mat: r.mat, size: r.size, basis: 'total', len: Math.round(r.len), only: '', lay: r.lay, wire: 1, wk: r.key });
    const q = r.formula ? cableItemQuote(it, month) : null;
    if (q) { it.p = q.unit; it.src = { by: '케이블 공식', month, how: q.how, run: Math.round(q.run), runs: q.runs, lay: q.lay, at: Date.now() }; }
    else { it.p = roundUnit(r.unit * r.runs + r.lay); it.src = { by: '배선 계획', how: '추정 단가', run: Math.round(r.unit), runs: r.runs, lay: r.lay, at: Date.now() }; }
    inherit(it, 'c|' + r.key);
    // 같은 구분의 마지막 케이블 행 뒤에, 없으면 그 공종의 끝에 넣는다
    let at = same.length ? P.items.indexOf(same[same.length - 1]) : -1;
    if (at < 0) for (let k = P.items.length - 1; k >= 0; k--) if (P.items[k].cat === it.cat) { at = k; break; }
    if (at < 0) P.items.push(it); else P.items.splice(at + 1, 0, it);
  });
  // 사용자가 옮겨 둔 순서를 되살린다: 다시 만든 행을, 예전에 그 행 바로 앞에 있던 항목 뒤로
  ((keep && keep.rows) || []).forEach(r => {
    const it = P.items.find(n => n.id === r.it.id && wireRow(n));
    if (!it || r.prev == null) return;
    const ci = P.items.indexOf(it), pi = P.items.findIndex(n => n.id === r.prev);
    if (pi < 0 || ci === pi + 1) return;
    P.items.splice(ci, 1);
    P.items.splice(P.items.findIndex(n => n.id === r.prev) + 1, 0, it);
  });
}
function wireReapply(P, x, id) {
  const keep = wireKeepOf(P);
  wireUndoIn(P);
  wireApplyTo(P, x, keep, id);
}
function wireApply() {
  const x = Wire.projId === S.P.id ? Wire.last : null;
  if (!x || !wireFull(x)) { toast('배치 계산 결과가 아직 없습니다'); return; }
  if (wireDrawingOff(x)) return;   // 도면 배치의 용량이 설계 조건과 다르다(20-drawing.js)
  if (wireGap(x)) { toast(wireGap(x) + ' · 부지를 맞춘 뒤 반영하세요'); return; }
  if (!wireFits(x)) { wireSend('design'); toast('바뀐 설계 조건으로 다시 계산하는 중입니다'); return; }
  const prev = clone(S.P);
  wireReapply(S.P, x, Wire.lastId);
  Wire.noSync = '';
  recompute(); touch(); render();
  toast(`견적 반영 · ${wireLabel(S.P.design.wire.name)}`, '되돌리기', () => { S.P = Object.assign(prev, { wiring: S.P.wiring }); recompute(); touch(); render(); });
}
function wireClear() {
  if (!wireOn(S.P.design) && !S.P.items.some(it => wireRow(it) || it.wireOff)) return;
  const prev = clone(S.P);
  wireUndoIn(S.P);
  recompute(); touch(); render();
  toast('반영 해제 · 평균 길이 기준', '되돌리기', () => { S.P = Object.assign(prev, { wiring: S.P.wiring }); recompute(); touch(); render(); });
}
function wireAct(act) {
  if (act === 'wireApply') wireApply();
  else if (act === 'wireClear') wireClear();
  else if (act === 'wireOld33Ok') { delete S.P.design.wireOld33; touch(); render(); }
  else return false;
  return true;
}
