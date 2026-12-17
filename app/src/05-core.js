/* ───────────── UI 공통 · 저장소 · 바인딩 ───────────── */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = { P: null, R: null, tab: 'design', cfg: { company: clone(DEFAULT_COMPANY), template: null }, edited: false, sensStep: 10, loading: true, docRev: null };
const STEPS = [
  ['설계 조건', [['design', '설계 조건'], ['lib', '기준단가']]],
  ['배치 · 전선', [['wiring', '배치도'], ['elec', '전선 물량 · 단가']]],
  ['원가 · 견적', [['boq', '원가 내역'], ['quote', '견적서'], ['actual', '실행 비교']]],
];
const TABS = STEPS.flatMap(s => s[1]);

function getPath(o, path) { return path.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function setPath(o, path, v) { const ks = path.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] = a[k] || {}), o); t[last] = v; }
function itemById(id) { return S.P.items.find(x => x.id === id); }
function recompute() { S.R = compute(S.P); }

/* ── 토스트 ── */
let toastTimer = null;
function toast(msg, actLabel, actFn) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  const nav=document.querySelector('.pv-nav>div');
  // 짧은 알림은 데스크톱의 빈 머리글에 두어 표와 도면을 가리지 않는다.
  const inline=nav&&window.innerWidth>=1100&&msg.length<=25;
  if(inline)nav.insertBefore(t,document.getElementById('pvAi')||document.getElementById('pvManual'));
  else if(t.parentElement!==document.body)document.body.append(t);
  t.textContent = '';
  const s = document.createElement('span'); s.textContent = msg; t.appendChild(s);
  if (actLabel && actFn) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-act'; b.textContent = actLabel;
    b.addEventListener('click', () => { t.hidden = true; actFn(); });
    t.appendChild(b);
  }
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, actLabel ? 8000 : 2600);
}

/* ── 대화상자 (브라우저 confirm 대신) ── */
function openDialog(html, onMount) {
  const ov = $('#overlay');
  ov.innerHTML = '<div class="scrim" data-scrim><div class="dialog" role="dialog" aria-modal="true">' + html + '</div></div>';
  const dlg = $('.dialog', ov);
  if (onMount) onMount(dlg);
  if (!dlg.contains(document.activeElement)) { const first = $('input,select,textarea,button', dlg); if (first) first.focus(); }
}
function closeDialog() { $('#overlay').innerHTML = ''; }
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeDialog(); closeMenu(); } });
document.addEventListener('mousedown', e => { if (e.target.matches('[data-scrim]')) closeDialog(); });

/* ───────────── 저장소: 계정 저장(db) → 없으면 이 브라우저 ───────────── */
const LS = 'pvq.v1.';
function lsGet(k) { try { const v = localStorage.getItem(LS + k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
function lsDel(k) { try { localStorage.removeItem(LS + k); } catch (e) { /* 무시 */ } }

function projMeta(P) {
  let supply = null; try { supply = compute(P).supply; } catch (e) { /* 무시 */ }
  return { id: P.id, name: P.info.name, updatedAt: P.updatedAt, dcMWp: P.design.dcMWp, gridKV: P.design.gridKV, supply };
}

const DESK = window.desktop || null;   // 데스크톱 프로그램(Electron)에서만 존재
const Store = {
  mode: 'local', db: null, col: null, busy: false, queued: null, timer: null, lastErr: null,
  initDesktop() { if (DESK && DESK.store) { this.mode = 'desktop'; return true; } return false; },
  async initCloud() {
    if (!(window.claude && typeof window.claude.use === 'function')) return false;
    try {
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (!db || !user) return false;
      const id = await user.id();
      if (!id) return false;
      this.db = db; this.col = db.collection('data/users/' + id);
      await this.col.limit(1).get();
      this.mode = 'cloud';
      return true;
    } catch (e) { this.db = null; this.col = null; this.mode = 'local'; return false; }
  },
  localList() { return lsGet('index') || []; },
  localSave(P) {
    this.localOk = lsSet('p.' + P.id, P);
    if (!this.localOk) { setSaveState('quota'); return false; }
    const idx = this.localList().filter(m => m.id !== P.id); idx.unshift(projMeta(P)); lsSet('index', idx.slice(0, 200));
    lsSet('last', P.id);
  },
  async list() {
    if (this.mode === 'desktop') {
      try { return (await DESK.store.list()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); } catch (e) { this.lastErr = e; }
    }
    if (this.mode === 'cloud') {
      try {
        const snap = await this.col.get();
        return snap.docs.map(d => d.data()).filter(x => x && x.kind === 'project')
          .map(x => ({ id: x.id, name: x.info && x.info.name, updatedAt: x.updatedAt, dcMWp: x.design && x.design.dcMWp, gridKV: x.design && x.design.gridKV, supply: x.meta && x.meta.supply }))
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      } catch (e) { this.lastErr = e; }
    }
    return this.localList().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  async load(id) {
    if (this.mode === 'desktop') {
      try { const o = await DESK.store.load(id); if (o) return normalizeProject(o); } catch (e) { this.lastErr = e; }
    }
    if (this.mode === 'cloud') {
      try { const s = await this.col.doc(id).get(); if (s.exists) return normalizeProject(s.data()); } catch (e) { this.lastErr = e; }
    }
    const p = lsGet('p.' + id); return p ? normalizeProject(p) : null;
  },
  async remove(id) {
    lsDel('p.' + id); lsSet('index', this.localList().filter(m => m.id !== id));
    if (this.mode === 'cloud') { try { await this.col.doc(id).delete(); } catch (e) { this.lastErr = e; } }
    if (this.mode === 'desktop') { try { await DESK.store.remove(id); } catch (e) { this.lastErr = e; } }
  },
  schedule(P) {
    if (this.localSave(P) === false && this.mode === 'local') { clearTimeout(this.timer); return; }
    setSaveState('pending');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(P), 1200);
  },
  async flush(P) {
    if (this.mode === 'desktop') {
      try { const body = JSON.parse(JSON.stringify(P)); body.meta = { supply: S.R ? S.R.supply : null }; await DESK.store.save(P.id, body); setSaveState('desktop'); }
      catch (e) { this.lastErr = e; setSaveState('err'); }
      return;
    }
    if (this.mode !== 'cloud') { setSaveState(this.localOk === false ? 'quota' : 'local'); return; }
    if (this.busy) { this.queued = P; return; }
    this.busy = true;
    try {
      const body = JSON.parse(JSON.stringify(P));
      body.meta = { supply: S.R ? S.R.supply : null };
      await this.col.doc(P.id).set(body);
      setSaveState('cloud');
    } catch (e) {
      this.lastErr = e;
      setSaveState(e && e.code === 'quota_exceeded' ? 'quota' : 'err');
    }
    this.busy = false;
    if (this.queued) { const q = this.queued; this.queued = null; this.flush(q); }
  },
  async saveCfg(cfg) {
    lsSet('cfg', cfg);
    if (this.mode === 'desktop') { try { await DESK.store.saveCfg({ company: cfg.company, template: cfg.template || null, equip: cfg.equip || null }); } catch (e) { this.lastErr = e; } return; }
    if (this.mode === 'cloud') { try { await this.col.doc('cfg').set({ kind: 'cfg', company: cfg.company, template: cfg.template || null, equip: cfg.equip || null }); } catch (e) { this.lastErr = e; } }
  },
  async loadCfg() {
    if (this.mode === 'desktop') {
      try { const c = await DESK.store.loadCfg(); if (c) return { company: Object.assign(clone(DEFAULT_COMPANY), c.company || {}), template: c.template || null, equip: c.equip || null }; } catch (e) { this.lastErr = e; }
      return null;
    }
    if (this.mode === 'cloud') {
      try { const s = await this.col.doc('cfg').get(); if (s.exists) { const c = s.data(); return { company: Object.assign(clone(DEFAULT_COMPANY), c.company || {}), template: c.template || null, equip: c.equip || null }; } } catch (e) { this.lastErr = e; }
    }
    const c = lsGet('cfg');
    return c ? { company: Object.assign(clone(DEFAULT_COMPANY), c.company || {}), template: c.template || null, equip: c.equip || null } : null;
  },
};

function setSaveState(st) {
  const el = $('#saveState'); if (!el) return;
  const map = {
    pending: ['pending', '저장 중…'], cloud: ['', '저장됨 · 내 계정'], local: ['', '저장됨 · 이 브라우저'], desktop: ['', '저장됨 · 내 PC'],
    err: ['err', '저장 실패 · JSON 백업 권장'], quota: ['err', '저장 공간 초과 · 오래된 프로젝트 삭제'],
    sample: ['pending', '예시 · 수정하면 저장'], boot: ['pending', '불러오는 중…'],
  };
  const [cls, txt] = map[st] || map.local;
  el.className = 'save-state ' + cls; $('.txt', el).textContent = txt;
}

function touch() {
  S.P.updatedAt = Date.now();
  if (S.P.sample) S.P.sample = false;
  S.edited = true;
  Store.schedule(S.P);
  if (typeof histMark === 'function') histMark('p');
}

/* ───────────── 값 바인딩 ───────────── */
function boundValue(el) {
  const ds = el.dataset;
  if (ds.bind) return getPath(S.P, ds.bind);
  if (ds.item) {
    const it = itemById(ds.item); if (!it) return null;
    if (ds.field === 'q') return it.q == null || it.q === '' ? S.R.rows[it.id].qty : it.q;
    return it[ds.field];
  }
  if (ds.risk) { const r = S.P.risk.find(x => x.id === ds.risk); return r ? r[ds.field] : null; }
  if (ds.lib) { const x = libItem(ds.lib); return x ? x[ds.field] : null; }
  if (ds.cab) { const it = itemById(ds.cab); return it && it.cable ? it.cable[ds.field] : null; }
  if (ds.acc) { const it = itemById(ds.acc); return it && it.acc ? it.acc[ds.field] : null; }
  if (ds.catname) { const c = S.P.cats.find(x => x.id === ds.catname); return c ? c.name : ''; }
  if (ds.actrow != null || ds.actnew != null || ds.actcfg != null) return actBound(el);
  if (ds.catmk != null) return catRate(ds.catmk);
  if (ds.qprice != null) { const r = S.R.rows[ds.qprice]; return r ? r.qUnit : null; }
  if (ds.adj) return (S.P.pricing.adj || {})[ds.adj] || 0;
  if (ds.cfg) return S.cfg.company[ds.cfg];
  return null;
}
function formatBound(el, v) {
  if (el.dataset.type !== 'num') return v == null ? '' : v;
  if (v == null || v === '' || !isFinite(v)) return '';
  if (el.dataset.field === 'q') return fmtQty(+v);
  if (el.dataset.field === 'p') { const it = el.dataset.lib ? libItem(el.dataset.lib) : itemById(el.dataset.item); return fmtUnitPrice(+v, it && it.cur); }
  const dec = el.dataset.dec != null ? +el.dataset.dec : 2;
  return fmt(+v, dec);
}

function applyInput(el, isChange) {
  const ds = el.dataset;
  if (!(ds.bind || ds.item || ds.risk || ds.adj || ds.cfg || ds.lib || ds.catname || ds.cab || ds.acc)) return;
  let val;
  if (el.type === 'checkbox') val = el.checked;
  else if (ds.type === 'num') {
    const n = parseNum(el.value);
    if (ds.item && (ds.field === 'q' || ds.field === 'mg') && el.value.trim() === '') val = null;
    else if (!isFinite(n)) return;
    else val = n;
  } else val = el.value;

  if (ds.cfg) { S.cfg.company[ds.cfg] = val; Store.saveCfg(S.cfg); paint(); if (S.tab === 'quote') renderDocOnly(); return; }
  if (ds.lib) {
    const T = ensureTemplate(), x = T.items.find(i => i.id === ds.lib);
    if (x) x[ds.field] = val;
    saveCfgSoon();
    if (isChange && ds.rerender != null) renderPanel();
    return;
  }
  if (ds.catname) { const c = S.P.cats.find(x => x.id === ds.catname); if (c) c.name = val; recompute(); touch(); paint(); return; }
  if (ds.acc) {
    const it = itemById(ds.acc); if (!it || !it.acc) return;
    it.acc[ds.field] = val; it.spec = accSpec(it.acc); it.basis = accBasisText(it.acc);
    recompute(); touch(); paint();
    const tr = el.closest('tr'); if (tr) tr.classList.toggle('zero', !S.R.rows[it.id].qty);
    return;
  }
  if (ds.cab) {
    const it = itemById(ds.cab); if (!it || !it.cable) return;
    it.cable[ds.field] = val; it.spec = cableSpec(it.cable); it.basis = cableBasisText(it.cable);
    recompute(); touch(); paint();
    const tr = el.closest('tr'); if (tr) tr.classList.toggle('zero', !S.R.rows[it.id].qty);
    return;
  }
  if (ds.bind) setPath(S.P, ds.bind, val);
  else if (ds.item) {
    const it = itemById(ds.item); if (!it) return;
    it[ds.field] = val;
    const tr = el.closest('tr');
    if (tr) { tr.classList.toggle('manual', it.q != null); tr.classList.toggle('off', !it.on); }
    if (ds.field === 'q') { const chip = tr && $('[data-chip]', tr); if (chip) chip.hidden = it.q == null; }
  } else if (ds.risk) { const r = S.P.risk.find(x => x.id === ds.risk); if (r) r[ds.field] = val; }
  else if (ds.adj) { S.P.pricing.adj = S.P.pricing.adj || {}; S.P.pricing.adj[ds.adj] = val; }
  recompute(); touch(); paint();
  if (isChange && ds.rerender != null) renderPanel();
  else if (S.tab === 'quote') renderDocOnly();
}

document.addEventListener('input', e => {
  const el = e.target;
  if (el.matches('input[type="checkbox"],select')) return;
  if (el.dataset.type === 'num' || el.matches('input,textarea')) applyInput(el, false);
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.matches('input[type="checkbox"],select')) { applyInput(el, true); return; }
  if (el.dataset.rerender != null) { recompute(); renderPanel(); }
});
document.addEventListener('focusin', e => {
  const el = e.target;
  if (el.dataset && el.dataset.type === 'num') {
    const v = boundValue(el);
    el.value = v == null || !isFinite(v) || (el.hasAttribute('data-auto-count')&&!+v) ? '' : String(+(+v).toPrecision(12));
    try { el.select(); } catch (er) { /* 무시 */ }
  }
});
document.addEventListener('focusout', e => {
  const el = e.target;
  if (el.dataset && el.dataset.type === 'num') el.value = el.hasAttribute('data-auto-count') && !+boundValue(el)?'':formatBound(el, boundValue(el));
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input.inp, input.cell')) { e.preventDefault(); e.target.blur(); }
});

/* 입력 요소 HTML */
function numInp(bind, dec, extra) {
  const v = getPath(S.P, bind);
  return `<input class="inp num" id="f-${bind.replace(/\./g, '-')}" inputmode="decimal" autocomplete="off" data-bind="${bind}" data-type="num" data-dec="${dec == null ? 2 : dec}" value="${esc(fmt(v, dec == null ? 2 : dec))}" ${extra || ''}>`;
}
function unitInp(bind, unit, dec, extra) { return `<div class="unit-wrap">${numInp(bind, dec, extra)}<span class="u">${esc(unit)}</span></div>`; }
function textInp(bind, ph, extra) { return `<input class="inp" id="f-${bind.replace(/\./g, '-')}" autocomplete="off" data-bind="${bind}" data-type="text" value="${esc(getPath(S.P, bind) || '')}" placeholder="${esc(ph || '')}" ${extra || ''}>`; }
function seg(bind, opts) {
  const cur = getPath(S.P, bind);
  return `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-seg="${bind}" data-val="${esc(v)}" aria-pressed="${String(cur) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
}
function field(label, inner, hint, tip) { return `<div class="field"><label${tip ? ` class="tipped" title="${esc(tip)}"` : ''}>${esc(label)}</label>${inner}${hint ? `<span class="hint">${hint}</span>` : ''}</div>`; }

document.addEventListener('click', e => {
  const b = e.target.closest('[data-seg]');
  if (b) {
    if (b.dataset.seg==='design.plantBy'&&b.dataset.val==='custom')return blockEditor();
    let v = b.dataset.val; const cur = getPath(S.P, b.dataset.seg);
    if (typeof cur === 'number') v = +v;
    setPath(S.P, b.dataset.seg, v); recompute(); touch(); render();
  }
});

/* ───────────── 출력 갱신 (재렌더 없이 숫자만) ───────────── */
const KOUT = {
  targetSummary:R=>{
    const v=R.V;
    return '스트링 '+fmt(v.strings)+'개 · 모듈 '+fmt(v.modules)+'장';
  },
  sourcePlan: () => {
    const s=S.P.wiring?.state, sc=s?.scenarios?.find(q=>q.id===s.activeId);
    const drawing=s?.drawings?.[sc?.params.site.drawing?.id];
    return drawing?.name || (sc?.params.site.mode==='polygon'?'사용자 부지':'자동 배치');
  },
  cost: R => fmt(R.cost), exec: R => fmt(R.exec), supply: R => fmt(R.supply), total: R => fmt(R.total), vat: R => fmt(R.vat),
  riskTotal: R => fmt(R.riskTotal), subtotal: R => fmt(R.subtotal), itemsQuote: R => fmt(R.subtotal - R.riskPrice), rounding: R => (R.rounding ? '−' + fmt(R.rounding) : '0'),
  discount: R => (R.discount ? '−' + fmt(R.discount) : '0'), markupAmt: R => fmt(R.subtotal - R.exec),
  profit: R => fmt(R.profit), margin: R => fmtPct(R.margin, 2), execRatio: R => fmtPct(R.supply ? R.exec / R.supply : 0, 1),
  markupEff: R => fmtPct(R.markupEff, 2), supplyWp: R => fmt(R.perWp.supply, 1), execWp: R => fmt(R.perWp.exec, 1), costWp: R => fmt(R.perWp.cost, 1),
  usdWp: R => '$' + fmtFixed(R.perWp.supply / (S.P.fx.USD || 1), 3), eokMW: R => fmtFixed(R.supply / 1e8 / R.V.dcMWp, 2),
  mpt: R => R.V.mptN ? R.V.mptN + ' × ' + fmt(R.V.mptUnitMVA, 0) : '–',
  gcr: R => fmtFixed(R.V.gcr, 3), gcrNote: R => gcrNote(S.P.design, R.V), shadeNote: () => shadeNote(S.P.design), areaNote: R => areaNote(R.V),
  stMva: R => (wireAvgMva(S.P.design) ? '평균 ' : '') + fmt(R.V.stationMVA, 2), plantNote: R => plantNote(R.V), invNote: R => invNote(R.V), roadNote: R => civilNote(R.V, 'road'), drainNote: R => civilNote(R.V, 'drain'), fenceNote: R => civilNote(R.V, 'fence'),
  modElecNote: () => equipDesignNote('mod'), invElecNote: () => equipDesignNote('inv'),
  costEok: R => fmtEok(R.cost), execEok: R => fmtEok(R.exec), supplyEok: R => fmtEok(R.supply),
  dcMWp: R => fmt(R.V.dcMWp, 2), acMW: R => fmt(R.V.acMW, 2), dcac: R => fmtFixed(R.V.dcac, 3),
  suggestMonths: R => fmt(Math.max(6, Math.round(12 * Math.sqrt(R.V.dcMWp / 100))), 0),
  mkAvg: R => fmtPct(R.exec ? (R.subtotal - R.exec) / R.exec : 0, 2), vatRate: () => fmt(+S.P.pricing.vat || 10, 1) + '%',
  vatAmt: R => fmt(vatAmounts(R, S.P).vat), grand: R => fmt(vatAmounts(R, S.P).total),
  headAmt: R => '₩' + fmt(S.P.pricing.vatOn ? vatAmounts(R, S.P).total : R.supply),
  headKo: R => '일금 ' + koreanAmount(S.P.pricing.vatOn ? vatAmounts(R, S.P).total : R.supply) + '원정 (부가가치세 ' + (S.P.pricing.vatOn ? '포함' : '별도') + ')',
  profitNote: R => '이익 ' + fmtEok(R.profit, 2) + ' · ' + fmtPct(R.margin, 1),
};
function outVal(key) {
  const R = S.R, p = key.split(':');
  switch (p[0]) {
    case 'k': return KOUT[p[1]] ? KOUT[p[1]](R) : '';
    case 'v': { const v = R.V[p[1]]; return fmt(v, p[2] != null ? +p[2] : 0); }
    case 'vk': { const v = R.V[p[1]] / (p[3] ? +p[3] : 1000); return fmt(v, p[2] != null ? +p[2] : 1); }
    case 'row': {
      const r = R.rows[p[1]]; if (!r) return '';
      if (p[2] === 'amt') return fmt(r.amt);
      if (p[2] === 'wp') return r.amt ? fmtFixed(r.amt / R.V.dcWp, 2) : '–';
      if (p[2] === 'unitk') return fmtUnitPrice(r.unit) + '원';
      if (p[2] === 'm2') return fmt(r.qty * 3.305785) + '㎡';
      if (p[2] === 'err') return r.err || '';
      if (p[2] === 'qunit') return fmtUnitPrice(r.qUnit);
      if (p[2] === 'qamt') return fmt(r.qAmt);
      if (p[2] === 'mkp') return fmtFixed(r.mk * 100, 1) + '%';
      return '';
    }
    case 'cat': {
      const c = R.cat[p[1]]; if (!c) return '';
      if (p[2] === 'cost') return fmt(c.cost);
      if (p[2] === 'eok') return fmtEok(c.cost, 2);
      if (p[2] === 'wp') return fmtFixed(c.cost / R.V.dcWp, 1);
      if (p[2] === 'share') return fmtPct(R.cost ? c.cost / R.cost : 0, 1);
      return '';
    }
    case 'pr': {
      const r = R.priceRows.find(x => x.id === p[1]); if (!r) return '';
      if (p[2] === 'base') return fmt(r.base);
      if (p[2] === 'mk') return fmtFixed((r.mkEff != null ? r.mkEff : r.mk) * 100, 1) + '%';
      if (p[2] === 'price') return fmt(r.price);
      if (p[2] === 'wp') return fmtFixed(r.price / R.V.dcWp, 1);
      if (p[2] === 'mwp') return eokPerMWp(r.price, R.V);
      return '';
    }
    case 'risk': { const r = R.risk.find(x => x.id === p[1]); return r ? fmt(r.amt) : ''; }
    case 'riskq': { const r = R.risk.find(x => x.id === p[1]); return r ? fmt(roundTo(r.amt * (1 + R.mk('_risk')), 0)) : ''; }
    case 'tab': {
      const v = boqTabCats(p[1]).reduce((a, id) => a + (R.cat[id] ? R.cat[id].cost : 0), 0);
      if (p[2] === 'cost') return fmt(v);
      if (p[2] === 'eok') return fmtEok(v, 1);
      if (p[2] === 'wp') return fmtFixed(v / R.V.dcWp, 1);
      return '';
    }
    case 'cab': { const r = R.rows[p[1]]; return r ? fmt(r.qty / 1000, 2) : ''; }
    case 'acc': { const r = R.rows[p[1]]; return r ? fmt(r.qty) : ''; }
  }
  return '';
}
function paint() {
  renderKpis();
  $$('[data-out]').forEach(el => { const v = outVal(el.dataset.out); if (el.textContent !== v) el.textContent = v; });
  $$('input[data-item][data-field="q"]').forEach(el => {
    if (el === document.activeElement) return;
    const it = itemById(el.dataset.item); if (!it) return;
    el.value = fmtQty(it.q == null || it.q === '' ? S.R.rows[it.id].qty : +it.q);
  });
  $$('[data-base-for]').forEach(el => {
    const it = itemById(el.dataset.baseFor), b = it && baseDiff(it);
    el.hidden = !b;
    const html = b ? '기준 ' + esc(priceText(b.p, b.cur)) + ' <button type="button" class="icon-btn" data-act="useBase" data-id="' + esc(it.id) + '" title="기준단가 적용" aria-label="기준단가 적용">↺</button>' : '';
    if (el.innerHTML !== html) el.innerHTML = html;
  });
  $$('[data-err-for]').forEach(el => { const r = S.R.rows[el.dataset.errFor]; el.textContent = r && r.err ? r.err : ''; el.hidden = !(r && r.err); });
  const nm = $('#projName'); if (nm && nm !== document.activeElement) nm.value = S.P.info.name || '';
  if (nm) nm.title = S.P.info.name || '';   // 이름 칸이 좁아 잘려 보일 때 마우스를 올리면 전체가 보인다
  const count=$('[data-auto-count]');
  if(count) {
    count.placeholder='자동 '+fmt(S.R.V.invAuto);
    if(document.activeElement!==count && !S.R.V.invSet)count.value='';
  }
  if (typeof paintBetel === 'function') paintBetel();
  if (typeof paintCable === 'function') paintCable();
  if (typeof paintWiring === 'function') paintWiring();
  if (typeof paintEquip === 'function') paintEquip();
  if (typeof paintActual === 'function') paintActual();
  if (typeof paintQuoteSheet === 'function') paintQuoteSheet();
}

/* ───────────── KPI · 탭 ───────────── */
function renderKpis() {
  const R = S.R, V = R.V;
  const mcls = R.margin < 0.03 ? 'bad' : (R.margin >= 0.06 ? 'good' : '');
  // [모양, 이름, 값, 곁들이는 값, 마우스를 올리면 보이는 자세한 값]
  const tiles = [
    ['hero', '견적가', fmtEok(R.supply), eokPerMWp(R.supply, V) + '억원/MWp',
      `공급가액 ${fmt(R.supply)}원 · ${fmt(R.perWp.supply, 1)} 원/Wp · ${S.P.pricing.vatOn ? 'VAT 포함 ' + fmtEok(R.total) : 'VAT 별도 표기'}`],
    ['', '원가', fmtEok(R.exec), eokPerMWp(R.exec, V) + '억원/MWp',
      `예상 원가 · 제경비 포함 ${fmt(R.exec)}원 · ${fmt(R.perWp.exec, 1)} 원/Wp · 원가율 ${fmtPct(R.supply ? R.exec / R.supply : 0, 1)}`],
    ['', '이익', fmtEok(R.profit), `<span class="${mcls}">${fmtPct(R.margin, 1)}</span>`,
      `예상 이익 ${fmt(R.profit)}원 · 이익률 ${fmtPct(R.margin, 2)} (공급가액 대비)`],
    ['cap', '', fmt(V.dcMWp, 2) + ' MWp', '',
      `설비용량 · 모듈 ${fmt(V.modules)}장 · 인버터 ${fmt(V.inverters)}대 · 부지 ${fmt(V.areaPy)}평 (${fmt(V.areaM2)}㎡) · 연계 ${S.P.design.gridKV}kV`],
  ];
  $('#kpis').innerHTML = tiles.map(([cls, k, v, s, tip]) => `<div class="kpi ${cls}" title="${esc(tip)}">${k ? '<div class="k">' + k + '</div>' : ''}<div class="vs"><span class="v">${v}</span>${s ? '<span class="s">' + s + '</span>' : ''}</div></div>`).join('');
  const cap = $('#plantCapacity'); if (cap) cap.innerHTML = plantCapacity(V);
}
/* 금액 ÷ 설비용량: MWp 당 억원 (소수 둘째 자리) */
function eokPerMWp(amount, V) { return V.dcMWp > 0 ? fmtFixed(amount / 1e8 / V.dcMWp, 2) : '–'; }
function renderTabs() {
  const current = STEPS.find(s => s[1].some(t => t[0] === S.tab)) || STEPS[0];
  $('#steps').innerHTML = STEPS.map(([title, tabs], i) =>
    `<button type="button" data-step="${tabs[0][0]}" aria-current="${current[1] === tabs}"><i>0${i+1}</i>${title}</button>`).join('');
  $('#tabs').innerHTML = current[1].map(([id, label]) =>
    `<button type="button" class="tab" role="tab" id="tab-${id}" aria-selected="${S.tab === id}" data-tab="${id}">${label}</button>`).join('');
  const selected=$('#tabs [aria-selected=true]');
  if(selected)$('#tabs').scrollLeft=selected.offsetLeft-($('#tabs').clientWidth-selected.offsetWidth)/2;
}
$('#tabs').addEventListener('keydown',e=>{
  if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
  const tabs=$$('#tabs [role=tab]'),i=tabs.indexOf(e.target);
  if(i<0||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
  const id=tabs[next].id;
  tabs[next].click();document.getElementById(id)?.focus({preventScroll:true});
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab],[data-step]'); if (!t) return;
  S.tab = t.dataset.tab || t.dataset.step; try { sessionStorage.setItem(LS + 'tab', S.tab); } catch (er) { /* 무시 */ }
  render(); window.scrollTo({ top: 0 });
});

function render() { renderTabs(); renderPanel(); }
function renderPanel() {
  if (S.tab === 'price') S.tab = 'quote';   // 예전 '견적 산출' 탭은 견적서 작성에 합쳐짐
  if (DESK?.exchange) pvExchange.projectChanged();
  if (!TABS.some(t => t[0] === S.tab)) S.tab = 'design';
  const fn = { design: renderDesign, wiring: renderWiring, elec: renderElec, boq: renderBoq, quote: renderQuote, actual: renderActual, lib: renderLib }[S.tab] || renderDesign;
  const go = () => {
    $('#panel').setAttribute('aria-labelledby', 'tab-' + S.tab);
    $('#panel').innerHTML = fn();
    if (S.tab === 'quote') renderDocOnly();
    wireShow(S.tab === 'wiring');
    paint();
  };
  if (typeof keepFocus === 'function') keepFocus(go); else go();
}
