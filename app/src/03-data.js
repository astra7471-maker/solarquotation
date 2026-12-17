'use strict';
/* ───────────── 기본 데이터 (2026 국내 유틸리티급 참고 단가) ───────────── */
const APP_VER = 1;
const CURS = ['KRW', 'USD', 'EUR', 'CNY'];

/* 공종 분류 기본값. 프로젝트마다 이름·순서·추가·삭제를 바꿀 수 있고, 기호(A, B…)는 순서대로 붙습니다. */
const DEFAULT_CATS = [
  { id: 'A', name: '주요 기자재' },
  { id: 'B', name: '구조물·기초' },
  { id: 'C', name: '전기공사 LV' },
  { id: 'CM', name: '전기공사 MV' },
  { id: 'D', name: '전기공사 HV' },
  { id: 'E', name: '송전·계통연계' },
  { id: 'F', name: '토목공사' },
  { id: 'G', name: '건축·가설공사' },
  { id: 'H', name: '설계·시험·부대비' },
  { id: 'I', name: '현장 간접비' },
];

const DEFAULT_DESIGN = {
  dcMWp: 100, modW: 640, inv: 'string', plantBy: 'one', unitMW: 1, invPer: 0, invAll: 0, cableSlack: 5,
  gridKV: '154', lineKm: 3, lineType: 'oh', months: 12,
  modL: 2.382, modWd: 1.134, modPerStr: 26, modName: '', modVmp: 0, modImp: 0, modIsc: 0,
  tblFixed: 52, pileFixed: 10,
  invKWs: 300, invKWc: 4400, strPerCB: 24, invName: '', invKva: 0, invVac: 0,
  mvaS: 6.6, mvaC: 4.4, stPerFeeder: 5, auxPanels: 3,
  mptUnit: 150, pf: 0.95, lineBays: 1, mvCircuitMW: 10,
  gcr: 0.40, areaExtra: 0.30, gcrBy: 'manual', tilt: 20, lat: 36, shadeHr: 6,
  dcLenPerStr: 110, lvLenPerInv: 150, dcMainLen: 220, mvKmPerMW: 0.20, trenchPerMW: 300,
  roadPerMW: 150, drainPerMW: 160, fenceFactor: 1.25, cctvSpacing: 100, earthDepth: 0.25, slopeRatio: 0.03,
  accessM: 500, omBldgPy: 60, storePy: 45, modPerFEU: 620,
};

/* 상세 설계변수: [키, 라벨, 단위, 설명, 표시조건] */
const ADV_FIELDS = [
  ['모듈·구조물', [
    ['modL', '모듈 길이', 'm'], ['modWd', '모듈 폭', 'm'], ['modVmp', '모듈 Vmp (최대출력 전압)', 'V'], ['modImp', '모듈 Imp (최대출력 전류)', 'A'], ['modIsc', '모듈 Isc (단락 전류)', 'A'],
    ['tblFixed', '테이블당 모듈', '장'], ['pileFixed', '테이블당 파일', '본'],
    ['tilt', '모듈 경사각', '°'], ['gcrBy', '지면피복률 정하기', ''],
    ['gcr', '지면피복률 (GCR)', '', '', d => d.gcrBy !== 'tilt'],
    ['lat', '설치 위도', '°', '', d => d.gcrBy === 'tilt'], ['shadeHr', '동지에 그림자 없는 시간', '시간', '', d => d.gcrBy === 'tilt'],
    ['gcrOut', '지면피복률 (GCR)', '', '', d => d.gcrBy === 'tilt'],
    ['areaExtra', '부대면적 비율', ''],
  ]],
  ['인버터', [
    ['invKWs', '인버터 용량', 'kW', '', d => d.inv === 'string'], ['invKWc', '인버터 용량', 'kW', '', d => d.inv === 'central'],
    ['invKva', '인버터 최대 출력', 'kVA', '', d => d.inv === 'string'], ['invVac', '인버터 교류 전압', 'V', '', d => d.inv === 'string'],
    ['strPerCB', '접속반당 스트링', '회로', '', d => d.inv === 'central'],
  ]],
  ['토목', [
    ['roadPerMW', '내부도로', 'm/MW'], ['drainPerMW', '배수로', 'm/MW'], ['fenceFactor', '울타리 형상계수', ''], ['cctvSpacing', 'CCTV 간격', 'm'],
    ['earthDepth', '평균 절·성토 깊이', 'm'], ['slopeRatio', '사면 면적 비율', ''],
  ]],
  ['건축·물류', [
    ['accessM', '진입도로', 'm'], ['omBldgPy', '관리동', '평'], ['storePy', '창고', '평'], ['modPerFEU', '컨테이너당 모듈', '장'],
  ]],
];
/* 전선 물량 · 단가: 전압 등급별 구역 (설계변수 · 물량 · 케이블 후보) */
const ELEC_CLASSES = [
  { id: 'dclv', name: 'DC LV', sub: '1.5kV 이하', cat: 'C', fields: [],
    tiles: [['스트링', 'v:strings', '개'], ['접속반', 'v:combiners', '면', d => d.inv === 'central']],
    volts: ['DC 1.5kV', 'DC 1kV'], types: ['H1Z2Z2-K', 'PV1-F', 'F-CV'], sizes: ['1C 4㎟', '1C 6㎟', '1C 10㎟', '1C 120㎟', '1C 240㎟', '1C 300㎟'],
    neu: { volt: 'DC 1.5kV', type: 'H1Z2Z2-K', mat: 'Cu', size: '1C 6㎟', basis: 'total', len: 0 }, price: 1650,
    accKinds: ['MC4 커넥터', 'Y 분기 커넥터', '압착단자'], accSizes: ['암/수 1세트', '4㎟', '6㎟'],
    accNeu: { kind: 'MC4 커넥터', volt: 'DC 1.5kV', size: '암/수 1세트', basis: 'string', per: 2 }, accPrice: 2600 },
  { id: 'aclv', name: 'AC LV', sub: '1kV 이하', cat: 'C', fields: [],
    tiles: [['인버터', 'v:inverters', '대']],
    volts: ['AC 0.6/1kV', 'AC 380/220V'], types: ['F-CV', 'TFR-CV', 'CV', 'HFIX'], sizes: ['3C 25㎟', '3C 95㎟', '3C 150㎟', '3C 185㎟', '3C 240㎟', '1C 240㎟ × 3'],
    neu: { volt: 'AC 0.6/1kV', type: 'F-CV', mat: 'Cu', size: '3C 25㎟', basis: 'total', len: 0 }, price: 19000,
    accKinds: ['압착단자', '동관단자', '종단처리재'], accSizes: ['95㎟', '150㎟', '185㎟', '240㎟'],
    accNeu: { kind: '압착단자', volt: 'AC 0.6/1kV', size: '185㎟', basis: 'inverter', per: 6 }, accPrice: 6000 },
  { id: 'acmv', name: 'AC MV', sub: '22.9kV', cat: 'CM',
    fields: [['mvaS', 'MV 스테이션 용량', 'MVA', '', d => d.inv === 'string' && d.plantBy !== 'unit'], ['mvaC', 'MV 스테이션 용량', 'MVA', '', d => d.inv === 'central' && d.plantBy !== 'unit'],
      ['stPerFeeder', '피더당 스테이션', '기'], ['auxPanels', '배전반 추가 면수', '면'], ['mvCircuitMW', '22.9kV 회선당 용량', 'MW', '', d => d.gridKV === '22.9'],
      ['trenchPerMW', '케이블 트렌치', 'm/MW']],
    tiles: [['MV 스테이션', 'v:stations', '기'], ['스테이션 1기 용량', 'k:stMva', 'MVA'], ['22.9kV 피더', 'v:feeders', '회선'], ['22.9kV 배전반', 'v:mvPanels', '면'],
      ['22.9kV 전용선로', 'v:circuits', '회선', d => d.gridKV === '22.9'], ['케이블 트렌치', 'vk:trenchM:1', 'km']],
    volts: ['AC 22.9kV'], types: ['CNCV-W', 'TR-CNCV-W', 'TR-CNCE-W', 'FR-CNCO-W'], sizes: ['1C 60㎟ × 3', '1C 95㎟ × 3', '1C 240㎟ × 3', '1C 325㎟ × 3', '1C 400㎟ × 3'],
    neu: { volt: 'AC 22.9kV', type: 'TR-CNCV-W', mat: 'Al', size: '1C 240㎟ × 3', basis: 'total', len: 0 }, price: 82000,
    accKinds: ['종단접속재', '직선접속재', '엘보 접속재'], accSizes: ['1C 60㎟', '1C 240㎟', '1C 400㎟', '1C 600㎟'],
    accNeu: { kind: '종단접속재', volt: 'AC 22.9kV', size: '1C 240㎟', basis: 'station', per: 6 }, accPrice: 230000 },
  { id: 'achv', name: 'AC HV', sub: '154kV', cat: 'D', hv: true,
    fields: [['mptUnit', '주변압기 1대 최대 용량', 'MVA'], ['pf', '설계 역률', ''], ['lineBays', '선로 bay 수', 'bay']],
    tiles: [['주변압기', 'k:mpt', 'MVA'], ['GIS', 'v:gisBays', 'bay']],
    volts: ['AC 154kV', 'AC 345kV'], types: ['XLPE', 'OF'], sizes: ['1C 600㎟ × 3', '1C 1,200㎟ × 3', '1C 2,000㎟ × 3'],
    neu: { volt: 'AC 154kV', type: 'XLPE', mat: 'Cu', size: '1C 1,200㎟ × 3', basis: 'total', len: 0 }, price: 1150000,
    accKinds: ['가스중 종단접속함(EBG)', '기중 종단접속함(EBA)', '절연접속함(IJB)', '보통접속함(NJB)'], accSizes: ['1C 600㎟', '1C 1,200㎟', '1C 2,000㎟'],
    accNeu: { kind: '가스중 종단접속함(EBG)', volt: 'AC 154kV', size: '1C 1,200㎟', basis: 'total', per: 6 }, accPrice: 11500000 },
];
function cableClass(c) {
  if (c && c.cls) return c.cls;
  const v = String((c && c.volt) || '');
  if (/^DC/i.test(v)) return 'dclv';
  if (/154|345/.test(v)) return 'achv';
  if (/22\.9/.test(v)) return 'acmv';
  return 'aclv';
}

/* 케이블: 길이 기준과 기본 선종 */
const CABLE_BASIS = {
  string: ['스트링당', 'strings'], inverter: ['인버터당', 'inverters'], combiner: ['접속반당', 'combiners'],
  station: ['스테이션당', 'stations'], mw: ['MW당', 'dcMWp'], total: ['총길이', null],
};
const CABLE_DEFAULTS = {
  C4: { cls: 'dclv', volt: 'DC 1.5kV', type: 'H1Z2Z2-K', mat: 'Cu', size: '1C 6㎟', basis: 'string', len: 110, only: '' },
  C6: { cls: 'dclv', volt: 'DC 1.5kV', type: 'H1Z2Z2-K', mat: 'Al', size: '1C 300㎟', basis: 'combiner', len: 220, only: 'central' },
  C7: { cls: 'aclv', volt: 'AC 0.6/1kV', type: 'TFR-CV', mat: 'Al', size: '3C 185㎟', basis: 'inverter', len: 150, only: 'string' },
  C8: { cls: 'acmv', volt: 'AC 22.9kV', type: 'TR-CNCV-W', mat: 'Al', size: '1C 240㎟ × 3', basis: 'mw', len: 200, only: '' },
};
function cableSpec(c) { return [c.type, c.volt, c.mat, c.size].filter(Boolean).join(' '); }
function cableBasisText(c) {
  const b = CABLE_BASIS[c.basis] || CABLE_BASIS.total;
  return b[1] ? b[0] + ' ' + (+c.len || 0) + 'm' : (c.wire ? '배선 계획 · ' : '') + '총 ' + (+c.len || 0).toLocaleString('ko-KR') + 'm';
}
/* 접속재: 수량 기준 × 개수 */
const ACC_BASIS = {
  string: ['스트링당', 'strings'], inverter: ['인버터당', 'inverters'], combiner: ['접속반당', 'combiners'],
  station: ['스테이션당', 'stations'], feeder: ['피더당', 'feeders'], mw: ['MW당', 'dcMWp'], total: ['총수량', null],
};
const ACC_DEFAULTS = {
  C16: { cls: 'dclv', kind: 'MC4 커넥터', volt: 'DC 1.5kV', size: '암/수 1세트', basis: 'string', per: 2, only: '' },
  C17: { cls: 'aclv', kind: '압착단자', volt: 'AC 0.6/1kV', size: '185㎟ 동·알루미늄 겸용', basis: 'inverter', per: 6, only: 'string' },
  C18: { cls: 'acmv', kind: '종단접속재', volt: 'AC 22.9kV', size: '1C 240㎟', basis: 'station', per: 6, only: '' },
  C19: { cls: 'acmv', kind: '직선접속재', volt: 'AC 22.9kV', size: '1C 240㎟', basis: 'feeder', per: 6, only: '' },
};
function accSpec(a) { return [a.kind, a.volt, a.size].filter(Boolean).join(' '); }
function accBasisText(a) {
  const b = ACC_BASIS[a.basis] || ACC_BASIS.total;
  return b[1] ? b[0] + ' ' + (+a.per || 0) + '개' : '총 ' + (+a.per || 0) + '개';
}
function attachAcc(it, a) {
  it.acc = a; it.spec = accSpec(a); it.basis = accBasisText(a); it.f = ''; it.unit = it.unit || '개';
  return it;
}
function attachCable(it, c) {
  it.cable = c; it.spec = cableSpec(c); it.basis = cableBasisText(c); it.f = ''; it.unit = it.unit || 'm';
  return it;
}
/* 예전 저장본: 케이블 항목에 선종·길이 정보 붙이기 */
function migrateCables(items, d) {
  const lens = d ? { C4: d.dcLenPerStr, C6: d.dcMainLen, C7: d.lvLenPerInv, C8: d.mvKmPerMW != null ? d.mvKmPerMW * 1000 : null } : {};
  (items || []).forEach(it => {
    if (it.cable) { if (!it.cable.cls) it.cable.cls = cableClass(it.cable); return; }
    if (!CABLE_DEFAULTS[it.id]) return;
    const c = clone(CABLE_DEFAULTS[it.id]);
    if (lens[it.id] != null && isFinite(lens[it.id])) c.len = +lens[it.id];
    attachCable(it, c);
  });
  return items;
}

/* 항목: [id, 공종, 품명, 규격, 단위, 수량식, 통화, 단가, 민감도 태그, 산출근거, 기본 포함] */
const DEFAULT_ITEMS_RAW = [
  ['A1', 'A', 'PV 모듈', 'N형 TOPCon 양면 · 640Wp급 · CIF 국내항', 'Wp', 'dcWp*1.005', 'KRW', 188, 'module', '설비용량 × 1.005 (예비품 0.5%)'],
  ['A2', 'A', '스트링 인버터', '1500V · 300kW급 · IP66', 'kW', 'acKW*isString', 'KRW', 45000, 'power', '인버터 용량 (스트링)'],
  ['A3', 'A', '센트럴 인버터 (PCS 스키드)', '1500V · 4.4MW급', 'kW', 'acKW*isCentral', 'KRW', 57000, 'power', '인버터 용량 (센트럴)'],
  ['A4', 'A', 'MV 스테이션', '승압변압기 0.8/22.9kV + RMU · 옥외 스키드', 'kVA', 'stationKVA', 'KRW', 24000, 'power', '스테이션 수 × 용량'],
  ['A6', 'A', '단위 발전소 수배전반', '22.9kV 특고압반(LBS·MOF·VCB·보호계전) + 저압반 · 변압기는 MV 스테이션 항목', '식', 'plants', 'KRW', 55000000, 'power', '단위 발전소 수 (나눈 단지일 때만)'],
  ['A5', 'A', 'SCADA·PPC·원격감시', '발전소 제어기 · 데이터서버 · 통신장비', 'MW', 'acMW', 'KRW', 4200000, '', '설비용량'],

  ['B1', 'B', '고정식 구조물 (공급·설치)', 'ZAM/용융아연도금 · 2단 세로배열', 'Wp', 'dcWp', 'KRW', 78, 'steel', '설비용량'],
  ['B4', 'B', '파일 기초 (공급·항타)', '강관/H형강 파일', '본', 'piles', 'KRW', 128000, 'steel', '테이블 수 × 테이블당 파일'],
  ['B5', 'B', '파일 재하시험', '정·동재하 시험', '회', 'ceil(piles/5000)+2', 'KRW', 6500000, '', '파일 5,000본당 1회 + 2회'],

  ['C1', 'C', '모듈 설치', '소운반·체결·직렬결선', 'Wp', 'dcWp', 'KRW', 9, 'install', '설비용량'],
  ['C2', 'C', '인버터 설치', '거치·결선·시험', '대', 'inverters', 'KRW', 135000, 'install', '인버터 수'],
  ['C3', 'CM', 'MV 스테이션 설치', '거치·결선·크레인', '기', 'stations', 'KRW', 6000000, 'install', '스테이션 수'],
  ['C4', 'C', 'DC 케이블 (공급·포설)', 'H1Z2Z2-K 1C 6㎟', 'm', 'dcCableM', 'KRW', 1650, '', '스트링 수 × 스트링당 길이'],
  ['C5', 'C', '접속반 (공급·설치)', '1500V · 24회로', '면', 'combiners', 'KRW', 2450000, '', '스트링 ÷ 접속반 회로수'],
  ['C6', 'C', 'DC 간선 케이블', '1500V Al 1C 300㎟', 'm', 'dcMainM', 'KRW', 12000, '', '접속반 수 × 간선 길이'],
  ['C7', 'C', 'AC 저압 케이블', '0.6/1kV Al 3C 185㎟', 'm', 'lvCableM', 'KRW', 31500, '', '인버터 수 × 인버터당 길이'],
  ['C8', 'CM', 'MV 케이블', '22.9kV TR-CNCV-W 1C 240㎟ × 3', 'm', 'mvCableM', 'KRW', 82000, '', '설비용량 × MW당 회선 길이'],
  ['C9', 'CM', '케이블 트렌치·관로', '굴착·모래포설·되메우기', 'm', 'trenchM', 'KRW', 10000, 'install', '설비용량 × MW당 길이'],
  ['C10', 'C', '전선관·트레이·부속자재', '', 'Wp', 'dcWp', 'KRW', 5.5, '', '설비용량'],
  ['C11', 'C', '접지·피뢰 설비', '나동선·접지봉·SPD', 'MW', 'dcMWp', 'KRW', 5900000, '', '설비용량'],
  ['C12', 'C', '소내전력·조명·광통신망', '', 'MW', 'acMW', 'KRW', 1750000, '', '설비용량'],
  ['C13', 'C', 'CCTV·침입감지', 'PTZ·고정형 카메라 · 펜스 감지', '대', 'cctv', 'KRW', 2250000, '', '울타리 길이 ÷ 설치 간격'],
  ['C14', 'C', '기상관측설비', '경사면·수평면 일사계 · 기온 · 풍속', '식', 'weather', 'KRW', 24500000, '', '1 + 50MW당 1식'],
  ['C15', 'C', '전기 시험·시운전', '절연·극성·IV커브·계통 연동', 'MW', 'dcMWp', 'KRW', 1500000, '', '설비용량'],
  ['C16', 'C', 'MC4 커넥터', '', '개', '', 'KRW', 2600, 'install', ''],
  ['C17', 'C', 'AC 저압 단자', '', '개', '', 'KRW', 6000, '', ''],
  ['C18', 'CM', 'MV 종단접속재', '', '개', '', 'KRW', 230000, '', ''],
  ['C19', 'CM', 'MV 직선접속재', '', '개', '', 'KRW', 330000, '', ''],

  ['D1', 'D', '주변압기 154/22.9kV', '공급·설치·운송·절연유', 'MVA', 'mptMVA*v154', 'KRW', 32000000, 'power', '대수 × 표준용량'],
  ['D2', 'D', '주변압기 345/22.9kV', '공급·설치·운송·절연유', 'MVA', 'mptMVA*v345', 'KRW', 47000000, 'power', '대수 × 표준용량'],
  ['D3', 'D', '154kV GIS', '공급·설치·시험', 'bay', 'gisBays*v154', 'KRW', 1350000000, 'power', '선로 bay + 변압기 bay'],
  ['D4', 'D', '345kV GIS', '공급·설치·시험', 'bay', 'gisBays*v345', 'KRW', 3400000000, 'power', '선로 bay + 변압기 bay'],
  ['D5', 'CM', '22.9kV 배전반', 'C-GIS / MCSG', '면', 'mvPanels', 'KRW', 95000000, 'power', '피더 + 인입 + 소내·계량'],
  ['D6', 'D', '보호·제어·계량 설비 (154kV)', '보호계전·RTU·전력량계', '식', 'v154', 'KRW', 950000000, '', '154kV 연계 시'],
  ['D7', 'D', '보호·제어·계량 설비 (345kV)', '보호계전·RTU·전력량계', '식', 'v345', 'KRW', 1600000000, '', '345kV 연계 시'],
  ['D8', 'CM', '22.9kV 연계 보호·계량 설비', '보호계전·계량함', '식', 'v229', 'KRW', 210000000, '', '22.9kV 연계 시'],
  ['D9', 'D', '소내변압기·비상발전기·UPS·직류전원', '', '식', 'isHV', 'KRW', 290000000, '', '154/345kV 연계 시'],
  ['D10', 'D', '변전소 토건', '기초·방유벽·제어동·포장', '식', 'isHV', 'KRW', 1060000000, 'civil', '154/345kV 연계 시'],
  ['D11', 'D', '변전설비 시험·연동시험', '계전기 시험 · 한전 연동', '식', 'isHV', 'KRW', 230000000, '', '154/345kV 연계 시'],
  ['D12', 'D', '무효전력 보상설비', 'STATCOM/SC (계통 요구 시)', 'MVar', 'ceil(acMW*0.33)*isHV', 'KRW', 67000000, 'power', '설비용량 × 0.33', false],

  ['E1', 'E', '154kV 가공 송전선로', '철탑 · ACSR · OPGW', 'km', 'lineKm*v154*lineOH', 'KRW', 1500000000, 'grid', '선로 거리'],
  ['E2', 'E', '154kV 지중 송전선로', '관로·맨홀 · XLPE 1,200㎟', 'km', 'lineKm*v154*lineUG', 'KRW', 3500000000, 'grid', '선로 거리'],
  ['E3', 'E', '345kV 가공 송전선로', '철탑 · ACSR 4도체', 'km', 'lineKm*v345*lineOH', 'KRW', 3300000000, 'grid', '선로 거리'],
  ['E4', 'E', '345kV 지중 송전선로', '전력구 · XLPE 2,000㎟', 'km', 'lineKm*v345*lineUG', 'KRW', 8000000000, 'grid', '선로 거리'],
  ['E5', 'E', '22.9kV 가공 전용선로', '콘크리트주 · ACSR/AW 160㎟', '회선·km', 'lineKm*circuits*v229*lineOH', 'KRW', 140000000, 'grid', '거리 × 회선 수'],
  ['E6', 'E', '22.9kV 지중 전용선로', '관로 · CNCV-W 325㎟', '회선·km', 'lineKm*circuits*v229*lineUG', 'KRW', 540000000, 'grid', '거리 × 회선 수'],
  ['E7', 'E', '계통연계 공사비 부담금 (송전급)', '한전 변전소 bay 증설 등 · 협의 후 실비', '식', 'isHV', 'KRW', 2800000000, 'grid', '154/345kV 연계 시'],
  ['E8', 'E', '계통연계 공사비 부담금 (배전급)', '한전 협의 후 실비', '회선', 'circuits*v229', 'KRW', 180000000, 'grid', '22.9kV 회선 수'],
  ['E9', 'E', '선하지·용지 보상', '송전선로 경과지', 'km', 'lineKm*isHV*lineOH', 'KRW', 200000000, 'grid', '선로 거리 (가공)', false],

  ['F1', 'F', '벌개제근·표토정리', '', '평', 'areaPy', 'KRW', 1322, 'civil', '부지면적'],
  ['F2', 'F', '토공 (절·성토·다짐)', '', '㎥', 'earthM3', 'KRW', 7300, 'civil', '부지면적 × 평균 절·성토 깊이'],
  ['F3', 'F', '내부도로', '쇄석포장 B=4.0m', 'm', 'roadM', 'KRW', 73000, 'civil', '설비용량 × MW당 길이'],
  ['F4', 'F', '배수로·횡배수관', 'U형 측구 · 흄관', 'm', 'drainM', 'KRW', 58000, 'civil', '설비용량 × MW당 길이'],
  ['F5', 'F', '침사지·저류지', '', '개소', 'ponds', 'KRW', 68000000, 'civil', '부지 약 4.5만 평당 1개소'],
  ['F6', 'F', '울타리', '메쉬휀스 H=2.0m', 'm', 'fenceM', 'KRW', 23000, 'civil', '부지 둘레 × 형상계수'],
  ['F7', 'F', '출입문', '메쉬 출입문 H2.0×W4.0', '개소', 'gates', 'KRW', 480000, 'civil', '1 + 100MW당 1'],
  ['F8', 'F', '사면보호', '식생매트 · 씨앗뿜어붙이기', '평', 'slopePy', 'KRW', 34711, 'civil', '부지면적 × 사면 비율'],
  ['F9', 'F', 'MV 스테이션 기초', '철근콘크리트', '기', 'stations', 'KRW', 8500000, 'civil', '스테이션 수'],
  ['F10', 'F', '진입도로', '아스콘포장 B=6.0m', 'm', 'accessM', 'KRW', 205000, 'civil', '설계 입력'],
  ['F11', 'F', '옹벽', '보강토/콘크리트 (필요 시)', 'm', '0', 'KRW', 650000, 'civil', '현장 조건에 따라 입력', false],

  ['G1', 'G', '관리동', '경량철골조 · 사무·전기실', '평', 'omBldgPy', 'KRW', 5917000, '', '설계 입력'],
  ['G2', 'G', '창고', '예비품·공구 보관', '평', 'storePy', 'KRW', 3471000, '', '설계 입력'],
  ['G3', 'G', '가설사무소·숙소', '임차·설치·철거', '월', 'months', 'KRW', 14000000, '', '공사기간'],
  ['G4', 'G', '가설전력·용수·세륜시설', '', '월', 'months', 'KRW', 7300000, '', '공사기간'],
  ['G5', 'G', '자재 야적장·가설도로', '', 'MW', 'dcMWp', 'KRW', 600000, '', '설비용량'],
  ['G6', 'G', '준공 청소·정리', '', 'MW', 'dcMWp', 'KRW', 300000, '', '설비용량'],

  ['H1', 'H', '설계 (기본료)', '기본·실시설계 · 전기·토목·구조', '식', '1', 'KRW', 120000000, '', '고정'],
  ['H2', 'H', '설계 (용량 비례분)', '', 'MW', 'dcMWp', 'KRW', 1400000, '', '설비용량'],
  ['H3', 'H', '측량·지반조사', '', '평', 'areaPy', 'KRW', 215, '', '부지면적'],
  ['H4', 'H', '수입 기자재 운송·통관', '내륙운송·하역·통관 · 40ft 기준', 'FEU', 'containers', 'KRW', 1230000, '', '모듈 수 ÷ 컨테이너당 적재'],
  ['H5', 'H', '사용전검사·성능시험', '전기안전공사 검사 · PR 시험', 'MW', 'dcMWp', 'KRW', 650000, '', '설비용량'],
  ['H6', 'H', '시운전·교육·준공도서', '', '식', '1', 'KRW', 65000000, '', '고정'],

  ['I1', 'I', '현장 관리 인력', '소장·공사·전기·토목·안전·품질·공무', '인·월', 'staff*months', 'KRW', 9800000, '', '(6 + 설비용량/15)명 × 공사기간'],
  ['I2', 'I', '현장 운영비', '차량·통신·사무·복리', '월', 'months', 'KRW', 22000000, '', '공사기간'],
  ['I3', 'I', '안전관리', '안전시설·보호구·신호수', 'MW', 'dcMWp', 'KRW', 2500000, '', '설비용량'],
];

const DEFAULT_RISK = [
  ['r1', '공사보험 (EAR·제3자배상)', 0.25],
  ['r2', '보증수수료 (계약·선급금·하자이행)', 0.30],
  ['r3', '하자보수 충당금', 1.00],
  ['r4', '본사 관리비', 2.00],
  ['r5', '예비비 (Contingency)', 2.00],
];

/* 민감도 변수: [키, 라벨, 대상 판별 함수] */
const SENS_DRIVERS = [
  ['module', '모듈 단가', it => it.tag === 'module'],
  ['power', '전력기기 (인버터·변압기·GIS)', it => it.tag === 'power'],
  ['steel', '구조물·파일 (강재)', it => it.tag === 'steel'],
  ['install', '설치 인건비', it => it.tag === 'install'],
  ['civil', '토목공사', it => it.tag === 'civil'],
  ['grid', '송전·계통연계', it => it.tag === 'grid'],
];

const DEFAULT_QUOTE = {
  to: '(주)○○태양광발전 귀중', attn: '', quoteNo: '', date: '', validDays: 30,
  period: '착공 후 {공사기간}개월',
  payment: '선급금 10% / 기성 80% (월 단위) / 준공 10%',
  warranty: '준공 후 3년 (모듈·인버터는 제조사 보증 조건에 따름)',
  incl: '설계·기자재 공급·시공·시운전 일체 (EPC 일괄)\n{연계전압} 연계설비 및 연계선로 {선로거리}km ({선로형식})\n사용전검사 및 성능시험(PR) 대응\n준공도서 및 운영 교육',
  excl: '부지 매입·임차 및 토지 관련 제세\n발전사업허가·개발행위허가 등 인허가 비용과 각종 부담금\n민원 대응 및 지역 상생 비용\n금융 비용(PF 수수료 등) 및 발주처 보험',
  notes: '모듈 단가는 국내 도착 기준이며 관세·인증 기준 변경 시 조정\n지반조사 결과에 따라 기초 형식·물량 변경 가능\n계통연계 공사비 부담금은 한전 협의 결과에 따라 실비 정산',
  showBoq: true, showExcluded: true, split: false,
  deliv: '협의', layout: 'form', sectionBy: 'cat',
};

/* 원가 내역 하위탭 기본 묶음 */
const DEFAULT_BOQ_TABS = [
  { id: 't1', name: '기자재·구조물', cats: ['A', 'B'] },
  { id: 't2', name: '전기공사', cats: ['C', 'CM', 'D'] },
  { id: 't3', name: '송전·토목·건축', cats: ['E', 'F', 'G'] },
  { id: 't4', name: '설계·간접비', cats: ['H', 'I'] },
];
const QUOTE_KEYS = ['period', 'payment', 'warranty', 'incl', 'excl', 'notes', 'validDays', 'showBoq', 'showExcluded', 'split', 'deliv', 'layout', 'sectionBy'];
const DEFAULT_COMPANY = { name: '', ceo: '', bizNo: '', addr: '', tel: '', fax: '', bizType: '', bizItem: '', person: '', email: '' };

const DEFAULT_PRICING = {
  markup: 8.0,            // 기본 이윤율 (실행원가 대비 %)
  adj: { A: -5 },         // 공종별 가감 (%p)
  roundUnit: 1000000,     // 단수정리 단위
  discount: 0,            // 특별 할인 (원)
  vatOn: true, vat: 10,
};

function catCode(i) { return i < 26 ? String.fromCharCode(65 + i) : String(i + 1); }
function uid(p) { return (p || 'x') + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function todayISO() { const d = new Date(); const z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); }

function defaultItems() {
  return DEFAULT_ITEMS_RAW.map(r => {
    const it = { id: r[0], cat: r[1], name: r[2], spec: r[3], unit: r[4], f: r[5], q: null, cur: 'KRW', p: r[7], tag: r[8] || '', basis: r[9] || '', vendor: '', on: r[10] !== false };
    if (CABLE_DEFAULTS[it.id]) return attachCable(it, clone(CABLE_DEFAULTS[it.id]));
    if (ACC_DEFAULTS[it.id]) return attachAcc(it, clone(ACC_DEFAULTS[it.id]));
    return it;
  });
}

function newProject(opts) {
  opts = opts || {};
  const tpl = opts.template || null;
  const d = todayISO();
  const p = {
    kind: 'project', v: APP_VER, layoutV: 2, id: uid('p_'),
    createdAt: Date.now(), updatedAt: Date.now(), sample: !!opts.sample,
    info: { name: opts.name || '○○ 100MWp 태양광발전소 EPC' },
    cats: clone(DEFAULT_CATS),
    boqTabs: clone(DEFAULT_BOQ_TABS),
    design: clone(DEFAULT_DESIGN),
    fx: { USD: 1500, EUR: 1750, CNY: 210 },
    items: defaultItems(),
    risk: DEFAULT_RISK.map(r => ({ id: r[0], name: r[1], pct: r[2], on: true })),
    pricing: clone(DEFAULT_PRICING),
    quote: Object.assign(clone(DEFAULT_QUOTE), { date: d, quoteNo: 'Q-' + d.replace(/-/g, '') + '-01' }),
    ui: { hideZero: true, boqTab: 't1', elecTab: 'lv', cable: { month: '', pick: 'price', seller: 'mix' } },
    revs: [],
    actual: { base: '', view: 'all', tab: 'all', mode: 'cmp', contract: null, memo: '', rows: [] },
    wiring: { state: null },   // 배선 계획 탭의 시나리오들(배선 비교기가 넘겨준 그대로)
  };
  if (tpl) {
    if (tpl.cats && tpl.cats.length) p.cats = clone(tpl.cats);
    if (Array.isArray(tpl.boqTabs)) p.boqTabs = clone(tpl.boqTabs);
    if (tpl.items) p.items = clone(tpl.items).map(it => Object.assign(it, { q: null }));
    if (tpl.risk) p.risk = clone(tpl.risk);
    if (tpl.pricing) p.pricing = Object.assign(clone(DEFAULT_PRICING), clone(tpl.pricing), { discount: 0 });
    if (tpl.fx) p.fx = clone(tpl.fx);
    if (tpl.design) p.design = Object.assign(clone(DEFAULT_DESIGN), clone(tpl.design));
    if (tpl.quote) QUOTE_KEYS.forEach(k => { if (tpl.quote[k] !== undefined) p.quote[k] = tpl.quote[k]; });
  }
  return p;
}

/* 예전 저장본: 전기공사 LV/MV/HV 분리, 면적 단위 평 */
const PY = 3.305785;
const AREA_MAP = { F1: ['areaM2', 'areaPy'], F8: ['slopeM2', 'slopePy'], G1: ['omBldgM2', 'omBldgPy'], G2: ['storeM2', 'storePy'] };
const MV_ITEMS = ['C3', 'C8', 'C9', 'D5', 'D8'];
function migrateLayout(obj, rawDesign) {
  const cats = obj.cats || (obj.cats = []);
  const c = cats.find(x => x.id === 'C'), d = cats.find(x => x.id === 'D');
  if (c && !cats.some(x => x.id === 'CM')) {
    cats.splice(cats.indexOf(c) + 1, 0, { id: 'CM', name: '전기공사 MV' });
    if (c.name === '전기·설치공사') c.name = '전기공사 LV';
    if (d && d.name === '변전설비') d.name = '전기공사 HV';
  }
  if (cats.some(x => x.id === 'CM')) (obj.items || []).forEach(it => { if (MV_ITEMS.includes(it.id) && (it.cat === 'C' || it.cat === 'D')) it.cat = 'CM'; });
  (obj.items || []).forEach(it => {
    const m = AREA_MAP[it.id];
    if (m && it.unit === '㎡') { it.unit = '평'; it.p = Math.round((+it.p || 0) * PY); if (it.q != null && it.q !== '') it.q = +it.q / PY; if (it.f === m[0]) it.f = m[1]; }
    if (it.id === 'H3' && it.unit === 'ha') { it.unit = '평'; it.p = Math.round((+it.p || 0) / 3025); if (it.q != null && it.q !== '') it.q = +it.q * 3025; if (it.f === 'areaHa') it.f = 'areaPy'; }
    if (it.id === 'F5' && it.basis === '부지 15ha당 1개소') it.basis = '부지 약 4.5만 평당 1개소';
  });
  const ds = obj.design, rd = rawDesign || {};
  if (ds) {
    if (rd.omBldgPy == null && rd.omBldgM2 != null) ds.omBldgPy = Math.round(rd.omBldgM2 / PY * 10) / 10;
    if (rd.storePy == null && rd.storeM2 != null) ds.storePy = Math.round(rd.storeM2 / PY * 10) / 10;
  }
  obj.layoutV = 2;
  return obj;
}

/* 외화 단가(예전 저장본)를 원화로 환산 */
function toKRW(items, fx) {
  (items || []).forEach(it => {
    if (it.cur && it.cur !== 'KRW') { const r = +(fx && fx[it.cur]) || 0; it.p = Math.round((+it.p || 0) * r * 100) / 100; }
    it.cur = 'KRW';
    if (it.vendor == null) it.vendor = '';
  });
  return items;
}
function normalizeCfg(cfg) {
  if (cfg) cfg.equip = normalizeEquip(cfg.equip);   // 모듈·인버터 목록
  if (cfg && cfg.template && Array.isArray(cfg.template.items)) {
    toKRW(cfg.template.items, cfg.template.fx || { USD: 1500, EUR: 1750, CNY: 210 });
    migrateCables(cfg.template.items, cfg.template.design);
    if (!(cfg.template.layoutV >= 2)) {
      const raw = cfg.template.design ? Object.assign({}, cfg.template.design) : null;
      if (cfg.template.design) cfg.template.design = Object.assign({}, DEFAULT_DESIGN, cfg.template.design);
      migrateLayout(cfg.template, raw);
    }
  }
  return cfg;
}

/* 저장본 보정: 누락 필드 채우기 */
function normalizeProject(p) {
  const base = newProject();
  const out = Object.assign({}, base, p);
  out.design = Object.assign({}, base.design, p.design || {});
  ['dcac', 'mount', 'tblTracker', 'pileTracker'].forEach(k => { delete out.design[k]; });
  out.fx = Object.assign({}, base.fx, p.fx || {});
  out.pricing = Object.assign({}, base.pricing, p.pricing || {});
  out.pricing.adj = Object.assign({}, (p.pricing && p.pricing.adj) || base.pricing.adj);
  out.quote = Object.assign({}, base.quote, p.quote || {});
  out.info = Object.assign({}, base.info, p.info || {});
  out.ui = Object.assign({}, base.ui, p.ui || {});
  out.items = Array.isArray(p.items) ? p.items.filter(it => !/isTracker/.test(String(it.f || ''))).map(it => Object.assign({ q: null, cur: 'KRW', p: 0, on: true, tag: '', basis: '', vendor: '', spec: '', unit: '식', f: '1' }, it)) : base.items;
  toKRW(out.items, (p && p.fx) || base.fx);
  migrateCables(out.items, p && p.design);
  if (!(p && p.layoutV >= 2)) migrateLayout(out, p && p.design); else out.layoutV = 2;
  out.risk = Array.isArray(p.risk) ? p.risk : base.risk;
  out.cats = Array.isArray(p.cats) && p.cats.length ? p.cats.map(c => ({ id: String(c.id), name: String(c.name == null ? '' : c.name) })) : clone(DEFAULT_CATS);
  const ids = new Set(out.cats.map(c => c.id));
  if (out.items.some(it => !ids.has(it.cat))) {
    if (!ids.has('etc')) out.cats.push({ id: 'etc', name: '기타' });
    out.items.forEach(it => { if (!ids.has(it.cat)) it.cat = 'etc'; });
  }
  out.boqTabs = normalizeTabs(p && p.boqTabs, out.cats);
  out.revs = Array.isArray(p && p.revs) ? p.revs.filter(r => r && r.snap && r.sum) : [];
  out.actual = normalizeActual(p && p.actual);
  out.wiring = { state: p && p.wiring && p.wiring.state && typeof p.wiring.state === 'object' && Array.isArray(p.wiring.state.scenarios) ? p.wiring.state : null };
  if (wirePlanOf(p)) out.wiring.drawing = { plan: wirePlanOf(p) };   // 견적기 1.9.5~1.9.8 에서 도면을 넣어 저장한 견적(20-drawing.js)
  if (out.design.wire && typeof out.design.wire !== 'object') delete out.design.wire;
  if (out.design.wire) out.design.wire = wireKeyNow(out.design.wire);
  wireDrop33(out);   // 예전 버전에서 33kV 내부망 안을 반영해 둔 견적은 그 반영을 걷어 낸다(내부망은 22.9kV 만 다룬다)
  return out;
}
function normalizeTabs(tabs, cats) {
  const ids = new Set((cats || []).map(c => c.id)), seen = new Set();
  const src = Array.isArray(tabs) ? tabs : DEFAULT_BOQ_TABS;
  return src.map(t => ({
    id: String(t.id), name: String(t.name == null ? '' : t.name),
    cats: (t.cats || []).map(String).filter(c => ids.has(c) && !seen.has(c) && !!seen.add(c)),
  }));
}
