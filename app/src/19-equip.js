/* ───────────── 모듈·인버터 목록 ─────────────
   자주 쓰는 모듈과 인버터의 사양을 적어 두고 설계 조건에서 골라 쓴다.
   목록은 기준단가처럼 이 PC 의 설정(S.cfg.equip)에 저장한다. 고르면 그 값이 견적의 설계 조건에 복사되므로
   견적은 목록 없이도(다른 PC 에서도) 그대로 열리고, 목록을 고쳐도 다른 견적은 바뀌지 않는다.
     모듈   { id, name, w(Wp), l(m), wd(m), vmp(V), imp(A), isc(A), voc(V), be(Voc 온도계수 %/℃), ser(모델: 출력만 다른 항목을 한 줄로 묶는 이름) }
     인버터 { id, name, type('string'|'central'), kw, kva, vac(V), vdc(최대 입력 전압 V) }
   Vmp·Imp·Isc 와 스트링 인버터의 최대 출력(kVA)·교류 전압은 배선 계획의 케이블 전류·전압강하 계산에 쓰인다.
   적지 않으면(0) 배선 계획이 어림한 값(전류는 모듈 출력에 비례, 최대 출력은 정격과의 비율 유지)을 쓴다.
   Voc·온도계수·최대 입력 전압은 스트링당 모듈 수가 전압 한도를 넘는지 보는 데만 쓰고(equipOver) 견적에는 복사하지 않는다. */
/* cols: [키, 이름, 단위, 소수 자리, 꼭 있어야 하는 값인지] · keys: 고르면 바뀌는 설계 조건 */
const EQUIP_KINDS = {
  mod: { key: 'mods', label: '모듈', nameKey: 'modName', keys: ['modName', 'modW', 'modL', 'modWd', 'modVmp', 'modImp', 'modIsc'],
    cols: [['w', '출력', 'Wp', 1, 1], ['l', '길이', 'm', 3, 1], ['wd', '폭', 'm', 3, 1], ['vmp', 'Vmp', 'V', 2, 0], ['imp', 'Imp', 'A', 2, 0], ['isc', 'Isc', 'A', 2, 0], ['voc', 'Voc', 'V', 2, 0], ['be', 'β Voc', '%/℃', 3, 0]] },
  inv: { key: 'invs', label: '인버터', nameKey: 'invName', keys: ['invName', 'inv', 'invKWs', 'invKWc', 'invKva', 'invVac'],
    cols: [['kw', '정격 출력', 'kW', 1, 1], ['kva', '최대 출력', 'kVA', 1, 0], ['vac', '교류 전압', 'V', 1, 0], ['vdc', '최대 입력', 'V', 0, 0]] },
};
/* 배선 계획에 넘기는 전기 사양: [넘기는 이름, 설계 조건 키, 목록 항목 키, 이름, 단위, 받는 범위(배선 비교기의 입력 범위와 같다)] */
const EQUIP_ELEC = [
  ['moduleVmp', 'modVmp', 'vmp', 'Vmp', 'V', 5, 100], ['moduleImp', 'modImp', 'imp', 'Imp', 'A', 1, 40], ['moduleIsc', 'modIsc', 'isc', 'Isc', 'A', 1, 45],
  ['inverterMaxKva', 'invKva', 'kva', '최대 출력', 'kVA', 50, 11000], ['inverterAcV', 'invVac', 'vac', '교류 전압', 'V', 200, 1000],
];
const EQUIP_MAX = 300;   // 목록 하나에 담는 항목 수
const Equip = { track: { mod: '', inv: '' } };   // 목록 편집 창을 그린 순간 이 견적이 쓰고 있던 항목(고치면 견적도 따라간다)
const EQUIP_OPEN = {};   // 목록 편집 창에서 펴 둔 모델
const EQUIP_USED = '<span class="chip auto">이 견적에 사용 중</span>';

/* ── 미리 등록하는 주력 모델 ──
   값은 제조사 데이터시트 그대로다(모듈은 STC). 모델(key)마다 이 PC 의 목록에 한 번만 넣고 넣었다고 적어 두므로(seeded),
   고치거나 지운 것은 다음에 켜도 그대로다. 모델을 더할 때는 새 key 로 한 덩어리를 더한다.
     모듈   rows [출력 Wp, Vmp, Imp, Voc, Isc] · al/be/ga 는 Isc/Voc/Pmax 온도계수(%/℃)
     인버터 rows [이름, 정격 kW, 최대 kVA, 교류 V] · vmin/vmax 는 동작 전압 범위, vdc 최대 입력 전압, eff 최대 효율(%), par MPPT 하나의 입력 수
   Voc·온도계수·시스템 전압·퓨즈와 인버터의 직류 쪽 값은 전기계산서가 있는 프로그램(PV 배선 계획)만 쓴다. */
const EQUIP_SEED = [
  { key: 'lr8-66hyd', kind: 'mod', ser: 'LONGi LR8-66HYD-635~670M', name: w => `LONGi LR8-66HYD-${w}M`, spec: { l: 2.382, wd: 1.134, vsys: 1500, fuse: 35, al: 0.05, be: -0.2, ga: -0.26 }, rows: [
    [635, 40.68, 15.61, 49.42, 16.3], [640, 40.78, 15.69, 49.52, 16.38], [645, 40.88, 15.78, 49.62, 16.46], [650, 40.98, 15.86, 49.72, 16.54],
    [655, 41.08, 15.94, 49.82, 16.62], [660, 41.18, 16.03, 49.92, 16.7], [665, 41.28, 16.11, 50.02, 16.78], [670, 41.38, 16.19, 50.12, 16.86]] },
  { key: 'jkm-78hl4-bdv', kind: 'mod', ser: 'Jinko JKM625~650N-78HL4-BDV', name: w => `Jinko JKM${w}N-78HL4-BDV`, spec: { l: 2.465, wd: 1.134, vsys: 1500, fuse: 30, al: 0.045, be: -0.25, ga: -0.29 }, rows: [
    [625, 47.54, 13.15, 56.95, 13.8], [630, 47.7, 13.21, 57.08, 13.86], [635, 47.86, 13.27, 57.21, 13.92], [640, 48.02, 13.33, 57.34, 13.98], [645, 48.17, 13.39, 57.47, 14.04], [650, 48.33, 13.45, 57.6, 14.1]] },
  { key: 'jkm-66ql6-bdv', kind: 'mod', ser: 'Jinko JKM645~670N-66QL6-BDV', name: w => `Jinko JKM${w}N-66QL6-BDV`, spec: { l: 2.382, wd: 1.134, vsys: 1500, fuse: 35, al: 0.046, be: -0.24, ga: -0.26 }, rows: [
    [645, 42.44, 15.2, 50.08, 15.92], [650, 42.57, 15.27, 50.26, 15.98], [655, 42.7, 15.34, 50.44, 16.04], [660, 42.83, 15.41, 50.62, 16.1], [665, 42.96, 15.48, 50.8, 16.16], [670, 43.09, 15.55, 50.98, 16.22]] },
  { key: 'tsm-neg21c-20', kind: 'mod', ser: 'Trina TSM-NEG21C.20 715~740W', name: w => `Trina TSM-NEG21C.20 ${w}W`, spec: { l: 2.384, wd: 1.303, vsys: 1500, fuse: 35, al: 0.04, be: -0.24, ga: -0.29 }, rows: [
    [715, 41.1, 17.4, 49.2, 18.44], [720, 41.3, 17.44, 49.4, 18.49], [725, 41.5, 17.47, 49.6, 18.54], [730, 41.7, 17.51, 49.9, 18.58], [735, 41.9, 17.55, 50.1, 18.62], [740, 42.1, 17.58, 50.3, 18.66]] },
  { key: 'sun2000-506ktl-h3', kind: 'inv', spec: { vmin: 500, vmax: 1500, vdc: 1500, eff: 99.04, par: 6 }, rows: [['Huawei SUN2000-506KTL-H3', 480, 506, 1000]] },
  { key: 'sun2000-330ktl-h1', kind: 'inv', spec: { vmin: 500, vmax: 1500, vdc: 1500, eff: 99, par: 5 }, rows: [['Huawei SUN2000-330KTL-H1', 300, 330, 800]] },
  { key: 'sun2000-110ktl-m2', kind: 'inv', spec: { vmin: 200, vmax: 1000, vdc: 1000, eff: 98.6, par: 2 }, rows: [['Huawei SUN2000-110KTL-M2', 110, 121, 380]] },
];
const EQUIP_SEED_ID = 'd-';   // 미리 등록한 항목의 id 앞머리
function equipSeedRows(g) {
  return g.rows.map(r => Object.assign({ id: EQUIP_SEED_ID + g.key + (g.kind === 'mod' ? '-' + r[0] : '') },
    g.kind === 'mod' ? { name: g.name(r[0]), ser: g.ser, w: r[0], vmp: r[1], imp: r[2], voc: r[3], isc: r[4] } : { name: r[0], type: 'string', kw: r[1], kva: r[2], vac: r[3] }, g.spec));
}
/* 아직 넣지 않은 모델을 목록(src)에 더한다. 정격·최대 출력·교류 전압이 같은 인버터를 이미 적어 두었으면 겹쳐 넣지 않고 그 항목의 빈 사양만 채운다 */
function equipSeed(src, seeded) {
  EQUIP_SEED.forEach(g => {
    if (seeded.includes(g.key)) return;
    seeded.push(g.key);
    const list = src[EQUIP_KINDS[g.kind].key];
    equipSeedRows(g).forEach(x => {
      const old = list.find(y => y.id === x.id);
      if (old) { if (x.ser && !old.ser) old.ser = x.ser; return; }
      const twins = g.kind === 'inv' ? list.filter(y => equipTwin(x, y)) : [];
      twins.forEach(y => Object.keys(g.spec).forEach(k => { if (!equipNum(y[k])) y[k] = g.spec[k]; }));
      if (!twins.length && list.length < EQUIP_MAX) list.push(x);
    });
  });
}

function equipSigned(v) { if (typeof v !== 'number') { const m = String(v == null ? '' : v).replace(/[−–]/g, '-').replace(/[,\s+]/g, '').match(/^-?\d*\.?\d+/); v = m ? +m[0] : 0; } return isFinite(v) ? v : 0; }
function equipNum(v) { v = typeof v === 'number' ? v : parseNum(v); return isFinite(v) && v > 0 ? v : 0; }
/* 길이·폭: 카탈로그처럼 mm 로 적으면(100 이상) m 로 바꾼다 */
function equipVal(key, v) { v = equipNum(v); return (key === 'l' || key === 'wd') && v >= 100 ? Math.round(v) / 1000 : v; }
/* 목록 칸에 적은(붙여 넣은) 글자 읽기: '640W'·'2,382 mm'·'41.2 V' 처럼 단위를 붙여 적어도 읽는다. MW·MVA 는 kW·kVA 로, kV 는 V 로 */
function equipRead(key, raw) {
  if (key === 'be') return equipSigned(raw);   // 온도계수는 음수도 받는다
  if (typeof raw === 'number') return equipVal(key, raw);
  const m = String(raw == null ? '' : raw).replace(/[,\s]/g, '').match(/^(\d*\.?\d+)(.*)$/);
  if (!m) return 0;
  const u = m[2].toLowerCase();
  let v = +m[1];
  if ((key === 'kw' || key === 'kva') && /^m(w|va)/.test(u)) v *= 1000;
  else if ((key === 'vac' || key === 'vdc') && /^kv/.test(u)) v *= 1000;
  return equipVal(key, v);
}
const EQUIP_TYPE_RE = /센트럴|central|PCS/i;
function equipName(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 60); }
/* 저장본 보정: 모양이 다른 것은 버리고 숫자는 0 이상으로. 미리 등록하는 모델도 여기서 넣는다(bare 면 저장본에 있는 것만) */
function normalizeEquip(e, bare) {
  const arr = a => (Array.isArray(a) ? a.filter(x => x && typeof x === 'object').slice(0, EQUIP_MAX).map(x => Object.assign({}, x)) : []), src = { mods: arr(e && e.mods), invs: arr(e && e.invs) };
  const out = { mods: [], invs: [], seeded: (e && Array.isArray(e.seeded) ? e.seeded : []).map(String).slice(0, EQUIP_MAX) };
  if (!bare) equipSeed(src, out.seeded);
  src.mods.forEach(x => out.mods.push({ id: String(x.id || uid('m')), name: equipName(x.name), ...(equipName(x.ser) ? { ser: equipName(x.ser) } : {}), w: equipNum(x.w), l: equipNum(x.l), wd: equipNum(x.wd), vmp: equipNum(x.vmp), imp: equipNum(x.imp), isc: equipNum(x.isc), voc: equipNum(x.voc), be: equipSigned(x.be) }));
  src.invs.forEach(x => out.invs.push({ id: String(x.id || uid('i')), name: equipName(x.name), type: x.type === 'central' ? 'central' : 'string', kw: equipNum(x.kw), kva: equipNum(x.kva), vac: equipNum(x.vac), vdc: equipNum(x.vdc) }));
  return out;
}
function equipCount(e) { return e ? ((e.mods || []).length + (e.invs || []).length) : 0; }
function equipList(kind) { if (!S.cfg.equip) S.cfg.equip = normalizeEquip(null); return S.cfg.equip[EQUIP_KINDS[kind].key]; }
function equipSave() { Store.saveCfg(S.cfg); }
/* 고를 수 있는 항목인지: 모듈은 출력·길이·폭, 인버터는 정격 출력이 있어야 한다 */
function equipUsable(kind, x) { return kind === 'mod' ? x.w > 0 && x.l > 0 && x.wd > 0 : x.kw > 0; }
function equipSame(a, b) { return Math.abs((+a || 0) - (+b || 0)) < 1e-6; }
/* 이름만 다르고 정격·최대 출력·교류 전압이 같은 인버터인지 */
function equipTwin(a, b) { return (a.type === 'central') === (b.type === 'central') && ['kw', 'kva', 'vac'].every(k => equipSame(equipNum(a[k]), equipNum(b[k]))); }
/* 같은 모델(출력만 다른 항목)끼리 */
function equipKin(kind, ser) { return equipList(kind).filter(x => x.ser === ser); }
/* 설계 조건이 이 항목의 값 그대로인지 */
function equipFits(kind, x, d) {
  if (!equipUsable(kind, x)) return false;
  if (kind === 'mod') return equipSame(x.w, d.modW) && equipSame(x.l, d.modL) && equipSame(x.wd, d.modWd) && equipSame(x.vmp, d.modVmp) && equipSame(x.imp, d.modImp) && equipSame(x.isc, d.modIsc);
  if (x.type === 'central') return d.inv === 'central' && equipSame(x.kw, d.invKWc);
  return d.inv !== 'central' && equipSame(x.kw, d.invKWs) && equipSame(x.kva, d.invKva) && equipSame(x.vac, d.invVac);
}
/* 지금 설계 조건과 값이 같은 목록 항목(같은 값이 여럿이면 고를 때 적어 둔 이름과 같은 것) */
function equipCurrent(kind) {
  const d = S.P.design, hits = equipList(kind).filter(x => equipFits(kind, x, d)), nm = equipName(d[EQUIP_KINDS[kind].nameKey]);
  return hits.find(x => x.name === nm) || hits[0] || null;
}
/* 항목의 값을 설계 조건에 넣는다(센트럴 인버터는 최대 출력·교류 전압을 쓰지 않으므로 건드리지 않는다) */
function equipApply(kind, x) {
  const d = S.P.design;
  if (kind === 'mod') Object.assign(d, { modName: x.name, modW: x.w, modL: x.l, modWd: x.wd, modVmp: x.vmp, modImp: x.imp, modIsc: x.isc });
  else if (x.type === 'central') Object.assign(d, { invName: x.name, inv: 'central', invKWc: x.kw });
  else Object.assign(d, { invName: x.name, inv: 'string', invKWs: x.kw, invKva: x.kva, invVac: x.vac });
}
/* 지금 설계 조건의 값으로 만든 항목 */
function equipFromDesign(kind) {
  const d = S.P.design;
  if (kind === 'mod') return { id: uid('m'), name: '', w: equipNum(d.modW), l: equipNum(d.modL), wd: equipNum(d.modWd), vmp: equipNum(d.modVmp), imp: equipNum(d.modImp), isc: equipNum(d.modIsc), voc: 0, be: 0 };
  const cen = d.inv === 'central';
  return { id: uid('i'), name: '', type: cen ? 'central' : 'string', kw: equipNum(cen ? d.invKWc : d.invKWs), kva: cen ? 0 : equipNum(d.invKva), vac: cen ? 0 : equipNum(d.invVac), vdc: 0 };
}
function equipBlank(kind) { return kind === 'mod' ? { id: uid('m'), name: '', w: 0, l: 0, wd: 0, vmp: 0, imp: 0, isc: 0, voc: 0, be: 0 } : { id: uid('i'), name: '', type: 'string', kw: 0, kva: 0, vac: 0, vdc: 0 }; }
function equipTypeName(x) { return x.type === 'central' ? '센트럴' : '스트링'; }
function equipShort(kind, x) { return kind === 'mod' ? fmt(x.w, 1) + ' Wp' : equipTypeName(x) + ' ' + fmt(x.kw, 1) + ' kW'; }
function equipLabel(kind, x) { return equipUsable(kind, x) ? (x.name ? x.name + ' · ' : '') + equipShort(kind, x) : (x.name || '이름 없음') + ' · 값을 더 적어야 고를 수 있음'; }
function equipAutoName(kind, x) { return kind === 'mod' ? fmt(x.w, 1) + 'Wp 모듈' : fmt(x.kw, 1) + 'kW ' + equipTypeName(x) + ' 인버터'; }
function equipFreeName(kind, base) {
  const used = new Set(equipList(kind).map(x => x.name));
  if (!used.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!used.has(base + ' (' + i + ')')) return base + ' (' + i + ')';
  return base;
}
/* 한 줄 요약: 설계 조건에 들어가는 값 */
function equipSpec(kind, x) {
  if (kind === 'mod') {
    const e = [['vmp', 'Vmp', 'V'], ['imp', 'Imp', 'A'], ['isc', 'Isc', 'A']].filter(c => x[c[0]] > 0).map(c => c[1] + ' ' + fmt(x[c[0]], 2) + ' ' + c[2]);
    return fmt(x.w, 1) + ' Wp · ' + fmt(x.l, 3) + ' × ' + fmt(x.wd, 3) + ' m · ' + (e.length ? e.join(' · ') : '전기 사양은 적지 않음(배선 계획이 출력에 비례해 어림)');
  }
  if (x.type === 'central') return '센트럴 ' + fmt(x.kw, 1) + ' kW';
  const e = [x.kva > 0 ? '최대 ' + fmt(x.kva, 1) + ' kVA' : '', x.vac > 0 ? '교류 ' + fmt(x.vac, 1) + ' V' : ''].filter(Boolean);
  return '스트링 ' + fmt(x.kw, 1) + ' kW · ' + (e.length ? e.join(' · ') : '최대 출력·교류 전압은 적지 않음(배선 계획의 값을 씀)');
}
/* 잘못 적었을 법한 값: 배선 계획의 케이블 굵기를 좌우하므로 알려 준다 */
function equipIssues(kind, x) {
  const out = [];
  if (kind === 'mod') {
    if (x.w > 0 && x.vmp > 0 && x.imp > 0 && Math.abs(x.vmp * x.imp / x.w - 1) > 0.03) out.push(`Vmp × Imp = ${fmt(x.vmp * x.imp, 0)} W 로 출력 ${fmt(x.w, 1)} Wp 와 다릅니다`);
    if (x.isc > 0 && x.imp > 0 && x.isc < x.imp) out.push('Isc 가 Imp 보다 작습니다');
    if (x.voc > 0 && x.vmp > 0 && x.voc < x.vmp) out.push('Voc 가 Vmp 보다 작습니다');
  } else if (x.type === 'central') return out;
  else if (x.kw > 0 && x.kva > 0 && x.kva < x.kw) out.push(`최대 출력 ${fmt(x.kva, 1)} kVA 가 정격 ${fmt(x.kw, 1)} kW 보다 작아 배선 계획에 쓰이지 않습니다`);
  EQUIP_ELEC.filter(c => (c[0].indexOf('module') === 0) === (kind === 'mod')).forEach(c => {
    const v = x[c[2]];
    if (v > 0 && (v < c[5] || v > c[6])) out.push(`${c[3]} ${fmt(v, 2)} ${c[4]} 는 배선 계획이 받는 범위(${fmt(c[5])}~${fmt(c[6])} ${c[4]}) 밖이라 쓰이지 않습니다`);
  });
  return out;
}
/* 설계 조건에 직접 적은 값의 점검(상세 설계변수·전기 설계의 입력 아래에 보여 준다) */
function equipDesignNote(kind) {
  const list = equipIssues(kind, equipFromDesign(kind));
  return list.length ? ' · 확인: ' + list.join(' · ') : '';
}
/* 배선 계획에 넘길 전기 사양: 적어 둔 것만, 받는 범위 안의 값만. 인버터 값은 스트링 인버터일 때만(최대 출력은 정격 이상이어야 한다) */
function equipElec(d, invKW) {
  const o = {}, str = d.inv !== 'central';
  EQUIP_ELEC.forEach(c => {
    const v = +d[c[1]];
    if (!(isFinite(v) && v >= c[5] && v <= c[6])) return;
    if (c[0].indexOf('inverter') === 0 && (!str || (c[0] === 'inverterMaxKva' && v < invKW))) return;
    o[c[0]] = v;
  });
  return o;
}

/* ── 스트링당 모듈 수의 전압 한도 ──
   가장 추울 때의 스트링 개방전압 = 장수 × Voc × (1 + β × (저온 − 25)) 가 인버터 최대 입력 전압과 모듈 최대 시스템 전압(1,500 V)을 넘지 않아야 한다.
   저온은 -10℃, 온도계수를 적지 않은 모듈은 -0.25 %/℃ 로 본다(둘 다 가정). 목록에서 고른 모듈에 Voc 가 있을 때만 본다.
   넘을 때만 알려 주고 값은 바꾸지 않는다(장수를 바꾸면 테이블·파일 수도 함께 정해야 하므로). */
const EQUIP_VSYS = 1500;
function equipCold() { return -10; }
function equipOver() {
  const d = S.P.design, m = equipCurrent('mod'), i = equipCurrent('inv'), voc = m ? +m.voc || 0 : 0, vdc = i ? +i.vdc || 0 : 0;
  if (!(voc > 0)) return null;
  const n = Math.max(1, Math.round(+d.modPerStr || 26)), cold = equipCold(), one = voc * (1 - Math.abs(+m.be || 0.25) / 100 * (cold - 25));
  const lim = vdc > 0 ? Math.min(vdc, EQUIP_VSYS) : EQUIP_VSYS, max = Math.floor(lim / one + 1e-9);
  return n > max ? { kind: lim < EQUIP_VSYS ? 'inv' : 'mod', n, max, v: n * one, lim, cold } : null;
}
function equipOverHtml(kind) {
  const o = equipOver();
  return o && o.kind === kind ? `<span class="equip-over">스트링 ${fmt(o.n)}장의 개방전압이 ${fmt(o.cold)}℃에서 ${fmt(o.v, 0)} V · ${kind === 'inv' ? '인버터 최대 입력' : '최대 시스템 전압'} ${fmt(o.lim)} V 를 넘음 (${fmt(o.max)}장까지) <button type="button" class="link-btn" data-act="equipSer">스트링당 모듈 바꾸기</button></span>` : '';
}

/* ── 설계 조건 › 발전소: 목록에서 고르기 ── */
const EQUIP_SER = 'ser:';   // 고르기 칸에서 모델 한 줄의 값 앞머리
/* 모델을 고르면 지금 설계의 출력과 가장 가까운 것으로 */
function equipOfSer(kind, ser) {
  const w = +S.P.design.modW || 0;
  return equipKin(kind, ser).filter(x => equipUsable(kind, x)).reduce((a, x) => (!a || Math.abs(x.w - w) < Math.abs(a.w - w) ? x : a), null);
}
function equipField(kind) {
  const K = EQUIP_KINDS[kind], d = S.P.design, list = equipList(kind), cur = equipCurrent(kind);
  const opt = (v, label, on, ok) => `<option value="${esc(v)}"${on ? ' selected' : ''}${ok ? '' : ' disabled'}>${esc(label)}</option>`, seen = new Set();
  // 출력만 다른 항목은 모델 한 줄로 묶고, 출력은 옆 칸에서 고른다
  const opts = (cur ? '' : opt('', '직접 입력', 1, 1)) + list.map(x => {
    if (!x.ser) return opt(x.id, equipLabel(kind, x), cur && cur.id === x.id, equipUsable(kind, x));
    if (seen.has(x.ser)) return '';
    seen.add(x.ser);
    return opt(EQUIP_SER + x.ser, x.ser, cur && cur.ser === x.ser, equipKin(kind, x.ser).some(y => equipUsable(kind, y)));
  }).join('');
  const kin = cur && cur.ser ? equipKin(kind, cur.ser).filter(x => equipUsable(kind, x)) : [];
  const bins = kin.length ? `<select class="sel bin" id="equip-${kind}-w" data-equip="${kind}" aria-label="${K.label} 출력">${kin.map(x => opt(x.id, fmt(x.w, 1) + ' Wp', x.id === cur.id, 1)).join('')}</select>` : '';
  let hint;
  if (cur) hint = esc(equipSpec(kind, cur));
  else if (!list.length) hint = `자주 쓰는 ${K.label}의 사양을 목록에 적어 두면 다음부터 여기서 고릅니다. ‘목록에 추가’를 누르면 지금 값이 목록에 들어갑니다.`;
  else {
    const nm = equipName(d[K.nameKey]), was = list.find(x => x.name && x.name === nm);
    hint = was ? `‘${esc(was.name)}’에서 값을 고친 상태입니다. 목록에서 다시 고르면 목록의 값으로 돌아갑니다.` : '목록에 없는 값을 직접 넣은 상태입니다.';
  }
  return `<div class="field equip-field" data-kind="${kind}"><label for="equip-${kind}">${K.label} 고르기</label>
        <div class="equip-pick"><select class="sel" id="equip-${kind}" data-equip="${kind}">${opts}</select>${bins}${cur ? '' : `<button type="button" class="btn sm" data-act="equipKeep" data-kind="${kind}">목록에 추가</button>`}<button type="button" class="btn sm" data-act="equipEdit" data-kind="${kind}">목록 편집</button></div>
        <span class="hint">${hint}${equipOverHtml(kind)}</span></div>`;
}
/* 값을 직접 고치면(또는 다른 데서 설계 조건이 바뀌면) ‘고르기’ 칸도 바로 따라 바뀐다: 화면을 다시 그리지 않는 갱신(paint)에서 부른다 */
function paintEquip() {
  if (S.tab !== 'design') return;
  ['mod', 'inv'].forEach(kind => {
    const el = $(`#panel .equip-field[data-kind="${kind}"]`);
    if (!el || el.contains(document.activeElement)) return;
    const box = document.createElement('div'); box.innerHTML = equipField(kind);
    const next = box.firstElementChild;
    if (next && next.innerHTML !== el.innerHTML) el.replaceWith(next);
  });
}
function equipPick(kind, id) {
  const K = EQUIP_KINDS[kind], x = id.indexOf(EQUIP_SER) === 0 ? equipOfSer(kind, id.slice(EQUIP_SER.length)) : equipList(kind).find(v => v.id === id);
  if (!x || !equipUsable(kind, x)) { renderPanel(); return; }
  const prev = {}; K.keys.forEach(k => { prev[k] = S.P.design[k]; });
  equipApply(kind, x);
  recompute(); touch(); render();
  toast(`${K.label}: ‘${x.name || equipShort(kind, x)}’의 값을 넣었습니다`, '되돌리기', () => { Object.assign(S.P.design, prev); recompute(); touch(); render(); });
}
document.addEventListener('change', e => {
  const el = e.target;
  if (el && el.matches && el.matches('select[data-equip]')) equipPick(el.dataset.equip, el.value);
});
/* 지금 설계 값을 목록에 넣는다. 목록에 없던 값이면 이 견적이 그 항목을 쓰는 것으로 적어 둔다 */
function equipAddFromDesign(kind) {
  const K = EQUIP_KINDS[kind], d = S.P.design, list = equipList(kind), x = equipFromDesign(kind);
  if (!equipUsable(kind, x)) { toast(kind === 'mod' ? '모듈 출력·길이·폭을 먼저 넣으세요' : '인버터 용량을 먼저 넣으세요'); return null; }
  if (list.length >= EQUIP_MAX) { toast(`목록에는 ${EQUIP_MAX}개까지 담을 수 있습니다`); return null; }
  const cur = equipCurrent(kind);
  x.name = equipFreeName(kind, (!cur && equipName(d[K.nameKey])) || equipAutoName(kind, x));
  list.push(x); equipSave();
  if (!cur && d[K.nameKey] !== x.name) { d[K.nameKey] = x.name; touch(); }
  return x;
}
function equipAct(act, el) {
  const kind = el && el.dataset && EQUIP_KINDS[el.dataset.kind] ? el.dataset.kind : null;
  if (act === 'equipEdit' && kind) openEquipDialog(kind);
  else if (act === 'equipSer') {
    S.tab = 'elec'; try { sessionStorage.setItem(LS + 'tab', S.tab); } catch (e) { /* 무시 */ }
    render(); const f = document.getElementById('f-design-modPerStr'); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); f.select(); }
  } else if (act === 'equipKeep' && kind) { const x = equipAddFromDesign(kind); if (x) { renderPanel(); openEquipDialog(kind, x.id); } }
  else return false;
  return true;
}

/* ── 목록 편집 창 ── */
function equipRowHtml(kind, x, isCur) {
  const K = EQUIP_KINDS[kind];
  const num = c => `<td class="n"><input class="cell num${c[4] && !(x[c[0]] > 0) ? ' need' : ''}" inputmode="decimal" autocomplete="off" data-eq="${c[0]}" value="${x[c[0]] ? esc(fmt(x[c[0]], c[3])) : ''}" placeholder="${c[4] ? '필수' : '–'}" aria-label="${c[1]} (${c[2]})"></td>`;
  const type = kind === 'inv' ? `<td><select class="sel equip-type" data-eq="type" aria-label="형식"><option value="string"${x.type !== 'central' ? ' selected' : ''}>스트링</option><option value="central"${x.type === 'central' ? ' selected' : ''}>센트럴</option></select></td>` : '';
  return `<tr data-eid="${esc(x.id)}" class="${(isCur ? 'cur ' : '') + (x.ser ? 'kin' : '')}"><td class="eq-name"><input class="cell" data-eq="name" autocomplete="off" maxlength="60" value="${esc(x.name)}" placeholder="제조사 · 형식" aria-label="이름"></td>${type}${K.cols.map(num).join('')}
      <td class="row-act">${isCur ? EQUIP_USED : `<button type="button" class="btn sm" data-e="use"${equipUsable(kind, x) ? '' : ' disabled'}>이 견적에 쓰기</button>`}<button type="button" class="icon-btn" data-e="del" title="삭제" aria-label="${esc(x.name || '이름 없음')} 삭제">✕</button></td></tr>`;
}
/* 모델 한 줄: 출력은 범위로, 나머지는 모든 출력에서 같은 값(크기·온도계수)만 보여 준다 */
function equipSerHtml(kind, ser, kin, cur) {
  const open = !!EQUIP_OPEN[ser], span = c => {
    const v = kin.map(x => +x[c[0]] || 0), a = Math.min(...v), b = Math.max(...v);
    return a === b ? (a ? fmt(a, c[3]) : '') : c[0] === 'w' ? fmt(a, c[3]) + '~' + fmt(b, c[3]) : '';
  };
  const cols = EQUIP_KINDS[kind].cols;
  return `<tr class="ser" data-ser="${esc(ser)}"><td class="eq-name"><button type="button" class="eq-tog" data-e="open" aria-expanded="${open}">${esc(ser)}</button></td>${kind === 'inv' ? '<td></td>' : ''}${cols.map(c => `<td class="n">${span(c)}</td>`).join('')}
      <td class="row-act">${cur && cur.ser === ser && !open ? EQUIP_USED : ''}<button type="button" class="icon-btn" data-e="del" title="삭제" aria-label="${esc(ser)} 삭제">✕</button></td></tr>`;
}
function equipRows(kind, cur) {
  const seen = new Set(), one = x => equipRowHtml(kind, x, !!cur && cur.id === x.id);
  return equipList(kind).map(x => {
    if (!x.ser) return one(x);
    if (seen.has(x.ser)) return '';
    seen.add(x.ser);
    const kin = equipKin(kind, x.ser);
    return equipSerHtml(kind, x.ser, kin, cur) + (EQUIP_OPEN[x.ser] ? kin.map(one).join('') : '');
  }).join('');
}
function equipWarnHtml(kind) {
  return equipList(kind).map(x => { const w = equipIssues(kind, x); return w.length ? `<div>${esc(x.name || '이름 없음')}: ${esc(w.join(' · '))}</div>` : ''; }).join('');
}
function openEquipDialog(kind, focusId) {
  const K = EQUIP_KINDS[kind], list = equipList(kind), cur = equipCurrent(kind);
  Equip.track[kind] = cur ? cur.id : '';
  const at = focusId && list.find(x => x.id === focusId); if (at && at.ser) EQUIP_OPEN[at.ser] = true;
  const head = '<th>이름</th>' + (kind === 'inv' ? '<th>형식</th>' : '') + K.cols.map(c => `<th class="n">${c[1]} (${c[2]})</th>`).join('') + '<th></th>';
  const help = kind === 'mod'
    ? '출력·길이·폭은 꼭 적습니다(길이·폭을 mm 로 적으면 m 로 바꿉니다). Vmp·Imp·Isc 는 배선 계획의 스트링 케이블 굵기·전압강하 계산에 쓰이며, Vmp 와 Imp 는 하나만 적으면 나머지를 출력에서 정하고, 모두 비워 두면 배선 계획이 어림합니다.'
    : '정격 출력은 꼭 적습니다. 스트링 인버터의 최대 출력(kVA)과 교류 전압은 배선 계획의 저압 케이블 전류 계산에 쓰이며, 비워 두면 배선 계획의 값을 씁니다. 센트럴 인버터는 정격 출력만 씁니다.';
  openDialog(`<h3>${K.label} 목록</h3>
    <p class="equip-help">${help} 목록은 이 PC 에 저장되고, 고른 값은 견적에 복사됩니다(목록을 고쳐도 다른 견적은 그대로). 엑셀에서 표와 같은 열 순서로 여러 줄을 복사해 붙여 넣을 수 있습니다.</p>
    ${list.length ? `<div class="tbl-wrap"><table class="t equip" data-kind="${kind}"><thead><tr>${head}</tr></thead><tbody>${equipRows(kind, cur)}</tbody></table></div>` : `<div class="equip-empty">아직 적어 둔 ${K.label}이 없습니다. 아래 단추로 추가하세요.</div>`}
    <div class="equip-warn" id="equipWarn">${equipWarnHtml(kind)}</div>
    <div class="actions"><button type="button" class="btn" data-e="keep">＋ 지금 설계 값으로 추가</button><button type="button" class="btn" data-e="add">＋ 빈 줄 추가</button><span style="flex:1"></span><button type="button" class="btn primary" data-e="close">완료</button></div>`, dlg => {
    dlg.classList.add('equip-dlg'); dlg.dataset.equip = kind;
    if (focusId) { const f = $(`tr[data-eid="${focusId}"] input[data-eq="name"]`, dlg); if (f) { f.focus(); f.select(); } }
    dlg.addEventListener('change', e => {
      const el = e.target, key = el.dataset && el.dataset.eq, tr = el.closest && el.closest('tr[data-eid]');
      if (!key || !tr) return;
      const x = list.find(v => v.id === tr.dataset.eid); if (!x) return;
      if (key === 'name') { x.name = equipName(el.value); el.value = x.name; }
      else if (key === 'type') x.type = el.value === 'central' ? 'central' : 'string';
      else { const c = K.cols.find(v => v[0] === key); if (!c) return; x[key] = equipRead(key, el.value); el.value = x[key] ? fmt(x[key], c[3]) : ''; el.classList.toggle('need', !!c[4] && !(x[key] > 0)); }
      equipChanged(kind, [x], dlg);
    });
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-e]'); if (!b || b.disabled) return;
      const act = b.dataset.e, tr = b.closest('tr[data-eid]'), i = tr ? list.findIndex(v => v.id === tr.dataset.eid) : -1;
      const ser = b.closest('tr.ser') ? b.closest('tr.ser').dataset.ser : '';
      if (ser && act === 'open') {
        EQUIP_OPEN[ser] = !EQUIP_OPEN[ser];
        $('table.equip tbody', dlg).innerHTML = equipRows(kind, equipCurrent(kind));
        const again = Array.from(dlg.querySelectorAll('tr.ser')).find(r => r.dataset.ser === ser); if (again) $('.eq-tog', again).focus();
        return;
      }
      if (ser && act === 'del') {
        const gone = equipKin(kind, ser), first = list.indexOf(gone[0]);
        gone.forEach(x => list.splice(list.indexOf(x), 1)); equipSave(); renderPanel(); openEquipDialog(kind);
        toast(`‘${ser}’을(를) 목록에서 지웠습니다`, '되돌리기', () => { const now = equipList(kind); now.splice(Math.min(first, now.length), 0, ...gone); equipSave(); renderPanel(); if ($(`.equip-dlg[data-equip="${kind}"]`)) openEquipDialog(kind); });
        return;
      }
      if (act === 'close') { closeDialog(); renderPanel(); return; }
      if (act === 'add') {
        if (list.length >= EQUIP_MAX) { toast(`목록에는 ${EQUIP_MAX}개까지 담을 수 있습니다`); return; }
        const x = equipBlank(kind); list.push(x); equipSave(); renderPanel(); openEquipDialog(kind, x.id); return;
      }
      if (act === 'keep') { const x = equipAddFromDesign(kind); if (x) { renderPanel(); openEquipDialog(kind, x.id); } return; }
      if (i < 0) return;
      const x = list[i];
      if (act === 'use') {
        if (!equipUsable(kind, x)) return;
        const prev = {}; K.keys.forEach(k => { prev[k] = S.P.design[k]; });
        equipApply(kind, x); recompute(); touch(); render(); openEquipDialog(kind);
        toast(`${K.label}: ‘${x.name || equipShort(kind, x)}’의 값을 넣었습니다`, '되돌리기', () => { Object.assign(S.P.design, prev); recompute(); touch(); closeDialog(); render(); });
      } else if (act === 'del') {
        list.splice(i, 1); equipSave(); renderPanel(); openEquipDialog(kind);
        toast(`‘${x.name || equipShort(kind, x)}’을(를) 목록에서 지웠습니다`, '되돌리기', () => { const now = equipList(kind); now.splice(Math.min(i, now.length), 0, x); equipSave(); renderPanel(); if ($(`.equip-dlg[data-equip="${kind}"]`)) openEquipDialog(kind); });
      }
    });
  });
}
/* 목록 항목을 고친 뒤: 저장하고, 이 견적이 쓰던 항목이면 견적의 값도 따라 바꾼다 */
function equipChanged(kind, rows, dlg) {
  equipSave();
  const t = rows.find(x => x.id === Equip.track[kind]);
  if (t && equipUsable(kind, t)) { equipApply(kind, t); recompute(); touch(); }
  renderPanel();
  if (!dlg || !dlg.isConnected) return;
  rows.forEach(x => { const u = $(`tr[data-eid="${x.id}"] [data-e="use"]`, dlg); if (u) u.disabled = !equipUsable(kind, x); });
  const w = $('#equipWarn', dlg); if (w) w.innerHTML = equipWarnHtml(kind);
}
/* 엑셀에서 복사한 여러 칸을 붙여 넣는다: 커서가 있는 칸부터 오른쪽·아래로 채우고, 줄이 모자라면 새 줄을 만든다.
   - 인버터 표: 이름 칸에서 붙여 넣는데 둘째 칸이 숫자면 ‘형식’ 열이 없는 표로 보고 정격 출력부터 채운다(새 줄은 1,000 kW 이상이면 센트럴)
   - 숫자 칸에 숫자가 하나도 없는 줄(표의 머리글)은 건너뛴다 */
document.addEventListener('paste', e => {
  const el = e.target;
  if (!el || !el.matches || !el.matches('table.equip input.cell')) return;
  const text = e.clipboardData && e.clipboardData.getData('text/plain'); if (!text) return;
  const cell = v => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
  const grid = parseTSV(text).map(r => r.map(cell)).filter(r => r.some(c => c !== ''));
  if (!grid.length || (grid.length === 1 && grid[0].length === 1)) return;   // 한 칸은 그냥 붙여넣기
  e.preventDefault();
  const table = el.closest('table'), kind = table.dataset.kind, K = EQUIP_KINDS[kind], list = equipList(kind);
  let keys = ['name'].concat(kind === 'inv' ? ['type'] : [], K.cols.map(c => c[0]));
  const at = keys.indexOf(el.dataset.eq), from = list.find(v => v.id === el.closest('tr').dataset.eid);
  if (at < 0 || !from) return;
  const kin = list.filter(v => (v.ser || '') === (from.ser || '')), start = kin.indexOf(from);   // 같은 모델(낱개는 낱개) 안에서만 아래로
  if (kind === 'inv' && at === 0 && grid.some(r => /^\d/.test(r[1] || ''))) keys = keys.filter(k => k !== 'type');
  let n = 0, added = 0, skipped = 0, full = false;
  grid.forEach(cols => {
    const got = {}; let numCells = 0, nums = 0;
    cols.forEach((v, c) => {
      const k = keys[at + c]; if (!k) return;
      if (k === 'name') got.name = equipName(v);
      else if (k === 'type') { if (v !== '') got.type = EQUIP_TYPE_RE.test(v) ? 'central' : 'string'; }
      else if (v !== '') { numCells++; const num = equipRead(k, v); if (num) { got[k] = num; nums++; } }
    });
    if (numCells && !nums) { skipped++; return; }
    let x = kin[start + n];
    if (!x) {
      if (list.length >= EQUIP_MAX) { full = true; return; }
      x = equipBlank(kind); if (from.ser) x.ser = from.ser; if (kind === 'inv' && !got.type && got.kw >= 1000) x.type = 'central';
      list.push(x); kin.push(x); added++;
    }
    Object.assign(x, got); n++;
  });
  equipChanged(kind, kin.slice(start, start + n), null);
  openEquipDialog(kind);
  toast(`${n}줄 붙여넣기${added ? ' · 새 항목 ' + added + '개' : ''}${skipped ? ' · 숫자가 없는 줄 ' + skipped + '개는 건너뜀' : ''}${full ? ` · 목록은 ${EQUIP_MAX}개까지` : ''}`);
});
