/* ───────────── 견적서 문서 (미리보기·PDF·인쇄) ───────────── */
function renderDocOnly() {
  const v = $('#docView'); if (v) v.innerHTML = buildDoc().join('');
  const rc = $('#revCard'); if (rc && !rc.contains(document.activeElement)) rc.innerHTML = renderRevCard();
  const rb = $('#revBar'); if (rb && !rb.contains(document.activeElement)) rb.innerHTML = renderRevBar();
}

function koDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!m) return esc(iso || '');
  return `${m[1]}년 ${+m[2]}월 ${+m[3]}일`;
}
function addDays(iso, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!m) return '';
  const d = new Date(+m[1], +m[2] - 1, +m[3] + (+n || 0)); const z = x => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate());
}
function lines(str) { return String(str || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean); }
function riskNote() { return S.R.risk.filter(x => x.on && x.amt).map(x => x.name.replace(/\s*\(.*?\)\s*/g, '')).join(' · '); }
function catNote(cid) {
  const names = S.P.items.filter(it => it.cat === cid && it.on && S.R.rows[it.id].qty).map(it => it.name.replace(/\s*\(.*?\)\s*/g, ''));
  const uniq = [...new Set(names)];
  return uniq.slice(0, 3).join(' · ') + (uniq.length > 3 ? ' 외' : '');
}

/* 견적 요약 행 (일괄 / 별도 표기) */
function summaryRows() {
  const R = S.R, split = !!S.P.quote.split, out = [];
  R.priceRows.forEach(r => {
    const amt = split ? r.base : r.price; if (!amt) return;
    out.push({ label: r.risk ? '제경비' : r.code + '. ' + r.name, amt, note: r.risk ? riskNote() : catNote(r.id) });
  });
  if (split) out.push({ label: '이윤', amt: R.subtotal - R.exec, note: '' });
  return out;
}

/* 내역서 행 */
function boqDocRows() {
  const R = S.R, split = !!S.P.quote.split, rows = [];
  let no = 0;
  S.P.cats.forEach((c, ci) => {
    const items = S.P.items.filter(it => it.cat === c.id && it.on && R.rows[it.id] && R.rows[it.id].qty);
    if (!items.length) return;
    rows.push({ type: 'cat', label: catCode(ci) + '. ' + c.name });
    let sum = 0;
    items.forEach(it => {
      const r = R.rows[it.id], unit = split ? r.unit : r.qUnit, amt = split ? r.amt : r.qAmt; sum += amt;
      rows.push({ type: 'item', no: ++no, name: it.name, spec: it.spec, unit: it.unit, qty: r.qty, price: unit, amt, note: itemBasis(it) + (it.unit === '평' ? ' · ' + fmt(r.qty * 3.305785) + '㎡' : '') });
    });
    rows.push({ type: 'sum', label: '소계', amt: sum });
  });
  if (R.riskTotal) {
    const amt = split ? R.riskTotal : R.riskPrice;
    rows.push({ type: 'cat', label: '제경비' });
    rows.push({ type: 'item', no: ++no, name: '제경비', spec: riskNote(), unit: '식', qty: 1, price: amt, amt, note: '원가 대비 ' + fmtFixed(R.risk.reduce((a, x) => a + (x.on ? x.pct : 0), 0), 2) + '%' });
  }
  if (split) rows.push({ type: 'sum', label: '이윤', amt: R.subtotal - R.exec });
  rows.push({ type: 'sum', label: '합계', amt: R.subtotal, grand: true });
  return rows;
}

/* 원가 내역에서 뺀 항목. 배선안을 반영하면서 스스로 꺼 둔 ‘평균 길이’ 전선 행(wireOff)은 반영한 배선안의 행이 대신하므로 뺀 것이 아니다 */
function excludedLine(P) {
  const names = [...new Set(P.items.filter(it => !it.on && !it.wireOff).map(it => it.name).filter(Boolean))];
  return names.length ? ['견적 제외 항목: ' + names.join(', ')] : [];
}
function buildDoc() { const l = S.P.quote.layout; return l === 'summary' ? buildSummaryDoc() : l === 'internal' ? buildInternalDoc() : buildFormDoc(); }
function buildSummaryDoc() {
  const P = S.P, R = S.R, q = P.quote, co = S.cfg.company, V = R.V;
  const tpl = s => fillTpl(s, P, R);
  const vatOn = P.pricing.vatOn;
  const headAmt = vatOn ? R.total : R.supply;
  const excl = lines(tpl(q.excl));
  if (q.showExcluded) excl.push(...excludedLine(P));
  if (!vatOn) excl.push('부가가치세 별도');
  const ul = arr => arr.length ? '<ul>' + arr.map(s => `<li>${esc(s)}</li>`).join('') + '</ul>' : '<p class="note-sm">없음</p>';
  const sum = summaryRows();
  const summary = sum.map(r => `<tr><td>${esc(r.label)}</td><td class="n">${fmt(r.amt)}</td><td class="n">${fmtFixed(r.amt / V.dcWp, 1)}</td><td class="note-sm">${esc(r.note)}</td></tr>`).join('');
  const tail = [
    ['소계', R.subtotal, true],
    R.rounding ? ['단수정리', -R.rounding] : null,
    R.discount ? ['특별 할인', -R.discount] : null,
    ['공급가액', R.supply, true],
    vatOn ? ['부가가치세 (' + fmt(P.pricing.vat, 1) + '%)', R.vat] : null,
    vatOn ? ['합계 (부가세 포함)', R.total, true] : null,
  ].filter(Boolean).map(([l, v, b]) => `<tr class="${b ? 'sum' : ''}"><td>${esc(l)}</td><td class="n">${v < 0 ? '−' + fmt(-v) : fmt(v)}</td><td class="n">${b ? fmtFixed(v / V.dcWp, 1) : ''}</td><td></td></tr>`).join('');
  const until = addDays(q.date, q.validDays);
  const rv = revLabelNow(), qno = esc(q.quoteNo) + (rv != null ? ' (Rev.' + rv + ')' : '');
  const pages = [];
  pages.push(`<div class="paper" data-orient="p">
    <h1 class="doc-title">견적서</h1>
    <div class="meta">
      <table><tbody>
        <tr><th style="width:78px">견적번호</th><td>${qno}</td></tr>
        <tr><th>견적일자</th><td>${koDate(q.date)}</td></tr>
        <tr><th>수신</th><td>${esc(q.to)}</td></tr>
        <tr><th>참조</th><td>${esc(q.attn)}</td></tr>
        <tr><th>공사명</th><td>${esc(P.info.name)}</td></tr>
        <tr><th>설비용량</th><td>${fmt(V.dcMWp, 2)} MW (모듈 ${fmt(P.design.modW, 0)}Wp × ${fmt(V.modules)}장)</td></tr>
      </tbody></table>
      <table><tbody>
        <tr><th rowspan="6" style="width:24px;line-height:1.3">공<br>급<br>자</th><th style="width:64px">등록번호</th><td>${esc(co.bizNo)}</td></tr>
        <tr><th>상호</th><td>${esc(co.name)}</td></tr>
        <tr><th>대표자</th><td>${esc(co.ceo)}${co.ceo ? ' (인)' : ''}</td></tr>
        <tr><th>주소</th><td>${esc(co.addr)}</td></tr>
        <tr><th>연락처</th><td>${esc(co.tel)}</td></tr>
        <tr><th>담당자</th><td>${esc(co.person)}${co.email ? ' · ' + esc(co.email) : ''}</td></tr>
      </tbody></table>
    </div>
    <p style="margin:0">아래와 같이 견적합니다.</p>
    <div class="amount-box"><span class="ko">일금 ${koreanAmount(headAmt)}원정</span><span class="fig">(₩${fmt(headAmt)}) ${vatOn ? '부가세 포함' : '부가세 별도'}</span></div>
    <table>
      <thead><tr><th>구분</th><th style="width:130px">금액 (원)</th><th style="width:70px">원/Wp</th><th style="width:230px">비고</th></tr></thead>
      <tbody>${summary}${tail}</tbody>
    </table>
    <p class="note-sm" style="margin:6px 0 0">견적 단가 ${fmt(R.perWp.supply, 1)}원/Wp (공급가액) · MW당 ${fmtFixed(R.supply / 1e8 / V.dcMWp, 2)}억원 · ${P.design.inv === 'central' ? '센트럴' : '스트링'} 인버터 · ${esc(P.design.gridKV)}kV 연계</p>
    <div class="foot"><span>${esc(co.name || '')}</span><span data-pg></span></div>
  </div>`);
  pages.push(`<div class="paper" data-orient="p">
    <h2 class="doc-h">견적 조건</h2>
    <p class="note-sm" style="margin:-8px 0 6px">${esc(P.info.name)} · 견적번호 ${qno}</p>
    <div class="terms">
      <h4>일반 조건</h4>
      <ol>
        <li>공사기간: ${esc(tpl(q.period))}</li>
        <li>견적 유효기간: 견적일로부터 ${fmt(q.validDays, 0)}일${until ? ' (' + koDate(until) + '까지)' : ''}</li>
        <li>결제조건: ${esc(tpl(q.payment))}</li>
        <li>하자보증: ${esc(tpl(q.warranty))}</li>
      </ol>
      <h4>포함 사항</h4>${ul(lines(tpl(q.incl)))}
      <h4>제외 사항</h4>${ul(excl)}
      <h4>특기 사항</h4>${ul(lines(tpl(q.notes)))}
    </div>
    <div class="foot"><span>${esc(co.name || '')}</span><span data-pg></span></div>
  </div>`);

  if (q.showBoq) {
    const rows = boqDocRows();
    const head = '<thead><tr><th style="width:34px">No</th><th>품명</th><th>규격</th><th style="width:52px">단위</th><th style="width:92px">수량</th><th style="width:92px">단가</th><th style="width:118px">금액</th><th style="width:180px">비고</th></tr></thead>';
    const tr = r => {
      if (r.type === 'cat') return `<tr class="cat"><td></td><td colspan="7">${esc(r.label)}</td></tr>`;
      if (r.type === 'sum') return `<tr class="sum"><td></td><td colspan="5" class="c">${esc(r.label)}</td><td class="n">${fmt(r.amt)}</td><td></td></tr>`;
      return `<tr><td class="c">${r.no}</td><td>${esc(r.name)}</td><td class="note-sm">${esc(r.spec)}</td><td class="c">${esc(r.unit)}</td><td class="n">${fmtQty(r.qty)}</td><td class="n">${fmtUnitPrice(r.price)}</td><td class="n">${fmt(r.amt)}</td><td class="note-sm">${esc(r.note)}</td></tr>`;
    };
    const html = rows.map(tr);
    paginate(html, head).forEach((idx, pg) => {
      pages.push(`<div class="paper land" data-orient="l">
        <h2 class="doc-h">${pg === 0 ? '내역서' : '내역서 (계속)'}</h2>
        <p class="note-sm" style="margin:-8px 0 10px">${esc(P.info.name)} · 단위: 원${S.P.quote.split ? ' · 단가는 원가 기준' : ''}</p>
        <table>${head}<tbody>${idx.map(i => html[i]).join('')}</tbody></table>
        <div class="foot"><span>${esc(co.name || '')}</span><span data-pg></span></div>
      </div>`);
    });
  }
  const n = pages.length;
  return pages.map((h, i) => h.replace('<span data-pg></span>', `<span>${i + 1} / ${n}</span>`));
}

/* 인쇄용 HTML (브라우저에서 열어 인쇄 → PDF) */
function docCss() {
  const css = Array.from(document.styleSheets).flatMap(sh => { try { return Array.from(sh.cssRules); } catch (e) { return []; } })
    .map(r => r.cssText).filter(t => /^\.paper/.test(t));
  return `:root{--font-ui:Pretendard,system-ui,sans-serif;--font-doc:var(--font-ui)}
body{margin:0;background:#e9ebee;font-family:var(--font-ui)}*{box-sizing:border-box}
${css.join('\n')}
.paper{margin:16px auto}
@page{size:A4 portrait;margin:0}
@page land{size:A4 landscape;margin:0}
.paper.land{page:land}
@media print{body{background:#fff}.paper{margin:0;box-shadow:none;break-after:page;min-height:auto;height:297mm;width:210mm;padding:14mm 14mm 12mm}.paper.land{height:210mm;width:297mm}.paper:last-child{break-after:auto}}`;
}
function docHtml() {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(S.P.quote.quoteNo + ' ' + S.P.info.name)}</title>
${(document.getElementById('pvTypeface') || {}).outerHTML || ''}
<style>${docCss()}</style></head><body>${buildDoc().join('')}</body></html>`;
}

/* 내역서 행 높이를 실제로 재서 A4 가로 한 장에 들어가는 만큼씩 나눔 */
function paginate(html, head) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:-30000px;top:0;visibility:hidden';
  probe.innerHTML = '<div class="paper land"><table>' + head + '<tbody>' + html.join('') + '</tbody></table></div>';
  document.body.appendChild(probe);
  const hh = probe.querySelector('thead').offsetHeight;
  const avail = 794 - 56 - 48 - 66 - hh - 18;
  const pages = []; let cur = [], h = 0;
  probe.querySelectorAll('tbody > tr').forEach((row, i) => {
    const rh = row.offsetHeight || 24;
    if (cur.length && h + rh > avail) { pages.push(cur); cur = []; h = 0; }
    cur.push(i); h += rh;
  });
  if (cur.length) pages.push(cur);
  probe.remove();
  return pages;
}
