// 부지와 도면: 모든 배선안이 함께 쓰는 땅을 다룬다.
//  1) 공통 조건: 땅과 구조물은 안마다 다를 까닭이 없으므로 한 안에서 고치면 모든 안에 옮긴다.
//     안마다 다르게 저장된 프로젝트를 열면 무엇이 다른지 알리고, 단추로 맞추게 한다.
//  2) 도면 가져오기: 모듈이 그려진 배치도(DWG·DXF)를 읽어, 그려진 자리 그대로 배치로 쓴다.
//     같은 어레이를 전체 배치도와 확대도에 또 그린 도면이면 한 벌만 쓰고, 단추로 모두 쓰게 바꿀 수 있다.

import { cheapestCount, withinLimits } from '../engine/apart.js';
import { drawingLayout, forgetDrawing, registerDrawing } from '../engine/drawing.js';
import { evaluate } from '../engine/evaluate.js';
import { clone, getPath, setPath } from '../engine/index.js';
import { tableDims } from '../engine/layout.js';
import { copiesIn, readLayout } from '../dwg/read.js';
import { fromPlan } from '../dwg/plan.js';
import { featureCode } from './drawmap.js';
import { h, num } from './dom.js';
import { hasCore, loadCore } from './dwgcore.js';

/** 도면 해석기의 출처(배포할 때 밝혀야 한다) */
export const CORE_NOTICE = '도면 해석: acadrust 0.6.9 (MPL-2.0, 고치지 않음 · https://crates.io/crates/acadrust). “DWG”는 Autodesk 의 상표이며 이 프로그램은 Autodesk 와 관계가 없습니다.';

const DRAWING_FILE = /\.(dwg|dxf)$/i;
const MAX_FILE = 80 * 1048576;
const COPY_LABEL = { one: '한 벌만 쓰기', all: '모두 쓰기' };
const drawn = (p) => p.site.mode === 'drawing';

// 모든 배선안이 함께 쓰는 값: 땅과 구조물, 계통 조건, 단가·손실 평가
const COMMON_PATH = /^(site|layout|module|table|econ)\.|^inverter\.(maxKva|acVoltage)$|^mv\.(faultKa|faultSec|pf)$|^cables\.tempC$/;
const GEOM_PATH = /^(site|layout|module|table|inverter)\./;

/**
 * @param c {{ state, host, sections:object[], active:()=>object, result:()=>object, map:()=>object, form:()=>object,
 *             recompute:()=>void, persist:()=>void, forget:()=>void, renderTools:()=>void }}
 *   forget 은 안마다 기억해 둔 계산 결과를 버린다(땅이 바뀌어 모든 안을 다시 계산해야 할 때)
 */
export function setupLand(c) {
  const { state, host } = c;
  let booted = false;
  let track = { id: '', key: '' };
  let lastHint = '';
  // copies: 같은 어레이를 또 그린 도면일 때 { sure, places, one, all, open }. one · all 은 한 벌만 · 모두 쓴 배치, open 은 아직 고르지 않은 것
  // told: 방금 열었거나 바꾼 것을 배치도 위에도 적는다
  const dwg = { busy: false, msg: '', bytes: null, id: '', name: '', grid: null, copies: null, told: false };
  const labels = new Map(); // 입력 항목의 경로 → 이름(안마다 다른 조건을 알릴 때 쓴다)
  for (const s of c.sections) for (const f of s.fields) if (f.path && typeof f.label === 'string') labels.set(f.path, f.label);
  const diffBar = h('p', { class: 'cond-diff', id: 'cond-diff', role: 'status', hidden: true });
  const fileIn = h('input', { type: 'file', id: 'dwg-file', accept: '.dwg,.dxf', hidden: true, 'aria-label': '배치 도면(DWG · DXF) 열기' });

  /** @param before 안마다 다른 조건을 알리는 줄을 끼워 넣을 자리(그 앞) */
  function afterBoot(before) {
    booted = true;
    document.body.append(fileIn);
    before.before(diffBar);
    fileIn.addEventListener('change', () => {
      const f = fileIn.files && fileIn.files[0];
      fileIn.value = '';
      if (f) openFile(f);
    });
    // 도면 파일을 화면에 끌어다 놓아도 연다(그냥 두면 브라우저가 화면을 그 파일로 바꿔 버린다)
    const files = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    document.addEventListener('dragover', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = hasCore() ? 'copy' : 'none';
    });
    document.addEventListener('drop', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      const list = Array.from(e.dataTransfer.files || []);
      const f = list.find((x) => DRAWING_FILE.test(x.name));
      if (f && hasCore()) openFile(f);
      else if (list.length && hasCore()) say('끌어다 놓을 수 있는 파일은 .dwg · .dxf 입니다');
    });
    showDiff();
    setTimeout(lookSaved, 0);
  }

  // ── 공통 조건 ───────────────────────────────────────────────────
  /** 입력칸에서 공통 조건을 고쳤을 때: 같은 값을 다른 안에도 넣는다(안마다 다른 선택은 건드리지 않는다) */
  function spread(path, value) {
    if (!COMMON_PATH.test(path)) return;
    const sc = c.active();
    for (const o of state.scenarios) {
      if (o === sc) continue;
      setPath(o.params, path, clone(value));
      if (GEOM_PATH.test(path)) o.params.station.overrides = {};
    }
  }

  // 도면과 쓸 구역은 공통이고, 기기와 도로 후보의 선택은 해당 안에만 속한다.
  const sharedSite = (site) => (site.drawing ? { ...site, drawing: { ...site.drawing, use: undefined } } : site);
  function copySite(dest, source) {
    const before = dest.site.drawing;
    dest.site = clone(sharedSite(source));
    if (before?.use && source.drawing?.id === before.id && JSON.stringify(source.drawing.skip) === JSON.stringify(before.skip)) dest.site.drawing.use = before.use;
  }
  // 공통 조건 가운데 안마다 값이 다른 것의 경로. 부지(경계·제외 구역·도면)는 한 덩어리로 본다
  function leavesOf(o, path, out) {
    for (const k of Object.keys(o || {})) {
      const at = path ? `${path}.${k}` : k;
      if (at === 'site') out.site = JSON.stringify({ ...sharedSite(o.site), preset: '', aspect: o.site.mode === 'auto' ? o.site.aspect : 0 });
      else if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) leavesOf(o[k], at, out);
      else if (COMMON_PATH.test(at)) out[at] = JSON.stringify(o[k]);
    }
    return out;
  }
  function diffPaths() {
    const sc = c.active();
    if (!sc || state.scenarios.length < 2) return [];
    const mine = leavesOf(sc.params, '', {});
    const out = new Set();
    for (const o of state.scenarios) {
      if (o === sc) continue;
      const other = leavesOf(o.params, '', {});
      for (const k of new Set([...Object.keys(mine), ...Object.keys(other)])) if (mine[k] !== other[k]) out.add(k);
    }
    return [...out];
  }
  function showDiff() {
    const list = diffPaths();
    diffBar.hidden = !list.length;
    if (!list.length) return;
    const names = [...new Set(list.map((k) => (k === 'site' ? '부지 형상' : labels.get(k) || '계통·손실 조건')))];
    diffBar.replaceChildren(
      h('span', { text: `안마다 다름 · ${names.slice(0, 4).join(' · ')}${names.length > 4 ? ` 외 ${names.length - 4}` : ''}` }),
      h('button', { type: 'button', class: 'btn small', id: 'cond-same', text: '지금 안 값으로 맞추기', onClick: () => makeSame(list) }),
    );
  }
  function makeSame(list) {
    const sc = c.active();
    const geom = list.some((k) => k === 'site' || GEOM_PATH.test(k));
    for (const o of state.scenarios) {
      if (o === sc) continue;
      for (const k of list) {
        if (k === 'site') copySite(o.params, sc.params.site);
        else setPath(o.params, k, clone(getPath(sc.params, k)));
      }
      if (geom) o.params.station.overrides = {};
    }
    c.forget();
    c.recompute();
    c.persist();
  }

  /** 계산을 마칠 때마다: 부지(경계·제외 구역·도면)를 배치도나 부지 고치기로 바꿨으면 다른 안의 땅도 같게 한다 */
  function onRecompute() {
    const sc = c.active();
    if (sc) {
      const key = JSON.stringify(sharedSite(sc.params.site));
      if (track.id === sc.id && track.key && track.key !== key) {
        let moved = 0;
        for (const o of state.scenarios) {
          if (o === sc || JSON.stringify(sharedSite(o.params.site)) === key) continue;
          copySite(o.params, sc.params.site);
          o.params.station.overrides = {};
          moved += 1;
        }
        if (moved) c.persist();
      }
      track = { id: sc.id, key };
    }
    pruneDrawings();
    // 도면과 설계 조건의 용량이 같아지거나 달라지면 배치도 위의 안내 줄도 바꾼다
    if (booted && hintText() !== lastHint) c.renderTools();
    showDiff();
  }

  // ── 도면 가져오기 ───────────────────────────────────────────────
  function restoreDrawings(d) {
    const src = d && d.drawings && typeof d.drawings === 'object' ? d.drawings : {};
    for (const id of Object.keys(src)) if (registerDrawing(src[id]) && src[id].id === id) state.drawings[id] = src[id];
  }
  /** 견적기(1.9.5~1.9.8)가 프로젝트에 저장해 둔 도면 배치를 모든 안에 넣는다 */
  function takePlan(plan) {
    const data = fromPlan(plan);
    if (!data || !registerDrawing(data)) return false;
    state.drawings[data.id] = data;
    for (const sc of state.scenarios) Object.assign(sc.params.site, { mode: 'drawing', drawing: { id: data.id }, preset: '', polygon: null, holes: [] });
    return true;
  }
  const usedIds = () => new Set(state.scenarios.map((s) => (s.params.site && s.params.site.mode === 'drawing' && s.params.site.drawing ? s.params.site.drawing.id : '')).filter(Boolean));
  function usedDrawings() {
    const out = {};
    for (const id of usedIds()) if (state.drawings[id]) out[id] = state.drawings[id];
    return out;
  }
  function pruneDrawings() {
    const used = usedIds();
    for (const id of Object.keys(state.drawings)) {
      if (used.has(id)) continue;
      delete state.drawings[id];
      forgetDrawing(id);
    }
  }

  const say = (text) => {
    dwg.msg = text;
    const f = c.form();
    if (f) f.sync();
    if (booted) c.renderTools();
  };

  /** 땅이 바뀌어 용량이 크게 달라졌으면(±20% 밖) 수배전반 수도 같은 비율로 고친다: 안마다 고른 수배전반 하나의 크기는 그대로 둔다 */
  function rescaleStations(before) {
    const r = c.result();
    const now = r ? r.totals.dcKwp : 0;
    if (!(before > 0) || !(now > 0) || (now / before > 0.8 && now / before < 1.25)) return false;
    for (const sc of state.scenarios) {
      const st = sc.params.station;
      if (st.plants > 0) continue; // 나눈 단지는 발전소 수가 곧 수배전반 수다
      st.count = Math.max(1, Math.min(400, Math.round((st.count * now) / before)));
      st.overrides = {};
    }
    return true;
  }

  /**
   * 땅이 바뀐 뒤 수배전반 수를 다시 잡는다. 떨어진 구역이 여럿이면 용량만으로 잡은 대수는 크게 빗나간다(한 대로 먼 구역까지
   * 저압 케이블을 끌게 된다). 그래서 안마다 총비용이 가장 낮은 대수를 찾아 넣는다.
   * @returns {string} 화면에 알릴 말(찾지 않았으면 빈 문자열)
   */
  function settleStations(before) {
    if (rescaleStations(before)) c.recompute();
    const r = c.result();
    const D = r && r.site.drawing;
    if (!D || !D.apart) return '';
    const sc = c.active();
    const until = Date.now() + 3000; // 아주 큰 도면에서도 화면을 오래 세우지 않는다
    const cache = {};
    let found = 0;
    for (const o of [sc, ...state.scenarios.filter((q) => q !== sc)]) {
      const p = o.params;
      if (!drawn(p) || p.station.plants > 0) continue;
      const run = (count) => {
        const q = clone(p);
        Object.assign(q.station, { count, overrides: {} });
        const e = evaluate(q, cache);
        return { total: e.cost.total, ok: withinLimits(e) };
      };
      const best = cheapestCount(run, p.station.count, { max: Math.min(80, Math.max(1, r.totals.nDevices)), until });
      if (o === sc) found = best.n;
      if (best.n !== p.station.count) Object.assign(p.station, { count: best.n, overrides: {} });
    }
    if (!found) return '';
    c.forget();
    c.recompute();
    return `떨어진 구역 · 수배전반을 안마다 총비용이 가장 낮은 대수로 (지금 안 ${num(found)}대)`;
  }

  /** 도면 배치 한 건을 모든 배선안의 땅으로 삼는다 */
  function putDrawing(data) {
    if (!registerDrawing(data)) throw new Error('계산에 쓸 수 없는 배치');
    state.drawings[data.id] = data;
    dwg.id = data.id;
    for (const sc of state.scenarios) {
      const p = sc.params;
      if (!drawn(p)) asWas.set(sc.id, { count: p.station.count, mw: p.layout.dcMWp });
      Object.assign(p.site, { mode: 'drawing', drawing: { id: data.id }, preset: '', polygon: null, holes: [] });
      p.station.overrides = {};
      // 직접 찍어 둔 변전소 자리는 예전 땅의 좌표라 버린다
      if (p.mv.substation && p.mv.substation.preset === 'custom') p.mv.substation = { preset: 'S', x: 0, y: 0 };
    }
    c.forget();
    const map = c.map();
    if (map) map.userMoved = false;
    track = { id: '', key: '' }; // 방금 모든 안에 넣었으므로 다시 옮길 것이 없다
  }

  /**
   * 도면 파일의 내용을 읽어 모든 배선안의 배치로 삼는다.
   * @param opts {{ tiers?: number, cols?: number, use?: 'one' | 'all' }} tiers · cols 는 구조물 외곽만 그려진 도면에서 구조물 한 대의 단·열,
   *   use 는 같은 어레이를 또 그린 도면에서 이미 골라 둔 것(없으면 또 그린 것이 틀림없을 때만 한 벌)
   */
  async function importBytes(bytes, name, opts = {}) {
    const core = await loadCore();
    const got = readLayout(core, bytes, name, opts);
    const q = got.copies;
    const { data, info } = q && opts.use ? q[opts.use] : got;
    const before = c.result() ? c.result().totals.dcKwp : 0;
    putDrawing(data);
    Object.assign(dwg, { bytes, name: data.name, grid: info.grid, told: true, copies: q ? { sure: q.sure, places: q.places, one: q.one.data, all: q.all.data, open: !q.sure && !opts.use } : null });
    const parts = [`${info.format || '도면'} · 구조물 ${num(info.tables)}대 · 모듈 ${num(info.modules)}장`];
    if (info.sizes > 1) parts.push(`크기가 조금 다른 모듈 ${num(info.sizes)}가지 포함`);
    if (info.skewed > 0) parts.push(`비스듬한 구조물 ${num(info.skewed)}대는 줄에 맞춤`);
    if (info.stray > 0) parts.push(`묶지 못한 모듈 ${num(info.stray)}장 제외`);
    if (info.other >= Math.max(20, 0.01 * info.modules)) parts.push(`크기가 다른 사각형 ${num(info.other)}개 제외`);
    if (info.truncated) parts.push('도면이 커서 일부만 읽음');
    if (info.xrefs > 0) parts.push(`외부 참조 ${num(info.xrefs)}개 제외`);
    if (info.kind === 'table') parts.push(`구조물 외곽 도면 · 한 대 ${num(info.grid.tiers)}단 × ${num(info.grid.cols)}열로 셈`);
    dwg.msg = parts.join(' · ');
    if (info.kind === 'table') state.open.site = true; // 한 대의 단·열을 고칠 칸이 거기에 있다
    c.recompute();
    const note = settleStations(before);
    if (note) dwg.msg += ` · ${note}`;
    c.persist();
    return info;
  }

  /** ‘한 벌만 쓰기’(one) · ‘모두 쓰기’(all). 오가면 전에 그쪽에서 쓰던 수배전반 수·자리와 쓸 구역까지 그대로 돌아온다 */
  function useCopies(k) {
    const q = dwg.copies;
    const r = c.result();
    const D = r && r.site.drawing;
    if (!q || !D || dwg.busy) return;
    q.open = false;
    q[k].one = 1; // 골랐으므로 프로젝트를 다시 열어도 묻지 않는다
    let note = dwg.msg;
    if (D.id !== q[k].id) {
      const had = q.was && q.was.k === k ? q.was.of : null;
      const of = new Map(state.scenarios.map(({ id, params: p }) => [id, clone({ drawing: p.site.drawing, count: p.station.count, overrides: p.station.overrides, substation: p.mv.substation })]));
      putDrawing(q[k]);
      dwg.told = true;
      note = '';
      if (had && state.scenarios.every((sc) => had.has(sc.id))) {
        for (const { id, params: p } of state.scenarios) {
          const { drawing, count, overrides, substation } = had.get(id);
          p.site.drawing = drawing;
          Object.assign(p.station, { count, overrides });
          p.mv.substation = substation;
        }
        c.recompute();
      } else {
        c.recompute();
        note = settleStations(r.totals.dcKwp);
      }
      q.was = { k: D.id === q.one.id ? 'one' : 'all', of };
    }
    say(note);
    c.persist();
  }
  /**
   * 저장돼 있던 도면 배치(견적기 1.9.5 가 넣은 것)에 같은 어레이가 또 그려져 있으면 알린다.
   * 열기만 했는데 금액이 바뀌지 않게, 한 벌만 쓸지는 사용자가 고른다
   */
  function lookSaved() {
    const D = c.result() && c.result().site.drawing;
    const data = D && state.drawings[D.id];
    if (!data || data.one || dwg.copies) return;
    const q = copiesIn(data);
    if (!q || !q.sure) return;
    Object.assign(dwg, { id: data.id, copies: { sure: true, places: q.places, one: q.one.data, all: data, open: true } });
    say(dwg.msg);
  }
  /**
   * 같은 어레이를 또 그린 도면: 지금 무엇을 쓰는지와 바꾸는 단추. 그런 도면이 아니면 null
   * @returns {{ text: string, keys: ('one' | 'all')[], open: boolean } | null}
   */
  function copyNote() {
    const q = dwg.copies;
    const D = c.result() && c.result().site.drawing;
    if (!q || !D || (D.id !== q.one.id && D.id !== q.all.id)) return null;
    const [all, one] = [num(q.all.modules), num(q.one.modules)];
    if (D.id === q.one.id) return { text: `겹쳐 그린 어레이 ${num(q.places)}곳 제외 · 모듈 ${all} → ${one}장`, keys: ['all'], open: false };
    return { text: `${q.sure ? `겹쳐 그린 어레이 ${num(q.places)}곳 포함` : '똑같은 배치가 또 있음'} · 모듈 ${all}장 (한 벌 ${one}장)`, keys: q.open ? ['one', 'all'] : ['one'], open: q.open };
  }
  const copyButtons = (note) => note.keys.map((k) => h('button', { type: 'button', class: 'btn small', 'data-copy': k, text: COPY_LABEL[k], disabled: dwg.busy, onClick: () => useCopies(k) }));

  async function run(label, job) {
    if (dwg.busy) return;
    dwg.busy = true;
    say(label);
    // 글자가 먼저 화면에 나오게 한 박자 쉰다(해석은 화면을 멈춘 채 돈다)
    await new Promise((done) => setTimeout(done, 40));
    try {
      await job();
    } catch (err) {
      dwg.msg = `도면을 읽지 못했습니다: ${err && err.message ? err.message : err}`;
    }
    dwg.busy = false;
    say(dwg.msg);
  }

  function openWith(name, size, read) {
    if (size > MAX_FILE) {
      say('80 MB 를 넘는 도면은 열지 않습니다');
      return;
    }
    run(`‘${name}’ 읽는 중…`, async () => importBytes(await read(), name));
  }
  const openFile = (file) => openWith(file.name, file.size, async () => new Uint8Array(await file.arrayBuffer()));
  /** 바깥 창에 끌어다 놓은 도면 */
  const openBytes = (bytes, name) => {
    if (hasCore() && DRAWING_FILE.test(name)) openWith(name, bytes.length, async () => bytes);
  };
  const pickFile = () => fileIn.click();
  function recount(tiers, cols) {
    if (!dwg.bytes) return;
    const q = dwg.copies;
    const use = !q || q.open ? undefined : dwg.id === q.one.id ? 'one' : 'all';
    run('구조물을 다시 세는 중…', () => importBytes(dwg.bytes, dwg.name, { tiers, cols, use }));
  }
  const asWas = new Map(); // 도면을 넣기 전: 안의 번호 → { 수배전반 수, 설비용량(MWp) }
  /** 도면을 뺀 뒤의 수배전반 수: 넣기 전 그 안의 수배전반 하나의 크기로, 모르면 설계 조건의 스테이션 용량으로 지금 설비용량을 나눈다 */
  function countWithout(sc) {
    const p = sc.params;
    const was = asWas.get(sc.id);
    const mva = host.design ? Number(host.design.stationMva) : 0;
    let n = p.station.count;
    if (was && was.mw > 0) n = Math.round((was.count * p.layout.dcMWp) / was.mw);
    else if (mva > 0) n = Math.ceil(p.layout.dcMWp / (p.inverter.dcAcRatio || 1) / mva - 1e-9);
    return Math.max(1, Math.min(400, n));
  }
  function dropDrawing() {
    for (const sc of state.scenarios) {
      const p = sc.params;
      if (p.site.mode !== 'drawing') continue;
      Object.assign(p.site, { mode: 'auto', drawing: null, preset: '' });
      p.station.overrides = {};
      if (!(p.station.plants > 0)) p.station.count = countWithout(sc);
      if (p.mv.substation && p.mv.substation.preset === 'custom') p.mv.substation = { preset: 'S', x: 0, y: 0 };
    }
    c.forget();
    Object.assign(dwg, { bytes: null, id: '', name: '', grid: null, copies: null, told: false, msg: '' });
    const map = c.map();
    if (map) map.userMoved = false;
    track = { id: '', key: '' };
    c.recompute();
    c.persist();
  }

  /** 도면에 서로 떨어진 구역이 여럿일 때: k 번째 구역을 쓰거나 뺀다(모든 안의 땅이 같이 바뀐다) */
  function setPlot(k, on) {
    const r = c.result();
    const D = r && r.site.drawing;
    if (!D) return;
    const skip = D.plots.map((q, i) => ((i === k ? on : q.on) ? -1 : i)).filter((i) => i >= 0);
    if (skip.length >= D.plots.length) return;
    for (const sc of state.scenarios) {
      const p = sc.params;
      if (!drawn(p) || !p.site.drawing || p.site.drawing.id !== D.id) continue;
      p.site.drawing = skip.length ? { id: D.id, skip } : { id: D.id };
      p.station.overrides = {};
    }
    c.forget();
    const map = c.map();
    if (map) map.userMoved = false;
    track = { id: '', key: '' };
    c.recompute();
    say(settleStations(r.totals.dcKwp));
    c.persist();
  }

  /** 설계 조건(용량 · 직렬 수 · 구조물당 모듈)을 도면에 맞추려면 무엇을 얼마로 해야 하는지. 맞출 것이 없으면 null */
  let planMemo = { key: '', plan: null };
  function adoptPlan() {
    const r = c.result();
    if (!r || !r.site.drawing || !host.design || r.params.site.drawing?.mixed) return null;
    const hd = host.design;
    const key = JSON.stringify([r.params.site, r.params.layout, r.params.table, r.params.module, r.params.station.plants, hd.dcMWp, hd.dcMWpSet, hd.modulesPerString, hd.modulesPerTable]);
    if (planMemo.key !== key) planMemo = { key, plan: makePlan(r, hd) };
    return planMemo.plan;
  }
  function makePlan(r, hd) {
    const D = r.site.drawing;
    const p = r.params;
    let ps = D.perString;
    let strings = D.strings;
    // 직렬 수: 도면의 구조물 크기가 가리키는 수로 딱 떨어지는 구조물이 지금 직렬 수보다 뚜렷이 많을 때만 바꾼다
    if (D.suggest > 0 && D.suggest !== ps && D.fitSuggest > D.fit + 0.1) {
      try {
        const q = clone(p);
        q.table.modulesPerString = D.suggest;
        const L = drawingLayout(q, tableDims(q));
        ps = D.suggest;
        strings = L.strings;
      } catch {
        /* 지금 직렬 수 그대로 */
      }
    }
    if (!(strings > 0)) return null;
    const watt = p.module.watt;
    // 바깥 프로그램은 설비용량 ÷ (모듈 출력 × 직렬 수)를 내림해 스트링 수를 센다. 내림해도 같은 수가 되도록 kW 단위로 올린 값을 넘긴다
    // (스트링 하나가 수 kW 이상이므로 1 kW 미만을 올려도 스트링이 늘지 않는다)
    const dcMWp = Math.ceil((strings * ps * watt) / 1000 - 1e-6) / 1000;
    const perTable = D.common > 0 && D.common % ps === 0 ? D.common : 0;
    // 지금 설계 조건으로 세는 스트링 수(나눈 단지는 발전소마다 내림한 뒤의 용량이 온다)
    const now = Math.floor(((Number(hd.dcMWp) || 0) * 1e6) / (watt * ps) + 1e-6);
    const set = Number(hd.dcMWpSet); // 설비용량 칸에 적힌 값
    const sameCap = now === strings || (Number.isFinite(set) && Math.abs(set - dcMWp) < 5e-7);
    const same = sameCap && Math.round(Number(hd.modulesPerString) || 0) === ps && (!perTable || Math.round(Number(hd.modulesPerTable) || 0) === perTable);
    return { dcMWp, modulesPerString: ps, modulesPerTable: perTable, strings, now, same };
  }
  function adopt() {
    const plan = adoptPlan();
    if (!plan || plan.same || !host.link) return;
    host.link.post('adopt', { dcMWp: plan.dcMWp, modulesPerString: plan.modulesPerString, modulesPerTable: plan.modulesPerTable, strings: plan.strings });
    say(''); // 바깥 프로그램이 바꾼 값을 알려 준다(되돌리기도 거기에 있다)
  }

  // ── 화면 ────────────────────────────────────────────────────────
  /** ‘부지 · 어레이’ 맨 위: 가져온 도면의 요약과 쓸 구역 */
  function drawingControl() {
    const sum = h('p', { class: 'f-readout', id: 'dwg-sum' });
    const openBtn = h('button', { type: 'button', class: 'btn small', id: 'dwg-open', text: '다른 도면', title: CORE_NOTICE, onClick: pickFile });
    const adoptBtn = h('button', { type: 'button', class: 'btn small', id: 'dwg-adopt', text: '설계 조건을 도면에 맞추기', onClick: adopt });
    const dropBtn = h('button', { type: 'button', class: 'btn small', id: 'dwg-drop', text: '도면 빼기', onClick: dropDrawing });
    const tiersIn = h('input', { type: 'number', id: 'dwg-tiers', min: '1', max: '8', step: '1', 'aria-label': '구조물 한 대의 단 수' });
    const colsIn = h('input', { type: 'number', id: 'dwg-cols', min: '1', max: '200', step: '1', 'aria-label': '구조물 한 대의 열 수' });
    const gridRow = h(
      'div',
      { class: 'row dwg-grid', hidden: true },
      h('span', { text: '구조물 한 대' }),
      tiersIn,
      h('span', { text: '단 ×' }),
      colsIn,
      h('span', { text: '열' }),
      h('button', { type: 'button', class: 'btn small', id: 'dwg-recount', text: '다시 세기', onClick: () => recount(Number(tiersIn.value), Number(colsIn.value)) }),
    );
    const plotRow = h('div', { class: 'dwg-plots', id: 'dwg-plots', role: 'group', 'aria-label': '도면에서 쓸 구역', hidden: true });
    const choices = h('div', { class: 'dwg-plots', id: 'dwg-features', role: 'group', 'aria-label': '지금 안에 쓸 도면 후보', hidden: true });
    let featureId = '';
    let plotKey = '';
    const highlight = (i) => {
      const map = c.map();
      if (map) {
        map.featureHover = i;
        map.draw();
      }
    };
    const select = (i, on) => {
      const drawing = c.active().params.site.drawing;
      const use = new Set(drawing.use);
      if (on) use.add(i);
      else use.delete(i);
      if (use.size) drawing.use = [...use];
      else delete drawing.use;
      c.recompute();
      c.persist();
    };
    function syncFeatures(r) {
      const list = r?.site.features || [];
      const id = r?.site.drawing?.id || '';
      choices.hidden = !list.length;
      if (id !== featureId) {
        featureId = id;
        highlight(-1);
        choices.replaceChildren(
          h('span', { class: 'dwg-plots-l', text: '도면에 표시된 자리', title: '고르면 지금 안의 기기를 그 자리에 놓고, 도로는 통로와 만나는 구간을 잇습니다. 점선은 고르지 않은 자리입니다.' }),
          ...list.map((f, i) => {
            const label = { inv: '인버터', station: '수배전반', road: '도로' }[f.kind];
            const source = { text: '글자', block: '블록', rect: '사각형', line: '도로층 선' }[f.source];
            return h(
              'label',
              { class: 'dwg-plot', title: `${source} · X ${num(f.p[0], 2)} m · Y ${num(f.p[1], 2)} m`, onMouseEnter: () => highlight(i), onMouseLeave: () => highlight(-1), onFocusIn: () => highlight(i), onFocusOut: () => highlight(-1) },
              h('input', { type: 'checkbox', dataset: { feature: f.kind }, onChange: (e) => select(i, e.target.checked) }),
              `${featureCode(f, i)} ${label}`,
            );
          }),
        );
      }
      if (!list.length) return;
      const use = new Set(r.params.site.drawing.use);
      const taken = { inv: 0, station: 0, road: 0 };
      for (const i of use) taken[list[i].kind]++;
      const cap = { inv: r.collector === 'lv' && !['station', 'array'].includes(r.params.inverter.placement) ? r.devices.length : 0, station: r.stations.filter((s) => !s.manual).length, road: Infinity };
      choices.querySelectorAll('input').forEach((el, i) => {
        el.checked = use.has(i);
        el.disabled = !el.checked && taken[list[i].kind] >= cap[list[i].kind];
      });
    }
    const wrap = h('div', { class: 'f-custom dwg-box', id: 'dwg-box' }, sum, h('div', { class: 'row' }, adoptBtn, openBtn, dropBtn), plotRow, choices, gridRow);
    return {
      el: wrap,
      sync() {
        const r = c.result();
        const D = r && r.site.drawing;
        wrap.hidden = !D;
        syncFeatures(r);
        if (!D) return;
        openBtn.hidden = !hasCore();
        openBtn.disabled = dwg.busy;
        const plan = adoptPlan();
        adoptBtn.hidden = !(plan && !plan.same && host.link);
        if (plan && !plan.same) adoptBtn.title = `설비용량 ${num(plan.dcMWp, 3)} MWp · 직렬 ${num(plan.modulesPerString)}장${plan.modulesPerTable ? ` · 구조물당 모듈 ${num(plan.modulesPerTable)}장` : ''}`;
        const bits = [D.name || '도면', `구조물 ${num(D.tables)}대`, `모듈 ${num(D.modules)}장`, `${D.series?.join('·') || num(D.perString)}직렬 ${num(D.strings)}스트링`, `${num(D.kwp / 1000, 2)} MWp`];
        if (Math.abs(D.rot) > 0.05) bits.push(`${num(D.rot, 1)}° 돌려 표시`);
        if (D.stray > 0) bits.push(`남는 모듈 ${num(D.stray)}장`);
        sum.textContent = bits.join(' · ');
        const plots = D.plots.length > 1 ? D.plots : null;
        plotRow.hidden = !plots;
        const pk = plots ? JSON.stringify([D.id, r.params.module.watt, plots.map((q) => q.on)]) : '';
        if (plots && pk !== plotKey) {
          const only = plots.filter((q) => q.on).length === 1;
          plotRow.replaceChildren(
            h('span', { class: 'dwg-plots-l', text: '쓸 구역' }),
            ...plots.map((q, k) =>
              h(
                'label',
                { class: 'dwg-plot', title: `모듈 ${num(q.modules)}장 · 가로 ${num(q.w)} m × 세로 ${num(q.h)} m` },
                h('input', { type: 'checkbox', checked: q.on, disabled: q.on && only, 'aria-label': `구역 ${k + 1} 쓰기`, onChange: (e) => setPlot(k, e.target.checked) }),
                h('span', { text: `${k + 1}` }),
                h('span', { class: 'dwg-plot-n', text: `${num((q.modules * r.params.module.watt) / 1e6, 2)} MWp` }),
              ),
            ),
          );
        }
        plotKey = pk;
        const grid = D.kind === 'table' && dwg.bytes && dwg.id === D.id ? dwg.grid : null;
        gridRow.hidden = !grid;
        if (grid && document.activeElement !== tiersIn && document.activeElement !== colsIn) {
          tiersIn.value = String(grid.tiers);
          colsIn.value = String(grid.cols);
        }
      },
    };
  }

  /** 도면 배치일 때는 부지 형상·제외 구역 고치기를 감춘다 */
  const hideWhenDrawn = (make) => () => {
    const ctl = make();
    return {
      el: ctl.el,
      sync() {
        ctl.el.hidden = false;
        ctl.sync();
        if (drawn(c.active().params)) ctl.el.hidden = true;
      },
    };
  };

  /** 배치도 도구막대의 도면 열기 단추 */
  function toolButton() {
    if (!hasCore()) return null;
    return h('button', { type: 'button', class: 'chip sq', id: 'dwg-tool', text: '도면 열기', title: `DWG · DXF 배치도를 열거나 여기로 끌어다 놓습니다. ${CORE_NOTICE}`, disabled: dwg.busy ? true : null, onClick: pickFile });
  }

  /**
   * 배치도 위의 안내 줄: 방금 읽은 도면, 같은 어레이를 또 그린 도면(고르지 않았으면 고를 때까지), 도면과 설계 조건의 용량이 다른 것.
   */
  function hintParts() {
    const r = c.result();
    const D = r && r.site.drawing;
    const plan = D && D.capOff && !dwg.busy && host.link ? adoptPlan() : null;
    const note = copyNote();
    return {
      msg: dwg.msg,
      copy: note && (note.open || dwg.told) ? note : null,
      off: plan && !plan.same ? `도면 ${num(D.kwp / 1000, 2)} MWp · 설계 조건 ${num(r.params.layout.dcMWp, 2)} MWp` : '',
    };
  }
  const hintText = () => {
    const { msg, copy, off } = hintParts();
    return [msg, copy ? `${copy.text}${copy.keys}${dwg.busy}` : '', off].join('|');
  };
  function toolHint() {
    const { msg, copy, off } = hintParts();
    lastHint = hintText();
    if (!msg && !copy && !off) return null;
    return h(
      'p',
      { class: 'tool-hint', id: 'dwg-hint', role: 'status' },
      msg ? h('span', { text: msg }) : null,
      copy ? h('span', { class: 'dwg-copy' }, copy.text, copyButtons(copy)) : null,
      off ? h('span', null, off, h('button', { type: 'button', class: 'btn small', id: 'dwg-adopt-map', text: '설계 조건을 도면에 맞추기', onClick: adopt })) : null,
      !dwg.busy && (msg || (copy && !copy.open)) ? h('button', { type: 'button', class: 'hint-x', title: '닫기', 'aria-label': '닫기', text: '✕', onClick: () => ((dwg.told = false), say('')) }) : null,
    );
  }

  return {
    afterBoot,
    onRecompute,
    spread,
    customs: (base) => ({ ...base, siteShape: hideWhenDrawn(base.siteShape), siteHoles: hideWhenDrawn(base.siteHoles), siteDrawing: drawingControl }),
    toolButton,
    toolHint,
    restoreDrawings,
    takePlan,
    usedDrawings,
    openBytes,
    setPlot,
    useCopies,
    dropDrawing,
    adopt,
    adoptPlan,
    get busy() {
      return dwg.busy;
    },
    get message() {
      return dwg.msg;
    },
  };
}
