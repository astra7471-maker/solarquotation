/* ───────────── ⑥ 실행 비교 (실행예산서) ─────────────
   도급금액(A) 대비 실행예산(B)을 입찰실행·본실행 두 줄로 봅니다.
   입찰실행 = 비교 기준(견적 버전 또는 현재 원가 내역)의 실행원가(예상 실행)
   본실행   = 실행을 넣은 항목은 실행 금액, 아직 없는 항목은 예상 실행
   항목별: 원가율 = 실행 ÷ 예상 실행 · 실행 손익 = 예상 실행 − 실행
   실행 줄: { id, item(항목 id · '_risk:제경비 id' · null=추가 공사비), cat, name, spec, unit, q, p, amt, vendor, ref(근거), date, note, src } */
function numOrNull(v) { if (v === '' || v == null) return null; const n = +v; return isFinite(n) ? n : null; }
function normalizeActual(a) {
  a = a && typeof a === 'object' ? a : {};
  const rows = (Array.isArray(a.rows) ? a.rows : []).filter(r => r && r.id).map(r => ({
    id: String(r.id), item: r.item ? String(r.item) : null, cat: String(r.cat || ''), name: String(r.name || ''), spec: String(r.spec || ''), unit: String(r.unit || ''),
    q: numOrNull(r.q), p: numOrNull(r.p), amt: numOrNull(r.amt), vendor: String(r.vendor || ''), ref: String(r.ref || ''), date: String(r.date || ''), note: String(r.note || ''), src: String(r.src || ''),
  }));
  return { base: typeof a.base === 'string' ? a.base : '', view: ['all', 'act', 'diff'].includes(a.view) ? a.view : 'all', tab: typeof a.tab === 'string' ? a.tab : 'all',
    mode: a.mode === 'lines' ? 'lines' : 'cmp', contract: numOrNull(a.contract), memo: String(a.memo || ''), rows };
}
const ACT_VIEWS = [['all', '전체'], ['act', '실행 입력'], ['diff', '차이 ±5%↑']];
function actRowById(id) { return S.P.actual.rows.find(r => r.id === id) || null; }

/* 입찰실행 기준: 지정한 버전, 없으면 마지막 버전, 버전이 없으면 현재 원가 내역 */
function actBaseId() {
  const A = S.P.actual, revs = S.P.revs || [];
  if (A.base === 'cur') return 'cur';
  if (A.base && revs.some(r => r.id === A.base)) return A.base;
  return revs.length ? revs[revs.length - 1].id : 'cur';
}
let actBaseMemo = { key: '', B: null };
function actualBase() {
  const id = actBaseId();
  if (id === 'cur') return revResolve('cur');
  const key = id + '|' + (S.P.revs || []).length;
  if (actBaseMemo.key !== key || !actBaseMemo.B) actBaseMemo = { key, B: revResolve(id) };
  return actBaseMemo.B || revResolve('cur');
}

/* 줄 금액: 금액을 넣었으면 그 값, 아니면 수량×단가 (한 줄뿐인 항목은 빈 칸을 예상 수량·단가로 채움) */
function actRowCalc(r, estQ, estU) {
  if (r.amt != null) return { amt: r.amt, q: r.q, auto: false };
  if (r.q == null && r.p == null) return null;
  const q = r.q != null ? r.q : estQ, p = r.p != null ? r.p : estU;
  if (q == null || p == null || !isFinite(q) || !isFinite(p)) return null;
  return { amt: roundTo(q * p, 0), q, auto: true };
}
function actualModel() {
  const B = actualBase(), A = S.P.actual, BR = B.R;
  const byItem = new Map(), loose = [];
  A.rows.forEach(r => { if (r.item) { if (!byItem.has(r.item)) byItem.set(r.item, []); byItem.get(r.item).push(r); } else loose.push(r); });
  const cats = [], seen = new Set();
  B.P.cats.concat(S.P.cats).forEach(c => { if (!seen.has(c.id)) { seen.add(c.id); cats.push({ id: c.id, name: c.name }); } });
  if (!cats.length) cats.push({ id: 'etc', name: '기타' });
  const groups = cats.map((c, i) => ({ cat: c, code: catCode(i), items: [], extras: [], est: 0, quote: 0, act: 0, eac: 0, covered: 0 }));
  const G = new Map(groups.map(g => [g.cat.id, g]));
  const groupOf = cid => G.get(cid) || groups[groups.length - 1];
  const calc = new Map();
  const mk = (key, it, est, quote, estQ, estU, quoteU, acts, kind) => {
    const single = acts.length <= 1, ub = betelUnitScale(it.unit || '')[0];
    let act = 0, has = false, qSum = 0, qOk = acts.length > 0;
    acts.forEach(r => {
      const c = actRowCalc(r, single ? estQ : null, single ? estU : null);
      calc.set(r.id, c);
      if (!c) return;
      has = true; act += c.amt;
      if (c.q == null || betelUnitScale(r.unit || it.unit || '')[0] !== ub) qOk = false; else qSum += c.q;
    });
    const actQ = has && qOk ? qSum : null, actU = actQ ? act / actQ : null;
    // 원가율: 실수량을 알면 단가 비(실행 단가 ÷ 예상 실행 단가), 모르면 금액 비 — 실행내역서 5번 시트와 같은 정의
    const rate = !has ? null : actU != null && estU ? actU / estU : est ? act / est : null;
    return { key, it, kind, est, quote, estQ, estU, quoteU, acts, single, has, act, actQ, actU,
      eac: has ? act : est, covered: has ? est : 0, rate, pl: has ? est - act : null };
  };
  const baseIds = new Set();
  B.P.items.forEach(it => {
    baseIds.add(it.id);
    const r = BR.rows[it.id], acts = byItem.get(it.id) || [];
    const on = !!(it.on && r && !r.err);
    const est = on ? r.amt : 0, quote = on ? r.qAmt : 0;
    if (!est && !quote && !acts.length) return;
    groupOf(it.cat).items.push(mk(it.id, it, est, quote, on ? r.qty : null, on ? r.unit : null, on ? r.qUnit : null, acts, 'item'));
  });
  const riskIds = new Set(BR.risk.map(x => '_risk:' + x.id));
  byItem.forEach((acts, id) => {
    if (baseIds.has(id) || riskIds.has(id)) return;
    const it = id.startsWith('_risk:') ? null : itemById(id);
    if (it) groupOf(it.cat).items.push(mk(id, it, 0, 0, null, null, null, acts, 'item'));
    else acts.forEach(r => loose.push(r));
  });
  loose.forEach(r => { const c = actRowCalc(r, null, null); calc.set(r.id, c); groupOf(r.cat).extras.push({ r, c }); });
  const mkr = BR.mk('_risk');
  const risk = BR.risk.map(x => {
    const acts = byItem.get('_risk:' + x.id) || [];
    if (!(x.on && x.amt) && !acts.length) return null;
    return mk('_risk:' + x.id, { id: '_risk:' + x.id, name: x.name, unit: '식', spec: (x.on ? '원가의 ' + fmtFixed(x.pct, 2) + '%' : '제외') }, x.on ? x.amt : 0, x.on ? roundTo(x.amt * (1 + mkr), 0) : 0, 1, x.on ? x.amt : null, x.on ? roundTo(x.amt * (1 + mkr), 0) : null, acts, 'risk');
  }).filter(Boolean);
  const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
  groups.forEach(g => {
    g.est = sum(g.items, x => x.est); g.quote = sum(g.items, x => x.quote);
    g.act = sum(g.items, x => (x.has ? x.act : 0)) + sum(g.extras, x => (x.c ? x.c.amt : 0));
    g.eac = sum(g.items, x => x.eac) + sum(g.extras, x => (x.c ? x.c.amt : 0));
    g.covered = sum(g.items, x => x.covered);
  });
  const rg = { est: sum(risk, x => x.est), quote: sum(risk, x => x.quote), act: sum(risk, x => (x.has ? x.act : 0)), eac: sum(risk, x => x.eac), covered: sum(risk, x => x.covered) };
  const T = { est: sum(groups, g => g.est) + rg.est, quote: sum(groups, g => g.quote) + rg.quote, act: sum(groups, g => g.act) + rg.act, eac: sum(groups, g => g.eac) + rg.eac, covered: sum(groups, g => g.covered) + rg.covered };
  const contract = A.contract != null ? A.contract : BR.supply;
  return { B, groups, risk, rg, T, calc, supply: BR.supply, contract, estExec: BR.exec };
}
/* 실행내역(줄 목록): 공종별, 같은 공종 안에서는 연결 항목 순서 */
function actRowCatId(r) {
  if (r.item && r.item.startsWith('_risk:')) return '_risk';
  if (r.item) { const it = itemById(r.item) || actualBase().P.items.find(x => x.id === r.item); return it ? it.cat : r.cat; }
  return r.cat;
}
function actLinkName(r, M) {
  if (!r.item) return '추가 공사비';
  if (r.item.startsWith('_risk:')) { const x = M.risk.find(y => y.key === r.item); return x ? x.it.name : '제경비'; }
  const it = itemById(r.item) || M.B.P.items.find(x => x.id === r.item);
  return it ? it.name : '(삭제된 항목)';
}
function actLineGroups(M) {
  const order = new Map(); M.B.P.items.forEach((it, i) => order.set(it.id, i)); S.P.items.forEach((it, i) => { if (!order.has(it.id)) order.set(it.id, 10000 + i); });
  const out = M.groups.map(g => ({ id: g.cat.id, title: g.code + '. ' + g.cat.name, rows: [] })).concat([{ id: '_risk', title: '제경비', rows: [] }]);
  const byId = new Map(out.map(g => [g.id, g]));
  S.P.actual.rows.forEach((r, i) => { (byId.get(actRowCatId(r)) || out[out.length - 2] || out[0]).rows.push({ r, i }); });
  out.forEach(g => g.rows.sort((a, b) => ((a.r.item ? order.get(a.r.item) : 1e6) || 0) - ((b.r.item ? order.get(b.r.item) : 1e6) || 0) || a.i - b.i));
  return out.filter(g => g.rows.length).map(g => Object.assign(g, { rows: g.rows.map(x => x.r) }));
}

/* ── 화면 ── */
function actInput(row, newKey, field, val, opts) {
  opts = opts || {};
  const num = field === 'q' || field === 'p' || field === 'amt';
  const attr = row ? `data-actrow="${esc(row.id)}"` : `data-actnew="${esc(newKey)}"`;
  const shown = num ? (val == null || val === '' ? '' : field === 'q' ? fmtQty(+val) : field === 'p' ? fmtUnitPrice(+val) : fmt(+val)) : (val || '');
  return `<input class="cell${num ? ' num' : ''}${opts.cls ? ' ' + opts.cls : ''}" ${attr} data-field="${field}" ${num ? 'data-type="num" inputmode="decimal" data-dec="0"' : 'data-type="text"'} value="${esc(shown)}"${opts.ph != null && opts.ph !== '' ? ` placeholder="${esc(opts.ph)}"` : ''}${opts.dis ? ' disabled' : ''} aria-label="${esc(opts.label || field)}"${opts.title ? ` title="${esc(opts.title)}"` : ''}>`;
}
function actTip(r) { return [r.ref ? '근거 ' + r.ref : '', r.date, r.note, r.src && r.src.startsWith('betel:') ? '베텔게우스' : r.src === 'paste' ? '붙여넣기' : ''].filter(Boolean).join(' · '); }
function renderActual() {
  const A = S.P.actual, M = actualModel(), revs = S.P.revs || [], baseId = actBaseId();
  const opts = [['cur', '현재 원가 내역']].concat(revs.slice().reverse().map(r => [r.id, `Rev.${r.no} · ${revDate(r.at)}${r.note ? ' · ' + r.note : ''}`]));
  const cell = k => `<span data-ao="${esc(k)}"></span>`;
  const nLines = A.rows.length;
  const head = `
  <div class="toolbar act-bar">
    <label class="small">입찰실행 기준 <select class="sel" data-actui="base" style="width:auto;max-width:300px">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === baseId ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <label class="small">도급금액 (A) <span class="unit-wrap act-contract"><input class="inp num" data-actcfg="contract" data-type="num" data-dec="0" inputmode="decimal" value="${A.contract != null ? esc(fmt(A.contract)) : ''}" placeholder="${esc(fmt(M.supply))}" aria-label="도급금액"><span class="u">원</span></span></label>
    <span class="spacer"></span>
    ${DESK && DESK.betel ? '<button type="button" class="btn sm" data-act="actBetel">베텔게우스에서 가져오기</button>' : ''}
    <button type="button" class="btn sm" data-act="actPaste">붙여넣어 입력</button>
    <button type="button" class="btn sm primary" data-act="actXlsx">실행예산서 Excel</button>
  </div>
  <div class="tbl-wrap act-sum-wrap"><table class="t act-sum">
    <thead><tr><th>구 분</th><th class="n">도급금액 (A)</th><th class="n">원가율 (B/A)</th><th class="n">실행예산 (B)</th><th class="n">이익률</th><th class="n">차액 (A − B)</th><th>비 고</th></tr></thead>
    <tbody>
      <tr><td><b>입찰실행</b></td><td class="n">${cell('s:A')}</td><td class="n">${cell('s:r0')}</td><td class="n">${cell('s:B0')}</td><td class="n">${cell('s:m0')}</td><td class="n">${cell('s:d0')}</td><td class="small muted">${esc(M.B.label)} 견적의 예상 원가 (= 예상 실행 합계)</td></tr>
      <tr class="main"><td><b>본실행</b></td><td class="n">${cell('s:A')}</td><td class="n">${cell('s:r1')}</td><td class="n">${cell('s:B1')}</td><td class="n">${cell('s:m1')}</td><td class="n">${cell('s:d1')}</td><td class="small muted">실행 입력분 + 미입력 항목은 예상 실행</td></tr>
    </tbody></table></div>
  <p class="act-note">${cell('s:note')}</p>
  <div class="subtabs" role="tablist" aria-label="실행 비교 보기">
    <button type="button" class="subtab" role="tab" aria-selected="${A.mode !== 'lines'}" data-act="actMode" data-id="cmp">예산-실행 비교</button>
    <button type="button" class="subtab" role="tab" aria-selected="${A.mode === 'lines'}" data-act="actMode" data-id="lines">실행내역<span class="amt">${nLines}줄</span></button>
  </div>`;
  const body = A.mode === 'lines' ? renderActLines(M) : renderActCmp(M);
  return head + body + `
  <details class="adv act-memo"${A.memo ? ' open' : ''}><summary>갑지 메모 · 실행예산 편성·차이 사유</summary><div class="adv-body">
    <textarea class="inp" data-actcfg="memo" data-type="text" rows="4" placeholder="예: 입찰실행 대비 3.5억 절감 — 전기공사 재입찰, 구조물 단가 조정">${esc(A.memo)}</textarea></div></details>`;
}
function renderActCmp(M) {
  const A = S.P.actual, tabs = S.P.boqTabs || [];
  const tab = A.tab === 'all' || tabs.some(t => t.id === A.tab) ? A.tab : 'all';
  const show = new Set(tab === 'all' ? S.P.cats.map(c => c.id).concat(M.groups.map(g => g.cat.id)) : boqTabCats(tab));
  const pass = x => A.view === 'all' || (A.view === 'act' ? x.acts.length > 0 : x.has && Math.abs(x.act - x.est) > Math.max(1, Math.abs(x.est)) * 0.05);
  const cell = k => `<span data-ao="${esc(k)}"></span>`;
  let body = '', no = 0;
  const itemRow = x => {
    const it = x.it, n = x.acts.length, risk = x.kind === 'risk', row = n === 1 ? x.acts[0] : null, nk = it.id;
    no++;
    let h = `<tr class="act-item${x.has ? ' has' : ''}" data-akey="${esc(x.key)}">
      <td class="c">${no}</td>
      <td class="w-name"><div class="act-nm" title="${esc(it.name)}">${esc(it.name)}</div>${it.spec ? `<div class="basis" title="${esc(it.spec)}">${esc(it.spec)}</div>` : ''}</td>
      <td class="n small">${x.estQ != null ? fmtQty(x.estQ) + ' ' + esc(it.unit || '') : ''}</td>
      <td class="n muted">${x.quoteU != null && !risk ? fmtUnitPrice(x.quoteU) : ''}</td>
      <td class="n muted">${x.quote ? fmt(x.quote) : '–'}</td>
      <td class="n">${x.estU != null && !risk ? fmtUnitPrice(x.estU) : ''}</td>
      <td class="n">${x.est ? fmt(x.est) : '–'}</td>`;
    if (n <= 1) {
      const calc = row ? M.calc.get(row.id) : null;
      h += `<td>${actInput(row, nk, 'q', row && row.q, { ph: x.estQ != null && !risk ? fmtQty(x.estQ) : '', dis: risk, label: it.name + ' 실수량' })}</td>
        <td>${actInput(row, nk, 'p', row && row.p, { ph: x.estU != null && !risk ? fmtUnitPrice(x.estU) : '', dis: risk, label: it.name + ' 실행 단가' })}</td>
        <td>${actInput(row, nk, 'amt', row ? (row.amt != null ? row.amt : calc ? calc.amt : null) : null, { cls: row && row.amt != null ? 'manual' : row && calc ? 'auto' : '', label: it.name + ' 실행 금액' })}</td>`;
    } else {
      h += `<td class="n small">${cell('i:' + x.key + ':q')}</td><td class="n small">${cell('i:' + x.key + ':u')}</td><td class="n amt">${cell('i:' + x.key + ':act')}</td>`;
    }
    h += `<td class="n small">${cell('i:' + x.key + ':rate')}</td><td class="n">${cell('i:' + x.key + ':pl')}</td>
      <td class="act-memo-cell">${n > 1 ? `<button type="button" class="link-btn" data-act="actGoLines" data-id="${esc(x.key)}" title="실행내역에서 보기">${n}건 ›</button>` : row ? `<span class="small" title="${esc(actTip(row))}">${esc(row.vendor || '')}</span><button type="button" class="icon-btn" data-act="actDel" data-id="${esc(row.id)}" title="실행 지우기" aria-label="${esc(it.name)} 실행 지우기">✕</button>` : ''}</td></tr>`;
    return h;
  };
  M.groups.forEach(g => {
    if (!show.has(g.cat.id)) return;
    const items = g.items.filter(pass);
    if (!items.length && !g.extras.length && (A.view !== 'all' || (!g.est && !g.quote))) return;
    body += `<tr class="cat"><td></td><td colspan="3"><span class="cat-code">${g.code}.</span> ${esc(g.cat.name)}</td>
      <td class="n muted">${cell('g:' + g.cat.id + ':quote')}</td><td></td><td class="n">${cell('g:' + g.cat.id + ':est')}</td>
      <td colspan="2" class="small muted" style="text-align:right">본실행</td><td class="n">${cell('g:' + g.cat.id + ':eac')}</td>
      <td class="n small">${cell('g:' + g.cat.id + ':rate')}</td><td class="n">${cell('g:' + g.cat.id + ':pl')}</td>
      <td><button type="button" class="btn sm ghost" data-act="actAddExtra" data-cat="${esc(g.cat.id)}" title="견적에 없던 실행 비용">＋ 추가 공사비</button></td></tr>`;
    items.forEach(x => { body += itemRow(x); });
    g.extras.forEach(({ r, c }) => {
      body += `<tr class="act-extra">
        <td class="c"><span class="chip man" title="견적에 없던 비용">추가</span></td>
        <td class="w-name">${actInput(r, '', 'name', r.name, { label: '품명', ph: '추가 공사비' })}</td>
        <td></td><td></td><td class="n muted">–</td><td></td><td class="n">–</td>
        <td>${actInput(r, '', 'q', r.q, { label: '수량' })}</td>
        <td>${actInput(r, '', 'p', r.p, { label: '단가' })}</td>
        <td>${actInput(r, '', 'amt', r.amt != null ? r.amt : c ? c.amt : null, { cls: r.amt != null ? 'manual' : c ? 'auto' : '', label: '금액' })}</td>
        <td></td><td class="n">${cell('x:' + r.id + ':pl')}</td>
        <td class="act-memo-cell"><span class="small" title="${esc(actTip(r))}">${esc(r.vendor || '')}</span><button type="button" class="icon-btn" data-act="actDel" data-id="${esc(r.id)}" aria-label="추가 공사비 삭제" title="삭제">✕</button></td></tr>`;
    });
  });
  if (tab === 'all' && M.risk.length) {
    body += `<tr class="cat"><td></td><td colspan="3">제경비</td><td class="n muted">${cell('rg:quote')}</td><td></td><td class="n">${cell('rg:est')}</td>
      <td colspan="2" class="small muted" style="text-align:right">본실행</td><td class="n">${cell('rg:eac')}</td><td class="n small">${cell('rg:rate')}</td><td class="n">${cell('rg:pl')}</td><td></td></tr>`;
    M.risk.filter(pass).forEach(x => { body += itemRow(x); });
  }
  if (!body) body = `<tr><td colspan="13" class="muted" style="padding:16px">${A.view === 'all' ? '비교할 항목이 없습니다' : '조건에 맞는 항목이 없습니다'}</td></tr>`;
  const pills = [['all', '전체']].concat(tabs.map(t => [t.id, t.name || '하위탭'])).map(([id, name]) => `<button type="button" class="subtab sm" role="tab" aria-selected="${tab === id}" data-act="actTab" data-id="${esc(id)}">${esc(name)}</button>`).join('');
  return `
  <div class="toolbar act-filter"><div class="subtabs-inline">${pills}</div><span class="spacer"></span><span class="small muted">보기</span>${cabSeg('data-actview', ACT_VIEWS, A.view)}</div>
  <div class="tbl-wrap"><table class="t act">
    <colgroup><col class="ac-no"><col><col class="ac-q"><col class="ac-u"><col class="ac-amt"><col class="ac-u"><col class="ac-amt"><col class="ac-q"><col class="ac-u"><col class="ac-amt2"><col class="ac-rate"><col class="ac-amt"><col class="ac-memo"></colgroup>
    <thead><tr><th class="c">번호</th><th>품 명</th><th class="n">수 량</th><th class="n">견적 단가</th><th class="n">견적 금액</th><th class="n">예상 실행 단가</th><th class="n">예상 실행 금액</th><th class="n">실수량</th><th class="n">실행 단가</th><th class="n">실행 금액</th><th class="n" title="실행 ÷ 예상 실행">원가율</th><th class="n" title="예상 실행 − 실행">실행 손익</th><th>비 고</th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot>
      <tr class="total"><td></td><td colspan="3">계</td><td class="n">${cell('t:quote')}</td><td></td><td class="n">${cell('t:est')}</td><td colspan="2" class="small" style="text-align:right">본실행</td><td class="n">${cell('t:eac')}</td><td class="n">${cell('t:rate')}</td><td class="n">${cell('t:pl')}</td><td></td></tr>
      <tr class="sub2"><td></td><td colspan="3">부 가 세</td><td class="n">${cell('t:quoteV')}</td><td></td><td class="n">${cell('t:estV')}</td><td colspan="2"></td><td class="n">${cell('t:eacV')}</td><td></td><td class="n">${cell('t:plV')}</td><td></td></tr>
      <tr class="sub2"><td></td><td colspan="3">합 계</td><td class="n">${cell('t:quoteT')}</td><td></td><td class="n">${cell('t:estT')}</td><td colspan="2"></td><td class="n">${cell('t:eacT')}</td><td></td><td class="n">${cell('t:plT')}</td><td></td></tr>
    </tfoot>
  </table></div>
  <p class="small muted" style="margin:8px 2px 0">실행 단가만 넣으면 예상 수량으로, 실수량만 넣으면 예상 단가로 계산합니다 · 여러 거래처로 나뉜 항목은 실행내역에서 줄을 나눠 넣으세요</p>`;
}
function actLinkOptions(selected, M) {
  let h = '';
  M.groups.forEach(g => {
    const items = g.items.filter(x => x.kind === 'item');
    h += `<optgroup label="${esc(g.code + '. ' + g.cat.name)}">` + items.map(x => `<option value="${esc(x.key)}" ${x.key === selected ? 'selected' : ''}>${esc(x.it.name)}</option>`).join('') +
      `<option value="cat:${esc(g.cat.id)}" ${selected === 'cat:' + g.cat.id ? 'selected' : ''}>추가 공사비 (${esc(g.cat.name)})</option></optgroup>`;
  });
  if (M.risk.length) h += '<optgroup label="제경비">' + M.risk.map(x => `<option value="${esc(x.key)}" ${x.key === selected ? 'selected' : ''}>${esc(x.it.name)}</option>`).join('') + '</optgroup>';
  return h;
}
function renderActLines(M) {
  const LG = actLineGroups(M), cell = k => `<span data-ao="${esc(k)}"></span>`;
  let body = '';
  LG.forEach(g => {
    body += `<tr class="cat"><td colspan="5">${esc(g.title)}</td><td class="n">${cell('lg:' + g.id)}</td><td colspan="5"></td><td></td></tr>`;
    g.rows.forEach(r => {
      const c = M.calc.get(r.id), link = r.item || 'cat:' + r.cat;
      // 수량·단가를 비우고 금액만(또는 한쪽만) 넣은 줄은 계산에 쓴 값을 흐리게 보여 줌
      const qPh = r.q == null && c && c.q != null ? fmtQty(c.q) : '', pPh = r.p == null && c && c.q ? fmtUnitPrice(roundUnit(c.amt / c.q)) : '';
      body += `<tr class="act-line${c ? '' : ' empty'}">
        <td class="w-name">${actInput(r, '', 'name', r.name, { label: '명칭', ph: actLinkName(r, M) })}</td>
        <td>${actInput(r, '', 'spec', r.spec, { label: '규격' })}</td>
        <td>${actInput(r, '', 'unit', r.unit, { label: '단위' })}</td>
        <td>${actInput(r, '', 'q', r.q, { label: '수량', ph: qPh })}</td>
        <td>${actInput(r, '', 'p', r.p, { label: '단가', ph: pPh })}</td>
        <td>${actInput(r, '', 'amt', r.amt != null ? r.amt : c ? c.amt : null, { cls: r.amt != null ? 'manual' : c ? 'auto' : '', label: '금액' })}</td>
        <td><select class="cur-sel act-link" data-actrow="${esc(r.id)}" data-field="link" aria-label="연결 항목">${actLinkOptions(link, M)}</select></td>
        <td>${actInput(r, '', 'ref', r.ref, { label: '근거', ph: '결재·문서 번호', title: r.ref })}</td>
        <td>${actInput(r, '', 'vendor', r.vendor, { label: '매입처' })}</td>
        <td>${actInput(r, '', 'note', r.note, { label: '비고', ph: r.item ? '' : '발생 사유', title: r.note })}</td>
        <td>${actInput(r, '', 'date', r.date, { label: '일자', ph: 'YYYY-MM-DD' })}</td>
        <td class="row-act"><button type="button" class="icon-btn" data-act="actDel" data-id="${esc(r.id)}" aria-label="실행 줄 삭제" title="삭제">✕</button></td></tr>`;
    });
  });
  if (!body) body = '<tr><td colspan="12" class="muted" style="padding:16px">실행 줄이 없습니다 — 예산-실행 비교 표에 바로 넣거나, 붙여넣기·베텔게우스에서 가져오세요</td></tr>';
  return `
  <div class="toolbar act-filter"><span class="small muted">발주·계약 단위로 한 줄씩 · 연결 항목으로 예산-실행 비교에 합산 · 연결 항목이 '추가 공사비'인 줄은 비고에 발생 사유</span><span class="spacer"></span><button type="button" class="btn sm" data-act="actAddLine0">＋ 실행 줄</button></div>
  <div class="tbl-wrap"><table class="t act act-lines">
    <colgroup><col><col class="ac-spec"><col class="ac-unit"><col class="ac-q"><col class="ac-u"><col class="ac-amt2"><col class="ac-link"><col class="ac-ref"><col class="ac-v"><col class="ac-note"><col class="ac-date"><col class="ac-x"></colgroup>
    <thead><tr><th>명 칭</th><th>규 격</th><th>단위</th><th class="n">수 량</th><th class="n">단 가</th><th class="n">금 액</th><th>연결 항목</th><th>근 거</th><th>매입처</th><th>비 고</th><th>일자</th><th></th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr class="total"><td colspan="5">합 계</td><td class="n">${cell('lt')}</td><td colspan="6"></td></tr></tfoot>
  </table></div>`;
}
function actOutMap(M) {
  const o = new Map(), T = M.T, A = M.contract;
  const pct = (a, b) => (b ? fmtPct(a / b, 1) : '–');
  const signed = d => (d === 0 ? '0' : (d > 0 ? '+' : '−') + fmt(Math.abs(d)));
  const pcls = d => (d < 0 ? 'over' : d > 0 ? 'under' : '');
  const rcls = (a, b) => (!b ? '' : a / b > 1.0005 ? 'over' : a / b < 0.9995 ? 'under' : '');
  o.set('s:A', [fmt(A)]);
  o.set('s:B0', [fmt(M.estExec)]); o.set('s:r0', [pct(M.estExec, A)]); o.set('s:m0', [pct(A - M.estExec, A)]); o.set('s:d0', [fmt(A - M.estExec)]);
  o.set('s:B1', [fmt(T.eac), rcls(T.eac, M.estExec)]); o.set('s:r1', [pct(T.eac, A), rcls(T.eac, M.estExec)]); o.set('s:m1', [pct(A - T.eac, A)]); o.set('s:d1', [fmt(A - T.eac), A - T.eac < 0 ? 'over' : '']);
  const d = M.estExec - T.eac, nAct = S.P.actual.rows.length;
  o.set('s:note', [nAct ? `입찰실행 대비 본실행 ${fmtEok(Math.abs(d), 2)} ${d >= 0 ? '절감' : '증가'} · 실행 ${nAct}줄 입력 (예상 실행의 ${pct(T.covered, M.estExec)} 반영) · 준공추정 목표 원가율 ${pct(T.eac, A)}` : '실행 금액을 넣으면 본실행이 바뀝니다 — 아직은 입찰실행과 같습니다']);
  const rowOut = x => {
    const k = 'i:' + x.key;
    o.set(k + ':act', [x.has ? fmt(x.act) : '–']);
    o.set(k + ':q', [x.actQ != null ? fmtQty(x.actQ) : '–']);
    o.set(k + ':u', [x.actU != null ? fmtUnitPrice(roundUnit(x.actU)) : '–']);
    o.set(k + ':rate', [x.rate != null ? fmtPct(x.rate, 0) : '', x.rate != null ? rcls(x.rate, 1) : '']);
    o.set(k + ':pl', [x.pl != null ? signed(x.pl) : '', x.pl != null ? pcls(x.pl) : '']);
  };
  M.groups.forEach(g => {
    g.items.forEach(rowOut);
    g.extras.forEach(({ r, c }) => { const v = c ? c.amt : 0; o.set('x:' + r.id + ':pl', [v ? signed(-v) : '', v ? 'over' : '']); });
    const k = 'g:' + g.cat.id, pl = g.est - g.eac;
    o.set(k + ':est', [fmt(g.est)]); o.set(k + ':quote', [fmt(g.quote)]); o.set(k + ':eac', [fmt(g.eac)]);
    o.set(k + ':rate', [g.est && (g.act || g.extras.length) ? fmtPct(g.eac / g.est, 0) : '', rcls(g.eac, g.est)]);
    o.set(k + ':pl', [g.act || g.extras.length ? signed(pl) : '', g.act ? pcls(pl) : '']);
  });
  M.risk.forEach(rowOut);
  const rpl = M.rg.est - M.rg.eac;
  o.set('rg:est', [fmt(M.rg.est)]); o.set('rg:quote', [fmt(M.rg.quote)]); o.set('rg:eac', [fmt(M.rg.eac)]);
  o.set('rg:rate', [M.rg.act && M.rg.est ? fmtPct(M.rg.eac / M.rg.est, 0) : '']); o.set('rg:pl', [M.rg.act ? signed(rpl) : '', M.rg.act ? pcls(rpl) : '']);
  const tpl = T.est - T.eac, vr = (+S.P.pricing.vat || 10) / 100;
  o.set('t:est', [fmt(T.est)]); o.set('t:quote', [fmt(T.quote)]); o.set('t:eac', [fmt(T.eac)]);
  o.set('t:rate', [T.est ? fmtPct(T.eac / T.est, 1) : '–', rcls(T.eac, T.est)]); o.set('t:pl', [T.act ? signed(tpl) : '0', T.act ? pcls(tpl) : '']);
  [['quote', T.quote], ['est', T.est], ['eac', T.eac], ['pl', tpl]].forEach(([k, v]) => { const vv = roundTo(v * vr, 0); o.set('t:' + k + 'V', [k === 'pl' ? signed(vv) : fmt(vv)]); o.set('t:' + k + 'T', [k === 'pl' ? signed(v + vv) : fmt(v + vv)]); });
  if (S.P.actual.mode === 'lines') {
    let all = 0;
    actLineGroups(M).forEach(g => { const s = g.rows.reduce((a, r) => { const c = M.calc.get(r.id); return a + (c ? c.amt : 0); }, 0); all += s; o.set('lg:' + g.id, [fmt(s)]); });
    o.set('lt', [fmt(all)]);
  }
  return o;
}
function paintActual() {
  if (S.tab !== 'actual' || !$('.act-sum')) return;
  const M = actualModel(), o = actOutMap(M);
  $$('[data-ao]').forEach(el => {
    const v = o.get(el.dataset.ao) || [''];
    if (el.textContent !== v[0]) el.textContent = v[0];
    const cls = v[1] || '';
    if ((el.dataset.cls || '') !== cls) { if (el.dataset.cls) el.classList.remove(el.dataset.cls); if (cls) el.classList.add(cls); el.dataset.cls = cls; }
  });
  $$('table.act input[data-field="amt"]').forEach(el => {
    if (el === document.activeElement || !el.dataset.actrow) return;
    const r = actRowById(el.dataset.actrow); if (!r || r.amt != null) return;
    const c = M.calc.get(r.id), v = c ? fmt(c.amt) : '';
    if (el.value !== v) el.value = v;
    el.classList.toggle('auto', !!c);
  });
}

/* ── 입력 ── */
function newActRow(key) {
  const it = key.startsWith('_risk:') ? null : itemById(key) || actualBase().P.items.find(x => x.id === key);
  return { id: uid('a'), item: key, cat: it ? it.cat : '_risk', name: it ? it.name : '', spec: it ? it.spec || '' : '', unit: it ? it.unit : '식', q: null, p: null, amt: null, vendor: '', ref: '', date: todayISO(), note: '', src: '' };
}
function newExtraRow(cat) { return { id: uid('a'), item: null, cat, name: '', spec: '', unit: '식', q: null, p: null, amt: null, vendor: '', ref: '', date: todayISO(), note: '', src: '' }; }
function actBound(el) {
  const ds = el.dataset;
  if (ds.actcfg) return S.P.actual[ds.actcfg];
  const r = ds.actrow ? actRowById(ds.actrow) : null;
  if (!r) return null;
  if (ds.field === 'amt' && r.amt == null) { const M = actualModel(), c = M.calc.get(r.id); return c ? c.amt : null; }
  return r[ds.field];
}
document.addEventListener('input', e => {
  const el = e.target, ds = el.dataset || {};
  if (ds.actcfg) {
    const A = S.P.actual;
    if (ds.actcfg === 'contract') { const t = el.value.trim(); if (t === '') A.contract = null; else { const n = parseNum(t); if (!isFinite(n)) return; A.contract = n; } }
    else A[ds.actcfg] = el.value;
    touch(); paintActual(); return;
  }
  if ((ds.actrow == null && ds.actnew == null) || ds.field === 'link') return;
  let r = ds.actrow ? actRowById(ds.actrow) : null;
  if (!r && ds.actnew) {
    r = newActRow(ds.actnew); S.P.actual.rows.push(r);
    const tr = el.closest('tr');
    $$('[data-actnew]', tr || el.parentElement).forEach(x => { x.dataset.actrow = r.id; delete x.dataset.actnew; });
  }
  if (!r) return;
  const f = ds.field;
  if (f === 'q' || f === 'p' || f === 'amt') {
    const t = el.value.trim();
    if (t === '') r[f] = null;
    else { const n = parseNum(t); if (!isFinite(n)) return; r[f] = n; }
    if (f === 'amt') el.classList.toggle('manual', r.amt != null);
  } else r[f] = el.value;
  touch(); paintActual();
});
document.addEventListener('change', e => {
  const el = e.target, ds = el.dataset || {};
  if (ds.actui === 'base') { S.P.actual.base = el.value; touch(); renderPanel(); }
  else if (ds.actrow && ds.field === 'link') {
    const r = actRowById(ds.actrow); if (!r) return;
    const v = el.value;
    if (v.startsWith('cat:')) { r.item = null; r.cat = v.slice(4); }
    else { r.item = v; const it = itemById(v) || actualBase().P.items.find(x => x.id === v); r.cat = it ? it.cat : v.startsWith('_risk:') ? '_risk' : r.cat; }
    touch(); renderPanel();
  }
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-actview],[data-act="actTab"],[data-act="actMode"],[data-act="actGoLines"],[data-act="actAddExtra"],[data-act="actAddLine0"],[data-act="actDel"],[data-act="actBetel"],[data-act="actPaste"],[data-act="actXlsx"]');
  if (!t) return;
  const A = S.P.actual;
  if (t.dataset.actview) { A.view = t.dataset.actview; touch(); renderPanel(); return; }
  const act = t.dataset.act, id = t.dataset.id;
  if (act === 'actTab') { A.tab = id; renderPanel(); }
  else if (act === 'actMode') { A.mode = id === 'lines' ? 'lines' : 'cmp'; renderPanel(); }
  else if (act === 'actGoLines') {
    A.mode = 'lines'; renderPanel();
    const sel = $$('select.act-link').find(s => s.value === id);
    if (sel) { sel.closest('tr').scrollIntoView({ block: 'center' }); const f = $('input', sel.closest('tr')); if (f) f.focus({ preventScroll: true }); }
  } else if (act === 'actAddExtra') {
    const r = newExtraRow(t.dataset.cat); A.rows.push(r); touch(); renderPanel();
    const f = $(`[data-actrow="${r.id}"][data-field="name"]`); if (f) f.focus();
  } else if (act === 'actAddLine0') {
    const M = actualModel(), g = M.groups.find(x => x.items.length) || M.groups[0];
    const r = newExtraRow(g.cat.id); A.rows.push(r); touch(); renderPanel();
    const f = $(`[data-actrow="${r.id}"][data-field="name"]`); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); }
  } else if (act === 'actDel') {
    const i = A.rows.findIndex(r => r.id === id); if (i < 0) return;
    const r = A.rows[i]; A.rows.splice(i, 1); touch(); renderPanel();
    toast('실행 줄을 지웠습니다', '되돌리기', () => { A.rows.splice(Math.min(i, A.rows.length), 0, r); touch(); renderPanel(); });
  } else if (act === 'actBetel') openActualBetel();
  else if (act === 'actPaste') openActualPaste();
  else if (act === 'actXlsx') exportActualXlsx(t);
});
/* 표에 엑셀 붙여넣기: 선 칸부터 오른쪽·아래로 입력칸을 채움 */
document.addEventListener('paste', e => {
  const el = e.target;
  if (!el || !el.matches || !el.matches('table.act input.cell')) return;
  const text = e.clipboardData && e.clipboardData.getData('text/plain'); if (!text) return;
  const grid = parseTSV(text).filter(r => r.some(c => String(c).trim() !== ''));
  if (!grid.length || (grid.length === 1 && grid[0].length === 1)) return;
  e.preventDefault();
  const rows = $$('tbody tr', el.closest('table')).filter(tr => tr.querySelector('input.cell:not([disabled])'));
  const tr0 = el.closest('tr'), r0 = rows.indexOf(tr0), c0 = $$('input.cell', tr0).indexOf(el);
  let n = 0;
  grid.forEach((cols, i) => {
    const tr = rows[r0 + i]; if (!tr) return;
    const ins = $$('input.cell', tr);
    cols.forEach((v, j) => {
      const inp = ins[c0 + j]; if (!inp || inp.disabled) return;
      const t = String(v).replace(/\s*\n\s*/g, ' ').trim();
      if (!t && inp.dataset.actnew != null) return;   // 빈 칸으로 빈 실행 줄을 만들지 않음
      inp.value = t;
      inp.dispatchEvent(new Event('input', { bubbles: true })); n++;
    });
  });
  renderPanel();
  toast(`${n}칸을 붙여넣었습니다`, '되돌리기', () => histStep(-1));
});

/* ── 연결 항목 추천: 품명·규격(또는 연결 항목 이름)으로 견적 항목을 고름 ── */
const ACT_STOP = new Set(['공급', '설치', '시공', '공사', '자재', '일체', '포함', '및', '외', '등', '기타', '제작', '구매', '납품', '현장', '태양광', '발전소']);
function actTokens(s) {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/[()[\]{}·,./_*×x+]+/g, ' ').split(/\s+/).filter(w => w.length >= 2 && !ACT_STOP.has(w));
}
function actCandidates() {
  const B = actualBase(), seen = new Set(), list = [];
  B.P.items.concat(S.P.items).forEach(it => {
    if (seen.has(it.id)) return; seen.add(it.id);
    const r = B.R.rows[it.id] || S.R.rows[it.id];
    if (!r || (!r.amt && !S.P.actual.rows.some(x => x.item === it.id))) return;
    list.push({ it, toks: new Set(actTokens(it.name + ' ' + it.spec)), sq: betelSquash(String(it.name).normalize('NFKC').toLowerCase()), hint: (BETEL_HINTS[it.id] || '').toLowerCase(), work: /설치|시공|포설|공사|항타|시험/.test(it.name), set: it.cable ? cableItemSet(it.cable) : null, ub: betelUnitScale(it.unit)[0] });
  });
  return list;
}
function actSuggest(cands, name, spec, unit) {
  const text = String(name || '') + ' ' + String(spec || ''), low = text.normalize('NFKC').toLowerCase(), sq = betelSquash(low);
  const toks = actTokens(text), work = /설치|시공|포설|공사|노무|인건|항타|시험/.test(text), ub = betelUnitScale(unit)[0];
  const cab = parseCable(name, spec);
  let best = null, bestS = 0;
  cands.forEach(c => {
    let s = 0;
    if (c.sq && sq === c.sq) s += 100;
    else if (c.sq.length >= 2 && sq.includes(c.sq)) s += 40;
    if (c.hint && low.includes(c.hint)) s += 20;
    toks.forEach(w => { if (c.toks.has(w)) s += 6; });
    if (cab && c.set) { s += 10; if (cab.family === c.set.family) s += 15; if (cab.area === c.set.area) s += 10; if (!!cab.al === !!c.set.al) s += 3; }
    if (ub && ub === c.ub) s += 3;
    if (work === c.work) s += 4;
    if (s > bestS) { bestS = s; best = c; }
  });
  return bestS >= 18 ? best.it.id : '';
}
function actTargetOptions(selected, M) {
  return `<option value="">— 가져오지 않음 —</option>` + actLinkOptions(selected, M || actualModel());
}
function actImport(lines, srcTag) {
  const A = S.P.actual, added = [];
  lines.forEach(l => {
    if (!l.target) return;
    const isCat = l.target.startsWith('cat:'), it = isCat || l.target.startsWith('_risk:') ? null : itemById(l.target) || actualBase().P.items.find(x => x.id === l.target);
    const r = { id: uid('a'), item: isCat ? null : l.target, cat: isCat ? l.target.slice(4) : it ? it.cat : '_risk', name: l.name || '', spec: l.spec || '', unit: l.unit || (it ? it.unit : '식'),
      q: numOrNull(l.q), p: numOrNull(l.p), amt: numOrNull(l.amt), vendor: l.vendor || '', ref: l.ref || '', date: l.date || todayISO(), note: l.note || '', src: l.src || srcTag || '' };
    if (r.amt == null && (r.q == null || r.p == null)) return;
    A.rows.push(r); added.push(r.id);
  });
  if (!added.length) { toast('가져올 줄이 없습니다'); return 0; }
  touch(); renderPanel();
  toast(`실행 ${added.length}줄을 넣었습니다`, '되돌리기', () => { A.rows = A.rows.filter(r => !added.includes(r.id)); touch(); renderPanel(); });
  return added.length;
}

/* ── 베텔게우스 계약·기성에서 가져오기 ── */
let betelDocLines = { rev: -1, by: null };
function betelLinesOfDoc(di) {
  if (betelDocLines.rev !== Betel.rev) {
    const by = new Map();
    Betel.data.items.forEach((r, i) => { if (!by.has(r[0])) by.set(r[0], []); by.get(r[0]).push(i); });
    betelDocLines = { rev: Betel.rev, by };
  }
  return betelDocLines.by.get(di) || [];
}
function betelLineAmt(r) { const q = +r[4] || 0, p = betelUnitPrice(r); return Math.round(q * p); }
function openActualBetel() {
  const STAGES = [['계약', '계약·발주'], ['기성', '기성'], ['준공', '준공'], ['견적', '견적']];
  const st = { q: '', stages: new Set(['계약']), site: '', picks: new Map(), docOn: new Map() };
  const name = String(S.P.info.name || '');
  openDialog('', async dlg => {
    dlg.classList.add('wide');
    if (!Betel.data) await betelLoad();
    const cands = Betel.data ? actCandidates() : [];
    const M0 = actualModel();
    const importedTo = new Map(S.P.actual.rows.filter(r => r.src.startsWith('betel:')).map(r => [r.src.slice(6), actLinkName(r, M0)]));
    const imported = new Set(importedTo.keys());
    const docsAll = () => {
      const D = Betel.data; if (!D) return [];
      return D.docs.map((d, di) => ({ d, di })).filter(({ d }) => (d[7] || '매입') === '매입' && st.stages.has(d[9] || d[5]));
    };
    const sites = () => {
      const m = new Map();
      docsAll().forEach(({ d, di }) => {
        const k = d[2] || '(현장 미지정)'; const s = m.get(k) || { name: k, docs: 0, amt: 0 };
        s.docs++; betelLinesOfDoc(di).forEach(i => { s.amt += betelLineAmt(Betel.data.items[i]); }); m.set(k, s);
      });
      return Array.from(m.values()).sort((a, b) => b.docs - a.docs || b.amt - a.amt);
    };
    if (Betel.data && !st.site) {
      const words = actTokens(name).filter(w => w.length >= 2);
      const hit = sites().find(s => words.some(w => s.name.toLowerCase().includes(w)));
      if (hit) st.site = hit.name;
    }
    const draw = () => {
      if (!Betel.data) {
        dlg.innerHTML = `<div class="bg-head"><h3>베텔게우스에서 실행 가져오기</h3></div><div class="banner" style="margin:12px 0">베텔게우스 자료가 없습니다. <button type="button" class="btn sm" data-ab="sync">srv4에서 가져오기</button></div><div class="actions"><button type="button" class="btn" data-ab="close">닫기</button></div>`;
        return;
      }
      const ss = sites().filter(s => !st.q || s.name.toLowerCase().includes(st.q.toLowerCase()));
      const TM = actualModel();
      const docs = docsAll().filter(({ d }) => (d[2] || '(현장 미지정)') === st.site).sort((a, b) => String(a.d[3]).localeCompare(String(b.d[3])));
      let rows = '', total = 0, nSel = 0, shown = 0;
      docs.forEach(({ d, di }) => {
        const lines = betelLinesOfDoc(di);
        const docAmt = lines.reduce((a, i) => a + betelLineAmt(Betel.data.items[i]), 0);
        const on = st.docOn.has(d[0]) ? st.docOn.get(d[0]) : true;
        rows += `<tr class="cat"><td class="c-chk"><input type="checkbox" data-adoc="${esc(d[0])}" ${on ? 'checked' : ''} aria-label="문서 선택"></td>
          <td colspan="4">${esc(d[3] || '')} · ${esc(d[9] || d[5] || '')} · <b>${esc(d[1] || '')}</b> · ${esc(d[6] || d[12] || '')}</td><td class="n">${fmt(docAmt)}</td>
          <td><select class="cur-sel" data-adocto="${esc(d[0])}" aria-label="문서 전체 대상"><option value="">줄마다 지정</option>${actLinkOptions('', TM)}</select></td></tr>`;
        lines.forEach(i => {
          if (shown > 600) return;
          const r = Betel.data.items[i], key = d[0] + '-' + r[9], done = imported.has(key);
          if (!st.picks.has(key)) st.picks.set(key, actSuggest(cands, r[1], r[2], r[3]));
          const tgt = st.picks.get(key), amt = betelLineAmt(r), sel = on && !done && !!tgt;
          if (sel) { total += amt; nSel++; }
          shown++;
          rows += `<tr class="${done ? 'excl' : ''}"><td class="c-chk">${done ? '<span class="chip">가져옴</span>' : ''}</td>
            <td class="clip" title="${esc(r[1])}">${esc(r[1])}</td><td class="clip small" title="${esc(r[2])}">${esc(r[2])}</td><td class="nowrap">${esc(r[3])}</td>
            <td class="n">${r[4] ? fmtQty(+r[4]) : ''}</td><td class="n">${fmt(amt)}<div class="basis">@ ${fmtUnitPrice(betelUnitPrice(r))}</div></td>
            <td>${done ? `<span class="small muted">→ ${esc(importedTo.get(key) || '')}</span>` : `<select class="cur-sel act-tgt" data-aline="${esc(key)}" aria-label="대상">${actTargetOptions(tgt, TM)}</select>`}</td></tr>`;
        });
      });
      dlg.innerHTML = `<div class="bg-head"><h3>베텔게우스에서 실행 가져오기</h3><span class="spacer"></span><span class="small muted">동기화 ${esc(betelAtText())}</span>${DESK && DESK.betel ? '<button type="button" class="btn sm" data-ab="sync">동기화</button>' : ''}</div>
        <div class="bg-dirs">${STAGES.map(([v, l]) => `<label class="check"><input type="checkbox" data-astage="${v}" ${st.stages.has(v) ? 'checked' : ''}> ${l}</label>`).join('')}
          <span class="small muted">· 매입 문서 · 기성은 계약과 겹칠 수 있습니다</span></div>
        <div class="act-imp">
          <div class="act-sites"><input class="inp" id="aSiteQ" value="${esc(st.q)}" placeholder="현장 찾기" autocomplete="off" aria-label="현장 찾기">
            <div class="act-site-list">${ss.map(s => `<button type="button" class="act-site${s.name === st.site ? ' on' : ''}" data-asite="${esc(s.name)}"><span>${esc(s.name)}</span><small>${s.docs}건 · ${fmtEok(s.amt, 1)}</small></button>`).join('') || '<p class="small muted">맞는 현장이 없습니다</p>'}</div></div>
          <div class="act-docs">${st.site ? `<div class="tbl-wrap bg-tbl"><table class="t"><thead><tr><th></th><th>품명</th><th>규격</th><th>단위</th><th class="n">수량</th><th class="n">금액</th><th>연결 항목</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="muted">문서 없음</td></tr>'}</tbody></table></div>` : '<p class="muted" style="padding:20px">왼쪽에서 현장을 고르세요</p>'}</div>
        </div>
        <div class="bg-foot"><span class="small">연결 항목이 정해진 <b>${nSel}</b>줄 · 합계 <b>${fmt(total)}</b>원 <span class="muted">(부가세 별도 단가 기준)</span></span><span class="spacer"></span>
          <button type="button" class="btn" data-ab="close">닫기</button><button type="button" class="btn primary" data-ab="go" ${nSel ? '' : 'disabled'}>가져오기</button></div>`;
    };
    draw();
    dlg.addEventListener('input', e => { if (e.target.id === 'aSiteQ') { st.q = e.target.value; const pos = e.target.selectionStart; draw(); const q = $('#aSiteQ', dlg); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (er) { /* 무시 */ } } } });
    dlg.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.astage) { if (t.checked) st.stages.add(t.dataset.astage); else st.stages.delete(t.dataset.astage); draw(); }
      else if (t.dataset.adoc) { st.docOn.set(t.dataset.adoc, t.checked); draw(); }
      else if (t.dataset.aline) { st.picks.set(t.dataset.aline, t.value); draw(); }
      else if (t.dataset.adocto != null && t.value) {
        const di = Betel.data.docs.findIndex(d => d[0] === t.dataset.adocto);
        betelLinesOfDoc(di).forEach(i => st.picks.set(t.dataset.adocto + '-' + Betel.data.items[i][9], t.value));
        draw();
      }
    });
    dlg.addEventListener('click', async e => {
      const s = e.target.closest('[data-asite]'); if (s) { st.site = s.dataset.asite; draw(); return; }
      const b = e.target.closest('[data-ab]'); if (!b) return;
      if (b.dataset.ab === 'close') closeDialog();
      else if (b.dataset.ab === 'sync') { await betelSync(b); draw(); }
      else if (b.dataset.ab === 'go') {
        const out = [];
        Betel.data.docs.forEach((d, di) => {
          if ((d[2] || '(현장 미지정)') !== st.site || !st.stages.has(d[9] || d[5]) || (d[7] || '매입') !== '매입') return;
          if (st.docOn.has(d[0]) && !st.docOn.get(d[0])) return;
          betelLinesOfDoc(di).forEach(i => {
            const r = Betel.data.items[i], key = d[0] + '-' + r[9], tgt = st.picks.get(key);
            if (!tgt || imported.has(key)) return;
            const file = String(d[12] || '').replace(/\.[a-z0-9]{2,5}$/i, '');   // 근거: 파일 이름, 없으면 제목·날짜
            out.push({ target: tgt, name: r[1], spec: r[2], unit: r[3], q: +r[4] || null, p: betelUnitPrice(r) || null, amt: (+r[4] ? null : betelUnitPrice(r)), vendor: d[1], ref: file || [d[6], d[4]].filter(Boolean).join(' · '), date: d[4] || d[3], note: d[9] || d[5] || '', src: 'betel:' + key });
          });
        });
        closeDialog();
        actImport(out, 'betel');
      }
    });
  });
}

/* ── 엑셀 실행내역 붙여넣기 (실행내역서 4번 시트 순서: 명칭·규격·단위·수량·단가·금액·합계(연결 항목)·근거·매입처) ── */
const ACT_PASTE_FIELDS = [['', '무시'], ['name', '명칭'], ['spec', '규격'], ['unit', '단위'], ['q', '수량'], ['p', '단가'], ['amt', '금액'], ['link', '연결 항목'], ['ref', '근거'], ['vendor', '매입처'], ['basis', '비고']];
const ACT_PASTE_ORDER = ['name', 'spec', 'unit', 'q', 'p', 'amt', 'link', 'ref', 'vendor', 'basis'];
function actGuessField(h, vals) {
  const s = String(h || '').replace(/\s+/g, '');
  if (!s) return '';
  if (/근거|품의|결재|문서번호/.test(s)) return 'ref';
  if (/매입처|거래처|업체|공급처|납품처|협력사/.test(s)) return 'vendor';
  if (/연결|예산항목|비교항목/.test(s)) return 'link';
  if (/^합계$/.test(s)) { const v = vals.filter(x => String(x).trim()); return v.length && v.filter(x => !isFinite(parseNum(x))).length > v.length / 2 ? 'link' : 'amt'; }
  if (/명칭|품명|품목/.test(s)) return 'name';
  if (/^비용$/.test(s)) return '';
  return guessField(h);
}
function actDetectHeader(grid) {
  const width = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const col = c => grid.slice(1, 40).map(r => r[c] == null ? '' : r[c]);
  const g0 = Array.from({ length: width }, (_, c) => actGuessField(grid[0] && grid[0][c], col(c)));
  if (g0.filter(Boolean).length < 2) return { fields: ACT_PASTE_ORDER.slice(0, width).concat(Array(Math.max(0, width - ACT_PASTE_ORDER.length)).fill('')), skip: 0 };
  let skip = 1;
  if (grid[1]) {   // 두 줄 머리(비용 → 단가·금액)
    const g1 = Array.from({ length: width }, (_, c) => actGuessField(grid[1][c], col(c)));
    if (g1.some(Boolean) && grid[1].every(v => !String(v || '').trim() || !isFinite(parseNum(v)))) { g1.forEach((f, c) => { if (!g0[c] && f) g0[c] = f; }); skip = 2; }
  }
  return { fields: g0, skip };
}
function openActualPaste() {
  let grid = [], fields = [], skip = 0, picks = [];
  openDialog(`<h3>실행내역 붙여넣기</h3>
    <textarea class="inp" id="aPasteBox" rows="5" placeholder="엑셀 실행내역(명칭·규격·단위·수량·단가·금액·합계(연결 항목)·근거·매입처)을 복사해 붙여넣으세요" spellcheck="false"></textarea>
    <div class="toolbar" style="margin:10px 0 0"><span class="small muted" id="aPasteHead"></span><span class="spacer"></span><span class="small muted" id="aPasteCount"></span></div>
    <div id="aPastePrev"></div>
    <div class="actions"><button type="button" class="btn" data-apd="cancel">취소</button><button type="button" class="btn primary" data-apd="add" disabled>넣기</button></div>`, dlg => {
    dlg.classList.add('wide');
    const cands = actCandidates();
    const box = $('#aPasteBox', dlg), prev = $('#aPastePrev', dlg), addBtn = $('[data-apd="add"]', dlg);
    const lines = () => grid.slice(skip).map(cols => {
      const o = {};
      fields.forEach((f, i) => { if (f) o[f] = String(cols[i] == null ? '' : cols[i]).replace(/\s*\n\s*/g, ' ').trim(); });
      return o;
    });
    const usable = o => { const q = parseNum(o.q), p = parseNum(o.p), a = parseNum(o.amt); return (o.name || o.spec) && !/^(소\s*계|합\s*계|총\s*계|계)$/.test(o.name || '') && (isFinite(a) || (isFinite(q) && isFinite(p))); };
    const draw = () => {
      grid = parseTSV(box.value).filter(r => r.some(c => String(c).trim() !== ''));
      const width = grid.reduce((m, r) => Math.max(m, r.length), 0);
      if (!grid.length) { prev.innerHTML = ''; addBtn.disabled = true; $('#aPasteCount', dlg).textContent = ''; return; }
      if (fields.length !== width) { const h = actDetectHeader(grid); fields = h.fields; skip = h.skip; picks = []; }
      $('#aPasteHead', dlg).textContent = skip ? `제목 ${skip}줄 건너뜀` : '제목 없음 · 실행내역 순서로 읽음';
      const ls = lines();
      ls.forEach((o, i) => {
        if (picks[i] != null) return;
        if (!usable(o)) { picks[i] = ''; return; }
        picks[i] = (o.link && actSuggest(cands, o.link, '', o.unit)) || actSuggest(cands, o.name, o.spec, o.unit) || '';
      });
      const ok = ls.filter((o, i) => picks[i] && usable(o)).length;
      $('#aPasteCount', dlg).textContent = `${ok} / ${ls.filter(usable).length}줄 연결`;
      addBtn.disabled = !ok; addBtn.textContent = ok ? ok + '줄 넣기' : '넣기';
      const sel = i => `<select class="cur-sel" data-apcol="${i}">${ACT_PASTE_FIELDS.map(([v, l]) => `<option value="${v}" ${fields[i] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      const TM = actualModel();
      prev.innerHTML = `<div class="tbl-wrap bg-tbl" style="margin-top:10px"><table class="t"><thead><tr><th>연결 항목</th>${fields.map((f, i) => `<th>${sel(i)}</th>`).join('')}</tr></thead>
        <tbody>${grid.slice(skip).slice(0, 200).map((r, i) => `<tr class="${usable(ls[i]) ? '' : 'excl'}"><td>${usable(ls[i]) ? `<select class="cur-sel act-tgt" data-apick="${i}" aria-label="연결 항목">${actTargetOptions(picks[i], TM)}</select>` : '<span class="small muted">건너뜀</span>'}</td>${fields.map((f, j) => `<td class="clip${f ? '' : ' muted'}">${esc(r[j] == null ? '' : r[j])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    };
    box.addEventListener('input', draw);
    dlg.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.apcol != null) { fields[+t.dataset.apcol] = t.value; picks = []; draw(); }
      else if (t.dataset.apick != null) { picks[+t.dataset.apick] = t.value; draw(); }
    });
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-apd]'); if (!b) return;
      if (b.dataset.apd === 'cancel') { closeDialog(); return; }
      const out = lines().map((o, i) => {
        if (!usable(o)) return { target: '' };
        const q = parseNum(o.q), p = parseNum(o.p), a = parseNum(o.amt);
        return { target: picks[i], name: o.name, spec: o.spec, unit: o.unit, q: isFinite(q) ? q : null, p: isFinite(p) ? p : null, amt: isFinite(a) && !(isFinite(q) && isFinite(p)) ? a : null, vendor: o.vendor, ref: o.ref, note: o.basis || '', src: 'paste' };
      });
      closeDialog(); actImport(out, 'paste');
    });
  });
}

/* ── 실행예산서 Excel (1. 갑지 · 2. 이력 · 3. 예산내역 · 4. 실행내역 · 5. 예산-실행 비교 · 5.1 추가 공사비) ── */
/* 테두리: border 기본 thin · border:null 이면 지정한 변만 · 변에 null 을 주면 그 변은 없음 */
function axBox(o) {
  const b = o.border === undefined ? 'thin' : o.border, out = {};
  ['top', 'bottom', 'left', 'right'].forEach(k => { const v = k in o ? o[k] : b; if (v) out[k] = XS.b(v); });
  return out;
}
function axStyle(o) {
  return {
    font: { name: '맑은 고딕', sz: o.sz || 11, bold: !!o.bold, color: { rgb: o.color || '000000' } },
    fill: o.fill ? { patternType: 'solid', fgColor: { rgb: o.fill } } : undefined,
    border: axBox(o), alignment: { horizontal: o.h || 'center', vertical: 'center', wrapText: !!o.wrap, shrinkToFit: !!o.shrink, indent: o.indent || 0 },
  };
}
function axSheet() { return { ws: {}, max: { r: 0, c: 0 } }; }
function axSet(S2, a, v, o, f, z) {
  const d = XLSX.utils.decode_cell(a);
  S2.max.r = Math.max(S2.max.r, d.r); S2.max.c = Math.max(S2.max.c, d.c);
  return xsCell(S2.ws, a, v, axStyle(o || {}), f, z);
}
function axFinish(S2, cols, rows, extra) {
  const ws = S2.ws;
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: S2.max });
  ws['!cols'] = cols.map(wch => ({ wch }));
  if (rows) ws['!rows'] = rows;
  ws['!margins'] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  return Object.assign(ws, extra || {});
}
/* 내역서 모양 시트(예산내역·실행내역·추가 공사비): 제목 · 두 줄 머리 · 구분 줄(소계) · 합계 */
function axBoqSheet(title, head8, groups, lineOut) {
  const S2 = axSheet(), A = (a, v, o, f, z) => axSet(S2, a, v, o, f, z);
  const HF = 'DAEEF3';
  A('B2', title, { sz: 22, bold: true, fill: HF, left: 'medium', top: 'medium', bottom: 'medium', right: 'medium' });
  for (const c of 'CDEFGHIJ') A(c + '2', '', { fill: HF, top: 'medium', bottom: 'medium', right: c === 'J' ? 'medium' : null, border: null });
  xsMerge(S2.ws, 'B2:J2');
  const hd = (a, t, o) => A(a, t, Object.assign({ bold: true, fill: HF, border: 'thin' }, o || {}));
  hd('B4', '명 칭', { left: 'medium', top: 'medium' }); hd('B5', '', { left: 'medium', bottom: 'double' }); xsMerge(S2.ws, 'B4:B5');
  hd('C4', '규 격', { top: 'medium' }); hd('C5', '', { bottom: 'double' }); xsMerge(S2.ws, 'C4:C5');
  hd('D4', '단 위', { top: 'medium' }); hd('D5', '', { bottom: 'double' }); xsMerge(S2.ws, 'D4:D5');
  hd('E4', '수 량', { top: 'medium' }); hd('E5', '', { bottom: 'double' }); xsMerge(S2.ws, 'E4:E5');
  hd('F4', '비 용', { top: 'medium' }); hd('G4', '', { top: 'medium' }); xsMerge(S2.ws, 'F4:G4'); hd('F5', '단 가', { bottom: 'double' }); hd('G5', '금 액', { bottom: 'double' });
  [['H', head8[0]], ['I', head8[1]], ['J', head8[2]]].forEach(([c, t]) => { if (!t) return; hd(c + '4', t, { top: 'medium', right: c === 'J' ? 'medium' : 'thin' }); hd(c + '5', '', { bottom: 'double', right: c === 'J' ? 'medium' : 'thin' }); xsMerge(S2.ws, `${c}4:${c}5`); });
  let r = 6;
  const secRows = [], refs = new Map();
  groups.forEach(g => {
    const rs = r; r++;
    const first = r;
    g.lines.forEach(x => { lineOut(A, r, x); refs.set(x.ref, r); r++; });
    const last = r - 1;
    A('B' + rs, g.title, { bold: true, fill: 'FFFFCC', h: 'left', left: 'medium', border: 'thin' });
    for (const c of 'CDEFG') A(c + rs, '', { fill: 'FFFFCC', border: 'thin' });
    A('H' + rs, g.lines.length ? null : 0, { fill: 'FFFFCC', border: 'thin', h: 'right' }, g.lines.length ? `SUM(G${first}:G${last})` : null, XS.ACC);
    S2.ws['H' + rs].v = g.sum || 0;
    A('I' + rs, '', { fill: 'FFFFCC', border: 'thin' }); A('J' + rs, '', { fill: 'FFFFCC', border: 'thin', right: 'medium' });
    secRows.push(rs);
  });
  const total = groups.reduce((a, g) => a + (g.sum || 0), 0);
  A('B' + r, '합 계', { bold: true, fill: HF, h: 'left', left: 'medium', top: 'double', bottom: 'medium' });
  for (const c of 'CDEFG') A(c + r, '', { fill: HF, top: 'double', bottom: 'medium', border: null });
  xsMerge(S2.ws, `B${r}:G${r}`);
  A('H' + r, total, { bold: true, fill: HF, top: 'double', bottom: 'medium', border: 'thin', h: 'right' }, secRows.length ? secRows.map(x => 'H' + x).join('+') : null, XS.ACC);
  A('I' + r, '', { fill: HF, top: 'double', bottom: 'medium' }); A('J' + r, '', { fill: HF, top: 'double', bottom: 'medium', right: 'medium' });
  const rows = []; for (let i = 0; i <= r; i++) rows.push({ hpt: 25 }); rows[0] = { hpt: 10 }; rows[1] = { hpt: 50 }; rows[2] = { hpt: 12 }; rows[3] = { hpt: 18 }; rows[4] = { hpt: 18 };
  const ws = axFinish(S2, [2.7, 38.2, 32, 9.7, 16, 16, 19, 24, 24, 22], rows);
  return { ws, refs, totalRow: r, total };
}
async function exportActualXlsx(btn) {
  await withBusy(btn, 'Excel 만드는 중…', async () => {
    await loadScript(LIBS.xlsx);
    const X = window.XLSX, M = actualModel(), T = M.T, P = S.P, A = S.P.actual, BP = M.B.P, BR = M.B.R, V = BR.V;
    const lineAmt = r => { const c = M.calc.get(r.id); return c ? c.amt : 0; };
    const lineCell = (Af, rr, x, extraLink) => {
      const r = x.row, c = M.calc.get(r.id), q = c && c.q != null ? c.q : r.q, base = { border: 'thin', shrink: true };
      Af('B' + rr, r.name || actLinkName(r, M), Object.assign({}, base, { h: 'left', left: 'medium', wrap: true }));
      Af('C' + rr, r.spec, base); Af('D' + rr, r.unit, base);
      Af('E' + rr, q != null ? q : null, base, null, numZ(q));
      Af('F' + rr, r.p != null ? r.p : (c && q ? c.amt / q : null), base, null, numZ(r.p));
      if (r.amt == null && q != null && r.p != null) Af('G' + rr, c ? c.amt : 0, base, `ROUND(E${rr}*F${rr},0)`, XS.ACC);
      else Af('G' + rr, c ? c.amt : 0, base, null, XS.ACC);
      return c;
    };
    // 4. 실행내역
    const LG = actLineGroups(M);
    const sh4 = axBoqSheet('내 역 서', ['합 계', '근 거', '매입처'], LG.map(g => ({ title: g.title, sum: g.rows.reduce((a, r) => a + lineAmt(r), 0), lines: g.rows.map(r => ({ ref: r.id, row: r })) })), (Af, rr, x) => {
      lineCell(Af, rr, x);
      Af('H' + rr, actLinkName(x.row, M), { border: 'thin', h: 'center', shrink: true });
      Af('I' + rr, x.row.ref, { border: 'thin', sz: 8, wrap: true });
      Af('J' + rr, x.row.vendor, { border: 'thin', right: 'medium', shrink: true });
    });
    // 3. 예산내역 (입찰실행 기준의 원가 내역)
    const bGroups = [];
    BP.cats.forEach((c, i) => {
      const items = BP.items.filter(it => it.cat === c.id && it.on && BR.rows[it.id] && BR.rows[it.id].qty);
      if (items.length) bGroups.push({ title: catCode(i) + '. ' + c.name, sum: items.reduce((a, it) => a + BR.rows[it.id].amt, 0), lines: items.map(it => ({ ref: it.id, it, r: BR.rows[it.id] })) });
    });
    const rk = BR.risk.filter(x => x.on && x.amt);
    if (rk.length) bGroups.push({ title: '제경비', sum: BR.riskTotal, lines: rk.map(x => ({ ref: '_risk:' + x.id, it: { name: x.name, spec: '원가의 ' + fmtFixed(x.pct, 2) + '%', unit: '식', vendor: '' }, r: { qty: 1, unit: x.amt, amt: x.amt } })) });
    const sh3 = axBoqSheet('내 역 서', ['합 계', '매입처', ''], bGroups, (Af, rr, x) => {
      const base = { border: 'thin', shrink: true };
      Af('B' + rr, x.it.name, Object.assign({}, base, { h: 'left', left: 'medium', wrap: true })); Af('C' + rr, x.it.spec || '', base); Af('D' + rr, x.it.unit, base);
      Af('E' + rr, x.r.qty, base, null, numZ(x.r.qty)); Af('F' + rr, x.r.unit, base, null, numZ(x.r.unit)); Af('G' + rr, x.r.amt, base, `ROUND(E${rr}*F${rr},0)`, XS.ACC);
      Af('H' + rr, '', base); Af('I' + rr, x.it.vendor || '', base); Af('J' + rr, '', Object.assign({}, base, { right: 'medium' }));
    });
    // 5.1 추가 공사비
    const exGroups = M.groups.filter(g => g.extras.length).map(g => ({ title: g.code + '. ' + g.cat.name, sum: g.extras.reduce((a, x) => a + (x.c ? x.c.amt : 0), 0), lines: g.extras.map(x => ({ ref: x.r.id, row: x.r })) }));
    const sh51 = axBoqSheet('내 역 서 (추가 공사비)', ['발생 사유', '매입처', '근 거'], exGroups, (Af, rr, x) => {
      lineCell(Af, rr, x);
      Af('H' + rr, x.row.note, { border: 'thin', h: 'left', wrap: true }); Af('I' + rr, x.row.vendor, { border: 'thin', shrink: true }); Af('J' + rr, x.row.ref, { border: 'thin', right: 'medium', sz: 8 });
    });
    // 5. 예산-실행 비교
    const S5 = axSheet(), C5 = (a, v, o, f, z) => axSet(S5, a, v, o, f, z);
    const HD = 'DDD9C4', BL = 'DCE6F1', OR = 'FDE9D9';
    ['번호', '품 명', '수량', '견적 단가', '견적 금액', '예상 실행 단가', '예상 실행 금액', '실수량', '실행 단가', '실행 금액', '원가율', '실행 손익', '비 고'].forEach((t, i) => C5(X.utils.encode_cell({ r: 2, c: i }), t, { bold: true, sz: 10, fill: i === 10 || i === 11 ? BL : HD, top: 'medium', bottom: 'medium', left: i === 0 ? 'medium' : 'hair', right: i === 12 ? 'medium' : 'hair' }));
    let r5 = 4, no = 0;
    const firstR = r5, sumRows = [];
    const base5 = { sz: 11, shrink: true, border: 'hair' };
    const item5 = (x, label) => {
      no++;
      const it = x.it, refs = x.acts.map(a => sh4.refs.get(a.id)).filter(Boolean);
      C5('A' + r5, no, Object.assign({}, base5, { left: 'medium' })); C5('B' + r5, label || it.name, Object.assign({}, base5, { h: 'left' }));
      C5('C' + r5, x.estQ != null ? x.estQ : 1, base5, null, numZ(x.estQ));
      C5('D' + r5, x.quoteU != null ? x.quoteU : x.quote, base5, null, numZ(x.quoteU)); C5('E' + r5, x.quote, base5, `ROUND(D${r5}*C${r5},0)`, XS.ACC);
      C5('F' + r5, x.estU != null ? x.estU : x.est, base5, null, numZ(x.estU)); C5('G' + r5, x.est, base5, `ROUND(F${r5}*C${r5},0)`, XS.ACC);
      // 실수량을 모르면 예상 수량과 같다고 봄 → 원가율 = 실행 단가 ÷ 예상 실행 단가 (= 금액 비)
      const cq = x.estQ != null ? x.estQ : 1, hq = x.has && x.actQ != null ? x.actQ : cq;
      C5('H' + r5, hq, base5, x.has && x.actQ != null ? null : `C${r5}`, numZ(hq));
      if (x.has && refs.length) C5('J' + r5, x.act, Object.assign({}, base5, { fill: OR }), refs.map(n => `'4. 실행내역'!G${n}`).join('+'), XS.ACC);
      else C5('J' + r5, x.eac, Object.assign({}, base5, { color: '808080' }), `G${r5}`, XS.ACC);
      const iu = hq ? x.eac / hq : 0;
      C5('I' + r5, iu, base5, `IF(H${r5},J${r5}/H${r5},0)`, numZ(roundUnit(iu)));
      C5('K' + r5, x.rate != null ? x.rate : x.est ? 1 : '', Object.assign({}, base5, { fill: BL }), `IF(F${r5},I${r5}/F${r5},IF(G${r5},J${r5}/G${r5},""))`, '0%');
      C5('L' + r5, x.est - x.eac, Object.assign({}, base5, { fill: BL, color: '974806' }), `G${r5}-J${r5}`, XS.ACC);
      C5('M' + r5, x.has ? (refs.length ? '4. 실행내역 ' + refs.join(', ') + '행' : '') + (x.acts[0] && x.acts[0].vendor ? ' · ' + [...new Set(x.acts.map(a => a.vendor).filter(Boolean))].join(', ') : '') : '실행 미입력 (예상 실행)', Object.assign({}, base5, { sz: 9, bold: x.has, color: x.has ? 'C00000' : '808080', right: 'medium' }));
      r5++;
    };
    M.groups.forEach(g => {
      if (!g.items.length && !g.extras.length) return;
      C5('B' + r5, g.code + '. ' + g.cat.name, { bold: true, h: 'left', fill: 'F2F2F2', border: 'hair', left: 'hair' });
      for (const c of 'ACDEFGHIJKLM') C5(c + r5, '', { fill: 'F2F2F2', border: 'hair', left: c === 'A' ? 'medium' : 'hair', right: c === 'M' ? 'medium' : 'hair' });
      r5++;
      g.items.forEach(x => item5(x));
      g.extras.forEach(({ r, c }) => {
        no++;
        const ref = sh51.refs.get(r.id);
        C5('A' + r5, no, Object.assign({}, base5, { left: 'medium' })); C5('B' + r5, '(추가) ' + (r.name || '추가 공사비'), Object.assign({}, base5, { h: 'left' }));
        for (const cc of 'CDEFG') C5(cc + r5, cc === 'E' || cc === 'G' ? 0 : '', base5, null, XS.ACC);
        C5('H' + r5, 1, base5); C5('J' + r5, c ? c.amt : 0, Object.assign({}, base5, { fill: OR }), ref ? `'5.1 추가 공사비'!G${ref}` : null, XS.ACC);
        C5('I' + r5, c ? c.amt : 0, base5, `J${r5}`, XS.ACC); C5('K' + r5, '', Object.assign({}, base5, { fill: BL }));
        C5('L' + r5, -(c ? c.amt : 0), Object.assign({}, base5, { fill: BL, color: '974806' }), `G${r5}-J${r5}`, XS.ACC);
        C5('M' + r5, '추가 공사비' + (r.vendor ? ' · ' + r.vendor : ''), Object.assign({}, base5, { sz: 9, bold: true, color: 'C00000', right: 'medium' }));
        r5++;
      });
    });
    if (M.risk.length) {
      C5('B' + r5, '제경비', { bold: true, h: 'left', fill: 'F2F2F2', border: 'hair' });
      for (const c of 'ACDEFGHIJKLM') C5(c + r5, '', { fill: 'F2F2F2', border: 'hair', left: c === 'A' ? 'medium' : 'hair', right: c === 'M' ? 'medium' : 'hair' });
      r5++;
      M.risk.forEach(x => item5(x));
    }
    const lastR = r5 - 1;
    r5++;
    const sumRow = r5, vr = (+P.pricing.vat || 10);
    const tot5 = (label, o, fx) => {
      C5('B' + r5, label, Object.assign({ h: 'left' }, base5, o));
      ['E', 'G', 'J', 'L'].forEach(c => C5(c + r5, fx[c].v, Object.assign({}, base5, o, c === 'J' ? { fill: OR, bold: true } : c === 'L' ? { fill: BL, color: 'C00000', bold: true } : { bold: true }), fx[c].f, XS.ACC));
      for (const c of 'ACDFHIKM') if (!S5.ws[c + r5]) C5(c + r5, '', Object.assign({}, base5, o, { left: c === 'A' ? 'medium' : 'hair', right: c === 'M' ? 'medium' : 'hair' }));
      r5++;
    };
    tot5('계', { top: 'hair' }, { E: { v: T.quote, f: `SUM(E${firstR}:E${lastR})` }, G: { v: T.est, f: `SUM(G${firstR}:G${lastR})` }, J: { v: T.eac, f: `SUM(J${firstR}:J${lastR})` }, L: { v: T.est - T.eac, f: `SUM(L${firstR}:L${lastR})` } });
    C5('K' + sumRow, T.est ? T.eac / T.est : 0, Object.assign({}, base5, { fill: BL }), `IF(G${sumRow},J${sumRow}/G${sumRow},0)`, '0%');
    tot5('부 가 세', {}, { E: { v: roundTo(T.quote * vr / 100, 0), f: `ROUND(E${sumRow}*${vr}/100,0)` }, G: { v: roundTo(T.est * vr / 100, 0), f: `ROUND(G${sumRow}*${vr}/100,0)` }, J: { v: roundTo(T.eac * vr / 100, 0), f: `ROUND(J${sumRow}*${vr}/100,0)` }, L: { v: roundTo((T.est - T.eac) * vr / 100, 0), f: `ROUND(L${sumRow}*${vr}/100,0)` } });
    const vRow = r5 - 1;
    tot5('합 계', { bottom: 'medium' }, { E: { v: 0, f: `E${sumRow}+E${vRow}` }, G: { v: 0, f: `G${sumRow}+G${vRow}` }, J: { v: 0, f: `J${sumRow}+J${vRow}` }, L: { v: 0, f: `L${sumRow}+L${vRow}` } });
    ['E', 'G', 'J', 'L'].forEach(c => { S5.ws[c + (r5 - 1)].v = (S5.ws[c + sumRow].v || 0) + (S5.ws[c + vRow].v || 0); });
    // 검산: 실행 계 = 4. 실행내역 합계 + 실행 미입력 항목의 예상 실행
    r5++;
    const pend = T.eac - M.groups.reduce((a, g) => a + g.extras.reduce((b, x) => b + (x.c ? x.c.amt : 0), 0), 0) - M.groups.reduce((a, g) => a + g.items.reduce((b, x) => b + (x.has ? x.act : 0), 0), 0) - M.risk.reduce((a, x) => a + (x.has ? x.act : 0), 0);
    const all4 = LG.reduce((a, g) => a + g.rows.reduce((b, r) => b + lineAmt(r), 0), 0);
    C5('B' + r5, '검산 · 4. 실행내역 합계 + 실행 미입력분 (예상 실행)', { h: 'left', sz: 9, border: null, color: '595959' });
    C5('J' + r5, all4 + pend, { sz: 9, border: null, color: '595959', h: 'right' }, `'4. 실행내역'!H${sh4.totalRow}+SUMIF(M${firstR}:M${lastR},"실행 미입력*",G${firstR}:G${lastR})`, XS.ACC);
    C5('K' + r5, Math.abs(all4 + pend - T.eac) < 1 ? '일치' : '확인', { sz: 9, bold: true, border: null, color: 'C00000' }, `IF(ABS(J${sumRow}-J${r5})<1,"일치","확인")`);
    r5++;
    const rows5 = []; for (let i = 0; i < r5; i++) rows5.push({ hpt: 27.75 }); rows5[0] = { hpt: 20 }; rows5[1] = { hpt: 10 };
    const ws5 = axFinish(S5, [8.7, 35.5, 14.2, 17.2, 25.4, 17.2, 25.4, 14.2, 17.2, 25.4, 12, 25.4, 30], rows5);
    // 1. 갑지
    const S1 = axSheet(), C1 = (a, v, o, f, z) => axSet(S1, a, v, o, f, z);
    C1('B2', '실 행 예 산 서', { sz: 22, bold: true, left: 'double', top: 'double', right: 'double', bottom: 'double' });
    for (const c of 'CDEFGH') { C1(c + '2', '', { top: 'double', bottom: 'double', right: c === 'H' ? 'double' : null, border: null }); }
    xsMerge(S1.ws, 'B2:H2');
    C1('B4', todayISO().replace(/-/g, '/') + ' 작성', { h: 'left', border: null, bottom: 'thin' });
    C1('B5', '현장명', { bold: true, border: 'thin' }); C1('C5', P.info.name, { bold: true, border: 'thin', h: 'left' });
    for (const c of 'DEFGH') C1(c + '5', '', { border: 'thin' });
    xsMerge(S1.ws, 'C5:H5');
    const hb = { bold: true, border: 'thin' };
    C1('B7', '구 분', Object.assign({ left: 'thick', top: 'thick' }, hb)); C1('B8', '', Object.assign({ left: 'thick' }, hb)); xsMerge(S1.ws, 'B7:B8');
    C1('C7', '도급금액 (A)', Object.assign({ top: 'thick', wrap: true }, hb)); C1('C8', '', hb); xsMerge(S1.ws, 'C7:C8');
    C1('D7', '실행예산 (B)', Object.assign({ top: 'thick' }, hb)); C1('E7', '', Object.assign({ top: 'thick' }, hb)); xsMerge(S1.ws, 'D7:E7');
    C1('F7', '차액 (A − B)', Object.assign({ top: 'thick' }, hb)); C1('G7', '', Object.assign({ top: 'thick' }, hb)); xsMerge(S1.ws, 'F7:G7');
    C1('H7', '비 고', Object.assign({ top: 'thick', right: 'thick' }, hb)); C1('H8', '', Object.assign({ right: 'thick' }, hb)); xsMerge(S1.ws, 'H7:H8');
    C1('D8', '%', hb); C1('E8', '금액 (원)', hb); C1('F8', '%', hb); C1('G8', '금액 (원)', hb);
    const row1 = (rr, label, B, f, note, last) => {
      const o = { border: 'thin', bottom: last ? 'thick' : 'thin' };
      C1('B' + rr, label, Object.assign({ left: 'thick', bold: true }, o));
      C1('C' + rr, M.contract, Object.assign({ h: 'right' }, o), null, XS.ACC);
      C1('E' + rr, B, Object.assign({ h: 'right' }, o), f, XS.ACC);
      C1('D' + rr, M.contract ? B / M.contract : 0, Object.assign({ h: 'right' }, o), `IF(C${rr},E${rr}/C${rr},0)`, '0.00%');
      C1('G' + rr, M.contract - B, Object.assign({ h: 'right' }, o), `C${rr}-E${rr}`, XS.ACC);
      C1('F' + rr, M.contract ? 1 - B / M.contract : 0, Object.assign({ h: 'right' }, o), `1-D${rr}`, '0.00%');
      C1('H' + rr, note, Object.assign({ right: 'thick', sz: 9, h: 'left', wrap: true }, o));
    };
    row1(9, '입찰실행', M.estExec, Math.abs(T.est - M.estExec) < 1 ? `'5. 예산-실행 비교'!G${sumRow}` : null, M.B.label + ' 견적의 예상 원가');
    row1(10, '본실행', T.eac, `'5. 예산-실행 비교'!J${sumRow}`, '실행 입력 ' + A.rows.length + '줄 · 미입력 항목은 예상 실행', true);
    C1('B12', '준공추정 목표 원가율 : ' + fmtPct(M.contract ? T.eac / M.contract : 0, 1), { sz: 12, bold: true, h: 'left', border: null }, '"준공추정 목표 원가율 : "&TEXT(D10,"0.0%")');
    let r1 = 14;
    const d = M.estExec - T.eac;
    const memo = ['[입찰실행 대비 본실행]', `- 차이 금액 ${fmtEok(Math.abs(d), 2)}원 ${d >= 0 ? '절감' : '증가'}`].concat(A.memo ? ['', '[실행예산 편성·차이 사유]'].concat(lines(A.memo).map(s => '- ' + s)) : []);
    memo.forEach(s => { C1('B' + r1, s, { h: 'left', border: null, bold: /^\[/.test(s), color: /^\[/.test(s) ? '0000FF' : '000000' }); xsMerge(S1.ws, `B${r1}:H${r1}`); r1++; });
    r1++;
    C1('B' + r1, '공사개요', { bold: true, h: 'left', border: null }); r1++;
    const ov = [['설비용량', fmt(V.dcMWp, 2) + ' MW', '연계', P.design.gridKV + 'kV · 선로 ' + fmt(P.design.lineKm, 1) + 'km (' + (P.design.lineType === 'ug' ? '지중' : '가공') + ')'],
      ['모듈', fmt(P.design.modW, 0) + 'Wp × ' + fmt(V.modules) + '장', '인버터', (P.design.inv === 'central' ? '센트럴 ' : '스트링 ') + fmt(V.inverters) + '대'],
      ['공사기간', fmt(P.design.months, 0) + '개월', '공사범위', 'EPC 일체'], ['도급금액', fmt(M.contract) + '원 (VAT 별도)', '입찰실행 기준', M.B.label]];
    ov.forEach(([a, b, c, e]) => { C1('B' + r1, a, { bold: true, border: 'thin', fill: 'D9D9D9' }); C1('C' + r1, b, { border: 'thin' }); xsMerge(S1.ws, `C${r1}:D${r1}`); C1('D' + r1, '', { border: 'thin' }); C1('E' + r1, c, { bold: true, border: 'thin', fill: 'D9D9D9' }); C1('F' + r1, e, { border: 'thin' }); xsMerge(S1.ws, `F${r1}:H${r1}`); C1('G' + r1, '', { border: 'thin' }); C1('H' + r1, '', { border: 'thin' }); r1++; });
    const rows1 = []; for (let i = 0; i < r1; i++) rows1.push({ hpt: 22 }); rows1[1] = { hpt: 46 }; rows1[6] = { hpt: 20 }; rows1[8] = { hpt: 28 }; rows1[9] = { hpt: 28 };
    const ws1 = axFinish(S1, [2.1, 16, 22.6, 11.5, 22.6, 11.5, 22.6, 40], rows1);
    // 2. 이력
    const S2x = axSheet(), C2 = (a, v, o) => axSet(S2x, a, v, o);
    C2('B3', '이 력', { sz: 18, bold: true, border: null, h: 'left' });
    C2('B5', '[프로젝트 이력]', { bold: true, border: null, h: 'left', color: '0000FF' }); C2('D5', '[주요 변경 History]', { bold: true, border: null, h: 'left', color: '0000FF' });
    ['1) 최초 미팅 :', '2) 투찰일 :', '3) 발표일 :', '4) 계약일 :'].forEach((s, i) => C2('B' + (7 + i), s, { border: null, h: 'left' }));
    C2('B12', '[공사 이력]', { bold: true, border: null, h: 'left', color: '0000FF' });
    ['1) 최초 착공일 :', '2) 전기공사 착공일 :', '3) 사용전검사일 :', '4) 준공일 :'].forEach((s, i) => C2('B' + (14 + i), s, { border: null, h: 'left' }));
    (S.P.revs || []).forEach((rv, i) => C2('D' + (7 + i), `Rev.${rv.no} · ${revDate(rv.at)} · 공급가액 ${fmt(rv.sum.supply)}원${rv.note ? ' · ' + rv.note : ''}`, { border: null, h: 'left' }));
    const ws2 = axFinish(S2x, [2, 40, 4, 90], null);
    const wb = X.utils.book_new();
    [[ws1, '1. 갑지'], [ws2, '2. 이력'], [sh3.ws, '3. 예산내역'], [sh4.ws, '4. 실행내역'], [ws5, '5. 예산-실행 비교'], [sh51.ws, '5.1 추가 공사비']].forEach(([w, n]) => X.utils.book_append_sheet(wb, w, n));
    let out = X.write(wb, { bookType: 'xlsx', type: 'array' });
    out = xlsxPageSetup(X, out, [{ sheet: 1, paper: 9, orientation: 'landscape', fitWidth: true, center: true }, { sheet: 3, paper: 8, orientation: 'portrait', fitWidth: true, center: true },
      { sheet: 4, paper: 8, orientation: 'portrait', fitWidth: true, center: true }, { sheet: 5, paper: 8, orientation: 'landscape', fitWidth: true, center: true }, { sheet: 6, paper: 8, orientation: 'portrait', fitWidth: true, center: true }]);
    await saveFile(baseFileName() + '_실행예산서.xlsx', out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
}
