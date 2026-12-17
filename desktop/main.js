'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');

/* PVQ_TEST_DIR 가 있으면 창을 띄우지 않고 자체 점검 후 종료합니다 */
const TEST_DIR = process.env.PVQ_TEST_DIR || '';
if (TEST_DIR) app.setPath('userData', path.join(TEST_DIR, 'userData'));

let win = null;
let lastDir = null;

const ensureDir = d => { fs.mkdirSync(d, { recursive: true }); return d; };
const dataDir = () => ensureDir(path.join(app.getPath('userData'), 'projects'));
const cfgFile = () => path.join(app.getPath('userData'), 'settings.json');
const userFile = name => path.join(app.getPath('userData'), name);
const okId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } }

/* ───────── 저장소: %APPDATA%\PV 원가견적기\projects\*.json ───────── */
ipcMain.handle('store:list', () => fs.readdirSync(dataDir()).filter(f => f.endsWith('.json')).map(f => {
  const o = readJson(path.join(dataDir(), f));
  if (!o || o.kind !== 'project') return null;
  return { id: o.id, name: o.info && o.info.name, updatedAt: o.updatedAt, dcMWp: o.design && o.design.dcMWp, gridKV: o.design && o.design.gridKV, supply: o.meta && o.meta.supply };
}).filter(Boolean));
ipcMain.handle('store:load', (e, id) => (okId(id) ? readJson(path.join(dataDir(), id + '.json')) : null));
ipcMain.handle('store:save', (e, id, obj) => {
  if (!okId(id) || !obj || typeof obj !== 'object') throw new Error('잘못된 프로젝트 ID');
  writeAtomic(path.join(dataDir(), id + '.json'), JSON.stringify(obj));
  return true;
});
ipcMain.handle('store:remove', (e, id) => {
  if (!okId(id)) return false;
  const f = path.join(dataDir(), id + '.json');
  if (fs.existsSync(f)) fs.unlinkSync(f);
  return true;
});
ipcMain.handle('cfg:load', () => readJson(cfgFile()));
ipcMain.handle('cfg:save', (e, cfg) => { writeAtomic(cfgFile(), JSON.stringify(cfg || {})); return true; });
ipcMain.handle('open-data-folder', () => shell.openPath(dataDir()));
ipcMain.handle('clipboard:write', (e, text) => { clipboard.writeText(String(text == null ? '' : text)); return true; });
ipcMain.handle('app:version', () => app.getVersion());

/* ───────── 파일 저장 창 ───────── */
const KINDS = { pdf: 'PDF 문서', xlsx: 'Excel 통합 문서', html: 'HTML 문서', json: '견적 백업 (JSON)' };
async function askSavePath(filename) {
  const ext = path.extname(filename).slice(1).toLowerCase();
  if (TEST_DIR) return path.join(ensureDir(path.join(TEST_DIR, 'out')), filename);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '저장',
    defaultPath: path.join(lastDir || app.getPath('documents'), filename),
    filters: [{ name: KINDS[ext] || ext.toUpperCase(), extensions: [ext] }],
  });
  if (canceled || !filePath) return null;
  lastDir = path.dirname(filePath);
  return filePath;
}
ipcMain.handle('save-file', async (e, filename, data) => {
  try {
    const target = await askSavePath(String(filename || '견적'));
    if (!target) return { canceled: true };
    fs.writeFileSync(target, typeof data === 'string' ? data : Buffer.from(data));
    return { ok: true, path: target };
  } catch (err) { return { error: String((err && err.message) || err) }; }
});

/* ───────── 견적서 PDF·인쇄: 숨은 창에서 렌더링 ───────── */
async function renderDoc(html) {
  const tmp = path.join(app.getPath('temp'), `pvq-doc-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    await w.loadFile(tmp);
    await w.webContents.executeJavaScript(
      'Promise.race([document.fonts ? document.fonts.ready.then(() => true) : true, new Promise(r => setTimeout(() => r(false), 3000))])');
  } finally { try { fs.unlinkSync(tmp); } catch (e) { /* 무시 */ } }
  return w;
}
ipcMain.handle('pdf', async (e, html, filename) => {
  let w = null;
  try {
    const target = await askSavePath(String(filename || '견적서.pdf'));
    if (!target) return { canceled: true };
    w = await renderDoc(html);
    const pdf = await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    fs.writeFileSync(target, pdf);
    return { ok: true, path: target };
  } catch (err) { return { error: String((err && err.message) || err) }; }
  finally { if (w) w.destroy(); }
});
ipcMain.handle('print', async (e, html) => {
  const w = await renderDoc(html);
  return new Promise(resolve => {
    w.webContents.print({ silent: false, printBackground: true }, (ok, reason) => { w.destroy(); resolve({ ok, reason }); });
  });
});

/* ───────── 서버(srv4) 연결: SSH ─────────
   베텔게우스 자료와 업데이트 파일을 사용자의 SSH 설정(키·~/.ssh/config)으로 읽기만 합니다. */
const SERVER_DEFAULT = { host: 'srv4', betelDir: '~/.deneb/betelgeuse', updateDir: '~/pv-estimator/updates' };
const serverFile = () => userFile('server.json');
const okHost = h => typeof h === 'string' && /^[A-Za-z0-9._@][A-Za-z0-9._@-]{0,99}$/.test(h);
const okRemotePath = p => typeof p === 'string' && /^[~A-Za-z0-9._/ -]{1,200}$/.test(p) && !p.includes('"');
function serverCfg() {
  const c = Object.assign({}, SERVER_DEFAULT, readJson(serverFile()) || {});
  if (!okHost(c.host)) c.host = SERVER_DEFAULT.host;
  if (!okRemotePath(c.betelDir)) c.betelDir = SERVER_DEFAULT.betelDir;
  if (!okRemotePath(c.updateDir)) c.updateDir = SERVER_DEFAULT.updateDir;
  return c;
}
function remotePath(p) { return p === '~' ? '$HOME' : p.startsWith('~/') ? '$HOME/' + p.slice(2) : p; }
function sshRun(remote, opts) {
  opts = opts || {};
  const s = serverCfg();
  return new Promise(resolve => {
    const args = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15'];
    if (opts.compress) args.push('-C');
    args.push('--', s.host, remote);
    let child;
    try { child = spawn('ssh', args, { windowsHide: true }); } catch (err) { resolve({ error: 'ssh 실행 실패 · ' + err.message }); return; }
    const out = [], errs = [];
    let got = 0, done = false, file = null;
    if (opts.toFile) file = fs.createWriteStream(opts.toFile);
    const finish = r => { if (done) return; done = true; clearTimeout(timer); if (file) file.end(() => resolve(r)); else resolve(r); };
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* 무시 */ } finish({ error: '시간 초과' }); }, opts.timeout || 60000);
    child.on('error', err => finish({ error: err.code === 'ENOENT' ? 'ssh 프로그램을 찾을 수 없습니다 (Windows OpenSSH 클라이언트 필요)' : err.message }));
    child.stdout.on('data', b => { got += b.length; if (file) file.write(b); else out.push(b); if (opts.progress) opts.progress(got); });
    child.stderr.on('data', b => errs.push(b));
    child.on('close', code => finish({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(errs).toString('utf8'), bytes: got }));
    if (opts.input != null) child.stdin.end(opts.input); else child.stdin.end();
  });
}
function sshError(r) {
  if (r.error) return r.error;
  const line = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop();
  return line || ('종료 코드 ' + r.code);
}
ipcMain.handle('server:get', () => serverCfg());
ipcMain.handle('server:set', (e, c) => {
  const cur = serverCfg(), next = Object.assign({}, cur, c || {});
  if (!okHost(next.host)) return { error: '서버 이름이 올바르지 않습니다' };
  if (!okRemotePath(next.betelDir) || !okRemotePath(next.updateDir)) return { error: '경로에는 영문·숫자·~ / . _ - 만 쓸 수 있습니다' };
  writeAtomic(serverFile(), JSON.stringify({ host: next.host, betelDir: next.betelDir, updateDir: next.updateDir }));
  return { ok: true, cfg: serverCfg() };
});
ipcMain.handle('server:test', async () => {
  const r = await sshRun('echo pvq-ok; uname -n', { timeout: 20000 });
  if (r.code === 0 && /pvq-ok/.test(r.stdout.toString('utf8'))) return { ok: true, name: r.stdout.toString('utf8').split('\n')[1] || '' };
  return { error: sshError(r) };
});

/* ───────── 베텔게우스 동기화 ───────── */
function betelScript(base) {
  return `
import json, glob, os, sys, datetime
base = os.path.expanduser(${JSON.stringify(base)})
def num(v):
    try:
        return float(v or 0)
    except Exception:
        return 0.0
docs, items = [], []
for p in sorted(glob.glob(os.path.join(base, 'docs', '*.json'))):
    try:
        with open(p, encoding='utf-8') as fh:
            r = json.load(fh)
    except Exception:
        continue
    d = r.get('document') or {}
    if d.get('status') != 'ready':
        continue
    di = len(docs)
    docs.append([str(d.get(k) or '') for k in ('id', 'vendor', 'site', 'period', 'date', 'kind', 'title', 'direction', 'contract', 'stage', 'outcome', 'projectTitle', 'fileName', 'vat')])
    for it in (r.get('items') or []):
        pr, ma, la, ex = num(it.get('price')), num(it.get('material')), num(it.get('labor')), num(it.get('expense'))
        if not (pr > 0 or ma > 0 or la > 0 or ex > 0):
            continue
        iid = str(it.get('id') or '')
        items.append([di, str(it.get('name') or ''), str(it.get('spec') or ''), str(it.get('unit') or ''), num(it.get('qty')), round(pr, 2), round(ma, 2), round(la, 2), round(ex, 2), iid.rsplit('-', 1)[-1]])
metals = {}
try:
    with open(os.path.join(base, 'metals.json'), encoding='utf-8') as fh:
        metals = (json.load(fh) or {}).get('added') or {}
except Exception:
    pass
out = {'v': 1, 'at': datetime.datetime.now().astimezone().isoformat(), 'host': os.uname().nodename, 'docs': docs, 'items': items, 'metals': metals}
sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
`;
}
const betelFile = () => userFile('betelgeuse.json');
ipcMain.handle('betel:sync', async () => {
  const s = serverCfg();
  const r = await sshRun('python3 -', { input: betelScript(s.betelDir), compress: true, timeout: 180000 });
  if (r.error || r.code !== 0) return { error: sshError(r) };
  let o;
  try { o = JSON.parse(r.stdout.toString('utf8')); } catch (e) { return { error: '자료 형식 오류' }; }
  if (!o || !Array.isArray(o.docs) || !Array.isArray(o.items)) return { error: '자료 형식 오류' };
  if (!o.docs.length) return { error: '문서가 없습니다 (' + s.betelDir + ')' };
  writeAtomic(betelFile(), JSON.stringify(o));
  return { ok: true, docs: o.docs.length, items: o.items.length, at: o.at, host: o.host };
});
ipcMain.handle('betel:load', () => { try { return fs.readFileSync(betelFile(), 'utf8'); } catch (e) { return null; } });

/* ───────── 금속 시세: FRED (IMF 구리·알루미늄, 연준 환율) ───────── */
const FRED = [['PCOPPUSDM', 'cu'], ['PALUMUSDM', 'al'], ['EXKOUS', 'fx'], ['EXCHUS', 'cny']];
async function fetchFred(id) {
  const url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?cosd=2018-01-01&id=' + id;
  let res;
  try { res = await net.fetch(url, { headers: { 'User-Agent': 'pv-estimator/' + app.getVersion() + ' (+desktop metals feed)' } }); }
  catch (e) { res = await net.fetch(url); }
  if (!res.ok) throw new Error('FRED ' + id + ' ' + res.status);
  const text = (await res.text()).slice(0, 1 << 20);
  const out = {};
  let header = false;
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(','); if (i < 0) continue;
    const date = line.slice(0, i).trim(), val = line.slice(i + 1).trim();
    if (!header) { if (val.toUpperCase() !== id) throw new Error('FRED ' + id + ' 형식 오류'); header = true; continue; }
    if (!/^\d{4}-\d{2}/.test(date) || date < '2018') continue;
    const v = parseFloat(val); if (isFinite(v)) out[date.slice(0, 7)] = v;
  }
  if (!Object.keys(out).length) throw new Error('FRED ' + id + ' 값 없음');
  return out;
}
ipcMain.handle('metals:fetch', async () => {
  try {
    const got = {};
    for (const [id, s] of FRED) got[s] = await fetchFred(id);
    return { ok: true, got };
  } catch (err) { return { error: String((err && err.message) || err) }; }
});
ipcMain.handle('metals:load', () => readJson(userFile('metals.json')));
ipcMain.handle('metals:save', (e, o) => { writeAtomic(userFile('metals.json'), JSON.stringify(o || {})); return true; });

/* ───────── 자동 업데이트: srv4의 업데이트 폴더 (latest.json + 설치 파일) ───────── */
function cmpVer(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}
let lastUpdate = null;
async function checkUpdate() {
  const s = serverCfg();
  const r = await sshRun(`cat -- "${remotePath(s.updateDir)}/latest.json"`, { timeout: 30000 });
  if (r.error || r.code !== 0) return { error: sshError(r) };
  let info;
  try { info = JSON.parse(r.stdout.toString('utf8')); } catch (e) { return { error: 'latest.json 형식 오류' }; }
  if (!info || !/^\d+\.\d+\.\d+$/.test(info.version) || !/^[A-Za-z0-9._-]+\.exe$/.test(info.file || '') || !/^[A-Za-z0-9+/=]{80,100}$/.test(info.sha512 || '')) return { error: '업데이트 정보 형식 오류' };
  const current = process.env.PVQ_FAKE_VERSION || app.getVersion();
  lastUpdate = info;
  return { ok: true, current, latest: info.version, available: cmpVer(info.version, current) > 0, size: +info.size || 0, date: String(info.date || ''), notes: Array.isArray(info.notes) ? info.notes.slice(0, 30).map(String) : [] };
}
ipcMain.handle('update:check', () => checkUpdate());
ipcMain.handle('update:install', async () => {
  if (!lastUpdate) { const c = await checkUpdate(); if (c.error) return c; }
  const info = lastUpdate, s = serverCfg();
  const dir = ensureDir(path.join(app.getPath('temp'), 'pv-estimator-update'));
  const target = path.join(dir, info.file);
  const r = await sshRun(`cat -- "${remotePath(s.updateDir)}/${info.file}"`, {
    toFile: target, timeout: 15 * 60000,
    progress: n => { if (win && !win.isDestroyed()) win.webContents.send('update:progress', { got: n, size: +info.size || 0 }); },
  });
  if (r.error || r.code !== 0) { try { fs.unlinkSync(target); } catch (e) { /* 무시 */ } return { error: sshError(r) }; }
  const buf = fs.readFileSync(target);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  if ((info.size && buf.length !== +info.size) || sha !== info.sha512) { try { fs.unlinkSync(target); } catch (e) { /* 무시 */ } return { error: '받은 파일이 손상되었습니다 (검증 실패)' }; }
  if (process.env.PVQ_UPDATE_DRY) return { ok: true, verified: true, bytes: buf.length };
  const child = spawn(target, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  setTimeout(() => app.quit(), 400);
  return { ok: true, installing: true };
});

/* ───────── AI 연결: 이 PC의 Claude · ChatGPT(Codex)가 로컬 도구로 지금 견적을 조회한다 ─────────
   켠 동안에만 교환 폴더(사용자 자료 폴더의 Exchange)에 자료를 두고, 창을 닫으면 지운다 */
const MCP_SCRIPT = path.join(app.isPackaged ? process.resourcesPath : __dirname, 'pv-mcp.cjs');
let link = null;
function aiLink() {
  if (link) return link;
  const profile = app.getPath('userData');
  const connect = require('./connect.cjs')({
    exe: process.execPath, script: MCP_SCRIPT, dir: path.join(profile, 'Exchange'),
    appData: TEST_DIR ? path.join(TEST_DIR, 'AppData') : app.getPath('appData'),
    home: TEST_DIR ? path.join(TEST_DIR, 'home') : os.homedir(),
    codexHome: TEST_DIR ? '' : process.env.CODEX_HOME || '',
  });
  link = require('./exchange.cjs')({
    profile, script: MCP_SCRIPT, exe: process.execPath, shell, connect,
    requestOpen: () => { if (win && !win.isDestroyed()) win.webContents.send('exchange:open'); },
    // AI 와 대화하는 동안 견적 창은 가려져 있다. 그동안에도 바로 답하도록 화면 쉬기를 끈다
    onLive: on => { if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(!on && !TEST_DIR); },
  });
  return link;
}
function aiClose() { try { if (link) link.close(); } catch (e) { console.warn('교환 파일 정리 실패', e.code || e.message); } }
ipcMain.handle('exchange', (e, action, key, payload) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame) throw new Error('견적 창에서만 쓸 수 있습니다');
  return aiLink().invoke(action, key, payload);
});

/* ───────── 메뉴 ───────── */
const sendMenu = what => { if (win && !win.isDestroyed()) win.webContents.send('menu', what); };
function buildMenu() {
  return Menu.buildFromTemplate([
    { label: '파일', submenu: [
      { label: '데이터 폴더 열기', click: () => shell.openPath(dataDir()) },
      { type: 'separator' },
      { role: 'quit', label: '종료' },
    ] },
    { label: '편집', submenu: [
      { label: '실행 취소', accelerator: 'CmdOrCtrl+Z', registerAccelerator: false, click: () => sendMenu('undo') },
      { label: '다시 실행', accelerator: 'CmdOrCtrl+Y', registerAccelerator: false, click: () => sendMenu('redo') },
      { type: 'separator' },
      { role: 'cut', label: '잘라내기' }, { role: 'copy', label: '복사' }, { role: 'paste', label: '붙여넣기' }, { role: 'selectAll', label: '모두 선택' },
    ] },
    { label: '보기', submenu: [
      { role: 'reload', label: '새로 고침' }, { type: 'separator' },
      { role: 'zoomIn', label: '확대', accelerator: 'CmdOrCtrl+=' }, { role: 'zoomOut', label: '축소' }, { role: 'resetZoom', label: '원래 크기' },
      { type: 'separator' }, { role: 'togglefullscreen', label: '전체 화면' }, { role: 'toggleDevTools', label: '개발자 도구' },
    ] },
    { label: '도움말', submenu: [
      { label: '업데이트 확인…', click: () => sendMenu('checkUpdate') },
      { label: '서버 연결 설정…', click: () => sendMenu('server') },
      { type: 'separator' },
      { label: '프로그램 정보', click: () => dialog.showMessageBox(win, {
        type: 'info', title: 'PV 원가견적기', message: `PV 원가견적기 ${app.getVersion()}`,
        detail: `유틸리티급 태양광(30–300MW) 원가·견적 프로그램\n\n견적 데이터 위치:\n${dataDir()}\n\n업데이트·베텔게우스: ${serverCfg().host} (SSH)`,
      }) },
    ] },
  ]);
}

/* ───────── 창 ───────── */
function createWindow() {
  const icon = path.join(__dirname, 'build', 'icon.ico');
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1024, minHeight: 640, show: false,
    title: 'PV 원가견적기', backgroundColor: '#e9edf1', autoHideMenuBar: true,
    icon: fs.existsSync(icon) ? icon : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: !TEST_DIR },
  });
  win.on('page-title-updated', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
  win.webContents.on('render-process-gone', aiClose);
  win.webContents.on('did-start-loading', () => { if (win && !win.isDestroyed() && win.webContents.isLoadingMainFrame()) aiClose(); });
  if (!TEST_DIR) win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  if (TEST_DIR) win.webContents.once('did-finish-load', selfTest);
  else win.webContents.once('did-finish-load', () => setTimeout(async () => {
    const r = await checkUpdate().catch(() => null);
    if (r && r.ok && r.available && win && !win.isDestroyed()) win.webContents.send('update:available', r);
  }, 8000));
}

async function selfTest() {
  const out = {};
  try {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    await wait(800);
    const script = fs.readFileSync(path.join(TEST_DIR, 'selftest.js'), 'utf8');
    out.result = await win.webContents.executeJavaScript(script, true);
    const shots = (out.result && out.result.shots) || [['design'], ['wiring'], ['elec'], ['boq'], ['quote'], ['actual'], ['lib']];
    for (const [i, [tab, extra]] of shots.entries()) {
      await win.webContents.executeJavaScript(`S.tab='${tab}'; ${extra || ''}; render(); window.scrollTo(0, 0); true`);
      await wait(900);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(TEST_DIR, `shot-${String(i + 1).padStart(2, '0')}-${tab}.png`), img.toPNG());
    }
    if (process.env.PVQ_TEST_UPDATE) out.update = await checkUpdate();
  } catch (err) { out.error = String((err && err.stack) || err); }
  fs.writeFileSync(path.join(TEST_DIR, 'result.json'), JSON.stringify(out, null, 1));
  app.quit();
}

if (!TEST_DIR && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(buildMenu());
    createWindow();
  });
  app.on('will-quit', aiClose);
  app.on('window-all-closed', () => app.quit());
}
