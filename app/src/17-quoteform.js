/* ───────────── 회사 견적서 양식 (견적서 · 제출용) ─────────────
   머리 칸(수신·일자·품명·금액·유효기간·납기일 + 공급자) → 구분별 품목 → 단위 절사 → 계·부가세·합계 → 비고.
   Excel에는 같은 줄에 내부용(실행 단가·금액·마진율·납품처·산출근거)을 오른쪽에 두고, 인쇄 영역은 제출용만. */
const ROUND_LABEL = { 10000: '만원단위 절사', 100000: '십만원단위 절사', 1000000: '백만원단위 절사', 10000000: '천만원단위 절사', 100000000: '억원단위 절사' };
function vatAmounts(R, P) {
  const rate = +P.pricing.vat || 10;
  const vat = P.pricing.vatOn ? R.vat : Math.floor(R.supply * rate / 100);
  return { rate, vat, total: R.supply + vat };
}
/* 견적서 구분: 공종별 또는 원가 내역 하위탭별 · 제경비는 마지막 구분 */
function quoteSections() {
  const P = S.P, R = S.R, split = !!P.quote.split;
  const byCat = new Map();
  P.cats.forEach((c, i) => byCat.set(c.id, { id: c.id, code: catCode(i), name: c.name, items: [] }));
  P.items.forEach(it => {
    const r = R.rows[it.id];
    if (!it.on || !r || !r.qty) return;
    const g = byCat.get(it.cat); if (!g) return;
    g.items.push({ id: it.id, name: it.name, spec: it.spec || '', unit: it.unit, qty: r.qty, price: split ? r.unit : r.qUnit, amt: split ? r.amt : r.qAmt,
      cost: r.unit, costAmt: r.amt, mk: r.mk, vendor: it.vendor || '', basis: it.basis || '', note: it.qnote || quoteAutoNote(it, r) });
  });
  let groups;
  if (P.quote.sectionBy === 'tab' && (P.boqTabs || []).length) {
    groups = [];
    const used = new Set();
    P.boqTabs.forEach(t => {
      const items = [];
      P.cats.forEach(c => { if (t.cats.includes(c.id)) { used.add(c.id); items.push(...byCat.get(c.id).items); } });
      if (items.length) groups.push({ name: t.name || '하위탭', items });
    });
    const rest = [];
    P.cats.forEach(c => { if (!used.has(c.id)) rest.push(...byCat.get(c.id).items); });
    if (rest.length) groups.push({ name: '기타', items: rest });
  } else groups = Array.from(byCat.values()).filter(g => g.items.length).map(g => ({ name: g.name, items: g.items }));
  const mkr = R.mk('_risk');
  const risk = R.risk.filter(x => x.on && x.amt);
  if (risk.length) groups.push({
    name: '제경비', risk: true,
    items: risk.map(x => { const p = split ? x.amt : roundTo(x.amt * (1 + mkr), 0); return { id: '_risk:' + x.id, name: x.name, spec: '원가의 ' + fmtFixed(x.pct, 2) + '%', unit: '식', qty: 1, price: p, amt: p, cost: x.amt, costAmt: x.amt, mk: mkr, vendor: '', basis: '', note: '' }; }),
  });
  groups.forEach((g, i) => { g.title = (i + 1) + '. ' + g.name; g.items.forEach((x, j) => { x.no = j + 1; }); g.sum = g.items.reduce((a, x) => a + x.amt, 0); });
  return groups;
}
function quoteNoteLines(P, R) {
  const q = P.quote, tpl = s => fillTpl(s, P, R), out = [];
  out.push(['공사기간', tpl(q.period)], ['결제조건', tpl(q.payment)], ['하자보증', tpl(q.warranty)]);
  const excl = lines(tpl(q.excl));
  if (q.showExcluded) { const offs = P.items.filter(it => !it.on).map(it => it.name); if (offs.length) excl.push('견적 제외 항목: ' + offs.join(', ')); }
  return { terms: out.filter(x => x[1]), incl: lines(tpl(q.incl)), excl, notes: lines(tpl(q.notes)) };
}

/* ── 화면·PDF ── */
function buildFormDoc() {
  const P = S.P, R = S.R, q = P.quote, co = S.cfg.company, split = !!q.split;
  const G = quoteSections(), VT = vatAmounts(R, P);
  const rv = revLabelNow(), qno = esc(q.quoteNo) + (rv != null ? ' (Rev.' + rv + ')' : '');
  const headAmt = P.pricing.vatOn ? VT.total : R.supply;
  const head = `<table class="qf-head"><colgroup><col style="width:12%"><col style="width:22%"><col style="width:14%"><col style="width:14%"><col style="width:14%"><col style="width:9%"><col style="width:15%"></colgroup>
    <tr><td class="qf-title" colspan="7">견 적 서</td></tr>
    <tr><th>수 신</th><td colspan="2">${esc(q.to)}</td><th>사업자등록번호</th><td colspan="3">${esc(co.bizNo)}</td></tr>
    <tr><th>일 자</th><td colspan="2">${koDate(q.date)}</td><th>상 호</th><td>${esc(co.name)}</td><th>성 명</th><td>${esc(co.ceo)}${co.ceo ? ' (인)' : ''}</td></tr>
    <tr><th>품 명</th><td colspan="2">${esc(P.info.name)}</td><th>주 소</th><td colspan="3">${esc(co.addr)}</td></tr>
    <tr><th rowspan="2">금 액</th><td colspan="2" class="qf-amt">₩${fmt(headAmt)}</td><th>업 태</th><td>${esc(co.bizType)}</td><th>종 목</th><td>${esc(co.bizItem)}</td></tr>
    <tr><td colspan="2" class="qf-vat">(부가가치세 ${P.pricing.vatOn ? '포함' : '별도'})</td><th>전 화</th><td>${esc(co.tel)}</td><th>팩 스</th><td>${esc(co.fax)}</td></tr>
    <tr><th>유효기간</th><td>${fmt(q.validDays, 0)}일</td><th>납 기 일</th><td>${esc(q.deliv || '협의')}</td><th>E-mail</th><td colspan="2">${esc(co.email)}</td></tr>
  </table>
  <div class="qf-lead"><span>견적번호 ${qno}</span><span class="qf-ko">일금 ${koreanAmount(headAmt)}원정</span></div>`;
  const thead = '<thead><tr><th style="width:5%">번호</th><th style="width:21%">품 명</th><th style="width:16%">규 격</th><th style="width:5%">단위</th><th style="width:12%">수 량</th><th style="width:15%">단 가</th><th style="width:16%">금 액</th><th style="width:10%">비 고</th></tr></thead>';
  const rows = [];
  G.forEach(g => {
    rows.push(`<tr class="qf-sec"><td></td><td colspan="7">${esc(g.title)}</td></tr>`);
    g.items.forEach(x => rows.push(`<tr><td class="c">${x.no}</td><td>${esc(x.name)}</td><td class="sm">${esc(x.spec)}</td><td class="c">${esc(x.unit)}</td><td class="n">${fmtQty(x.qty)}</td><td class="n">${fmtUnitPrice(x.price)}</td><td class="n">${fmt(x.amt)}</td><td class="sm">${esc(x.note)}</td></tr>`));
  });
  const line = (cls, label, v) => `<tr class="${cls}"><td></td><td colspan="5" class="c">${esc(label)}</td><td class="n">${v < 0 ? '−' + fmt(-v) : fmt(v)}</td><td></td></tr>`;
  if (split) rows.push(line('qf-adj', '이윤', R.subtotal - R.exec));
  if (R.rounding) rows.push(line('qf-adj', ROUND_LABEL[+P.pricing.roundUnit] || '단수정리', -R.rounding));
  if (R.discount) rows.push(line('qf-adj', '특별 할인', -R.discount));
  rows.push(line('qf-sum', '계', R.supply));
  rows.push(line('qf-adj', '부 가 세', VT.vat));
  rows.push(line('qf-grand', '합 계', VT.total));
  const N = quoteNoteLines(P, R), li = arr => arr.map(s => `<li>${esc(s)}</li>`).join('');
  const tail = `<table class="qf-note"><tr><th>비 고</th><td>
    ${N.terms.length ? `<ul class="qf-terms">${N.terms.map(([k, v]) => `<li><b>${esc(k)}</b> ${esc(v)}</li>`).join('')}</ul>` : ''}
    ${N.incl.length ? `<div class="qf-nh">포함 사항</div><ul>${li(N.incl)}</ul>` : ''}
    ${N.excl.length ? `<div class="qf-nh">제외 사항</div><ul>${li(N.excl)}</ul>` : ''}
    ${N.notes.length ? `<div class="qf-nh">특기 사항</div><ul>${li(N.notes)}</ul>` : ''}
  </td></tr></table>`;
  const foot = `<div class="foot"><span>${esc(co.name || '')}</span><span data-pg></span></div>`;
  const pages = paginateForm(head, thead, rows, tail).map((pg, i) =>
    `<div class="paper qf" data-orient="p">${i === 0 ? head : `<div class="qf-cont">${esc(P.info.name)} · 견적서 (계속)</div>`}${pg.rows.length ? `<table class="qf-items">${thead}<tbody>${pg.rows.map(k => rows[k]).join('')}</tbody></table>` : ''}${pg.tail ? tail : ''}${foot}</div>`);
  const n = pages.length;
  return pages.map((h, i) => h.replace('<span data-pg></span>', `<span>${i + 1} / ${n}</span>`));
}
/* 줄 높이를 재서 A4 세로에 나눔: 첫 쪽은 머리 칸 아래, 비고는 마지막 쪽(모자라면 새 쪽) */
function paginateForm(head, thead, rows, tail) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:-30000px;top:0;visibility:hidden';
  probe.innerHTML = `<div class="paper qf" data-orient="p"><div class="qf-hw">${head}</div><div class="qf-cont">계속</div><table class="qf-items">${thead}<tbody>${rows.join('')}</tbody></table><div class="qf-tw">${tail}</div></div>`;
  document.body.appendChild(probe);
  const hh = probe.querySelector('.qf-hw').offsetHeight, ch = probe.querySelector('.qf-cont').offsetHeight + 6;
  const th = probe.querySelector('.qf-items thead').offsetHeight, tl = probe.querySelector('.qf-tw').offsetHeight + 12;
  const hs = Array.from(probe.querySelectorAll('.qf-items tbody > tr')).map(r => r.offsetHeight || 22);
  probe.remove();
  const full = 1123 - 56 - 48 - 30;
  const pages = [], isSec = k => /class="qf-sec"/.test(rows[k]);
  let cur = [], h = 0, avail = full - hh - th;
  hs.forEach((rh, i) => {
    if (cur.length && h + rh > avail) {
      const keep = cur.length > 1 && isSec(cur[cur.length - 1]) ? [cur.pop()] : [];   // 구분 제목만 쪽 끝에 남기지 않음
      pages.push({ rows: cur }); cur = keep; h = keep.reduce((a, k) => a + hs[k], 0); avail = full - ch - th;
    }
    cur.push(i); h += rh;
  });
  if (h + tl <= avail) { pages.push({ rows: cur, tail: true }); return pages; }
  // 비고가 남은 자리에 안 들어가면 합계 줄과 마지막 품목 몇 줄을 비고와 함께 다음 쪽으로 (비고만 있는 쪽을 만들지 않음)
  const nSum = rows.filter(s => /class="qf-(adj|sum|grand)"/.test(s)).length;
  const room = full - ch - th, carry = [];
  let hc = 0;
  const take = () => { const k = cur.pop(); carry.unshift(k); hc += hs[k]; };
  while (cur.length > 1 && carry.length < nSum + 3 && hc + hs[cur[cur.length - 1]] + tl <= room) take();
  if (cur.length > 1 && isSec(cur[cur.length - 1]) && hc + hs[cur[cur.length - 1]] + tl <= room) take();
  pages.push({ rows: cur });
  pages.push({ rows: carry, tail: true });
  return pages;
}

/* ── Excel: 회사 견적서 시트 (xlsx-js-style) ── */
const XS = {
  font: (sz, bold, color) => ({ name: '새굴림', sz: sz || 11, bold: !!bold, color: { rgb: color || '000000' } }),
  b: (style) => ({ style, color: { rgb: '000000' } }),
  ACC: '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-',
  ACC2: '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"_-;_-@_-',
};
function xsBox(o) {
  const b = o.border || 'hair', out = {};
  ['top', 'bottom', 'left', 'right'].forEach(k => { const v = o[k] != null ? o[k] : b; if (v) out[k] = XS.b(v); });
  return out;
}
function xsCell(ws, addr, v, st, f, z) {
  const cell = ws[addr] || (ws[addr] = {});
  if (f) cell.f = f;
  if (v == null || v === '') { if (!f) { cell.t = 's'; cell.v = ''; } else { cell.t = 'n'; cell.v = 0; } }
  else if (typeof v === 'number') { cell.t = 'n'; cell.v = v; }
  else { cell.t = 's'; cell.v = String(v); }
  if (z) { cell.z = z; }
  cell.s = Object.assign({}, st || {});
  if (z) cell.s.numFmt = z;
  return cell;
}
function xsMerge(ws, ref) { (ws['!merges'] = ws['!merges'] || []).push(XLSX.utils.decode_range(ref)); }
function numZ(v) { return typeof v === 'number' && !Number.isInteger(v) ? XS.ACC2 : XS.ACC; }
function quoteSheetName() { return safeName(S.P.info.name).replace(/[\[\]:*?/\\]/g, ' ').slice(0, 28) || '견적서'; }
function buildQuoteFormSheet(X) {
  const P = S.P, R = S.R, q = P.quote, co = S.cfg.company, split = !!q.split;
  const G = quoteSections(), VT = vatAmounts(R, P), ws = {};
  const st = (o) => ({ font: XS.font(o.sz || 11, o.bold, o.color), fill: o.fill ? { patternType: 'solid', fgColor: { rgb: o.fill } } : undefined, border: xsBox(o), alignment: { horizontal: o.h || 'center', vertical: 'center', wrapText: !!o.wrap, shrinkToFit: !!o.shrink } });
  const L = (addr, v, o, f, z) => xsCell(ws, addr, v, st(o || {}), f, z);
  // 머리 칸
  L('A2', '견 적 서', { sz: 14, bold: true, fill: 'CCFFFF', left: 'medium', top: 'medium', right: 'medium' }); xsMerge(ws, 'A2:H2');
  for (const c of 'BCDEFGH') L(c + '2', '', { fill: 'CCFFFF', top: 'medium', right: c === 'H' ? 'medium' : 'hair' });
  const lab = (a, t) => L(a, t, { left: a[0] === 'A' ? 'medium' : 'hair' });
  const val = (a, t, o) => L(a, t, Object.assign({ h: 'center', shrink: true }, o || {}));
  lab('A3', '수 신'); val('B3', q.to); xsMerge(ws, 'B3:C3'); val('C3', ''); lab('D3', '사업자등록번호'); xsMerge(ws, 'D3:E3'); val('E3', ''); val('F3', co.bizNo, { right: 'medium' }); xsMerge(ws, 'F3:H3'); val('G3', ''); val('H3', '', { right: 'medium' });
  lab('A4', '일 자'); val('B4', q.date); xsMerge(ws, 'B4:C4'); val('C4', ''); lab('D4', '상 호'); xsMerge(ws, 'D4:E4'); val('E4', ''); val('F4', co.name); lab('G4', '성 명'); val('H4', co.ceo + (co.ceo ? ' (인)' : ''), { right: 'medium' });
  lab('A5', '품 명'); val('B5', P.info.name, { h: 'left' }); xsMerge(ws, 'B5:C5'); val('C5', ''); lab('D5', '주 소'); xsMerge(ws, 'D5:E5'); val('E5', ''); val('F5', co.addr, { right: 'medium' }); xsMerge(ws, 'F5:H5'); val('G5', ''); val('H5', '', { right: 'medium' });
  lab('A6', '금 액'); xsMerge(ws, 'A6:A7'); L('A7', '', { left: 'medium' });
  lab('D6', '업 태'); xsMerge(ws, 'D6:E6'); val('E6', ''); val('F6', co.bizType); lab('G6', '종 목'); val('H6', co.bizItem, { right: 'medium' });
  val('B7', `(부가가치세 ${P.pricing.vatOn ? '포함' : '별도'})`); xsMerge(ws, 'B7:C7'); val('C7', ''); lab('D7', '전 화'); xsMerge(ws, 'D7:E7'); val('E7', ''); val('F7', co.tel); lab('G7', '팩 스'); val('H7', co.fax, { right: 'medium' });
  const bm = { bottom: 'medium' };
  L('A8', '유 효 기 간', Object.assign({ left: 'medium' }, bm)); L('B8', fmt(q.validDays, 0) + '일', bm); L('C8', '납 기 일', bm); L('D8', q.deliv || '협의', bm); xsMerge(ws, 'D8:E8'); L('E8', '', bm); L('F8', 'E-mail', bm); L('G8', co.email, Object.assign({ right: 'medium' }, bm)); xsMerge(ws, 'G8:H8'); L('H8', '', Object.assign({ right: 'medium' }, bm));
  // 표 머리 (제출용 A–H · 내부 I–Q)
  const HR = 10, hd = { bold: true, sz: 10, fill: 'C0C0C0', top: 'thin', bottom: 'thin' };
  ['번호', '품 명', '규 격', '단위', '수 량', '단 가', '금 액', '비 고'].forEach((t, i) => L(X.utils.encode_cell({ r: HR - 1, c: i }), t, Object.assign({}, hd, { left: i === 0 ? 'medium' : 'hair', right: i === 7 ? 'medium' : 'hair' })));
  ['번호', '품 명', '수량', '실행 단가', '실행 금액', '마진율', '비 고', '납품처', '산출근거'].forEach((t, i) => L(X.utils.encode_cell({ r: HR - 1, c: 8 + i }), t, Object.assign({}, hd, { left: i === 0 ? 'medium' : 'hair', right: i === 8 ? 'medium' : 'hair', top: 'medium', bottom: 'medium' })));
  let r = HR + 1;
  const first = r, it = { sz: 11, shrink: true };
  const cellsRow = (rr, o) => { for (let c = 0; c < 17; c++) { const a = X.utils.encode_cell({ r: rr - 1, c }); if (!ws[a]) L(a, '', Object.assign({}, it, { left: c === 0 || c === 8 ? 'medium' : 'hair', right: c === 7 || c === 16 ? 'medium' : 'hair' }, o || {})); } };
  G.forEach(g => {
    L('B' + r, g.title, { bold: true, sz: 11.5, h: 'left' }); L('J' + r, g.title, { bold: true, sz: 11.5, h: 'left' });
    cellsRow(r); r++;
    g.items.forEach(x => {
      const qv = x.qty, uq = x.cost, mkv = x.mk;
      L('A' + r, x.no, Object.assign({}, it, { left: 'medium' })); L('B' + r, x.name, Object.assign({}, it, { h: 'left' })); L('C' + r, x.spec, Object.assign({}, it, { sz: 10 }));
      L('D' + r, x.unit, it); L('E' + r, qv, it, null, numZ(qv));
      if (split) L('F' + r, x.price, it, `L${r}`, numZ(x.price));
      else L('F' + r, x.price, it, `IF(ABS(L${r}*(1+N${r}))>=1000,ROUND(L${r}*(1+N${r}),0),ROUND(L${r}*(1+N${r}),2))`, numZ(x.price));
      L('G' + r, x.amt, it, `ROUND(F${r}*E${r},0)`, XS.ACC); L('H' + r, x.note, Object.assign({}, it, { sz: 9, right: 'medium' }));
      L('I' + r, x.no, Object.assign({}, it, { left: 'medium' }), `A${r}`); L('J' + r, x.name, Object.assign({}, it, { h: 'left' }), `B${r}`); L('K' + r, qv, it, `E${r}`, numZ(qv));
      L('L' + r, uq, it, null, numZ(uq)); L('M' + r, x.costAmt, it, `ROUND(L${r}*K${r},0)`, XS.ACC); L('N' + r, mkv, it, null, '0.0%');
      L('O' + r, '', it); L('P' + r, x.vendor, Object.assign({}, it, { sz: 9 })); L('Q' + r, x.basis, Object.assign({}, it, { sz: 9, right: 'medium' }));
      r++;
    });
  });
  const last = r - 1;
  const tot = (label, v, f, o) => { L('B' + r, label, Object.assign({ h: 'left' }, o || {})); L('G' + r, v, Object.assign({ bold: !!(o && o.bold) }, o || {}), f, XS.ACC); cellsRow(r, o && o.bottom ? { bottom: o.bottom } : null); r++; };
  if (split) tot('이 윤', R.subtotal - R.exec, null);
  const ru = +P.pricing.roundUnit || 0, digits = ru > 0 ? Math.round(Math.log10(ru)) : 0;
  const sumRef = `SUM(G${first}:G${r - 1})`;
  if (ru > 0) tot(ROUND_LABEL[ru] || '단수정리', -R.rounding, `-${sumRef}+ROUNDDOWN(${sumRef},-${digits})`);
  if (R.discount) tot('특별 할인', -R.discount, null);
  const rSum = r; tot('계', R.supply, `SUM(G${first}:G${r - 1})`, { bold: true });
  const rVat = r; tot('부 가 세', VT.vat, `ROUNDDOWN(G${rSum}*${VT.rate}/100,0)`);
  const rTot = r; tot('합 계', VT.total, `G${rSum}+G${rVat}`, { bottom: 'medium' });
  // 내부 합계: 실행 계 · 이익 · 이익율
  L('J' + rSum, '실행 계', { bold: true, h: 'left' }); L('M' + rSum, R.exec, { bold: true }, `SUM(M${first}:M${last})`, XS.ACC);
  L('N' + rSum, '이익', { bold: true }); L('O' + rSum, R.supply - R.exec, { bold: true, color: 'C00000' }, `G${rSum}-M${rSum}`, XS.ACC);
  L('N' + rVat, '이익율'); L('O' + rVat, R.supply ? (R.supply - R.exec) / R.supply : 0, {}, `IF(G${rSum},O${rSum}/G${rSum},0)`, '0.0%');
  L('N' + rTot, '원/Wp'); L('O' + rTot, R.perWp.supply, { bottom: 'medium' }, `G${rSum}/${Math.round(R.V.dcWp)}`, '#,##0.0');
  // 금액(머리 칸)
  val('B6', P.pricing.vatOn ? VT.total : R.supply, { bold: true, sz: 12 }); xsMerge(ws, 'B6:C6'); val('C6', '');
  ws.B6.f = P.pricing.vatOn ? `G${rTot}` : `G${rSum}`; ws.B6.z = '"₩"#,##0'; ws.B6.s.numFmt = '"₩"#,##0';
  // 비고
  const N = quoteNoteLines(P, R);
  const text = N.terms.map(([k, v]) => `- ${k}: ${v}`).concat(N.incl.length ? ['[포함]'].concat(N.incl.map(s => '- ' + s)) : [], N.excl.length ? ['[제외]'].concat(N.excl.map(s => '- ' + s)) : [], N.notes.length ? ['[특기]'].concat(N.notes.map(s => '- ' + s)) : []).join('\n');
  const rn = r;
  L('A' + rn, '비 고', { left: 'medium', top: 'medium', bottom: 'medium', wrap: true }); L('B' + rn, text, { h: 'left', wrap: true, top: 'medium', bottom: 'medium', right: 'medium', sz: 10 });
  for (const c of 'CDEFGH') L(c + rn, '', { top: 'medium', bottom: 'medium', right: c === 'H' ? 'medium' : null });
  xsMerge(ws, `B${rn}:H${rn}`);
  ws['!ref'] = `A1:Q${rn}`;
  ws['!cols'] = [6.7, 23.2, 19.7, 6.4, 12.7, 19.2, 18.2, 13.4, 6.7, 25.4, 10.6, 15.4, 18.2, 10.4, 32.2, 11.4, 11.4].map(wch => ({ wch }));
  const rows = []; for (let i = 0; i < rn; i++) rows.push({ hpt: 20.15 });
  rows[0] = { hpt: 10 }; rows[1] = { hpt: 30 }; rows[HR - 1] = { hpt: 22 };
  rows[rn - 1] = { hpt: Math.max(40, Math.min(400, 15 * (text.split('\n').length + 1))) };
  ws['!rows'] = rows;
  ws['!margins'] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  ws.__print = `$A$1:$H$${rn}`;
  return ws;
}
/* 인쇄 설정(용지·방향·폭 맞춤·가운데)을 xlsx 안의 시트 XML에 넣음 */
function xlsxPageSetup(X, out, specs) {
  try {
    const zip = X.CFB.read(new Uint8Array(out), { type: 'array' });
    specs.forEach(sp => {
      const idx = zip.FullPaths.findIndex(p => p.endsWith('xl/worksheets/sheet' + sp.sheet + '.xml'));
      if (idx < 0) return;
      const e = zip.FileIndex[idx];
      let xml = new TextDecoder().decode(e.content);
      const setup = `<pageSetup paperSize="${sp.paper || 9}" orientation="${sp.orientation || 'portrait'}"${sp.fitWidth ? ' fitToWidth="1" fitToHeight="0"' : ''}/>`;
      if (sp.fitWidth) {
        if (/<sheetPr\b[^>]*\/>/.test(xml)) xml = xml.replace(/<sheetPr\b([^>]*)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>');
        else if (/<sheetPr\b[^>]*>/.test(xml)) xml = xml.replace('</sheetPr>', '<pageSetUpPr fitToPage="1"/></sheetPr>');
        else xml = xml.replace(/(<worksheet\b[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
      }
      const opts = sp.center ? '<printOptions horizontalCentered="1"/>' : '';
      if (/<pageMargins\b[^>]*\/>/.test(xml)) xml = xml.replace(/(<pageMargins\b[^>]*\/>)/, opts + '$1' + setup);
      e.content = new TextEncoder().encode(xml); e.size = e.content.length;
    });
    const res = X.CFB.write(zip, { type: 'array', fileType: 'zip' });
    return res instanceof Uint8Array ? res : new Uint8Array(res);
  } catch (err) { return out; }
}

/* ── 내부 검토용: 품목마다 예상 원가 · 마진율 · 견적 · 이익 (A4 가로) ── */
function buildInternalDoc() {
  const P = S.P, R = S.R, q = P.quote, co = S.cfg.company, VT = vatAmounts(R, P);
  const rv = revLabelNow(), qno = esc(q.quoteNo) + (rv != null ? ' (Rev.' + rv + ')' : '');
  const head = '<thead><tr><th style="width:34px">번호</th><th>품 명</th><th style="width:150px">규 격</th><th style="width:42px">단위</th><th style="width:84px">수 량</th><th style="width:86px">예상 원가 단가</th><th style="width:104px">예상 원가 금액</th><th style="width:56px">마진율</th><th style="width:86px">견적 단가</th><th style="width:104px">견적 금액</th><th style="width:92px">이익</th></tr></thead>';
  const mkTxt = m => (isFinite(m) ? fmtFixed(m * 100, 1) + '%' : '');
  const sgn = v => (v < 0 ? '−' + fmt(-v) : fmt(v));
  const html = [];
  let sec = 0;
  sheetGroups().forEach(g => {
    const row = R.priceRows.find(x => x.id === g.id) || { base: 0, price: 0 };
    sec++;
    html.push(`<tr class="cat"><td></td><td colspan="5">${sec}. ${esc(g.name)}</td><td class="n">${fmt(row.base)}</td><td class="n">${row.base ? mkTxt(row.price / row.base - 1) : ''}</td><td></td><td class="n">${fmt(row.price)}</td><td class="n">${sgn(row.price - row.base)}</td></tr>`);
    g.items.forEach((it, j) => {
      const r = R.rows[it.id];
      html.push(`<tr><td class="c">${j + 1}</td><td>${esc(it.name)}</td><td class="note-sm">${esc(it.spec || '')}</td><td class="c">${esc(it.unit)}</td><td class="n">${fmtQty(r.qty)}</td><td class="n">${fmtUnitPrice(r.unit)}</td><td class="n">${fmt(r.amt)}</td><td class="n${hasMg(it) ? ' own' : ''}">${mkTxt(r.mk)}</td><td class="n">${fmtUnitPrice(r.qUnit)}</td><td class="n">${fmt(r.qAmt)}</td><td class="n">${sgn(r.qAmt - r.amt)}</td></tr>`);
    });
  });
  const risk = R.risk.filter(x => x.on && x.amt);
  if (risk.length) {
    const mkr = R.mk('_risk');
    sec++;
    html.push(`<tr class="cat"><td></td><td colspan="5">${sec}. 제경비</td><td class="n">${fmt(R.riskTotal)}</td><td class="n">${mkTxt(mkr)}</td><td></td><td class="n">${fmt(R.riskPrice)}</td><td class="n">${sgn(R.riskPrice - R.riskTotal)}</td></tr>`);
    risk.forEach((x, j) => {
      const p = roundTo(x.amt * (1 + mkr), 0);
      html.push(`<tr><td class="c">${j + 1}</td><td>${esc(x.name)}</td><td class="note-sm">원가의 ${fmtFixed(x.pct, 2)}%</td><td class="c">식</td><td class="n">1</td><td class="n">${fmt(x.amt)}</td><td class="n">${fmt(x.amt)}</td><td class="n">${mkTxt(mkr)}</td><td class="n">${fmt(p)}</td><td class="n">${fmt(p)}</td><td class="n">${sgn(p - x.amt)}</td></tr>`);
    });
  }
  const line = (cls, label, cost, mk, price, prof) => `<tr class="${cls}"><td></td><td colspan="5" class="c">${esc(label)}</td><td class="n">${cost == null ? '' : fmt(cost)}</td><td class="n">${mk == null ? '' : mkTxt(mk)}</td><td></td><td class="n">${sgn(price)}</td><td class="n">${prof == null ? '' : sgn(prof)}</td></tr>`;
  html.push(line('sum', '계 (단수 정리 전)', R.exec, R.exec ? R.subtotal / R.exec - 1 : null, R.subtotal, R.subtotal - R.exec));
  if (R.rounding) html.push(line('adj', ROUND_LABEL[+P.pricing.roundUnit] || '단수 정리', null, null, -R.rounding, -R.rounding));
  if (R.discount) html.push(line('adj', '특별 할인', null, null, -R.discount, -R.discount));
  html.push(line('sum', '계 (공급가액)', R.exec, R.exec ? R.supply / R.exec - 1 : null, R.supply, R.profit));
  html.push(line('adj', '부 가 세', null, null, VT.vat, null));
  html.push(line('sum grand', '합 계', null, null, VT.total, null));
  html.push(`<tr class="qi-sum"><td colspan="11">이익 ${fmt(R.profit)}원 · 이익률 ${fmtPct(R.margin, 2)} (공급가액 대비) · 원가율 ${fmtPct(R.supply ? R.exec / R.supply : 0, 1)} · 견적 단가 ${fmt(R.perWp.supply, 1)}원/Wp · MW당 ${fmtFixed(R.supply / 1e8 / R.V.dcMWp, 2)}억원 · 마진율 굵은 글씨는 품목에 따로 넣은 값</td></tr>`);
  const pages = paginate(html, head).map((idx, pg) => `<div class="paper land qi" data-orient="l">
      <h2 class="doc-h">${pg === 0 ? '견적 검토표 (내부용)' : '견적 검토표 (계속)'}</h2>
      <p class="note-sm" style="margin:-8px 0 10px">${esc(P.info.name)} · 견적번호 ${qno} · ${koDate(q.date)} · 단위: 원 · 견적 단가 = 예상 원가 단가 × (1 + 마진율)</p>
      <table>${head}<tbody>${idx.map(i => html[i]).join('')}</tbody></table>
      <div class="foot"><span>${esc(co.name || '')}</span><span data-pg></span></div>
    </div>`);
  const n = pages.length;
  return pages.map((h, i) => h.replace('<span data-pg></span>', `<span>${i + 1} / ${n}</span>`));
}
