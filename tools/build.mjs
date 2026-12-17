// 소스 → dist/ (브라우저로 바로 열리는 화면).   node tools/build.mjs
//   dist/index.html         견적 화면: app/src 의 조각을 차례대로 이어 붙인 것
//   dist/wiring/index.html  배치 화면: planner/src 를 esbuild 로 묶고 도면 해석기(wasm)를 함께 넣은 것
//   dist/lib/               Excel 라이브러리
//   desktop/app/            dist 와 같은 것(데스크톱 프로그램에 넣는 자리)
// esbuild 가 있어야 한다(npm install). 다른 곳에 깔린 것을 쓰려면 ESBUILD_FROM=<package.json 이 있는 폴더>
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), dist = join(root, 'dist');
const { build } = createRequire(resolve(process.env.ESBUILD_FROM || root, 'package.json'))('esbuild');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
rmSync(dist, { recursive: true, force: true });
for (const d of ['wiring', 'lib', 'fonts']) mkdirSync(join(dist, d), { recursive: true });

// 설치된 글꼴과 무관하게 같은 글꼴을 쓴다. https://github.com/orioncactus/pretendard/releases/tag/v1.3.9 의 원본과 OFL 고지를 함께 묶는다.
const fonts = join(root, 'app', 'src', 'fonts');
const typeface = `<style id="pvTypeface">
/* ${readFileSync(join(fonts, 'OFL.txt'), 'utf8')} */
@font-face{font-family:Pretendard;font-style:normal;font-weight:45 920;font-display:swap;src:url(data:font/woff2;base64,${readFileSync(join(fonts, 'PretendardVariable.woff2')).toString('base64')}) format("woff2")}
</style>`;
copyFileSync(join(fonts, 'OFL.txt'), join(dist, 'fonts', 'OFL.txt'));

// 1. 배치 화면
const out = await build({
  entryPoints: [join(root, 'planner', 'src', 'ui', 'main.js')],
  bundle: true, format: 'iife', target: 'es2020', minify: true, legalComments: 'none', write: false, charset: 'utf8', metafile: true,
  logOverride: { 'empty-import-meta': 'silent' },
});
if (process.argv.includes('--used')) console.log(Object.keys(out.metafile.inputs).sort().join('\n'));
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const core = gzipSync(readFileSync(join(root, 'planner', 'wasm', 'pvcad_core_bg.wasm')), { level: 9 }).toString('base64').replace(/(.{120})/g, '$1\n');
writeFileSync(join(dist, 'wiring', 'index.html'), `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>배치도</title>
${typeface}
<style>
${read('planner', 'src', 'ui', 'style.css')}
</style>
</head>
<body>
<div id="app"><p style="padding:24px">불러오는 중</p></div>
<script type="application/octet-stream" id="core-wasm">
${core}
</script>
<script>
${js}
</script>
</body>
</html>
`);
// 도면 해석기에 든 오픈소스(acadrust MPL-2.0 외)의 고지
copyFileSync(join(root, 'planner', 'wasm', 'LICENSES.txt'), join(dist, 'wiring', 'LICENSES.txt'));

// 2. 바깥 화면(이어 붙이는 차례가 곧 실행 차례다)
const ORDER = ['03-data', '04-engine', '05-core', '06-tabs', '07-price', '08-doc', '10-cable', '11-cablepane', '12-betel', '13-grid', '14-revs', '15-desk', '16-actual', '17-quoteform', '18-wiring', '19-equip', '20-drawing', '50-manual', '51-exchange', '09-boot'];
const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' file: data: blob:; script-src 'self' 'unsafe-inline' file:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'none'">
${typeface}
${read('app', 'src', '01-head.html').replace(/^<meta charset="utf-8">\s*/i, '')}
${read('app', 'src', '28-style.html')}
${read('app', 'src', '29-style-cost.html')}
</head>
<body>
${read('app', 'src', '02-body.html')}
<script>
const PV_RELEASE = ${JSON.stringify(JSON.parse(read('desktop', 'package.json')).version)};
${ORDER.map((f) => read('app', 'src', `${f}.js`)).join('\n')}
</script>
</body>
</html>
`;
writeFileSync(join(dist, 'index.html'), html);
copyFileSync(join(root, 'app', 'lib', 'xlsx.bundle.js'), join(dist, 'lib', 'xlsx.bundle.js'));
rmSync(join(root, 'desktop', 'app'), { recursive: true, force: true });
cpSync(dist, join(root, 'desktop', 'app'), { recursive: true });
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB · dist/wiring/index.html 스크립트 ${(js.length / 1024).toFixed(0)} KB`);
