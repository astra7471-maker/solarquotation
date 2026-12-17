/* ───────────── 엑셀처럼 입력: 셀 이동 · 붙여넣기 · 실행 취소 ───────────── */

/* ── 실행 취소 / 다시 실행: 프로젝트(p)와 기준단가(l) 따로 ── */
const Hist = { p: null, l: null, quiet: false };
function histSnap(scope) {
  if (scope === 'l') return JSON.stringify(S.cfg.template || null);
  const o = {};
  for (const k in S.P) if (k !== 'ui' && k !== 'updatedAt' && k !== 'revs' && k !== 'sample' && k !== 'meta' && k !== 'wiring') o[k] = S.P[k];
  return JSON.stringify(wireDwgMark(o));
}
function histReset(scope) {
  (scope ? [scope] : ['p', 'l']).forEach(s => {
    const h = Hist[s]; if (h && h.timer) clearTimeout(h.timer);
    Hist[s] = { undo: [], redo: [], base: S.P ? histSnap(s) : null, timer: 0, pid: S.P ? S.P.id : null };
  });
}
function histMark(scope) {
  if (Hist.quiet || !S.P) return;
  let h = Hist[scope];
  if (!h || (scope === 'p' && h.pid !== S.P.id)) { histReset(scope); return; }
  clearTimeout(h.timer);
  h.timer = setTimeout(() => histCommit(scope), 350);
}
function histCommit(scope) {
  const h = Hist[scope]; if (!h) return;
  clearTimeout(h.timer); h.timer = 0;
  if (scope === 'p' && h.pid !== S.P.id) { histReset('p'); return; }
  const cur = histSnap(scope);
  if (cur === h.base) return;
  h.undo.push(h.base); if (h.undo.length > 80) h.undo.shift();
  h.redo = []; h.base = cur;
}
function histStep(dir) {
  const scope = S.tab === 'lib' ? 'l' : 'p';
  let h = Hist[scope]; if (!h) { histReset(scope); h = Hist[scope]; }
  if (h.timer) histCommit(scope);
  const from = dir < 0 ? h.undo : h.redo, to = dir < 0 ? h.redo : h.undo;
  if (!from.length) { toast(dir < 0 ? '되돌릴 작업이 없습니다' : '다시 실행할 작업이 없습니다'); return; }
  const snap = from.pop(); to.push(h.base); h.base = snap;
  Hist.quiet = true;
  try {
    if (scope === 'l') { S.cfg.template = JSON.parse(snap); Store.saveCfg(S.cfg); }
    else {
      const o = JSON.parse(snap);
      S.P = Object.assign(o, { ui: S.P.ui, revs: S.P.revs || [], wiring: wireDwgRestore(o), updatedAt: Date.now(), sample: false });
      recompute(); Store.schedule(S.P);
    }
  } finally { Hist.quiet = false; }
  closeDialog(); closeMenu();
  render();
  toast(dir < 0 ? '실행 취소' : '다시 실행');
}
(function hookCfgSave() {
  const orig = Store.saveCfg.bind(Store);
  Store.saveCfg = cfg => { histMark('l'); return orig(cfg); };
})();
function isBoundInput(el) {
  const ds = el.dataset || {};
  return ['bind', 'item', 'risk', 'adj', 'cfg', 'lib', 'catname', 'cab', 'acc', 'dlg', 'tabname', 'actrow', 'actnew', 'actcfg', 'catmk', 'qprice'].some(k => ds[k] != null);
}
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = String(e.key || '').toLowerCase();
  const undo = k === 'z' && !e.shiftKey, redo = k === 'y' || (k === 'z' && e.shiftKey);
  if (!undo && !redo) return;
  const t = e.target;
  if (t && t.matches && t.matches('input,textarea,select') && !isBoundInput(t)) return;   // 검색칸 등은 입력칸 자체 실행 취소
  e.preventDefault();
  histStep(undo ? -1 : 1);
});

/* ── 다시 그려도 입력 위치 유지 ── */
function focusKey(el) {
  if (!el || !el.dataset || el === document.body) return null;
  const ds = el.dataset;
  const parts = ['item', 'field', 'bind', 'risk', 'adj', 'lib', 'cab', 'acc', 'catname', 'cfg', 'cabui', 'cabset', 'actrow', 'actnew', 'actcfg', 'catmk', 'qprice'].filter(k => ds[k] != null).map(k => `[data-${k}="${CSS.escape(ds[k])}"]`);
  if (parts.length) return el.tagName.toLowerCase() + parts.join('');
  return el.id ? '#' + CSS.escape(el.id) : null;
}
function keepFocus(fn) {
  const a = document.activeElement, key = focusKey(a);
  let sel = null; try { if (a && a.selectionStart != null) sel = [a.selectionStart, a.selectionEnd]; } catch (e) { /* 무시 */ }
  fn();
  if (!key || (a && a.isConnected)) return;
  const b = document.querySelector(key);
  if (!b) return;
  b.focus({ preventScroll: true });
  try { if (sel && b.value != null) b.setSelectionRange(Math.min(sel[0], b.value.length), Math.min(sel[1], b.value.length)); } catch (e) { /* 무시 */ }
}

/* ── 셀 이동: Enter ↓ · Shift+Enter ↑ · ↑↓ · 칸 끝에서 ←→ · Esc 되돌림 ── */
function cellRows(table) { return Array.from(table.tBodies).flatMap(b => Array.from(b.rows)); }
function focusCell(inp) { if (!inp) return false; inp.focus(); try { inp.select(); } catch (e) { /* 무시 */ } return true; }
function moveV(el, dir) {
  const td = el.closest('td'), tr = td && td.parentElement, table = tr && tr.closest('table');
  if (!table) return false;
  const rows = cellRows(table), ci = Array.prototype.indexOf.call(tr.cells, td);
  for (let k = rows.indexOf(tr) + dir; k >= 0 && k < rows.length; k += dir) {
    const r = rows[k];
    if (r.cells.length !== tr.cells.length || r.hidden) continue;
    const t = r.cells[ci] && r.cells[ci].querySelector('input.cell');
    if (t) return focusCell(t);
  }
  return false;
}
function moveH(el, dir) {
  const tr = el.closest('tr'); if (!tr) return false;
  const list = $$('input.cell', tr), i = list.indexOf(el);
  return i >= 0 ? focusCell(list[i + dir]) : false;
}
document.addEventListener('focusin', e => { const el = e.target; if (el && el.matches && el.matches('input.cell,input.inp,textarea.inp')) el._orig = el.value; });
document.addEventListener('keydown', e => {
  const el = e.target;
  if (!el || !el.matches || !el.matches('table.t input.cell') || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  const k = e.key;
  if (k === 'Escape') {
    if (el._orig != null && el.value !== el._orig && !el.readOnly) { el.value = el._orig; el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.blur(); e.stopPropagation(); return;
  }
  if (el.list) return;   // 목록 고르기 칸은 브라우저 동작
  if (k === 'Enter') { e.preventDefault(); if (!moveV(el, e.shiftKey ? -1 : 1)) el.blur(); return; }
  if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); moveV(el, k === 'ArrowDown' ? 1 : -1); return; }
  if (k === 'ArrowLeft' || k === 'ArrowRight') {
    let s = 0, en = 0; try { s = el.selectionStart; en = el.selectionEnd; } catch (er) { return; }
    const len = el.value.length, all = s === 0 && en === len;
    if (k === 'ArrowLeft' && (all || (s === 0 && en === 0)) && moveH(el, -1)) e.preventDefault();
    if (k === 'ArrowRight' && (all || (s === len && en === len)) && moveH(el, 1)) e.preventDefault();
  }
}, true);

/* ── 엑셀 표 붙여넣기 ── */
function parseTSV(text) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  if (text.endsWith('\n')) text = text.slice(0, -1);
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') { q = true; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  row.push(cell); rows.push(row);
  return rows;
}
const PASTE_COLS = { boq: [null, 'name', 'spec', 'unit', 'q', 'p', null, null, 'vendor', null], lib: ['name', 'spec', 'unit', 'p', null, 'vendor', null] };
function newItemLike(cat) { return { id: uid('u'), cat, name: '', spec: '', unit: '식', f: '0', q: null, cur: 'KRW', p: 0, on: true, tag: '', basis: '', vendor: '' }; }
function setCellValue(it, f, v) {
  v = String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
  if (f === 'spec' && (it.cable || it.acc)) return false;
  if (f === 'q' || f === 'p') {
    if (v === '') return false;
    const n = parseNum(v); if (!isFinite(n)) return false;
    it[f] = n; if (f === 'q' && String(it.f).trim() === '') it.f = '0';
    return true;
  }
  it[f] = v; return true;
}
function pasteGrid(el, grid, kind) {
  const td = el.closest('td'), tr = td.parentElement, ci = Array.prototype.indexOf.call(tr.cells, td);
  const map = PASTE_COLS[kind];
  const lib = kind === 'lib';
  const list = lib ? ensureTemplate().items : S.P.items;
  const find = id => list.find(x => x.id === id);
  const start = find(lib ? (tr.querySelector('[data-lib]') || {}).dataset.lib : tr.dataset.row);
  if (!start) return;
  const domRows = $$('tbody tr', tr.closest('table')).filter(r => { const id = lib ? ((r.querySelector('[data-lib]') || {}).dataset || {}).lib : r.dataset.row; const x = id && find(id); return x && x.cat === start.cat; });
  const ids = domRows.map(r => lib ? r.querySelector('[data-lib]').dataset.lib : r.dataset.row);
  let k = ids.indexOf(start.id), anchor = find(ids[ids.length - 1]) || start, added = 0, cells = 0;
  grid.forEach((cols, r) => {
    let it = ids[k + r] ? find(ids[k + r]) : null;
    if (!it) { it = newItemLike(start.cat); list.splice(list.indexOf(anchor) + 1, 0, it); anchor = it; added++; }
    cols.forEach((v, c) => { const f = map[ci + c]; if (f && setCellValue(it, f, v)) cells++; });
  });
  if (lib) { saveCfgSoon(); renderPanel(); }
  else { recompute(); touch(); renderPanel(); }
  toast(`${grid.length}행 붙여넣기${added ? ' · 새 항목 ' + added + '개' : ''}`, '되돌리기', () => histStep(-1));
}
document.addEventListener('paste', e => {
  const el = e.target;
  if (!el || !el.matches) return;
  const kind = el.matches('table.lib input.cell') ? 'lib' : el.matches('table.boq:not(.elec):not(.lib) input.cell') ? 'boq' : null;
  if (!kind || !el.closest('tr[data-row]') && kind === 'boq') return;
  const text = e.clipboardData && e.clipboardData.getData('text/plain');
  if (!text) return;
  const grid = parseTSV(text);
  if (grid.length === 1 && grid[0].length === 1) return;   // 한 칸은 그냥 붙여넣기
  e.preventDefault();
  pasteGrid(el, grid.filter(r => r.some(c => String(c).trim() !== '')), kind);
});

/* ── 붙여넣어 항목 추가 (열 지정) ── */
const PASTE_FIELDS = [['', '무시'], ['name', '품명'], ['spec', '규격'], ['unit', '단위'], ['q', '수량'], ['p', '단가'], ['amt', '금액'], ['vendor', '공급처'], ['basis', '산출근거']];
function guessField(h) {
  h = String(h || '').replace(/\s+/g, '');
  if (/품명|명칭|품목|항목명|공종명|^항목$/.test(h)) return 'name';
  if (/규격|사양|SPEC/i.test(h)) return 'spec';
  if (/^단위$|UNIT/i.test(h)) return 'unit';
  if (/수량|QTY/i.test(h)) return 'q';
  if (/단가|PRICE/i.test(h)) return 'p';
  if (/금액|합계|AMOUNT/i.test(h)) return 'amt';
  if (/공급|업체|거래처|제조사|VENDOR/i.test(h)) return 'vendor';
  if (/비고|근거|산출/.test(h)) return 'basis';
  return '';
}
function openPasteDialog() {
  const tab = activeBoqTab(), tabCats = boqTabCats(tab);
  let grid = [], fields = [], header = false;
  const catOpts = S.P.cats.map((c, i) => `<option value="${esc(c.id)}" ${c.id === tabCats[0] ? 'selected' : ''}>${catCode(i)}. ${esc(c.name)}</option>`).join('');
  openDialog(`<h3>엑셀에서 붙여넣어 항목 추가</h3>
    <textarea class="inp" id="pasteBox" rows="5" placeholder="엑셀에서 표를 복사(Ctrl+C)한 뒤 여기에 붙여넣으세요(Ctrl+V)" spellcheck="false"></textarea>
    <div class="toolbar" style="margin:10px 0 0"><label class="small">넣을 공종 <select class="sel" id="pasteCat" style="width:auto">${catOpts}</select></label>
      <label class="check small"><input type="checkbox" id="pasteHead"> 첫 줄은 제목</label><span class="spacer"></span><span class="small muted" id="pasteCount"></span></div>
    <div id="pastePrev"></div>
    <div class="actions"><button type="button" class="btn" data-pd="cancel">취소</button><button type="button" class="btn primary" data-pd="add" disabled>추가</button></div>`, dlg => {
    dlg.classList.add('wide');
    const box = $('#pasteBox', dlg), prev = $('#pastePrev', dlg), addBtn = $('[data-pd="add"]', dlg);
    const rowsToItems = () => {
      const body = header ? grid.slice(1) : grid, out = [];
      body.forEach(cols => {
        const o = {};
        fields.forEach((f, i) => { if (f) o[f] = String(cols[i] == null ? '' : cols[i]).replace(/\s*\n\s*/g, ' ').trim(); });
        if (!o.name && !o.spec) return;
        if (/^(소\s*계|합\s*계|총\s*계|계)$/.test(String(o.name || '').replace(/\s+/g, ' ').trim())) return;
        const it = newItemLike($('#pasteCat', dlg).value);
        ['name', 'spec', 'unit', 'vendor', 'basis'].forEach(k => { if (o[k]) it[k] = o[k]; });
        const q = parseNum(o.q), p = parseNum(o.p), a = parseNum(o.amt);
        if (isFinite(q)) it.q = q;
        if (isFinite(p)) it.p = p; else if (isFinite(a) && isFinite(q) && q) it.p = roundUnit(a / q);
        if (!it.unit) it.unit = '식';
        out.push(it);
      });
      return out;
    };
    const draw = () => {
      grid = parseTSV(box.value).filter(r => r.some(c => String(c).trim() !== ''));
      const width = grid.reduce((m, r) => Math.max(m, r.length), 0);
      if (!grid.length) { prev.innerHTML = ''; addBtn.disabled = true; $('#pasteCount', dlg).textContent = ''; return; }
      if (fields.length !== width) {
        const g = grid[0].map(guessField);
        header = g.filter(Boolean).length >= 2;
        $('#pasteHead', dlg).checked = header;
        fields = header ? g : ['name', 'spec', 'unit', 'q', 'p', 'amt', 'vendor', 'basis'].slice(0, width);
        while (fields.length < width) fields.push('');
      }
      const items = rowsToItems();
      $('#pasteCount', dlg).textContent = items.length + '개 항목';
      addBtn.disabled = !items.length; addBtn.textContent = items.length ? items.length + '개 추가' : '추가';
      const sel = (i) => `<select class="cur-sel" data-pcol="${i}">${PASTE_FIELDS.map(([v, l]) => `<option value="${v}" ${fields[i] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      const body = (header ? grid.slice(1) : grid).slice(0, 30);
      prev.innerHTML = `<div class="tbl-wrap bg-tbl" style="margin-top:10px"><table class="t"><thead><tr>${fields.map((f, i) => `<th>${sel(i)}</th>`).join('')}</tr></thead>
        <tbody>${body.map(r => `<tr>${fields.map((f, i) => `<td class="clip${f ? '' : ' muted'}">${esc(r[i] == null ? '' : r[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    };
    box.addEventListener('input', draw);
    dlg.addEventListener('change', e => {
      if (e.target.id === 'pasteHead') { header = e.target.checked; draw(); }
      else if (e.target.dataset.pcol != null) { fields[+e.target.dataset.pcol] = e.target.value; draw(); }
      else if (e.target.id === 'pasteCat') draw();
    });
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-pd]'); if (!b) return;
      if (b.dataset.pd === 'cancel') { closeDialog(); return; }
      const items = rowsToItems(); if (!items.length) return;
      items.forEach(insertInCat);
      closeDialog(); recompute(); touch(); renderPanel();
      toast(`항목 ${items.length}개를 추가했습니다`, '되돌리기', () => histStep(-1));
    });
  });
}

/* ── 표 복사 (엑셀에 붙여넣기용) ── */
function tsvCell(v) { const s = String(v == null ? '' : v); return /[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
async function copyText(text) {
  if (DESK && DESK.copyText) { await DESK.copyText(text); return true; }
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* 아래로 */ }
  const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove(); return ok;
}
async function copyBoqTable() {
  const tab = activeBoqTab(), cats = new Set(boqTabCats(tab)), hide = S.P.ui.hideZero;
  const lines = [['공종', '품명', '규격', '단위', '수량', '단가', '금액', '공급처', '산출근거'].join('\t')];
  S.P.cats.forEach((c, i) => {
    if (!cats.has(c.id)) return;
    S.P.items.filter(it => it.cat === c.id && !(hide && isZeroItem(it))).forEach(it => {
      const r = S.R.rows[it.id];
      lines.push([catCode(i) + '. ' + c.name, it.name, it.spec, it.unit, Math.round(r.qty * 1000) / 1000, r.unit, it.on ? r.amt : 0, it.vendor || '', it.basis || ''].map(tsvCell).join('\t'));
    });
  });
  const ok = await copyText(lines.join('\n'));
  toast(ok ? `${lines.length - 1}행을 복사했습니다 · 엑셀에 붙여넣으세요` : '복사하지 못했습니다');
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act="pasteAdd"],[data-act="copyTable"]'); if (!a) return;
  if (a.dataset.act === 'pasteAdd') openPasteDialog(); else copyBoqTable();
});
