/* ───────────── 베텔게우스 시세 (srv4 데네브 구매평가 문서) ─────────────
   데스크톱 프로그램이 SSH로 srv4의 베텔게우스 문서를 읽어 이 PC에만 저장합니다.
   docs:  [id, 거래처, 현장, 월, 날짜, 종류, 제목, 방향, 계약, 단계, 결과, 공사명, 파일, 부가세]
   items: [문서, 품명, 규격, 단위, 수량, 단가, 재료비, 노무비, 경비, 줄 번호] */
const Betel = { data: null, rev: 0, err: '', syncing: false, loading: null };
const BETEL_DIRS = [['매입', '매입'], ['기준', '조달청·표준품셈'], ['매출', '매출'], ['내부', '내부']];
const BETEL_STATS = [['median', '중앙값'], ['p25', '하위 25%'], ['p75', '상위 25%'], ['mean', '평균'], ['latest', '최근']];
const BETEL_UNIT_ALIASES = {
  m: 'm', '미터': 'm', m1: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm', mtr: 'm', mtrs: 'm', lm: 'm',
  km: 'km', kms: 'km', kilometer: 'km', kilometers: 'km', m2: 'm2', '평방미터': 'm2', m3: 'm3', '루베': 'm3', '입방미터': 'm3', '공m3': 'm3',
  ea: '개', '개': '개', 'e/a': '개', pcs: '개', pc: '개', piece: '개', pieces: '개', '개당': '개',
  set: 'set', '세트': 'set', sets: 'set', 'set당': 'set', ton: 'ton', '톤': 'ton', t: 'ton', kg: 'kg', '식': '식', lot: '식', 'l/s': '식', ls: '식',
  '개소': '개소', '본': '본', '조': '조', '대': '대', '면': '면', '매': '매', l: 'l', '리터': 'l', '회선': '회선', core: 'core', '코어': 'core', c: 'core',
  '인': '인', man: '인', '일': '일', '개월': '개월', '월': '개월', month: '개월', wp: 'wp', w: 'w', kw: 'kw', mw: 'mw', '기당': '기', '회당': '회',
};
function betelNormUnit(u) { const k = String(u || '').trim().normalize('NFKC').replace(/ /g, '').toLowerCase(); return BETEL_UNIT_ALIASES[k] || k; }
function betelUnitScale(u) {
  const n = betelNormUnit(u);
  if (n === 'km') return ['m', 1000];
  if (n === 'ton') return ['kg', 1000];
  if (n === 'mw') return ['wp', 1e6];
  if (n === 'kw') return ['wp', 1000];
  if (n === 'w') return ['wp', 1];
  if (n === 'kva') return ['va', 1000];
  if (n === 'mva') return ['va', 1e6];
  if (n === '평') return ['m2', 3.305785];
  return [n, 1];
}
function betelUnitPrice(r) { if (r[5] > 0) return r[5]; const s = (r[6] || 0) + (r[7] || 0) + (r[8] || 0); return s > 0 ? s : 0; }
function betelBasis(r) { const work = r[7] > 0 || r[8] > 0; return r[6] > 0 && work ? 'split' : r[6] > 0 ? 'mat' : work ? 'work' : 'total'; }
function betelPrice(r, d, b) {
  if (b === 'mat') return r[6] > 0 ? r[6] : (betelBasis(r) === 'total' && d[8] === '물품' ? betelUnitPrice(r) : 0);
  if (b === 'work') return (r[7] || 0) + (r[8] || 0);
  return betelUnitPrice(r);
}
function betelSquash(s) { return String(s).replace(/[\s\-_/·.,()[\]]+/g, ''); }
function betelIndex(D) {
  D.idx = D.items.map(r => { const t = (String(r[1] || '') + ' ' + String(r[2] || '')).normalize('NFKC').toLowerCase(); return [t, betelSquash(t)]; });
  return D;
}
async function betelLoad() {
  if (!(DESK && DESK.betel)) return null;
  if (Betel.loading) return Betel.loading;
  Betel.loading = (async () => {
    try {
      const txt = await DESK.betel.load();
      if (txt) {
        const D = betelIndex(JSON.parse(txt));
        Betel.data = D; Betel.rev++; Betel.err = ''; BetelCache.clear();
        if (D.metals) metalMerge(D.metals, monthNow());
      }
    } catch (e) { Betel.err = (e && e.message) || String(e); }
    Betel.loading = null;
    return Betel.data;
  })();
  return Betel.loading;
}
async function betelSync(btn, quiet) {
  if (!(DESK && DESK.betel) || Betel.syncing) return;
  Betel.syncing = true;
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '동기화 중…'; }
  try {
    const r = await DESK.betel.sync();
    if (r && r.ok) { await betelLoad(); if (!quiet) toast(`베텔게우스 동기화 · 문서 ${fmt(r.docs)}개 · 단가 ${fmt(r.items)}줄`); }
    else if (!quiet) toast('동기화하지 못했습니다 · ' + ((r && r.error) || '연결 실패'));
  } catch (e) { if (!quiet) toast('동기화하지 못했습니다 · ' + ((e && e.message) || e)); }
  Betel.syncing = false;
  if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = old; }
  if (S.tab === 'boq' || S.tab === 'lib' || S.tab === 'elec') renderPanel(); else paint();
  const dlgRes = $('#bgRes'); if (dlgRes && typeof dlgRes.refresh === 'function') dlgRes.refresh();
}
function betelAtText() {
  const D = Betel.data; if (!D || !D.at) return '';
  const d = new Date(D.at); return isNaN(d) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
}

/* 검색: 띄어쓰기로 나눈 낱말 모두 포함 · '-낱말'은 제외 · 단위가 같은 줄만 환산 */
const BetelCache = new Map();
function betelQuery(bg, unit) {
  const D = Betel.data; if (!D) return [];
  const key = JSON.stringify([bg.q, bg.u, bg.b, bg.d, bg.y, unit, Betel.rev]);
  if (BetelCache.has(key)) return BetelCache.get(key);
  const toks = String(bg.q || '').normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  const pos = toks.filter(t => !t.startsWith('-')).map(t => [t, betelSquash(t)]), neg = toks.filter(t => t.startsWith('-') && t.length > 1).map(t => [t.slice(1), betelSquash(t.slice(1))]);
  const hit = (ix, [t, q]) => ix[0].includes(t) || (q !== '' && ix[1].includes(q));
  const out = [];
  if (pos.length) {
    const [ib, is] = betelUnitScale(unit);
    const since = bg.y ? monthAdd(monthNow(), -12 * bg.y) : '';
    const dirs = new Set(bg.d && bg.d.length ? bg.d : ['매입', '기준']);
    for (let i = 0; i < D.items.length; i++) {
      const ix = D.idx[i];
      if (!pos.every(t => hit(ix, t)) || neg.some(t => hit(ix, t))) continue;
      const r = D.items[i], d = D.docs[r[0]];
      if (!dirs.has(d[7] || '매입')) continue;
      if (since && String(d[3] || '') < since) continue;
      const p = betelPrice(r, d, bg.b); if (!(p > 0)) continue;
      const [lb, ls] = betelUnitScale(r[3]);
      const same = lb === ib;
      if (!same && bg.u !== 'all') continue;
      out.push({ id: d[0] + '-' + r[9], r, d, p, conv: same ? p / ls * is : p, same });
    }
    out.sort((a, b) => String(b.d[3] || '').localeCompare(String(a.d[3] || '')) || a.conv - b.conv);
  }
  if (BetelCache.size > 400) BetelCache.clear();
  BetelCache.set(key, out);
  return out;
}
function betelStats(rows, bg) {
  const ex = new Set(bg.ex || []), f = +bg.f > 0 ? +bg.f : 1;
  const inc = rows.filter(x => x.same && !ex.has(x.id));
  const v = inc.map(x => x.conv * f).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = p => { const k = (v.length - 1) * p, lo = Math.floor(k), hi = Math.ceil(k); return v[lo] + (v[hi] - v[lo]) * (k - lo); };
  return { n: v.length, min: v[0], max: v[v.length - 1], p25: q(0.25), median: q(0.5), p75: q(0.75), mean: v.reduce((a, b) => a + b, 0) / v.length, latest: inc[0].conv * f, last: inc[0] };
}
function betelStatValue(st, bg) { return st ? st[bg.st || 'median'] : null; }

const BETEL_HINTS = {
  A1: '모듈', A2: '인버터', A3: '인버터', A4: '변압기', B1: '구조물', B4: '파일', C1: '모듈 설치', C2: '인버터 설치', C3: '변압기 설치', C5: '접속반', C9: '트렌치',
  C11: '접지', C13: 'cctv', C14: '기상', C16: 'mc4', C17: '압착단자', C18: '종단접속', C19: '직선접속', D1: '변압기', D3: 'gis', D5: '배전반',
  E2: '지중', F1: '벌개', F2: '터파기', F3: '도로', F4: '배수', F5: '침사지', F6: '메쉬펜스', F7: '출입문', F8: '사면', F10: '아스콘', F11: '옹벽',
  G3: '가설사무소', H3: '측량', H4: '운송',
};
function betelGuess(it) {
  if (it.cable) { const k = cableTypeKey(it.cable.type).toLowerCase().replace(/w$/, ''); return k || '케이블'; }
  if (BETEL_HINTS[it.id]) return BETEL_HINTS[it.id];
  const w = String(it.name || '').replace(/\(.*?\)/g, ' ').split(/[\s·,/]+/).filter(Boolean);
  return w.length ? w[w.length - 1] : '';
}
function betelDefaults(it) { return { q: betelGuess(it), u: 'same', b: 'total', d: ['매입', '기준'], y: 0, ex: [], st: 'median', f: 1 }; }

/* ── 원가 내역 행: 시세 표시 ── */
function betelHint(it) {
  if (!it || !it.bg || !Betel.data) return null;
  const st = betelStats(betelQuery(it.bg, it.unit), it.bg), v = betelStatValue(st, it.bg);
  if (!(v > 0)) return null;
  return { v: roundUnit(v), n: st.n, dev: +it.p ? +it.p / v - 1 : null };
}
function paintBetel() {
  $$('[data-mkt-for]').forEach(el => {
    const it = el.dataset.lib ? libItem(el.dataset.mktFor) : itemById(el.dataset.mktFor);
    const h = betelHint(it);
    el.hidden = !h;
    if (!h) { if (el.innerHTML) el.innerHTML = ''; return; }
    const cls = h.dev != null && Math.abs(h.dev) > 0.15 ? 'far' : h.dev != null && Math.abs(h.dev) > 0.05 ? 'near' : 'ok';
    const html = `<button type="button" class="mkt ${cls}" data-act="betel" data-id="${esc(it.id)}"${el.dataset.lib ? ' data-lib="1"' : ''} title="베텔게우스 ${h.n}건 · 현재 단가 ${h.dev == null ? '' : (h.dev > 0 ? '+' : '') + fmtPct(h.dev, 0)}">시세 ${esc(fmtUnitPrice(h.v))}${h.dev == null ? '' : ' <i>' + (h.dev > 0 ? '+' : '') + fmtPct(h.dev, 0) + '</i>'}</button>`;
    if (el.innerHTML !== html) el.innerHTML = html;
  });
}

/* ── 시세 대화상자 ── */
function betelTarget(id, lib) { return lib ? libItem(id) : itemById(id); }
function openBetelDialog(id, lib) {
  const it = betelTarget(id, lib); if (!it) return;
  const st = Object.assign(betelDefaults(it), clone(it.bg || {}));
  let toBase = false;
  const dirs = BETEL_DIRS.map(([v, l]) => `<label class="check"><input type="checkbox" data-bgdir="${v}" ${st.d.includes(v) ? 'checked' : ''}> ${l}</label>`).join('');
  openDialog(`
    <div class="bg-head"><h3>베텔게우스 시세 · ${esc(it.name)}</h3><span class="spacer"></span>
      <span class="small muted" id="bgAt"></span>${DESK && DESK.betel ? '<button type="button" class="btn sm" data-bg="sync">동기화</button>' : ''}</div>
    <div class="bg-filters">
      <input class="inp" id="bgQ" value="${esc(st.q)}" placeholder="검색어 (띄어쓰기=그리고, -낱말=빼기)" autocomplete="off" spellcheck="false" aria-label="검색어">
      <select class="sel" id="bgB" aria-label="단가 구분"><option value="total">합계 단가</option><option value="mat">재료비</option><option value="work">노무비+경비</option></select>
      <select class="sel" id="bgY" aria-label="기간"><option value="0">전체 기간</option><option value="1">최근 1년</option><option value="2">최근 2년</option><option value="3">최근 3년</option></select>
      <label class="check"><input type="checkbox" id="bgU" ${st.u === 'all' ? 'checked' : ''}> 다른 단위도 보기</label>
    </div>
    <div class="bg-dirs">${dirs}<span class="spacer"></span><span class="small muted">단위 ${esc(it.unit || '')} 기준 환산</span></div>
    <div id="bgRes"></div>
    <div class="bg-foot">
      <label class="small">적용 값 <select class="sel" id="bgSt" style="width:auto">${BETEL_STATS.map(([v, l]) => `<option value="${v}" ${st.st === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="small">환산 계수 × <input class="inp num" id="bgF" value="${esc(st.f)}" style="width:72px" inputmode="decimal" aria-label="환산 계수"></label>
      <span class="small">→ <b id="bgVal">–</b> 원/${esc(it.unit || '')} <span class="muted">(현재 ${esc(fmtUnitPrice(+it.p || 0))})</span></span>
      <span class="spacer"></span>
      ${lib ? '' : '<label class="check small"><input type="checkbox" id="bgBase"> 기준단가에도 반영</label>'}
      <button type="button" class="btn" data-bg="close">닫기</button>
      <button type="button" class="btn primary" data-bg="apply">단가에 적용</button>
    </div>`, dlg => {
    dlg.classList.add('wide');
    $('#bgB', dlg).value = st.b; $('#bgY', dlg).value = String(st.y || 0);
    const res = $('#bgRes', dlg);
    let rows = [], stats = null, timer = null;
    const draw = () => {
      $('#bgAt', dlg).textContent = Betel.data ? '동기화 ' + betelAtText() : '';
      if (!Betel.data) {
        res.innerHTML = DESK && DESK.betel
          ? `<div class="banner" style="margin:12px 0">${Betel.err ? '자료를 읽지 못했습니다 · ' + esc(Betel.err) : '아직 베텔게우스 자료가 없습니다.'} <button type="button" class="btn sm" data-bg="sync">srv4에서 가져오기</button></div>`
          : '<div class="banner" style="margin:12px 0">베텔게우스 시세는 데스크톱 프로그램에서 srv4 자료로 조회합니다.</div>';
        $('#bgVal', dlg).textContent = '–';
        return;
      }
      rows = betelQuery(st, it.unit); stats = betelStats(rows, st);
      const ex = new Set(st.ex), f = +st.f > 0 ? +st.f : 1;
      const shown = rows.slice(0, 400);
      const sum = stats ? `<div class="bg-sum">
          <span><b>${fmt(stats.n)}</b>건</span><span>중앙값 <b>${fmtUnitPrice(stats.median)}</b></span><span>하위 25% ${fmtUnitPrice(stats.p25)}</span><span>상위 25% ${fmtUnitPrice(stats.p75)}</span>
          <span>범위 ${fmtUnitPrice(stats.min)} – ${fmtUnitPrice(stats.max)}</span><span>최근 ${fmtUnitPrice(stats.latest)} <small class="muted">${esc(stats.last.d[3] || '')} ${esc(stats.last.d[1] || '')}</small></span></div>`
        : `<div class="bg-sum muted">${rows.length ? '선택한 줄이 없습니다' : (String(st.q || '').trim() ? '맞는 줄이 없습니다' : '검색어를 넣으세요')}</div>`;
      const tr = x => {
        const d = x.d, r = x.r, inc = x.same && !ex.has(x.id);
        return `<tr class="${x.same ? '' : 'other'} ${inc ? '' : 'excl'}">
          <td class="c-chk"><input type="checkbox" data-bgrow="${esc(x.id)}" ${inc ? 'checked' : ''} ${x.same ? '' : 'disabled'} aria-label="포함"></td>
          <td class="nowrap">${esc(d[3] || '')}</td><td class="nowrap small">${esc([d[7], d[5]].filter(Boolean).join(' '))}${d[10] && d[10] !== '미정' ? ' · ' + esc(d[10]) : ''}</td>
          <td class="clip" title="${esc(d[1] || '')}">${esc(d[1] || '')}</td><td class="clip" title="${esc(d[11] || d[2] || d[6] || '')}">${esc(d[2] || d[11] || d[6] || '')}</td>
          <td class="clip" title="${esc(r[1])}">${esc(r[1])}</td><td class="clip small" title="${esc(r[2])}">${esc(r[2])}</td>
          <td class="nowrap">${esc(r[3])}</td><td class="n">${r[4] ? fmtQty(r[4]) : ''}</td><td class="n">${fmtUnitPrice(x.p)}</td>
          <td class="n amt">${x.same ? fmtUnitPrice(x.conv * f) : '–'}</td></tr>`;
      };
      res.innerHTML = sum + `<div class="tbl-wrap bg-tbl"><table class="t"><thead><tr><th class="c-chk"><input type="checkbox" data-bgall ${rows.length && rows.every(x => !x.same || !ex.has(x.id)) ? 'checked' : ''} aria-label="모두"></th><th>월</th><th>구분</th><th>거래처</th><th>현장·공사</th><th>품명</th><th>규격</th><th>단위</th><th class="n">수량</th><th class="n">단가</th><th class="n">환산 (원/${esc(it.unit || '')})</th></tr></thead>
        <tbody>${shown.map(tr).join('') || '<tr><td colspan="11" class="muted" style="padding:14px">결과 없음</td></tr>'}</tbody></table></div>` +
        (rows.length > shown.length ? `<p class="small muted">최근 ${shown.length}줄만 표시 · 통계는 ${fmt(rows.length)}줄 전체</p>` : '');
      const v = betelStatValue(stats, st);
      $('#bgVal', dlg).textContent = v > 0 ? fmtUnitPrice(roundUnit(v)) : '–';
    };
    res.refresh = draw;
    const later = () => { clearTimeout(timer); timer = setTimeout(draw, 160); };
    dlg.addEventListener('input', e => {
      const t = e.target;
      if (t.id === 'bgQ') { st.q = t.value; st.ex = []; later(); }
      else if (t.id === 'bgF') { const n = parseNum(t.value); if (n > 0) { st.f = n; later(); } }
    });
    dlg.addEventListener('change', e => {
      const t = e.target;
      if (t.id === 'bgB') st.b = t.value;
      else if (t.id === 'bgY') st.y = +t.value;
      else if (t.id === 'bgU') st.u = t.checked ? 'all' : 'same';
      else if (t.id === 'bgSt') st.st = t.value;
      else if (t.id === 'bgBase') { toBase = t.checked; return; }
      else if (t.dataset.bgdir) { const v = t.dataset.bgdir; st.d = st.d.filter(x => x !== v); if (t.checked) st.d.push(v); }
      else if (t.dataset.bgrow) { const v = t.dataset.bgrow; st.ex = st.ex.filter(x => x !== v); if (!t.checked) st.ex.push(v); }
      else if (t.matches('[data-bgall]')) { st.ex = t.checked ? [] : rows.filter(x => x.same).map(x => x.id); }
      else return;
      draw();
    });
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-bg]'); if (!b) return;
      const act = b.dataset.bg;
      if (act === 'close') closeDialog();
      else if (act === 'sync') betelSync(b);
      else if (act === 'apply') {
        const v = betelStatValue(stats, st);
        if (!(v > 0)) { toast('적용할 시세가 없습니다'); return; }
        const link = { q: String(st.q || '').trim(), u: st.u, b: st.b, d: st.d.slice(), y: st.y, ex: st.ex.slice(), st: st.st, f: +st.f > 0 ? +st.f : 1 };
        betelApply(it, lib, roundUnit(v), link, stats.n, toBase);
        closeDialog();
      }
    });
    draw();
    const q = $('#bgQ', dlg); if (q) { q.focus(); q.select(); }
    if (!Betel.data && DESK && DESK.betel) betelLoad().then(draw);
  });
}
function betelApply(it, lib, value, link, n, toBase) {
  const label = (BETEL_STATS.find(x => x[0] === link.st) || [])[1] || '';
  if (lib) {
    const T = ensureTemplate(), x = T.items.find(i => i.id === it.id); if (!x) return;
    const prev = { p: x.p, bg: x.bg };
    x.p = value; x.bg = link; Store.saveCfg(S.cfg); renderPanel();
    toast(`기준단가를 시세 ${label} ${fmtUnitPrice(value)}원으로 바꿨습니다`, '되돌리기', () => { x.p = prev.p; x.bg = prev.bg; Store.saveCfg(S.cfg); renderPanel(); });
    return;
  }
  const prev = { p: it.p, bg: it.bg, src: it.src };
  it.p = value; it.bg = link; it.src = { by: '베텔게우스', how: label, n, at: Date.now() };
  recompute(); touch();
  if (toBase) saveItemAsBase(it);
  renderPanel();
  toast(`시세 ${label} ${fmtUnitPrice(value)}원을 적용했습니다`, '되돌리기', () => { it.p = prev.p; it.bg = prev.bg; it.src = prev.src; recompute(); touch(); renderPanel(); });
}

/* ── 시세 점검: 연결된 항목을 한 번에 비교 ── */
function openBetelCheck() {
  const linked = S.P.items.filter(it => it.bg);
  const draw = dlg => {
    const rows = linked.map(it => ({ it, h: betelHint(it) }));
    const body = rows.map(({ it, h }) => `<tr>
      <td class="c-chk"><input type="checkbox" data-chk="${esc(it.id)}" ${h && h.dev != null && Math.abs(h.dev) > 0.05 ? 'checked' : ''} ${h ? '' : 'disabled'} aria-label="선택"></td>
      <td>${esc(it.name)}<div class="basis">${esc(it.bg.q)}</div></td><td>${esc(it.unit)}</td>
      <td class="n">${fmtUnitPrice(+it.p || 0)}</td><td class="n">${h ? fmtUnitPrice(h.v) : '–'}</td><td class="n">${h ? fmt(h.n) : ''}</td>
      <td class="n" style="${h && h.dev != null && Math.abs(h.dev) > 0.15 ? 'color:var(--bad)' : ''}">${h && h.dev != null ? (h.dev > 0 ? '+' : '') + fmtPct(h.dev, 1) : ''}</td>
      <td><button type="button" class="btn sm ghost" data-open="${esc(it.id)}">보기</button></td></tr>`).join('');
    dlg.innerHTML = `<div class="bg-head"><h3>시세 점검</h3><span class="spacer"></span><span class="small muted">${Betel.data ? '동기화 ' + esc(betelAtText()) : ''}</span>${DESK && DESK.betel ? '<button type="button" class="btn sm" data-x="sync">동기화</button>' : ''}</div>
      ${!Betel.data ? '<div class="banner" style="margin:10px 0">베텔게우스 자료가 없습니다.</div>' : ''}
      ${linked.length ? `<div class="tbl-wrap bg-tbl"><table class="t"><thead><tr><th></th><th>항목 · 검색어</th><th>단위</th><th class="n">현재 단가</th><th class="n">시세</th><th class="n">건수</th><th class="n">차이</th><th></th></tr></thead><tbody>${body}</tbody></table></div>`
        : '<p class="muted">시세가 연결된 항목이 없습니다. 원가 내역의 각 항목에서 ‘시세’를 눌러 연결하세요.</p>'}
      <div class="actions"><button type="button" class="btn" data-x="close">닫기</button><button type="button" class="btn primary" data-x="apply" ${linked.length ? '' : 'disabled'}>선택 항목에 시세 적용</button></div>`;
  };
  openDialog('', dlg => {
    dlg.classList.add('wide');
    draw(dlg);
    dlg.addEventListener('click', async e => {
      const o = e.target.closest('[data-open]'); if (o) { openBetelDialog(o.dataset.open, false); return; }
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'close') closeDialog();
      else if (b.dataset.x === 'sync') { await betelSync(b); draw(dlg); }
      else if (b.dataset.x === 'apply') {
        const ids = $$('[data-chk]:checked', dlg).map(x => x.dataset.chk), prev = [];
        ids.forEach(id => {
          const it = itemById(id), h = betelHint(it); if (!h) return;
          prev.push([it, it.p, it.src]); it.p = h.v; it.src = { by: '베텔게우스', how: (BETEL_STATS.find(x => x[0] === it.bg.st) || [])[1] || '', n: h.n, at: Date.now() };
        });
        closeDialog();
        if (!prev.length) { toast('바꿀 항목이 없습니다'); return; }
        recompute(); touch(); renderPanel();
        toast(`시세를 ${prev.length}개 항목에 적용했습니다`, '되돌리기', () => { prev.forEach(([it, p, s]) => { it.p = p; it.src = s; }); recompute(); touch(); renderPanel(); });
      }
    });
  });
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act="betel"],[data-act="betelCheck"],[data-act="betelSync"]'); if (!a) return;
  if (a.dataset.act === 'betel') openBetelDialog(a.dataset.id, !!a.dataset.lib);
  else if (a.dataset.act === 'betelCheck') openBetelCheck();
  else betelSync(a);
});
