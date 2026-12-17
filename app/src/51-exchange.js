/* ───────────── AI 연결 ─────────────
   이 PC의 Claude · ChatGPT(Codex)가 지금 열린 견적과 배치 · 전선을 조회하고 변경안을 낸다.
   연결해 둔 동안에만, 조회 요청이 왔을 때만 자료를 만든다.
   사업명 · 수신처 · 거래처 · 담당자 · 도면 원본과 좌표는 내보내지 않는다.
   변경안은 이 프로그램이 다시 계산해 전후 금액을 보여 주고, 사용자가 채택해야 반영된다. */

/* 견적 쪽 자료: 배선안이 없어도 만들 수 있다 */
const AI_CONDITIONS = {
  dcMWp: ['목표 DC 용량', 'MWp', 5], modPerStr: ['스트링당 모듈', '장', 0], months: ['공사기간', '개월', 1],
  lineKm: ['선로 거리', 'km', 2], cableSlack: ['케이블 여장률', '%', 1], gridKV: ['연계 전압', 'kV', 1],
};
const aiPct = v => Math.round(v * 1e6) / 1e4;
// 계산기가 남긴 끝자리(99989.76000000001)를 정리한다. 보내는 글자 수도 준다
const aiTidy = o => JSON.parse(JSON.stringify(o, (k, v) => typeof v !== 'number' || Number.isInteger(v) ? v : Math.abs(v) >= 1000 ? Math.round(v * 100) / 100 : +v.toPrecision(6)));
function aiEquip(kind, x) {
  return kind === 'mod' ? { id: x.id, name: equipLabel(kind, x), watt: x.w } : { id: x.id, name: equipLabel(kind, x), type: x.type === 'central' ? 'central' : 'string', kw: x.kw };
}
function aiTotals(R) {
  return { supplyWon: R.supply, execWon: R.exec, profitWon: R.profit, marginPct: aiPct(R.margin),
    supplyEokPerMWp: +(R.supply / 1e8 / R.V.dcMWp).toFixed(4), execEokPerMWp: +(R.exec / 1e8 / R.V.dcMWp).toFixed(4) };
}
function aiEstimate() {
  const P = S.P, R = S.R, V = R.V, d = P.design, w = wireOn(d), mod = equipCurrent('mod'), inv = equipCurrent('inv');
  return {
    estimate: { ...aiTotals(R), directCostWon: R.cost, overheadWon: R.riskTotal, baseMarkupPct: +P.pricing.markup || 0,
      roundingWon: R.rounding, discountWon: R.discount, vatWon: R.vat, totalWithVatWon: R.total,
      categories: R.priceRows.map(r => ({ id: r.id, name: r.name, costWon: r.base, quoteWon: r.price, markupPct: aiPct(r.mk), effectiveMarkupPct: aiPct(r.mkEff) })),
      overheads: P.risk.filter(x => x.on !== false).map(x => ({ name: x.name, pct: +x.pct || 0 })) },
    conditions: { targetDcMWp: +d.dcMWp, dcMWp: V.dcMWp, modules: V.modules, moduleWatt: +d.modW, modPerStr: +d.modPerStr, strings: V.strings,
      inverterType: d.inv, inverterKw: V.invKW, inverters: V.inverters, months: +d.months, gridKV: +d.gridKV, lineKm: +d.lineKm, line: d.lineType === 'ug' ? '지중' : '가공',
      cableSlack: +d.cableSlack, areaPyeong: Math.round(V.areaPy), stations: V.stations, stationMVA: +V.stationMVA.toFixed(3), feeders: V.feeders, trenchM: Math.round(V.trenchM),
      wiring: w ? `배선안 ${wireLabel(w.name)} 반영${wireStale() ? ' · 재계산 전' : ''}` : '평균 길이 가정' },
    equipment: { module: mod ? mod.id : null, inverter: inv ? inv.id : null,
      modules: equipList('mod').filter(x => equipUsable('mod', x)).map(x => aiEquip('mod', x)), inverters: equipList('inv').filter(x => equipUsable('inv', x)).map(x => aiEquip('inv', x)) },
    items: P.items.filter(it => it.on !== false).map(it => {
      const r = R.rows[it.id];
      return { id: it.id, category: it.cat, name: it.name, spec: it.spec, unit: it.unit, qty: r.qty, autoQty: r.auto, unitPriceWon: r.unit, amountWon: r.amt,
        markupPct: aiPct(r.mk), quoteUnitWon: r.qUnit, quoteWon: r.qAmt, ...(r.err ? { error: r.err } : {}) };
    }),
  };
}

/* 변경안 하나를 견적 사본(또는 채택할 때는 견적 자체)에 넣는다. 돌려주는 값은 [이름, 현재, 제안] 줄 */
function aiApply(P, R, p) {
  const rows = [], d = P.design, pr = P.pricing;
  const add = (name, before, after) => { if (before !== after) rows.push([name, before, after]); };
  const item = id => { const it = P.items.find(x => x.id === id && x.on !== false); if (!it) throw new Error('원가 항목 확인 · ' + id); return it; };
  if (p.kind === 'price') p.changes.forEach(c => {
    const it = item(c.target);
    add(`${it.name} 단가 (원/${it.unit})`, fmtUnitPrice(+it.p || 0), fmtUnitPrice(c.value)); it.p = c.value;
  });
  else if (p.kind === 'qty') p.changes.forEach(c => {
    const it = item(c.target), r = R.rows[it.id], next = c.auto ? null : c.value;
    if (c.auto ? r.auto : !r.auto && +it.q === next) return;
    let auto = 0; if (c.auto) { try { auto = autoQty(it, R.V); } catch (e) { throw new Error('자동 수량 계산 불가 · ' + it.name); } }
    rows.push([`${it.name} 수량 (${it.unit})`, (r.auto ? '자동 ' : '') + fmtQty(r.qty), c.auto ? '자동 ' + fmtQty(auto) : fmtQty(next)]); it.q = next;
  });
  else if (p.kind === 'margin') {
    // 기본 마진율을 먼저 바꾼다. 공종 마진율은 기본 마진율과의 차이로 저장되므로 같이 바꿀 때 순서가 중요하다
    [...p.changes].sort((a, b) => (b.target === 'base') - (a.target === 'base')).forEach(c => {
      const base = +pr.markup || 0, cat = R.priceRows.find(r => r.id === c.target);
      if (c.target === 'base') { add('기본 마진율 (%)', fmt(base, 2), fmt(c.value, 2)); pr.markup = c.value; return; }
      if (cat) {
        pr.adj = pr.adj || {};
        const cur = base + (+pr.adj[cat.id] || 0), next = c.auto ? base : c.value;
        add(`${cat.name} 마진율 (%)`, fmt(cur, 2), fmt(next, 2)); pr.adj[cat.id] = Math.round((next - base) * 1e4) / 1e4; return;
      }
      const it = item(c.target), cur = hasMg(it) ? +it.mg : base + (+((pr.adj || {})[it.cat]) || 0);
      if (c.auto && !hasMg(it)) return;
      rows.push([`${it.name} 마진율 (%)`, fmt(cur, 2), c.auto ? '공종 마진율' : fmt(c.value, 2)]); it.mg = c.auto ? null : c.value;
    });
  } else if (p.kind === 'condition') p.changes.forEach(c => {
    const [label, unit, dec] = AI_CONDITIONS[c.target];
    if (d.mixed && ['dcMWp', 'modPerStr'].includes(c.target)) throw new Error(label + ' · 혼합 직렬 · 어레이에서 변경');
    if (d.plantBy === 'custom' && c.target === 'dcMWp') throw new Error(label + ' · 발전소별 용량에서 변경');
    add(`${label} (${unit})`, fmt(+d[c.target], dec), fmt(c.value, dec)); d[c.target] = c.target === 'gridKV' ? String(c.value) : c.value;
  });
  else if (p.kind === 'equip') p.changes.forEach(c => {
    const kind = c.target === 'module' ? 'mod' : 'inv', x = equipList(kind).find(v => v.id === c.to), K = EQUIP_KINDS[kind];
    if (!x || !equipUsable(kind, x)) throw new Error('등록 장비 확인 · ' + c.to);
    if (d.mixed) throw new Error('혼합 직렬 · 어레이에서 변경');
    const cur = equipList(kind).find(v => equipFits(kind, v, d));
    add(K.label, cur ? equipLabel(kind, cur) : kind === 'mod' ? fmt(+d.modW, 1) + ' Wp 직접 입력' : fmt(d.inv === 'central' ? +d.invKWc : +d.invKWs, 1) + ' kW 직접 입력', equipLabel(kind, x));
    equipApply(kind, x, d);
  });
  return rows;
}
/* 변경안을 사본에서 계산한다. 지금 견적은 그대로 둔다 */
function aiTrial(p) {
  const P = Object.assign({}, S.P, clone({ design: S.P.design, items: S.P.items, pricing: S.P.pricing, risk: S.P.risk, cats: S.P.cats }));
  const R0 = S.R, rows = aiApply(P, R0, p);
  if (!rows.length) throw new Error('현재 조건과 동일');
  const R = compute(P), notes = [], design = p.kind === 'condition' || p.kind === 'equip';
  P.items.forEach(it => { if (R.rows[it.id].err) notes.push('수량 계산 불가 · ' + it.name); });
  if (design) {
    if (wireOn(S.P.design)) notes.push('배선안 재계산 전 · 케이블 물량은 용량 비례 환산값');
    if (p.kind === 'equip') notes.push('단가는 현재 값 그대로');
    const P0 = S.P, R1 = S.R; let over = null;
    S.P = P; S.R = R; try { over = equipOver(); } finally { S.P = P0; S.R = R1; }
    if (over) notes.push(`스트링 ${fmt(over.n)}장 개방전압 ${fmt(over.v, 0)} V > ${fmt(over.lim)} V · 최대 ${fmt(over.max)}장`);
  }
  if (R.margin < 0) notes.push('견적가가 원가보다 낮음');
  const now = new Map(R0.priceRows.map(r => [r.id, r]));
  return { rows, notes, before: aiTotals(R0), after: aiTotals(R),
    categories: R.priceRows.filter(r => { const a = now.get(r.id); return !a || a.base !== r.base || a.price !== r.price; })
      .map(r => ({ id: r.id, name: r.name, costWon: [now.get(r.id)?.base || 0, r.base], quoteWon: [now.get(r.id)?.price || 0, r.price] })) };
}


/* ── 배치 · 전선 쪽 자료 ── */
const AI_CATS = { dcString: 'DC 스트링', dcMain: 'DC 간선', lv: '저압 AC', mv: '22.9kV' };
const AI_PLACE = { center: '어레이 내부', roadside: '도로변', auto: '비용 최적', station: '수배전반 옆' };
const AI_TOPOLOGY = { radial: '방사형', chain: '직렬', loop: '루프' };
const AI_SUBSTATION = { S: '남측 중앙', N: '북측 중앙', E: '동측 중앙', W: '서측 중앙', SW: '남서 모서리', SE: '남동 모서리', NW: '북서 모서리', NE: '북동 모서리', C: '어레이 중심', custom: '직접 지정' };
const AI_SIZE = { min: '자동', econ: '경제 굵기' };
// 사용자가 지은 이름에는 사업명이 들어갈 수 있어, 기본 이름이 아니면 차례로 부른다
function aiPlanName(name, i) { const t = wireLabel(name); return /^(?:[A-Z]|AI)안(?: \d{1,3})?$/.test(t) ? t : (i + 1) + '번째 안'; }
/* 배선안 p 에서 바꿔 볼 수 있는 것: 이름 · 지금 값 · 고를 값(choices) 또는 범위(range) · 배치 화면에 넘길 값(put) */
function aiSettings(p) {
  const central = p.inverter.type === 'central', out = {};
  const pick = (id, name, now, choices, path) => { out[id] = { name, now, choices, show: v => choices[v], put: v => ({ [path]: v }) }; };
  const num = (id, name, unit, now, range, path) => { out[id] = { name: `${name} (${unit})`, now, range, show: v => fmt(v, 2), put: v => ({ [path]: v }) }; };
  const place = Object.assign({}, AI_PLACE); if (central) delete place.station;
  pick('placement', (central ? '접속반' : '인버터') + ' 위치', p.inverter.placement, place, 'inverter.placement');
  if (!S.R.V.plants) num('stations', '수배전반', '대', p.station.count, [1, 400], 'station.count');
  pick('topology', '22.9kV 구성', p.mv.topology, AI_TOPOLOGY, 'mv.topology');
  num('feederMva', '피더 한도', 'MVA', p.mv.feederMaxMva, [1, 200], 'mv.feederMaxMva');
  pick('substation', '변전소 위치', p.mv.substation.preset, AI_SUBSTATION, 'mv.substation.preset');
  ['dcString', central ? 'dcMain' : 'lv', 'mv'].forEach(k => {
    const c = p.cables[k], path = 'cables.' + k, fams = Wire.catalog.filter(f => f.use.includes(k));
    pick(k + '.family', AI_CATS[k] + ' 종류', c.family, Object.fromEntries(fams.map(f => [f.id, f.short.replace(/\/AL$/, '') + (f.material === 'Al' ? ' 알루미늄' : ' 동')])), path + '.family');
    out[k + '.size'] = { name: AI_CATS[k] + ' 굵기', now: c.mode === 'fixed' ? c.size : c.mode, choices: AI_SIZE, sizes: (fams.find(f => f.id === c.family) || { sizes: [] }).sizes,
      show: v => AI_SIZE[v] || v + '㎟', put: v => (AI_SIZE[v] ? { [path + '.mode']: v } : { [path + '.mode']: 'fixed', [path + '.size']: v }) };
    num(k + '.vdLimit', AI_CATS[k] + ' 전압강하 한도', '%', c.vdLimit, [0.1, 20], path + '.vdLimit');
  });
  return out;
}
/* 안 x 를 견적에 반영했을 때의 전선 물량과 금액 */
function aiPlanCost(x, id) {
  const t = wireTry(x, id), b = wireBill(t);
  return { bill: b, sum: { cableKm: b.km, cableWon: b.wire, layingWon: b.lay, accessoriesWon: b.acc, trenchKm: b.trenchKm, trenchWon: b.trench, wiringTotalWon: b.all,
    stations: x.counts.stations, feeders: x.counts.feeders, directCostWon: t.R.cost, ...aiTotals(t.R) } };
}
/* list: 모든 안 [{ id, name, x }] · id: 지금 보는 안 */
function aiWiring(list, id) {
  const cur = list.find(p => p.id === id), x = cur.x, w = wireOn(S.P.design), cost = new Map(list.map(p => [p.id, aiPlanCost(p.x, p.id)]));
  const set = aiSettings(x.plan.params), applied = w && list.findIndex(p => p.id === w.id);
  return {
    plan: aiPlanName(cur.name, list.indexOf(cur)), planId: id,
    appliedToEstimate: !w ? null : applied >= 0 ? aiPlanName(list[applied].name, applied) : '목록에 없는 안', shownPlanIsApplied: wireIsApplied(x) && !wireStale(),
    ...(wireGap(x) ? { note: wireGap(x) + ' · 이대로는 견적에 반영할 수 없음' } : {}),
    layout: { dcMWp: x.capacity.dcKwp / 1000, strings: x.counts.strings, ...(x.inverter.type === 'central' ? { combiners: x.counts.combiners } : { inverters: x.counts.inverters }), stations: x.counts.stations, feeders: x.counts.feeders,
      siteHa: x.site.areaM2 / 1e4, parcels: wireParcels(x) || undefined, trenchKm: x.trench.totalM / 1000, drawing: !!x.site.drawing },
    cables: cost.get(id).bill.rows.map(r => ({ section: AI_CATS[r.cat], spec: r.name, km: r.km, wonPerM: r.unit, amountWon: r.amt })),
    costIfApplied: cost.get(id).sum,
    plans: list.map((p, i) => ({ planId: p.id, plan: aiPlanName(p.name, i), ...cost.get(p.id).sum })),
    settings: Object.fromEntries(Object.entries(set).map(([k, s]) => [k, { name: s.name, now: s.now, ...(s.choices ? { choices: s.choices } : {}), ...(s.sizes ? { sizesMm2: s.sizes } : {}), ...(s.range ? { range: s.range } : {}) }])),
  };
}
/* 배선안 변경 제안 → [이름, 현재, 제안] 줄과 배치 화면에 넘길 값 */
function aiWirePatch(params, changes) {
  const set = aiSettings(params), rows = [], patch = {}, fam = {};
  changes.forEach(c => { if (/\.family$/.test(c.target)) fam[c.target.split('.')[0]] = c.to; });
  changes.forEach(c => {
    const s = Object.prototype.hasOwnProperty.call(set, c.target) ? set[c.target] : null, v = 'to' in c ? c.to : c.value, k = c.target.split('.')[0];
    if (!s) throw new Error('이 배선안에서 바꿀 수 없는 조건 · ' + c.target);
    const sizes = s.sizes && fam[k] ? (Wire.catalog.find(f => f.id === fam[k]) || s).sizes : s.sizes;
    if ('to' in c ? !s.choices || !Object.prototype.hasOwnProperty.call(s.choices, v) || v === 'custom' : sizes ? !sizes.includes(v) : !s.range || v < s.range[0] || v > s.range[1]) throw new Error(s.name + ' · 값 확인');
    if (v === s.now) return;
    rows.push([s.name, s.show(s.now), s.show(v)]); Object.assign(patch, s.put(v));
  });
  if (!rows.length) throw new Error('현재 조건과 동일');
  return { rows, patch };
}

const pvExchange = (() => {
  if (!DESK?.exchange) return null;
  const send = (...args) => DESK.exchange(...args);
  const badge = document.createElement('button');
  badge.id = 'pvAi'; badge.type = 'button'; badge.title = 'Claude · ChatGPT 연결';
  $('#pvManual').before(badge);
  let live = null, dlg = null, info = null, opening = false, listening = false;
  const linked = () => !!info && (info.clients.some(c => c.state === 'on') || !!lsGet('ai.other'));
  const same = q => q === live && q.project === S.P.id;
  const current = q => same(q) && q.stamp === S.P.updatedAt && (!q.wired || q.source === Wire.last && q.key === Wire.sentKey && q.plan === Wire.lastId);
  const invoke = (q, act, body) => send(act, q.session, body && aiTidy(body));
  async function listen() {
    try { await send('listen', linked()); listening = linked(); } catch { listening = false; }
    if (!listening) await stop();
    paint();
  }
  async function boot() {
    try { info = await send('info'); } catch { return paint(); }
    await listen();
  }
  DESK.onDesignRequest?.(() => {
    if (!linked() || !S.P) return;
    if (live && same(live)) tick(live);
    else if (!live) start().catch(() => { listening = false; paint(); });
  });
  function projectChanged() { if (live && !same(live)) { stop(); dlg?.close(); } }
  function label(q, text) { q.status = text; paint(); }

  /* 배선안 변경 제안: 배치 화면이 다시 배치 · 계산한 물량을 견적 사본에 반영해 본다 */
  async function wireTrial(q, x) {
    if (!q.wired) throw new Error(q.reason || '배치 계산 중');
    const p = x.proposal, id = p.plan || q.plan, i = q.list.findIndex(v => v.id === id), from = q.list[i];
    if (!from) throw new Error('배선안 확인 · ' + p.plan);
    const { rows, patch } = aiWirePatch(from.x.plan.params, p.changes);
    const used = new Set(q.list.map(v => wireLabel(v.name)));
    let name = 'AI안'; for (let n = 2; used.has(name); n++) name = 'AI안 ' + n;
    const t = await wireAsk('trial', { id, patch, name });
    if (!current(q)) return;
    const blocks = !wireFull(t.export) ? ['배치할 수 없는 조건'] : t.export.counts.strings !== from.x.counts.strings ? [`배치 ${fmt(t.export.counts.strings)} / 현재 ${fmt(from.x.counts.strings)}스트링`] : [];
    Object.assign(x, { rows, blocks, notes: t.notes || [], base: aiPlanName(from.name, i), trial: { id, patch, name }, fp: wireFp(t.export) });
    if (!wireFull(t.export)) return;
    const now = aiPlanCost(from.x, id), next = aiPlanCost(t.export, id);
    x.before = now.sum; x.after = next.sum;
    x.cables = next.bill.rows.map(r => ({ section: AI_CATS[r.cat], spec: r.name, km: r.km, wonPerM: r.unit, amountWon: r.amt }));
  }
  async function calculate(q, item) {
    const x = { request: item.request, revision: q.revision, proposal: item.proposal, status: 'calculating', blocks: [], notes: [] };
    q.result = x; paint();
    try {
      if (item.error) throw new Error(item.error);
      if (x.proposal.kind === 'wiring') await wireTrial(q, x);
      else Object.assign(x, aiTrial(x.proposal));
      if (!current(q)) return;
      x.status = x.blocks.length ? 'blocked' : 'review';
    } catch (e) { x.status = 'blocked'; x.blocks = [e.message]; }
    if (!current(q)) return;
    if (!await report(q, x)) q.result = null;
    paint();
  }
  function report(q, x) {
    const { request, revision, status, proposal, base, rows, before, after, categories, cables, blocks, notes } = x;
    return invoke(q, 'result', { request, revision, status, proposal, basePlan: base, changes: rows, before, after, categories, cables, blocks, notes });
  }

  /* 자료 내보내기: 견적을 먼저 내보내고 배치 · 전선은 모든 안의 계산이 끝나면 붙인다 */
  async function attachWiring(q) {
    if (Wire.projId !== q.project || !Wire.frame) wireLoad(true);
    if (Wire.failed) throw new Error('배치 화면 확인');
    if (!Wire.ready || !Wire.last || !S.P.wiring?.state) return;
    wireSend('design');
    const key = Wire.sentKey, list = [];
    for (const sc of S.P.wiring.state.scenarios) {
      const m = await wireAsk('eval', { id: sc.id });
      if (!same(q) || q.stamp !== S.P.updatedAt || key !== Wire.sentKey) return;
      if (m.export && m.export.plan && wireFull(m.export)) list.push({ id: sc.id, name: sc.params.name, x: m.export });
    }
    const plan = Wire.lastId;
    if (!list.some(p => p.id === plan)) throw new Error('지금 보는 안을 배치할 수 없는 조건');
    const data = aiWiring(list, plan);
    Object.assign(q, { key, list, plan, source: Wire.last });
    await invoke(q, 'wiring', { revision: q.revision, ...data });
    q.wired = true;
    label(q, `원가 항목 ${fmt(q.items)} · 배선안 ${fmt(list.length)}`);
  }
  async function tick(q) {
    if (!same(q) || q.busy) return;
    q.busy = true;
    try {
      if (q.revision && !current(q)) { q.revision = null; q.result = null; label(q, '갱신 중'); await invoke(q, 'invalidate'); }
      if (!same(q)) return;
      if (!q.revision) {
        const data = aiEstimate();
        Object.assign(q, { stamp: S.P.updatedAt, wired: false, reason: '', list: [], source: null, items: data.items.length });
        q.revision = await invoke(q, 'publish', data);
        label(q, `원가 항목 ${fmt(q.items)} · 배치 계산 중`);
      }
      if (!q.wired && !q.reason) {
        try { await attachWiring(q); }
        catch (e) { if (same(q) && q.stamp === S.P.updatedAt) { q.reason = e.message; await invoke(q, 'wiring', { revision: q.revision, reason: e.message }); } }
      }
      if (!current(q)) return;
      const it = await invoke(q, 'poll', { revision: q.revision });
      if (!current(q)) return;
      if (it?.idle) { if (!active(q)) await stop(); return; }
      if (!it) { if (q.result) { q.result = null; paint(); } }
      else if (it.proposal || it.error) await calculate(q, it);
    } catch (e) {
      if (same(q)) { q.result = null; label(q, e.message); q.revision = null; }
    } finally { q.busy = false; }
  }
  async function start() {
    if (live || opening || !linked()) return;
    opening = true;
    const project = S.P.id;
    let session;
    try { session = await send('start'); } finally { opening = false; }
    const q = live = { project, session, status: '견적 준비 중' };
    if (!linked() || !same(q)) return stop();
    q.timer = setInterval(() => tick(q), 950);
    paint(); tick(q);
  }
  async function stop() {
    const q = live;
    if (!q) return;
    live = null; clearInterval(q.timer);
    paint();
    try { await invoke(q, 'stop'); } catch { /* 이미 끝난 연결 */ }
  }
  async function decide(q, x, take) {
    if (!q || q.result !== x || !x || q.busy || !current(q) || x.revision !== q.revision) throw new Error('견적 또는 제안 변경 · 다시 확인');
    if (!take) { x.status = 'dismissed'; paint(); await report(q, x); return; }
    if (x.status !== 'review') throw new Error('계산을 마친 뒤 다시 확인');
    q.busy = true;
    try {
      const valid = await invoke(q, 'check', { revision: q.revision, request: x.request });
      if (!valid || !current(q) || q.result !== x) throw new Error('새 제안 또는 견적 변경 · 다시 확인');
      if (x.trial) {
        const r = await wireAsk('trial', { ...x.trial, save: true });
        if (wireFp(r.export) !== x.fp) throw new Error('배치 조건 변경 · 다시 확인');
        x.status = 'accepted'; await report(q, x);
        q.result = null; dlg?.close();
        S.tab = 'wiring'; render();
        toast(`${r.name} 추가 · 견적 반영 전`);
      } else {
        x.status = 'accepted'; await report(q, x);
        const P = S.P, before = clone({ design: P.design, items: P.items, pricing: P.pricing });
        aiApply(P, S.R, x.proposal);
        recompute(); touch(); q.result = null;
        dlg?.close(); render();
        toast(`AI 제안 적용 · ${fmt(x.rows.length)}건 · 견적가 ${fmtEok(S.R.supply)}`, '되돌리기', () => { if (S.P !== P) return; Object.assign(P, before); recompute(); touch(); render(); });
      }
    } finally { q.busy = false; }
  }
  const active = q => ['dismissed', 'accepted'].includes(q?.result?.status) ? null : q?.result;

  /* 화면 */
  const table = (heads, rows) => '<table><thead><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(v => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  function preview(x) {
    if (!x) return '';
    if (x.status === 'calculating') return '<p>변경안 계산 중…</p>';
    const money = [['execWon', '원가 (억원)', 2, 1e8], ['supplyWon', '견적가 (억원)', 2, 1e8]];
    const terms = x.trial ? [['cableKm', '전선 길이 (km)', 1, 1], ['cableWon', '전선값 (억원)', 2, 1e8], ['wiringTotalWon', '전선 · 포설 · 트렌치 (억원)', 2, 1e8], ['trenchKm', '트렌치 (km)', 2, 1], ['stations', '수배전반 (대)', 0, 1], ['directCostWon', '직접 원가 (억원)', 2, 1e8], ...money]
      : [...money.reverse(), ['profitWon', '이익 (억원)', 2, 1e8], ['marginPct', '이익률 (%)', 2, 1], ['supplyEokPerMWp', '견적가 (억원/MWp)', 3, 1]];
    const delta = x.after ? table(['비교', x.base || '현재', '제안', '증감'], terms.map(([k, t, n, u]) => {
      const a = x.before[k] / u, b = x.after[k] / u, g = +(b - a).toFixed(n);
      return [t, fmtFixed(a, n), fmtFixed(b, n), g ? (g > 0 ? '+' : '−') + fmtFixed(Math.abs(g), n) : '동일'];
    })) : '';
    return '<h3>AI 제안' + (x.rows ? ' · ' + x.rows.length + '건' : '') + '</h3>' +
      (x.rows ? '<div class="extScroll">' + table(['변경 항목', '현재', '제안'], x.rows) + '</div>' : '') + delta +
      (x.blocks.length ? '<p class="extError">보류　' + esc(x.blocks.join(' · ')) + '</p>' : '') +
      (x.notes.length ? '<p>확인　' + esc(x.notes.join(' · ')) + '</p>' : '') +
      '<footer><button class="btn" data-ext="dismiss">제안 닫기</button>' +
      (x.status === 'review' ? `<button class="btn primary" data-ext="accept">${x.trial ? '새 배선안으로 추가' : '견적에 적용'}</button>` : '') + '</footer>';
  }
  function clientRow(c) {
    const on = c.state === 'on', text = { none: '설치 안 됨', off: '연결 안 됨', on: '연결됨', moved: '다시 연결 필요', other: '직접 넣은 설정 있음', error: c.error || '설정 파일 확인' }[c.state];
    return `<section class="${on ? 'on' : ''}"><b>${esc(c.title)}</b><span>${esc(c.fresh && on ? '연결됨 · ' + c.restart : text)}</span>${
      on ? `<button class="btn" data-ext="disconnect" data-client="${c.id}">해제</button>`
        : `<button class="btn primary" data-ext="connect" data-client="${c.id}" ${['off', 'moved'].includes(c.state) ? '' : 'disabled'}>연결</button>`}</section>`;
  }
  function paint() {
    const q = live, x = active(q);
    badge.classList.toggle('on', listening); badge.classList.toggle('extReady', !!x);
    badge.textContent = x ? (x.status === 'calculating' ? 'AI 제안 계산 중' : x.status === 'review' ? 'AI 제안 1' : 'AI 제안 보류') : 'AI 연결';
    if (!dlg) return;
    const state = !linked() ? '꺼짐' : !listening ? '연결 대기 실패' : q ? q.status : '조회 대기';
    dlg.innerHTML = `<header><strong>AI 연결</strong><button data-ext="close" aria-label="닫기">✕</button></header>
      <div class="extPad">${(info?.clients || []).map(clientRow).join('')}
      <section><b>상태</b><span role="status">${esc(state)}</span></section>
      ${preview(x)}
      <details ${dlg.more ? 'open' : ''}><summary>다른 프로그램</summary>
      <section><b>로컬 MCP 설정</b><button class="btn" data-ext="mcp">설정 복사</button>${lsGet('ai.other') ? '<button class="btn" data-ext="otherOff">대기 끄기</button>' : ''}</section>
      <section><b>작업 폴더</b><button class="btn" data-ext="path">경로 복사</button><button class="btn" data-ext="folder">폴더 열기</button></section>
      </details>
      <small id="extNotice" role="status" title="사업명 · 수신처 · 거래처 · 담당자 · 도면 원본과 좌표는 제외">조회 범위　견적 금액 · 원가 항목과 단가 · 마진율 · 배치 · 전선 물량과 금액</small></div>`;
    dlg.onclick = async ev => {
      const b = ev.target.closest('[data-ext]'); if (!b) return;
      const action = b.dataset.ext, feedback = s => { const n = $('#extNotice'); if (n) n.textContent = s; };
      b.disabled = true;
      try {
        if (action === 'close') return dlg.close();
        if (action === 'connect' || action === 'disconnect') {
          await send(action, b.dataset.client);
          const before = info; info = await send('info');
          for (const c of info.clients) c.fresh = c.id === b.dataset.client ? action === 'connect' : before?.clients.find(v => v.id === c.id)?.fresh;
          return await listen();
        }
        if (action === 'accept' || action === 'dismiss') return await decide(q, x, action === 'accept');
        if (action === 'otherOff') { lsSet('ai.other', false); return await listen(); }
        if (action === 'folder') { const err = await send('folder'); if (err) feedback(err); return; }
        if (action === 'path') { await DESK.copyText(info.dir); feedback('작업 폴더 경로 복사 완료'); return; }
        await DESK.copyText(JSON.stringify({ mcpServers: { 'pv-estimator': info.config } }, null, 2));
        lsSet('ai.other', true); await listen(); feedback('이 PC의 MCP 설정 복사 완료');
      } catch (e) { feedback(String(e?.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); }
      finally { b.disabled = false; }
    };
    dlg.querySelector('details').ontoggle = ev => { if (dlg) dlg.more = ev.target.open; };
  }
  async function open() {
    if (dlg?.open) return;
    try { const was = info; info = await send('info'); for (const c of info.clients) c.fresh = was?.clients.find(v => v.id === c.id)?.fresh; } catch (e) { toast('AI 연결 정보를 읽지 못했습니다'); return; }
    const d = dlg = document.createElement('dialog');
    d.id = 'pvExchange'; d.setAttribute('aria-label', 'AI 연결');
    d.onclose = () => { if (dlg === d) dlg = null; d.remove(); };
    document.body.append(d); paint(); d.showModal();
    if (listening !== linked()) listen();
  }
  badge.onclick = open;
  paint();
  return { open, projectChanged, boot, state: () => ({ listening, live: !!live, status: live?.status, result: live?.result?.status }) };
})();
