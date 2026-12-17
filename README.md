# PV 원가견적기

태양광 발전단지의 배치 · 전선 물량 · 원가 · 견적서를 한 화면에서 만드는 Windows 프로그램(Electron).

| 폴더 | 내용 |
|---|---|
| `app/src` | 견적 화면. 번호 순으로 이어 붙인다: 계산 `04-engine.js` · 케이블 단가 `10-cable.js` · 배치와 전선 `18-wiring.js` · 견적서 `17-quoteform.js` · AI 연결 `51-exchange.js` |
| `planner/src/engine` | 배치 계산: 어레이 · 인버터와 수배전반 자리 · 전선 경로와 굵기 · 트렌치 |
| `planner/src/ui` | 배치도 화면(견적 화면 안의 틀). 주고받는 자료는 `embed.js` 머리말 |
| `planner/src/dwg` · `planner/wasm` | 도면(DWG · DXF) 읽기. 해석기의 오픈소스 고지는 `planner/wasm/LICENSES.txt` |
| `desktop` | 창 · 파일 저장 · 업데이트 · AI 연결 서버(`pv-mcp.cjs`) |
| `tools` | 빌드 · 시험 · 점검 |

## 고치기

```bash
npm ci
npm run build    # dist/index.html 을 브라우저로 열면 바로 쓸 수 있다
npm test         # 계산 시험
npm run check    # 화면 점검(크롬 필요: npx playwright-core install chromium)
npm run bench    # 배치별 총비용을 기준값과 견주기
```

## 설치 파일 만들기 (Windows)

1. `desktop/package.json` 의 `version` 을 올리고 `desktop/release-notes.json` 에 그 번호의 안내문을 적는다.
2. 맨 위 폴더에서 `npm ci`, 이어서 `desktop` 폴더에서 `npm ci` 와 `npm run dist` → `desktop/dist/PV-Estimator-Setup-<버전>.exe`
3. `node tools/selftest.mjs <빈 폴더>` 로 점검 폴더를 만들고, 그 폴더를 `PVQ_TEST_DIR` 로 주어 `desktop/dist/win-unpacked/PV-Estimator.exe` 를 실행한다(같은 폴더의 `client.cjs` 를 함께 띄우면 AI 연결까지 본다). 결과는 `result.json`.
4. 배포는 `desktop` 폴더에서 `npm run release:upload`. 올리면 설치된 모든 PC 에 업데이트 알림이 뜬다. 한 번 올린 번호는 다시 쓰지 않는다.
