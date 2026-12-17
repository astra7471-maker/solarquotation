// 배치 조건 입력. path 는 배선안 파라미터의 경로다.
// 화면에는 배치와 전선을 정하는 것만 둔다. 견적기가 정하는 값(용량·모듈·인버터·행 간격·여장률)은 ‘설계 조건’ 탭에 있고,
// 계통·손실·공사비 기준은 배선안에 저장된 값을 그대로 쓴다.

import { familiesFor, familyOf, parcelMode } from '../engine/index.js';
import { num } from './dom.js';

const isCentral = (p) => p.inverter.type === 'central';
const drawn = (p) => p.site.mode === 'drawing';
// 도면이 정하므로 묻지 않는 값
const free = (fn) => (p) => !drawn(p) && (!fn || fn(p));
// 단위 발전소로 나눈 단지이고 부지가 자동 직사각형일 때(필지로 나눠 배치할 수 있는 경우)
const splitSite = (p) => p.station.plants > 0 && !p.station.sections && p.site.mode !== 'polygon' && !drawn(p);
const atStation = (p, r) => !isCentral(p) && (p.inverter.placement === 'station' || (p.inverter.placement === 'auto' && !!(r && r.atStation)));
const TOPOLOGY = [{ v: 'radial', label: '방사형' }, { v: 'chain', label: '직렬' }, { v: 'loop', label: '루프' }];

/** 전선 한 구분의 종류와 굵기. 굵기는 ‘자동 · 경제 굵기 · 고정 굵기’를 한 칸에서 고른다 */
function cableMain(cat, title, show) {
  const k = `cables.${cat}`;
  const near = (p) => familyOf(p.cables[cat].family, cat).sizes.reduce((a, b) => (Math.abs(b.s - p.cables[cat].size) < Math.abs(a.s - p.cables[cat].size) ? b : a)).s;
  return [
    { type: 'group', label: title, show },
    { path: `${k}.family`, label: '종류', type: 'select', wide: true, show, options: () => familiesFor(cat).map((f) => ({ v: f.id, label: `${f.short.replace(/\/AL$/, '')} · ${f.material === 'Al' ? '알루미늄' : '동'}`, title: f.label })) },
    {
      id: `cables-${cat}-pick`,
      path: `${k}.size`,
      label: '굵기',
      type: 'select',
      show,
      options: (p) => [{ v: 'min', label: '자동' }, { v: 'econ', label: '경제 굵기' }, ...familyOf(p.cables[cat].family, cat).sizes.map((z) => ({ v: String(z.s), label: `${z.s}㎟` }))],
      get: (p) => (p.cables[cat].mode === 'fixed' ? String(near(p)) : p.cables[cat].mode),
      put: (v) => (v === 'min' || v === 'econ' ? { [`${k}.mode`]: v } : { [`${k}.mode`]: 'fixed', [`${k}.size`]: Number(v) }),
      hint: '자동: 허용전류와 전압강하를 만족하는 가장 가는 굵기. 경제 굵기: 케이블비와 손실비의 합이 가장 작은 굵기. 굵기를 고르면 그 굵기로 고정하고 병렬 수만 늘립니다.',
    },
  ];
}

/** 전선 한 구분의 세부 조건 */
function cableMore(cat, title, show, extra = []) {
  const k = `cables.${cat}`;
  return [
    { type: 'group', label: title, adv: true, show },
    { path: `${k}.minSize`, label: '최소 굵기', type: 'select', numeric: true, adv: true, show: (p) => show(p) && p.cables[cat].mode !== 'fixed', options: (p) => familyOf(p.cables[cat].family, cat).sizes.map((z) => ({ v: z.s, label: `${z.s}㎟` })) },
    { path: `${k}.maxSizes`, label: '굵기 종류 제한', unit: '종', step: 1, adv: true, show, hint: '0 은 제한 없음. 케이블비가 가장 덜 늘어나는 굵기만 남기고 나머지 회로는 한 단계 위 굵기로 올립니다.' },
    { path: `${k}.vdLimit`, label: '전압강하 한도', unit: '%', step: 0.1, adv: true, show },
    { path: `${k}.derate`, label: cat === 'dcString' ? '허용전류 저감계수' : '온도·토양 보정계수', step: 0.05, adv: true, show },
    ...(cat === 'dcString' ? [] : [{ path: `${k}.maxParallel`, label: '최대 병렬', unit: '조', step: 1, adv: true, show }]),
    { path: `${k}.endAllow`, label: '단말 여유', unit: 'm', step: 1, adv: true, show, hint: '회로 한쪽 방향마다 더하는 길이(입상·단말 처리)' },
    ...extra.map((f) => ({ ...f, adv: true, show: f.show ? (p) => show(p) && f.show(p) : show })),
  ];
}

export const SECTIONS = [
  {
    id: 'site',
    title: '부지 · 어레이',
    summary: (p, r) => `${num(r.totals.dcKwp / 1000, 1)} MWp · ${num(r.totals.areaHa, 1)} ha`,
    fields: [
      { type: 'custom', id: 'siteDrawing' },
      { type: 'custom', id: 'siteShape' },
      { type: 'custom', id: 'siteHoles' },
      { path: 'site.aspect', label: '부지 가로세로비', step: 0.1, show: free((p) => p.site.mode !== 'polygon'), hint: '동서 길이 ÷ 남북 길이' },
      { path: 'site.capToTarget', label: '목표 용량까지만 배치', type: 'check', show: free((p) => p.site.mode === 'polygon') },
      { path: 'layout.rowPitch', label: '행 간격', unit: 'm', step: 0.1, show: free() },
      { path: 'layout.tablesPerBand', label: '남북 도로 사이 구조물', unit: '개', step: 1, show: free((p) => !parcelMode(p)) },
      { path: 'layout.rowsPerBlock', label: '동서 도로 사이 행', unit: '행', step: 1, show: free((p) => !parcelMode(p)) },
      // 단위 발전소로 나눈 단지: 땅을 경지정리 필지로 나눠 필지 하나에 발전소 하나씩
      { type: 'group', label: '필지', show: splitSite },
      { path: 'layout.parcel', label: '필지마다 발전소 하나씩 배치', type: 'check', show: splitSite },
      { path: 'layout.parcelRoads', label: '농로·수로 방향', type: 'seg', options: [{ v: 'ew', label: '동서' }, { v: 'ns', label: '남북' }], show: parcelMode },
      { path: 'layout.parcelCols', label: '가로 필지 수', unit: '개', step: 1, show: parcelMode, hint: '0 은 부지 가로세로비에 맞춤' },
      { type: 'custom', id: 'parcelSkip' },
      { type: 'group', label: '필지 크기 · 간격', adv: true, show: parcelMode },
      { path: 'layout.parcelTables', label: '필지 가로 구조물', unit: '개', step: 1, adv: true, show: parcelMode, hint: '0 은 자동: 가로 약 100 m 에서 시작해 세로가 150 m 를 넘지 않게 (KDS 67 50 10 경구의 장변 100~150 m)' },
      { path: 'layout.parcelRows', label: '필지 세로 행', unit: '행', step: 1, adv: true, show: parcelMode, hint: '0 은 자동: 발전소 하나의 구조물이 다 들어가는 만큼' },
      { path: 'layout.parcelMargin', label: '필지 경계 이격', unit: 'm', step: 0.5, adv: true, show: parcelMode },
      { path: 'layout.farmRoadWidth', label: '농로(+용수로) 폭', unit: 'm', step: 0.5, adv: true, show: parcelMode, hint: '기본 8 m = 지선농도 차도 5 m + 길어깨 0.75 m × 2 (KDS 67 35 10) + 용수로 약 1.5 m' },
      { path: 'layout.drainWidth', label: '배수로 폭', unit: 'm', step: 0.5, adv: true, show: parcelMode, hint: '기본 4 m 는 기준에 숫자가 없어 정한 어림값' },
      { path: 'layout.bundWidth', label: '둑 폭', unit: 'm', step: 0.5, adv: true, show: parcelMode, hint: '기본 1 m 는 기준에 숫자가 없어 정한 어림값' },
      { type: 'group', label: '구조물 · 도로', adv: true },
      { path: 'table.stringsPerTable', label: '구조물당 스트링', unit: '개', step: 1, adv: true, show: free() },
      { path: 'table.tiers', label: '모듈 단수', unit: '단', step: 1, adv: true, show: free() },
      { path: 'table.orientation', label: '모듈 방향', type: 'select', options: [{ v: 'portrait', label: '세로' }, { v: 'landscape', label: '가로' }], adv: true, show: free() },
      { path: 'layout.tableGap', label: '구조물 사이 간격', unit: 'm', step: 0.1, adv: true, show: free() },
      { path: 'layout.roadWidth', label: '도로 폭', unit: 'm', step: 0.5, adv: true, show: free((p) => !parcelMode(p)) },
      { path: 'layout.setback', label: '경계 이격', unit: 'm', step: 1, adv: true, show: (p) => !parcelMode(p), hint: '부지 경계에서 어레이까지(외곽 도로·울타리 포함)' },
    ],
  },
  {
    id: 'station',
    title: '인버터 · 수배전반',
    summary: (p, r) => `${isCentral(p) ? '접속반 ' : ''}${num(r.totals.nDevices)} · ${num(r.totals.nStations)}대`,
    fields: [
      {
        path: 'inverter.placement',
        label: (p) => (isCentral(p) ? '접속반 위치' : '인버터 위치'),
        type: 'seg',
        options: (p) => [{ v: 'center', label: '어레이 내부' }, { v: 'roadside', label: '도로변' }, { v: 'auto', label: '비용 최적' }, ...(isCentral(p) ? [] : [{ v: 'station', label: '수배전반 옆' }])],
        hint: '어레이 내부: 묶음 중심의 구조물. 도로변: 남북 도로 옆 행 끝. 비용 최적: 견적의 전선·트렌치·배전반 단가로 쳐서 직접 원가가 가장 낮은 자리. 수배전반 옆: 변압기 옆에 모음.',
      },
      {
        type: 'readout',
        show: (p) => p.inverter.placement === 'auto',
        text: (p, r) => (r.atStation ? `수배전반 옆 ${num(r.totals.nDevices)}대` : `도로변 ${num(r.totals.onRoadDevices)}대 · 어레이 내부 ${num(r.totals.nDevices - r.totals.onRoadDevices)}대`),
      },
      { path: 'station.count', label: '수배전반', unit: '대', step: 1, range: [1, 80] },
      { type: 'readout', text: (p, r) => `평균 ${num(r.totals.stationKva / 1000, 2)} · 최대 ${num(r.totals.stationKvaMax / 1000, 2)} MVA` },
      { type: 'custom', id: 'stationOverrides' },
      { path: 'station.balanceTol', label: '용량 편차 허용', unit: '%', step: 5, adv: true, hint: '0 이면 모든 수배전반에 같은 수의 기기를 물립니다. 키우면 가까운 기기끼리 묶여 저압 전선이 줄어듭니다.' },
      { path: 'station.lvAtStation', label: '인버터~변압기 길이', unit: 'm', step: 1, adv: true, show: atStation },
    ],
  },
  {
    id: 'mv',
    title: '22.9kV 선로',
    summary: (p, r) => `${(TOPOLOGY.find((t) => t.v === p.mv.topology) || { label: '' }).label} · 피더 ${num(r.totals.nFeeders)}`,
    fields: [
      { path: 'mv.topology', label: '구성', type: 'seg', options: TOPOLOGY, hint: '방사형: 수배전반마다 단독 회선. 직렬: 피더 한도 안에서 차례로 연결. 루프: 직렬의 끝을 변전소로 되돌림.' },
      { path: 'mv.feederMaxMva', label: '피더 한도', unit: 'MVA', step: 1, hint: '피더 한 회선에 물리는 수배전반 용량의 합' },
      {
        path: 'mv.substation.preset',
        label: '변전소 위치',
        type: 'select',
        options: [
          { v: 'S', label: '남측 중앙' },
          { v: 'N', label: '북측 중앙' },
          { v: 'E', label: '동측 중앙' },
          { v: 'W', label: '서측 중앙' },
          { v: 'SW', label: '남서 모서리' },
          { v: 'SE', label: '남동 모서리' },
          { v: 'NW', label: '북서 모서리' },
          { v: 'NE', label: '북동 모서리' },
          { v: 'C', label: '어레이 중심' },
          { v: 'custom', label: '직접 지정' },
        ],
        hint: '배치도의 S/S 표시를 끌어 옮겨도 됩니다.',
      },
    ],
  },
  {
    id: 'cables',
    title: '전선',
    summary: (p) => {
      const metal = (cat) => (familyOf(p.cables[cat].family, cat).material === 'Al' ? '알루미늄' : '동');
      return `저압 ${metal(isCentral(p) ? 'dcMain' : 'lv')} · 22.9kV ${metal('mv')}`;
    },
    fields: [
      ...cableMain('dcString', 'DC 스트링', () => true),
      ...cableMain('lv', '저압 AC', (p) => !isCentral(p)),
      ...cableMain('dcMain', 'DC 간선', isCentral),
      ...cableMain('mv', '22.9kV', () => true),
      ...cableMore('dcString', 'DC 스트링', () => true, [
        { path: 'cables.dcString.returnRun', label: '리턴 케이블 포함', type: 'check', hint: '스트링 양 끝이 구조물 반대편에 있어 한쪽 극을 되돌려 오는 결선' },
      ]),
      ...cableMore('lv', '저압 AC', (p) => !isCentral(p)),
      ...cableMore('dcMain', 'DC 간선', isCentral),
      ...cableMore('mv', '22.9kV', () => true, [
        {
          path: 'cables.mv.stdOnly',
          label: (p) => `한전 표준 굵기만 (${familyOf(p.cables.mv.family, 'mv').sizes.filter((z) => z.std).map((z) => z.s).join('·')}㎟)`,
          type: 'check',
          show: (p) => familyOf(p.cables.mv.family, 'mv').sizes.some((z) => !z.std),
        },
        { path: 'cables.mv.taper', label: '구간별로 굵기 줄이기', type: 'check', hint: '끄면 한 피더의 모든 구간에 가장 굵은 구간의 굵기를 씁니다.' },
      ]),
      { type: 'group', label: '트렌치', adv: true },
      { path: 'cables.grouping.auto', label: '회선 수로 저감 자동 계산', type: 'check', adv: true, hint: '회로마다 가장 붐비는 구간의 회선 수를 세어 다조 포설 저감계수를 정합니다.' },
      { path: 'cables.grouping.lvPerTrench', label: (p) => `1열 ${isCentral(p) ? 'DC 간선' : '저압'}`, unit: '회선', step: 1, adv: true, show: (p) => p.cables.grouping.auto },
      { path: 'cables.grouping.mvPerTrench', label: '1열 22.9kV', unit: '회선', step: 1, adv: true, show: (p) => p.cables.grouping.auto },
      { path: 'cables.grouping.dcPerTrench', label: '1열 DC 스트링', unit: '회로', step: 10, adv: true, show: (p, r) => p.cables.grouping.auto && atStation(p, r) },
      { path: 'cables.grouping.spacing', label: '관로 간격', type: 'select', numeric: true, adv: true, options: [{ v: 0, label: '밀착' }, { v: 0.25, label: '0.25 m' }, { v: 0.5, label: '0.5 m' }], show: (p) => p.cables.grouping.auto },
    ],
  },
];

/** 배치도에서 전선 구분마다 쓰는 색(CSS 변수) */
export const SERIES = { dc: '--s-dc', col: '--s-col', mv: '--s-mv' };
