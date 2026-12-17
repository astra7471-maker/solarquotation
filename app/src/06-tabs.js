/* ───────────── 기본값 · 기준단가 ───────────── */
const FACTORY_ITEMS = defaultItems();
function factoryTemplate() {
  const p = newProject();
  return templateFromProject(p);
}
function templateFromProject(P) {
  return clone({
    v: 1, layoutV: P.layoutV || 2, cats: P.cats, boqTabs: P.boqTabs, items: wireFreeItems(P.items).map(it => Object.assign({}, it, { q: null })), design: Object.assign({}, P.design, { wire: undefined, wireOld33: undefined }), fx: P.fx, risk: P.risk,
    pricing: Object.assign({}, P.pricing, { discount: 0 }), quote: QUOTE_KEYS.reduce((o, k) => { o[k] = P.quote[k]; return o; }, {}),
  });
}
const KEEP_DESIGN = ['dcMWp', 'gridKV', 'lineKm', 'lineType', 'months', 'plantBy', 'plantSizes', 'unitMW', 'invPer', 'invAll'];
function applyTemplate(P, T) {
  const keep = {}; KEEP_DESIGN.forEach(k => { keep[k] = P.design[k]; });
  if (T.cats && T.cats.length) P.cats = clone(T.cats);
  if (Array.isArray(T.boqTabs)) P.boqTabs = clone(T.boqTabs);
  if (T.items) P.items = clone(T.items).map(it => Object.assign(it, { q: null }));
  P.design = Object.assign(clone(DEFAULT_DESIGN), clone(T.design || {}), keep);
  if (T.fx) P.fx = clone(T.fx);
  if (T.risk) P.risk = clone(T.risk);
  P.pricing = Object.assign(clone(DEFAULT_PRICING), clone(T.pricing || {}), { discount: 0 });
  if (T.quote) QUOTE_KEYS.forEach(k => { if (T.quote[k] !== undefined) P.quote[k] = T.quote[k]; });
  return normalizeProject(P);
}
function libItems() { return (S.cfg.template && S.cfg.template.items) || FACTORY_ITEMS; }
function libItem(id) { return libItems().find(x => x.id === id) || null; }
function libCats() { return (S.cfg.template && S.cfg.template.cats && S.cfg.template.cats.length) ? S.cfg.template.cats : DEFAULT_CATS; }
function ensureTemplate() { if (!S.cfg.template) S.cfg.template = factoryTemplate(); return S.cfg.template; }
let cfgTimer = null;
function saveCfgSoon() { clearTimeout(cfgTimer); cfgTimer = setTimeout(() => Store.saveCfg(S.cfg), 600); if (typeof histMark === 'function') histMark('l'); }
function baseDiff(it) {
  const b = libItem(it.id);
  if (!b) return null;
  return Math.abs((+b.p || 0) - (+it.p || 0)) > 1e-9 ? b : null;
}
function priceText(p) { return fmtUnitPrice(+p || 0) + '원'; }

/* 이름에 마우스를 올리면 보이는 설명 */
const ADV_TIPS = {
  tilt: '정남향 고정식 기준',
  gcr: '모듈 면적 ÷ 어레이가 차지하는 땅 (도로 · 이격 제외)',
  lat: '서울 37.6 · 대전 36.4 · 광주 35.2 · 부산 35.2 · 제주 33.5',
  areaExtra: '어레이 밖의 땅(도로 · 이격 · 변전소 · 침사지) ÷ 어레이가 차지하는 땅',
  roadPerMW: '배선안을 반영하면 배치의 도로 길이로 예측한 값 사용 · 이 값은 배수로 비율에만 사용',
  drainPerMW: '배선안을 반영하면 내부도로 길이 × 배수로 ÷ 내부도로',
  fenceFactor: '부지 둘레 ÷ 같은 면적 정사각형의 둘레 · 배선안을 반영하면 배치의 둘레 사용',
  modVmp: '0 = 출력 ÷ Imp · 둘 다 0 이면 어림',
  modImp: '0 = 출력 ÷ Vmp · 둘 다 0 이면 어림',
  modIsc: '0 = Imp 에 비례해 어림',
  invKva: '저압 케이블 전류에 사용 · 0 = 정격 × 1.1',
  invVac: '0 = 800 V',
};
/* 칸 아래에 보이는 계산값 */
const ADV_NOTES = { shadeHr: 'shadeNote', areaExtra: 'areaNote', roadPerMW: 'roadNote', drainPerMW: 'drainNote', fenceFactor: 'fenceNote', modIsc: 'modElecNote', invVac: 'invElecNote' };
const advNote = k => ADV_NOTES[k] ? `<span data-out="k:${ADV_NOTES[k]}"></span>` : '';
/* 설계 용량: 인버터 정격 합계는 출력 제한을 적용한 연계 용량과 다르다 */
function plantCapacity(V) {
  const ac = V.inverters * V.invKW;
  return `<dl class="capacity" aria-label="설계 용량">
    <div><dt>설계 DC</dt><dd>${fmt(V.dcMWp, 5)} MWp</dd></div>
    <div title="인버터 정격 합계"><dt>인버터 AC</dt><dd>${fmt(ac / 1000, 3)} MW <small>${fmt(V.inverters)}대</small></dd></div>
    <div><dt>DC / AC</dt><dd>${ac > 0 ? fmtFixed(V.dcKW / ac, 3) : '–'}</dd></div>
  </dl>`;
}
/* 단위 발전소로 나눈 단지: 발전소 하나가 어떻게 잡혔는지 */
function plantNote(V) {
  if (!V.plants) return '';
  const head = `${fmt(V.plants)}개 × ${fmt(V.unitKW, 0)} kW · 스트링 ${fmt(V.strPerPlant)}`;
  if (V.invOver) return head + ` · 인버터 ${fmt(V.invKW)} kW > 발전소 ${fmt(V.unitKW, 0)} kW`;
  return head + ` · 인버터 ${fmt(V.invPerPlant)}대 ${fmt(V.invPerPlant * V.invKW)} kW${V.invSet ? ' (직접)' : ''} · 수배전반 ${fmtFixed(V.stationMVA, 1)} MVA`;
}
/* 인버터 대수: 자동인지 직접 정했는지 */
function invNote(V) {
  const per = V.plants ? '발전소마다 ' : '';
  return V.invSet ? '직접 입력 · 자동 '+per+fmt(V.invAuto)+'대' : '';
}
/* 배선안을 반영한 동안의 토목 물량(배치로 예측한 값) */
function civilNote(V, kind) {
  if (!V.civilPlan) return '';
  return `배선안 ${fmtFixed((kind === 'road' ? V.roadM : kind === 'drain' ? V.drainM : V.fenceM) / 1000, 2)} km${V.parcelPlan ? ' · 필지 배치' : ''}`;
}
/* 나눈 단지에 필요한 항목(발전소마다 1식 드는 수배전반)이 원가 내역에 없으면 넣는다 */
function ensurePlantItems(P) {
  if (P.items.some(it => /\bplants\b/.test(String(it.f || '')))) return false;
  const raw = defaultItems().find(it => it.id === 'A6'); if (!raw) return false;
  const it = Object.assign({}, raw, { id: P.items.some(x => x.id === 'A6') ? uid('u') : 'A6', cat: P.cats.some(c => c.id === raw.cat) ? raw.cat : P.cats[0].id });
  const at = P.items.findIndex(x => /\bstationKVA\b/.test(String(x.f || '')));
  if (at >= 0) P.items.splice(at + 1, 0, it); else P.items.push(it);
  return true;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-seg="design.plantBy"]'); if (!b || !S.P) return;
  // (05-core 의 처리기가 값을 먼저 바꿔 둔다)
  if (S.P.design.plantBy === 'unit' && ensurePlantItems(S.P)) { recompute(); touch(); render(); toast('원가 내역에 ‘단위 발전소 수배전반’ 항목을 넣었습니다 (발전소마다 1식)'); }
});
function shadeSpan(hr) {
  const hm = h => { const m = Math.round(h * 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  return hr > 0 ? hm(12 - hr / 2) + '~' + hm(12 + hr / 2) : '12:00';
}
function shadeNote(d) { const t = tiltSpec(d); return t.hr > 0 ? `정오 앞뒤 ${fmt(t.hr / 2, 2)}시간 (${shadeSpan(t.hr)}, 태양시)` : '정오 기준'; }
function gcrNote(d, V) {
  const t = tiltSpec(d), s = sunAtSolstice(t.lat, t.hr / 2);
  if (!(s.alt > 0.5)) return '태양 고도 부족 · 시간 축소 필요';
  const slant = 2 * pos(d.modL, 2.382) + 0.02;
  return `동지 ${shadeSpan(t.hr).split('~')[0]} 태양 고도 ${fmt(s.alt, 1)}° 기준 · 행 간격 ${fmt(slant / V.gcr, 2)} m (2단 세로배열)`;
}
function areaNote(V) {
  return V.areaPlan > V.areaCalc * 1.0005 ? `배선안 부지 ${fmtFixed(V.areaPlan / 1e4, 1)} ha 적용 (비율 계산 ${fmtFixed(V.areaCalc / 1e4, 1)} ha)` : '';
}
// 상세 설계변수를 펼쳐 둔 상태는 화면을 다시 그려도 유지한다
document.addEventListener('toggle', e => { if (e.target && e.target.id === 'advDesign') S.advOpen = e.target.open; }, true);

/* ───────────── ① 설계 조건 ───────────── */
// 발전소마다 용량이 다른 단지: 창에서 다 적은 뒤 한 번에 적용한다(적는 중간값으로 배선안을 다시 계산하지 않게)
function blockEditor(){
  const P=S.P,d=P.design;
  openDialog(`<h3>발전소별 용량　<small>목표 ${fmt(d.dcMWp,5)} MWp</small></h3>
    <textarea class="inp" id="plantSizes" rows="2" spellcheck="false" aria-label="발전소별 목표 DC 용량 MWp" placeholder="10 + 20 + 30 + 40　(MWp)" title="숫자 사이에 공백, 쉼표, + 또는 줄바꿈 · Excel 한 열 붙여넣기">${esc((Array.isArray(d.plantSizes)?d.plantSizes:[]).join(' + '))}</textarea>
    <div id="blockList"></div><div class="actions"><button type="button" class="btn" id="blockCancel">취소</button>
    <button type="button" class="btn primary" id="blockUse">적용</button></div>`,dlg=>{
    dlg.classList.add('blockDlg');
    const entry=$('#plantSizes',dlg),out=$('#blockList',dlg),use=$('#blockUse',dlg);
    let next;
    const preview=()=>{
      next=null;use.disabled=true;use.textContent='적용';
      const s=entry.value.trim().replace(/(?:MWp?|메가)(?=\s|[+，,;]|$)/gi,'').trim();
      const raw=s.replace(/\s*[,，;+]\s*/g,' ').split(/\s+/);
      const sizes=raw.map(Number);
      const total=+sizes.reduce((a,b)=>a+b,0).toFixed(6);
      if(!s){out.textContent='';return;}
      if(raw.some(v=>! /^(?:\d+(?:\.\d{1,6})?|\.\d{1,6})$/.test(v))||/[,，;+]\s*[,，;+]/.test(s)||sizes.some(v=>!(v>0))){
        out.textContent='각 발전소의 양수 용량을 입력하세요.';return;
      }
      if(total<.5||total>500){out.textContent='합계 0.5~500 MWp';return;}
      const data={...d,plantBy:'custom',plantSizes:sizes,dcMWp:total};
      const parts=plantBlocks(data),problem=blockIssue(data,parts);
      if(problem){out.textContent=problem;return;}
      const v=derive(data),wp=pos(d.modW,640)*Math.round(pos(d.modPerStr,26));
      out.innerHTML=`<table class="plantTable"><thead><tr><th>발전소</th><th>목표 MWp</th><th>설계 MWp</th><th>스트링</th><th>인버터</th><th>수배전반</th></tr></thead>
      <tbody>${parts.map((b,i)=>`<tr><td>${String(i + 1).padStart(2, '0')}</td><td>${fmt(b.mw,6)}</td><td>${fmt(b.strings*wp/1e6,6)}</td><td>${fmt(b.strings)}</td><td>${fmt(b.inv)}</td><td>${fmt(b.stations)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th>합계</th><th>${fmt(total,6)}</th><th>${fmt(v.dcMWp,6)}</th><th>${fmt(v.strings)}</th><th>${v.inverters}</th><th>${v.stations}</th></tr></tfoot></table>
      ${v.invOver?'<p class="warn">인버터 정격이 설계 DC보다 큰 발전소 있음</p>':''}`;
      if(Math.abs(total-d.dcMWp)>1e-7)use.textContent=`목표 ${fmt(total,6)} MWp로 변경·적용`;
      next={plantBy:'custom',plantSizes:sizes,dcMWp:total};use.disabled=false;
    };
    $('#blockCancel',dlg).onclick=closeDialog;
    entry.oninput=preview;
    entry.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();use.click();}};
    use.onclick=()=>{
      if(!next||S.P!==P)return;
      Object.assign(d,next);ensurePlantItems(P);closeDialog();recompute();touch();render();
    };
    preview();entry.select();
  });
}
function plantSummary(d){
  const blocks=plantBlocks(d),problem=blockIssue(d,blocks);
  const text=problem||d.plantSizes.join(' + ')+' MWp';
  return `<button type="button" class="btn blockSummary" data-blocks title="${esc(text)}">${esc(text)}　편집</button>`;
}
document.addEventListener('click',e=>{if(e.target.closest('[data-blocks]'))blockEditor();});

function renderDesign() {
  const d = S.P.design, isHV = d.gridKV !== '22.9';
  const QT = [
    ['unit','custom'].includes(d.plantBy) ? ['발전소', 'v:plants', '개'] : null,
    ['모듈', 'v:modules', '장'], ['스트링', 'v:strings', '개'], ['인버터', 'v:inverters', '대'], ['MV 스테이션', 'v:stations', '기'],
    ['구조물 테이블', 'v:tables', '개'], ['파일 기초', 'v:piles', '본'],
    isHV ? ['주변압기', 'k:mpt', 'MVA'] : ['22.9kV 전용선로', 'v:circuits', '회선'],
    isHV ? ['GIS', 'v:gisBays', 'bay'] : null,
    ['22.9kV 배전반', 'v:mvPanels', '면'],
    ['부지면적', 'v:areaPy', '평', 'v:areaM2', '㎡'], ['울타리', 'vk:fenceM:2', 'km'], ['내부도로', 'vk:roadM:1', 'km'],
    ['토공량', 'vk:earthM3:1:10000', '만 ㎥'], ['수입 컨테이너', 'v:containers', 'FEU'], ['현장 관리 인력', 'v:staff', '명'],
  ].filter(Boolean);
  const adv = ADV_FIELDS.map(([g, list]) => {
    const fs = list.filter(f => !f[4] || f[4](d)).map(([k, label, unit]) => {
      // 지면피복률: 직접 넣거나, 모듈 경사각에서 계산한다(계산한 값은 보여 주기만 한다)
      if (k === 'gcrBy') return field(label, seg('design.gcrBy', [['manual', '직접 입력'], ['tilt', '경사각으로 계산']]));
      if (k === 'gcrOut') return field(label, '<div class="unit-wrap ro"><span class="inp num" data-out="k:gcr"></span></div>', '<span data-out="k:gcrNote"></span>');
      const dec = ['gcr', 'areaExtra', 'pf', 'slopeRatio', 'mvKmPerMW', 'modL', 'modWd', 'earthDepth', 'fenceFactor'].includes(k) ? 3 : 2;
      const hint = unit === '평' ? '<span data-out="vk:' + k.replace(/Py$/, 'M2') + ':0:1"></span>㎡' : advNote(k);
      return field(label, unit ? unitInp('design.' + k, unit, dec) : numInp('design.' + k, dec), hint, ADV_TIPS[k]);
    }).join('');
    return `<div class="section-title">${esc(g)}</div><div class="fields">${fs}</div>`;
  }).join('');
  return `
  <div class="grid cols-2 plantSetup">
    <div class="card"><h3>발전소</h3><div class="fields">
      ${equipField('mod')}${equipField('inv')}
      ${field('목표 DC 용량', d.plantBy==='custom'?plantSummary(d):unitInp('design.dcMWp', 'MWp', 5))}
      ${field('모듈 출력', unitInp('design.modW', 'Wp', 0))}
      ${field('공사기간', unitInp('design.months', '개월', 1))}
      ${field('인버터', seg('design.inv', [['string', '스트링'], ['central', '센트럴']]))}
      ${field('발전소 구성', seg('design.plantBy', [['one', '한 발전소'], ['unit', '단위별 분할'], ['custom', '개별 분할']]))}
      ${d.plantBy === 'unit' ? field('단위 발전소 용량', unitInp('design.unitMW', 'MW', 2), '<span data-out="k:plantNote"></span>') : ''}
      ${field('스트링당 모듈', unitInp('design.modPerStr', '장', 0))}
      ${d.plantBy === 'custom' ? field('인버터 대수', '<span class="blockCount" title="발전소별 설계 DC 용량 기준 자동 산정"><span data-out="v:inverters"></span>대 · 발전소별 자동</span>') : field(d.plantBy === 'unit' ? '발전소당 인버터 대수' : '인버터 대수', unitInp(d.plantBy === 'unit' ? 'design.invPer' : 'design.invAll', '대', 0, 'data-auto-count title="비우면 자동 산정"'), '<span title="0은 모듈 용량을 넘지 않는 최대 대수 · 무효전력 여유는 직접 입력 · 유효전력은 모듈 용량까지" data-out="k:invNote"></span>')}
    </div><div id="plantCapacity"></div></div>
    <div class="card"><h3>계통 연계</h3><div class="fields">
      ${field('연계 전압', seg('design.gridKV', [['22.9', '22.9kV'], ['154', '154kV'], ['345', '345kV']]))}
      ${field('선로', seg('design.lineType', [['oh', '가공'], ['ug', '지중']]))}
      ${field('선로 거리', unitInp('design.lineKm', 'km', 2))}
      ${field('케이블 여장률', unitInp('design.cableSlack', '%', 1, 'title="배선 경로에 더하는 여유 · 단말 처리 별도"'))}
    </div>
    <div class="pv-start">
      <div><h3>배치 도면</h3><span data-out="k:sourcePlan"></span></div>
      <div class="pv-qty"><span data-out="k:targetSummary"></span></div>
      <div><button class="btn primary" type="button" data-tab="wiring">배치도　→</button></div>
    </div></div>
  </div>
  <details class="adv"><summary>설계 수량 · 부지</summary>
  <div class="qgrid">${QT.map(([k, o, u, o2, u2]) => `<div class="q"><div class="k">${esc(k)}</div><div class="v"><span data-out="${o}"></span><small>${esc(u)}</small></div>${o2 ? `<div class="s"><span data-out="${o2}"></span>${esc(u2)}</div>` : ''}</div>`).join('')}</div>
  </details>
  <details class="adv" id="advDesign"${S.advOpen ? ' open' : ''}><summary>상세 설계변수</summary><div class="adv-body">
    ${adv}
    <div style="margin-top:14px"><button class="btn sm" type="button" data-act="resetAdv">기본값으로</button></div>
  </div></details>`;
}

/* ───────────── ② 원가 내역 ───────────── */
function isZeroItem(it) {
  const r = S.R.rows[it.id];
  return !!r && !r.qty && (it.q == null || it.q === '') && String(it.f).trim() !== '0' && !r.err;
}
function boqRow(it) {
  const r = S.R.rows[it.id];
  const auto = it.q == null || it.q === '';
  return `<tr class="${it.on ? '' : 'off'} ${auto ? '' : 'manual'} ${r.qty ? '' : 'zero'}" data-row="${it.id}">
    <td class="c-chk"><span class="drag" draggable="true" data-drag="${it.id}" tabindex="0" title="끌어서 순서 변경 (↑↓ 키도 가능)" aria-label="${esc(it.name)} 순서 변경">⠿</span><input type="checkbox" data-item="${it.id}" data-field="on" ${it.on ? 'checked' : ''} aria-label="${esc(it.name)} 포함"></td>
    <td class="w-name"><input class="cell" data-item="${it.id}" data-field="name" data-type="text" value="${esc(it.name)}" aria-label="품명"></td>
    <td class="w-spec">${(it.cable || it.acc) ? `<input class="cell" value="${esc(it.spec)}" readonly title="전선 물량 · 단가 탭에서 수정" aria-label="규격">` : `<input class="cell" data-item="${it.id}" data-field="spec" data-type="text" value="${esc(it.spec)}" aria-label="규격">`}</td>
    <td class="w-unit"><input class="cell" data-item="${it.id}" data-field="unit" data-type="text" value="${esc(it.unit)}" aria-label="단위"></td>
    <td class="w-qty"><div class="qty-cell"><input class="cell num" inputmode="decimal" data-item="${it.id}" data-field="q" data-type="num" value="${esc(fmtQty(r.qty))}" aria-label="수량"><button type="button" class="icon-btn reset" data-act="autoQty" data-id="${it.id}" title="자동 수량" aria-label="자동 수량으로">↺</button></div><div class="err-text" data-err-for="${it.id}" hidden></div>${it.unit === '평' ? `<div class="basis" style="text-align:right;padding-right:26px" data-out="row:${it.id}:m2"></div>` : ''}</td>
    <td class="w-price"><input class="cell num" inputmode="decimal" data-item="${it.id}" data-field="p" data-type="num" value="${esc(fmtUnitPrice(it.p))}" aria-label="단가"><div class="basis base-ind" data-base-for="${it.id}" hidden></div><div class="basis mkt-ind" data-mkt-for="${it.id}" hidden></div></td>
    <td class="n amt"><span data-out="row:${it.id}:amt"></span></td>
    <td class="n"><span class="small" data-out="row:${it.id}:wp"></span></td>
    <td class="w-vendor"><input class="cell" data-item="${it.id}" data-field="vendor" data-type="text" value="${esc(it.vendor || '')}" aria-label="공급처"></td>
    <td class="row-act"><button type="button" class="icon-btn" data-act="editItem" data-id="${it.id}" title="편집 (산출근거·수량 산식)" aria-label="${esc(it.name)} 편집">✎</button>${DESK && DESK.betel ? `<button type="button" class="icon-btn mkt-btn" data-act="betel" data-id="${it.id}" title="베텔게우스 시세" aria-label="${esc(it.name)} 시세">시세</button>` : ''}<button type="button" class="icon-btn" data-act="delItem" data-id="${it.id}" title="삭제" aria-label="${esc(it.name)} 삭제">✕</button></td>
  </tr>`;
}
/* 하위탭: 'all' 전체, '_none' 미지정, 그 외 사용자 하위탭 */
function boqTabCats(id) {
  const P = S.P, tabs = P.boqTabs || [];
  if (!id || id === 'all') return P.cats.map(c => c.id);
  if (id === '_none') { const used = new Set(); tabs.forEach(t => t.cats.forEach(c => used.add(c))); return P.cats.filter(c => !used.has(c.id)).map(c => c.id); }
  const t = tabs.find(x => x.id === id);
  return t ? P.cats.filter(c => t.cats.includes(c.id)).map(c => c.id) : P.cats.map(c => c.id);
}
function activeBoqTab() {
  const P = S.P, id = P.ui.boqTab, tabs = P.boqTabs || [];
  if (id === 'all') return 'all';
  if (id === '_none') return boqTabCats('_none').length ? '_none' : 'all';
  if (tabs.some(t => t.id === id)) return id;
  return tabs.length ? tabs[0].id : 'all';
}
function renderBoq() {
  const P = S.P, hide = P.ui.hideZero, tab = activeBoqTab(), show = new Set(boqTabCats(tab));
  const zeros = P.items.filter(isZeroItem).length;
  const none = boqTabCats('_none');
  const pills = [['all', '전체']].concat((P.boqTabs || []).map(t => [t.id, t.name || '하위탭'])).concat(none.length ? [['_none', '미지정']] : [])
    .map(([id, name]) => `<button type="button" class="subtab" role="tab" aria-selected="${tab === id}" data-act="boqTab" data-id="${esc(id)}">${esc(name)}<span class="amt" data-out="tab:${esc(id)}:eok"></span></button>`).join('');
  let body = '';
  P.cats.forEach((c, i) => {
    if (!show.has(c.id)) return;
    body += `<tr class="cat" data-cat-row="${esc(c.id)}"><td></td><td colspan="5"><div class="cat-head"><span class="cat-code">${catCode(i)}.</span><input class="cell cat-name" data-catname="${esc(c.id)}" value="${esc(c.name)}" aria-label="공종 이름"><span class="small muted">비중 <span data-out="cat:${esc(c.id)}:share"></span></span></div></td>
      <td class="n"><span class="cat-total" data-out="cat:${esc(c.id)}:cost"></span></td><td class="n"><span class="small" data-out="cat:${esc(c.id)}:wp"></span></td>
      <td colspan="2"><button type="button" class="btn sm ghost" data-act="addItem" data-cat="${esc(c.id)}">＋ 항목</button></td></tr>`;
    P.items.filter(it => it.cat === c.id).forEach(it => { if (!(hide && isZeroItem(it))) body += boqRow(it); });
  });
  if (!body) body = '<tr><td colspan="10" class="muted" style="padding:16px">공종 없음</td></tr>';
  const footLabel = tab === 'all' ? '원가 합계' : (tab === '_none' ? '미지정' : ((P.boqTabs.find(t => t.id === tab) || {}).name || '')) + ' 소계';
  return `
  <div class="subtabs" role="tablist" aria-label="원가 내역 하위탭">${pills}</div>
  <div class="toolbar">
    <label class="check"><input type="checkbox" data-bind="ui.hideZero" data-rerender ${hide ? 'checked' : ''}> 해당 없는 항목 숨기기</label>
    <details class="pvCostTools"><summary>항목 · 단가 관리</summary><div><button type="button" class="btn sm ghost" data-act="manageTabs">하위탭 설정</button>
    <button type="button" class="btn sm" data-act="purgeZero" ${zeros ? '' : 'disabled'}>해당 없는 항목 삭제${zeros ? ' (' + zeros + ')' : ''}</button>
    <button type="button" class="btn sm" data-act="restoreItems">기본 항목 복원</button>
    <button type="button" class="btn sm" data-act="applyBaseAll">기준단가 적용</button>
    <button type="button" class="btn sm" data-act="manageCats">공종 관리</button>
    <button type="button" class="btn sm" data-act="pasteAdd" title="엑셀에서 복사한 표로 항목 추가">붙여넣어 추가</button>
    </div></details>
    <button type="button" class="btn sm" data-act="copyTable" title="이 하위탭 내역을 엑셀용으로 복사">표 복사</button>
    ${DESK && DESK.betel ? '<button type="button" class="btn sm" data-act="betelCheck">시세 점검</button>' : ''}
    <span class="spacer"></span>
    <span class="small muted">원가 합계</span> <b data-out="k:costEok"></b> <span class="small muted">· <span data-out="k:costWp"></span> 원/Wp</span>
  </div>
  <div class="tbl-wrap"><table class="t boq">
    <thead><tr><th></th><th>품명</th><th>규격</th><th>단위</th><th class="n">수량</th><th class="n">단가 (원)</th><th class="n">금액 (원)</th><th class="n">원/Wp</th><th>공급처</th><th></th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr class="total"><td></td><td colspan="5">${esc(footLabel)}</td><td class="n" data-out="tab:${esc(tab)}:cost"></td><td class="n" data-out="tab:${esc(tab)}:wp"></td><td colspan="2"></td></tr></tfoot>
  </table></div>`;
}

/* 항목 삭제 (되돌리기 가능) */
function removeItems(ids, msg) {
  if (!ids.length) return;
  const removed = [];
  S.P.items = S.P.items.filter((it, idx) => { if (ids.includes(it.id)) { removed.push([idx, it]); return false; } return true; });
  recompute(); touch(); renderPanel();
  toast(msg, '되돌리기', () => {
    removed.forEach(([idx, it]) => S.P.items.splice(Math.min(idx, S.P.items.length), 0, it));
    recompute(); touch(); renderPanel();
  });
}
function insertInCat(item) {
  let at = -1; S.P.items.forEach((x, i) => { if (x.cat === item.cat) at = i; });
  if (at < 0) S.P.items.push(item); else S.P.items.splice(at + 1, 0, item);
}
function restoreItems() {
  const have = new Set(S.P.items.map(x => x.id));
  const catIds = new Set(S.P.cats.map(c => c.id));
  const add = libItems().filter(x => !have.has(x.id)).filter(x => { try { return autoQty(x, S.R.V) > 0; } catch (e) { return false; } })
    .map(x => Object.assign(clone(x), { q: null, on: true, cat: catIds.has(x.cat) ? x.cat : S.P.cats[0].id }));
  if (!add.length) { toast('현재 설계조건에 필요한 기본 항목이 모두 있습니다'); return; }
  add.forEach(insertInCat);
  recompute(); touch(); renderPanel();
  const ids = add.map(x => x.id);
  toast(`기본 항목 ${add.length}개를 다시 넣었습니다`, '되돌리기', () => { S.P.items = S.P.items.filter(x => !ids.includes(x.id)); recompute(); touch(); renderPanel(); });
}
function applyBase(items) {
  const prev = [];
  items.forEach(it => { const b = baseDiff(it); if (b) { prev.push([it, it.p, it.vendor]); it.p = b.p; if (b.vendor) it.vendor = b.vendor; } });
  if (!prev.length) { toast('모든 단가가 기준단가와 같습니다'); return; }
  recompute(); touch(); renderPanel();
  toast(`기준단가 ${prev.length}개를 적용했습니다`, '되돌리기', () => { prev.forEach(([it, p, v]) => { it.p = p; it.vendor = v; }); recompute(); touch(); renderPanel(); });
}
function saveItemAsBase(it) {
  const T = ensureTemplate();
  const cats = new Set((T.cats || []).map(c => c.id));
  const copy = Object.assign(clone(it), { q: null, on: true });
  if (!cats.has(copy.cat)) copy.cat = (T.cats && T.cats[0] && T.cats[0].id) || 'A';
  const i = T.items.findIndex(x => x.id === it.id);
  if (i >= 0) T.items[i] = Object.assign(T.items[i], { name: copy.name, spec: copy.spec, unit: copy.unit, f: copy.f, cur: 'KRW', p: copy.p, tag: copy.tag, basis: copy.basis, vendor: copy.vendor || '', bg: copy.bg });
  else T.items.push(copy);
  saveCfgSoon(); paint();
  toast('기준단가로 저장했습니다');
}

/* ── 항목 편집 ── */
const TAG_OPTS = [['', '없음'], ['module', '모듈'], ['power', '전력기기'], ['steel', '구조물·강재'], ['install', '설치 인건비'], ['civil', '토목'], ['grid', '송전·계통']];
function openItemDialog(id) {
  const it = itemById(id); if (!it) return;
  const vars = Object.keys(VAR_INFO).map(k => `<tr><td><code>${k}</code></td><td>${esc(VAR_INFO[k][0])}</td><td class="n">${esc(fmt(S.R.V[k], 2))} ${esc(VAR_INFO[k][1])}</td></tr>`).join('');
  const b = libItem(it.id);
  openDialog(`
    <h3>항목 편집</h3>
    <div class="fields">
      <div class="field" style="grid-column:1/-1"><label>품명</label><input class="inp" data-dlg="name" value="${esc(it.name)}"></div>
      <div class="field" style="grid-column:1/-1"><label>규격</label><input class="inp" data-dlg="spec" value="${esc(it.spec)}"></div>
      <div class="field"><label>공종</label><select class="sel" data-dlg="cat">${S.P.cats.map((c, i) => `<option value="${esc(c.id)}" ${c.id === it.cat ? 'selected' : ''}>${catCode(i)}. ${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label>단위</label><input class="inp" data-dlg="unit" value="${esc(it.unit)}"></div>
      <div class="field"><label>민감도 분류</label><select class="sel" data-dlg="tag">${TAG_OPTS.map(([v, l]) => `<option value="${v}" ${v === it.tag ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    ${(it.cable || it.acc) ? '<div class="field" style="margin-top:12px"><label>수량 <b id="dlgPrev" style="font-weight:500"></b></label><div class="small">전기 설계 탭에서 계산</div></div>' : `<div class="field" style="margin-top:12px"><label>수량 산식 <b id="dlgPrev" style="font-weight:500"></b></label>
      <input class="inp" data-dlg="f" value="${esc(it.f)}" spellcheck="false" style="font-family:ui-monospace,Consolas,monospace">
    </div>`}
    <div class="field" style="margin-top:10px"><label>산출근거</label><input class="inp" data-dlg="basis" value="${esc(it.basis)}"></div>
    <div class="fields" style="margin-top:10px">
      <div class="field"><label>공급처</label><input class="inp" data-dlg="vendor" value="${esc(it.vendor || '')}"></div>
      <div class="field"><label>기준단가</label><div class="small" style="padding-top:6px">${b ? esc(priceText(b.p)) + (b.vendor ? ' · ' + esc(b.vendor) : '') : '없음'}</div></div>
    </div>
    ${it.src ? `<div class="small muted" style="margin-top:8px">단가 출처 · ${esc(it.src.by)}${it.src.month ? ' ' + esc(it.src.month) : ''}${it.src.how ? ' ' + esc(it.src.how) : ''}${it.src.n ? ' · ' + esc(it.src.n) + '건' : ''}${it.src.at ? ' · ' + esc(new Date(it.src.at).toLocaleDateString('ko-KR')) : ''}</div>` : ''}
    <details class="adv"><summary>변수 목록</summary><div class="adv-body"><div class="tbl-wrap"><table class="t"><tbody>${vars}</tbody></table></div></div></details>
    <div class="actions">
      <button class="btn danger" type="button" data-dlgact="del">삭제</button>
      <button class="btn" type="button" data-dlgact="dup">복제</button>
      <button class="btn" type="button" data-dlgact="toBase">이 단가를 기준단가로 저장</button>
      ${b ? '<button class="btn" type="button" data-dlgact="useBase">기준단가 적용</button>' : ''}
      ${DESK && DESK.betel ? '<button class="btn" type="button" data-dlgact="betel">베텔게우스 시세</button>' : ''}
      <span style="flex:1"></span>
      <button class="btn primary" type="button" data-dlgact="close">완료</button>
    </div>`, dlg => {
    const prev = $('#dlgPrev', dlg);
    const showPrev = () => { try { prev.textContent = '= ' + fmtQty(autoQty(it, S.R.V)) + ' ' + it.unit; prev.style.color = 'var(--ink-3)'; } catch (e) { prev.textContent = e.message; prev.style.color = 'var(--bad)'; } };
    showPrev();
    dlg.addEventListener('input', e => {
      const k = e.target.dataset.dlg; if (!k || k === 'cat' || k === 'tag') return;
      it[k] = e.target.value;
      if (k === 'f') { it.q = null; showPrev(); }
      recompute(); touch(); paint();
    });
    dlg.addEventListener('change', e => { const k = e.target.dataset.dlg; if (k === 'cat' || k === 'tag') { it[k] = e.target.value; recompute(); touch(); } });
    dlg.addEventListener('click', e => {
      const a = e.target.closest('[data-dlgact]'); if (!a) return;
      const act = a.dataset.dlgact;
      if (act === 'close') { closeDialog(); renderPanel(); }
      else if (act === 'dup') {
        const cp = Object.assign(clone(it), { id: uid('u'), name: it.name + ' (복사)' });
        S.P.items.splice(S.P.items.indexOf(it) + 1, 0, cp); recompute(); touch(); closeDialog(); renderPanel(); toast('항목을 복제했습니다');
      } else if (act === 'del') { closeDialog(); removeItems([it.id], `‘${it.name}’ 항목을 삭제했습니다`); }
      else if (act === 'toBase') saveItemAsBase(it);
      else if (act === 'useBase') { closeDialog(); applyBase([it]); }
      else if (act === 'betel') { closeDialog(); openBetelDialog(it.id, false); }
    });
  });
}

/* ── 공종 관리: 이름·순서·추가·삭제 ── */
function catSnapshot() { return clone({ cats: S.P.cats, items: S.P.items, adj: S.P.pricing.adj || {}, tabs: S.P.boqTabs || [] }); }
function catRestore(s) { S.P.cats = s.cats; S.P.items = s.items; S.P.pricing.adj = s.adj; S.P.boqTabs = s.tabs; recompute(); touch(); renderPanel(); }
function dropCatFromTabs(cid) { (S.P.boqTabs || []).forEach(t => { t.cats = t.cats.filter(x => x !== cid); }); }
function openCatDialog(focusId) {
  const counts = {}; S.P.items.forEach(it => { counts[it.cat] = (counts[it.cat] || 0) + 1; });
  const n = S.P.cats.length;
  const rows = S.P.cats.map((c, i) => `<div class="cat-row" data-cid="${esc(c.id)}">
      <span class="cat-code">${catCode(i)}</span>
      <input class="inp" data-catname="${esc(c.id)}" value="${esc(c.name)}" aria-label="공종 이름">
      <span class="small muted" style="min-width:44px;text-align:right">${counts[c.id] || 0}개</span>
      <button type="button" class="icon-btn" data-c="up" ${i === 0 ? 'disabled' : ''} aria-label="위로">↑</button>
      <button type="button" class="icon-btn" data-c="down" ${i === n - 1 ? 'disabled' : ''} aria-label="아래로">↓</button>
      <button type="button" class="icon-btn" data-c="del" aria-label="${esc(c.name)} 삭제">✕</button>
    </div>`).join('');
  openDialog(`<h3>공종 관리</h3><div class="cat-list">${rows}</div><div id="catDelBox"></div>
    <div class="actions"><button type="button" class="btn" data-c="add">＋ 공종 추가</button><span style="flex:1"></span><button type="button" class="btn primary" data-c="close">완료</button></div>`, dlg => {
    if (focusId) { const f = $(`[data-catname="${focusId}"]`, dlg); if (f) { f.focus(); f.select(); } }
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      const act = b.dataset.c, row = b.closest('[data-cid]'), cid = row && row.dataset.cid;
      const idx = S.P.cats.findIndex(c => c.id === cid);
      if (act === 'close') { closeDialog(); renderPanel(); return; }
      if (act === 'add') {
        const c = { id: uid('c'), name: '새 공종' }; S.P.cats.push(c);
        const at = activeBoqTab(), t = (S.P.boqTabs || []).find(x => x.id === at); if (t) t.cats.push(c.id);
        recompute(); touch(); openCatDialog(c.id); return;
      }
      if (act === 'up' || act === 'down') {
        const j = act === 'up' ? idx - 1 : idx + 1; if (j < 0 || j >= S.P.cats.length) return;
        const t = S.P.cats[idx]; S.P.cats[idx] = S.P.cats[j]; S.P.cats[j] = t; recompute(); touch(); openCatDialog(); return;
      }
      if (act === 'del') {
        if (S.P.cats.length <= 1) { toast('공종은 하나 이상 있어야 합니다'); return; }
        const cat = S.P.cats[idx], cnt = counts[cid] || 0;
        if (!cnt) {
          const snap = catSnapshot();
          S.P.cats.splice(idx, 1); delete (S.P.pricing.adj || {})[cid]; dropCatFromTabs(cid); recompute(); touch(); openCatDialog();
          toast(`‘${cat.name}’ 공종을 삭제했습니다`, '되돌리기', () => { catRestore(snap); closeDialog(); });
          return;
        }
        const others = S.P.cats.filter(c => c.id !== cid);
        $('#catDelBox', dlg).innerHTML = `<div class="banner" style="margin:12px 0 0;flex-wrap:wrap;align-items:center">
          <span>‘${esc(cat.name)}’에 항목 ${cnt}개가 있습니다.</span>
          <select class="sel" id="catMoveTo" style="width:auto">${others.map(c => `<option value="${esc(c.id)}">${esc(c.name)}(으)로 옮기기</option>`).join('')}</select>
          <button type="button" class="btn sm" data-c2="move" data-id="${esc(cid)}">옮기고 삭제</button>
          <button type="button" class="btn sm danger" data-c2="drop" data-id="${esc(cid)}">항목까지 삭제</button></div>`;
      }
    });
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-c2]'); if (!b) return;
      const cid = b.dataset.id, cat = S.P.cats.find(c => c.id === cid); if (!cat) return;
      const snap = catSnapshot();
      if (b.dataset.c2 === 'move') { const to = $('#catMoveTo', dlg).value; S.P.items.forEach(it => { if (it.cat === cid) it.cat = to; }); }
      else S.P.items = S.P.items.filter(it => it.cat !== cid);
      S.P.cats = S.P.cats.filter(c => c.id !== cid); delete (S.P.pricing.adj || {})[cid]; dropCatFromTabs(cid);
      recompute(); touch(); openCatDialog();
      toast(`‘${cat.name}’ 공종을 삭제했습니다`, '되돌리기', () => { catRestore(snap); closeDialog(); });
    });
  });
}

/* ───────────── 기준단가 ───────────── */
function renderLib() {
  const T = S.cfg.template, items = libItems(), cats = libCats();
  const proj = {}; S.P.items.forEach(it => { proj[it.id] = it; });
  const groups = cats.map((c, i) => [catCode(i) + '. ' + c.name, c.id, items.filter(x => x.cat === c.id)]);
  const orphan = items.filter(x => !cats.some(c => c.id === x.cat));
  if (orphan.length) groups.push(['기타', cats[cats.length - 1].id, orphan]);
  let body = '';
  groups.forEach(([label, cid, list]) => {
    body += `<tr class="cat"><td colspan="5">${esc(label)}</td><td colspan="2"><button type="button" class="btn sm ghost" data-act="libAdd" data-cat="${esc(cid)}">＋ 항목</button></td></tr>`;
    list.forEach(x => {
      const pj = proj[x.id];
      const diff = pj && Math.abs((+pj.p || 0) - (+x.p || 0)) > 1e-9;
      body += `<tr>
        <td class="w-name"><input class="cell" data-lib="${esc(x.id)}" data-field="name" data-type="text" value="${esc(x.name)}" aria-label="품명"></td>
        <td class="w-spec"><input class="cell" data-lib="${esc(x.id)}" data-field="spec" data-type="text" value="${esc(x.spec)}" aria-label="규격"></td>
        <td class="w-unit"><input class="cell" data-lib="${esc(x.id)}" data-field="unit" data-type="text" value="${esc(x.unit)}" aria-label="단위"></td>
        <td class="w-price"><input class="cell num" inputmode="decimal" data-lib="${esc(x.id)}" data-field="p" data-type="num" value="${esc(fmtUnitPrice(x.p))}" aria-label="기준단가"><div class="basis mkt-ind" data-mkt-for="${esc(x.id)}" data-lib="1" hidden></div></td>
        <td class="n small">${pj ? esc(fmtUnitPrice(+pj.p || 0)) : '–'}${diff ? ' <span class="chip man">다름</span>' : ''}</td>
        <td class="w-vendor"><input class="cell" data-lib="${esc(x.id)}" data-field="vendor" data-type="text" value="${esc(x.vendor || '')}" aria-label="공급처"></td>
        <td class="row-act">${DESK && DESK.betel ? `<button type="button" class="icon-btn mkt-btn" data-act="betel" data-lib="1" data-id="${esc(x.id)}" title="베텔게우스 시세" aria-label="${esc(x.name)} 시세">시세</button>` : ''}<button type="button" class="icon-btn" data-act="libDel" data-id="${esc(x.id)}" aria-label="${esc(x.name)} 삭제">✕</button></td></tr>`;
    });
  });
  return `
  <div class="toolbar">
    <span class="chip ${T ? 'auto' : ''}">${T ? '내 기본값' : '처음 기본값'}</span>
    <span class="spacer"></span>
    <button type="button" class="btn sm" data-act="libFromProject">현재 견적 단가로 갱신</button>
    <button type="button" class="btn sm" data-act="libReset">처음 단가로 초기화</button>
  </div>
  <div class="tbl-wrap"><table class="t boq lib">
    <thead><tr><th>품명</th><th>규격</th><th>단위</th><th class="n">기준단가 (원)</th><th class="n">현재 견적 단가</th><th>공급처</th><th></th></tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}
function libSnapshotUndo(msg) {
  const snap = clone(S.cfg.template);
  return () => toast(msg, '되돌리기', () => { S.cfg.template = snap; Store.saveCfg(S.cfg); renderPanel(); });
}

/* ───────────── 동작 ───────────── */
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act]'); if (!a || a.disabled) return;
  const act = a.dataset.act, id = a.dataset.id;
  if (act === 'autoQty') { const it = itemById(id); if (it) { it.q = null; recompute(); touch(); renderPanel(); } }
  else if (act === 'editItem') openItemDialog(id);
  else if (act === 'delItem') { const it = itemById(id); if (it) removeItems([id], `‘${it.name}’ 항목을 삭제했습니다`); }
  else if (act === 'purgeZero') { const ids = S.P.items.filter(isZeroItem).map(x => x.id); removeItems(ids, `해당 없는 항목 ${ids.length}개를 삭제했습니다`); }
  else if (act === 'restoreItems') restoreItems();
  else if (act === 'applyBaseAll') applyBase(S.P.items);
  else if (act === 'useBase') { const it = itemById(id); if (it) applyBase([it]); }
  else if (act === 'manageCats') openCatDialog();
  else if (act === 'addItem') {
    const it = { id: uid('u'), cat: a.dataset.cat, name: '새 항목', spec: '', unit: '식', f: '1', q: null, cur: 'KRW', p: 0, on: true, tag: '', basis: '', vendor: '' };
    insertInCat(it); recompute(); touch(); renderPanel(); openItemDialog(it.id);
  } else if (act === 'resetAdv') {
    const src = (S.cfg.template && S.cfg.template.design) || DEFAULT_DESIGN;
    const keep = KEEP_DESIGN.concat(['modW', 'inv'], equipCurrent('mod') ? EQUIP_KINDS.mod.keys : [], equipCurrent('inv') ? EQUIP_KINDS.inv.keys : []);
    Object.keys(DEFAULT_DESIGN).forEach(k => { if (!keep.includes(k)) S.P.design[k] = src[k] != null ? src[k] : DEFAULT_DESIGN[k]; });
    recompute(); touch(); renderPanel(); toast('상세 설계변수를 기본값으로 바꿨습니다');
  } else if (act === 'libAdd') {
    const T = ensureTemplate();
    const x = { id: uid('u'), cat: a.dataset.cat, name: '새 항목', spec: '', unit: '식', f: '1', q: null, cur: 'KRW', p: 0, on: true, tag: '', basis: '', vendor: '' };
    T.items.push(x); saveCfgSoon(); renderPanel();
    const f = $(`[data-lib="${x.id}"][data-field="name"]`); if (f) { f.focus(); f.select(); }
  } else if (act === 'libDel') {
    const T = ensureTemplate(), undo = libSnapshotUndo('기준단가 항목을 삭제했습니다');
    T.items = T.items.filter(x => x.id !== id); saveCfgSoon(); renderPanel(); undo();
  } else if (act === 'libFromProject') {
    const T = ensureTemplate(), undo = libSnapshotUndo('현재 견적 단가로 기준단가를 갱신했습니다');
    const cats = new Set(T.cats.map(c => c.id));
    wireFreeItems(S.P.items).forEach(it => {
      const x = T.items.find(i => i.id === it.id);
      if (x) { x.p = it.p; x.cur = 'KRW'; if (it.vendor) x.vendor = it.vendor; }
      else T.items.push(Object.assign(clone(it), { q: null, on: true, cat: cats.has(it.cat) ? it.cat : T.cats[0].id }));
    });
    Store.saveCfg(S.cfg); renderPanel(); undo();
  } else if (act === 'libReset') {
    const T = ensureTemplate(), undo = libSnapshotUndo('기준단가를 처음 단가로 초기화했습니다');
    T.items = clone(FACTORY_ITEMS); T.cats = clone(DEFAULT_CATS);
    Store.saveCfg(S.cfg); renderPanel(); undo();
  } else if (typeof handleAct === 'function') handleAct(act, a, e);
});

/* ───────────── 항목 순서 변경: 끌어서 놓기 · ↑↓ 키 ───────────── */
let dragId = null;
function moveItem(id, t) {
  const items = S.P.items, from = items.findIndex(x => x.id === id);
  if (from < 0 || t.id === id) return;
  const it = items.splice(from, 1)[0];
  if (t.mode === 'head') {
    it.cat = t.cat;
    const first = items.findIndex(x => x.cat === t.cat);
    if (first >= 0) items.splice(first, 0, it);
    else {
      const order = S.P.cats.map(c => c.id), ci = order.indexOf(t.cat);
      const at = items.findIndex(x => order.indexOf(x.cat) > ci);
      items.splice(at >= 0 ? at : items.length, 0, it);
    }
  } else {
    const target = items.find(x => x.id === t.id);
    if (!target) { items.splice(from, 0, it); return; }
    it.cat = target.cat;
    const ti = items.indexOf(target);
    items.splice(t.mode === 'before' ? ti : ti + 1, 0, it);
  }
  recompute(); touch(); renderPanel();
}
function dropTarget(e) {
  const tr = e.target.closest && e.target.closest('table.boq tr[data-row], table.boq tr[data-cat-row]');
  if (!tr) return null;
  if (tr.dataset.catRow) return { tr, cat: tr.dataset.catRow, mode: 'head' };
  const rc = tr.getBoundingClientRect();
  return { tr, id: tr.dataset.row, mode: e.clientY < rc.top + rc.height / 2 ? 'before' : 'after' };
}
function clearDropMarks() { $$('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after')); }
document.addEventListener('dragstart', e => {
  const h = e.target.closest && e.target.closest('[data-drag]'); if (!h) return;
  dragId = h.dataset.drag;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', dragId); } catch (er) { /* 무시 */ }
  const tr = h.closest('tr');
  if (tr) { tr.classList.add('dragging'); try { e.dataTransfer.setDragImage(tr, 12, 12); } catch (er) { /* 무시 */ } }
});
document.addEventListener('dragover', e => {
  if (!dragId) return;
  const t = dropTarget(e); if (!t) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  clearDropMarks(); t.tr.classList.add(t.mode === 'before' ? 'drop-before' : 'drop-after');
});
document.addEventListener('drop', e => {
  if (!dragId) return;
  const t = dropTarget(e); clearDropMarks();
  if (!t) return;
  e.preventDefault();
  const id = dragId; dragId = null;
  moveItem(id, t);
});
document.addEventListener('dragend', () => { dragId = null; clearDropMarks(); $$('tr.dragging').forEach(x => x.classList.remove('dragging')); });
document.addEventListener('keydown', e => {
  const h = e.target.closest && e.target.closest('[data-drag]');
  if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const id = h.dataset.drag, rows = $$('table.boq tr[data-row]'), i = rows.findIndex(r => r.dataset.row === id);
  const j = e.key === 'ArrowUp' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return;
  moveItem(id, { id: rows[j].dataset.row, mode: e.key === 'ArrowUp' ? 'before' : 'after' });
  const nh = $('[data-drag="' + id + '"]'); if (nh) nh.focus();
});

/* ───────────── 전기 설계: DC LV · AC LV · AC MV · AC HV ───────────── */
function cableRow(it, cls) {
  const c = it.cable, r = S.R.rows[it.id];
  const opt = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `<tr class="${it.on ? '' : 'off'} ${r && r.qty ? '' : 'zero'}" data-row="${it.id}">
    <td class="w-name"><input class="cell" data-item="${it.id}" data-field="name" data-type="text" value="${esc(it.name)}" aria-label="구분"></td>
    <td><input class="cell" list="dl-${cls}-volt" data-cab="${it.id}" data-field="volt" data-type="text" value="${esc(c.volt)}" aria-label="전압"></td>
    <td><input class="cell" list="dl-${cls}-type" data-cab="${it.id}" data-field="type" data-type="text" value="${esc(c.type)}" aria-label="선종"></td>
    <td><select class="cur-sel" data-cab="${it.id}" data-field="mat" aria-label="재질">${opt([['Cu', '동 (Cu)'], ['Al', '알루미늄 (Al)']], c.mat)}</select></td>
    <td class="w-size"><input class="cell" list="dl-${cls}-size" data-cab="${it.id}" data-field="size" data-type="text" value="${esc(c.size)}" aria-label="규격"></td>
    <td><select class="cur-sel" data-cab="${it.id}" data-field="basis" aria-label="길이 기준">${opt(Object.keys(CABLE_BASIS).map(k => [k, CABLE_BASIS[k][0]]), c.basis)}</select></td>
    <td class="w-len"><input class="cell num" inputmode="decimal" data-cab="${it.id}" data-field="len" data-type="num" data-dec="1" value="${esc(fmt(c.len, 1))}" aria-label="길이"></td>
    <td class="n"><span data-out="cab:${it.id}:km"></span></td>
    <td class="n cab-fcell" data-cabf="${it.id}">${cableFormulaCell(it)}</td>
    <td class="w-price"><input class="cell num" inputmode="decimal" data-item="${it.id}" data-field="p" data-type="num" value="${esc(fmtUnitPrice(it.p))}" aria-label="단가"></td>
    <td class="n amt"><span data-out="row:${it.id}:amt"></span></td>
    <td><button type="button" class="icon-btn" data-act="delItem" data-id="${it.id}" title="삭제" aria-label="${esc(it.name)} 삭제">✕</button></td>
  </tr>`;
}
const ELEC_TABS = [['lv', 'LV', ['dclv', 'aclv']], ['mv', 'MV', ['acmv']], ['hv', 'HV', ['achv']], ['cable', '케이블 단가', []]];
function accRow(it, cls) {
  const a = it.acc, r = S.R.rows[it.id];
  const opt = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `<tr class="${it.on ? '' : 'off'} ${r && r.qty ? '' : 'zero'}" data-row="${it.id}">
    <td class="w-name"><input class="cell" data-item="${it.id}" data-field="name" data-type="text" value="${esc(it.name)}" aria-label="구분"></td>
    <td><input class="cell" list="dl-${cls}-volt" data-acc="${it.id}" data-field="volt" data-type="text" value="${esc(a.volt)}" aria-label="전압"></td>
    <td><input class="cell" list="dl-${cls}-acck" data-acc="${it.id}" data-field="kind" data-type="text" value="${esc(a.kind)}" aria-label="종류"></td>
    <td><input class="cell" list="dl-${cls}-accs" data-acc="${it.id}" data-field="size" data-type="text" value="${esc(a.size)}" aria-label="규격"></td>
    <td><select class="cur-sel" data-acc="${it.id}" data-field="basis" aria-label="수량 기준">${opt(Object.keys(ACC_BASIS).map(k => [k, ACC_BASIS[k][0]]), a.basis)}</select></td>
    <td class="w-len"><input class="cell num" inputmode="decimal" data-acc="${it.id}" data-field="per" data-type="num" data-dec="1" value="${esc(fmt(a.per, 1))}" aria-label="개수"></td>
    <td class="n"><span data-out="acc:${it.id}:qty"></span></td>
    <td class="w-price"><input class="cell num" inputmode="decimal" data-item="${it.id}" data-field="p" data-type="num" value="${esc(fmtUnitPrice(it.p))}" aria-label="단가"></td>
    <td class="n amt"><span data-out="row:${it.id}:amt"></span></td>
    <td><button type="button" class="icon-btn" data-act="delItem" data-id="${it.id}" title="삭제" aria-label="${esc(it.name)} 삭제">✕</button></td>
  </tr>`;
}
function renderElec() {
  const d = S.P.design, isHV = d.gridKV !== '22.9';
  const et = ELEC_TABS.find(t => t[0] === S.P.ui.elecTab) || ELEC_TABS[0];
  const subOf = id => id === 'lv' ? '1.5kV 이하' : id === 'mv' ? '22.9kV' : id === 'cable' ? '공식' : (isHV ? d.gridKV + 'kV' : '해당 없음');
  const pills = ELEC_TABS.map(([id, name]) => `<button type="button" class="subtab" role="tab" aria-selected="${et[0] === id}" data-act="elecTab" data-id="${id}">${name}<span class="amt">${esc(subOf(id))}</span></button>`).join('');
  if (et[0] === 'cable') return `<div class="subtabs" role="tablist" aria-label="전선 물량 · 단가 하위탭">${pills}</div>` + renderCablePane();
  return `<div class="subtabs" role="tablist" aria-label="전선 물량 · 단가 하위탭">${pills}</div>` + wireBanner() + ELEC_CLASSES.filter(cls => et[2].includes(cls.id)).map(cls => {
    const sub = cls.hv ? d.gridKV + "kV" : cls.sub;
    if (cls.hv && !isHV) return `<section class="card elec-sec"><h3>${cls.name} <span class="volt">${cls.sub}</span><span class="chip">22.9kV 연계 · 해당 없음</span></h3></section>`;
    const fields = cls.fields.filter(f => !f[4] || f[4](d)).map(([k, label, unit]) => {
      const dec = k === 'pf' ? 3 : 2;
      return field(label, unit ? unitInp('design.' + k, unit, dec) : numInp('design.' + k, dec), advNote(k), ADV_TIPS[k]);
    }).join('');
    const tiles = cls.tiles.filter(t => !t[3] || t[3](d)).map(([k, o, u]) => `<div class="q"><div class="k">${esc(k)}</div><div class="v"><span data-out="${o}"></span><small>${esc(u)}</small></div></div>`).join('');
    const rows = S.P.items.filter(it => it.cable && !it.wireOff && cableClass(it.cable) === cls.id).map(it => cableRow(it, cls.id)).join('');   // 배선안의 행이 대신하는 평균값 행은 숨긴다
    const accs = S.P.items.filter(it => it.acc && (it.acc.cls || 'aclv') === cls.id).map(it => accRow(it, cls.id)).join('');
    const dl = (k, list) => `<datalist id="dl-${cls.id}-${k}">${list.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    return `<section class="card elec-sec">
      <h3>${cls.name} <span class="volt">${sub}</span></h3>
      <div class="elec-top">${fields ? `<div class="fields">${fields}</div>` : ''}<div class="qgrid">${tiles}</div></div>
      ${rows ? `<div class="tbl-wrap"><table class="t boq elec">
        <thead><tr><th>구분</th><th>전압</th><th>선종</th><th>재질</th><th>규격</th><th>길이 기준</th><th class="n">길이 (m)</th><th class="n">총 길이 (km)</th><th class="n" title="케이블 단가 탭의 공식">공식 (원/m)</th><th class="n">단가 (원/m)</th><th class="n">금액 (원)</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : ''}
      ${accs ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t boq elec">
        <thead><tr><th>구분</th><th>전압</th><th>종류</th><th>규격</th><th>수량 기준</th><th class="n">개수</th><th class="n">수량 (개)</th><th class="n">단가 (원/개)</th><th class="n">금액 (원)</th><th></th></tr></thead>
        <tbody>${accs}</tbody></table></div>` : ''}
      <div class="toolbar" style="margin:8px 0 0"><button type="button" class="btn sm" data-act="addCable" data-cls="${cls.id}">＋ 케이블</button><button type="button" class="btn sm" data-act="addAcc" data-cls="${cls.id}">＋ 접속재</button></div>
      ${dl('volt', cls.volts)}${dl('type', cls.types)}${dl('size', cls.sizes)}${dl('acck', cls.accKinds || [])}${dl('accs', cls.accSizes || [])}
    </section>`;
  }).join('');
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act="addCable"]'); if (!a) return;
  const cls = ELEC_CLASSES.find(c => c.id === a.dataset.cls) || ELEC_CLASSES[1];
  const same = S.P.items.filter(it => it.cable && cableClass(it.cable) === cls.id);
  const cat = same.length ? same[same.length - 1].cat : (S.P.cats.some(c => c.id === cls.cat) ? cls.cat : S.P.cats[0].id);
  const it = attachCable({ id: uid('u'), cat, name: cls.name + ' 케이블', unit: 'm', q: null, cur: 'KRW', p: cls.price || 0, on: true, tag: '', vendor: '' },
    Object.assign(clone(cls.neu), { cls: cls.id, only: '' }));
  if (same.length) S.P.items.splice(S.P.items.indexOf(same[same.length - 1]) + 1, 0, it); else insertInCat(it);
  recompute(); touch(); renderPanel();
  const f = $('[data-item="' + it.id + '"][data-field="name"]'); if (f) { f.focus(); f.select(); }
});

/* ───────────── 원가 내역 하위탭 설정 ───────────── */
function openTabDialog(focusId) {
  const P = S.P; P.boqTabs = P.boqTabs || [];
  const tabs = P.boqTabs, n = tabs.length;
  const rows = tabs.map((t, i) => `<div class="cat-row" data-tid="${esc(t.id)}">
      <span class="cat-code">${i + 1}</span>
      <input class="inp" data-tabname="${esc(t.id)}" value="${esc(t.name)}" aria-label="하위탭 이름">
      <span class="small muted" style="min-width:52px;text-align:right">공종 ${t.cats.length}</span>
      <button type="button" class="icon-btn" data-t="up" ${i === 0 ? 'disabled' : ''} aria-label="위로">↑</button>
      <button type="button" class="icon-btn" data-t="down" ${i === n - 1 ? 'disabled' : ''} aria-label="아래로">↓</button>
      <button type="button" class="icon-btn" data-t="del" aria-label="${esc(t.name)} 삭제">✕</button>
    </div>`).join('');
  const assign = P.cats.map((c, i) => {
    const cur = (tabs.find(t => t.cats.includes(c.id)) || {}).id || '';
    return `<div class="assign-row"><span>${catCode(i)}. ${esc(c.name)}</span><select class="sel" data-assign="${esc(c.id)}" aria-label="${esc(c.name)} 하위탭"><option value="">미지정</option>${tabs.map(t => `<option value="${esc(t.id)}" ${t.id === cur ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>`;
  }).join('');
  openDialog(`<h3>하위탭 설정</h3>
    <div class="cat-list">${rows}</div>
    <div style="margin-top:8px"><button type="button" class="btn sm" data-t="add">＋ 하위탭</button></div>
    <div class="section-title">공종 배치</div>
    <div class="assign-list">${assign}</div>
    <div class="actions"><span style="flex:1"></span><button type="button" class="btn primary" data-t="close">완료</button></div>`, dlg => {
    if (focusId) { const f = $('[data-tabname="' + focusId + '"]', dlg); if (f) { f.focus(); f.select(); } }
    dlg.addEventListener('input', e => {
      const id = e.target.dataset.tabname; if (!id) return;
      const t = tabs.find(x => x.id === id); if (t) { t.name = e.target.value; touch(); }
    });
    dlg.addEventListener('change', e => {
      const cid = e.target.dataset.assign; if (!cid) return;
      tabs.forEach(t => { t.cats = t.cats.filter(x => x !== cid); });
      const t = tabs.find(x => x.id === e.target.value); if (t) t.cats.push(cid);
      touch(); openTabDialog();
    });
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-t]'); if (!b || b.disabled) return;
      const act = b.dataset.t, row = b.closest('[data-tid]'), id = row && row.dataset.tid, idx = tabs.findIndex(t => t.id === id);
      if (act === 'close') { closeDialog(); renderPanel(); return; }
      if (act === 'add') { const t = { id: uid('t'), name: '새 하위탭', cats: [] }; tabs.push(t); touch(); openTabDialog(t.id); return; }
      if (act === 'up' || act === 'down') {
        const j = act === 'up' ? idx - 1 : idx + 1; if (j < 0 || j >= tabs.length) return;
        const x = tabs[idx]; tabs[idx] = tabs[j]; tabs[j] = x; touch(); openTabDialog(); return;
      }
      if (act === 'del') {
        const snap = clone(tabs), name = tabs[idx].name;
        tabs.splice(idx, 1); touch(); openTabDialog();
        toast(`‘${name}’ 하위탭을 삭제했습니다`, '되돌리기', () => { S.P.boqTabs = snap; touch(); closeDialog(); renderPanel(); });
      }
    });
  });
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act="elecTab"]'); if (b) { S.P.ui.elecTab = b.dataset.id; renderPanel(); return; }
  const a = e.target.closest('[data-act="boqTab"],[data-act="manageTabs"]'); if (!a) return;
  if (a.dataset.act === 'manageTabs') { openTabDialog(); return; }
  S.P.ui.boqTab = a.dataset.id; renderPanel();
});

document.addEventListener('click', e => {
  const a = e.target.closest('[data-act="addAcc"]'); if (!a) return;
  const cls = ELEC_CLASSES.find(c => c.id === a.dataset.cls) || ELEC_CLASSES[1];
  const same = S.P.items.filter(it => (it.acc && (it.acc.cls || 'aclv') === cls.id) || (it.cable && cableClass(it.cable) === cls.id));
  const cat = same.length ? same[same.length - 1].cat : (S.P.cats.some(c => c.id === cls.cat) ? cls.cat : S.P.cats[0].id);
  const neu = Object.assign({ kind: '접속재', volt: '', size: '', basis: 'total', per: 0 }, clone(cls.accNeu || {}), { cls: cls.id, only: '' });
  const it = attachAcc({ id: uid('u'), cat, name: cls.name + ' ' + neu.kind, unit: '개', q: null, cur: 'KRW', p: cls.accPrice || 0, on: true, tag: '', vendor: '' }, neu);
  if (same.length) S.P.items.splice(S.P.items.indexOf(same[same.length - 1]) + 1, 0, it); else insertInCat(it);
  recompute(); touch(); renderPanel();
  const f = $('[data-item="' + it.id + '"][data-field="name"]'); if (f) { f.focus(); f.select(); }
});
