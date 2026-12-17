/* ───────────── ④ 견적서: 작성 · 미리보기 ─────────────
   회사 견적서 모양 그대로 한 화면에서 씁니다: 머리 칸 → 구분(공종)별 품목 → 단수 정리·계·부가세·합계 → 비고.
   품목마다 견적 단가 = 예상 원가 단가 × (1 + 마진율).
   마진율은 품목에 넣으면 그 값, 비우면 공종 마진율, 공종을 따로 안 정하면 기본 마진율. */
const ROUND_OPTS = [[0, '없음'], [10000, '만원단위 절사'], [100000, '십만원단위 절사'], [1000000, '백만원단위 절사'], [10000000, '천만원단위 절사'], [100000000, '억원단위 절사']];
function quoteView() { return S.P.ui && S.P.ui.quoteView === 'preview' ? 'preview' : 'edit'; }
/* 공종 마진율(%) = 기본 마진율 + 공종 가감 */
function catRate(cid) { const pr = S.P.pricing; return (+pr.markup || 0) + (+((pr.adj || {})[cid]) || 0); }
/* 견적에 들어가는 공종·품목 (켜져 있고 수량이 있는 것) */
function sheetGroups() {
  const P = S.P, R = S.R, out = [];
  P.cats.forEach(c => {
    const items = P.items.filter(it => it.cat === c.id && it.on && R.rows[it.id] && R.rows[it.id].qty);
    if (items.length) out.push({ id: c.id, name: c.name, items });
  });
  return out;
}
function quoteAutoNote(it, r) { return it.unit === '평' ? fmt(r.qty * 3.305785) + '㎡' : ''; }

function renderQuote() {
  const view = quoteView();
  return `
  <div class="toolbar qs-top">
    <div class="qs-view" role="tablist" aria-label="견적서 화면">
      <button type="button" role="tab" data-qview="edit" aria-selected="${view === 'edit'}">견적서 작성</button>
      <button type="button" role="tab" data-qview="preview" aria-selected="${view === 'preview'}">미리보기 · 출력</button>
    </div>
    <span class="qs-rev" id="revBar">${renderRevBar()}</span>
    <span class="spacer"></span>
    <button type="button" class="btn primary" data-act="exportPdf">PDF 저장</button>
    <button type="button" class="btn" data-act="exportXlsx">Excel 저장</button>
    ${DESK && DESK.print ? '<button type="button" class="btn" data-act="printDoc">인쇄</button>' : '<button type="button" class="btn" data-act="exportHtml">인쇄용 HTML</button>'}
  </div>
  ${view === 'preview' ? renderQuotePreview() : renderQuoteSheet()}`;
}
function renderRevBar() {
  const st = revState(), R = S.R;
  const delta = st.last && st.dirty ? R.supply - st.last.sum.supply : 0;
  const txt = st.last
    ? (st.dirty ? `<b>Rev.${st.cur}</b> 작성 중 <span class="muted">· Rev.${st.last.no} 대비 ${delta >= 0 ? '+' : '−'}${fmtEok(Math.abs(delta), 2)}</span>` : `<b>Rev.${st.cur}</b>과 같음`)
    : '<span class="muted">저장한 버전 없음</span>';
  return `<span class="small">${txt}</span><button type="button" class="btn sm" data-act="revSave" ${st.dirty ? '' : 'disabled'}>Rev.${st.cur} 저장</button>${st.revs.length ? `<button type="button" class="btn sm ghost" data-act="revList">버전 ${st.revs.length}개 ▾</button>` : ''}`;
}
function openRevList() {
  openDialog(`<div id="revCard">${renderRevCard()}</div><div class="actions"><button type="button" class="btn" data-rl="close">닫기</button></div>`, dlg => {
    dlg.addEventListener('click', e => { if (e.target.closest('[data-rl="close"]')) closeDialog(); });
  });
}

/* ── 작성: 견적서 모양 그대로 고치는 표 ── */
function renderQuoteSheet() {
  const P = S.P, R = S.R, q = P.quote, co = S.cfg.company, pr = P.pricing;
  const qi = (bind, ph, cls, label) => { const v = getPath(P, bind); return `<input class="qs-in${cls ? ' ' + cls : ''}" data-bind="${bind}" data-type="text" value="${esc(v == null ? '' : v)}" placeholder="${esc(ph || '')}" autocomplete="off" aria-label="${esc(label || bind)}">`; };
  const ci = (k, ph, label) => `<input class="qs-in" data-cfg="${k}" data-type="text" value="${esc(co[k] || '')}" placeholder="${esc(ph || '')}" autocomplete="off" aria-label="${esc(label)}">`;
  const head = `<table class="qs-head">
    <colgroup><col style="width:11%"><col style="width:23%"><col style="width:14%"><col style="width:14%"><col style="width:14%"><col style="width:9%"><col style="width:15%"></colgroup>
    <tr><td class="qs-title" colspan="7">견 적 서</td></tr>
    <tr><th>수 신</th><td colspan="2">${qi('quote.to', '(주)○○ 귀중', '', '수신')}</td><th>사업자등록번호</th><td colspan="3">${ci('bizNo', '000-00-00000', '사업자등록번호')}</td></tr>
    <tr><th>일 자</th><td colspan="2"><input class="qs-in" type="date" data-bind="quote.date" data-type="text" value="${esc(q.date)}" aria-label="견적일자"></td><th>상 호</th><td>${ci('name', '○○에너지(주)', '상호')}</td><th>성 명</th><td>${ci('ceo', '', '대표자')}</td></tr>
    <tr><th>품 명</th><td colspan="2">${qi('info.name', '공사명', '', '품명')}</td><th>주 소</th><td colspan="3">${ci('addr', '', '주소')}</td></tr>
    <tr><th rowspan="2">금 액</th><td colspan="2" class="qs-amt"><span data-out="k:headAmt"></span></td><th>업 태</th><td>${ci('bizType', '', '업태')}</td><th>종 목</th><td>${ci('bizItem', '', '종목')}</td></tr>
    <tr><td colspan="2" class="qs-vat"><label class="check"><input type="checkbox" data-bind="pricing.vatOn" ${pr.vatOn ? 'checked' : ''}> 부가가치세 포함 금액으로 표기</label></td><th>전 화</th><td>${ci('tel', '', '전화')}</td><th>팩 스</th><td>${ci('fax', '', '팩스')}</td></tr>
    <tr><th>유효기간</th><td><span class="qs-days"><input class="qs-in num" data-bind="quote.validDays" data-type="num" data-dec="0" inputmode="decimal" value="${esc(fmt(q.validDays, 0))}" aria-label="유효기간"><span>일</span></span></td><th>납 기 일</th><td>${qi('quote.deliv', '협의', '', '납기일')}</td><th>E-mail</th><td colspan="2">${ci('email', '', 'E-mail')}</td></tr>
  </table>
  <div class="qs-lead">
    <label>견적번호 ${qi('quote.quoteNo', '', 'l', '견적번호')}</label>
    <label>참조 ${qi('quote.attn', '담당 부서·담당자', 'l', '참조')}</label>
    <label>담당자 ${ci('person', '', '담당자')}</label>
    <span class="spacer"></span><span class="qs-ko" data-out="k:headKo"></span>
  </div>`;
  const mbar = `<div class="qs-mbar">
    <label class="qs-base">기본 마진율 <span class="unit-wrap"><input class="inp num" data-bind="pricing.markup" data-type="num" data-dec="2" inputmode="decimal" value="${esc(fmt(pr.markup, 2))}" aria-label="기본 마진율"><span class="u">%</span></span></label>
    <span class="small muted">견적 단가 = 예상 원가 단가 × (1 + 마진율) · 품목·공종 마진율을 비우면 기본 마진율</span>
    <span class="spacer"></span>
    <span class="qs-solve"><span class="small">목표가로 맞추기</span>
      <span class="unit-wrap"><input class="inp num" id="tgtEok" inputmode="decimal" placeholder="공급가액" aria-label="목표 공급가액"><span class="u">억원</span></span>
      <span class="small muted">또는</span>
      <span class="unit-wrap"><input class="inp num" id="tgtWp" inputmode="decimal" placeholder="단가" aria-label="목표 단가"><span class="u">원/Wp</span></span>
      <button type="button" class="btn sm" data-act="solve">기본 마진율 역산</button></span>
    <span class="small muted qs-solve-msg" id="solveMsg"></span>
  </div>`;
  const secMg = cid => `<div class="unit-wrap qs-mg"><input class="cell num" data-catmk="${esc(cid)}" data-type="num" data-dec="2" inputmode="decimal" value="${esc(fmt(catRate(cid), 2))}" aria-label="공종 마진율" title="이 공종의 마진율 (품목에 따로 넣지 않은 것)"><span class="u">%</span></div><div class="basis" data-catnote="${esc(cid)}"></div>`;
  let body = '', sec = 0;
  sheetGroups().forEach(g => {
    sec++;
    body += `<tr class="cat qs-sec"><td></td><td colspan="4">${sec}. ${esc(g.name)}</td>
      <td class="n" data-out="pr:${esc(g.id)}:base"></td><td class="w-mg">${secMg(g.id)}</td><td></td>
      <td class="n" data-out="pr:${esc(g.id)}:price"></td><td class="small muted qs-wp"><span data-out="pr:${esc(g.id)}:mwp"></span>억원/MWp</td></tr>`;
    g.items.forEach((it, j) => {
      const r = R.rows[it.id], own = hasMg(it);
      body += `<tr class="qs-item${own ? ' own' : ''}">
        <td class="c">${j + 1}</td>
        <td class="w-name"><div class="qs-nm" title="${esc(it.name)}">${esc(it.name)}</div>${it.spec ? `<div class="basis" title="${esc(it.spec)}">${esc(it.spec)}</div>` : ''}</td>
        <td class="small">${esc(it.unit)}</td>
        <td class="n">${fmtQty(r.qty)}</td>
        <td><input class="cell num" data-item="${esc(it.id)}" data-field="p" data-type="num" inputmode="decimal" value="${esc(fmtUnitPrice(+it.p || 0))}" aria-label="${esc(it.name)} 예상 원가 단가"></td>
        <td class="n" data-out="row:${esc(it.id)}:amt"></td>
        <td class="w-mg"><div class="unit-wrap qs-mg"><input class="cell num" data-item="${esc(it.id)}" data-field="mg" data-type="num" data-dec="2" inputmode="decimal" value="${own ? esc(fmt(+it.mg, 2)) : ''}" placeholder="${esc(fmt(catRate(it.cat), 2))}" aria-label="${esc(it.name)} 마진율"><span class="u">%</span></div></td>
        <td><input class="cell num" data-qprice="${esc(it.id)}" data-type="num" data-dec="2" inputmode="decimal" value="${esc(fmtUnitPrice(r.qUnit))}" aria-label="${esc(it.name)} 견적 단가" title="견적 단가를 넣으면 마진율을 거꾸로 계산합니다"></td>
        <td class="n amt" data-out="row:${esc(it.id)}:qamt"></td>
        <td><input class="cell" data-item="${esc(it.id)}" data-field="qnote" data-type="text" value="${esc(it.qnote || '')}" placeholder="${esc(quoteAutoNote(it, r))}" aria-label="${esc(it.name)} 비고"></td></tr>`;
    });
  });
  if (P.risk.length) {
    sec++;
    body += `<tr class="cat qs-sec"><td></td><td colspan="4">${sec}. 제경비 <span class="small muted qs-sub">원가 대비 %</span> <button type="button" class="btn sm ghost" data-act="addRisk">＋ 항목</button></td>
      <td class="n" data-out="k:riskTotal"></td><td class="w-mg">${secMg('_risk')}</td><td></td>
      <td class="n" data-out="pr:_risk:price"></td><td class="small muted qs-wp"><span data-out="pr:_risk:mwp"></span>억원/MWp</td></tr>`;
    P.risk.forEach(x => {
      const on = x.on !== false;
      body += `<tr class="qs-risk${on ? '' : ' off'}">
        <td class="c"><input type="checkbox" data-risk="${esc(x.id)}" data-field="on" data-rerender ${on ? 'checked' : ''} aria-label="${esc(x.name)} 포함"></td>
        <td class="w-name"><input class="cell" data-risk="${esc(x.id)}" data-field="name" data-type="text" value="${esc(x.name)}" aria-label="제경비 항목명"></td>
        <td class="small">식</td>
        <td><div class="unit-wrap qs-pct" title="예상 원가(제경비 제외)에 대한 비율"><input class="cell num" data-risk="${esc(x.id)}" data-field="pct" data-type="num" data-dec="3" inputmode="decimal" value="${esc(fmt(x.pct, 3))}" aria-label="${esc(x.name)} 비율"><span class="u">%</span></div></td>
        <td></td>
        <td class="n" data-out="risk:${esc(x.id)}"></td>
        <td class="n small muted" data-riskmk></td>
        <td></td>
        <td class="n amt" data-out="riskq:${esc(x.id)}"></td>
        <td class="row-act"><button type="button" class="icon-btn" data-act="delRisk" data-id="${esc(x.id)}" aria-label="${esc(x.name)} 삭제" title="삭제">✕</button></td></tr>`;
    });
  }
  const foot = `<tfoot>
    <tr class="total"><td></td><td colspan="4">계 (단수 정리 전)</td><td class="n" data-out="k:exec"></td><td class="n small" data-out="k:mkAvg" title="예상 원가 대비 평균 마진율"></td><td></td><td class="n" data-out="k:subtotal"></td><td></td></tr>
    <tr class="qs-adj"><td></td><td colspan="7"><span class="qs-fl">단수 정리 <select class="sel" data-bind="pricing.roundUnit" aria-label="단수 정리">${ROUND_OPTS.map(([v, l]) => `<option value="${v}" ${+pr.roundUnit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></span></td><td class="n" data-out="k:rounding"></td><td></td></tr>
    <tr class="qs-adj"><td></td><td colspan="7"><span class="qs-fl">특별 할인 <span class="unit-wrap qs-disc"><input class="inp num" data-bind="pricing.discount" data-type="num" data-dec="0" inputmode="decimal" value="${esc(fmt(+pr.discount || 0, 0))}" aria-label="특별 할인"><span class="u">원</span></span></span></td><td class="n" data-out="k:discount"></td><td></td></tr>
    <tr class="qs-sum"><td></td><td colspan="7">계 (공급가액)</td><td class="n" data-out="k:supply"></td><td class="small qs-pnote" data-out="k:profitNote"></td></tr>
    <tr class="qs-adj"><td></td><td colspan="7">부 가 세 (<span data-out="k:vatRate"></span>)</td><td class="n" data-out="k:vatAmt"></td><td></td></tr>
    <tr class="qs-grand"><td></td><td colspan="7">합 계</td><td class="n" data-out="k:grand"></td><td></td></tr>
  </tfoot>`;
  const ta = (k, label) => `<label class="qs-ta"><span>${label}</span><textarea class="inp" data-bind="quote.${k}" data-type="text" rows="4" aria-label="${label}">${esc(q[k] || '')}</textarea></label>`;
  const notes = `<table class="qs-note"><tr><th>비 고</th><td>
      <div class="qs-terms">
        <label>공사기간 ${qi('quote.period', '', 'l', '공사기간')}</label>
        <label>결제조건 ${qi('quote.payment', '', 'l', '결제조건')}</label>
        <label>하자보증 ${qi('quote.warranty', '', 'l', '하자보증')}</label>
      </div>
      <div class="qs-tas">${ta('incl', '포함 사항')}${ta('excl', '제외 사항')}${ta('notes', '특기 사항')}</div>
      <div class="qs-nfoot"><label class="check"><input type="checkbox" data-bind="quote.showExcluded" ${q.showExcluded ? 'checked' : ''}> 원가 내역에서 뺀 항목을 제외 사항에 적기</label>
        <span class="small muted">한 줄에 한 항목 · {공사기간} {설비용량} {연계전압} {선로거리} {선로형식} {USD} 는 현재 값으로 바뀝니다</span></div>
    </td></tr></table>`;
  return `<div class="qs-sheet">${head}${mbar}
    <div class="tbl-wrap"><table class="t qs-items">
      <colgroup><col class="qc-no"><col><col class="qc-unit"><col class="qc-q"><col class="qc-u"><col class="qc-amt"><col class="qc-mg"><col class="qc-u"><col class="qc-amt"><col class="qc-note"></colgroup>
      <thead><tr><th class="c">번호</th><th>품 명 · 규 격</th><th>단위</th><th class="n">수 량</th><th class="n">예상 원가 단가</th><th class="n">예상 원가 금액</th><th class="n">마진율</th><th class="n">견적 단가</th><th class="n">견적 금액</th><th>비 고</th></tr></thead>
      <tbody>${body || '<tr><td colspan="10" class="muted" style="padding:16px">견적에 들어갈 항목이 없습니다 — 원가 내역을 먼저 채우세요</td></tr>'}</tbody>
      ${foot}
    </table></div>
    ${notes}
  </div>`;
}

/* ── 미리보기 · 출력 ── */
function renderQuotePreview() {
  const q = S.P.quote, lay = q.layout === 'summary' || q.layout === 'internal' ? q.layout : 'form';
  const chk = (k, label) => `<label class="check"><input type="checkbox" data-bind="quote.${k}" ${q[k] ? 'checked' : ''}> ${label}</label>`;
  return `<div class="toolbar qs-popts">
      <label class="small">양식 <select class="sel" data-bind="quote.layout" data-type="text" data-rerender aria-label="견적서 양식">
        <option value="form" ${lay === 'form' ? 'selected' : ''}>회사 양식 (제출용)</option>
        <option value="internal" ${lay === 'internal' ? 'selected' : ''}>내부 검토용 (예상 원가·마진율 포함)</option>
        <option value="summary" ${lay === 'summary' ? 'selected' : ''}>요약표 + 내역서</option></select></label>
      ${lay === 'form' ? `<label class="small">구분 <select class="sel" data-bind="quote.sectionBy" data-type="text" aria-label="견적서 구분"><option value="cat" ${q.sectionBy !== 'tab' ? 'selected' : ''}>공종별</option><option value="tab" ${q.sectionBy === 'tab' ? 'selected' : ''}>원가 내역 하위탭별</option></select></label>` : ''}
      ${lay === 'summary' ? chk('showBoq', '상세 내역서 첨부') : ''}
      ${lay !== 'internal' ? chk('split', '제경비·이윤 별도 표기') : ''}
      <span class="spacer"></span><span class="small muted">내용은 ‘견적서 작성’에서 고칩니다</span>
    </div>
    <div class="doc-viewport" id="docView" aria-label="견적서 미리보기"></div>`;
}

/* ── 입력: 공종 마진율 · 견적 단가(마진율 역산) ── */
document.addEventListener('input', e => {
  const el = e.target, ds = el.dataset || {};
  if (ds.catmk != null) {
    const pr = S.P.pricing, t = el.value.trim();
    pr.adj = pr.adj || {};
    if (t === '') delete pr.adj[ds.catmk];   // 비우면 기본 마진율
    else { const n = parseNum(t); if (!isFinite(n)) return; pr.adj[ds.catmk] = Math.round((n - (+pr.markup || 0)) * 1e6) / 1e6; }
    recompute(); touch(); paint(); renderDocOnly();
  } else if (ds.qprice != null) {
    const it = itemById(ds.qprice), r = S.R.rows[ds.qprice]; if (!it || !r) return;
    const t = el.value.trim();
    if (t === '') it.mg = null;
    else { const n = parseNum(t); if (!isFinite(n) || !(r.unit > 0)) return; it.mg = (n / r.unit - 1) * 100; }
    recompute(); touch(); paint(); renderDocOnly();
  }
});
document.addEventListener('click', e => {
  const v = e.target.closest('[data-qview]');
  if (v) { S.P.ui.quoteView = v.dataset.qview; renderPanel(); window.scrollTo({ top: 0 }); return; }
  if (e.target.closest('[data-act="revList"]')) openRevList();
});
/* 숫자만 바뀔 때 입력칸 값·안내 맞춤 */
function paintQuoteSheet() {
  if (S.tab !== 'quote' || !$('.qs-items')) return;
  const R = S.R, act = document.activeElement, pr = S.P.pricing;
  $$('input[data-catmk]').forEach(el => { if (el !== act) el.value = fmt(catRate(el.dataset.catmk), 2); });
  $$('[data-catnote]').forEach(el => {
    const cid = el.dataset.catnote, a = +((pr.adj || {})[cid]) || 0, row = R.priceRows.find(x => x.id === cid);
    const eff = row && row.base ? row.price / row.base - 1 : null, parts = [];
    if (a) parts.push('기본 ' + (a > 0 ? '+' : '−') + fmt(Math.abs(a), 2) + '%p');   // 공종 가감
    if (eff != null && Math.abs(eff * 100 - catRate(cid)) > 0.005) parts.push('품목 반영 ' + fmtPct(eff, 2));
    const t = parts.join(' · ');
    el.title = eff != null ? '이 공종 전체의 실제 마진율 ' + fmtPct(eff, 2) + ' (품목별 마진율 반영)' : '';
    if (el.textContent !== t) el.textContent = t;
  });
  $$('input[data-item][data-field="mg"]').forEach(el => {
    const it = itemById(el.dataset.item); if (!it) return;
    const own = hasMg(it), ph = fmt(catRate(it.cat), 2);
    if (el.placeholder !== ph) el.placeholder = ph;
    if (el !== act) el.value = own ? fmt(+it.mg, 2) : '';
    const tr = el.closest('tr'); if (tr) tr.classList.toggle('own', own);
  });
  $$('input[data-qprice]').forEach(el => { if (el === act) return; const r = R.rows[el.dataset.qprice]; el.value = r ? fmtUnitPrice(r.qUnit) : ''; });
  const rm = fmt(catRate('_risk'), 2) + '%';
  $$('[data-riskmk]').forEach(el => { if (el.textContent !== rm) el.textContent = rm; });
}

/* 목표 공급가액(또는 원/Wp)에 맞는 기본 마진율 역산 */
function doSolve() {
  const wp = parseNum($('#tgtWp').value), eok = parseNum($('#tgtEok').value);
  let target = null;
  if (isFinite(eok) && eok > 0) target = eok * 1e8; else if (isFinite(wp) && wp > 0) target = wp * S.R.V.dcWp;
  if (!target) { toast('목표 공급가액이나 단가를 넣으세요'); return; }
  let m = solveMarkup(S.P, S.R, target);
  if (m == null) return;
  const sumBase = S.R.priceRows.reduce((a, r) => a + (r.var != null ? r.var : r.base), 0) || 1;
  for (let k = 0; k < 6; k++) {
    S.P.pricing.markup = m; recompute();
    const diff = target - S.R.supply;
    if (Math.abs(diff) < Math.max(+S.P.pricing.roundUnit || 0, 1)) break;
    const nm = Math.round((m + diff / sumBase * 100) * 100) / 100;
    if (nm === m) break;
    m = nm;
  }
  touch(); renderPanel();
  const msg = `기본 마진율 ${fmt(S.P.pricing.markup, 2)}% → 공급가액 ${fmtEok(S.R.supply, 2)}원 (${fmt(S.R.perWp.supply, 1)}원/Wp)`;
  const box = $('#solveMsg');
  if (box) box.innerHTML = (S.R.margin < 0 ? '<b style="color:var(--bad)">목표가가 예상 원가보다 낮습니다.</b> ' : '') + esc(msg);
  toast('기본 마진율을 다시 계산했습니다');
}
