/* ───────────── 계산 엔진 ───────────── */

/* 안전한 수식 계산기: 숫자, 변수, + - * / ^, 괄호, ceil/floor/round/min/max/abs/sqrt */
const EXPR_FN = { ceil: Math.ceil, floor: Math.floor, round: Math.round, min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt };
function evalExpr(src, vars) {
  const s = String(src == null ? '' : src).trim();
  if (s === '') return 0;
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const fail = msg => { throw new Error(msg); };
  function primary() {
    ws();
    const c = s[i];
    if (c === '(') { i++; const v = add(); ws(); if (s[i] !== ')') fail('괄호가 닫히지 않았습니다'); i++; return v; }
    if (/[0-9.]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+(e[+-]?\d+)?/i.exec(s.slice(i)) || /^[0-9]+\.?/.exec(s.slice(i));
      if (!m) fail('숫자 형식 오류');
      i += m[0].length; return parseFloat(m[0]);
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i)); i += m[0].length;
      const name = m[0]; ws();
      if (s[i] === '(') {
        if (!EXPR_FN[name]) fail('알 수 없는 함수: ' + name);
        i++; const args = [];
        ws(); if (s[i] !== ')') { for (;;) { args.push(add()); ws(); if (s[i] === ',') { i++; continue; } break; } }
        if (s[i] !== ')') fail('함수 괄호 오류'); i++;
        return EXPR_FN[name].apply(null, args);
      }
      if (!(name in vars)) fail('알 수 없는 변수: ' + name);
      return +vars[name];
    }
    fail('수식 해석 오류');
  }
  function unary() { ws(); if (s[i] === '-') { i++; return -unary(); } if (s[i] === '+') { i++; return unary(); } return pow(); }
  function pow() { const b = primary(); ws(); if (s[i] === '^') { i++; return Math.pow(b, unary()); } return b; }
  function mul() { let v = unary(); for (;;) { ws(); if (s[i] === '*') { i++; v *= unary(); } else if (s[i] === '/') { i++; v /= unary(); } else return v; } }
  function add() { let v = mul(); for (;;) { ws(); if (s[i] === '+') { i++; v += mul(); } else if (s[i] === '-') { i++; v -= mul(); } else return v; } }
  const v = add(); ws();
  if (i < s.length) fail('수식 끝에 해석할 수 없는 문자');
  return v;
}

/* 설계조건 → 물량 변수 */
const VAR_INFO = {
  dcWp: ['DC 설치용량', 'Wp'], dcMWp: ['DC 설치용량', 'MWp'], acKW: ['AC 용량', 'kW'], acMW: ['AC 용량', 'MWac'],
  modules: ['모듈 수량', '장'], strings: ['스트링 수', '개'], inverters: ['인버터', '대'], tables: ['테이블/트래커', '개'],
  piles: ['파일', '본'], combiners: ['접속반', '면'], stations: ['MV 스테이션', '기'], stationKVA: ['스테이션 용량 합계', 'kVA'], plants: ['단위 발전소 (나눈 단지)', '개'],
  feeders: ['MV 피더', '회선'], mvPanels: ['22.9kV 배전반', '면'], mptN: ['주변압기', '대'], mptMVA: ['주변압기 용량 합계', 'MVA'],
  gisBays: ['GIS', 'bay'], circuits: ['22.9kV 전용선로', '회선'], lineKm: ['연계 선로', 'km'],
  dcCableM: ['DC 케이블', 'm'], dcMainM: ['DC 간선', 'm'], lvCableM: ['AC 저압 케이블', 'm'], mvCableM: ['MV 케이블', 'm'], trenchM: ['트렌치', 'm'],
  areaM2: ['부지면적', '㎡'], areaHa: ['부지면적', 'ha'], areaPy: ['부지면적', '평'], fenceM: ['울타리', 'm'], roadM: ['내부도로', 'm'], drainM: ['배수로', 'm'],
  earthM3: ['토공량', '㎥'], slopeM2: ['사면보호', '㎡'], slopePy: ['사면보호', '평'], omBldgPy: ['관리동', '평'], storePy: ['창고', '평'], ponds: ['침사지', '개소'], gates: ['출입문', '개소'], cctv: ['CCTV', '대'], weather: ['기상관측', '식'],
  accessM: ['진입도로', 'm'], omBldgM2: ['관리동', '㎡'], storeM2: ['창고', '㎡'], containers: ['컨테이너', 'FEU'], months: ['공사기간', '개월'], staff: ['현장 관리 인력', '명'],
  isString: ['스트링 방식', '0/1'], isCentral: ['센트럴 방식', '0/1'], mptUnitMVA: ['주변압기 1대 용량', 'MVA'],
  v229: ['22.9kV 연계', '0/1'], v154: ['154kV 연계', '0/1'], v345: ['345kV 연계', '0/1'], isHV: ['송전급 연계', '0/1'], lineOH: ['가공 선로', '0/1'], lineUG: ['지중 선로', '0/1'],
};

/* 내역 단가 끝수: 1,000원 이상은 원 단위, 그 미만은 소수 둘째 자리 */
/* 엑셀 ROUND와 같은 반올림: 0.5는 0에서 먼 쪽, 부동소수 오차(…4999999)는 15자리에서 정리 */
function roundTo(x, d) {
  if (!isFinite(x)) return x;
  const f = Math.pow(10, d || 0), v = +(Math.abs(x) * f).toPrecision(15);
  return Math.sign(x) * Math.round(v) / f;
}
function roundUnit(u) { return Math.abs(u) >= 1000 ? roundTo(u, 0) : roundTo(u, 2); }

const MPT_STD = [20, 30, 45, 60, 80, 100, 120, 150, 200, 250, 300];
function pos(v, dflt) { v = +v; return isFinite(v) && v > 0 ? v : dflt; }
function nn(v) { v = +v; return isFinite(v) && v >= 0 ? v : 0; }

/* ── 지면피복률(GCR): 직접 넣은 값, 또는 모듈 경사각에서 계산한 값 ──
   경사각으로 계산: 동짓날 정오 앞뒤로 (그림자 없는 시간 ÷ 2) 동안 앞 행의 그림자가 뒤 행에 닿지 않는 가장 좁은 행 간격을 쓴다.
     행 간격 ÷ 경사면 길이 = cos θ + sin θ × cos γ ÷ tan α      θ 경사각 · α 태양 고도 · γ 정남에서 잰 태양 방위 (그 시간대의 양 끝 시각)
     GCR = 경사면 길이 ÷ 행 간격 = 모듈 면적 ÷ 어레이가 차지하는 땅
   정남향 고정식, 평지 기준. 시각은 태양시(우리나라 시계로는 30분쯤 늦다). 동지에는 정오에서 멀수록 그림자가 북쪽으로 길어지므로 양 끝 시각이 기준이 된다. */
const GCR_MIN = 0.05, GCR_MAX = 0.95, SOLSTICE_DEC = -23.44;
function sunAtSolstice(latDeg, hoursFromNoon) {
  const r = Math.PI / 180, phi = latDeg * r, dec = SOLSTICE_DEC * r, w = 15 * hoursFromNoon * r;
  const alt = Math.asin(Math.max(-1, Math.min(1, Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(w))));
  const den = Math.cos(alt) * Math.cos(phi);
  const cosG = den > 1e-9 ? Math.max(-1, Math.min(1, (Math.sin(alt) * Math.sin(phi) - Math.sin(dec)) / den)) : 1;
  return { alt: alt / r, az: Math.acos(cosG) / r };
}
function tiltSpec(d) {   // 입력을 계산이 깨지지 않는 범위로: 경사각 0~60°, 위도 0~60°, 시간 0~10
  const num = (v, lo, hi, dflt) => { v = (v === '' || v == null) ? NaN : +v; return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt; };
  return { tilt: num(d.tilt, 0, 60, 20), lat: num(d.lat, 0, 60, 36), hr: num(d.shadeHr, 0, 10, 6) };
}
function gcrFromTilt(tiltDeg, latDeg, shadeHr) {
  const r = Math.PI / 180, s = sunAtSolstice(latDeg, shadeHr / 2);
  if (!(s.alt > 0.5)) return GCR_MIN;   // 그 시각에 해가 지평선 근처라 그림자가 끝없이 길다
  const k = Math.cos(tiltDeg * r) + Math.sin(tiltDeg * r) * Math.cos(s.az * r) / Math.tan(s.alt * r);
  return Math.min(GCR_MAX, Math.max(GCR_MIN, 1 / k));
}
function gcrOf(d) {
  if (d.gcrBy === 'tilt') { const t = tiltSpec(d); return gcrFromTilt(t.tilt, t.lat, t.hr); }
  return Math.min(GCR_MAX, pos(d.gcr, 0.4));
}

// 개별 발전소에서 남은 용량을 다른 발전소의 한 스트링으로 합하지 않는다.
function plantBlocks(d) {
  if (d.plantBy !== 'custom') return null;
  const amounts=d.plantSizes, central=d.inv==='central';
  if (!Array.isArray(amounts) || amounts.length<2 || amounts.length>400 ||
    amounts.some(v=>!Number.isFinite(v)||v<=0||v>500))return null;
  const per=Math.max(1,Math.round(pos(d.modPerStr,26))), wp=pos(d.modW,640)*per;
  const kw=central?pos(d.invKWc,4400):pos(d.invKWs,350);
  const kva=1000*(central?pos(d.mvaC,4.4):pos(d.mvaS,6.6));
  const perStation=Math.max(1,Math.floor(kva/kw+1e-9));
  return amounts.map(mw=>{
    const strings=Math.floor(mw*1e6/wp+1e-9);
    const dc=strings*wp/1000;
    const inv=Math.max(1,Math.floor(dc/kw+1e-9));
    const devices=central?Math.ceil(strings/Math.max(1,Math.round(pos(d.strPerCB,24)))):inv;
    const stations=central?Math.ceil(dc/kva-1e-9):Math.ceil(inv/perStation);
    return {mw,strings,inv,devices,stations};
  });
}
function blockIssue(d,parts) {
  if(!parts)return '발전소별 용량 2~400개 입력';
  if(Math.abs(parts.reduce((n,b)=>n+b.mw,0)-d.dcMWp)>1e-7)return '분할 합계와 목표 DC 불일치';
  const i=parts.findIndex(b=>b.strings<b.devices || b.devices<b.stations || !b.strings);
  if(i>=0)return (i+1)+'번 발전소 · 스트링 수와 기기 용량 확인';
  if(parts.reduce((n,b)=>n+b.stations,0)>400)return '수배전반 400기 초과';
  return '';
}
function derive(d) {
  const V = {};
  const isFixed = 1, isTracker = 0;   // 국내: 고정식만 사용
  const isCentral = d.inv === 'central' ? 1 : 0, isString = 1 - isCentral;
  const v229 = d.gridKV === '22.9' ? 1 : 0, v345 = d.gridKV === '345' ? 1 : 0, v154 = (!v229 && !v345) ? 1 : 0;
  const isHV = v154 || v345 ? 1 : 0;
  const lineUG = d.lineType === 'ug' ? 1 : 0, lineOH = 1 - lineUG;
  const modW = pos(d.modW, 640), perStr = Math.max(1, Math.round(pos(d.modPerStr, 26)));
  // 단위 발전소로 나눈 단지(plantBy = 'unit'): 발전소마다 따로 스트링·인버터·수배전반을 잡고 발전소 수를 곱한다.
  // 한 발전소면 plants = 0 이고 나누는 수 k = 1 이라 예전 식과 같다.
  const blocks=plantBlocks(d), sum=fn=>blocks.reduce((s,b)=>s+fn(b),0);
  const plants = blocks ? blocks.length : d.plantBy === 'unit' ? Math.max(1, Math.ceil(pos(d.dcMWp, 1) / pos(d.unitMW, 1) - 1e-9)) : 0;
  const k = plants || 1;
  // 설비용량(나눈 단지는 발전소 하나의 몫)을 넘지 않는 최대: 스트링·인버터 모두 내림
  const strU = Math.max(1, Math.floor(pos(d.dcMWp, 1) / k * 1e6 / (modW * perStr) + 1e-9));
  const strings = blocks ? sum(b=>b.strings) : k * strU;
  const modules = strings * perStr;
  const dcWp = modules * modW;
  const dcMWp = dcWp / 1e6;
  const invKW = isString ? pos(d.invKWs, 350) : pos(d.invKWc, 4400);
  const dcU = dcWp / k / 1000;                       // 발전소 하나의 모듈 용량 (kW)
  const invFit = Math.floor(dcU / invKW + 1e-9);     // 국내: DC/AC = 1, 인버터 ≤ 모듈 용량
  // 인버터 대수: 자동이면 모듈 용량을 넘지 않는 최대. 무효전력 여유 등으로 더 넣을 때는 직접 정한 대수를 쓴다
  // (나눈 단지는 발전소 하나당 invPer, 한 발전소는 전체 대수 invAll. 0 이면 자동)
  const invSet = blocks ? 0 : Math.max(0, Math.round(nn(plants ? d.invPer : d.invAll)));
  const invU = invSet > 0 ? invSet : Math.max(1, invFit);
  const inverters = blocks ? sum(b=>b.inv) : k * invU;
  // 나눈 단지에서 인버터 한 대가 발전소 하나의 모듈 용량보다 크면 교류 용량은 모듈 용량까지만 본다(인버터 용량을 줄여야 하는 경우)
  const acKW = blocks ? inverters * invKW : k * (plants && invFit < 1 && !invSet ? dcU : invU * invKW), acMW = acKW / 1000;
  // 내보내는 유효전력은 모듈 용량까지다: 인버터를 더 넣어도 늘지 않는다(주변압기와 전용선로 회선은 이 값으로 잡는다)
  const outMW = (blocks ? sum(b=>Math.min(b.inv*invKW,b.strings*modW*perStr/1000)) : Math.min(acKW, dcWp / 1000)) / 1000;
  const perTbl = pos(d.tblFixed, 52);
  const tables = blocks ? sum(b=>Math.ceil(b.strings*perStr/perTbl)) : k * Math.ceil(strU * perStr / perTbl);
  const piles = tables * Math.round(nn(d.pileFixed));
  const combiners = isCentral ? (blocks ? sum(b=>b.devices) : k * Math.ceil(strU / pos(d.strPerCB, 24))) : 0;
  // 스테이션(수배전반) 1기 용량: 나눈 단지는 발전소마다 1기이고, 그 발전소의 인버터 정격 합을 덮는 값(0.1 MVA 올림)
  const mvaIn = isString ? pos(d.mvaS, 6.6) : pos(d.mvaC, 4.4);
  // (인버터를 더 넣은 경우에는 모듈 용량 ÷ 설계 역률까지만 본다)
  const mva = blocks ? mvaIn : plants ? Math.max(0.1, Math.ceil(Math.min(acKW / k, dcU / Math.min(1, pos(d.pf, 0.95))) / 100 - 1e-9) / 10) : mvaIn;
  // 배선 계획을 반영했으면 스테이션·피더 수와 트렌치 길이는 그 결과를 쓴다.
  // 반영한 뒤 설비용량이 바뀌면 다시 반영할 때까지 용량에 비례해 환산한다.
  const wire = d.wire && d.wire.on ? d.wire : null;
  const wireScale = wire && wire.baseWp > 0 ? dcWp / wire.baseWp : 1;
  const stations = blocks ? sum(b=>b.stations) : plants ? plants : wire && wire.stations > 0 ? Math.max(1, Math.round(wire.stations * wireScale)) : Math.ceil(acKW / (mva * 1000) - 1e-9);
  const stationKVA = stations * mva * 1000;
  // 피더: 배선 계획 값, 없으면 '피더당 스테이션'. 나눈 단지는 작은 수배전반이 많으므로 같은 피더 용량(피더당 스테이션 × 스테이션 용량 입력값)에 들어가는 만큼 묶는다
  const stPerFeeder = plants ? Math.max(1, Math.floor(pos(d.stPerFeeder, 5) * mvaIn / mva + 1e-9)) : pos(d.stPerFeeder, 5);
  const feeders = wire && wire.feeders > 0 ? Math.max(1, Math.ceil(wire.feeders * wireScale - 1e-9)) : blocks ? sum(b=>Math.ceil(b.stations/stPerFeeder)) : Math.ceil(stations / stPerFeeder);
  // 주변압기: 필요 용량(AC ÷ 역률)을 1대 최대 용량 이하로 나눠 표준 용량으로 올림
  const mptReq = outMW / pos(d.pf, 0.95);
  const mptN = isHV ? Math.max(1, Math.ceil(mptReq / pos(d.mptUnit, 150) - 1e-9)) : 0;
  const mptUnitMVA = isHV ? (MPT_STD.find(s => s >= mptReq / mptN - 1e-9) || Math.ceil(mptReq / mptN)) : 0;
  const mptMVA = mptN * mptUnitMVA;
  const gisBays = isHV ? Math.round(nn(d.lineBays)) + mptN : 0;
  const mvPanels = feeders + (isHV ? mptN : 1) + Math.round(nn(d.auxPanels));
  const circuits = v229 ? Math.ceil(outMW / pos(d.mvCircuitMW, 10) - 1e-9) : 0;
  const moduleArea = modules * pos(d.modL, 2.382) * pos(d.modWd, 1.134);
  // 부지면적 = 어레이가 차지하는 땅(모듈 면적 ÷ GCR) × (1 + 부대면적 비율).
  // 배선 계획을 반영했고 그 부지(어레이 + 도로·이격)가 더 넓으면 그 값을 쓴다: 부대면적 비율이 도로·이격을 담지 못하는 경우다.
  const gcr = gcrOf(d);
  const areaCalc = moduleArea / gcr * (1 + nn(d.areaExtra));
  const areaPlan = wire && wire.areaM2 > 0 ? wire.areaM2 * wireScale : 0;
  const areaM2 = Math.max(areaCalc, areaPlan);
  const areaHa = areaM2 / 10000;
  // 토목 물량: 배선 계획을 반영했으면 그 배치의 부지 둘레와 도로 길이를 쓴다.
  //   울타리 = 부지 둘레(부지면적이 배선 계획의 부지보다 넓으면 그만큼 늘린다) · 내부도로 = 남북·동서 도로 + 외곽 도로
  //   배수로 = 내부도로 × (배수로 m/MW ÷ 내부도로 m/MW). 반영하지 않았으면 예전대로 면적·MW 에서 어림한다.
  //   용량이 달라져 환산할 때는 면적에 비례하는 것(격자 도로)에는 배율을, 둘레에는 배율의 제곱근을 곱한다.
  //   필지(경지정리 구획)로 나눈 배치(wire.fenceM > 0): 울타리 = 둑으로만 나뉜 필지 묶음마다 두른 길이,
  //   내부도로·배수로 = 발전소가 놓인 필지에 맞닿은 농로·배수로 길이. 모두 필지 수(용량)에 비례한다.
  const civilPlan = !!(wire && wire.perimM > 0 && areaPlan > 0);
  const parcelPlan = civilPlan && wire.fenceM > 0;
  const perimPlan = civilPlan && !parcelPlan ? wire.perimM * Math.sqrt(wireScale) * Math.sqrt(areaM2 / areaPlan) : 0;
  const fenceM = parcelPlan ? wire.fenceM * wireScale : civilPlan ? perimPlan : 4 * Math.sqrt(areaM2) * pos(d.fenceFactor, 1.25);
  const roadM = parcelPlan ? nn(wire.roadGridM) * wireScale : civilPlan ? nn(wire.roadGridM) * wireScale + perimPlan : dcMWp * nn(d.roadPerMW);
  const drainM = parcelPlan ? nn(wire.drainM) * wireScale : civilPlan && nn(d.roadPerMW) > 0 ? roadM * nn(d.drainPerMW) / nn(d.roadPerMW) : dcMWp * nn(d.drainPerMW);
  Object.assign(V, {
    isFixed, isTracker, isString, isCentral, v229, v154, v345, isHV, lineOH, lineUG,
    modules, strings, dcWp, dcMWp, dcKW: dcWp / 1000, invKW, inverters, acKW, acMW, tables, piles, combiners,
    plants, strPerPlant: plants&&!blocks ? strU : 0, invPerPlant: plants&&!blocks ? invU : 0, unitKW: plants&&!blocks ? dcU : 0,
    invOver: blocks ? +blocks.some(b=>b.inv*invKW>b.strings*modW*perStr/1000+1e-6) : plants && invFit < 1 && !invSet ? 1 : 0, stationMVA: mva,
    invSet: invSet > 0 ? 1 : 0, invAuto: blocks ? inverters : Math.max(1, invFit), outMW,
    stations, stationKVA, feeders, mptN, mptUnitMVA, mptMVA, gisBays, mvPanels, circuits, lineKm: nn(d.lineKm),
    dcCableM: strings * nn(d.dcLenPerStr), dcMainM: combiners * nn(d.dcMainLen),
    lvCableM: isString ? inverters * nn(d.lvLenPerInv) : 0,
    mvCableM: acMW * nn(d.mvKmPerMW) * 1000, trenchM: wire && wire.trenchM >= 0 ? wire.trenchM * wireScale : dcMWp * nn(d.trenchPerMW), wireScale,
    moduleArea, gcr, areaCalc, areaPlan, areaM2, areaHa, areaPy: areaM2 / 3.305785, fenceM,
    roadM, drainM, civilPlan: civilPlan ? 1 : 0, parcelPlan: parcelPlan ? 1 : 0, roadGridM: civilPlan ? nn(wire.roadGridM) * wireScale : 0, perimPlan,
    earthM3: areaM2 * nn(d.earthDepth), slopeM2: areaM2 * nn(d.slopeRatio), slopePy: areaM2 * nn(d.slopeRatio) / 3.305785,
    ponds: Math.ceil(areaHa / 15), gates: 1 + Math.ceil(dcMWp / 100), cctv: Math.ceil(fenceM / pos(d.cctvSpacing, 100)),
    weather: 1 + Math.floor(dcMWp / 50), accessM: nn(d.accessM), omBldgPy: nn(d.omBldgPy), storePy: nn(d.storePy), omBldgM2: nn(d.omBldgPy) * 3.305785, storeM2: nn(d.storePy) * 3.305785,
    containers: Math.ceil(modules * 1.005 / pos(d.modPerFEU, 620)), months: pos(d.months, 12),
    staff: Math.ceil(6 + dcMWp / 15), dcac: dcMWp / Math.max(acMW, 1e-9),
  });
  return V;
}

/* 자동 수량: 케이블은 길이 기준 × 길이, 그 외는 수량 산식 */
function cableQty(c, V) {
  const b = CABLE_BASIS[c.basis] || CABLE_BASIS.total;
  let q = (+c.len || 0) * (b[1] ? (+V[b[1]] || 0) : 1);
  if (c.only === 'string') q *= V.isString; else if (c.only === 'central') q *= V.isCentral;
  if (c.wire && V.wireScale > 0) q *= V.wireScale;   // 배선 계획에서 온 길이
  return q;
}
function accQty(a, V) {
  const b = ACC_BASIS[a.basis] || ACC_BASIS.total;
  let q = (+a.per || 0) * (b[1] ? (+V[b[1]] || 0) : 1);
  if (a.only === 'string') q *= V.isString; else if (a.only === 'central') q *= V.isCentral;
  return q;
}
function autoQty(it, V) { return it.acc ? accQty(it.acc, V) : it.cable ? cableQty(it.cable, V) : evalExpr(it.f, V); }

/* 항목별 마진율(%): 비어 있으면 공종 이윤율 */
function hasMg(it) { return it.mg != null && it.mg !== '' && isFinite(+it.mg); }
function itemMk(it, mk) { return hasMg(it) ? +it.mg / 100 : mk(it.cat); }

/* 원가·견적 계산. opt: {design, mul:{tag:x}, fixedSupply} */
function compute(P, opt) {
  opt = opt || {};
  const d = Object.assign({}, P.design, opt.design || {});
  const V = derive(d);

  const mul = opt.mul || {};
  const pr = P.pricing;
  const mk = cid => ((+pr.markup || 0) + (+((pr.adj || {})[cid]) || 0)) / 100;
  const cats = P.cats || DEFAULT_CATS;
  const cat = {}; cats.forEach(c => { cat[c.id] = { cost: 0, price: 0, items: 0, var: 0, fixed: 0 }; });
  const rows = {};
  for (const it of P.items) {
    const auto = it.q === null || it.q === undefined || it.q === '';
    let qty = 0, err = null;
    if (auto) { try { qty = autoQty(it, V); } catch (e) { err = e.message; } }
    else qty = +it.q;
    if (!isFinite(qty)) { qty = 0; err = err || '수량 계산 불가'; }
    let unit = +it.p || 0;
    if (it.tag && mul[it.tag]) unit *= mul[it.tag];
    unit = roundUnit(unit);
    const m = itemMk(it, mk);
    const qUnit = roundUnit(unit * (1 + m));
    const amt = it.on ? roundTo(qty * unit, 0) : 0;
    const qAmt = it.on ? roundTo(qty * qUnit, 0) : 0;
    rows[it.id] = { qty, unit, amt, qUnit, qAmt, err, auto, mk: m };
    if (cat[it.cat]) { const g = cat[it.cat]; g.cost += amt; g.price += qAmt; if (hasMg(it)) g.fixed += qAmt; else g.var += amt; if (it.on && qty) g.items++; }
  }
  let cost = 0; cats.forEach(c => { cost += cat[c.id].cost; });
  const risk = P.risk.map(r => ({ id: r.id, name: r.name, pct: +r.pct || 0, on: r.on !== false, amt: r.on !== false ? roundTo(cost * (+r.pct || 0) / 100, 0) : 0 }));
  const riskTotal = risk.reduce((a, r) => a + r.amt, 0);
  const riskPrice = risk.reduce((a, r) => a + roundTo(r.amt * (1 + mk('_risk')), 0), 0);
  const exec = cost + riskTotal;

  const priceRows = cats.map((c, i) => ({ id: c.id, code: catCode(i), name: c.name, base: cat[c.id].cost, mk: mk(c.id), mkEff: cat[c.id].cost ? cat[c.id].price / cat[c.id].cost - 1 : mk(c.id), price: cat[c.id].price, var: cat[c.id].var, fixed: cat[c.id].fixed }))
    .concat([{ id: '_risk', code: '', name: '제경비', base: riskTotal, mk: mk('_risk'), mkEff: mk('_risk'), price: riskPrice, var: riskTotal, fixed: 0, risk: true }]);
  const subtotal = priceRows.reduce((a, r) => a + r.price, 0);
  const ru = +pr.roundUnit || 0;
  const rounding = ru > 0 ? subtotal - Math.floor(subtotal / ru) * ru : 0;
  const discount = Math.max(0, +pr.discount || 0);
  const supply = subtotal - rounding - discount;
  const vat = pr.vatOn ? Math.floor(supply * (+pr.vat || 0) / 100) : 0;
  const total = supply + vat;
  const ref = opt.fixedSupply != null ? opt.fixedSupply : supply;
  const profit = ref - exec;
  return {
    V, d, rows, cat, cost, risk, riskTotal, riskPrice, mk, exec,
    priceRows, subtotal, rounding, discount, supply, vat, total,
    profit, margin: ref ? profit / ref : 0, markupEff: exec ? profit / exec : 0,
    perWp: { cost: cost / V.dcWp, exec: exec / V.dcWp, supply: supply / V.dcWp },
  };
}

/* 목표 공급가액에 맞는 기본 이윤율 역산 (단수정리 전 선형 해) */
function solveMarkup(P, R, targetSupply) {
  const adj = P.pricing.adj || {};
  let sumBase = 0, b0 = 0;   // 항목별 마진율을 정한 항목은 기본 이윤율과 무관한 고정 금액
  R.priceRows.forEach(r => { const v = r.var != null ? r.var : r.base; sumBase += v; b0 += v * (1 + (+adj[r.id] || 0) / 100) + (r.fixed || 0); });
  if (!sumBase) return null;
  const need = targetSupply + R.discount + (+P.pricing.roundUnit || 0) / 2;
  return Math.round(((need - b0) / sumBase * 100) * 100) / 100;
}

/* 규모별 단가 곡선: 공사기간은 용량의 제곱근에 비례해 조정 */
const SCALE_STEPS = [30, 40, 50, 75, 100, 125, 150, 200, 250, 300];
function scaleCurve(P) {
  const d0 = P.design;
  const caps = SCALE_STEPS.slice();
  if (caps.indexOf(+d0.dcMWp) < 0 && d0.dcMWp >= 10 && d0.dcMWp <= 400) caps.push(+d0.dcMWp);
  caps.sort((a, b) => a - b);
  return caps.map(c => {
    const months = Math.max(6, Math.round(pos(d0.months, 12) * Math.sqrt(c / pos(d0.dcMWp, 100))));
    const R = compute(P, { design: { dcMWp: c, months } });
    return { cap: c, months, exec: R.perWp.exec, supply: R.perWp.supply, current: +c === +d0.dcMWp };
  });
}

/* 민감도: 견적가 고정, 원가 변동 시 이익률 변화 */
function sensitivity(P, R, step) {
  const s = (step || 10) / 100;
  return SENS_DRIVERS.map(([key, label]) => {
    const run = m => compute(P, { mul: { [key]: m }, fixedSupply: R.supply });
    const lo = run(1 - s), hi = run(1 + s);
    return { key, label, lo: { margin: lo.margin, profit: lo.profit }, hi: { margin: hi.margin, profit: hi.profit }, base: R.margin };
  }).filter(r => Math.abs(r.hi.margin - r.base) > 1e-6 || Math.abs(r.lo.margin - r.base) > 1e-6)
    .sort((a, b) => Math.abs(b.hi.margin - b.lo.margin) - Math.abs(a.hi.margin - a.lo.margin));
}

/* ───────────── 표시 형식 ───────────── */
const NF0 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
function fmt(n, dec) {
  if (n == null || !isFinite(n)) return '–';
  if (dec == null) return NF0.format(Math.round(n));
  return new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 0, maximumFractionDigits: dec }).format(n);
}
function fmtFixed(n, dec) {
  if (n == null || !isFinite(n)) return '–';
  return new Intl.NumberFormat('ko-KR', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(n);
}
function fmtEok(n, dec) { if (!isFinite(n)) return '–'; return fmtFixed(n / 1e8, dec == null ? 1 : dec) + '억'; }
function fmtPct(x, dec) { if (!isFinite(x)) return '–'; return fmtFixed(x * 100, dec == null ? 1 : dec) + '%'; }
function fmtQty(n) {
  if (!isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a >= 1000 || Number.isInteger(n)) return fmt(n, a >= 1000 ? 0 : 2);
  return fmt(n, a >= 10 ? 2 : 3);
}
function fmtUnitPrice(n, cur) {
  if (!isFinite(n)) return '–';
  if (cur && cur !== 'KRW') return fmt(n, 4);
  return Math.abs(n) >= 1000 ? fmt(n, 0) : fmt(n, 2);
}
function parseNum(s) {
  if (typeof s === 'number') return s;
  const t = String(s == null ? '' : s).replace(/[,\s원₩%]/g, '');
  if (t === '' || t === '-' || t === '.') return NaN;
  return Number(t);
}

/* 금액 한글 표기: 123,450,000 → 일억이천삼백사십오만 */
function koreanAmount(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return '영';
  const digit = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  const small = ['', '십', '백', '천'];
  const big = ['', '만', '억', '조', '경'];
  let out = '', g = 0;
  while (n > 0) {
    const part = n % 10000;
    if (part) {
      let s = '', p = part, k = 0;
      while (p > 0) { const dgt = p % 10; if (dgt) s = digit[dgt] + small[k] + s; p = Math.floor(p / 10); k++; }
      out = s + big[g] + out;
    }
    n = Math.floor(n / 10000); g++;
  }
  return out;
}

/* 견적 문구 치환 */
function fillTpl(str, P, R) {
  const d = P.design;
  const map = {
    USD: fmt(P.fx.USD, 2), EUR: fmt(P.fx.EUR, 2), CNY: fmt(P.fx.CNY, 2),
    '공사기간': fmt(d.months, 1), '연계전압': d.gridKV + 'kV', '선로거리': fmt(d.lineKm, 2),
    '선로형식': d.lineType === 'ug' ? '지중' : '가공', '설비용량': fmt(R.V.dcMWp, 2) + 'MW', 'DC용량': fmt(R.V.dcMWp, 2) + 'MW',
  };
  return String(str || '').replace(/\{([^}]+)\}/g, (m, k) => (k in map ? map[k] : m));
}
