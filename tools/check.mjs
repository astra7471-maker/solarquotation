// 화면 점검: 지은 화면(dist/)을 헤드리스 크롬에서 열어 눌러 본다.   node tools/check.mjs [이름…] [--shots 폴더]
//   이름: tabs 모든 탭 · plan 배선안과 반영 · site 부지와 필지 · split 개별 분할 · drawing 도면 · saved 예전 파일 · ai AI 연결
// 먼저 node tools/build.mjs. 크롬은 CHROME_PATH 또는 ~/.cache/ms-playwright 의 것을 쓴다. 네트워크는 막아 둔다.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { initSync, write_output } from '../planner/src/dwg/pvcad_core.js';
import { sampleSpec } from '../planner/src/dwg/sample.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
const args = process.argv.slice(2), at = args.indexOf('--shots'), shots = at >= 0 ? args.splice(at, 2)[1] : '';
if (shots) mkdirSync(shots, { recursive: true });
const cache = join(homedir(), '.cache', 'ms-playwright');
const found = existsSync(cache) ? readdirSync(cache).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse().flatMap((d) => ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-win/chrome.exe', 'chrome-win64/chrome.exe'].map((r) => join(cache, d, r))).find(existsSync) : undefined;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || found, args: ['--no-sandbox'] });
let bad = 0;
const ok = (c, what, v) => { if (!c) bad++; console.log(`  ${c ? '○' : '✗'} ${what}${v === undefined ? '' : ' · ' + (typeof v === 'string' ? v : JSON.stringify(v))}`); };
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

async function open({ width = 1428, height = 831, before } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, offline: true }), p = await ctx.newPage(), errors = [];
  p.setDefaultTimeout(30000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('request', (r) => { if (/^https?:/.test(r.url())) errors.push('외부 요청 ' + r.url()); });
  if (before) await before(p);
  await p.goto(pathToFileURL(join(root, 'dist', 'index.html')).href);
  await p.waitForFunction(() => typeof S !== 'undefined' && S.R && S.P);
  const t = {
    p, errors, wait: (ms) => p.waitForTimeout(ms), ev: (fn, a) => p.evaluate(fn, a),
    text: (sel) => p.evaluate((s) => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' ').trim(), sel),
    map: () => p.frames().find((f) => f.url().includes('wiring/index.html')),
    go: async (tab) => { await p.evaluate((x) => document.querySelector(`#steps [data-step="${x}"]`).click(), tab === 'design' ? 'design' : tab === 'wiring' ? 'wiring' : 'boq'); await p.waitForTimeout(150); },
    // 배치 화면이 다시 계산한 결과와 비교할 안이 모두 올 때까지
    settle: async (ms = 700) => { await p.waitForTimeout(ms); await p.waitForFunction(() => Wire.ready && Wire.last && Wire.plans.length && !Wire.plans.some((q) => q.wait) && !wireStale(), null, { timeout: 90000 }); await p.waitForTimeout(150); },
    shot: async (name) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); },
    won: () => p.evaluate(() => S.R.cost), done: async () => { ok(!errors.length, '오류 없음', errors.length ? errors.slice(0, 4) : undefined); await ctx.close(); },
  };
  return t;
}
/** 화면에 펼쳐진 설명 문장(‘…다.’ 로 끝나는 글). 화면에는 이름과 값만 둔다 */
const sentences = () => {
  const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const e = n.parentElement, r = e.getBoundingClientRect(); if (!r.width || !r.height || /^(SCRIPT|STYLE|OPTION)$/.test(e.tagName)) continue;
    for (const s of n.textContent.split(/(?<=[.。])\s+/)) if (/(니다|세요|시오|[가-힣]다\.|[가-힣]요\.)\.?$/.test(s.trim()) && s.trim().length >= 10) out.push(s.trim());
  }
  return out;
};

const CHECKS = {
  async tabs() {
    for (const [width, height] of [[1428, 831], [1920, 1080], [1180, 760], [900, 1000]]) {
      const t = await open({ width, height }), said = [], wide = [];
      for (const [id, name] of await t.ev(() => TABS)) {
        await t.ev((x) => { S.tab = x; render(); }, id); if (id === 'wiring') await t.settle(1500); else await t.wait(150);
        said.push(...await t.ev(sentences)); if (id === 'wiring') said.push(...await t.map().evaluate(sentences));
        // 탭 안에서 갈아 보는 화면(견적서 작성 · 미리보기 등)
        for (let i = 1; i < await t.ev(() => document.querySelectorAll('#panel [role=tab]').length); i++) { await t.ev((i) => document.querySelectorAll('#panel [role=tab]')[i].click(), i); await t.wait(200); said.push(...await t.ev(sentences)); await t.shot(`tabs-${width}-${id}-${i}`); }
        if (await t.ev(() => document.documentElement.scrollWidth > innerWidth + 1)) wide.push(name);
        await t.shot(`tabs-${width}-${id}`);
      }
      ok(!said.length, `${width}px 화면에 설명 문장 없음`, said.length ? said.slice(0, 3) : undefined); ok(!wide.length, `${width}px 옆으로 넘치지 않음`, wide.length ? wide : undefined);
      await t.done();
    }
  },
  async plan() {
    const t = await open(), { p, ev, settle, text } = t, start = await t.won();
    await t.go('wiring'); await settle(1500);
    ok((await ev(() => Wire.plans.length)) === 3, '안 셋을 비교');
    const direct = await ev(() => Wire.plans.map((q) => wireTry(q.id === Wire.lastId ? Wire.last : q.export, q.id).R.cost)); ok(direct[2] <= Math.min(...direct), '비용 최적(C안)의 직접 원가가 가장 낮음', direct.map((v) => (v / 1e8).toFixed(2)).join(' · ') + '억');
    await p.click('[data-act=wireApply]'); await t.wait(300);
    ok(/A안 반영/.test(await text('#wireInfo')) && /견적 반영됨/.test(await text('#wireActs')), '견적에 반영', await text('#wireInfo'));
    ok(await ev(() => { const off = excludedLine(S.P).join(), doc = buildDoc(), html = typeof doc === 'string' ? doc : JSON.stringify(doc); return S.P.items.some((it) => it.wireOff) && !/케이블/.test(off) && html.includes(off); }), '견적서 제외 사항에 들어 있는 전선을 적지 않음', await ev(() => excludedLine(S.P)[0]));
    ok(await ev(() => { const row = S.P.items.find((it) => it.f === 'trenchM'), notes = boqDocRows().filter((x) => x.name === row.name || /케이블 \(|MV 케이블/.test(x.name || '')).map((x) => x.note); return itemBasis(row) === '배선 계획' && row.basis !== '배선 계획' && notes.length > 2 && notes.every((n) => n.startsWith('배선 계획')); }), '내역서의 트렌치 · 전선 산출근거가 배선 계획');
    const [side, rows] = await ev(() => [wireBill(wireTry(Wire.last, Wire.lastId)).all, S.P.items.filter((it) => it.on && ((it.cable && it.cable.wire) || (it.acc && WIRE_CLASSES.includes(it.acc.cls || 'aclv')) || (!it.cable && /\btrenchM\b/.test(it.f || '')))).reduce((a, it) => a + S.R.rows[it.id].amt, 0)]);
    ok(near(side, rows), '오른쪽 칸 합계 = 원가 내역 행의 합', (side / 1e8).toFixed(2) + '억');
    const applied = await t.won();
    await p.fill('#f-design-cableSlack', '10'); await settle(1800); const more = await t.won();
    await p.fill('#f-design-cableSlack', '5'); await settle(1800); ok(more > applied && near(await t.won(), applied), '여장률을 바꾸면 스스로 다시 반영하고, 되돌리면 같은 값');
    await p.click('#scenarios [data-wire-choice]:nth-child(2)'); await settle(); await p.click('[data-wire-change=copy]'); await settle();
    await p.click('[data-wire-change=rename]'); await p.fill('#scn-rename', '알루미늄 안'); await p.keyboard.press('Enter'); await settle();
    ok((await ev(() => [...document.querySelectorAll('#scenarios [data-wire-choice]')].map((x) => x.textContent).join())) === 'A안,B안,C안,알루미늄 안', '복제 · 이름');
    const f = t.map(); await f.selectOption('#f-cables-mv-family', 'mv-al'); await settle(); await f.fill('#f-station-count', '20'); await settle();
    ok((await ev(() => Wire.last.counts.stations)) === 20 && /TR-CNCE-W Al/.test(await text('#wireSide')), '수배전반 20대 · 22.9kV 알루미늄');
    await f.selectOption('#f-cables-lv-pick', '300'); await settle(); ok(await ev(() => Wire.last.cables.filter((c) => c.cat === 'lv').every((c) => c.size === 300)), '저압 굵기 고정');
    await t.shot('plan-edit');
    await p.click('.wire-cmp tbody tr:nth-child(1)'); await settle(); ok(await ev(() => document.querySelector('[data-act=wireApply]').disabled), '비교표에서 반영한 안으로');
    await p.click('#scenarios [data-wire-choice]:nth-child(4)'); await settle(); await p.click('[data-wire-change=remove]'); await p.click('[data-wire-change=remove]'); await settle();
    ok((await ev(() => S.P.wiring.state.scenarios.length)) === 3, '삭제');
    const [file] = await Promise.all([p.waitForEvent('download'), t.map().click('#dxf-save')]); ok(/\.dxf$/.test(file.suggestedFilename()), 'DXF 저장', file.suggestedFilename());
    await t.go('design'); await p.fill('#f-design-dcMWp', '60'); await t.wait(900); await p.waitForFunction(() => !wireStale() && S.R.V.dcMWp < 61);
    ok(await ev((c) => S.R.cost < c * 0.75 && S.P.design.wire.baseWp === S.R.V.dcWp, applied), '설계 조건을 바꾸면 반영한 안을 다시 계산', await ev(() => `60 MWp ${(S.R.cost / 1e8).toFixed(1)}억`));
    await p.fill('#f-design-dcMWp', '100'); await t.wait(900); await p.waitForFunction(() => !wireStale() && S.R.V.dcMWp > 99); ok(near(await t.won(), applied, 1e-3), '용량을 되돌리면 금액도 돌아옴', [applied, await t.won()].map((v) => +(v / 1e8).toFixed(2)));
    await t.go('wiring'); await settle(); ok(await t.map().evaluate(() => { const c = document.querySelector('.map-canvas'); return c.width > 100 && c.height > 100; }), '배치도');
    await p.click('[data-act=wireClear]'); await t.wait(300); ok(near(await t.won(), start), '반영 해제 → 처음 금액');
    await t.wait(1000); await p.reload(); await p.waitForFunction(() => typeof S !== 'undefined' && S.R && S.P); await settle(1500);
    ok(await ev(() => S.tab === 'wiring' && S.P.wiring.state.scenarios.length === 3), '새로 고쳐도 탭과 배선안이 남음'); await t.done();
  },
  async site() {
    const t = await open(), { p, ev, settle, text } = t; await t.go('wiring'); await settle(1500);
    let f = t.map(); await f.selectOption('#f-site-shape', 'lshape'); await settle();
    ok(/배치 .* \/ 설계/.test(await text('#wireInfo')), '부지가 모자라면 배치한 양을 적음', await text('#wireInfo'));
    await p.click('[data-act=wireApply]'); await t.wait(200); ok(await ev(() => !S.P.design.wire), '모자란 배치는 반영하지 않음');
    await f.evaluate(() => [...document.querySelectorAll('#site-coords-box button')].find((x) => /목표/.test(x.textContent)).click()); await settle();
    await p.click('[data-act=wireApply]'); await t.wait(200); ok(await ev(() => !!S.P.design.wire), '크기를 맞춘 뒤 반영', await text('#wireInfo'));
    await f.click('#site-edit'); await t.wait(200); await f.click('#hole-add'); await settle(); ok(/제외 구역 1곳/.test(await f.evaluate(() => document.querySelector('#params').innerText)), '제외 구역'); await t.shot('site-hole');
    await f.click('#site-edit'); await f.selectOption('#f-site-shape', 'auto'); await settle();
    await t.go('design'); await p.click('[data-seg="design.plantBy"][data-val=unit]'); await t.wait(300); await t.go('wiring'); await settle(1500); f = t.map();
    ok(await ev(() => Wire.last.site.parcels === 100 && Wire.last.counts.stations === 100), '1 MW 씩: 필지 100곳 · 수배전반 100대'); await t.shot('site-parcel');
    await f.click('#parcel-edit'); const box = await p.locator('#wireBox iframe').boundingBox(), m = await f.evaluate(() => { const r = document.querySelector('.map-canvas').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
    await p.mouse.click(box.x + m[0] + m[2] * 0.45, box.y + m[1] + m[3] * 0.45); await settle(); ok((await ev(() => Wire.last.site.parcelsSkipped)) === 1, '필지 빼기');
    await p.click('[data-act=wireApply]'); await t.wait(200); ok((await ev(() => S.R.V.stations)) === 100, '나눈 단지 반영');
    await t.go('design'); await p.click('[data-seg="design.plantBy"][data-val=one]'); await t.wait(200); await p.click('[data-seg="design.inv"][data-val=central]'); await t.wait(300); await t.go('wiring'); await settle(2000);
    ok(/접속반 \d+/.test(await text('#wireSide')) && /DC 간선/.test(await text('#wireSide')), '센트럴: 접속반 · DC 간선'); await t.shot('site-central'); await t.done();
  },
  async split() {
    const t = await open(), { p, ev, settle } = t;
    await p.click('[data-seg="design.plantBy"][data-val=custom]'); await t.wait(200);
    await p.fill('#plantSizes', '10 + 20 + 30 + 40'); await p.click('#blockUse'); await t.wait(300);
    await t.go('wiring'); await settle(1500); await t.shot('split');
    ok(await ev(() => S.P.design.plantBy === 'custom' && Wire.last.station.sections.length === 4 && Wire.last.counts.stations === S.R.V.stations && Wire.last.counts.strings === S.R.V.strings && wireFits(Wire.last)), '10 · 20 · 30 · 40 MWp 를 나눠 배치', await ev(() => `수배전반 ${S.R.V.stations}대`));
    await p.click('[data-act=wireApply]'); await t.wait(300); ok(await ev(() => !!S.P.design.wire && !wireStale()), '반영'); await t.done();
  },
  async drawing() {
    initSync({ module: readFileSync(join(root, 'planner', 'wasm', 'pvcad_core_bg.wasm')) });
    const dir = mkdtempSync(join(tmpdir(), 'pv-dwg-')), make = (name, o) => { const { spec } = sampleSpec(o), out = join(dir, name); writeFileSync(out, write_output(undefined, JSON.stringify(spec))); return out; };
    try {
      const t = await open(), { p, ev, settle, text } = t; await t.go('wiring'); await settle(1500);
      await t.map().setInputFiles('#dwg-file', make('a.dwg', { unit: 'mm' })); await settle(2500); await t.shot('drawing-open');
      ok(/도면 2\.58 \/ 설계/.test(await text('#wireInfo')) && !/직접 원가/.test(await text('#wireSide')), '도면 용량이 다르면 차이를 적고 원가는 견주지 않음', await text('#wireInfo'));
      await p.click('[data-act=wireApply]'); await t.wait(200); ok(await ev(() => !S.P.design.wire), '맞추기 전에는 반영하지 않음');
      await t.map().click('#dwg-adopt'); await settle(2000); ok(await ev(() => S.R.V.strings === 155 && S.P.design.dcMWp === 2.58), '설계 조건을 도면에 맞추기');
      await p.click('[data-act=wireApply]'); await t.wait(300); ok(/A안 반영/.test(await text('#wireInfo')), '도면 배치 반영'); const cost = await t.won();
      await t.wait(900); await p.reload(); await p.waitForFunction(() => typeof S !== 'undefined' && S.R && S.P); await settle(2000); ok(near(await t.won(), cost) && await ev(() => !wireStale() && !!Wire.last.site.drawing), '다시 열어도 도면과 금액이 그대로');
      await t.map().click('#dwg-drop'); await settle(1500); ok(await ev(() => !Wire.last.site.drawing) && near(await t.won(), cost), '도면을 빼도 반영한 안은 그대로');
      const bytes = [...readFileSync(make('b.dwg', { unit: 'm', asBlocks: true, rotate: 0 }))];
      await ev((b) => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(b)], 'b.dwg')); document.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); }, bytes); await settle(2500);
      ok(await ev(() => Wire.last.site.drawing?.strings === 155), '끌어다 놓기'); await t.done();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
  async saved() {
    for (const name of readdirSync(join(root, 'tools', 'fixtures')).filter((x) => /^saved-/.test(x))) {
      const raw = JSON.parse(readFileSync(join(root, 'tools', 'fixtures', name), 'utf8')), t = await open(), { ev, settle } = t;
      const r = await ev((raw) => { const P = normalizeProject(raw); S.P = P; recompute(); render(); return { cost: S.R.cost, supply: S.R.supply, stale: wireStale(), on: !!S.P.design.wire }; }, raw.project || raw);
      ok(!r.stale, `${name}: 열자마자 다시 계산하지 않음`, `직접 원가 ${(r.cost / 1e8).toFixed(2)}억 · ${r.on ? '반영한 안 있음' : '반영 전'}`);
      if (raw.expect) ok(near(r.cost, raw.expect.cost, 1e-9) && near(r.supply, raw.expect.supply, 1e-9), `${name}: 저장할 때의 금액 그대로`);
      await t.go('wiring'); await settle(2500); ok(near(await t.won(), r.cost), `${name}: 배치도를 열어도 금액 그대로`); await t.shot(name.replace('.json', '')); await t.done();
    }
  },
  async ai() {
    const home = mkdtempSync(join(tmpdir(), 'pv-ai-')), appData = join(home, 'AppData'), profile = join(home, 'profile'), script = join(root, 'desktop', 'pv-mcp.cjs');
    mkdirSync(join(appData, 'Claude'), { recursive: true }); mkdirSync(profile); const conf = join(appData, 'Claude', 'claude_desktop_config.json'); writeFileSync(conf, '{"preferences":{"a":1}}');
    const connect = require('../desktop/connect.cjs')({ exe: process.execPath, script, dir: join(profile, 'Exchange'), appData, home: join(home, 'h') });
    let page = null; const link = require('../desktop/exchange.cjs')({ profile, script, exe: process.execPath, shell: { openPath: async () => '' }, connect, requestOpen: () => page.evaluate(() => window.__ask?.()) });
    const t = await open({ before: async (p) => {
      page = p; await p.exposeFunction('__link', (a, k, v) => link.invoke(a, k, v));
      await p.addInitScript(() => { window.desktop = { isDesktop: true, store: { list: async () => [], load: async () => null, save: async () => ({ ok: true }), remove: async () => true, saveCfg: async () => true, loadCfg: async () => null }, exchange: (a, k, v) => window.__link(a, k, v), onDesignRequest: (fn) => { window.__ask = fn; }, copyText: async () => {} }; });
    } }), { p, ev } = t;
    const child = spawn(process.execPath, [script, join(profile, 'Exchange')], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = new Map(); let buf = '', n = 0;
    child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); wait.get(m.id)?.(m); } });
    const call = async (name, a) => { const m = await new Promise((r) => { wait.set(++n, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: a } }) + '\n'); }), s = m.result.content[0].text; if (m.result.isError) throw new Error(s); return JSON.parse(s); };
    const propose = async (kind, changes, plan) => { const { revision } = await call('pv_estimate'); if (kind === 'wiring') await call('pv_wiring'); await call('pv_propose', { revision, kind, changes, ...(plan ? { plan } : {}) }); for (let i = 0; i < 30; i++) { const r = await call('pv_result'); if (r.status !== 'calculating') return r; } throw new Error('답 없음'); };
    try {
      await t.wait(500); ok(!(await ev(() => pvExchange.state())).listening, '처음에는 꺼져 있음');
      await p.click('#pvAi'); await p.click('[data-ext=connect][data-client=claude]'); await t.wait(300); await p.click('[data-ext=close]');
      ok(JSON.parse(readFileSync(conf, 'utf8')).preferences.a === 1 && JSON.parse(readFileSync(conf, 'utf8')).mcpServers['pv-estimator'], '연결: 다른 설정은 그대로');
      const e = await call('pv_estimate'), w = await call('pv_wiring'), now = await ev(() => { const x = wireTry(Wire.last, Wire.lastId), b = wireBill(x); return { supply: S.R.supply, wire: b.wire, km: b.km, cost: x.R.cost, names: [S.P.info.name, S.P.info.client].filter(Boolean) }; });
      ok(near(e.estimate.supplyWon, now.supply, 1e-6) && near(w.costIfApplied.cableWon, now.wire, 1e-4) && near(w.costIfApplied.cableKm, now.km, 1e-4) && near(w.costIfApplied.directCostWon, now.cost, 1e-6), '조회한 금액이 화면과 같음');
      ok(now.names.every((x) => !JSON.stringify([e, w]).includes(x)), '사업명 · 수신처를 내보내지 않음');
      const cu = await propose('wiring', [{ target: 'lv.family', to: 'lv-cu' }]); ok(cu.status === 'review' && cu.after.cableWon > cu.before.cableWon, '배치 제안', cu.changes[0].join(' → '));
      ok((await propose('wiring', [{ target: 'placement', to: 'roof' }])).status === 'blocked', '없는 선택지는 보류'); ok((await propose('wiring', [{ target: 'stations', value: 12 }], w.plans[1].planId)).basePlan === 'B안', '다른 안을 바탕으로');
      await propose('wiring', [{ target: 'lv.family', to: 'lv-cu' }]); await t.wait(200); await p.click('#pvAi'); await t.shot('ai-wiring'); await p.click('[data-ext=accept]'); await t.settle(1500);
      ok(await ev(() => S.P.wiring.state.scenarios.at(-1).params.name === 'AI안' && !S.P.design.wire) && near(await ev(() => wireBill(wireTry(Wire.last, Wire.lastId)).wire), cu.after.cableWon, 1e-4), '채택하면 새 배선안, 견적은 그대로');
      ok(await t.map().evaluate(() => document.querySelector('#cond-diff').hidden), '채택한 안의 공통 조건이 다른 안과 같음');
      await propose('margin', [{ target: 'base', value: 7 }]); await t.wait(200); await p.click('#pvAi'); await p.click('[data-ext=accept]'); await t.wait(400); const took = await ev(() => S.P.pricing.markup); await p.click('.toast-act'); await t.wait(200);
      ok(took === 7 && await ev(() => S.P.pricing.markup) === 8, '마진율 적용 · 되돌리기');
      await p.click('#pvAi'); await p.click('[data-ext=disconnect][data-client=claude]'); await t.wait(400); ok(!readdirSync(join(profile, 'Exchange')).length && JSON.stringify(JSON.parse(readFileSync(conf, 'utf8'))) === '{"preferences":{"a":1}}', '해제하면 자료와 등록이 지워짐');
      await t.done();
    } finally { child.stdin.end(); link.close(); rmSync(home, { recursive: true, force: true }); }
  },
};
const want = args.length ? args : Object.keys(CHECKS);
for (const name of want) { if (!CHECKS[name]) { console.log('없는 점검: ' + name); bad++; continue; } console.log('── ' + name); try { await CHECKS[name](); } catch (e) { bad++; console.log('  ✗ 멈춤 · ' + e.message.split('\n')[0]); } }
await browser.close(); console.log(bad ? `실패 ${bad}건` : '모두 통과'); process.exit(bad ? 1 : 0);
