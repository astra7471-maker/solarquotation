// 실제 프로그램(Windows 설치본) 자체 점검 폴더를 만든다.
//   node tools/selftest.mjs <폴더>            새 견적: 화면 · 반영 · 도면 · 예전 파일 · PDF · Excel · AI 연결
//   node tools/selftest.mjs <폴더> --stored   이미 쓰던 PC 의 저장 견적: 먼저 그 폴더의 userData 에 projects · settings.json · metals.json 을 복사해 둔다
// 그 폴더를 PVQ_TEST_DIR 로 주고 PV-Estimator.exe 를 실행하면 창 없이 돌고 result.json 과 화면 캡처가 남는다.
// AI 연결은 사용자의 설정이 아니라 그 폴더의 AppData · home 에 등록하고, 같은 폴더의 client.cjs 가 등록된 명령 그대로 실행해 묻는다(점검하는 동안 따로 띄운다: node client.cjs).
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initSync, write_output } from '../planner/src/dwg/pvcad_core.js';
import { sampleSpec } from '../planner/src/dwg/sample.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = process.argv[2] && resolve(process.argv[2]), stored = process.argv.includes('--stored');
if (!out) { console.error('폴더를 적으세요'); process.exit(2); }
const version = JSON.parse(readFileSync(join(root, 'desktop', 'package.json'), 'utf8')).version;

/* ── 화면 안에서 도는 점검 ── */
async function fresh(DWG, SAVED, VERSION) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), out = { checks: [] }, check = (ok, msg) => out.checks.push([!!ok, msg]);
  const until = async (fn, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* 다시 */ } await wait(100); } return false; };
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), eok = (v) => (v / 1e8).toFixed(2) + '억';
  const $1 = (s) => document.querySelector(s), go = async (tab) => { S.tab = tab; render(); await wait(200); };
  const settle = async (ms = 900) => { await wait(ms); const ok = await until(() => Wire.projId === S.P.id && Wire.ready && Wire.last && Wire.plans.length && !Wire.plans.some((q) => q.wait) && !wireStale()); await wait(200); return ok; };
  try {
    out.version = await window.desktop.version(); check(out.version === VERSION, '버전 ' + out.version); check(Store.mode === 'desktop', '내 PC 저장소');
    check(new Set(equipList('mod').map((x) => x.ser)).size === 4 && equipList('inv').length === 3, '주력 모듈 4종 · 인버터 3종');
    // 배치와 반영
    await go('wiring'); check(await settle(2000), '배치 화면');
    const t0 = S.R.cost; $1('[data-act=wireApply]').click(); await wait(400);
    const b = wireBill(wireTry(Wire.last, Wire.lastId)), rows = S.P.items.filter((it) => it.on && ((it.cable && it.cable.wire) || (it.acc && WIRE_CLASSES.includes(it.acc.cls || 'aclv')) || (!it.cable && /\btrenchM\b/.test(it.f || '')))).reduce((a, it) => a + S.R.rows[it.id].amt, 0);
    out.applied = { before: eok(t0), after: eok(S.R.cost), km: b.km, wire: eok(b.wire), all: eok(b.all), counts: Wire.last.counts }; check(S.P.design.wire && near(b.all, rows), '견적에 반영: 오른쪽 칸 합계 = 원가 내역 · ' + JSON.stringify(out.applied));
    // 저장 파일에 남는가
    await wait(2200); const file = await window.desktop.store.load(S.P.id); check(file && file.design.wire && file.wiring.state.scenarios.length === 3, '저장 파일에 배선안 셋과 반영한 안');
    // 도면 끌어다 놓기 → 설계 조건을 도면에 맞추기 → 반영
    const drop = new DataTransfer(); drop.items.add(new File([Uint8Array.from(atob(DWG), (c) => c.charCodeAt(0))], '점검.dwg')); document.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }));
    const read = await until(() => Wire.last && Wire.last.site.drawing && Wire.last.site.drawing.strings === 155, 60000); await settle(); check(read, '도면 읽기: 155스트링');
    $1('[data-act=wireApply]').click(); await wait(300); const ask = $1('.toast-act'); check(ask && /도면에 맞추기/.test(ask.textContent), '용량이 다르면 맞추기를 물음'); if (ask) ask.click();
    await until(() => S.R.V.strings === 155); await settle(); $1('[data-act=wireApply]').click(); await wait(500); out.drawing = eok(S.R.cost); check(S.P.design.wire && S.R.V.strings === 155, '도면 배치 반영 · ' + out.drawing);
    const withDrawing = S.P;
    // 예전 판에서 저장한 견적
    for (const [name, q] of SAVED) { S.P = normalizeProject(q.project); recompute(); const a = S.R.cost; await go('wiring'); await settle(2000); check(near(a, q.expect.cost, 1e-9) && near(S.R.cost, a) && near(S.R.supply, q.expect.supply, 1e-9) && !wireStale(), '예전 견적 ' + name + ' · ' + eok(a)); }
    // 견적서 PDF · Excel
    S.P = normalizeProject(newProject({ name: '점검 단지' })); S.P.sample = false; recompute(); touch(); await go('wiring'); await settle(2000); $1('[data-act=wireApply]').click(); await wait(400);
    await go('quote'); const find = (t) => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t); const tab = [...document.querySelectorAll('#panel [role=tab]')].find((x) => /미리보기/.test(x.textContent)); if (tab) tab.click(); await wait(400);
    for (const t of ['PDF 저장', 'Excel 저장']) { const btn = find(t); const before = $1('.toast')?.textContent; if (btn) btn.click(); await until(() => $1('.toast') && $1('.toast').textContent !== before && /저장/.test($1('.toast').textContent), 30000); out[t] = $1('.toast')?.textContent; check(!!btn && /저장/.test(out[t] || ''), t); await wait(300); }
    // AI 연결: 이 폴더의 설정에만 등록된다
    const dialog = async () => { if (!$1('[data-ext=close]')) $1('#pvAi').click(); await until(() => $1('[data-ext=close]'), 5000); };
    await dialog(); out.clients = [...document.querySelectorAll('[data-ext=connect]')].map((x) => x.dataset.client); for (const c of ['claude', 'codex']) { const x = $1(`[data-ext=connect][data-client=${c}]`); if (x) x.click(); await until(() => $1(`[data-ext=disconnect][data-client=${c}]`), 8000); }
    check($1('[data-ext=disconnect][data-client=claude]') && $1('[data-ext=disconnect][data-client=codex]'), 'Claude · Codex 연결 등록'); $1('[data-ext=close]').click();
    const info = await window.desktop.exchange('info'); out.command = info.config.args.map((x) => x.split(/[\\/]/).pop()); await go('wiring'); await settle();
    const cost0 = S.R.cost, plans0 = S.P.wiring.state.scenarios.length, asked = await until(() => /AI 제안 1/.test($1('#pvAi').textContent), 150000); check(asked, 'AI 가 조회하고 제안을 보냄');
    if (asked) { $1('#pvAi').click(); await until(() => $1('[data-ext=accept]')); out.offer = $1('[data-ext=accept]').closest('[role=dialog], .modal, dialog, #overlay > *')?.innerText.replace(/\s+/g, ' ').slice(0, 400); $1('[data-ext=accept]').click(); await settle(1500); check(S.P.wiring.state.scenarios.length === plans0 + 1 && near(S.R.cost, cost0), '제안을 채택하면 배선안이 늘고 견적 금액은 그대로'); }
    await until(() => window.desktop.exchange('info').then((x) => x.clients) && false, 2500);   // 물은 쪽이 결과를 읽을 시간
    await dialog(); for (const c of ['claude', 'codex']) { const x = $1(`[data-ext=disconnect][data-client=${c}]`); if (x) x.click(); await wait(500); } const end = await window.desktop.exchange('info'); check(end.clients.every((c) => c.state === 'off'), '연결 해제'); if ($1('[data-ext=close]')) $1('[data-ext=close]').click();
    window.__d = withDrawing; window.__p = S.P;
  } catch (e) { out.error = String((e && e.stack) || e); }
  // 창을 띄우지 않고 찍으면 앞의 두어 장은 한 박자 전 화면이 찍힌다: 같은 화면을 더 찍어 마지막 것을 본다
  await wait(1500); const three = (tab, set) => [[tab, set || ''], [tab], [tab]];
  out.shots = [['design'], ['design'], ['design'], ...three('wiring'), ['elec'], ['elec'], ['boq'], ['boq'], ['quote'], ['quote'], ['actual'], ['lib'], ['lib'], ...three('wiring', 'S.P = window.__d; recompute()')];
  return out;
}
/* 저장 견적 점검: 이름 · 품명 · 거래처는 결과에 적지 않고 설계 숫자와 금액만 남긴다 */
async function kept() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), out = { checks: [], projects: [] };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (fn()) return true; } catch (e) { /* 다시 */ } await wait(120); } return false; };
  try {
    out.version = await window.desktop.version();
    for (const m of await window.desktop.store.list()) {
      const row = {};
      try {
        const raw = await window.desktop.store.load(m.id); row.saved = raw.meta ? raw.meta.supply : null; S.P = normalizeProject(raw); recompute();
        Object.assign(row, { mw: S.P.design.dcMWp, inv: S.P.design.inv, plant: S.P.design.plantBy, drawing: !!(raw.wiring && (raw.wiring.drawing || (raw.wiring.state || {}).drawings)), open: S.R.supply, cost: S.R.cost, applied: !!S.P.design.wire });
        S.tab = 'wiring'; render(); row.ready = await until(() => Wire.projId === S.P.id && Wire.ready && Wire.last && Wire.plans.length && !Wire.plans.some((q) => q.wait), 90000); await wait(1800);
        Object.assign(row, { after: S.R.supply, stale: !!wireStale(), gap: wireGap(wireTry(Wire.last, Wire.lastId)), strings: [Wire.last.counts.strings, S.R.V.strings], plans: Wire.plans.length });
        if (row.applied && !row.gap) { wireApply(); await wait(600); row.again = S.R.supply; }
        for (const t of ['elec', 'boq', 'quote', 'actual', 'lib', 'design']) { S.tab = t; render(); await wait(150); }
      } catch (e) { row.error = String((e && e.message) || e).slice(0, 200); }
      out.projects.push(row);
    }
    out.checks.push([out.projects.every((r) => !r.error && r.ready && (r.saved == null || r.saved === r.open) && r.open === r.after), `저장된 견적 ${out.projects.length}개가 저장할 때의 금액 그대로`]);
    S.P = normalizeProject(newProject({ name: '점검' })); recompute(); S.tab = 'design'; render();
  } catch (e) { out.error = String((e && e.stack) || e).slice(0, 400); }
  out.shots = [['design'], ['design']]; return out;
}
/* ── 등록된 명령 그대로 실행해 묻는 쪽(Claude · Codex 자리) ── */
function client() {
  const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process'), log = { steps: [] }, conf = path.join(__dirname, 'AppData', 'Claude', 'claude_desktop_config.json');
  const save = () => fs.writeFileSync(path.join(__dirname, 'client.json'), JSON.stringify(log, null, 1)), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    let entry; for (let i = 0; i < 2400 && !entry; i++) { try { entry = JSON.parse(fs.readFileSync(conf, 'utf8')).mcpServers['pv-estimator']; } catch { /* 아직 */ } if (!entry) await wait(250); }
    if (!entry) throw new Error('등록을 찾지 못함');
    log.kept = Object.keys(JSON.parse(fs.readFileSync(conf, 'utf8'))); log.codex = fs.readFileSync(path.join(__dirname, 'home', '.codex', 'config.toml'), 'utf8').split(/\r?\n/).filter((x) => /^\[|^model/.test(x));
    const child = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), waits = new Map(); let buf = '', n = 0; child.stderr.on('data', (d) => { log.stderr = (log.stderr || '') + d; });
    child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) if (buf.slice(0, i).trim()) { const m = JSON.parse(buf.slice(0, i)); waits.get(m.id)?.(m); } });
    const rpc = (method, params) => new Promise((ok, no) => { const id = ++n, t = setTimeout(() => no(new Error(method + ' 답 없음')), 40000); waits.set(id, (m) => { clearTimeout(t); ok(m); }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const call = async (name, args = {}) => { const t = Date.now(), m = await rpc('tools/call', { name, arguments: args }), text = m.result.content[0].text; log.steps.push([name, !!m.result.isError, Date.now() - t]); if (m.result.isError) throw new Error(text); return JSON.parse(text); };
    const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } }); log.server = hello.result.serverInfo; child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); log.tools = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
    await wait(6000); const e = await call('pv_estimate'), w = await call('pv_wiring'); log.estimate = e.estimate; log.wiring = w.costIfApplied; log.plans = w.plans?.length;
    await call('pv_propose', { revision: e.revision, kind: 'wiring', changes: [{ target: 'lv.family', to: 'lv-cu' }] }); for (let i = 0; i < 60; i++) { const r = await call('pv_result'); log.result = r; if (r.status !== 'calculating') break; await wait(500); }
    save(); child.stdin.end(); await new Promise((r) => child.on('exit', (code) => { log.exit = code; r(); })); save();
  })().catch((e) => { log.error = e.message; save(); process.exitCode = 1; });
}

mkdirSync(out, { recursive: true });
if (stored) writeFileSync(join(out, 'selftest.js'), `(${kept})()`);
else {
  initSync({ module: readFileSync(join(root, 'planner', 'wasm', 'pvcad_core_bg.wasm')) });
  const dwg = Buffer.from(write_output(undefined, JSON.stringify(sampleSpec({ unit: 'mm' }).spec))).toString('base64');
  const saved = readdirSync(join(root, 'tools', 'fixtures')).filter((x) => /^saved-/.test(x)).map((x) => [x.replace(/^saved-|\.json$/g, ''), JSON.parse(readFileSync(join(root, 'tools', 'fixtures', x), 'utf8'))]).filter((x) => x[1].expect);
  writeFileSync(join(out, 'selftest.js'), `(${fresh})(${[dwg, saved, version].map((v) => JSON.stringify(v)).join(',')})`);
  writeFileSync(join(out, 'client.cjs'), `(${client})();\n`);
  // 연결 점검용 설정: 다른 설정이 이미 있는 PC
  for (const [dir, name, text] of [['AppData/Claude', 'claude_desktop_config.json', '{\n  "preferences": {\n    "theme": "dark"\n  }\n}\n'], ['home/.codex', 'config.toml', 'model = "gpt"\n\n[projects."C:\\\\work"]\ntrust_level = "trusted"\n']]) { mkdirSync(join(out, dir), { recursive: true }); writeFileSync(join(out, dir, name), text); }
}
console.log(out, '·', version, stored ? '저장 견적' : '새 견적');
