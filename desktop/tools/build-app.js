'use strict';
/* ../src 조각을 데스크톱용 app/index.html 하나로 합치고, Excel 라이브러리를 함께 넣습니다. */
const fs = require('fs');
const path = require('path');

const desk = path.join(__dirname, '..');
const srcDir = path.join(desk, '..', 'src');
const read = f => fs.readFileSync(path.join(srcDir, f), 'utf8');

const head = read('01-head.html').replace(/^<meta charset="utf-8">\s*/i, '');
const body = read('02-body.html');
const js = ['03-data.js', '04-engine.js', '05-core.js', '06-tabs.js', '07-price.js', '08-doc.js', '10-cable.js', '11-cablepane.js', '12-betel.js', '13-grid.js', '14-revs.js', '15-desk.js', '16-actual.js', '17-quoteform.js', '18-wiring.js', '19-equip.js', '20-dwg.js', '09-boot.js'].map(read).join('\n');
const csp = [
  "default-src 'self' file: data: blob:",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' file:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'none'",
].join('; ');

const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
${head}
</head>
<body>
${body}
<script>
${js}
</script>
</body>
</html>
`;

const out = path.join(desk, 'app');
fs.mkdirSync(path.join(out, 'lib'), { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(desk, 'node_modules', 'xlsx-js-style', 'dist', 'xlsx.bundle.js'), path.join(out, 'lib', 'xlsx.bundle.js'));
try { fs.unlinkSync(path.join(out, 'lib', 'xlsx.full.min.js')); } catch (e) { /* 없음 */ }
// 배선 계획 탭이 띄우는 화면: 배선 비교기(eleceng)의 빌드 결과를 그대로 넣는다
fs.mkdirSync(path.join(out, 'wiring'), { recursive: true });
fs.copyFileSync(path.join(desk, '..', 'vendor', 'pv-cable-planner.html'), path.join(out, 'wiring', 'index.html'));
// 도면 읽기 묶음(DWG·DXF → 구조물 배치)과 그 안에 든 오픈소스의 라이선스
for (const f of ['dwg.bundle.js', 'dwg.LICENSES.txt']) fs.copyFileSync(path.join(desk, '..', 'vendor', f), path.join(out, 'lib', f));
console.log('app/index.html', (html.length / 1024).toFixed(1) + ' KB');
