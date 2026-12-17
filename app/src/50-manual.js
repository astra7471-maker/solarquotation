/* ───────────── 사용 매뉴얼 (F1) ─────────────
   사용자가 열 때만 만든다. 하던 입력은 그대로 둔다. */
const MANUAL = [
  ['design', '설계 조건', '모듈 인버터 용량 스트링 분할 염해 간척지 필지 여장률 기준단가 무효전력', [
    ['모듈 · 인버터', '모듈 고르기와 인버터 고르기에서 모델을 고르면 출력·크기·전기 사양이 함께 들어간다. 목록 편집에서 모델을 더하거나 고친다. 원가 단가는 바꾸지 않는다.'],
    ['목표 DC 용량', '스트링 단위로 내림한 실제 용량이 아래 설계 DC에 나온다. 인버터 대수는 자동이며 직접 적으면 그 대수로 계산한다.'],
    ['발전소 구성', '한 발전소, 단위별 분할(1~2 MW씩 같은 크기), 개별 분할(크기가 서로 다름)에서 고른다. 나누면 발전소마다 수배전반을 두고, 배치도에서는 경지정리 필지 하나에 발전소 하나씩 놓는다.'],
    ['케이블 여장률', '경로 길이에 더하는 여유다. 모든 전선에 적용된다. 배치도 위쪽에서도 바꿀 수 있다.'],
    ['기준단가', '새 견적이 시작하는 단가다. 현재 견적 단가로 갱신을 누르면 이 견적의 단가를 기준으로 저장한다.'],
  ]],
  ['wiring', '배치 · 전선', '배치도 배선안 반영 도면 DWG DXF 부지 필지 수배전반 피더 변전소 전선 물량 금액 트렌치 저압 굵기 구리 동 알루미늄 케이블 단가', [
    ['배선안', 'A안은 도로변 인버터, B안은 어레이 내부 인버터, C안은 직접 원가가 가장 낮은 인버터 위치를 고른다(비용 최적). 이름 · 복제 · 삭제로 안을 만들고 고친다. 오른쪽 배선안 비교에서 줄을 누르면 그 안으로 바뀐다.'],
    ['조건', '왼쪽에서 부지, 인버터 위치, 수배전반 대수, 22.9kV 구성, 전선 종류와 굵기를 바꾸면 바로 다시 계산한다. 변전소와 수배전반은 배치도에서 끌어 옮긴다. 부지 편집은 꼭짓점과 제외 구역을, 필지 빼기는 빠진 필지를 지정한다.'],
    ['전선 물량 · 금액', '길이는 가닥 길이의 합이다. 교류는 3가닥을 모두 센다. 전선값은 견적의 케이블 단가를 쓰고 포설비 · 접속재 · 트렌치는 따로 적는다.'],
    ['견적에 반영', '보고 있는 안의 전선 · 수배전반 · 피더 · 트렌치를 원가에 넣는다. 반영 전에는 평균 길이로 계산한다. 설계 조건을 바꾸면 반영한 안을 다시 계산해 맞춘다. 반영 해제를 누르면 평균 길이로 돌아간다.'],
    ['도면 열기', '모듈이나 구조물이 그려진 DWG · DXF 배치도를 그대로 쓴다. 파일을 배치도에 끌어다 놓아도 된다. 용량이 설계 조건과 다르면 설계 조건을 도면에 맞추기를 누른 뒤 반영한다. DXF 저장은 지금 배치도를 CAD 파일로 만든다.'],
    ['전선 물량 · 단가', '구분마다 길이와 단가를 고친다. 직접 고친 단가는 안을 다시 반영해도 남는다. 케이블 단가 탭에서 시세 기준 월과 판매처를 고른다.'],
  ]],
  ['cost', '원가 · 견적', '원가 내역 견적서 단가 수량 마진율 역산 목표가 버전 Rev 실행 비교 엑셀 PDF 시세', [
    ['원가 내역', '수량은 설계 조건에서 자동으로 계산한다. 품명 · 규격 · 단가 · 공급처는 표에서 바로 고치고, 수량을 직접 넣거나 산식을 바꿀 때는 ✎를 누른다.'],
    ['마진율', '견적서의 기본 마진율이 전체에 적용된다. 공종 마진율은 기본과의 차이로 유지하고, 항목에 따로 넣은 값이 우선한다. 목표가로 맞추기에 금액을 넣고 기본 마진율 역산을 누른다.'],
    ['견적서', '칸을 눌러 바로 고친다. 미리보기 · 출력에서 확인하고 PDF 저장 또는 Excel 저장을 누른다. Rev 저장은 그 시점의 견적을 보관하며 버전끼리 비교할 수 있다.'],
    ['실행 비교', '본실행 수량과 단가를 넣으면 예산과 실행의 차이와 손익이 나온다. 붙여넣어 입력은 엑셀에서 복사한 표를 읽는다.'],
  ]],
  ['ai', 'AI 연결', 'AI MCP Claude 클로드 ChatGPT Codex 코덱스 연결 제안 변경안 조회 해제', [
    ['연결', '위쪽 AI 연결에서 Claude 또는 ChatGPT · Codex의 연결을 누르고, 그 프로그램을 완전히 종료했다가 다시 실행한다. 견적 프로그램을 켜 둔 채 같은 PC의 대화에서 지금 견적을 물어본다.'],
    ['조회', '견적가 · 원가 · 이익, 원가 항목과 단가, 마진율, 설계 조건, 배치와 전선 물량 · 금액, 배선안 비교를 읽는다. 예) 마진율을 7%로 낮추면 견적가가 얼마인지, 저압 전선을 동으로 바꾸면 얼마가 느는지, 수배전반을 12대로 줄이면 전선이 얼마나 늘어나는지.'],
    ['제안', '변경안은 이 프로그램이 다시 계산한다. 위쪽 AI 제안을 눌러 전후 금액을 보고 적용하거나 닫는다. 단가 · 수량 · 마진율 · 설계 조건 · 장비는 적용 직후 되돌릴 수 있다. 배치와 전선 변경은 새 배선안으로 추가되며 견적에 반영한 안은 그대로다.'],
    ['내보내지 않는 것', '사업명 · 수신처 · 거래처 · 담당자 · 도면 원본과 좌표는 제외한다. 조회한 금액과 단가는 연결한 AI 서비스로 전송된다. 외부로 내보낼 수 없는 견적에서는 해제한다.'],
    ['끊기', '해제를 누르거나 프로그램을 종료하면 조회할 수 없다. 10분 동안 조회가 없으면 교환 자료를 지우고 다음 조회를 기다린다.'],
  ]],
  ['app', '저장 · 업데이트', '저장 백업 복제 업데이트 설치 서버 SSH 베텔게우스 시세 도면 해석 라이선스', [
    ['저장', '고치면 이 PC에 저절로 저장된다. 프로젝트 메뉴에서 저장된 프로젝트를 열고 복제하며, JSON 백업 저장으로 다른 PC에 옮긴다.'],
    ['업데이트', '새 버전이 있으면 오른쪽 위 업데이트에 초록 점이 표시된다. 지금 설치를 누르면 작업을 저장한 뒤 설치하고 프로그램을 다시 연다.'],
    ['서버 연결', '프로젝트 → 서버 연결 설정에서 업데이트와 단가 자료를 받는 서버를 지정한다. 읽기만 한다.'],
    ['도면 해석', 'acadrust 0.6.9 (MPL-2.0, 고치지 않음 · https://crates.io/crates/acadrust). “DWG”는 Autodesk 의 상표이며 이 프로그램은 Autodesk 와 관계가 없다.'],
  ]],
];
const MANUAL_OF = { lib: 'design', elec: 'wiring', boq: 'cost', quote: 'cost', actual: 'cost' };
function pvManual() {
  const was = $('#pvGuide');
  if (was) { was.close(); return; }
  const key = $('#pvExchange[open]') ? 'ai' : MANUAL_OF[S.tab] || S.tab;
  const focus = document.activeElement, sel = focus && focus.selectionStart != null ? [focus.selectionStart, focus.selectionEnd] : null;
  const d = document.createElement('dialog');
  d.id = 'pvGuide'; d.setAttribute('aria-label', '사용 매뉴얼');
  d.innerHTML = `<header><strong>사용 매뉴얼</strong><input type="search" aria-label="매뉴얼 검색" placeholder="찾을 말"><button type="button" aria-label="닫기">✕</button></header>
    <div class="guideGrid"><nav aria-label="매뉴얼 목차"></nav><article></article></div>`;
  const input = d.querySelector('input'), nav = d.querySelector('nav'), page = d.querySelector('article');
  let now = MANUAL.find(m => m[0] === key) || MANUAL[0];
  const flat = t => t.toLowerCase().replace(/\s/g, '');
  function draw() {
    const words = input.value.trim().toLowerCase().split(/\s+/), found = MANUAL.filter(m => words.every(w => flat(m.flat(3).join(' ')).includes(w)));
    if (!found.includes(now)) now = found[0];
    nav.innerHTML = found.map(m => `<button type="button" data-id="${m[0]}" aria-current="${m === now}">${esc(m[1])}</button>`).join('');
    page.innerHTML = now ? `<h2>${esc(now[1])}</h2>` + now[3].map(([t, body]) => `<h3>${esc(t)}</h3><p>${esc(body)}</p>`).join('') : '<p>일치하는 항목 없음</p>';
    page.scrollTop = 0;
  }
  nav.onclick = e => { if (e.target.dataset.id) { now = MANUAL.find(m => m[0] === e.target.dataset.id); draw(); nav.querySelector('[aria-current=true]')?.focus(); } };
  input.oninput = draw;
  d.querySelector('header button').onclick = () => d.close();
  d.onclose = () => { d.remove(); if (focus && focus.isConnected) { focus.focus({ preventScroll: true }); if (sel) focus.setSelectionRange(...sel); } };
  document.body.append(d); draw(); d.showModal(); input.focus();
}
window.addEventListener('keydown', e => {
  if (e.isComposing) return;
  const guide = $('#pvGuide[open]');
  if (e.key === 'F1' && !e.altKey && !e.ctrlKey && !e.metaKey || guide && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); pvManual(); }
  else if (guide) e.stopImmediatePropagation();
}, true);
$('#pvManual').addEventListener('click', pvManual);
