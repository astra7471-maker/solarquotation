/* ───────────── 파일 저장 · 내보내기 ───────────── */
const LIBS = {
  xlsx: DESK ? 'lib/xlsx.bundle.js' : 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js',   // SheetJS + 셀 서식
  h2c: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  dwg: DESK ? 'lib/dwg.bundle.js' : 'wiring/dwg.bundle.js',   // 도면 읽기(DWG·DXF → 구조물 배치 · 20-dwg.js)
};
function loadScript(src) {
  return new Promise((res, rej) => {
    const ex = document.querySelector(`script[src="${src}"]`);
    if (ex && ex.dataset.ok) { res(); return; }
    const s = ex || document.createElement('script');
    s.addEventListener('load', () => { s.dataset.ok = '1'; res(); });
    s.addEventListener('error', () => rej(new Error('라이브러리를 불러오지 못했습니다')));
    if (!ex) { s.src = src; document.head.appendChild(s); }
  });
}
function safeName(s) { return String(s || '견적').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80); }
function baseFileName() { return safeName((S.P.quote.quoteNo ? S.P.quote.quoteNo + '_' : '') + S.P.info.name + (S.docRev != null ? '_Rev' + S.docRev : '')); }

async function saveFile(filename, data, mime) {
  if (DESK && DESK.saveFile) {
    const payload = typeof data === 'string' ? data : new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer || data);
    const r = await DESK.saveFile(filename, payload);
    if (r && r.ok) { toast('저장했습니다 · ' + String(r.path).split(/[\\/]/).pop()); return true; }
    if (r && r.error) toast('저장하지 못했습니다 · ' + r.error);
    return false;
  }
  if (window.claude && typeof window.claude.use === 'function') {
    const dl = await window.claude.use('downloads');
    if (!dl) { toast('이 화면에서는 파일 저장을 쓸 수 없습니다'); return false; }
    try { await dl.save({ filename, data }); toast('저장했습니다 · ' + filename); return true; }
    catch (e) {
      const c = e && e.code;
      toast(c === 'declined' ? '저장을 취소했습니다' : c === 'rate_limited' ? '잠시 후 다시 시도하세요' : '파일을 저장하지 못했습니다' + (c ? ' (' + c + ')' : ''));
      return false;
    }
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('다운로드했습니다 · ' + filename); return true;
}

async function withBusy(btn, label, fn) {
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = label; }
  try { await fn(); } catch (e) { toast((e && e.message) || '작업에 실패했습니다'); }
  if (btn) { btn.disabled = false; btn.textContent = old; }
}

/* src: 버전 견적서처럼 미리 만든 문서 {html, pages, name} */
async function exportPdf(btn, src) {
  const name = (src && src.name) || baseFileName();
  if (DESK && DESK.printPdf) {
    await withBusy(btn, 'PDF 만드는 중…', async () => {
      const r = await DESK.printPdf(src ? src.html : docHtml(), name + '.pdf');
      if (r && r.ok) toast('저장했습니다 · ' + String(r.path).split(/[\\/]/).pop()); else if (r && r.error) toast('PDF를 만들지 못했습니다 · ' + r.error);
    });
    return;
  }
  await withBusy(btn, 'PDF 만드는 중…', async () => {
    await Promise.all([loadScript(LIBS.h2c), loadScript(LIBS.jspdf)]);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1200px;background:#fff;';
    host.innerHTML = (src ? src.pages : buildDoc()).join('');
    document.body.appendChild(host);
    try {
      const { jsPDF } = window.jspdf;
      let pdf = null;
      const pages = $$('.paper', host);
      for (const el of pages) {
        el.style.margin = '0'; el.style.boxShadow = 'none';
        const land = el.dataset.orient === 'l';
        const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', logging: false, useCORS: true });
        const pw = land ? 297 : 210, ph = land ? 210 : 297;
        if (!pdf) pdf = new jsPDF({ orientation: land ? 'l' : 'p', unit: 'mm', format: 'a4', compress: true });
        else pdf.addPage('a4', land ? 'l' : 'p');
        let w = pw, h = canvas.height * pw / canvas.width;
        if (h > ph) { h = ph; w = canvas.width * ph / canvas.height; }
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pw - w) / 2, 0, w, h);
      }
      await saveFile(name + '.pdf', pdf.output('arraybuffer'), 'application/pdf');
    } finally { host.remove(); }
  });
}

async function exportHtml(btn) { await withBusy(btn, '만드는 중…', () => saveFile(baseFileName() + '.html', docHtml(), 'text/html')); }

async function exportXlsx(btn, rev) {
  await withBusy(btn, 'Excel 만드는 중…', async () => {
    await loadScript(LIBS.xlsx);
    const built = rev ? withRev(rev, buildXlsx) : buildXlsx();
    await saveFile(built.name + '.xlsx', built.out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
}
function buildXlsx() {
  {
    const X = window.XLSX, P = S.P, R = S.R, V = R.V, q = P.quote;
    const wb = X.utils.book_new(), formQ = q.layout !== 'summary';
    let printWs = null;
    if (formQ) { printWs = buildQuoteFormSheet(X); X.utils.book_append_sheet(wb, printWs, quoteSheetName()); }
    const numFmt = (ws, cols, z, from) => {
      const rg = X.utils.decode_range(ws['!ref']);
      for (let r = from || 0; r <= rg.e.r; r++) cols.forEach(c => { const a = X.utils.encode_cell({ r, c }); if (ws[a] && ws[a].t === 'n') ws[a].z = Number.isInteger(ws[a].v) && z.includes('.') ? '#,##0' : z; });
    };
    // 1. 견적서 요약
    const s1 = [
      ['견 적 서'], [],
      ['견적번호', q.quoteNo], ['견적일자', q.date], ['수신', q.to], ['참조', q.attn], ['공사명', P.info.name],
      ['설비용량', `DC ${fmt(V.dcMWp, 2)} MWp / AC ${fmt(V.acMW, 2)} MWac`], ['공급자', S.cfg.company.name], [],
      ['견적금액', P.pricing.vatOn ? R.total : R.supply, P.pricing.vatOn ? '부가세 포함' : '부가세 별도'],
      ['한글 금액', '일금 ' + koreanAmount(P.pricing.vatOn ? R.total : R.supply) + '원정'], [],
      ['구분', '금액 (원)', '원/Wp', '비고'],
      ...summaryRows().map(r => [r.label, r.amt, Math.round(r.amt / V.dcWp * 10) / 10, r.note]),
      ['소계', R.subtotal, Math.round(R.subtotal / V.dcWp * 10) / 10, ''],
      ...(R.rounding ? [['단수정리', -R.rounding, '', '']] : []),
      ...(R.discount ? [['특별 할인', -R.discount, '', '']] : []),
      ['공급가액', R.supply, Math.round(R.perWp.supply * 10) / 10, ''],
      ...(P.pricing.vatOn ? [['부가가치세', R.vat, '', ''], ['합계', R.total, '', '']] : []),
      [], ['견적 조건'],
      ['공사기간', fillTpl(q.period, P, R)], ['유효기간', q.validDays + '일'], ['결제조건', fillTpl(q.payment, P, R)], ['하자보증', fillTpl(q.warranty, P, R)],
      ...(S.docRev != null || (P.revs && P.revs.length) ? [['리비전', 'Rev.' + revLabelNow()]] : []),
      ['포함 사항', lines(fillTpl(q.incl, P, R)).join('\n')], ['제외 사항', lines(fillTpl(q.excl, P, R)).join('\n')], ['특기 사항', lines(fillTpl(q.notes, P, R)).join('\n')],
    ];
    const ws1 = X.utils.aoa_to_sheet(s1); ws1['!cols'] = [{ wch: 22 }, { wch: 22 }, { wch: 12 }, { wch: 44 }];
    numFmt(ws1, [1], '#,##0', 0); numFmt(ws1, [2], '#,##0.0', 0);
    if (!formQ) X.utils.book_append_sheet(wb, ws1, '견적서');
    // 2. 내역서 (견적 단가)
    const s2 = [['No', '공종', '품명', '규격', '단위', '수량', '단가', '금액', '비고']];
    boqDocRows().forEach(r => {
      if (r.type === 'cat') s2.push(['', r.label]);
      else if (r.type === 'sum') s2.push(['', '', r.label, '', '', '', '', r.amt]);
      else s2.push([r.no, '', r.name, r.spec, r.unit, Math.round(r.qty * 1000) / 1000, r.price, r.amt, r.note]);
    });
    const ws2 = X.utils.aoa_to_sheet(s2); ws2['!cols'] = [{ wch: 5 }, { wch: 20 }, { wch: 26 }, { wch: 30 }, { wch: 7 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 28 }];
    numFmt(ws2, [5], '#,##0.###', 1); numFmt(ws2, [6], '#,##0.##', 1); numFmt(ws2, [7], '#,##0', 1);
    if (!formQ) X.utils.book_append_sheet(wb, ws2, '내역서');
    // 3. 원가 내역 (내부용)
    const s3 = [['공종', '품명', '규격', '단위', '수량', '수량 산식', '원가 단가', '원가 금액', '견적 단가', '견적 금액', '공급처', '포함', '산출근거']];
    const catLabel = {}; P.cats.forEach((c, i) => { catLabel[c.id] = catCode(i) + '. ' + c.name; });
    P.items.forEach(it => { const r = R.rows[it.id]; s3.push([catLabel[it.cat] || it.cat, it.name, it.spec, it.unit, Math.round(r.qty * 1000) / 1000, it.q == null ? it.f : '(직접입력)', r.unit, r.amt, r.qUnit, r.qAmt, it.vendor || '', it.on ? 'O' : 'X', it.basis]); });
    const sumRow = (label, v, extra) => { const row = ['', label, '', '', '', '', '', v]; if (extra != null) row.push('', extra); s3.push(row); };
    s3.push([]); sumRow('원가 합계', R.cost);
    R.risk.forEach(x => sumRow(x.name + ' (' + x.pct + '%)', x.amt));
    sumRow('실행원가', R.exec); sumRow('공급가액', R.supply); sumRow('예상 이익 / 이익률', R.profit, Math.round(R.margin * 10000) / 100 + '%');
    const ws3 = X.utils.aoa_to_sheet(s3); ws3['!cols'] = [{ wch: 18 }, { wch: 26 }, { wch: 28 }, { wch: 7 }, { wch: 14 }, { wch: 22 }, { wch: 13 }, { wch: 18 }, { wch: 13 }, { wch: 18 }, { wch: 16 }, { wch: 5 }, { wch: 26 }];
    numFmt(ws3, [4], '#,##0.###', 1); numFmt(ws3, [6, 8], '#,##0.##', 1); numFmt(ws3, [7, 9], '#,##0', 1);
    X.utils.book_append_sheet(wb, ws3, '원가내역(내부)');
    // 4. 설계조건·물량
    const s4 = [['설계 조건', '값'], ['설비용량 (MW)', V.dcMWp], ['모듈 출력 (Wp)', P.design.modW], ['구조물', '고정식'],
      ['인버터', P.design.inv === 'central' ? '센트럴' : '스트링'], ['연계 전압', P.design.gridKV + 'kV'], ['연계 선로', (P.design.lineType === 'ug' ? '지중 ' : '가공 ') + P.design.lineKm + 'km'],
      ['공사기간 (개월)', P.design.months], [], ['산출 물량', '값', '단위']];
    Object.keys(VAR_INFO).filter(k => !/^(is|v\d|line[OU])/.test(k)).forEach(k => s4.push([VAR_INFO[k][0] + ' (' + k + ')', Math.round(V[k] * 1000) / 1000, VAR_INFO[k][1]]));
    const ws4 = X.utils.aoa_to_sheet(s4); ws4['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 10 }]; numFmt(ws4, [1], '#,##0.###', 1);
    X.utils.book_append_sheet(wb, ws4, '설계조건·물량');
    if (printWs) wb.Workbook = { Names: [{ Name: '_xlnm.Print_Area', Sheet: 0, Ref: `'${quoteSheetName()}'!${printWs.__print}` }] };
    let out = X.write(wb, { bookType: 'xlsx', type: 'array' });
    if (printWs) out = xlsxPageSetup(X, out, [{ sheet: 1, paper: 9, orientation: 'portrait', fitWidth: true, center: true }]);
    return { out, name: baseFileName() };
  }
}

async function exportJson() {
  const body = JSON.stringify({ app: 'pv-quote', v: APP_VER, exportedAt: new Date().toISOString(), project: S.P, company: S.cfg.company }, null, 1);
  await saveFile(safeName(S.P.info.name) + '.json', body, 'application/json');
}
$('#fileImport').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const o = JSON.parse(rd.result);
      const p = normalizeProject(o.project || o);
      if (!Array.isArray(p.items) || !p.design) throw new Error('형식 오류');
      p.id = uid('p_'); p.info.name = (p.info.name || '가져온 견적') + ' (가져옴)'; p.sample = false;
      S.P = p; recompute(); touch(); S.tab = 'design'; render(); toast('JSON 파일을 불러왔습니다');
    } catch (er) { toast('이 파일은 견적 백업 형식이 아닙니다'); }
    e.target.value = '';
  };
  rd.readAsText(f);
});

/* ───────────── 메뉴 · 프로젝트 관리 ───────────── */
function closeMenu() { const m = $('.menu'); if (m) m.remove(); }
function openMenu(anchor, items) {
  closeMenu();
  const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = items.map(it => it === '-' ? '<hr>' : `<button type="button" role="menuitem" data-act="${it[0]}">${esc(it[1])}</button>`).join('');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = (r.bottom + window.scrollY + 6) + 'px';
  m.style.left = Math.max(8, Math.min(r.right + window.scrollX - m.offsetWidth, window.innerWidth - m.offsetWidth - 8)) + 'px';
  const first = $('button', m); if (first) first.focus();
}
document.addEventListener('mousedown', e => { if (!e.target.closest('.menu') && !e.target.closest('#btnProjects,#btnDefaults')) closeMenu(); });
let menuFor = null;
function toggleMenu(btn, items) {
  if ($('.menu') && menuFor === btn.id) { closeMenu(); return; }
  menuFor = btn.id; openMenu(btn, items);
}
$('#btnProjects').addEventListener('click', e => toggleMenu(e.currentTarget, [
  ['openProjects', '저장된 프로젝트 열기…'], ['dupProject', '현재 프로젝트 복제'], '-',
  ['exportJson', 'JSON 백업 저장'], ['importJson', 'JSON 백업 불러오기'],
].concat(DESK && DESK.update ? ['-', ['checkUpdate', '업데이트 확인…'], ['serverSettings', '서버 연결 설정…']] : [])));
$('#btnDefaults').addEventListener('click', e => toggleMenu(e.currentTarget, [
  ['saveDefaults', '현재 설정을 기본값으로 저장'], ['applyDefaults', '현재 프로젝트에 기본값 적용'], ['openLib', '기준단가 편집'], '-',
  ['resetDefaults', '처음 기본값으로 초기화'],
]));
$('#btnNew').addEventListener('click', openNewDialog);

function openNewDialog() {
  const hasTpl = !!S.cfg.template;
  openDialog(`<h3>새 견적 만들기</h3>
    <div class="grid" style="gap:10px">
      <div class="field"><label for="nwName">프로젝트명</label><input class="inp" id="nwName" value="○○ 태양광발전소 EPC"></div>
      <div class="grid cols-2" style="gap:10px">
        <div class="field"><label for="nwCap">설비용량</label><div class="unit-wrap"><input class="inp num" id="nwCap" inputmode="decimal" value="100"><span class="u">MW</span></div></div>
        <div class="field"><label for="nwKv">연계 전압</label><select class="sel" id="nwKv"><option value="22.9">22.9kV</option><option value="154" selected>154kV</option><option value="345">345kV</option></select></div>
      </div>
      <div class="field"><label>시작 값</label>
        <label class="check"><input type="radio" name="nwSrc" value="${hasTpl ? 'tpl' : 'base'}" checked> ${hasTpl ? '내 기본값' : '처음 기본값'}</label>
        ${hasTpl ? '<label class="check"><input type="radio" name="nwSrc" value="base"> 처음 기본값</label>' : ''}
        <label class="check"><input type="radio" name="nwSrc" value="cur"> 현재 프로젝트 복사</label>
      </div>
    </div>
    <div class="actions"><button type="button" class="btn" data-dlgact="cancel">취소</button><button type="button" class="btn primary" data-dlgact="create">만들기</button></div>`, dlg => {
    dlg.addEventListener('click', e => {
      const a = e.target.closest('[data-dlgact]'); if (!a) return;
      if (a.dataset.dlgact === 'cancel') { closeDialog(); return; }
      const src = ($('input[name="nwSrc"]:checked', dlg) || {}).value;
      const tpl = src === 'tpl' ? S.cfg.template : src === 'cur' ? templateFromProject(S.P) : null;
      const p = newProject({ name: $('#nwName', dlg).value.trim() || '새 견적', template: tpl });
      const cap = parseNum($('#nwCap', dlg).value); if (isFinite(cap) && cap > 0) p.design.dcMWp = cap;
      p.design.gridKV = $('#nwKv', dlg).value;
      S.P = p; recompute(); touch(); closeDialog(); S.tab = 'design'; render(); toast('새 견적을 만들었습니다');
    });
  });
}

async function openProjects() {
  openDialog('<h3>저장된 프로젝트</h3><p class="small muted">불러오는 중…</p>');
  const list = await Store.list();
  const where = Store.mode === 'desktop' ? '저장 위치: 이 PC' : Store.mode === 'cloud' ? '저장 위치: 내 계정' : '저장 위치: 이 브라우저';
  const rows = list.length ? list.map(m => `<div class="prow ${m.id === S.P.id ? 'cur' : ''}">
      <div style="min-width:0"><div class="nm">${esc(m.name || '이름 없음')}</div>
      <div class="meta">${fmt(m.dcMWp, 1)}MW · ${esc(m.gridKV || '')}kV${m.supply ? ' · ' + fmtEok(m.supply, 1) + '원' : ''} · ${m.updatedAt ? new Date(m.updatedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : ''}</div></div>
      <button type="button" class="btn sm" data-dlgact="open" data-id="${m.id}" ${m.id === S.P.id ? 'disabled' : ''}>${m.id === S.P.id ? '열려 있음' : '열기'}</button>
      <button type="button" class="btn sm ghost danger" data-dlgact="del" data-id="${m.id}">삭제</button></div>`).join('') : '<p class="muted">저장된 프로젝트가 없습니다.</p>';
  const dlg = $('.dialog');
  if (!dlg) return;
  dlg.innerHTML = `<h3>저장된 프로젝트</h3><p class="small muted" style="margin:0">${where}</p><div class="plist">${rows}</div>
    <div class="actions">${DESK && DESK.openDataFolder ? '<button type="button" class="btn" data-dlgact="folder">데이터 폴더 열기</button><span style="flex:1"></span>' : ''}<button type="button" class="btn" data-dlgact="close">닫기</button></div>`;
  dlg.onclick = async e => {
    const a = e.target.closest('[data-dlgact]'); if (!a) return;
    const act = a.dataset.dlgact, id = a.dataset.id;
    if (act === 'close') closeDialog();
    if (act === 'folder') DESK.openDataFolder();
    if (act === 'open') { const p = await Store.load(id); if (p) { S.P = p; S.edited = true; recompute(); closeDialog(); render(); lsSet('last', p.id); toast('프로젝트를 열었습니다'); } else toast('프로젝트를 불러오지 못했습니다'); }
    if (act === 'del') {
      if (!a.dataset.armed) { a.dataset.armed = '1'; a.textContent = '삭제 확인'; return; }
      await Store.remove(id);
      if (id === S.P.id) { S.P = newProject({ name: '새 견적' }); recompute(); render(); }
      openProjects();
    }
  };
}

function handleAct(act, el) {
  closeMenu();
  if (wireAct(act, el) || equipAct(act, el)) return;
  if (act === 'delRisk') { S.P.risk = S.P.risk.filter(r => r.id !== el.dataset.id); recompute(); touch(); renderPanel(); }
  else if (act === 'addRisk') { S.P.risk.push({ id: uid('r'), name: '새 항목', pct: 0.5, on: true }); recompute(); touch(); renderPanel(); }
  else if (act === 'solve') doSolve();
  else if (act === 'sensStep') { S.sensStep = +el.dataset.v; renderPanel(); }
  else if (act === 'exportPdf') exportPdf(el);
  else if (act === 'exportXlsx') exportXlsx(el);
  else if (act === 'exportHtml') exportHtml(el);
  else if (act === 'printDoc') { if (DESK && DESK.print) withBusy(el, '인쇄 준비 중…', () => DESK.print(docHtml())); }
  else if (act === 'exportJson') exportJson();
  else if (act === 'importJson') $('#fileImport').click();
  else if (act === 'openProjects') openProjects();
  else if (act === 'dupProject') {
    const p = normalizeProject(clone(S.P)); p.id = uid('p_'); p.info.name += ' (복사본)'; p.createdAt = Date.now(); p.revs = []; p.actual = normalizeActual(null);
    S.P = p; recompute(); touch(); render(); toast('복사본을 만들었습니다');
  } else if (act === 'saveDefaults') {
    const prev = S.cfg.template ? clone(S.cfg.template) : null;
    S.cfg.template = templateFromProject(S.P); Store.saveCfg(S.cfg); if (S.tab === 'lib') renderPanel(); else paint();
    toast('현재 설정을 기본값으로 저장했습니다', '되돌리기', () => { S.cfg.template = prev; Store.saveCfg(S.cfg); if (S.tab === 'lib') renderPanel(); else paint(); });
  } else if (act === 'applyDefaults') {
    const prev = clone(S.P);
    S.P = applyTemplate(S.P, S.cfg.template || factoryTemplate()); recompute(); touch(); render();
    toast('기본값을 적용했습니다', '되돌리기', () => { S.P = prev; recompute(); touch(); render(); });
  } else if (act === 'resetDefaults') {
    const prev = S.cfg.template ? clone(S.cfg.template) : null;
    S.cfg.template = null; Store.saveCfg(S.cfg); if (S.tab === 'lib') renderPanel(); else paint();
    toast('처음 기본값으로 초기화했습니다', '되돌리기', () => { S.cfg.template = prev; Store.saveCfg(S.cfg); if (S.tab === 'lib') renderPanel(); else paint(); });
  } else if (act === 'openLib') { S.tab = 'lib'; render(); }
}

/* ───────────── 시작 ───────────── */
async function boot() {
  if (Store.initDesktop()) {
    const cfgD = await Store.loadCfg(); if (cfgD) S.cfg = normalizeCfg(cfgD);
    const list = await Store.list(), lastId = lsGet('last');
    const target = list.find(m => m.id === lastId) || list[0];
    S.P = target ? await Store.load(target.id) : null;
    if (!S.P) S.P = newProject({ sample: true, name: '예시 · ○○ 100MWp 태양광발전소 EPC' });
    try { let t = sessionStorage.getItem(LS + 'tab'); if (t === 'price') t = 'quote'; if (t && TABS.some(x => x[0] === t)) S.tab = t; } catch (e) { /* 무시 */ }
    recompute(); render(); setSaveState(S.P.sample ? 'sample' : 'desktop');
    histReset(); deskInit();
    return;
  }
  const cfgL = lsGet('cfg');
  if (cfgL) S.cfg = normalizeCfg({ company: Object.assign(clone(DEFAULT_COMPANY), cfgL.company || {}), template: cfgL.template || null, equip: cfgL.equip || null });
  const lastId = lsGet('last'), lp = lastId ? lsGet('p.' + lastId) : null;
  S.P = lp ? normalizeProject(lp) : newProject({ sample: true, name: '예시 · ○○ 100MWp 태양광발전소 EPC' });
  try { let t = sessionStorage.getItem(LS + 'tab'); if (t === 'price') t = 'quote'; if (t && TABS.some(x => x[0] === t)) S.tab = t; } catch (e) { /* 무시 */ }
  recompute(); render();
  setSaveState(S.P.sample ? 'sample' : 'local');
  histReset();

  const ok = await Store.initCloud();
  if (!ok) return;
  const cfgC = await Store.loadCfg();
  if (cfgC && (cfgC.company.name || cfgC.template || equipCount(cfgC.equip))) { S.cfg = normalizeCfg(cfgC); lsSet('cfg', cfgC); }
  else if (cfgL) Store.saveCfg(S.cfg);
  const list = await Store.list();
  if (!list.length) {
    for (const m of Store.localList()) { const p = lsGet('p.' + m.id); if (p) { try { await Store.col.doc(m.id).set(p); } catch (e) { /* 무시 */ } } }
  } else {
    const inCloud = list.find(m => m.id === S.P.id);
    if (!S.P.sample && !inCloud) await Store.flush(S.P);
    else if (!S.edited) {
      const target = inCloud || list[0];
      if (S.P.sample || (target.updatedAt || 0) > (S.P.updatedAt || 0)) {
        const cp = await Store.load(target.id);
        if (cp && !S.edited) { S.P = cp; recompute(); render(); }
      }
    }
  }
  setSaveState(S.P.sample ? 'sample' : 'cloud');
  histReset();
  if (S.tab === 'quote') renderDocOnly();
}
boot();
