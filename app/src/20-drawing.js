/* ───────────── 배치 도면(DWG · DXF)과 견적 ───────────── */
/* 견적기(1.9.5~1.9.8)가 프로젝트에 저장해 둔 도면 배치(없거나 모양이 다르면 null). 배치 화면을 처음 띄울 때 한 번 넘기면 state 에 담긴다 */
function wirePlanOf(p) {
  const dr = p && p.wiring && p.wiring.drawing, x = dr && dr.plan;
  if (!x || typeof x !== 'object' || !Array.isArray(x.t) || !x.t.length || x.t.length % 6 || !x.t.every(v => typeof v === 'number' && isFinite(v))) return null;
  return Object.assign({}, x, { one: dr.one || x.one ? 1 : 0 });   // one: 같은 어레이를 또 그린 부분이 있는지 보고 넣은 것(1.9.6~). 0 이면 배치 화면이 살펴보고 알린다
}
/* ‘설계 조건을 도면에 맞추기’: 도면의 스트링 수가 그대로 나오도록 설비용량 · 스트링당 모듈 · 구조물당 모듈을 바꾼다 */
function wireAdopt(m) {
  const d = S.P.design, mw = +m.dcMWp, ps = Math.round(+m.modulesPerString), pt = Math.round(+m.modulesPerTable);
  if (!(mw > 0 && mw <= 2000)) return;
  const prev = clone(S.P), was = +d.dcMWp || 0;
  // 반영해 둔 안의 도면을 바꾼 뒤 맞추면, 견적에 반영해 둔 안도 그 도면으로 바꾼다
  const w = wireOn(d);
  if (w && w.id === Wire.lastId && Wire.last?.plan?.drawing && Wire.last.site?.drawing?.capOff) {
    w.plan = clone(Wire.last.plan); w.key = ''; Wire.noSync = '';
  }
  d.dcMWp = mw;
  // 용량이 크게 달라졌으면(±20% 밖) 직접 정해 둔 전체 인버터 대수는 맞지 않는 수가 되므로 자동(0)으로 돌린다
  const invOff = d.plantBy !== 'unit' && +d.invAll > 0 && (mw / was > 1.25 || mw / was < 0.8);
  if (invOff) d.invAll = 0;
  if (ps >= 1 && ps <= 60) d.modPerStr = ps;
  if (pt >= 1 && pt <= 2000) d.tblFixed = pt;
  recompute(); touch(); render();
  // 작은 단지(40 MW 이하)로 바뀌었는데 송전 전압이 154·345kV 로 남아 있으면 변전소 값이 그대로 들어가므로 알려 준다(값은 사용자가 고른다)
  const hv = mw <= 40 && +d.gridKV > 22.9 ? ` · 연계 전압 ${d.gridKV}kV 그대로` : '';
  toast(`설계 조건을 도면에 맞춤 · ${fmt(mw, 3)} MWp · ${fmt(Math.round(+d.modPerStr))}직렬 ${fmt(S.R.V.strings)}스트링${invOff ? ' · 인버터 대수 자동' : ''}${hv}`, '되돌리기',
    () => { S.P = Object.assign(prev, { wiring: S.P.wiring }); recompute(); touch(); render(); });
}
/* 도면 배치의 용량이 설계 조건과 다르면 반영하지 않는다(도면의 전선과 설계 조건의 모듈·인버터가 섞이므로). 그랬으면 true */
function wireDrawingOff(x) {
  const D = x && x.site && x.site.drawing;
  if (!D || !D.capOff) return false;
  toast(`도면 ${fmt(D.kwp / 1000, 2)} MWp · 설계 조건 ${fmt(S.R.V.dcMWp, 2)} MWp · 용량을 맞춘 뒤 반영하세요`, '도면에 맞추기', () => wirePost('askAdopt'));
  return true;
}
/* 배치 도면(.dwg · .dxf)을 창에 끌어다 놓으면 ‘배치도’ 탭에서 연다.
   그냥 두면 창이 그 파일로 넘어가 버리므로, 다른 파일을 놓아도 막는다 */
function wireFileDrag(e) { return !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'); }
function wireDropSend() {
  const f = Wire.drop;
  if (!f || !Wire.last || !Wire.ready || Wire.projId !== S.P.id) return;
  Wire.drop = null;
  if (f.project === S.P.id) wirePost('openDrawing', { name: f.name, bytes: f.bytes }, [f.bytes]);
}
document.addEventListener('dragover', e => { if (wireFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
document.addEventListener('drop', async e => {
  if (!wireFileDrag(e)) return;
  e.preventDefault();
  const list = Array.from(e.dataTransfer.files || []), f = list.find(x => /\.(dwg|dxf)$/i.test(x.name)), project = S.P.id;
  if (!f) { if (list.length) toast('끌어다 놓을 수 있는 파일은 배치 도면(.dwg · .dxf)입니다'); return; }
  if (f.size > 80 * 1048576) { toast('80 MB 를 넘는 도면은 열지 않습니다'); return; }
  Wire.drop = { name: f.name, bytes: await f.arrayBuffer(), project };
  if (S.tab !== 'wiring') { S.tab = 'wiring'; render(); }
  wireDropSend();
});
