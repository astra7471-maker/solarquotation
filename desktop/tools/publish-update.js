'use strict';
/* 만든 설치 파일을 srv4 업데이트 폴더에 올립니다: npm run publish
   업데이트 폴더에는 설치 파일과 latest.json(버전·SHA-512·크기·변경 내용)만 둡니다.
   서버·폴더는 PVQ_UPDATE_HOST, PVQ_UPDATE_DIR 로 바꿀 수 있습니다. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const desk = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(desk, 'package.json'), 'utf8'));
const host = process.env.PVQ_UPDATE_HOST || 'srv4';
const dir = process.env.PVQ_UPDATE_DIR || '~/pv-estimator/updates';
if (!/^[A-Za-z0-9._@][A-Za-z0-9._@-]*$/.test(host) || !/^[~A-Za-z0-9._/-]+$/.test(dir)) throw new Error('서버·폴더 이름이 올바르지 않습니다');

const file = `PV-Estimator-Setup-${pkg.version}.exe`;
const exe = path.join(desk, 'dist', file);
if (!fs.existsSync(exe)) throw new Error('설치 파일이 없습니다: ' + exe + ' (먼저 npm run dist)');
const buf = fs.readFileSync(exe);
const notesFile = path.join(desk, 'release-notes.json');
const notesAll = fs.existsSync(notesFile) ? JSON.parse(fs.readFileSync(notesFile, 'utf8')) : {};
const latest = {
  version: pkg.version,
  file,
  size: buf.length,
  sha512: crypto.createHash('sha512').update(buf).digest('base64'),
  date: new Date().toISOString(),
  notes: notesAll[pkg.version] || [],
};
const latestPath = path.join(desk, 'dist', 'latest.json');
fs.writeFileSync(latestPath, JSON.stringify(latest, null, 1));

const remoteDir = dir.replace(/^~\//, '');                 // scp: 홈 기준 상대 경로
const shellDir = dir.replace(/^~(?=\/|$)/, '$HOME');        // ssh 명령: "$HOME/..."
const ssh = args => execFileSync('ssh', ['-o', 'BatchMode=yes', '--', host].concat(args), { stdio: 'inherit' });
const scp = (src, dst) => execFileSync('scp', ['-q', '-o', 'BatchMode=yes', src, `${host}:${dst}`], { stdio: 'inherit' });

ssh([`mkdir -p "${shellDir}"`]);
scp(exe, `${remoteDir}/${file}`);
scp(latestPath, `${remoteDir}/latest.json.tmp`);
ssh([`mv -f "${shellDir}/latest.json.tmp" "${shellDir}/latest.json" && cd "${shellDir}" && ls -1t PV-Estimator-Setup-*.exe | tail -n +4 | xargs -r rm -f -- && ls -la`]);  // 설치 파일은 최근 3개만
console.log(`게시 완료 · ${host}:${dir} · ${pkg.version} · ${(buf.length / 1048576).toFixed(1)}MB`);
