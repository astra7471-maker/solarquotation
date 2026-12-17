/* ───────────── 케이블 단가: 조달청 비교 · 조회 · 프로젝트 적용 ───────────── */

/* 조달청 단가 (cable_list.go): 베텔게우스의 시설공통자재 목록에서 같은 선종의 공식 대비 비율 */
const CableList = { by: null, rev: -1, mrev: -1 };
function cableListKeyOf(c) { return c.family + '|' + (c.family === 'bare' && !c.al ? 'CU' : cableTypeKey(c.type)) + '|' + (c.al ? 1 : 0); }
function cableListPoints() {
  const D = Betel.data;
  if (!D) return null;
  if (CableList.by && CableList.rev === Betel.rev && CableList.mrev === Metals.rev) return CableList.by;
  const by = {};
  D.items.forEach(row => {
    const d = D.docs[row[0]];
    if (!d || d[7] !== '기준' || d[8] !== '물품') return;
    const m = cableMarketOf(d[3]); if (!m) return;
    const sc = betelUnitScale(row[3]);
    const price = betelUnitPrice(row) / sc[1];
    if (sc[0] !== 'm' || !(price > 0) || betelBasis(row) !== 'mat') return;
    const c = parseCable(row[1], row[2]);
    if (!c || !cablePowered(c)) return;
    const fit = fitCable(c, m, MAKER_NONE).price;
    if (fit > 0) (by[cableListKeyOf(c)] = by[cableListKeyOf(c)] || []).push({ c, month: validMonth(d[3]) ? d[3].slice(0, 7) : '', ratio: price / fit });
  });
  Object.values(by).forEach(pts => pts.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0) || a.c.cores - b.c.cores || a.c.area - b.c.area || a.ratio - b.ratio));
  CableList.by = by; CableList.rev = Betel.rev; CableList.mrev = Metals.rev;
  return by;
}
function cableListReads(a, b, month) {
  const aIn = a.month <= month, bIn = b.month <= month;
  if (aIn !== bIn) return aIn;
  if (a.month !== b.month) return aIn ? a.month > b.month : a.month < b.month;
  return a.ratio > b.ratio;
}
function cableListPrice(c, month) {
  const all = cableListPoints(), pts = all && all[cableListKeyOf(c)], m = cableMarketOf(month);
  if (!pts || !pts.length || !m || !(c.area > 0) || !(c.cores > 0)) return null;
  month = month.slice(0, 7);
  let best = -1, bestD = 0;
  pts.forEach((p, i) => {
    const d = Math.abs(Math.log(p.c.area / c.area)) + Math.abs(Math.log(p.c.cores / c.cores));
    if (best < 0 || d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && cableListReads(p, pts[best], month))) { best = i; bestD = d; }
  });
  return [pts[best].ratio * fitCable(c, m, MAKER_NONE).price, bestD <= 1e-9];
}

/* 조회: 예상·목표·판매처별·조달청·1년 전 */
function cablePriceOf(c, seller, month) {
  if (!validMonth(month)) month = monthNow();
  const m = cableMarketOf(month); if (!m) return null;
  const q = priceCable(c, m, seller);
  const p = { family: c.family, type: c.type, volt: c.volt, cores: c.cores, area: c.area, al: c.al, maker: makerWord(seller.maker), month: month.slice(0, 7),
    metalWon: q.metalWon, workWon: q.workWon, price: q.price, target: cableTarget(q.price, c.al), how: cableHow(q), m, list: 0, listNear: false, bySeller: [] };
  const lp = cableListPrice(c, month); if (lp) { p.list = lp[0]; p.listNear = !lp[1]; }
  if (seller.maker === MAKER_CHINA || cableSellerFactor(c, { maker: MAKER_NONE, channel: CH_DIRECT }) === 1) return p;
  const makers = seller.maker !== MAKER_NONE ? [seller.maker] : [MAKER_MAJOR, MAKER_MINOR];
  [CH_DIRECT, CH_DEALER].forEach(ch => makers.forEach(mk => p.bySeller.push({ ch, mk, channel: channelWord(ch), maker: makerWord(mk), price: priceCable(c, m, { maker: mk, channel: ch }).price })));
  return p;
}
function cablePriceText(name, spec, month) {
  const c = parseCable(name, spec || '');
  if (!c || !cablePowered(c)) return null;
  return cablePriceOf(c, { maker: makerOf(name + ' ' + (spec || ''), ''), channel: CH_NONE }, month);
}
function cablePriceSet(set, month) {
  const [typ, family] = cableTypeRead(set.type || '');
  const c = { family: set.family, type: typ, volt: 0, cores: Math.max(+set.cores || 0, 1), area: +set.area || 0, al: !!set.al, sub: false, tenfold: false };
  if (!cablePowered(c) || !(c.area > 0) || !cableTypePowered(set.type || '', family)) return null;
  return cablePriceOf(c, { maker: MAKER_NONE, channel: CH_NONE }, month);
}
function cableCoverage(name, spec) {
  const c = parseCable(name, spec || '');
  if (c) return [true, cablePowered(c)];
  return [CABLE_COMM_RE.test(foldCable(name) + ' ' + foldCable(spec)), false];
}

/* 전압별 종류와 흔한 선종(구리·알루미늄)·심수·굵기 (데네브 pricebook/cable.go) */
const CABLE_KINDS = [
  { family: 'hv', label: '154kV', types: [['XLPE', 1, 1]], cores: [1], areas: [400, 600, 800, 1000, 1200, 1600, 2000, 2500] },
  { family: 'mv', label: '22.9kV', types: [['TR-CNCE-W', 1, 1], ['FR-CNCO-W', 1, 0], ['TR-CNCV-W', 1, 1], ['CN/CV-W', 1, 0]], cores: [1, 3], areas: [35, 60, 95, 150, 240, 325, 400, 500, 600, 630, 800, 1000] },
  { family: 'lv', label: '0.6/1kV', types: [['TFR-CV', 1, 1], ['F-CV', 1, 1], ['HFCO', 1, 0], ['CV', 1, 0]], cores: [1, 2, 3, 4], areas: [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630] },
  { family: 'wire', label: '450/750V', types: [['HFIX', 1, 0], ['F-GV', 1, 0], ['IV', 1, 0], ['HIV', 1, 0], ['GV', 1, 0]], cores: [1], areas: [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240] },
  { family: 'bare', label: '나선', types: [['BC', 1, 0], ['HDCC', 1, 0], ['ACSR', 0, 1], ['AAAC', 0, 1]], cores: [1], areas: [14, 22, 38, 60, 95, 150, 200, 240, 325] },
  { family: 'oh', label: '가공 절연', types: [['ACSR/AW-OC', 0, 1], ['ACSR/AW-TR/OC', 0, 1]], cores: [1], areas: [58, 95, 160, 240] },
  { family: 'solar', label: '태양광', types: [['H1Z2Z2-K', 1, 0]], cores: [1], areas: [4, 6, 10, 16, 25, 35] },
];
const CABLE_PRESETS = [
  ['154kV XLPE', '1C 1200SQ'], ['154kV 절연전력케이블 (AL)', 'XLPE 2000㎟ x 1C'], ['22.9kV TR-CNCE-W', '1C 325SQ'], ['22.9kV FR-CNCO-W', '1C 600SQ'],
  ['22.9kV TR-CNCE-W/AL', '1C 400SQ'], ['22.9kV TR-CNCE-W/AL', '1C 800SQ'], ['0.6/1kV TFR-CV', '1C 120SQ'], ['0.6/1kV TFR-CV', '1C 240SQ'],
  ['0.6/1kV F-CV', '4C 16SQ'], ['0.6/1kV F-CV', '4C 35SQ'], ['450/750V HFIX', '2.5SQ'], ['450/750V HFIX', '4SQ'], ['F-GV', '70SQ'],
  ['나동연선 BC', '150SQ'], ['ACSR/AW-OC', '240SQ'], ['H1Z2Z2-K', '1C 6SQ'],
];
function cableKindOf(family) { return CABLE_KINDS.find(k => k.family === family) || null; }
function cableOption(family, typ, written) {
  const key = cableTypeOf(typ)[0], kind = cableKindOf(family);
  if (key && kind) { const t = kind.types.find(x => cableTypeOf(x[0])[0] === key); if (t) return t[0]; }
  return String(written || '').trim();
}
function cableNameOf(option, p) {
  return (option ? option + ' ' : '') + String(p.cores) + 'C×' + String(p.area) + '㎟' + (p.al ? ' 알루미늄' : '');
}
function cableOut(p, option, yearAgoOf) {
  const kind = cableKindOf(p.family), name = cableNameOf(option, p);
  const ago = yearAgoOf ? yearAgoOf(monthAdd(p.month, -12)) : null;
  return Object.assign(p, { option, name, label: (kind ? kind.label + ' · ' : '') + name, group: kind ? kind.label : '기타', yearAgo: ago ? Math.round(ago.price) : 0 });
}
function cableAsk(query, month) {
  const p = cablePriceText(query, '', month);
  return p ? cableOut(p, cableOption(p.family, p.type, p.type), mo => cablePriceText(query, '', mo)) : null;
}
function cableAskSet(set, month) {
  const p = cablePriceSet(set, month);
  return p ? cableOut(p, cableOption(set.family, set.type, set.type), mo => cablePriceSet(set, mo)) : null;
}
let presetMemo = { key: '', rows: [] };
function cablePresetRows(month) {
  const key = month + '|' + Metals.rev + '|' + Betel.rev;
  if (presetMemo.key === key) return presetMemo.rows;
  const rows = CABLE_PRESETS.map(([n, s]) => {
    const p = cablePriceText(n, s, month);
    return p ? cableOut(p, cableOption(p.family, p.type, p.type), mo => cablePriceText(n, s, mo)) : null;
  }).filter(Boolean);
  presetMemo = { key, rows };
  return rows;
}
function yearChange(p) {
  if (!(p.yearAgo > 0) || !(p.price > 0)) return '';
  const n = Math.round((p.price / p.yearAgo - 1) * 100);
  return n > 0 ? '+' + n + '%' : n + '%';
}

/* ── 프로젝트 케이블 항목 ↔ 공식 ── */
const CABLE_SELLERS = [['mix', '판매처 평균', null], ['dmaj', '4사 직거래', [CH_DIRECT, MAKER_MAJOR]], ['dmin', '마이너 직거래', [CH_DIRECT, MAKER_MINOR]],
  ['rmaj', '4사 대리점', [CH_DEALER, MAKER_MAJOR]], ['rmin', '마이너 대리점', [CH_DEALER, MAKER_MINOR]]];
function cableCfg() { const u = S.P.ui; u.cable = Object.assign({ month: '', pick: 'price', seller: 'mix' }, u.cable || {}); return u.cable; }
function cableMonth() { const m = cableCfg().month; return validMonth(m) ? m.slice(0, 7) : monthNow(); }
/* 규격 '1C 1,200㎟ × 3' → 심수 1 · 굵기 1200 · 3조 */
function parseSizeText(s) {
  let t = String(s || '').normalize('NFKC').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  let runs = 1;
  const r = /[×xX*]\s*(\d+)\s*(?:조|회선|가닥|본|EA)?\s*$/i.exec(t);
  if (r && +r[1] >= 1 && +r[1] <= 24) { runs = +r[1]; t = t.slice(0, r.index); }
  const cm = /(\d+)\s*(?:C(?![A-Z])|심)/i.exec(t);
  const cores = cm ? +cm[1] : 1;
  let area = 0;
  const am = /(\d+(?:\.\d+)?)\s*(?:mm2|sq(?:mm)?)/i.exec(t);
  if (am) area = +am[1];
  else {
    const rest = cm ? t.slice(0, cm.index) + ' ' + t.slice(cm.index + cm[0].length) : t;
    const nums = rest.match(/\d+(?:\.\d+)?/g);
    if (nums) area = +nums[nums.length - 1];
  }
  if (!(area > 0) || !(cores > 0)) return null;
  return { cores, area, runs };
}
function cableItemSet(cab) {
  if (!cab) return null;
  const cls = cableClass(cab);
  const [typ, fam0] = cableTypeRead(cab.type || '');
  if (!cableTypePowered(cab.type || '', fam0)) return null;
  let family = CABLE_BUILDS[fam0] ? fam0 : '';
  if (!family) family = cls === 'dclv' ? 'solar' : cls === 'acmv' ? 'mv' : cls === 'achv' ? 'hv' : 'lv';
  if (cls === 'acmv' && (family === 'lv' || family === 'hv')) family = 'mv';
  if (cls === 'achv' && (family === 'lv' || family === 'mv')) family = 'hv';
  if ((cls === 'aclv' || cls === 'dclv') && (family === 'hv' || family === 'mv')) family = 'lv';
  const sz = parseSizeText(cab.size);
  if (!sz) return null;
  return { family, type: typ, al: cab.mat === 'Al', cores: sz.cores, area: sz.area, runs: sz.runs };
}
/* 항목 m당 공식 단가 = (예상 | 목표 | 판매처별) × 조수 + 포설·부자재 */
function cableItemQuote(it, month) {
  if (!it || !it.cable) return null;
  const set = cableItemSet(it.cable); if (!set) return null;
  const p = cablePriceSet(set, month || cableMonth()); if (!p) return null;
  const cfg = cableCfg();
  let run = p.price, how = '예상';
  if (cfg.pick === 'target') { run = p.target; how = '목표'; }
  else {
    const sel = CABLE_SELLERS.find(x => x[0] === cfg.seller);
    if (sel && sel[2]) { const b = p.bySeller.find(x => x.ch === sel[2][0] && x.mk === sel[2][1]); if (b) { run = b.price; how = sel[1]; } }
  }
  const lay = Math.max(0, +it.cable.lay || 0);
  return { p, set, run, runs: set.runs, lay, how, unit: roundUnit(run * set.runs + lay) };
}
function applyCableFormula(items) {
  const month = cableMonth(), prev = [];
  items.forEach(it => {
    const q = cableItemQuote(it, month);
    if (!q || Math.abs(q.unit - (+it.p || 0)) < 0.5) return;
    prev.push([it, it.p, it.src]);
    it.p = q.unit; it.src = { by: '케이블 공식', month, how: q.how, run: Math.round(q.run), runs: q.runs, lay: q.lay, at: Date.now() };
  });
  if (!prev.length) { toast('공식 단가와 이미 같습니다'); return; }
  recompute(); touch(); renderPanel();
  toast(`케이블 ${prev.length}개에 공식 단가를 적용했습니다`, '되돌리기', () => { prev.forEach(([it, p, s]) => { it.p = p; it.src = s; }); recompute(); touch(); renderPanel(); });
}

/* ── 화면: 전기 설계 › 케이블 단가 ── */
const CabUI = { set: null, query: '', asked: '', card: null, unread: '', detail: false };
function cableSettingsOf(p) { return p && p.family && p.area > 0 ? { family: p.family, type: p.option || p.type || '', al: !!p.al, cores: p.cores || 1, area: p.area } : null; }
function cableMaterialFor(t, cur) { if (!t || (!t[1] && !t[2]) || (cur ? t[2] : t[1])) return cur; return !t[1]; }
function cableNearestArea(areas, area) {
  const list = (areas || []).filter(a => a > 0);
  if (!list.length) return area;
  if (!(area > 0)) return list[0];
  return list.reduce((best, a) => (Math.abs(Math.log(a / area)) < Math.abs(Math.log(best / area)) ? a : best));
}
function cableChooseKind(family, month) {
  const kind = cableKindOf(family); if (!kind) return CabUI.set;
  const prev = CabUI.set;
  if (!prev) { const s = cableSettingsOf(cablePresetRows(month).find(p => p.family === family)); if (s) return s; }
  const t = kind.types.find(x => prev && x[0] === prev.type) || kind.types[0];
  const cores = prev && kind.cores.includes(prev.cores) ? prev.cores : kind.cores[0];
  const area = prev && kind.areas.includes(prev.area) ? prev.area : cableNearestArea(kind.areas, prev ? prev.area : 0);
  return { family, type: t ? t[0] : '', al: cableMaterialFor(t, prev ? prev.al : false), cores, area };
}
function cableCardHtml(c) {
  if (!c) return '<p class="small muted">공식이 매길 수 없는 조합입니다</p>';
  const groups = {};
  c.bySeller.forEach(b => { (groups[b.channel] = groups[b.channel] || []).push(`${b.maker} ${fmt(b.price)}`); });
  const ch = yearChange(c);
  return `<div class="cab-card">
    <div class="cab-card-label">${esc(c.label)}${c.maker ? ` <span class="chip">${esc(c.maker)}</span>` : ''}</div>
    <div class="cab-prices">
      <div><span class="k">예상</span><b>${fmt(c.price)}</b><span class="u">원/m</span></div>
      <div class="tgt"><span class="k">목표</span><b>${fmt(c.target)}</b><span class="u">원/m</span></div>
    </div>
    <ul class="cab-facts">
      <li>금속 ${fmt(c.metalWon)} + 가공 ${fmt(c.workWon)}</li>
      ${Object.keys(groups).map(k => `<li>${esc(k)} ${esc(groups[k].join(' · '))}</li>`).join('')}
      ${c.list > 0 ? `<li>조달청 ${fmt(c.list)}${c.listNear ? ' <span class="chip">가까운 규격</span>' : ''}</li>` : ''}
      ${ch ? `<li>1년 전 ${fmt(c.yearAgo)} <span class="${c.price >= c.yearAgo ? 'up' : 'down'}">(${ch})</span></li>` : ''}
    </ul>
    <details class="cab-how"${CabUI.detail ? ' open' : ''}><summary>근거</summary><p>${esc(c.how)}</p></details>
  </div>`;
}
function cabSeg(attr, items, cur) {
  return `<div class="seg" role="group">${items.map(([v, l]) => `<button type="button" ${attr}="${esc(v)}" aria-pressed="${String(cur) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
}
function renderCablePane() {
  const month = cableMonth(), mk = cableMarketOf(month), cfg = cableCfg();
  const set = CabUI.set, kind = set ? cableKindOf(set.family) : null;
  const dl = (id, list) => `<datalist id="${id}">${list.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  let card = '';
  if (CabUI.unread) card = `<p class="small" style="color:var(--warn);margin:12px 0 0">${esc(CabUI.unread)}</p>`;
  else if (CabUI.card === 'set' && set) card = cableCardHtml(cableAskSet(set, month));
  else if (CabUI.card === 'ask' && CabUI.asked) card = cableCardHtml(cableAsk(CabUI.asked, month));
  else if (CabUI.card && CabUI.card.startsWith('preset:')) card = cableCardHtml(cablePresetRows(month).find(p => p.label === CabUI.card.slice(7)));
  const presets = mk ? cablePresetRows(month) : [];
  let pbody = '', lastG = '';
  presets.forEach(p => {
    if (p.group !== lastG) { pbody += `<tr class="cat"><td colspan="4">${esc(p.group)}</td></tr>`; lastG = p.group; }
    const on = CabUI.card === 'preset:' + p.label;
    pbody += `<tr class="cab-pre${on ? ' on' : ''}" data-act="cabPreset" data-id="${esc(p.label)}" tabindex="0"><td>${esc(p.name)}</td><td class="n">${fmt(p.price)}</td><td class="n">${fmt(p.target)}</td><td class="n small">${esc(yearChange(p))}</td></tr>`;
  });
  const proj = S.P.items.filter(it => it.cable);
  const prow = proj.map(it => {
    const q = cableItemQuote(it, month), r = S.R.rows[it.id];
    const diff = q && +it.p ? q.unit / it.p - 1 : null;
    return `<tr class="${it.on ? '' : 'off'}">
      <td>${esc(it.name)}<div class="basis">${esc(cableSpec(it.cable))}</div></td>
      <td class="n">${q ? fmt(q.p.price) : '<span class="muted small">공식 대상 아님</span>'}</td>
      <td class="n">${q ? fmt(q.p.target) : ''}</td>
      <td class="n">${q ? '×' + q.runs : ''}</td>
      <td class="w-len"><input class="cell num" inputmode="decimal" data-cab="${it.id}" data-field="lay" data-type="num" data-dec="0" data-rerender value="${esc(fmt(+it.cable.lay || 0))}" aria-label="${esc(it.name)} 포설·부자재"></td>
      <td class="n amt">${q ? fmt(q.unit) : '–'}</td>
      <td class="n">${fmtUnitPrice(+it.p || 0)}</td>
      <td class="n small"${diff != null && Math.abs(diff) > 0.1 ? ' style="color:var(--warn)"' : ''}>${diff == null ? '' : (diff > 0 ? '+' : '') + fmtPct(diff, 1)}</td>
      <td class="n small">${r ? fmt(r.qty / 1000, 2) + ' km' : ''}</td>
      <td>${q ? `<button type="button" class="btn sm" data-act="cabApply" data-id="${it.id}">적용</button>` : ''}</td></tr>`;
  }).join('');
  return `
  <div class="card cab-market">
    <div class="cab-mk-row">
      <label class="small muted" for="cabMonth">기준 월</label>
      <input class="inp" type="month" id="cabMonth" data-cabui="month" value="${esc(month)}" style="width:160px">
      <span class="cab-mk">${mk ? `구리 <b>${fmt(mk.Cu)}</b>$/t <small>${esc(mk.CuMonth)}</small> · 알루미늄 <b>${fmt(mk.Al)}</b>$/t <small>${esc(mk.AlMonth)}</small> · <b>${fmt(mk.FX)}</b>원/$ <small>${esc(mk.FXMonth)}</small>` : '<span style="color:var(--bad)">그 달의 구리·알루미늄 시세가 없습니다</span>'}</span>
      <span class="spacer"></span>
      ${DESK && DESK.metals ? '<button type="button" class="btn sm" data-act="metalsFetch">시세 갱신</button>' : ''}
    </div>
  </div>
  <div class="grid cols-2" style="margin-top:12px">
    <div class="card"><h3>규격 조회</h3>
      <div class="cab-ask"><input class="inp" id="cabQuery" data-cabui="query" value="${esc(CabUI.query)}" placeholder="22.9kV TR-CNCE-W/AL 1C 400SQ" autocomplete="off" spellcheck="false" aria-label="케이블 규격"><button type="button" class="btn" data-act="cabAsk">조회</button></div>
      <div class="cab-set">
        <div class="cab-set-row"><span class="lbl">전압</span>${cabSeg('data-cabfam', CABLE_KINDS.map(k => [k.family, k.label]), set ? set.family : '')}</div>
        ${set && kind ? `
        <div class="cab-set-row"><span class="lbl">선종</span><input class="inp" list="dl-cab-type" data-cabset="type" value="${esc(set.type)}" style="width:200px" aria-label="선종">${dl('dl-cab-type', kind.types.map(t => t[0]))}</div>
        <div class="cab-set-row"><span class="lbl">재질</span>${cabSeg('data-cabal', [['0', '구리'], ['1', '알루미늄']], set.al ? '1' : '0')}</div>
        <div class="cab-set-row"><span class="lbl">규격</span>
          ${kind.cores.length === 1 && set.cores === 1 ? '' : `<input class="inp num" list="dl-cab-cores" data-cabset="cores" value="${esc(set.cores)}" style="width:72px" aria-label="심수"><span class="muted">C ×</span>${dl('dl-cab-cores', kind.cores.map(String))}`}
          <input class="inp num" list="dl-cab-area" data-cabset="area" value="${esc(set.area)}" style="width:96px" aria-label="굵기"><span class="muted">㎟</span>${dl('dl-cab-area', kind.areas.map(String))}</div>` : ''}
      </div>
      ${card}
    </div>
    <div class="card"><h3>자주 쓰는 규격 <span class="sub">원/m</span></h3>
      <div class="tbl-wrap"><table class="t cab-presets"><thead><tr><th>규격</th><th class="n">예상</th><th class="n">목표</th><th class="n">1년 전 대비</th></tr></thead><tbody>${pbody || '<tr><td colspan="4" class="muted">시세 없음</td></tr>'}</tbody></table></div>
    </div>
  </div>
  <div class="card" style="margin-top:12px"><h3>이 프로젝트의 케이블 <span class="sub">m당 · 조수 반영</span></h3>
    <div class="toolbar">
      <span class="small muted">적용 단가</span>${cabSeg('data-cabpick', [['price', '예상'], ['target', '목표']], cfg.pick)}
      <select class="sel" data-cabui="seller" style="width:auto" aria-label="판매처" ${cfg.pick === 'target' ? 'disabled' : ''}>${CABLE_SELLERS.map(([v, l]) => `<option value="${v}" ${cfg.seller === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <span class="spacer"></span>
      <button type="button" class="btn sm primary" data-act="cabApplyAll" ${proj.length ? '' : 'disabled'}>공식 단가 일괄 적용</button>
    </div>
    ${proj.length ? `<div class="tbl-wrap"><table class="t cab-proj"><thead><tr><th>항목</th><th class="n">예상 (1조)</th><th class="n">목표 (1조)</th><th class="n">조수</th><th class="n">포설·부자재</th><th class="n">공식 단가</th><th class="n">현재 단가</th><th class="n">차이</th><th class="n">길이</th><th></th></tr></thead><tbody>${prow}</tbody></table></div>` : '<p class="muted small">케이블 항목이 없습니다</p>'}
  </div>`;
}
/* LV·MV·HV 표의 공식 단가 칸 (paint 때마다 갱신) */
function paintCable() {
  $$('[data-cabf]').forEach(el => {
    if (el.contains(document.activeElement)) return;
    const it = itemById(el.dataset.cabf), h = it ? cableFormulaCell(it) : '';
    if (el.innerHTML !== h) el.innerHTML = h;
  });
}
function cableFormulaCell(it) {
  const q = cableItemQuote(it);
  if (!q) return '<span class="muted small">–</span>';
  const same = Math.abs(q.unit - (+it.p || 0)) < 0.5;
  const tip = `${q.how} ${fmt(q.run)}원 × ${q.runs}조${q.lay ? ' + 포설 ' + fmt(q.lay) : ''} · ${q.p.month}`;
  return `<span class="cab-f${same ? ' same' : ''}" title="${esc(tip)}">${fmt(q.unit)}</span>${same ? '' : `<button type="button" class="icon-btn" data-act="cabApply" data-id="${it.id}" title="공식 단가 적용" aria-label="공식 단가 적용">↺</button>`}`;
}

function cableAskNow() {
  const q = (CabUI.query || '').trim();
  CabUI.unread = ''; CabUI.asked = q;
  if (!q) { CabUI.card = CabUI.set ? 'set' : null; renderPanel(); return; }
  const p = cableAsk(q, cableMonth());
  if (p) { CabUI.set = cableSettingsOf(p); CabUI.card = 'ask'; }
  else { const [read] = cableCoverage(q, ''); CabUI.unread = read ? '전력케이블이 아닙니다 — 소방·제어·통신 케이블은 공식이 매기지 않습니다' : '케이블 규격으로 읽지 못했습니다'; CabUI.card = null; }
  renderPanel();
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-cabfam],[data-cabal],[data-cabpick],[data-act="cabAsk"],[data-act="cabPreset"],[data-act="cabApply"],[data-act="cabApplyAll"],.cab-how>summary');
  if (!t) return;
  const month = cableMonth();
  if (t.matches('.cab-how>summary')) { CabUI.detail = !t.parentElement.open; return; }
  if (t.dataset.cabfam) { CabUI.set = cableChooseKind(t.dataset.cabfam, month); CabUI.card = 'set'; CabUI.unread = ''; CabUI.query = ''; renderPanel(); return; }
  if (t.dataset.cabal != null) { if (CabUI.set) { CabUI.set.al = t.dataset.cabal === '1'; CabUI.card = 'set'; renderPanel(); } return; }
  if (t.dataset.cabpick) { cableCfg().pick = t.dataset.cabpick; touch(); renderPanel(); return; }
  const act = t.dataset.act;
  if (act === 'cabAsk') { const q = $('#cabQuery'); if (q) CabUI.query = q.value; cableAskNow(); }
  else if (act === 'cabPreset') { const p = cablePresetRows(month).find(x => x.label === t.dataset.id); if (p) { CabUI.set = cableSettingsOf(p); CabUI.card = 'preset:' + p.label; CabUI.unread = ''; CabUI.query = ''; renderPanel(); } }
  else if (act === 'cabApply') { const it = itemById(t.dataset.id); if (it) applyCableFormula([it]); }
  else if (act === 'cabApplyAll') applyCableFormula(S.P.items.filter(it => it.cable && it.on));
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'cabQuery' && !e.isComposing) { e.preventDefault(); CabUI.query = e.target.value; cableAskNow(); }
  else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr.cab-pre')) { e.preventDefault(); e.target.click(); }
});
document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.cabui === 'query') CabUI.query = e.target.value; });
document.addEventListener('change', e => {
  const el = e.target, ds = el.dataset || {};
  if (ds.cabui === 'month') { cableCfg().month = validMonth(el.value) ? el.value : ''; touch(); renderPanel(); }
  else if (ds.cabui === 'seller') { cableCfg().seller = el.value; touch(); renderPanel(); }
  else if (ds.cabset && CabUI.set) {
    const k = ds.cabset, v = el.value.trim();
    if (k === 'type') { const kind = cableKindOf(CabUI.set.family), t = kind && kind.types.find(x => x[0] === v); CabUI.set.type = v; CabUI.set.al = cableMaterialFor(t, CabUI.set.al); }
    else {
      const n = parseFloat(v.replace(',', '.').replace(/c$/i, ''));
      if (!(n > 0) || (k === 'cores' && !Number.isInteger(n))) { renderPanel(); return; }
      CabUI.set[k] = n;
    }
    CabUI.card = 'set'; CabUI.unread = ''; renderPanel();
  }
});
