/* ───────────── 견적 버전 (Rev.0, Rev.1 …) ─────────────
   제출할 때 그 순간의 견적을 고정 저장하고, 버전끼리 바뀐 항목·금액을 비교합니다.
   마지막 버전 이후 바뀐 것이 있으면 견적서는 다음 번호(작성 중)로 표기됩니다. */
const REV_SKIP = new Set(['revs', 'ui', 'meta', 'updatedAt', 'sample', 'createdAt', 'actual']);
function revSnap(P) { const o = {}; for (const k in P) if (!REV_SKIP.has(k)) o[k] = P[k]; return clone(o); }
function canonJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonJson(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function hashStr(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0') + '.' + s.length.toString(36); }
function revKeyOf(P) { const o = {}; for (const k in P) if (!REV_SKIP.has(k)) o[k] = P[k]; return hashStr(canonJson(o)); }
function revState() {
  const revs = S.P.revs || [], last = revs.length ? revs[revs.length - 1] : null;
  const key = revKeyOf(S.P), same = !!last && last.key === key;
  const next = revs.length ? Math.max.apply(null, revs.map(r => +r.no || 0)) + 1 : 0;
  return { revs, last, key, dirty: !same, cur: same ? last.no : next };
}
function revLabelNow() { if (S.docRev != null) return S.docRev; const r = S.P.revs || []; return r.length ? revState().cur : null; }
function revProject(rev) { return normalizeProject(Object.assign(clone(rev.snap), { id: S.P.id, revs: [], ui: clone(S.P.ui) })); }
/* 버전 하나를 잠시 현재로 놓고 fn을 실행 (동기 함수만) */
function withRev(rev, fn) {
  const P0 = S.P, R0 = S.R, D0 = S.docRev;
  const P = revProject(rev);
  S.P = P; S.R = compute(P); S.docRev = rev.no;
  try { return fn(); } finally { S.P = P0; S.R = R0; S.docRev = D0; }
}
function revSummary(R, P) { return { supply: R.supply, total: R.total, exec: R.exec, profit: R.profit, margin: R.margin, perWp: R.perWp.supply, dcMWp: R.V.dcMWp, vatOn: !!P.pricing.vatOn }; }

function freezeRev(note) {
  const st = revState();
  if (!st.dirty) { toast(`Rev.${st.last.no}과 같습니다`); return; }
  const rev = { id: uid('rv'), no: st.cur, at: Date.now(), note: String(note || '').trim(), key: st.key, snap: revSnap(S.P), sum: revSummary(S.R, S.P) };
  S.P.revs = (S.P.revs || []).concat([rev]);
  touch(); renderPanel();
  toast(`Rev.${rev.no}으로 저장했습니다`, '되돌리기', () => { S.P.revs = (S.P.revs || []).filter(r => r.id !== rev.id); touch(); renderPanel(); });
}
function openFreezeDialog() {
  const st = revState();
  if (!st.dirty) { toast(`Rev.${st.last.no} 이후 바뀐 것이 없습니다`); return; }
  openDialog(`<h3>Rev.${st.cur} 저장</h3>
    <p class="small muted" style="margin:0 0 10px">지금 견적을 Rev.${st.cur}으로 고정합니다. 이후 수정하면 견적서는 Rev.${st.cur + 1}(작성 중)로 표기됩니다.</p>
    <div class="field"><label for="revNote">메모</label><input class="inp" id="revNote" placeholder="예: 1차 제출, 단가 조정 후 재제출" autocomplete="off"></div>
    <div class="actions"><button type="button" class="btn" data-rv="cancel">취소</button><button type="button" class="btn primary" data-rv="ok">저장</button></div>`, dlg => {
    const go = () => { const n = $('#revNote', dlg).value; closeDialog(); freezeRev(n); };
    dlg.addEventListener('click', e => { const b = e.target.closest('[data-rv]'); if (!b) return; if (b.dataset.rv === 'cancel') closeDialog(); else go(); });
    dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'revNote' && !e.isComposing) { e.preventDefault(); go(); } });
  });
}
function revDate(t) { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }); }
function renderRevCard() {
  const st = revState(), R = S.R;
  const list = st.revs.slice().reverse().map(r => `<div class="rev-row">
      <div class="rev-main"><b>Rev.${r.no}</b> <span class="small muted">${esc(revDate(r.at))}</span>${r.note ? `<div class="small rev-note">${esc(r.note)}</div>` : ''}</div>
      <div class="n small">${fmtEok(r.sum.supply, 2)}</div>
      <div class="rev-acts"><button type="button" class="btn sm ghost" data-act="revPdf" data-id="${r.id}" title="이 버전 견적서 PDF">PDF</button><button type="button" class="btn sm ghost" data-act="revXlsx" data-id="${r.id}" title="이 버전 Excel">Excel</button><button type="button" class="btn sm ghost" data-act="revCmp" data-id="${r.id}" title="현재와 비교">비교</button><button type="button" class="btn sm ghost" data-act="revRestore" data-id="${r.id}" title="이 버전으로 되돌리기">복원</button><button type="button" class="icon-btn" data-act="revDel" data-id="${r.id}" aria-label="Rev.${r.no} 삭제" title="삭제">✕</button></div>
    </div>`).join('');
  const delta = st.last && st.dirty ? R.supply - st.last.sum.supply : 0;
  const cur = st.last
    ? (st.dirty ? `<b>Rev.${st.cur}</b> 작성 중 · ${fmtEok(R.supply, 2)} <span class="small muted">(Rev.${st.last.no} 대비 ${delta >= 0 ? '+' : '−'}${fmtEok(Math.abs(delta), 2)})</span>` : `<b>Rev.${st.cur}</b>과 같음 · ${fmtEok(R.supply, 2)}`)
    : `아직 저장한 버전이 없습니다 · ${fmtEok(R.supply, 2)}`;
  return `<div class="card"><h3>견적 버전 <button type="button" class="btn sm primary" data-act="revSave" ${st.dirty ? '' : 'disabled'}>Rev.${st.cur} 저장</button></h3>
    <div class="rev-cur">${cur}</div>
    ${list ? `<div class="rev-list">${list}</div>` : ''}
    ${st.revs.length ? '<div style="margin-top:8px"><button type="button" class="btn sm" data-act="revCmp">버전 비교</button></div>' : ''}
  </div>`;
}

/* ── 비교 ── */
function revResolve(id) {
  if (!id || id === 'cur') { const st = revState(); return { id: 'cur', label: st.revs.length ? `현재 (Rev.${st.cur}${st.dirty ? ' 작성 중' : ''})` : '현재', P: S.P, R: S.R }; }
  const rev = (S.P.revs || []).find(r => r.id === id); if (!rev) return null;
  const P = revProject(rev);
  return { id, label: `Rev.${rev.no}`, P, R: compute(P), rev };
}
const DESIGN_LABELS = { dcMWp: ['설비용량', 'MW'], modW: ['모듈 출력', 'Wp'], inv: ['인버터 방식', ''], gridKV: ['연계 전압', 'kV'], lineKm: ['선로 거리', 'km'], lineType: ['선로', ''], months: ['공사기간', '개월'] };
function revDiff(A, B) {
  const ia = new Map(A.P.items.map(it => [it.id, it])), ib = new Map(B.P.items.map(it => [it.id, it]));
  const ids = B.P.items.map(it => it.id).concat(A.P.items.filter(it => !ib.has(it.id)).map(it => it.id));
  const catName = P => { const m = {}; P.cats.forEach((c, i) => { m[c.id] = catCode(i) + '. ' + c.name; }); return m; };
  const cnA = catName(A.P), cnB = catName(B.P);
  const items = [];
  ids.forEach(id => {
    const a = ia.get(id), b = ib.get(id), ra = a && A.R.rows[id], rb = b && B.R.rows[id];
    const amtA = ra ? ra.amt : 0, amtB = rb ? rb.amt : 0;
    let st = '';
    if (!a) st = '추가'; else if (!b) st = '삭제';
    else if (!!a.on !== !!b.on) st = b.on ? '포함' : '제외';
    else if (Math.abs(amtA - amtB) >= 1 || Math.abs(ra.qty - rb.qty) > 1e-9 || Math.abs(ra.unit - rb.unit) > 1e-9 || a.name !== b.name || a.spec !== b.spec || a.unit !== b.unit) st = '변경';
    if (!st) return;
    const x = b || a;
    items.push({ st, name: x.name, spec: x.spec, unit: x.unit, cat: (b ? cnB[b.cat] : cnA[a.cat]) || '', qa: ra ? ra.qty : null, qb: rb ? rb.qty : null, ua: ra ? ra.unit : null, ub: rb ? rb.unit : null, aa: amtA, ab: amtB, d: amtB - amtA, renamed: a && b && a.name !== b.name ? a.name : '' });
  });
  items.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  const cats = [], seen = new Set();
  B.P.cats.concat(A.P.cats).forEach(c => {
    if (seen.has(c.id)) return; seen.add(c.id);
    const ca = A.R.cat[c.id], cb = B.R.cat[c.id];
    cats.push({ name: cnB[c.id] || cnA[c.id], a: ca ? ca.cost : 0, b: cb ? cb.cost : 0, pa: ca ? ca.price : 0, pb: cb ? cb.price : 0 });
  });
  const notes = [];
  const pa = A.P.pricing, pb = B.P.pricing;
  if (+pa.markup !== +pb.markup) notes.push(`기본 이윤율 ${fmt(pa.markup, 2)}% → ${fmt(pb.markup, 2)}%`);
  const adjKeys = new Set(Object.keys(pa.adj || {}).concat(Object.keys(pb.adj || {})));
  adjKeys.forEach(k => { const x = +(pa.adj || {})[k] || 0, y = +(pb.adj || {})[k] || 0; if (x !== y) notes.push(`이윤 가감 ${k === '_risk' ? '제경비' : (cnB[k] || cnA[k] || k)} ${fmt(x, 1)}%p → ${fmt(y, 1)}%p`); });
  if (+pa.roundUnit !== +pb.roundUnit) notes.push(`단수정리 ${fmt(pa.roundUnit)} → ${fmt(pb.roundUnit)}`);
  if (+pa.discount !== +pb.discount) notes.push(`특별 할인 ${fmt(pa.discount)} → ${fmt(pb.discount)}원`);
  if (!!pa.vatOn !== !!pb.vatOn) notes.push(`부가세 ${pa.vatOn ? '포함' : '별도'} → ${pb.vatOn ? '포함' : '별도'}`);
  const ra = new Map(A.P.risk.map(r => [r.id, r]));
  B.P.risk.forEach(r => { const o = ra.get(r.id); if (!o) notes.push(`제경비 추가: ${r.name} ${fmt(r.pct, 2)}%`); else if (+o.pct !== +r.pct || (o.on !== false) !== (r.on !== false)) notes.push(`제경비 ${r.name} ${o.on !== false ? fmt(o.pct, 2) + '%' : '제외'} → ${r.on !== false ? fmt(r.pct, 2) + '%' : '제외'}`); });
  A.P.risk.forEach(r => { if (!B.P.risk.some(x => x.id === r.id)) notes.push(`제경비 삭제: ${r.name}`); });
  Object.keys(DESIGN_LABELS).forEach(k => { const x = A.P.design[k], y = B.P.design[k]; if (String(x) !== String(y)) notes.push(`${DESIGN_LABELS[k][0]} ${x}${DESIGN_LABELS[k][1]} → ${y}${DESIGN_LABELS[k][1]}`); });
  const advChanged = Object.keys(DEFAULT_DESIGN).filter(k => !DESIGN_LABELS[k] && String(A.P.design[k]) !== String(B.P.design[k]));
  if (advChanged.length) notes.push('상세 설계변수 ' + advChanged.length + '개 변경');
  return { items, cats, notes };
}
function openRevCompare(aId, bId) {
  const revs = S.P.revs || [];
  if (!revs.length) { toast('저장한 버전이 없습니다'); return; }
  let a = aId || revs[revs.length - 1].id, b = bId || 'cur';
  const opts = cur => [['cur', '현재']].concat(revs.slice().reverse().map(r => [r.id, `Rev.${r.no} · ${revDate(r.at)}`])).map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const draw = dlg => {
    const A = revResolve(a), B = revResolve(b);
    if (!A || !B) return;
    const D = revDiff(A, B);
    const dd = (x, y, f) => { const d = y - x; return `<td class="n">${f(x)}</td><td class="n">${f(y)}</td><td class="n ${d === 0 ? 'muted' : 'delta'}">${d === 0 ? '–' : (d > 0 ? '+' : '−') + f(Math.abs(d))}</td>`; };
    const sum = [['공급가액', A.R.supply, B.R.supply, v => fmt(v)], ['총 견적금액', A.R.total, B.R.total, v => fmt(v)], ['실행원가', A.R.exec, B.R.exec, v => fmt(v)], ['예상 이익', A.R.profit, B.R.profit, v => fmt(v)],
      ['이익률 (%)', A.R.margin * 100, B.R.margin * 100, v => fmtFixed(v, 2)], ['견적 단가 (원/Wp)', A.R.perWp.supply, B.R.perWp.supply, v => fmtFixed(v, 1)], ['설비용량 (MW)', A.R.V.dcMWp, B.R.V.dcMWp, v => fmtFixed(v, 2)]]
      .map(([l, x, y, f]) => `<tr><td>${l}</td>${dd(x, y, f)}</tr>`).join('');
    const cats = D.cats.filter(c => c.a || c.b).map(c => `<tr><td>${esc(c.name)}</td>${dd(c.a, c.b, v => fmt(v))}</tr>`).join('');
    const its = D.items.map(x => `<tr><td><span class="chip ${x.st === '추가' || x.st === '포함' ? 'good' : x.st === '삭제' || x.st === '제외' ? 'bad' : ''}">${x.st}</span></td>
      <td>${esc(x.name)}${x.renamed ? `<div class="basis">← ${esc(x.renamed)}</div>` : ''}<div class="basis">${esc(x.cat)}</div></td>
      <td class="n small">${x.qa == null ? '' : fmtQty(x.qa)}${x.qa != null && x.qb != null && Math.abs(x.qa - x.qb) > 1e-9 ? ' → ' + fmtQty(x.qb) : x.qa == null && x.qb != null ? fmtQty(x.qb) : ''} ${esc(x.unit)}</td>
      <td class="n small">${x.ua == null ? '' : fmtUnitPrice(x.ua)}${x.ua != null && x.ub != null && Math.abs(x.ua - x.ub) > 1e-9 ? ' → ' + fmtUnitPrice(x.ub) : x.ua == null && x.ub != null ? fmtUnitPrice(x.ub) : ''}</td>
      <td class="n">${fmt(x.aa)}</td><td class="n">${fmt(x.ab)}</td><td class="n ${x.d > 0 ? 'up' : x.d < 0 ? 'down' : 'muted'}">${x.d === 0 ? '–' : (x.d > 0 ? '+' : '−') + fmt(Math.abs(x.d))}</td></tr>`).join('');
    dlg.innerHTML = `<div class="bg-head"><h3>버전 비교</h3><span class="spacer"></span>
        <select class="sel" data-cmp="a" style="width:auto" aria-label="기준">${opts(a)}</select><span class="muted">→</span><select class="sel" data-cmp="b" style="width:auto" aria-label="비교">${opts(b)}</select></div>
      <div class="grid cols-2" style="margin-top:10px">
        <div class="tbl-wrap"><table class="t"><thead><tr><th>합계</th><th class="n">${esc(A.label)}</th><th class="n">${esc(B.label)}</th><th class="n">증감</th></tr></thead><tbody>${sum}</tbody></table></div>
        <div class="tbl-wrap"><table class="t"><thead><tr><th>공종 (원가)</th><th class="n">${esc(A.label)}</th><th class="n">${esc(B.label)}</th><th class="n">증감</th></tr></thead><tbody>${cats}</tbody></table></div>
      </div>
      ${D.notes.length ? `<div class="banner" style="margin:12px 0 0"><div>${D.notes.map(n => esc(n)).join('<br>')}</div></div>` : ''}
      <div class="section-title">바뀐 항목 ${D.items.length}개 <span class="muted">(원가 기준 · 금액 변동 큰 순)</span></div>
      ${D.items.length ? `<div class="tbl-wrap bg-tbl"><table class="t"><thead><tr><th></th><th>항목</th><th class="n">수량</th><th class="n">단가</th><th class="n">${esc(A.label)}</th><th class="n">${esc(B.label)}</th><th class="n">증감</th></tr></thead><tbody>${its}</tbody></table></div>` : '<p class="muted small">항목 변화 없음</p>'}
      <div class="actions"><button type="button" class="btn" data-cmpx="xlsx">비교표 Excel</button><span style="flex:1"></span><button type="button" class="btn primary" data-cmpx="close">닫기</button></div>`;
  };
  openDialog('', dlg => {
    dlg.classList.add('wide');
    draw(dlg);
    dlg.addEventListener('change', e => { const k = e.target.dataset.cmp; if (!k) return; if (k === 'a') a = e.target.value; else b = e.target.value; draw(dlg); });
    dlg.addEventListener('click', e => {
      const x = e.target.closest('[data-cmpx]'); if (!x) return;
      if (x.dataset.cmpx === 'close') closeDialog(); else exportRevCompare(a, b, x);
    });
  });
}
async function exportRevCompare(aId, bId, btn) {
  await withBusy(btn, 'Excel 만드는 중…', async () => {
    await loadScript(LIBS.xlsx);
    const X = window.XLSX, A = revResolve(aId), B = revResolve(bId), D = revDiff(A, B);
    const rows = [['버전 비교', S.P.info.name], [], ['합계', A.label, B.label, '증감'],
      ['공급가액', A.R.supply, B.R.supply, B.R.supply - A.R.supply], ['총 견적금액', A.R.total, B.R.total, B.R.total - A.R.total],
      ['실행원가', A.R.exec, B.R.exec, B.R.exec - A.R.exec], ['예상 이익', A.R.profit, B.R.profit, B.R.profit - A.R.profit],
      ['이익률 (%)', Math.round(A.R.margin * 10000) / 100, Math.round(B.R.margin * 10000) / 100, Math.round((B.R.margin - A.R.margin) * 10000) / 100], [],
      ['공종 (원가)', A.label, B.label, '증감'], ...D.cats.filter(c => c.a || c.b).map(c => [c.name, c.a, c.b, c.b - c.a]), []];
    if (D.notes.length) { rows.push(['조건 변경']); D.notes.forEach(n => rows.push([n])); rows.push([]); }
    rows.push(['구분', '공종', '품명', '단위', A.label + ' 수량', B.label + ' 수량', A.label + ' 단가', B.label + ' 단가', A.label + ' 금액', B.label + ' 금액', '증감']);
    D.items.forEach(x => rows.push([x.st, x.cat, x.name, x.unit, x.qa, x.qb, x.ua, x.ub, x.aa, x.ab, x.d]));
    const ws = X.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 26 }, { wch: 18 }, { wch: 26 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 13 }, { wch: 13 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, '버전 비교');
    await saveFile(baseFileName() + `_비교_${A.label}_${B.label}`.replace(/[^\w가-힣.\-_ ]+/g, '') + '.xlsx', X.write(wb, { bookType: 'xlsx', type: 'array' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
}
function restoreRev(id) {
  const rev = (S.P.revs || []).find(r => r.id === id); if (!rev) return;
  const prev = clone(revSnap(S.P));
  const keep = { id: S.P.id, revs: S.P.revs, ui: S.P.ui, createdAt: S.P.createdAt };
  S.P = normalizeProject(Object.assign(clone(rev.snap), keep));
  recompute(); touch(); render();
  toast(`Rev.${rev.no} 내용으로 되돌렸습니다`, '되돌리기', () => { S.P = normalizeProject(Object.assign(prev, { id: keep.id, revs: S.P.revs, ui: S.P.ui, createdAt: keep.createdAt })); recompute(); touch(); render(); });
}
function deleteRev(id) {
  const revs = S.P.revs || [], i = revs.findIndex(r => r.id === id); if (i < 0) return;
  const rev = revs[i];
  S.P.revs = revs.filter(r => r.id !== id); touch(); renderPanel();
  toast(`Rev.${rev.no}을 삭제했습니다`, '되돌리기', () => { const r = S.P.revs || []; r.splice(Math.min(i, r.length), 0, rev); S.P.revs = r; touch(); renderPanel(); });
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act^="rev"]'); if (!a || a.disabled) return;
  const id = a.dataset.id, rev = (S.P.revs || []).find(r => r.id === id);
  switch (a.dataset.act) {
    case 'revSave': openFreezeDialog(); break;
    case 'revCmp': openRevCompare(id || null, 'cur'); break;
    case 'revPdf': if (rev) exportPdf(a, withRev(rev, () => (DESK && DESK.printPdf ? { html: docHtml(), name: baseFileName() } : { pages: buildDoc(), name: baseFileName() }))); break;
    case 'revXlsx': if (rev) exportXlsx(a, rev); break;
    case 'revRestore': if (rev) restoreRev(id); break;
    case 'revDel': if (rev) deleteRev(id); break;
  }
});
