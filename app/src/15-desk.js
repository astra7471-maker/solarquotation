/* ───────────── 데스크톱: 금속 시세 · 업데이트 · 서버 연결 ───────────── */

/* 금속 시세: 저장해 둔 추가분을 합치고, 하루 한 번 FRED에서 새 달을 가져옴 */
async function metalsInit() {
  if (!(DESK && DESK.metals)) return;
  let c = null;
  try { c = await DESK.metals.load(); } catch (e) { c = null; }
  if (c && c.added) metalMerge(c.added, monthNow());
  const tried = c && c.tried ? Date.parse(c.tried) : 0;
  if (!tried || Date.now() - tried > 24 * 3600e3) metalsFetch(null, false);
}
async function metalsFetch(btn, manual) {
  if (!(DESK && DESK.metals)) return;
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '가져오는 중…'; }
  let msg = '';
  try {
    const r = await DESK.metals.fetch();
    if (r && r.ok) {
      const m = metalMerge(r.got, monthNow());
      msg = m.err ? '새 시세가 기존 값과 맞지 않아 그대로 둡니다 · ' + m.err : m.n ? `새 시세 ${m.n}개를 더했습니다 · 구리 ${metalNewest('cu')} · 환율 ${metalNewest('fx')}` : `이미 최신입니다 · 구리 ${metalNewest('cu')} · 환율 ${metalNewest('fx')}`;
    } else msg = '시세를 가져오지 못했습니다 · ' + ((r && r.error) || '연결 실패');
    await DESK.metals.save({ tried: new Date().toISOString(), added: Metals.added });
  } catch (e) { msg = '시세를 가져오지 못했습니다 · ' + ((e && e.message) || e); }
  if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = old; }
  if (manual) toast(msg);
  if (S.tab === 'elec') renderPanel();
}

$('#pvUpdate').onclick = () => { if (DESK && DESK.update) openUpdateDialog(null); else toast(`PV 원가견적기 ${PV_RELEASE}`); };
/* 업데이트 */
function showUpdateBanner(info) {
  if (!info || !info.available) return;
  const btn = $('#pvUpdate'); btn.classList.add('hasRelease'); btn.title = '새 버전 ' + info.latest;
  let b = $('#updBanner');
  if (!b) { b = document.createElement('div'); b.id = 'updBanner'; b.className = 'upd-banner'; b.setAttribute('role', 'status'); $('.topbar').appendChild(b); }
  b.innerHTML = `<span>새 버전 <b>${esc(info.latest)}</b>이 있습니다 (현재 ${esc(info.current)})</span>
    <button type="button" class="btn sm primary" data-upd="open">업데이트</button><button type="button" class="btn sm ghost" data-upd="later">나중에</button>`;
}
function openUpdateDialog(info) {
  openDialog(`<h3>업데이트</h3><div id="updBody"><p class="muted">확인 중…</p></div>
    <div class="actions" id="updActs"><button type="button" class="btn" data-upd="server">서버 설정</button><span style="flex:1"></span><button type="button" class="btn" data-upd="close">닫기</button></div>`, async dlg => {
    const body = $('#updBody', dlg), acts = $('#updActs', dlg);
    const show = r => {
      if (!r || r.error) { body.innerHTML = `<div class="banner">업데이트 서버에 연결하지 못했습니다<br><span class="small">${esc((r && r.error) || '')}</span></div>`; return; }
      if (!r.available) { body.innerHTML = `<p>최신 버전입니다 · <b>${esc(r.current)}</b></p>`; return; }
      body.innerHTML = `<p>새 버전 <b>${esc(r.latest)}</b> (현재 ${esc(r.current)})${r.size ? ' · ' + fmt(r.size / 1048576, 1) + 'MB' : ''}${r.date ? ' · ' + esc(String(r.date).slice(0, 10)) : ''}</p>
        ${r.notes && r.notes.length ? '<ul class="upd-notes">' + r.notes.map(n => `<li>${esc(n)}</li>`).join('') + '</ul>' : ''}
        <p class="small muted">설치하는 동안 프로그램이 닫혔다가 다시 열립니다. 작업 중인 견적은 먼저 저장됩니다.</p>
        <div class="upd-prog" hidden><div class="bar"><i style="width:0%"></i></div><span class="small muted" id="updPct"></span></div>`;
      if (!$('[data-upd="install"]', acts)) acts.insertAdjacentHTML('beforeend', '<button type="button" class="btn primary" data-upd="install">지금 설치</button>');
    };
    if (info) show(info); else show(await DESK.update.check().catch(e => ({ error: e.message })));
  });
}
async function installUpdate(btn) {
  btn.disabled = true; btn.textContent = '받는 중…';
  const prog = $('.upd-prog'); if (prog) prog.hidden = false;
  try { clearTimeout(Store.timer); await Store.flush(S.P); } catch (e) { /* 계속 */ }
  const r = await DESK.update.install().catch(e => ({ error: e.message }));
  if (r && r.installing) { btn.textContent = '설치 중…'; return; }
  if (r && r.verified) { btn.textContent = '검증 완료'; return; }
  btn.disabled = false; btn.textContent = '다시 시도';
  toast('업데이트하지 못했습니다 · ' + ((r && r.error) || ''));
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-upd]'); if (!b) return;
  const act = b.dataset.upd;
  if (act === 'later') { const x = $('#updBanner'); if (x) x.remove(); }
  else if (act === 'open') openUpdateDialog(null);
  else if (act === 'close') closeDialog();
  else if (act === 'server') openServerDialog();
  else if (act === 'install') installUpdate(b);
});

/* 서버(srv4) 연결 설정 */
async function openServerDialog() {
  const c = await DESK.server.get().catch(() => ({ host: 'srv4', betelDir: '~/.deneb/betelgeuse', updateDir: '~/pv-estimator/updates' }));
  openDialog(`<h3>서버 연결 (SSH)</h3>
    <p class="small muted" style="margin:0 0 10px">이 PC의 SSH 설정(키·~/.ssh/config)으로 접속해 읽기만 합니다.</p>
    <div class="grid" style="gap:10px">
      <div class="field"><label for="svHost">서버</label><input class="inp" id="svHost" value="${esc(c.host)}" autocomplete="off" spellcheck="false"></div>
      <div class="field"><label for="svBetel">베텔게우스 폴더</label><input class="inp" id="svBetel" value="${esc(c.betelDir)}" autocomplete="off" spellcheck="false"></div>
      <div class="field"><label for="svUpd">업데이트 폴더</label><input class="inp" id="svUpd" value="${esc(c.updateDir)}" autocomplete="off" spellcheck="false"></div>
    </div>
    <p class="small" id="svMsg" style="min-height:18px;margin:10px 0 0"></p>
    <div class="actions"><button type="button" class="btn" data-sv="test">연결 시험</button><span style="flex:1"></span><button type="button" class="btn" data-sv="close">닫기</button><button type="button" class="btn primary" data-sv="save">저장</button></div>`, dlg => {
    const msg = $('#svMsg', dlg);
    const vals = () => ({ host: $('#svHost', dlg).value.trim(), betelDir: $('#svBetel', dlg).value.trim(), updateDir: $('#svUpd', dlg).value.trim() });
    dlg.addEventListener('click', async e => {
      const b = e.target.closest('[data-sv]'); if (!b) return;
      if (b.dataset.sv === 'close') { closeDialog(); return; }
      const r = await DESK.server.set(vals());
      if (r && r.error) { msg.textContent = r.error; msg.style.color = 'var(--bad)'; return; }
      if (b.dataset.sv === 'save') { closeDialog(); toast('서버 설정을 저장했습니다'); return; }
      msg.textContent = '접속 중…'; msg.style.color = 'var(--ink-3)';
      const t = await DESK.server.test().catch(er => ({ error: er.message }));
      if (t && t.ok) { msg.textContent = '연결됨 · ' + (t.name || ''); msg.style.color = 'var(--good)'; }
      else { msg.textContent = '연결 실패 · ' + ((t && t.error) || ''); msg.style.color = 'var(--bad)'; }
    });
  });
}

/* 메뉴·시작 */
function deskInit() {
  if (!DESK) return;
  if (DESK.onMenu) DESK.onMenu(what => {
    if (what === 'undo' || what === 'redo') {
      const t = document.activeElement;
      if (t && t.matches && t.matches('input,textarea') && !isBoundInput(t)) document.execCommand(what);
      else histStep(what === 'undo' ? -1 : 1);
    } else if (what === 'checkUpdate') openUpdateDialog(null);
    else if (what === 'server') openServerDialog();
  });
  if (DESK.update) {
    DESK.update.onAvailable(showUpdateBanner);
    DESK.update.onProgress(p => {
      const bar = $('.upd-prog .bar i'), pct = $('#updPct');
      const v = p.size ? Math.min(100, p.got / p.size * 100) : 0;
      if (bar) bar.style.width = v.toFixed(1) + '%';
      if (pct) pct.textContent = p.size ? fmt(v, 0) + '% · ' + fmt(p.got / 1048576, 1) + ' / ' + fmt(p.size / 1048576, 1) + 'MB' : fmt(p.got / 1048576, 1) + 'MB';
    });
  }
  pvExchange?.boot();
  metalsInit();
  if (DESK.betel) betelLoad().then(() => {
    if (Betel.data) { if (S.tab === 'boq' || S.tab === 'lib' || S.tab === 'elec') renderPanel(); else paint(); }
    const age = Betel.data && Betel.data.at ? Date.now() - Date.parse(Betel.data.at) : Infinity;
    if (!(age < 24 * 3600e3)) setTimeout(() => betelSync(null, true), 4000);   // 하루 1회 조용히 갱신
  });
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act="metalsFetch"],[data-act="checkUpdate"],[data-act="serverSettings"]'); if (!a) return;
  if (a.dataset.act === 'metalsFetch') metalsFetch(a, true);
  else if (a.dataset.act === 'checkUpdate') openUpdateDialog(null);
  else openServerDialog();
});
