/* ───────────── ② 배선 계획 (태양광 단지 배선 비교기 내장) ─────────────
   배치와 경로를 계산해 케이블 길이, 스테이션·피더 수, 트렌치를 구하는 프로그램(app/wiring/index.html)을
   이 탭 안에 띄우고, 고른 안의 결과를 전기 설계의 케이블 행과 물량 변수로 옮긴다.
   주고받는 메시지는 { pvcp: 1, type } 모양이다.
     안 → 밖  ready(케이블 목록) · state(화면 상태) · result(지금 보는 안의 물량·부지) · evaluated(물어본 안의 물량) · need(도면 배치를 달라)
     밖 → 안  init(저장 상태·설계 조건·단가표·도면 배치) · design(설계 조건·단가표 변경, 도면 배치가 바뀌었으면 함께) · eval(그 안의 물량을 달라)
              도면을 새로 넣었으면 refit 을 함께 준다: 떨어진 구역이 여럿인 도면이면 안마다 수배전반 수를 총비용이 가장 낮은 수로 잡는다 */
const Wire = { frame: null, ready: false, failed: false, bg: false, timer: 0, syncTimer: 0, noSync: '', projId: '', sentKey: '', drawKey: '', needKey: '', priceKey: '', prices: null, catalog: [], last: null, lastId: '', savedJson: null, refit: false,
  fold: lsGet('wireFold') !== false, fitWatch: false };   // fold: 위쪽의 안내·비교표를 접어 두었는지(접어 두는 것이 기본 · 펴 둔 적이 있으면 편 채로)

/* 배선 비교기의 케이블 계열 → 견적기 선종·재질과 공식 단가 계열('' 이면 견적기 공식 없음) */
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

function wireOn(d) { return d && d.wire && d.wire.on ? d.wire : null; }
function wireRow(it) { return !!(it && it.cable && it.cable.wire); }   // 배선 계획이 만든 케이블 행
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
/* 배선 비교기와 함께 쓰는 설계 조건: 견적기가 정하고, 배선 계획 화면에서는 잠긴다 */
function wireDesign() {
  const d = S.P.design, V = S.R.V, str = d.inv !== 'central';
  // 끝의 equipElec: 고른(또는 직접 적은) 모듈·인버터의 전기 사양. 적어 둔 것만 넘기므로, 적지 않은 견적은 넘기는 값이 전과 같다
  return Object.assign({
    // 나눈 단지는 발전소마다 내림한 뒤의 실제 모듈 용량을 넘긴다(스트링 수가 견적과 같아지도록)
    dcMWp: V.plants ? V.dcMWp : +d.dcMWp, moduleW: +d.modW, moduleL: +d.modL, moduleWd: +d.modWd,
    modulesPerString: Math.max(1, Math.round(+d.modPerStr || 26)), modulesPerTable: +d.tblFixed,
    inverterType: str ? 'string' : 'central', inverterKw: V.invKW, dcAcRatio: 1,
    combinerStrings: Math.max(1, Math.round(+d.strPerCB || 24)),
    gcr: gcrOf(d),                            // 지면피복률(직접 넣었거나 경사각으로 계산한 값): 행 간격이 여기서 정해져 부지면적 식과 같은 땅에 깔린다
    tilt: tiltSpec(d).tilt,                   // 모듈 경사각: 구조물의 투영 폭
    inverters: str ? V.inverters : 0,         // 스트링 인버터 대수: 원가 내역의 인버터 수와 같은 대수로 묶는다
    plants: V.plants,                         // 단위 발전소 수(나눈 단지면 수배전반 수가 이 값으로 정해지고 수배전반마다 인버터 대수가 같다. 아니면 0)
    slack: wireSlack(d),                      // 케이블 여장률: 경로 길이에 곱하는 값(모든 케이블 구분에 적용)
    stationMva: wireSeedMva(d),               // 처음 만들 때(또는 한 발전소로 되돌릴 때, 도면을 넣고 빼며 용량이 크게 바뀔 때) 수배전반 수를 잡는 데만 쓴다
    drawing: wireDrawing() ? wireDrawing().key : '',   // 도면에서 읽은 배치의 이름표(20-dwg.js): 있으면 구조물을 도면 자리 그대로 놓는다
  }, equipElec(d, V.invKW));
}
/* 케이블 여장률(%) → 경로 길이에 곱하는 값. 0~50% */
function wireSlack(d) { const v = d.cableSlack === '' || d.cableSlack == null ? 5 : +d.cableSlack; return 1 + Math.min(50, Math.max(0, isFinite(v) ? v : 5)) / 100; }
function wireDesignKey() { const o = wireDesign(); delete o.stationMva; if (!o.drawing) delete o.drawing; return JSON.stringify(o); }   // 도면을 쓰지 않는 견적의 값은 전과 같다(반영해 둔 안이 까닭 없이 다시 계산되지 않게)
function wireStale() { const w = wireOn(S.P.design); return !!w && w.key !== wireDesignKey(); }
function wireFp(x) {
  return JSON.stringify([x.name, x.counts.stations, x.counts.feeders, Math.round(x.trench.totalM), x.mv.kv,
    x.cables.map(c => [c.cat, c.family, c.size, c.parallel, Math.round(c.conductorM)])]);
}
/* 필지(경지정리 구획)로 나눈 배치이면 필지 수, 아니면 0 */
function wireParcels(x) { return x && x.site && +x.site.parcels > 0 ? Math.round(+x.site.parcels) : 0; }
function wireExportOk(x) { return !!(x && x.v === 1 && x.counts && x.trench && x.mv && Array.isArray(x.cables)); }
/* 받은 물량이 지금 설계 조건으로 계산한 것인지(배선 계획이 다시 계산하는 사이에 온 옛 답을 걸러 낸다) */
function wireFits(x) {
  const d = S.P.design, V = S.R.V, str = d.inv !== 'central';
  if (!x || !x.capacity || !x.inverter) return true;   // 견줄 값이 없으면 막지 않는다
  const mw = +wireDesign().dcMWp || 0;
  if (mw >= 0.5 && mw <= 500 && Math.abs((+x.capacity.targetKwp || 0) - mw * 1000) > 0.51) return false;   // 배선 계획이 받는 범위(0.5~500 MW) 안에서만 견준다
  if (((x.station && +x.station.plants) || 0) !== (V.plants <= 400 ? V.plants : 400)) return false;   // 발전소로 나눈 수
  const dr = wireDrawing(), dw = x.site && x.site.drawing;
  if (((dw && dw.key) || '') !== (dr ? dr.key : '')) return false;   // 다른 배치(도면을 넣거나 빼기 전)로 계산한 값
  if ((x.inverter.type === 'central') === str) return false;
  if (str && Math.abs((+x.inverter.ratedKw || 0) - V.invKW) > 0.01) return false;
  // 떨어진 구역이 인버터보다 많은 도면에서는 대수를 따지지 않는다
  if (str && +x.counts.inverters !== V.inverters && +x.counts.strings >= V.inverters && !(dw && +dw.zones > V.inverters)) return false;
  return true;
}

/* 케이블 단가 설정(예상·목표·판매처)에 따른 m당 단가 — cableItemQuote 와 같은 규칙 */
function cableRunOf(p) {
  const cfg = cableCfg();
  if (cfg.pick === 'target') return { run: p.target, how: '목표' };
  const sel = CABLE_SELLERS.find(x => x[0] === cfg.seller);
  if (sel && sel[2]) { const b = p.bySeller.find(x => x.ch === sel[2][0] && x.mk === sel[2][1]); if (b) return { run: b.price, how: sel[1] }; }
  return { run: p.price, how: '예상' };
}
/* 견적기의 케이블 단가 공식으로 배선 비교기의 계열·굵기별 단심 1m 단가표를 만든다.
   p 는 단가, cu·al 은 그 가운데 동·알루미늄 시세에 비례하는 부분(배선 비교기의 금속 단가 민감도에 쓰인다). */
function wirePrices() {
  const month = cableMonth(), m = cableMarketOf(month), cfg = cableCfg();
  const key = m && Wire.catalog.length ? [month, cfg.pick, cfg.seller, m.Cu, m.Al, m.FX, Wire.catalog.length].join('|') : '';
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
  Wire.prices = Object.keys(items).length ? { cu0: wonPerKg(m, false), al0: wonPerKg(m, true), label: month.slice(0, 7) + ' 시세 · ' + how, items } : null;
  return Wire.prices;
}

/* ── 틀: 탭 밖에 두고 보였다 숨겼다 한다 ──
   탭을 열지 않았는데 다시 계산할 일이 생기면(wireSync) 화면 밖에 둔 채로 불러온다(bg). */
function wireShow(on) {
  const box = $('#wireBox'); if (!box) return;
  $('#panel').classList.toggle('wire-on', !!on);
  if (box.parentElement) box.parentElement.classList.toggle('wire-main', !!on);
  // 위쪽 요약의 높이가 바뀌면(비교표를 펴거나 창 폭이 바뀌어 줄이 넘어가면) 아래 화면 높이를 다시 맞춘다
  if (!Wire.fitWatch && window.ResizeObserver) { Wire.fitWatch = true; new ResizeObserver(() => wireFit()).observe($('#panel')); }
  if (!on) { box.hidden = !Wire.bg; return; }
  Wire.bg = false; box.classList.remove('bg'); box.hidden = false;
  if (!Wire.frame || Wire.projId !== S.P.id) wireLoad(false);
  wireFit();
}
function wireLoad(bg) {
  const box = $('#wireBox'); if (!box) return;
  Object.assign(Wire, { ready: false, failed: false, bg: !!bg, projId: S.P.id, sentKey: '', drawKey: '', needKey: '', last: null, lastId: '', savedJson: null, refit: false });
  box.classList.toggle('bg', !!bg); box.hidden = false;
  box.textContent = '';
  const f = document.createElement('iframe');
  f.title = '배선 계획'; f.src = 'wiring/index.html?embed=1';
  box.appendChild(f);
  Wire.frame = f;
  // 한동안 답이 없으면 화면 파일이 없는 것으로 보고 알려 준다
  clearTimeout(Wire.timer);
  Wire.timer = setTimeout(() => {
    if (Wire.frame !== f || Wire.ready) return;
    Wire.failed = true;
    if (S.tab === 'wiring' || S.tab === 'elec') renderPanel();
  }, 8000);
  wireFit();
}
/* 배선 계획 화면은 창의 남은 높이를 채운다: 위쪽 요약 아래부터 창 바닥까지. 창 전체는 그대로 있고 배선 계획 안에서만 스크롤한다.
   (창이 낮으면 WIRE_MIN_H 까지만 줄고 그때는 창도 스크롤된다. 440 은 배선안 탭 줄과 배선도 카드가 다 보이는 가장 낮은 높이쯤이다:
    노트북 화면을 175% 로 키워 쓰는 창(약 1460 × 820)에서 남는 높이가 490 쯤이므로 그런 창에서도 창 스크롤이 생기지 않는다) */
const WIRE_MIN_H = 440;
function wireFit() {
  const box = $('#wireBox');
  if (!Wire.frame || !box || box.hidden) return;
  if (Wire.bg) { Wire.frame.style.height = '820px'; return; }   // 화면 밖에서 계산만 할 때
  const r = box.getBoundingClientRect(), body = document.body.getBoundingClientRect();
  const top = r.top + (window.scrollY || 0);                                                                            // 문서 맨 위에서 이 틀까지
  const below = Math.max(0, body.bottom - r.bottom) + (parseFloat(getComputedStyle(document.body).marginBottom) || 0);   // 틀 아래에 남는 여백
  const edge = Math.max(0, r.height - Wire.frame.getBoundingClientRect().height);                                       // 틀의 테두리
  // 창이 낮아 남는 높이가 모자라면 WIRE_MIN_H 로 두되, 창을 내렸을 때 고정된 머리 띠 아래에 다 들어오는 높이를 넘기지 않는다
  const bar = $('.topbar'), fits = window.innerHeight - (bar ? bar.offsetHeight : 0) - below - edge - 8;
  const h = Math.max(Math.max(320, Math.min(WIRE_MIN_H, fits)), Math.floor(window.innerHeight - top - below - edge)) + 'px';
  if (Wire.frame.style.height !== h) Wire.frame.style.height = h;
}
window.addEventListener('resize', wireFit);

/* 배선 계획 화면이 견적기와 같은 차림(바탕·글자·선·강조색·모서리)으로 보이게 지금 색을 넘긴다: 배선 계획의 변수 ← 견적기의 변수 */
const WIRE_VARS = { '--bg': '--surface', '--surface': '--surface', '--surface-2': '--surface-2', '--inset': '--sunken', '--ink': '--ink', '--ink-2': '--ink-2', '--ink-3': '--ink-3',
  '--line': '--line', '--line-2': '--line-2', '--accent': '--accent', '--on-accent': '--accent-ink', '--r': '--r', '--r-sm': '--r-sm' };
function wireVars() {
  const out = {};
  try {
    const cs = getComputedStyle(document.documentElement);
    Object.keys(WIRE_VARS).forEach(k => { const v = cs.getPropertyValue(WIRE_VARS[k]).trim(); if (v) out[k] = v; });
  } catch (e) { /* 무시 */ }
  return out;
}
/* 운영체제의 밝은·어두운 설정이 바뀌면 색을 다시 넘긴다 */
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTimeout(() => wireSend('design'), 0)); } catch (e) { /* 무시 */ }

function wireSend(kind) {
  if (!Wire.frame || !Wire.ready || Wire.projId !== S.P.id || !Wire.frame.contentWindow) return;
  const design = wireDesign(), prices = wirePrices(), vars = wireVars();
  const key = JSON.stringify(design) + '|' + Wire.priceKey + '|' + JSON.stringify(vars);
  if (kind !== 'init' && key === Wire.sentKey && !Wire.refit) return;
  Wire.sentKey = key;
  const msg = { pvcp: 1, type: kind === 'init' ? 'init' : 'design', design, prices, vars };
  const dr = wireDrawing();
  if (dr && (kind === 'init' || Wire.drawKey !== dr.key)) { msg.drawing = dr.plan; Wire.drawKey = dr.key; }   // 도면 배치는 그 화면이 아직 모를 때만 싣는다
  if (Wire.refit) { msg.refit = true; Wire.refit = false; }
  if (kind === 'init') msg.state = (S.P.wiring && S.P.wiring.state) || null;
  Wire.frame.contentWindow.postMessage(msg, '*');
}
window.addEventListener('message', e => {
  if (!Wire.frame || e.source !== Wire.frame.contentWindow) return;
  const m = e.data;
  if (!m || m.pvcp !== 1 || !S.P || Wire.projId !== S.P.id) return;
  if (m.type === 'ready') {
    Wire.catalog = Array.isArray(m.catalog) ? m.catalog.filter(f => f && typeof f.id === 'string' && Array.isArray(f.sizes)) : [];
    Wire.ready = true; Wire.failed = false; Wire.priceKey = '';
    wireSend('init');
    wireSyncSoon();
  } else if (m.type === 'state') {
    if (!m.state || typeof m.state !== 'object' || !Array.isArray(m.state.scenarios)) return;
    const json = JSON.stringify(m.state), first = Wire.savedJson === null;
    if (json === Wire.savedJson) return;
    Wire.savedJson = json;
    if (!S.P.wiring) S.P.wiring = { state: null };
    S.P.wiring.state = m.state;
    if (first) return;   // 탭을 열기만 해서 온 첫 상태는 저장을 일으키지 않는다
    S.P.updatedAt = Date.now(); if (S.P.sample) S.P.sample = false; S.edited = true;
    Store.schedule(S.P);
  } else if (m.type === 'result') {
    const x = m.export;
    if (!wireExportOk(x)) return;
    Wire.last = x; Wire.lastId = String(m.id || '');
    wireRefreshPanel();
  } else if (m.type === 'need' && m.what === 'drawing') {
    const dr = wireDrawing();
    if (!dr || String(m.key || '') !== dr.key || Wire.needKey === dr.key) return;   // 같은 도면을 두 번 넘게 물으면(받지 못하는 자료) 더 보내지 않는다
    Wire.needKey = dr.key; Wire.drawKey = ''; Wire.sentKey = '';
    wireSend('design');
  } else if (m.type === 'evaluated') {
    // 반영해 둔 안을 바뀐 설계 조건으로 다시 계산한 답
    const key = wireDesignKey();
    if (!wireStale() || m.ref !== key) return;   // 그사이 설계 조건이 또 바뀌었으면 다음 답을 기다린다
    const x = m.export;
    if (!wireExportOk(x) || !x.cables.length || !(+x.counts.stations > 0) || !wireFits(x)) {
      Wire.noSync = S.P.id + '|' + key;   // 그 안이 없어졌거나 계산하지 못했다: 손으로 다시 반영하게 알린다
      if (S.tab === 'wiring' || S.tab === 'elec') renderPanel();
      return;
    }
    wireAutoApply(x, String(m.id || ''));
  }
});
/* 설계 조건이나 케이블 단가 설정이 바뀌면 배선 계획에도 알린다 */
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
  if (!Wire.ready || !Wire.frame.contentWindow) return;
  wireSend('design');
  const w = wireOn(S.P.design);
  Wire.frame.contentWindow.postMessage({ pvcp: 1, type: 'eval', id: String(w.id || ''), name: w.name, ref: wireDesignKey() }, '*');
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
  if (S.tab === 'design') paint(); else renderPanel();
  // ‘되돌리기’가 붙은 알림이 떠 있으면 덮지 않고 그 뒤에 이어 적는다(도면·모듈을 바꾼 바로 뒤에 되돌릴 수 있게)
  const act = $('.toast:not([hidden]) .toast-act');
  if (act) act.previousElementSibling.textContent += ' · 배선 계획도 다시 계산해 반영했습니다';
  else toast(`설계 조건이 바뀌어 배선 계획 ‘${S.P.design.wire.name}’ 안을 다시 계산해 반영했습니다`);
}

/* ── 화면 ── */
/* 떨어진 구역에 맞춰 나눠 수배전반 크기가 서로 다른 안인가. 그런 안은 스테이션 1기 용량을 평균으로 잡는다:
   원가를 ‘기수 × 1기 용량’으로 셈하므로, 가장 큰 곳에 맞추면 작은 스테이션까지 그 용량으로 세게 된다 */
function wireUneven(x) { return !!(x && x.station && x.station.apart) && +x.counts.stations > 1; }
/* 지금 쓰는 스테이션 용량이 그런 안을 반영한 평균값인가(반영한 뒤에 직접 고쳤으면 아니다) */
function wireAvgMva(d) { const w = wireOn(d); return !!(w && w.avg && +d[w.mvaKey] === +w.mva); }
/* 인버터와 수배전반: 대수가 견적과 같은지, 수배전반마다 몇 대씩 물리는지 */
function wireUnitNote(x) {
  const V = S.R.V, st = x.station || {}, central = x.inverter && x.inverter.type === 'central';
  if (!(+st.devMax > 0)) return '';
  const each = +st.devMin === +st.devMax ? fmt(+st.devMax) + '대씩' : fmt(+st.devMin) + '~' + fmt(+st.devMax) + '대씩';
  const pf = Math.min(1, pos(S.P.design.pf, 0.95)), need = +st.kwpMax > 0 ? Math.min(+st.kwMax || 0, +st.kwpMax / pf) : +st.kwMax || 0;   // 인버터를 더 넣었으면 모듈 용량 ÷ 역률까지
  const mva = fmtFixed(Math.ceil(need / 100 - 1e-9) / 10, 1);
  const same = +x.counts.inverters === V.inverters ? '견적과 같음' : `견적은 ${fmt(V.inverters)}대`;
  if (wireUneven(x)) {
    const even = Math.min(V.acKW, V.dcKW / pf) / +x.counts.stations;
    return `${central ? `접속반 <b>${fmt(+x.counts.combiners)}면</b>` : `인버터 <b>${fmt(+x.counts.inverters)}대</b>(${same})`} · 떨어진 구역에 맞춰 수배전반마다 ${each} · 가장 큰 곳 ${mva} MVA → 반영하면 스테이션 1기 용량은 평균 ${fmtFixed(Math.ceil(even / 100 - 1e-9) / 10, 1)} MVA`;
  }
  if (central) return `접속반 <b>${fmt(+x.counts.combiners)}면</b> · 수배전반마다 ${each} · 가장 큰 수배전반 ${fmt(+st.kwMax)} kW → 스테이션 1기 ${mva} MVA`;
  if (V.plants) return `단위 발전소 <b>${fmt(V.plants)}개</b> · 인버터 <b>${fmt(+x.counts.inverters)}대</b>(${same}) · 발전소(수배전반)마다 ${each} ${fmt(+st.kwMax)} kW → 수배전반 1식 ${mva} MVA`;
  return `인버터 <b>${fmt(+x.counts.inverters)}대</b>(${same}) · 수배전반마다 ${each} · 가장 많이 물린 곳 ${fmt(+st.kwMax)} kW → 반영하면 스테이션 1기 용량 ${mva} MVA`;
}
/* 부지: 배선 계획이 깐 땅(어레이 + 도로·이격)과 견적 부지면적.
   견적 부지면적 = 어레이 땅 × (1 + 부대면적 비율). 그 값이 배선 계획의 부지보다 좁으면(부대면적 비율이 도로·이격보다 작으면)
   반영할 때 배선 계획의 부지를 부지면적으로 쓴다(계산 엔진 derive). 넓으면 그대로 두고 남는 땅을 알려 준다. */
function wireSiteNote(x) {
  const s = x.site; if (!s || !(+s.areaM2 > 0)) return '';
  const V = S.R.V, w = wireOn(S.P.design), a = +s.areaM2 / 1e4, arr = +s.arrayM2 / 1e4, calc = V.areaCalc / 1e4;
  const extra = fmt((+S.P.design.areaExtra || 0) * 100, 1), road = arr > 0 ? fmt(Math.max(0, a - arr) / arr * 100, 1) : '';
  // 필지(경지정리 구획)로 나눈 배치: 부지는 필지 면적의 합이고(농로·수로는 남의 땅), 어레이 밖의 땅은 필지 경계 이격이다
  const np = wireParcels(x), gap = np ? '필지 경계 이격' : '도로·이격';
  const lot = np ? `필지 <b>${fmt(np)}개</b>(${fmt(+s.parcelW, 0)} × ${fmt(+s.parcelH, 0)} m${+s.parcelsSkipped > 0 ? ' · 빠진 필지 ' + fmt(+s.parcelsSkipped) + '곳' : ''}) ` : '';
  const dw = s.drawing && +s.drawing.tables > 0 ? `도면 배치 구조물 <b>${fmt(+s.drawing.tables)}개</b>${+s.drawing.zones > 1 ? '(떨어진 구역 ' + fmt(+s.drawing.zones) + '곳)' : ''} ` : '';
  const head = `부지 · 배선 계획 ${lot || dw}<b>${fmtFixed(a, 1)} ha</b>${arr > 0 ? ' (어레이 ' + fmtFixed(arr, 1) + ' ha + ' + gap + ' ' + fmtFixed(Math.max(0, a - arr), 1) + ' ha' + (np ? ' · 농로·수로는 넣지 않음' : '') + ')' : ''}`;
  if (a <= calc * 1.0005) return head + ` · 견적 부지면적 <b>${fmtFixed(calc, 1)} ha</b> · 차이 ${fmtFixed(Math.max(0, calc - a), 1)} ha 는 변전소·침사지·완충지처럼 케이블이 지나지 않는 땅으로 봅니다`;
  const why = `부대면적 비율 ${extra}% 로 잡은 ${fmtFixed(calc, 1)} ha 는 이 안의 ${gap}${road ? '(' + road + '%)' : ''}을 담지 못합니다`;
  const applied = w && w.areaM2 > 0 && Math.abs(w.areaM2 - +s.areaM2) < 1 && !wireStale();
  return head + (applied
    ? ` · 견적 부지면적도 이 값 <b>${fmtFixed(V.areaHa, 1)} ha</b> 를 씁니다 (${why})`
    : ` · 반영하면 견적 부지면적이 <b>${fmtFixed(a, 1)} ha</b> 가 됩니다 (${why})`);
}
/* 위 띠의 요약: 지금 보는 안의 이름과 핵심 숫자 */
function wireSumHtml() {
  const x = Wire.projId === S.P.id ? Wire.last : null;
  if (!x) return Wire.failed
    ? '<span class="muted">배선 계획 화면을 불러오지 못했습니다. 이 파일 옆에 wiring/index.html 이 있어야 합니다(데스크톱 프로그램에는 함께 들어 있습니다).</span>'
    : '<span class="muted">배선 계획을 불러오는 중입니다…</span>';
  const km = x.cables.reduce((a, c) => a + (+c.conductorM || 0), 0) / 1000;
  const stat = (k, v, u, tip) => `<div class="wire-stat"${tip ? ' title="' + tip + '"' : ''}><dt>${k}</dt><dd>${v}${u ? '<i>' + u + '</i>' : ''}</dd></div>`;
  const tag = x.site && x.site.drawing ? `<span class="wire-tag" title="구조물을 도면 자리 그대로 놓은 배치입니다${x.site.drawing.name ? ' · ' + esc(x.site.drawing.name) : ''}">도면 배치</span>` : '';
  return `<div class="wire-now"><span class="wire-k">지금 보는 안${tag}</span><b class="wire-name" title="${esc(x.name)}">${esc(x.name)}</b></div>
    <dl class="wire-stats">${[
      stat('케이블', fmt(km, 1), 'km', '도체 길이 합(DC 는 가닥, 교류는 3가닥)'),
      stat('MV 스테이션', fmt(x.counts.stations), '기'),
      stat('피더', fmt(x.counts.feeders), '회선'),
      stat('트렌치', fmt(x.trench.totalM / 1000, 1), 'km'),
      x.loss && isFinite(+x.loss.pct) ? stat('케이블 손실', fmt(+x.loss.pct, 2), '%') : '',
      isFinite(+x.vdWorst) && +x.vdWorst > 0 ? stat('전압강하 최대', fmt(+x.vdWorst, 2), '%') : '',
    ].join('')}</dl>`;
}
/* 반영 상태 한 줄: [문구, 경고인지] */
function wireStateOf() {
  const w = wireOn(S.P.design), x = Wire.projId === S.P.id ? Wire.last : null;
  if (!w && S.P.design.wireOld33) return ['예전에 반영해 둔 33kV 내부망 안은 걷어 냈습니다(내부망은 22.9kV 만 다룹니다). 지금은 평균 길이 가정으로 계산하고 있으니, 안을 골라 다시 반영하세요.', true];
  if (!w) return ['아직 전기 설계에 반영하지 않았습니다. 전기 설계는 평균 길이 가정(스트링당·인버터당·MW당)으로 계산하고 있습니다.', false];
  let st = `전기 설계에 반영된 안: ‘${esc(w.name)}’ (${esc(wireWhen(w.at))})`;
  if (wireStale()) return [st + (wireStuck() ? ' · 그 뒤 설계 조건이 바뀌었는데 이 안을 다시 계산하지 못했습니다. 안을 골라 다시 반영하세요.' : ' · 설계 조건이 바뀌어 다시 계산하는 중입니다.'), true];
  if (x) st += w.fp === wireFp(x) ? ' · 지금 보는 안과 같습니다.' : ' · 지금 보는 안과 다릅니다.';
  return [st, false];
}
/* 위 띠 아래: 반영 상태와 ‘반영하면 원가가 얼마나 달라지는지’ 한 줄. 그 아래의 안내(인버터·부지)와 비교표는 접어 둔다(‘비교표 보기’).
   이 안에 오류가 있으면 접어 두어도 알린다 */
function wireInfoHtml() {
  const x = Wire.projId === S.P.id ? Wire.last : null, [st, warn] = wireStateOf();
  let c = null;
  if (x) { try { c = wireCompare(x); } catch (e) { c = null; } }
  const err = x && x.warnings && +x.warnings.errors > 0
    ? `<p class="wire-alert" role="alert">이 안에는 허용전류 같은 조건을 만족하지 못하는 오류가 ${fmt(+x.warnings.errors)}건 있습니다. 아래 배선 계획의 경고를 먼저 확인하세요.</p>` : '';
  let diff = '';
  if (c) {
    const d = (c.costB - c.costA) / 1e8, same = Math.abs(d) < 0.05;
    diff = `<span class="wire-diff" id="wireDiff" title="직접 원가 합계: 전기 설계의 평균 길이 가정으로 계산한 값 → 지금 보는 안을 반영한 값">직접 원가 · 평균값 가정 ${fmtFixed(c.costA / 1e8, 1)} → 이 안 <b>${fmtFixed(c.costB / 1e8, 1)}억원</b> ${same ? '<span class="muted">(같음)</span>' : `<span class="${d > 0 ? 'up' : 'down'}">(${d > 0 ? '+' : '−'}${fmtFixed(Math.abs(d), 1)})</span>`}</span>`;
  }
  const btn = wireDwgHtml() + `<button type="button" class="btn ghost sm wire-fold" data-act="wireFold" aria-expanded="${Wire.fold ? 'false' : 'true'}" title="인버터·부지 안내와 반영 전후 비교표를 펴거나 접습니다">${Wire.fold ? '비교표 보기 ▾' : '접기 ▴'}</button>`;
  const line = `<div class="wire-line"><p class="wire-state${warn ? ' warn' : ''}" role="status">${st}</p>${diff}${btn}</div>`;
  if (Wire.fold || !x) return err + wireDwgAlert(x) + line;
  const notes = [wireUnitNote(x), wireSiteNote(x)].filter(Boolean).map(t => `<p class="wire-note">${t}</p>`).join('');
  return err + wireDwgAlert(x) + line + `<div class="wire-more" id="wireMore">${notes}${c ? wireCompareHtml(c) : ''}</div>`;
}
function renderWiring() {
  const w = wireOn(S.P.design), x = Wire.projId === S.P.id ? Wire.last : null;
  return `<div class="wire-bar">
    <div class="wire-sum" id="wireSum">${wireSumHtml()}</div>
    <div class="wire-acts">
      <label class="wire-slack" title="배선 계획이 잰 경로 길이에 더하는 여유입니다. DC·저압·MV 모든 케이블에 적용됩니다(단말 처리 여유는 따로 들어 있습니다).">케이블 여장률 ${unitInp('design.cableSlack', '%', 1)}</label>
      ${w ? '<button type="button" class="btn" data-act="wireClear">반영 해제</button>' : ''}
      <button type="button" class="btn primary" data-act="wireApply" ${x ? '' : 'disabled'}>이 안을 전기 설계에 반영</button>
    </div>
  </div>
  <div id="wireInfo">${wireInfoHtml()}</div>`;
}
/* 배선 계획의 새 결과가 왔을 때: 여장률을 입력하는 중이면 입력칸은 그대로 두고 요약·안내만 고친다 */
function wireRefreshPanel() {
  if (S.tab !== 'wiring') return;
  const a = document.activeElement, sum = $('#wireSum'), info = $('#wireInfo');
  if (a && a.matches && a.matches('#panel input') && sum && info) {
    sum.innerHTML = wireSumHtml(); info.innerHTML = wireInfoHtml();
    const b = $('#panel [data-act="wireApply"]'); if (b) b.disabled = !(Wire.projId === S.P.id && Wire.last);
    wireFit();
    return;
  }
  $('#panel').innerHTML = renderWiring();
  wireFit();
}
/* 반영하면 무엇이 얼마나 달라지는지: 평균값 가정 ↔ 지금 보는 안 */
const AREA_VARS = /\b(areaM2|areaHa|areaPy|earthM3|slopeM2|slopePy|ponds)\b/;   // 부지면적에서 나오는 물량 변수
function wireCompare(x) {
  const copy = P => Object.assign({}, P, { items: clone(P.items), design: clone(P.design) });
  const A = copy(S.P), keep = wireKeepOf(A); wireUndoIn(A);
  const RA = compute(A);
  const B = copy(A); wireApplyTo(B, x, keep, Wire.lastId);
  const RB = compute(B);
  const amt = (R, it) => (R.rows[it.id] ? R.rows[it.id].amt : 0);
  const cab = (P, R, cls) => P.items.filter(it => it.cable && it.on && cableClass(it.cable) === cls)
    .reduce((a, it) => { const r = R.rows[it.id]; a.q += r ? r.qty : 0; a.amt += r ? r.amt : 0; return a; }, { q: 0, amt: 0 });
  const byVar = (P, R, re) => P.items.filter(it => it.on && !it.cable && !it.acc && re.test(String(it.f || ''))).reduce((a, it) => a + amt(R, it), 0);
  const acc = (P, R) => P.items.filter(it => it.on && it.acc).reduce((a, it) => a + amt(R, it), 0);
  const rows = [
    ['DC 케이블', 'km', 1, ...[cab(A, RA, 'dclv'), cab(B, RB, 'dclv')].map(v => [v.q / 1000, v.amt])],
    ['AC 저압 케이블 (3가닥 한 조)', 'km', 1, ...[cab(A, RA, 'aclv'), cab(B, RB, 'aclv')].map(v => [v.q / 1000, v.amt])],
    ['MV 케이블 (3가닥 한 조)', 'km', 1, ...[cab(A, RA, 'acmv'), cab(B, RB, 'acmv')].map(v => [v.q / 1000, v.amt])],
    ['케이블 트렌치', 'km', 1, [RA.V.trenchM / 1000, byVar(A, RA, /\btrenchM\b/)], [RB.V.trenchM / 1000, byVar(B, RB, /\btrenchM\b/)]],
    ['MV 스테이션', '기', 0, [RA.V.stations, byVar(A, RA, /\bstations\b|\bstationKVA\b/)], [RB.V.stations, byVar(B, RB, /\bstations\b|\bstationKVA\b/)]],
    ['MV 피더 · 배전반', '회선', 0, [RA.V.feeders, byVar(A, RA, /\bfeeders\b|\bmvPanels\b/)], [RB.V.feeders, byVar(B, RB, /\bfeeders\b|\bmvPanels\b/)]],
    ['접속재', '', -1, [0, acc(A, RA)], [0, acc(B, RB)]],
    ['부지면적 (벌개·토공·사면·침사지) · 예측', 'ha', 1, [RA.V.areaHa, byVar(A, RA, AREA_VARS)], [RB.V.areaHa, byVar(B, RB, AREA_VARS)]],
    ['울타리 · CCTV · 예측', 'km', 2, [RA.V.fenceM / 1000, byVar(A, RA, /\b(fenceM|cctv)\b/)], [RB.V.fenceM / 1000, byVar(B, RB, /\b(fenceM|cctv)\b/)]],
    ['내부도로 · 예측', 'km', 2, [RA.V.roadM / 1000, byVar(A, RA, /\broadM\b/)], [RB.V.roadM / 1000, byVar(B, RB, /\broadM\b/)]],
    ['배수로 · 예측', 'km', 2, [RA.V.drainM / 1000, byVar(A, RA, /\bdrainM\b/)], [RB.V.drainM / 1000, byVar(B, RB, /\bdrainM\b/)]],
  ];
  return { rows, costA: RA.cost, costB: RB.cost };
}
function wireCompareHtml(c) {
  const sign = (v, dec, unit) => Math.abs(v) < Math.pow(10, -dec) / 2 ? '–' : `<span class="${v > 0 ? 'up' : 'down'}">${v > 0 ? '+' : '−'}${fmt(Math.abs(v), dec)}${unit}</span>`;
  const eok = v => fmtFixed(v / 1e8, 1);
  const body = c.rows.map(([name, unit, dec, a, b]) => `<tr><td>${esc(name)}</td>
    <td class="n">${dec < 0 ? '' : fmt(a[0], dec) + ' ' + unit}</td><td class="n">${dec < 0 ? '' : fmt(b[0], dec) + ' ' + unit}</td><td class="n">${dec < 0 ? '' : sign(b[0] - a[0], dec, '')}</td>
    <td class="n">${eok(a[1])}</td><td class="n">${eok(b[1])}</td><td class="n">${sign((b[1] - a[1]) / 1e8, 1, '')}</td></tr>`).join('');
  return `<div class="wire-cmp tbl-wrap"><table>
    <caption>이 안을 반영하면 달라지는 물량과 원가 (금액은 억원 · 평균값 가정은 전기 설계의 스트링당·인버터당·MW당 길이 · 토목은 배치로 어림한 예측값)</caption>
    <thead><tr><th>항목</th><th class="n">평균값 가정</th><th class="n">이 안</th><th class="n">차이</th><th class="n">금액 · 평균값</th><th class="n">금액 · 이 안</th><th class="n">차이</th></tr></thead>
    <tbody>${body}
    <tr class="sum"><td>직접 원가 합계</td><td></td><td></td><td></td><td class="n">${eok(c.costA)}</td><td class="n">${eok(c.costB)}</td><td class="n">${sign((c.costB - c.costA) / 1e8, 1, '')}</td></tr></tbody></table></div>`;
}
function wireBanner() {
  const d = S.P.design, w = wireOn(d);
  if (!w) return `<div class="banner${d.wireOld33 ? ' warn' : ''}"><span>${d.wireOld33 ? '<b>예전에 반영해 둔 33kV 내부망 안은 걷어 냈습니다(내부망은 22.9kV 만 다룹니다).</b> ' : ''}케이블 길이와 트렌치는 평균값 가정(스트링당·인버터당·MW당)입니다. 배치와 경로로 계산한 값을 쓰려면 <button type="button" class="link-btn" data-act="wireGo">배선 계획</button>에서 안을 고른 뒤 반영하세요.</span>${d.wireOld33 ? '<span class="banner-acts"><button type="button" class="btn sm" data-act="wireOld33Ok">알림 닫기</button></span>' : ''}</div>`;
  const V = S.R.V, stale = wireStale();
  let t = `배선 계획 ‘${esc(w.name)}’${w.drawing ? '(도면 배치)' : ''} 반영 중 · MV 스테이션 ${fmt(V.stations)}기(1기${wireAvgMva(d) ? ' 평균' : ''} ${fmt(V.stationMVA, 1)} MVA) · 피더 ${fmt(V.feeders)}회선 · 트렌치 ${fmt(V.trenchM / 1000, 1)} km 는 배선 계획 값입니다. 피더당 스테이션과 트렌치 m/MW 입력은 반영을 해제할 때까지 쓰이지 않습니다.`;
  if (V.civilPlan) t += ` 토목 물량(울타리 ${fmtFixed(V.fenceM / 1000, 2)} km · 내부도로 ${fmtFixed(V.roadM / 1000, 2)} km · 배수로 ${fmtFixed(V.drainM / 1000, 2)} km)은 그 배치의 둘레와 도로 길이로 예측한 값입니다.`;
  if (stale) t += wireStuck()
    ? ' <b>설계 조건이 바뀌었는데 이 안을 다시 계산하지 못해 용량에 비례해 환산한 값입니다. 배선 계획에서 안을 골라 다시 반영하세요.</b>'
    : ' <b>설계 조건이 바뀌어 배선 계획을 다시 계산하는 중입니다(그동안은 용량에 비례해 환산한 값).</b>';
  return `<div class="banner${stale ? ' warn' : ''}"><span>${t}</span><span class="banner-acts"><button type="button" class="btn sm" data-act="wireGo">배선 계획 열기</button><button type="button" class="btn sm" data-act="wireClear">반영 해제</button></span></div>`;
}

/* ── 반영: 배선 계획 결과 → 케이블 행 · 스테이션·피더 수 · 트렌치 ── */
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
/* 다시 반영할 때 이어받을 것: 배선 계획이 만든 행(번호·이름·공종·공급처·마진·포함 여부·자리와 사용자가 고친 단가),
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
/* 반영 전 상태로: 배선 계획 행을 지우고, 꺼 둔 평균값 행을 켜고, 스테이션 용량을 되돌린다 */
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
/* 배선 계획 결과 x 를 프로젝트 P 에 반영한다. P 는 반영 전 상태여야 한다.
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
  d.wire = { on: true, id: String(id || ''), name: String(x.name || '').slice(0, 60), at: Date.now(), stations: n, feeders: Math.max(1, Math.round(+x.counts.feeders || 1)),
    trenchM: Math.max(0, Math.round(+x.trench.totalM || 0)), baseWp: V.dcWp, key: wireDesignKey(), fp: wireFp(x), mvaKey, prevMva, mva, avg: uneven ? 1 : 0,
    areaM2: x.site && +x.site.areaM2 > 0 ? Math.round(+x.site.areaM2) : 0,   // 배선 계획이 깐 땅(어레이 + 도로·이격)
    perimM: x.site && +x.site.perimM > 0 ? Math.round(+x.site.perimM) : 0, roadGridM: x.site && +x.site.roadGridM > 0 ? Math.round(+x.site.roadGridM) : 0,   // 부지 둘레 · 남북·동서 도로 길이(필지 배치면 필지에 맞닿은 농로 길이)
    // 필지(경지정리 구획)로 나눈 배치: 필지 수, 필지 묶음마다 두른 울타리 길이, 필지에 맞닿은 배수로 길이 (아니면 모두 0)
    drawing: x.site && x.site.drawing ? String(x.site.drawing.name || '도면').slice(0, 120) : '',   // 도면 배치로 계산한 안이면 그 도면 이름(안내 문구에만 쓴다)
    parcels: wireParcels(x), fenceM: wireParcels(x) && +x.site.fenceM > 0 ? Math.round(+x.site.fenceM) : 0, drainM: wireParcels(x) && +x.site.drainM > 0 ? Math.round(+x.site.drainM) : 0 };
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
  // 평균값 가정으로 잡던 케이블 행은 끄고(해제하면 다시 켜진다), 배선 계획 행을 넣는다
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
  if (!x || !x.cables.length || !(+x.counts.stations > 0)) { toast('배선 계획 계산 결과가 아직 없습니다'); return; }
  if (!wireFits(x)) { wireSend('design'); toast('배선 계획이 바뀐 설계 조건으로 다시 계산하는 중입니다. 잠시 뒤 다시 눌러 주세요'); return; }
  const prev = clone(S.P);
  wireReapply(S.P, x, Wire.lastId);
  Wire.noSync = '';
  recompute(); touch(); render();
  const err = x.warnings && +x.warnings.errors > 0 ? ` · 이 안에는 오류 ${fmt(+x.warnings.errors)}건이 있습니다` : '';
  toast(`배선 계획 ‘${S.P.design.wire.name}’ 안을 전기 설계에 반영했습니다${err}`, '되돌리기', () => { S.P = Object.assign(prev, { wiring: S.P.wiring }); recompute(); touch(); render(); });
}
function wireClear() {
  if (!wireOn(S.P.design) && !S.P.items.some(it => wireRow(it) || it.wireOff)) return;
  const prev = clone(S.P);
  wireUndoIn(S.P);
  recompute(); touch(); render();
  toast('배선 계획 반영을 해제했습니다. 평균값 가정으로 돌아갑니다', '되돌리기', () => { S.P = Object.assign(prev, { wiring: S.P.wiring }); recompute(); touch(); render(); });
}
function wireAct(act) {
  if (act === 'wireApply') wireApply();
  else if (act === 'wireClear') wireClear();
  else if (act === 'wireDwg') wireDwgPick();
  else if (act === 'wireDwgOff') wireDwgOff();
  else if (act === 'wireDwgAgain') wireDwgAgain();
  else if (act === 'wireOld33Ok') { delete S.P.design.wireOld33; touch(); render(); }
  else if (act === 'wireFold') { Wire.fold = !Wire.fold; lsSet('wireFold', Wire.fold); if (S.tab === 'wiring') { $('#panel').innerHTML = renderWiring(); wireFit(); } }
  else if (act === 'wireGo') { S.tab = 'wiring'; try { sessionStorage.setItem(LS + 'tab', S.tab); } catch (e) { /* 무시 */ } render(); window.scrollTo({ top: 0 }); }
  else return false;
  return true;
}
