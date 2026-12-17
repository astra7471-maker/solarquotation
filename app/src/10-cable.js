/* ───────────── 케이블 단가 공식 (데네브 베텔게우스 cable.go 이식) ─────────────
   가격 = k × 금속 + 가공
   금속 = 카탈로그 금속 함량(도체 · 22.9kV 동심중성선 · 154kV 알루미늄 시스) × 전달 LME 시세 × 원/$
   가공 = c × 심수^0.429 × (√㎟ + τ)²  ·  판매처(4사·마이너 × 직거래·대리점) · 선종 · 중국산 계수
   목표 = 예상 × 0.962 (구리) / 0.895 (알루미늄) — 실구매 하위 25% */

/* 월별 시세: 구리·알루미늄 LME($/t, World Bank Pink Sheet) · 원/$ · 위안/$ (FRED) */
const METAL_SEED = `
2018-01 7066 2210 1065.64 6.4233
2018-02 7007 2182 1078.47 6.3183
2018-03 6799 2069 1069.94 6.3174
2018-04 6852 2255 1068.05 6.2967
2018-05 6825 2300 1076.66 6.3701
2018-06 6966 2238 1094.36 6.4651
2018-07 6251 2082 1122.20 6.7164
2018-08 6051 2052 1120.43 6.8453
2018-09 6051 2026 1119.82 6.8551
2018-10 6220 2030 1131.62 6.9191
2018-11 6196 1939 1125.35 6.9367
2018-12 6075 1920 1122.42 6.8837
2019-01 5939 1854 1120.33 6.7863
2019-02 6300 1863 1121.83 6.7367
2019-03 6439 1871 1131.60 6.7119
2019-04 6438 1845 1142.16 6.7161
2019-05 6018 1781 1182.95 6.8519
2019-06 5882 1756 1173.78 6.8977
2019-07 5941 1797 1177.23 6.8775
2019-08 5709 1741 1210.38 7.0629
2019-09 5759 1754 1194.11 7.1137
2019-10 5757 1726 1183.45 7.0961
2019-11 5860 1775 1167.30 7.0199
2019-12 6077 1771 1174.71 7.0137
2020-01 6031 1773 1167.46 6.9184
2020-02 5688 1688 1195.34 6.9967
2020-03 5183 1611 1218.19 7.0205
2020-04 5058 1460 1223.13 7.0708
2020-05 5240 1466 1228.13 7.1016
2020-06 5755 1569 1206.95 7.0816
2020-07 6372 1644 1198.62 7.0041
2020-08 6499 1737 1186.86 6.9270
2020-09 6705 1744 1176.86 6.8106
2020-10 6714 1806 1143.77 6.7254
2020-11 7069 1935 1116.10 6.6029
2020-12 7772 2015 1093.79 6.5393
2021-01 7972 2004 1098.24 6.4672
2021-02 8471 2079 1111.81 6.4601
2021-03 8988 2190 1130.25 6.5109
2021-04 9325 2319 1117.86 6.5186
2021-05 10162 2434 1123.66 6.4321
2021-06 9632 2447 1122.61 6.4250
2021-07 9451 2498 1146.39 6.4763
2021-08 9370 2603 1160.99 6.4768
2021-09 9325 2835 1172.82 6.4563
2021-10 9829 2934 1181.89 6.4172
2021-11 9729 2636 1184.06 6.3889
2021-12 9551 2696 1183.89 6.3693
2022-01 9782 3006 1196.03 6.3556
2022-02 9943 3246 1199.12 6.3436
2022-03 10231 3498 1220.84 6.3446
2022-04 10161 3244 1235.15 6.4310
2022-05 9377 2830 1268.81 6.6990
2022-06 9024 2563 1277.41 6.6952
2022-07 7545 2408 1308.03 6.7352
2022-08 7982 2431 1319.41 6.8007
2022-09 7746 2225 1396.37 7.0195
2022-10 7651 2256 1426.07 7.1902
2022-11 8050 2351 1361.79 7.1812
2022-12 8375 2402 1293.56 6.9717
2023-01 9038 2502 1243.07 6.7904
2023-02 8937 2416 1275.42 6.8380
2023-03 8856 2296 1306.02 6.8909
2023-04 8809 2343 1322.06 6.8876
2023-05 8217 2269 1327.48 6.9854
2023-06 8397 2185 1297.25 7.1614
2023-07 8477 2160 1282.28 7.1863
2023-08 8349 2137 1321.76 7.2486
2023-09 8277 2185 1334.24 7.2979
2023-10 7937 2192 1351.51 7.3071
2023-11 8190 2202 1308.15 7.2226
2023-12 8400 2182 1304.39 7.1402
2024-01 8339 2193 1325.91 7.1707
2024-02 8305 2179 1331.33 7.1935
2024-03 8689 2226 1331.68 7.2015
2024-04 9464 2506 1367.86 7.2374
2024-05 10139 2565 1364.72 7.2327
2024-06 9648 2498 1379.05 7.2547
2024-07 9385 2349 1382.05 7.2609
2024-08 8972 2344 1351.44 7.1475
2024-09 9237 2450 1330.70 7.0760
2024-10 9534 2596 1362.37 7.0881
2024-11 9076 2582 1395.02 7.2063
2024-12 8916 2541 1440.00 7.2807
2025-01 8991 2573 1452.19 7.2957
2025-02 9331 2658 1444.79 7.2734
2025-03 9740 2658 1458.35 7.2493
2025-04 9177 2372 1439.78 7.2968
2025-05 9533 2449 1391.44 7.2166
2025-06 9835 2526 1364.68 7.1804
2025-07 9771 2606 1379.30 7.1741
2025-08 9670 2597 1389.00 7.1727
2025-09 9984 2653 1392.91 7.1235
2025-10 10740 2793 1423.08 7.1200
2025-11 10812 2819 1459.88 7.1069
2025-12 11785 2876 1465.36 7.0432
2026-01 13012 3142 1455.50 6.9692
2026-02 12951 3065 1447.29 6.9064
2026-03 12529 3373 1490.52 6.8921
2026-04 12951 3600 1483.80 6.8371
2026-05 13543 3666 1488.40 6.7996
2026-06 13552 3439 1529.46 6.7758
2026-07 13543 3161 1486.01 6.7757
2026-08 14326 3251 1403.22 6.7361
`;
const METAL_SERIES = ['cu', 'al', 'fx', 'cny'];
const METAL_BOUNDS = { cu: [2000, 40000], al: [800, 10000], fx: [500, 3000], cny: [4, 10] };
const METAL_STEP = { cu: 0.4, al: 0.4, fx: 0.2, cny: 0.2 };
const METAL_AGREE = 0.05, METAL_STALE = 6, CABLE_METAL_LAG = 1;

const Metals = { by: null, added: {}, src: [], rev: 0 };
function metalsReset() {
  const by = { cu: {}, al: {}, fx: {}, cny: {} };
  METAL_SEED.split('\n').forEach(line => {
    const f = line.trim().split(/\s+/);
    if (f.length !== 5) return;
    METAL_SERIES.forEach((s, i) => { const v = parseFloat(f[i + 1]); if (isFinite(v)) by[s][f[0]] = v; });
  });
  Metals.by = by; Metals.added = { cu: {}, al: {}, fx: {}, cny: {} }; Metals.rev++;
}
metalsReset();

function validMonth(s) {
  s = String(s || '');
  if (s.length < 7 || s[4] !== '-' || !/^\d{4}-\d{2}/.test(s)) return false;
  const y = +s.slice(0, 4), m = +s.slice(5, 7);
  return y >= 1900 && m >= 1 && m <= 12;
}
function monthParts(s) { return [+String(s).slice(0, 4) || 0, +String(s).slice(5, 7) || 0]; }
function monthsBetween(a, b) { const [ya, ma] = monthParts(a), [yb, mb] = monthParts(b); return (yb - ya) * 12 + mb - ma; }
function monthAdd(month, n) {
  let [y, m] = monthParts(month); m += n;
  while (m < 1) { y--; m += 12; }
  while (m > 12) { y++; m -= 12; }
  return y + '-' + String(m).padStart(2, '0');
}
function monthNow() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function latestBy(series, month) {
  if (series && month in series) return [series[month], month];
  let best = '';
  for (const m in series) if (m <= month && m > best) best = m;
  return best ? [series[best], best] : null;
}
function metalNewest(series) { let best = ''; for (const m in Metals.by[series]) if (m > best) best = m; return best; }

/* 그 달의 시세 (각 계열의 그 달 또는 그 전 가장 최근 달) — 6개월 넘게 지난 값은 쓰지 않음 */
function metalAt(month) {
  if (!validMonth(month)) return null;
  month = month.slice(0, 7);
  const out = { CNY: 0, CNYMonth: '' };
  for (const [s, k] of [['cu', 'Cu'], ['al', 'Al'], ['fx', 'FX']]) {
    const r = latestBy(Metals.by[s], month);
    if (!r || monthsBetween(r[1], month) > METAL_STALE) return null;
    out[k] = r[0]; out[k + 'Month'] = r[1];
  }
  const c = latestBy(Metals.by.cny, month);
  if (c && monthsBetween(c[1], month) <= METAL_STALE) { out.CNY = c[0]; out.CNYMonth = c[1]; }
  return out;
}
/* 케이블은 문서 달의 한 달 전 금속값을 치름 (cableMetalLag) */
function cableMarketOf(month) {
  if (!validMonth(month)) return null;
  return metalAt(monthAdd(month.slice(0, 7), -CABLE_METAL_LAG));
}
function wonPerKg(m, al) { return al ? m.Al / 1000 * m.FX : m.Cu / 1000 * m.FX; }

/* 새 달 시세 합치기: 범위·한 달 변동폭·기존 값과 5% 이내 — 하나라도 어긋나면 전부 거절 */
function metalMerge(got, now) {
  const last = now || '';
  const staged = {};
  for (const s of METAL_SERIES) {
    const months = (got && got[s]) || {};
    const merged = Object.assign({}, Metals.by[s]);
    for (const m of Object.keys(months).sort()) {
      const v = +months[m];
      if (m.length !== 7 || !validMonth(m) || (last && m > last)) continue;
      const b = METAL_BOUNDS[s];
      if (!(v >= b[0] && v <= b[1])) return { n: 0, err: `${s} ${m} = ${v} 범위 밖` };
      if (m in merged) {
        if (Math.abs(v / merged[m] - 1) > METAL_AGREE) return { n: 0, err: `${s} ${m} = ${v} (기존 ${merged[m]})` };
        continue;
      }
      const prev = latestBy(merged, m);
      if (prev && Math.abs(v / prev[0] - 1) > METAL_STEP[s] * Math.max(1, monthsBetween(prev[1], m))) return { n: 0, err: `${s} ${m} 급변 ${prev[0]} → ${v}` };
      merged[m] = v;
      (staged[s] = staged[s] || {})[m] = v;
    }
  }
  let n = 0;
  for (const s in staged) for (const m in staged[s]) { Metals.by[s][m] = staged[s][m]; Metals.added[s][m] = staged[s][m]; n++; }
  if (n) { Metals.rev++; wireSend('design'); }   // 배선 화면의 케이블 단가도 바로 새 시세로
  return { n, err: '' };
}

/* ── 규격 읽기 (cable_spec.go) ── */
const CABLE_CODES = [
  [/(?:FR|TR)?[- ]?CN[- /]?C[EOV](?:[- /]?\(?W\)?)?/, 'mv'],
  [/XLPE/, 'hv'],
  [/F-?FR-?[38]|[TN]FR-?[38]\b|\bFR-?[38]\b/, 'fire'],
  [/(?:TFR|FR|FW|F|N)?-?CVV(?:-?SB?)?|VCT/, 'control'],
  [/H1Z2Z2|SOLAR|PV\s*\(DC\)|\bPV\b/, 'solar'],
  [/HFCO|(?:TFR|FR|F)-?CV|\bN?CV\b|\bFCV\b/, 'lv'],
  [/ACSR[-/ ]?(?:AW[-/ ]?)?(?:TR[-/ ]?)?OC|AW-?TR|\bOC\b|\bTW\b/, 'oh'],
  [/(?:TFR|FR|F)-?GV\b|\bGV\b|HFIX|\bHIV\b|\bKIV\b|\bIV\b|\bDV\b|\bOW\b/, 'wire'],
  [/ACSR|AAAC|\bBC\b|HDCC|\bAS\b|\bHS\b/, 'bare'],
  [/동심\s*중성선/, 'mv'],
  [/내화\s*(?:케이블|전선)|내열\s*(?:케이블|전선)/, 'fire'],
  [/제어\s*케이블/, 'control'],
  [/쏠라|솔라|태양광\s*(?:용\s*)?케이블/, 'solar'],
  [/알(?:루|)미늄\s*절연\s*(?:전선|연선)|강심\s*알(?:루|)미늄\s*절연/, 'oh'],
  [/강심\s*알(?:루|)미늄|나동선|나\s*연동|나\s*경동|경동\s*연선|연동\s*연선/, 'bare'],
  [/접지용\s*비닐|비닐\s*절연\s*전선|절연\s*전선|난연\s*전선/, 'wire'],
  [/PE\s*난연\s*케이블|전력\s*케이블|저압\s*케이블|난연\s*케이블/, 'lv'],
];
const CABLE_COMM_RE = /UTP|STP|FTP|CAT\.?\s*\d|동축|COAX|HFBT|ECX|\d+C-\d*[A-Z]|CPEV|광\s*케이블|광통신|광섬유|OPTIC|FOFC|\bSM\b|RS-?485|AWG|통신|전화|시내\s*쌍|\bLAN\b|TJV|\d+\s*P\b|\d+\s*(?:CORE|코어)(?:\s*[^\s*X×]|\s*$)/;
const CABLE_WORK_RE = /전선관|파형|ELP|가요|트레이|TRAY|접속|단말|슬리브|클램프|단자|받침|보호|행거|표지|덕트|CLEAT|SLIDER|운반|시험|인류|금구|크리트|포장|터파기|되메우기|관로|맨홀|커버|부속|잡자재|용접|철거|매설|부설|포설|설치|신설|가선|시설|펴기|감기|접지봉|입상|지지|테이프|공사|시공|인건|노무|전공|배관|드럼|해체|회수|정리|트렌치|TRENCH|일체형|취부|서포트|SUPPORT|고정|브라켓|BRACKET|바인드|BIND|당기기|긴선|동대/;
const CABLE_SPEC_WORK_RE = /포설|설치|시공|가선|철거|접속|부설|매설/;
const CABLE_LAY_SRC = '포설|설치|신설|시공|가선|부설|매설|시설';
const CABLE_SIZES = new Set([0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 22, 25, 35, 38, 50, 55, 60, 70, 80, 95, 100, 120, 125, 150, 160, 185, 200, 240, 250, 300, 325,
  400, 500, 600, 630, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2500, 3000]);
const CABLE_HV_SIZES = new Set([400, 600, 800, 1000, 1200, 1600, 2000, 2500]);

function foldCable(s) { return String(s == null ? '' : s).normalize('NFKC').toUpperCase().split(/\s+/).filter(Boolean).join(' '); }

function cableVolt(text) {
  const p = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*(KV|V)/.exec(text);
  if (p) { let v = parseFloat(p[2]); if (isFinite(v) && v > 0) { if (p[3] === 'V') v /= 1000; return v; } }
  let best = 0, x;
  const re = /(\d+(?:\.\d+)?)\s*(KV|V)(?:[^A-Z]|$)/g;
  while ((x = re.exec(text))) { let v = parseFloat(x[1]); if (!(v > 0)) continue; if (x[2] === 'V') v /= 1000; best = Math.max(best, v); }
  return best;
}
function nearestCableSize(a) {
  let best = Math.round(a * 100) / 100, gap = Infinity;
  CABLE_SIZES.forEach(v => { const d = Math.abs(v - a); if (d <= 0.05 * v && d < gap) { best = v; gap = d; } });
  return best;
}
function cableSize(text, family) {
  const num = s => { const v = parseFloat(s); return isFinite(v) ? v : 0; };
  let area = 0, cores = 0, m;
  if ((m = /(\d+(?:\.\d+)?)\s*(?:SQ(?:MM)?|MM2|MM3)/.exec(text))) area = num(m[1]);
  else if ((m = /(\d+(?:\.\d+)?)\s*\/\s*(\d+)\s*C(?:[^A-Z]|$)/.exec(text)) && CABLE_SIZES.has(num(m[1]))) { area = num(m[1]); cores = num(m[2]); }
  if (cores === 0) {
    if ((m = /(?:^|[^0-9.A-Z])(\d+)\s*(?:C|심)(?:[^A-WYZ가-힣]|$)/.exec(text))) cores = num(m[1]);
    else if ((m = /(?:SQ|MM2)\s*[X×*]\s*(\d+)\s*C?(?:[^0-9.A-Z]|$)/.exec(text))) cores = num(m[1]);
  }
  if ((m = /(?:^|[^0-9.A-Z])(\d+)\s*[X×*]\s*(\d+(?:\.\d+)?)(?:\s*(?:SQ|MM)|[^0-9.]|$)/.exec(text))) {
    const n = num(m[1]), a = num(m[2]);
    if (area === 0 && n >= 1 && n <= 61 && CABLE_SIZES.has(a)) { area = a; if (cores === 0) cores = n; }
    else if (area > 0 && cores === 0 && n >= 1 && n <= 61 && a === area) cores = n;
  }
  if (area === 0) {
    const re = /(\d+(?:\.\d+)?)\s*MM(?:[^0-9A-Z]|$)/g, wire = family === 'wire' || family === 'control' || family === 'fire' || family === 'bare';
    while ((m = re.exec(text))) {
      const v = num(m[1]);
      if (v >= 10 && CABLE_SIZES.has(v)) area = v;
      else if (wire && v > 0.5 && v < 6 && m[1].includes('.')) area = nearestCableSize(Math.PI / 4 * v * v);
      if (area > 0) break;
    }
  }
  if (area === 0) {
    const re = /(?:^|[\s,(])(\d+(?:\.\d+)?)(?:[\s,)]|$)/g;
    while ((m = re.exec(text))) { const v = num(m[1]); if (v >= 1 && CABLE_SIZES.has(v)) { area = v; break; } }
  }
  if (area <= 0 || area > 3000 || cores > 100) return null;
  return { area, cores };
}
/* 이름·규격을 케이블로 읽음. 통신·광·시공·부속 줄, 선종·굵기 없는 줄은 null */
function parseCable(name, spec, supplied) {
  let fname = foldCable(name), fspec = foldCable(spec);
  if (supplied) { const re = new RegExp(CABLE_LAY_SRC, 'g'); fname = fname.replace(re, ' '); fspec = fspec.replace(new RegExp(CABLE_LAY_SRC, 'g'), ' '); }
  const text = fname + ' ' + fspec;
  if (CABLE_COMM_RE.test(text) || CABLE_WORK_RE.test(fname) || CABLE_SPEC_WORK_RE.test(fspec)) return null;
  const c = { family: '', type: '', volt: cableVolt(text), cores: 1, area: 0, al: false, alloy: false, steel: false, sub: false, screen: false, tenfold: false };
  for (const [re, fam] of CABLE_CODES) { const m = re.exec(text); if (m && m[0]) { c.family = fam; c.type = m[0].trim(); break; } }
  if (c.family === '' && c.volt >= 66 && text.includes('케이블')) c.family = 'hv';
  else if (c.family === '' && text.includes('DC') && c.volt === 1.5) c.family = 'solar';
  else if (c.family === '') return null;
  else if (c.volt >= 66 && (c.family === 'lv' || c.family === 'mv')) c.family = 'hv';
  else if (c.volt >= 3.3 && c.volt < 66 && (c.family === 'lv' || c.family === 'hv')) c.family = 'mv';
  else if (c.volt > 0 && c.volt < 3.3 && c.family === 'hv') c.family = 'lv';
  const AL = /(?:^|[^A-Z])AL(?:[^A-Z]|$)|알루미늄|알미늄|ALUMIN/, CU = /(?:^|[^A-Z])CU(?:[^A-Z]|$)|구리|COPPER/;
  c.al = AL.test(text) || text.includes('ACSR') || text.includes('AAAC') || (c.family === 'oh' && !CU.test(text));
  if (c.al && CU.test(text) && !text.includes('ACSR') && !text.includes('AAAC')) c.al = false;
  c.alloy = text.includes('AAAC');
  c.steel = text.includes('ACSR') || text.includes('SWA') || text.includes('외장');
  if (text.includes('해저') || text.includes('SUBMARINE')) { c.sub = true; c.steel = true; }
  c.screen = c.family === 'control' && /CVV-?S|CVVS|-SB\b|차폐/.test(text);
  const sz = cableSize(text, c.family);
  if (!sz) return null;
  let area = sz.area;
  if (c.family === 'hv' && area < 200) {
    if (!CABLE_HV_SIZES.has(area * 10)) return null;
    area *= 10; c.tenfold = true;
  }
  c.area = area;
  if (sz.cores > 0) c.cores = sz.cores;
  else if (c.family === 'wire' && text.includes('DV')) c.cores = 2;
  return c;
}
/* 선종 하나를 읽음: [코드, 계열] — 코드가 없으면 [접은 글자, ''] */
function cableTypeRead(t) {
  const text = foldCable(t);
  for (const [re, fam] of CABLE_CODES) { const m = re.exec(text); if (m && m[0]) return [m[0].trim(), fam]; }
  return [text, ''];
}
function cableTypePowered(t, family) {
  if (CABLE_COMM_RE.test(foldCable(t))) return false;
  return family === '' || !!CABLE_BUILDS[family];
}
function cableTypeKey(t) { return String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function cableTypeOf(t) { const [typ, fam] = cableTypeRead(t); return [cableTypeKey(typ), cableTypePowered(t, fam)]; }

/* ── 가격 (cable.go · cable_metal.go · cable_target.go) ── */
const CABLE_BUILDS = {
  hv: { k: 1.084, c: 34.37, tau: 39.17, multi: false },
  mv: { k: 1.084, c: 15.57, tau: 12.74, multi: true },
  lv: { k: 1.084, c: 6.03, tau: 6.80, multi: true },
  wire: { k: 1.084, c: 7.44, tau: 2.88, multi: false },
  solar: { k: 0.956088, c: 5.31846, tau: 6.80, multi: true },   // 0.6/1kV × 0.882
  oh: { k: 1.128, c: 9.09, tau: 4.34, multi: false },
  bare: { k: 0.948, c: 6.46, tau: 1.79, multi: false },
};
const CABLE_K = {
  coreExp: 0.429, subsea: 5.0, china: 0.854, chinaSolar: 0.85, chinaLVAl: 0.76,
  directMajor: 0.953, directMinor: 0.949, dealerMajor: 1.061, sellerMix: 0.979,
  kindOH: 0.88, kindBareAl: 1.13, kindBare: 1.07, kindTFRGV: 1.55, kindFRCNCO: 1.28,
  densityCu: 8.89, densityAl: 2.70, neutralCu: 1 / 3, neutralAl: 0.205, targetCu: 0.962, targetAl: 0.895,
};
const CABLE_HV_SHEATH = [[400, 96, 2.7], [600, 103, 2.9], [1200, 115, 2.5], [2000, 127, 2.6], [2500, 135, 2.8]];
function cablePowered(c) { return !!(c && CABLE_BUILDS[c.family]); }
function cableSheathAl(area) {
  const at = i => { const s = CABLE_HV_SHEATH[i]; return Math.PI * (s[1] - 15) * s[2] * 1.1; };
  if (area <= CABLE_HV_SHEATH[0][0]) return at(0);
  for (let i = 1; i < CABLE_HV_SHEATH.length; i++) {
    if (area <= CABLE_HV_SHEATH[i][0]) {
      const t = Math.log(area / CABLE_HV_SHEATH[i - 1][0]) / Math.log(CABLE_HV_SHEATH[i][0] / CABLE_HV_SHEATH[i - 1][0]);
      return at(i - 1) + t * (at(i) - at(i - 1));
    }
  }
  return at(CABLE_HV_SHEATH.length - 1);
}
function cableMetal(c, m) {
  let metal = c.cores * c.area * (c.al ? CABLE_K.densityAl : CABLE_K.densityCu) * 1e-3 * wonPerKg(m, c.al);
  if (c.family === 'mv') metal += (c.al ? CABLE_K.neutralAl : CABLE_K.neutralCu) * c.area * c.cores * CABLE_K.densityCu * 1e-3 * wonPerKg(m, false);
  else if (c.family === 'hv') metal += cableSheathAl(c.area) * c.cores * CABLE_K.densityAl * 1e-3 * wonPerKg(m, true);
  return metal;
}
/* 제조사: 0 모름 · 1 4사 · 2 마이너 · 3 중국산 / 판매 경로: 0 모름 · 1 직거래 · 2 대리점 */
const MAKER_NONE = 0, MAKER_MAJOR = 1, MAKER_MINOR = 2, MAKER_CHINA = 3;
const CH_NONE = 0, CH_DIRECT = 1, CH_DEALER = 2;
const CABLE_CHINA_RE = /ZTT|난양|NANYANG|JOCA|썬킨|SUN\s*KEAN|중경|이피아이|HENGTONG|형통|FAR\s*EAST|원동전선|BAOSHENG|보승|QIFAN|ORIENT\s*CABLE|중국산|중국\s*제|국외|수입산/i;
const CABLE_MAJOR_RE = /\bLS\b|LS\s*전선|엘에스\s*전선|LS\s*C(?:ABLE|&S)|대한\s*전선|TAIHAN|가온\s*전선|GAON\s*CABLE|일진\s*전기|ILJIN/i;
const CABLE_MINOR_RE = /대신\s*전선|서울\s*전선|극동\s*전선|대원\s*전선|진로\s*전선|세원\s*전선|고려\s*전선|한일\s*전선|금호\s*전선|경신\s*전선|넥상스|NEXANS|일반사/i;
function squashText(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }
function makerOf(text, vendor) {
  text = text || ''; vendor = vendor || '';
  if (CABLE_CHINA_RE.test(text) || CABLE_CHINA_RE.test(vendor)) return MAKER_CHINA;
  if (CABLE_MAJOR_RE.test(text)) return MAKER_MAJOR;
  if (CABLE_MINOR_RE.test(text)) return MAKER_MINOR;
  if (CABLE_MAJOR_RE.test(vendor)) return MAKER_MAJOR;
  if (CABLE_MINOR_RE.test(vendor) || squashText(vendor).includes('전선')) return MAKER_MINOR;
  return MAKER_NONE;
}
function makerWord(mk) { return mk === MAKER_MAJOR ? '4사' : mk === MAKER_MINOR ? '마이너' : mk === MAKER_CHINA ? '중국산' : ''; }
function channelWord(ch) { return ch === CH_DIRECT ? '직거래' : ch === CH_DEALER ? '대리점' : ''; }
function sellerWord(s) {
  const maker = makerWord(s.maker);
  if (s.maker === MAKER_CHINA || s.channel === CH_NONE) return maker;
  return (maker || makerWord(MAKER_MINOR)) + ' ' + channelWord(s.channel);
}
function cableSellerFactor(c, s) {
  if (s.maker === MAKER_CHINA || c.family === 'oh' || c.family === 'bare') return 1;
  if (s.channel === CH_DIRECT && s.maker === MAKER_MAJOR) return CABLE_K.directMajor;
  if (s.channel === CH_DIRECT) return CABLE_K.directMinor;
  if (s.channel === CH_DEALER && s.maker === MAKER_MAJOR) return CABLE_K.dealerMajor;
  if (s.channel === CH_DEALER) return 1;
  return CABLE_K.sellerMix;
}
function cableKindFactor(c) {
  if (c.family === 'oh') return CABLE_K.kindOH;
  if (c.family === 'bare' && c.al) return CABLE_K.kindBareAl;
  if (c.family === 'bare') return CABLE_K.kindBare;
  return 1;
}
function cableKindWork(c) {
  const k = cableTypeKey(c.type);
  if (k === 'TFRGV' && c.family === 'wire') return CABLE_K.kindTFRGV;
  if (k === 'FRCNCOW' && c.family === 'mv') return CABLE_K.kindFRCNCO;
  return 1;
}
function cableOrigin(c, maker) {
  if (maker !== MAKER_CHINA) return 1;
  if (c.family === 'solar') return CABLE_K.chinaSolar;
  if (c.family === 'lv' && c.al) return CABLE_K.chinaLVAl;
  return 1;
}
function fitCable(c, m, maker) {
  const b = CABLE_BUILDS[c.family];
  const metal = cableMetal(c, m);
  const cores = b.multi ? Math.pow(c.cores, CABLE_K.coreExp) : c.cores;
  const d = Math.sqrt(c.area) + b.tau;
  let work = b.c * cores * d * d;
  if (c.sub) work *= CABLE_K.subsea;
  if (maker === MAKER_CHINA) work *= CABLE_K.china;
  const q = { spec: c, m, seller: { maker, channel: CH_NONE }, kind: 1, kindWork: 1, origin: 1, sold: 1, metalWon: b.k * metal, workWon: work };
  q.price = q.metalWon + q.workWon;
  return q;
}
function priceCable(c, m, s) {
  s = s || { maker: MAKER_NONE, channel: CH_NONE };
  const q = fitCable(c, m, s.maker);
  q.seller = s;
  q.kind = cableKindFactor(c); q.kindWork = cableKindWork(c); q.origin = cableOrigin(c, s.maker); q.sold = cableSellerFactor(c, s);
  const f = q.kind * q.origin * q.sold;
  q.metalWon = q.metalWon * f; q.workWon = q.workWon * q.kindWork * f;
  q.price = q.metalWon + q.workWon;
  return q;
}
function cableTarget(price, al) { return price * (al ? CABLE_K.targetAl : CABLE_K.targetCu); }

/* 근거 문구 (데네브와 같은 표기) */
function goTrimZeros(s) { return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; }
function goFixed(x, d) {
  const p = Math.pow(10, d), y = x * p;
  if (!Number.isInteger(y) && Number.isInteger(y * 2)) { const f = Math.floor(y); return ((f % 2 === 0 ? f : f + 1) / p).toFixed(d); }
  return x.toFixed(d);
}
function goGroup(s) { const neg = s.startsWith('-'); s = s.replace(/^-/, ''); return (neg ? '-' : '') + s.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function formatMoney(v) {
  if (Math.abs(v) < 100 && v !== Math.trunc(v)) return goTrimZeros((Math.round(v * 100) / 100).toFixed(2));
  return goGroup(String(Math.round(v)));
}
function manWon(v) {
  if (v >= 1e6) return formatMoney(Math.round(v / 1e4)) + '만';
  if (v >= 1e4) return goTrimZeros(goFixed(v / 1e4, 1)) + '만';
  return formatMoney(Math.round(v));
}
function cableHow(q) {
  const m = q.m, c = q.spec;
  let s = '케이블 공식 · ';
  if (c.al && c.family === 'mv') s += `알루미늄 ${formatMoney(m.Al)}$/t·구리 ${formatMoney(m.Cu)}$/t`;
  else if (c.al) s += `알루미늄 ${formatMoney(m.Al)}$/t`;
  else s += `구리 ${formatMoney(m.Cu)}$/t`;
  s += ` × ${formatMoney(m.FX)}원 (${c.al ? m.AlMonth : m.CuMonth}) · 금속 ${manWon(q.metalWon)} + 가공 ${manWon(q.workWon)} = ${manWon(q.price)}원/m`;
  const w = sellerWord(q.seller);
  if (w) s += ' · ' + w;
  if (q.seller.channel === CH_NONE && q.seller.maker !== MAKER_CHINA && q.sold !== 1 && q.sold !== 0) s += ' · 판매처 평균';
  const f = q.origin * q.sold;
  if (f !== 1 && f !== 0) s += ' ×' + String(f);
  if (q.kind !== 1) s += ' · 선종 ×' + String(q.kind);
  if (q.kindWork !== 1 && q.kindWork !== 0) s += ' · 선종 가공 ×' + String(q.kindWork);
  if (c.tenfold) s += ' · ' + String(c.area) + '㎟로 읽음';
  return s;
}
