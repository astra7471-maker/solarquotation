/* ───────────── 배선 계획: 도면에서 배치 가져오기 (DWG · DXF) ─────────────
   모듈이 그려진 배치도를 읽어 구조물의 자리·크기·모듈 수를 배선 계획에 넘기면, 배선 계획이 구조물을 그 자리 그대로 놓고 계산한다.
   도면을 읽어 모듈 → 구조물 → 줄로 묶는 일은 도면 읽기 묶음(lib/dwg.bundle.js · 만드는 곳은 tools/dwg)이 하고,
   여기서는 파일을 고르고, 무엇을 찾았는지 보여 주고, 고른 대로 저장한다.
   도면은 이 PC 안에서만 읽는다. 견적에 저장하는 것(plan)은 파일 이름, 구조물 목록, 바탕에 깔 긴 선(경계·도로·건물)이고 글자는 남기지 않는다.
   목록은 배선 계획에 처음 한 번과 바뀔 때만 보내고(18-wiring.js 의 wireSend), 설계 조건에는 이름표(key)만 넣는다(wireDesign). */
const DWG_STRIDE = 6, DWG_TABLES_MAX = 60000;

/* 지금 견적에 넣어 둔 도면 배치 { key, name, at, modules, one, plan } 또는 null. one: 같은 어레이를 또 그린 부분이 있는지 보고 나서 넣은 것 */
function wireDrawing() {
  const w = S.P && S.P.wiring, dr = w && w.drawing;
  return dr && dr.plan && dr.key ? dr : null;
}
/* 저장된 견적에서 읽은 도면 배치: 모양이 맞을 때만 쓴다 */
function wireDrawingOf(x) {
  const p = x && typeof x === 'object' ? x.plan : null, n = v => (isFinite(+v) ? +v : 0);
  if (!p || typeof p !== 'object' || !/^[A-Za-z0-9_-]{4,40}$/.test(String(p.key || '')) || !Array.isArray(p.t)) return null;
  if (!p.t.length || p.t.length % DWG_STRIDE || p.t.length > DWG_STRIDE * DWG_TABLES_MAX || !p.t.every(v => typeof v === 'number' && isFinite(v))) return null;
  const name = String(x.name || p.name || '도면').slice(0, 120), num = v => typeof v === 'number' && isFinite(v);
  return { key: String(p.key), name, at: n(x.at), modules: n(x.modules) || n(p.modules), one: x.one ? 1 : 0,
    plan: { v: 1, key: String(p.key), name, rot: n(p.rot), mod: Array.isArray(p.mod) ? [n(p.mod[0]), n(p.mod[1])] : [0, 0], modules: n(p.modules), t: p.t,
      tf: Array.isArray(p.tf) && p.tf.length === 4 && p.tf.every(num) ? p.tf : null,   // 원래 도면 좌표로 되돌리는 값
      bg: Array.isArray(p.bg) ? p.bg.filter(q => Array.isArray(q) && q.length >= 4 && q.every(num)) : [] } };   // 바탕에 깔 선
}

/* ── 파일 고르기 → 읽기 → 확인 ── */
function wireDwgPick() {
  const old = $('#dwgFile'); if (old) old.remove();
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.dwg,.dxf'; inp.id = 'dwgFile'; inp.hidden = true;
  inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) wireDwgRead(f); });
  inp.addEventListener('cancel', () => inp.remove());
  document.body.appendChild(inp);
  inp.click();
}
async function wireDwgRead(f) {
  openDialog(`<h3>도면 가져오기</h3>
    <p class="dwg-file" title="${esc(f.name)}">${esc(f.name)}</p>
    <p class="small" id="dwgMsg" role="status">모듈 배치를 읽는 중입니다…</p>
    <p class="small muted" id="dwgHint">도면은 이 PC 안에서만 읽습니다. 모듈이 많으면 몇 초 걸립니다.</p>
    <div class="actions"><button type="button" class="btn" data-dwg="close">취소</button></div>`, dlg => dlg.addEventListener('click', wireDwgClick));
  const dlg = $('.dialog');
  try {
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));   // 읽는 동안 화면이 멈추므로 안내부터 그린다
    try { await loadScript(LIBS.dwg); } catch (e) { throw new Error('도면 읽기 파일(dwg.bundle.js)을 불러오지 못했습니다. 이 기능은 데스크톱 프로그램에 들어 있습니다.'); }
    await window.PVDwg.ready();
    const got = window.PVDwg.read(new Uint8Array(await f.arrayBuffer()), f.name);
    if (!document.body.contains(dlg)) return;   // 그사이 창을 닫았다
    wireDwgConfirm(got);
  } catch (e) {
    if (!document.body.contains(dlg)) return;
    $('#dwgMsg').textContent = (e && e.message) || '도면을 읽지 못했습니다.';
    $('#dwgMsg').className = 'small dwg-err';
    $('#dwgHint').textContent = '모듈이 닫힌 사각형이나 블록으로 하나씩 그려진 배치도여야 합니다.';
    $('.actions', dlg).innerHTML = '<button type="button" class="btn" data-dwg="close">닫기</button><button type="button" class="btn primary" data-dwg="again">다른 도면 고르기</button>';
  }
}
function wireDwgClick(e) {
  const b = e.target.closest('[data-dwg]'); if (!b) return;
  if (b.dataset.dwg === 'close') closeDialog();
  else if (b.dataset.dwg === 'again') { closeDialog(); wireDwgPick(); }
}
/* 도면의 모듈 크기가 고른 모듈과 맞는지: 경사만큼 짧아진 길이(평면)와 눕힌 크기를 모두 견준다 */
function wireDwgModuleNote(info) {
  const d = S.P.design, L = +d.modL, W = +d.modWd, cos = Math.cos(tiltSpec(d).tilt * Math.PI / 180);
  const [u, v] = info.moduleSize || [0, 0];
  const size = `${fmtFixed(Math.max(u, v), 2)} × ${fmtFixed(Math.min(u, v), 2)} m`;
  if (!(L > 0 && W > 0 && u > 0 && v > 0)) return [size + ' (도면 평면)', ''];
  const near = (a, b) => Math.abs(a - b) <= 0.02 * b;
  const same = (near(u, W) && (near(v, L * cos) || near(v, L))) || (near(u, L) && (near(v, W * cos) || near(v, W)));
  if (same) return [size + ' (도면 평면) · 고른 모듈과 같음', ''];
  return [size + ' (도면 평면)', `도면의 모듈 크기가 고른 모듈(${fmtFixed(L, 3)} × ${fmtFixed(W, 3)} m, 경사 ${fmt(tiltSpec(d).tilt, 1)}°)과 다릅니다. 다른 모듈이나 다른 경사로 그린 도면일 수 있으니, 설계 조건의 모듈·경사각을 확인하세요(배치는 도면대로 계산합니다).`];
}
/* 읽은 것을 확인하는 창. 도면 하나에 배치도와 상세도가 함께 있을 때가 많으므로 그림에서 쓸 부분을 고를 수 있다:
   끌어서 둘러싸면 그 안의 구조물만 쓰고, 떨어진 덩어리를 누르면 그 덩어리를 넣고 뺀다.
   같은 어레이를 시트마다 또 그린 도면이면(base.once.sure) 한 벌만 고른 채로 시작한다 */
function wireDwgConfirm(got, title) {
  const q = { base: got.base, all: got, plan: got.plan, info: got.info, keep: null, cap: true, kv: false, per: false, band: null, view: null };
  const once = q.base.once, one = once && once.sure ? window.PVDwg.pick(q.base, i => !!once.keep[i]) : null;
  if (one) { q.keep = once.keep; q.plan = one.plan; q.info = one.info; }
  openDialog(`<h3>${title || '도면에서 배치를 읽었습니다'}</h3>
    <p class="dwg-file" title="${esc(q.base.name)}">${esc(q.base.name)}</p>
    <canvas class="dwg-view" id="dwgView" role="img" aria-label="도면에서 읽은 구조물 배치. 끌어서 쓸 부분을 고릅니다"></canvas>
    <div id="dwgBody"></div>
    <div class="actions"><span class="small muted dwg-lic" title="DWG 해석: acadrust 0.6.9 (MPL-2.0) · 소스 https://crates.io/crates/acadrust/0.6.9 · 들어간 오픈소스의 라이선스는 프로그램 폴더의 lib/dwg.LICENSES.txt">DWG 해석 acadrust (MPL-2.0)</span><button type="button" class="btn" data-dwg="close">취소</button><button type="button" class="btn primary" data-dwg="use">배선 계획에 쓰기</button></div>`, dlg => {
    dlg.classList.add('dwg-dlg');
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-dwg]'); if (!b) return;
      if (b.dataset.dwg === 'all') wireDwgKeep(q, null);
      else if (b.dataset.dwg === 'once') wireDwgKeep(q, q.base.once.keep);
      else if (b.dataset.dwg === 'use') {
        const mwp = wireDwgMwp(q.info), per = wireDwgPer(q.info), capBox = $('#dwgCap', dlg), kvBox = $('#dwgKv', dlg), perBox = $('#dwgPer', dlg);
        const o = { cap: capBox && capBox.checked ? mwp : 0, kv: kvBox && kvBox.checked ? '22.9' : '', per: perBox && perBox.checked ? per : 0 };
        closeDialog();
        wireDwgUse(q.plan, q.info, o);
      } else wireDwgClick(e);
    });
    dlg.addEventListener('change', e => { if (e.target.id === 'dwgCap') q.cap = e.target.checked; else if (e.target.id === 'dwgKv') q.kv = e.target.checked; else if (e.target.id === 'dwgPer') q.per = e.target.checked; });
    wireDwgBody(q);
    wireDwgView(q, $('#dwgView', dlg));
    $('[data-dwg="use"]', dlg).focus();
  });
}
function wireDwgMwp(info) { return info.modules * pos(S.P.design.modW, 640) / 1e6; }
/* 도면대로 용량을 줄이는데 연계 전압이 송전급(154·345kV)이면 함께 바꾸는 칸을 보여 준다: 그대로 두면 송전선로·부담금·GIS 같은 금액이 남아
   작은 발전소의 금액이 몇 배로 나온다. 40 MW 는 칸을 보여 줄지 정하는 값일 뿐이고(22.9kV 로 연계하는 가장 큰 규모로 알려진 값), 바꿀지는 사용자가 정한다 */
const DWG_KV_MW = 40;
function wireDwgKvAsk(mwp) { return S.P.design.gridKV !== '22.9' && mwp <= DWG_KV_MW; }
/* 권할 스트링당 모듈 수(없으면 0). 지금 수가 도면의 흔한 구조물을 나머지 없이 나누면 권하지 않는다 */
function wireDwgPer(info) {
  const now = Math.max(1, Math.round(pos(S.P.design.modPerStr, 26)));
  return info.perString > 0 && info.perString !== now && !info.guessed && !(info.kinds || []).every(k => k.modules % now === 0) ? info.perString : 0;
}
/* 그림 아래: 무엇을 찾았는지, 확인할 점, 함께 바꿀 값 */
function wireDwgBody(q) {
  const d = S.P.design, info = q.info, modW = pos(d.modW, 640), perNow = Math.max(1, Math.round(pos(d.modPerStr, 26)));
  const mwp = wireDwgMwp(info), capNow = +d.dcMWp || 0, per = wireDwgPer(info), once = q.base.once;
  const capSame = Math.abs(mwp - capNow) <= 0.005 * Math.max(mwp, capNow);
  const kinds = (info.kinds || []).slice(0, 3).map(k => `${k.tiers}단 ${k.cols}열 ${fmt(k.count)}개`).join(' · ');
  const [size, sizeWarn] = wireDwgModuleNote(info);
  const n = info.notes || {}, notes = [];
  if (sizeWarn) notes.push(sizeWarn);
  if (info.guessed) notes.push(`모듈이 하나씩 그려져 있지 않아 구조물 테두리를 ${info.guessed.tiers}단 ${info.guessed.cols}열로 나눠 모듈 수를 어림했습니다.`);
  if (info.skewed > 0) notes.push(`기준 방향과 비스듬한 구조물 ${fmt(info.skewed)}개는 자리는 그대로 두고 가로로 곧게 놓은 것으로 계산합니다.`);
  if (n.otherRects > 0.01 * q.all.info.modules) notes.push(`크기가 다른 모듈 꼴 사각형 ${fmt(n.otherRects)}개는 넣지 않았습니다(상세도나 범례로 봅니다).`);
  if (n.stray > 0) notes.push(`따로 떨어져 있는 모듈 ${fmt(n.stray)}장은 뺐습니다(범례나 상세도로 봅니다).`);
  if (n.truncated) notes.push('도면이 너무 커서 일부만 읽었습니다.');
  if (n.xrefs > 0) notes.push(`외부참조(XREF) ${fmt(n.xrefs)}개 안의 그림은 읽지 못합니다. 그 안에 모듈이 있으면 도면에 합쳐(결합) 저장한 뒤 다시 가져오세요.`);
  const turned = Math.abs(info.rot) > 0.5 ? ` · 행이 가로가 되게 ${fmt(Math.abs(info.rot), 0)}° 돌려 놓습니다` : '';
  const link = (k, t) => `<button type="button" class="link-btn" data-dwg="${k}">${t}</button>`, all = q.all.info.modules;
  const pick = wireDwgOne(q) ? `같은 어레이를 또 그린 부분 <b>${fmt(once.places)}곳</b>을 뺐습니다(모듈 ${fmt(all)}장 → ${fmt(info.modules)}장). ${link('all', '모두 쓰기')}`
    : q.keep ? `구조물 ${fmt(info.allTables)}개 가운데 <b>${fmt(info.tables)}개</b>만 씁니다. ${link('all', '모두 쓰기')}`
    : '일부만 쓰려면 그림에서 끌어서 둘러싸세요. 떨어진 덩어리는 눌러서 넣고 뺄 수 있습니다.';
  const twice = once && !q.keep ? `<p class="small dwg-warn">${once.sure ? `같은 어레이를 또 그린 부분 ${fmt(once.places)}곳이 들어 있습니다` : '똑같은 모양이 또 그려져 있습니다'}(모듈 ${fmt(all - once.modules)}장). ${once.sure ? '' : '같은 어레이를 시트마다 그린 도면이면 한 벌만 쓰세요. '}${link('once', '한 벌만 쓰기')}</p>` : '';
  $('#dwgBody').innerHTML = `<p class="small muted dwg-pick">${pick}</p>
    <dl class="dwg-facts">
      <div><dt>모듈</dt><dd><b>${fmt(info.modules)}장</b> · ${fmtFixed(mwp, 2)} MWp (모듈 ${fmt(modW)} W)</dd></div>
      <div><dt>구조물</dt><dd><b>${fmt(info.tables)}개</b>${kinds ? ' · ' + esc(kinds) + (info.kinds.length > 3 ? ' …' : '') : ''}</dd></div>
      <div><dt>줄 간격</dt><dd>${fmtFixed(info.pitch, 2)} m${turned}</dd></div>
      <div><dt>모듈 크기</dt><dd>${size}</dd></div>
    </dl>
    ${twice}${notes.map(t => `<p class="small dwg-warn">${esc(t)}</p>`).join('')}
    <div class="dwg-opts">
      ${capSame ? `<p class="small muted">설비용량 ${fmtFixed(capNow, 2)} MW 는 도면과 맞습니다.</p>` : `<label class="check"><input type="checkbox" id="dwgCap"${q.cap ? ' checked' : ''}><span>설비용량을 도면대로 <b>${fmtFixed(mwp, 2)} MW</b> 로 바꾸기 <span class="muted">(지금 ${fmtFixed(capNow, 2)} MW)</span></span></label>`}
      ${!capSame && wireDwgKvAsk(mwp) ? `<label class="check"><input type="checkbox" id="dwgKv"${q.kv ? ' checked' : ''}><span>연계 전압을 <b>22.9kV</b> 로 바꾸기 <span class="muted">(지금 ${esc(d.gridKV)}kV · 그대로 두면 ${esc(d.gridKV)}kV 송전선로·변전소 금액이 남습니다)</span></span></label>` : ''}
      ${per ? `<label class="check"><input type="checkbox" id="dwgPer"${q.per ? ' checked' : ''}><span>스트링당 모듈을 <b>${fmt(per)}장</b>으로 바꾸기 <span class="muted">(지금 ${fmt(perNow)}장 · 도면의 구조물을 나머지 없이 나누는 수)</span></span></label>` : ''}
    </div>`;
}
/* 쓸 구조물을 바꾼다. keep: 구조물마다 1 또는 0(null 이면 모두). 하나도 남지 않으면 그대로 둔다 */
function wireDwgKeep(q, keep) {
  if (keep && keep.every(v => v)) keep = null;
  const got = keep ? window.PVDwg.pick(q.base, i => !!keep[i]) : q.all;
  if (got) { q.keep = keep; q.plan = got.plan; q.info = got.info; wireDwgBody(q); if (!keep || wireDwgOne(q)) wireDwgFit(q); }
  wireDwgPaint(q);
}
function wireDwgOne(q) { return !!(q.keep && q.base.once && q.keep === q.base.once.keep); }   // 한 벌만 고른 상태인지
/* 그림에 담을 범위: 도면 전체. 한 벌만 고른 상태이면 그 한 벌을 크게 본다(다른 시트가 멀리 있으면 전체 그림에서는 점처럼 작다) */
function wireDwgFit(q) {
  const v = q.view, pad = 16;
  const fit = ([x0, y0, x1, y1]) => {
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0), s = Math.min((v.cw - 2 * pad) / w, (v.ch - 2 * pad) / h);
    return { s, X: x => (v.cw - w * s) / 2 + (x - x0) * s, Y: y => (v.ch + h * s) / 2 - (y - y0) * s };
  };
  let at = fit(q.base.box);
  if (wireDwgOne(q)) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    q.base.list.forEach((a, i) => {
      if (!q.keep[i]) return;
      b[0] = Math.min(b[0], a.x0); b[1] = Math.min(b[1], a.y - a.depth / 2); b[2] = Math.max(b[2], a.x0 + a.len); b[3] = Math.max(b[3], a.y + a.depth / 2);
    });
    const g = 0.12 * Math.max(b[2] - b[0], b[3] - b[1]), one = fit([b[0] - g, b[1] - g, b[2] + g, b[3] + g]);
    if (one.s > 1.3 * at.s) at = one;
  }
  Object.assign(v, at);
}
/* 그림: 도면의 긴 선은 옅게, 쓰는 구조물은 강조색, 빼 둔 것은 회색 */
function wireDwgView(q, cv) {
  const [x0, y0, x1, y1] = q.base.box, w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const dlg = cv.closest('.dialog'), rest = dlg.scrollHeight - cv.offsetHeight + 2;   // 그림을 뺀 나머지 높이: 창을 넘겨 단추가 밀려나지 않게
  const cw = cv.clientWidth || 660, most = Math.min(460, Math.max(180, window.innerHeight * 0.86 - rest));
  const ch = Math.round(Math.min(most, Math.max(150, cw * h / w + 24)));
  cv.style.height = ch + 'px';
  q.view = { cv, cw, ch };
  wireDwgFit(q);
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); const [x, y] = at(e); q.band = [x, y, x, y]; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', e => { if (!q.band) return; const [x, y] = at(e); q.band[2] = x; q.band[3] = y; wireDwgPaint(q); });
  cv.addEventListener('pointercancel', () => { q.band = null; wireDwgPaint(q); });
  cv.addEventListener('pointerup', () => {
    const b = q.band; if (!b) return;
    q.band = null;
    const list = q.base.list, { X, Y } = q.view, now = i => (q.keep ? q.keep[i] : 1);
    if (Math.hypot(b[2] - b[0], b[3] - b[1]) > 6) {   // 둘러싼 안의 것만(가운데가 들어온 구조물)
      const [l, r] = [Math.min(b[0], b[2]), Math.max(b[0], b[2])], [t, u] = [Math.min(b[1], b[3]), Math.max(b[1], b[3])];
      wireDwgKeep(q, list.map(a => { const x = X(a.x0 + a.len / 2), y = Y(a.y); return x >= l && x <= r && y >= t && y <= u ? 1 : 0; }));
      return;
    }
    let best = -1, near = 12;   // 누른 자리에서 가장 가까운 구조물의 덩어리를 넣고 뺀다
    list.forEach((a, i) => {
      const d = Math.hypot(Math.max(0, X(a.x0) - b[0], b[0] - X(a.x0 + a.len)), Math.max(0, Y(a.y + a.depth / 2) - b[1], b[1] - Y(a.y - a.depth / 2)));
      if (d < near) { near = d; best = i; }
    });
    if (best < 0) { wireDwgPaint(q); return; }
    const g = q.base.group[best], on = now(best) ? 0 : 1;
    wireDwgKeep(q, list.map((a, i) => (q.base.group[i] === g ? on : now(i))));
  });
  wireDwgPaint(q);
}
function wireDwgPaint(q) {
  const { cv, cw, ch, s, X, Y } = q.view, dpr = window.devicePixelRatio || 1, g = cv.getContext('2d');
  const cs = getComputedStyle(document.documentElement), color = (k, d) => cs.getPropertyValue(k).trim() || d;
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.strokeStyle = color('--ink-3', '#8a929c'); g.lineWidth = 0.7; g.globalAlpha = 0.6;
  g.beginPath();
  q.base.lines.forEach(p => { for (let i = 0; i < p.length; i += 2) g[i ? 'lineTo' : 'moveTo'](X(p[i]), Y(p[i + 1])); });
  g.stroke(); g.globalAlpha = 1;
  [[0, color('--line-2', '#b9c1ca')], [1, color('--accent', '#1d55c4')]].forEach(([on, c]) => {
    g.fillStyle = c;
    q.base.list.forEach((a, i) => { if ((q.keep ? q.keep[i] : 1) === on) g.fillRect(X(a.x0), Y(a.y + a.depth / 2), Math.max(0.7, a.len * s), Math.max(0.7, a.depth * s)); });
  });
  if (q.band) {
    const b = q.band;
    g.strokeStyle = color('--accent', '#1d55c4'); g.lineWidth = 1.2; g.setLineDash([5, 4]);
    g.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); g.setLineDash([]);
  }
}
/* 실행 취소(Ctrl+Z) 이력: 도면 배치는 크므로 이력에는 이름표만 넣고 본문은 여기 들고 있는다 */
const DwgKept = new Map();
function wireDwgMark(o) {
  const dr = wireDrawing();
  if (dr) { DwgKept.set(dr.key, dr); o.dwgKey = dr.key; }
  return o;
}
function wireDwgRestore(o) {
  const w = Object.assign({ state: null }, S.P.wiring), dr = o.dwgKey ? DwgKept.get(o.dwgKey) : null;
  delete o.dwgKey;
  if (dr) w.drawing = dr; else delete w.drawing;
  return w;
}
/* 배선 계획에 쓰기 · 빼기. 되돌리면 함께 바꾼 설비용량·연계 전압·직렬 수와 배선안들(수배전반 수 등)도 그때 것으로 되돌린다 */
function wireDwgBack(was) {
  if (!S.P || S.P.id !== was.pid) return;
  const w = S.P.wiring || (S.P.wiring = { state: null });
  if (was.drawing) w.drawing = was.drawing; else delete w.drawing;
  S.P.design.dcMWp = was.dcMWp; S.P.design.modPerStr = was.modPerStr; S.P.design.gridKV = was.gridKV;
  w.state = was.state;
  Wire.noSync = '';
  if (Wire.frame && Wire.projId === S.P.id) wireLoad(S.tab !== 'wiring');   // 배선 계획을 그때의 배선안들로 다시 연다
  recompute(); touch(); render();
}
function wireDwgWas() {
  const d = S.P.design;
  return { pid: S.P.id, drawing: wireDrawing(), dcMWp: d.dcMWp, modPerStr: d.modPerStr, gridKV: d.gridKV, state: S.P.wiring ? clone(S.P.wiring.state) : null };
}
function wireDwgUse(plan, info, o) {
  const d = S.P.design, was = wireDwgWas();
  if (!S.P.wiring) S.P.wiring = { state: null };
  S.P.wiring.drawing = { key: plan.key, name: plan.name, at: Date.now(), modules: info.modules, one: 1, plan };
  if (o.cap) d.dcMWp = o.cap;
  if (o.kv) d.gridKV = o.kv;
  if (o.per) d.modPerStr = o.per;
  Wire.noSync = ''; Wire.refit = true;   // 쓰던 도면을 다시 넣어도 수배전반 수를 새로 잡게 한다
  recompute(); touch(); render();
  toast(`도면 배치(구조물 ${fmt(info.tables)}개)를 배선 계획에 넣었습니다`, '되돌리기', () => wireDwgBack(was));
}
function wireDwgOff() {
  if (!wireDrawing()) return;
  const was = wireDwgWas();
  delete S.P.wiring.drawing;
  Wire.noSync = '';
  recompute(); touch(); render();
  toast('도면 배치를 뺐습니다. 배선 계획은 자동 배치로 계산합니다', '되돌리기', () => wireDwgBack(was));
}

/* ── 화면: 위 띠 아랫줄의 도면 단추, 용량이 도면과 다를 때의 알림 ── */
function wireDwgHtml() {
  const dr = wireDrawing();
  if (!dr) return '<button type="button" class="btn ghost sm" data-act="wireDwg" id="wireDwg" title="모듈이 그려진 배치도(DWG · DXF)를 읽어, 구조물을 도면 자리 그대로 놓고 배선을 계산합니다">도면 가져오기…</button>';
  return `<span class="wire-dwg" id="wireDwg" title="구조물을 이 도면의 자리 그대로 놓고 계산합니다 · ${esc(dr.name)}${dr.at ? ' · ' + esc(wireWhen(dr.at)) + ' 가져옴' : ''}"><span class="wire-dwg-n">도면 · ${esc(dr.name)}</span><button type="button" class="link-btn" data-act="wireDwg">바꾸기</button><button type="button" class="link-btn" data-act="wireDwgOff">빼기</button></span>`;
}
/* 1.9.5 까지는 같은 어레이를 또 그린 부분도 모두 넣었다. 그렇게 넣어 둔 도면은 배선 계획 탭을 열 때 한 번 살펴, 또 그린 부분이 있으면 알린다 */
const DwgOnce = new Map();   // 도면 이름표 → 또 그린 부분 { places, modules } 또는 null
function wireDwgLook() {
  const dr = wireDrawing();
  if (!dr || dr.one) return null;
  if (!DwgOnce.has(dr.key)) {
    DwgOnce.set(dr.key, null);
    loadScript(LIBS.dwg).then(() => {
      const o = window.PVDwg.saved(dr.plan).base.once;
      if (o && o.sure) { DwgOnce.set(dr.key, o); wireRefreshPanel(); }
    }).catch(() => { /* 도면 읽기 묶음이 없는 화면(웹 파일)에서는 살피지 않는다 */ });
  }
  return DwgOnce.get(dr.key);
}
function wireDwgAgain() {
  const dr = wireDrawing();
  if (dr) wireDwgConfirm(window.PVDwg.saved(dr.plan), '도면 배치에서 쓸 부분 고르기');
}
function wireDwgAlert(x) {
  const dw = x && x.site && x.site.drawing, V = S.R.V, perStr = Math.max(1, Math.round(pos(S.P.design.modPerStr, 26))), once = wireDwgLook();
  if (once) return `<p class="wire-alert" role="alert">이 도면 배치에 같은 어레이를 또 그린 부분 ${fmt(once.places)}곳이 들어 있습니다(모듈 ${fmt(wireDrawing().plan.modules)}장 · 한 벌이면 ${fmt(once.modules)}장). <button type="button" class="link-btn" data-act="wireDwgAgain">한 벌만 쓰기</button></p>`;
  if (!dw || !(+dw.modules > 0) || Math.abs(+dw.modules - V.modules) <= Math.max(0.01 * Math.max(+dw.modules, V.modules), 2 * perStr)) return '';
  const mw = n => fmtFixed(n * pos(S.P.design.modW, 640) / 1e6, 2);
  return `<p class="wire-alert" role="alert">도면의 모듈은 ${fmt(+dw.modules)}장(${mw(+dw.modules)} MWp)인데 설계 조건의 설비용량으로는 ${fmt(V.modules)}장(${mw(V.modules)} MWp)입니다. 반영하면 케이블·트렌치는 도면 크기로, 나머지 물량은 설비용량으로 잡힙니다. 설비용량을 맞추세요.</p>`;
}
