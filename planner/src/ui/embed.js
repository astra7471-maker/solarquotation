// 견적기 화면(바깥 창)과의 통신. 저장과 공통 설계 조건·단가는 견적기가 맡는다.
//
// 주고받는 메시지(모두 { pvcp: 1, type, ... } 모양):
//   안 → 밖  ready     { catalog }                      준비됨. 단가를 매겨 줄 케이블 계열·굵기 목록
//   밖 → 안  init      { state, design, prices, vars, drawing }  저장해 둔 화면 상태(없으면 null), 설계 조건, 케이블 단가표, 색
//   밖 → 안  design    { design, prices, vars }         설계 조건이나 단가가 바뀜
//   안 → 밖  state     { state }                        화면 상태가 바뀜(견적기가 프로젝트에 저장)
//   안 → 밖  result    { id, export }                   지금 보고 있는 안의 물량 요약(engine/host.js 의 hostExport + plan)
//   밖 → 안  switchPlan { id } · editPlan { action: 'copy' | 'rename' | 'remove', id, name }
//   밖 → 안  watch     { on }                           배치도가 보이는 동안 켠다. 다른 안도 계산해 plans 로 알린다
//   안 → 밖  plans     { list: [{ id, name, export, wait }] }  모든 안의 물량 요약(wait: 아직 계산 중)
//   밖 → 안  eval      { id, name?, plan?, ref }        그 안의 물량 요약을 달라. plan 은 견적에 반영해 둔 안(편집하거나 지워도 남는다)
//   안 → 밖  evaluated { id, ask, ref, export }         eval 의 답. 그런 안이 없으면 id 가 비고, 계산하지 못하면 export 가 null
//   밖 → 안  trial     { ref, id?, patch, name?, save? }  몇 가지 값을 바꿔 본 결과를 달라. save 면 새 안으로 만든다
//   안 → 밖  trial     { ref, export, base, name, notes, id?, error? }
//   밖 → 안  openDrawing { name, bytes }                바깥 창에 끌어다 놓은 도면
//   안 → 밖  adopt     { dcMWp, modulesPerString, modulesPerTable, strings }  설계 조건을 도면에 맞추기 · 밖 → 안 askAdopt
//   안 → 밖  save      { name, text, mime }             파일로 저장 · manual 매뉴얼 열기(F1)

const TAG = 'pvcp';

/**
 * @param handlers {Record<string, (msg: object) => void>} 메시지 종류별 처리기
 * @returns {{ post(type: string, body?: object): void }}
 */
export function connectHost(handlers) {
  window.addEventListener('message', (e) => {
    // 바깥 창이 보낸 것만 받는다(파일로 열면 출처가 비어 있어 출처 문자열로는 가릴 수 없다)
    if (e.source !== window.parent) return;
    const d = e.data;
    if (!d || d[TAG] !== 1 || typeof d.type !== 'string') return;
    if (Object.prototype.hasOwnProperty.call(handlers, d.type)) handlers[d.type](d);
  });
  return {
    post(type, body) {
      window.parent.postMessage({ [TAG]: 1, type, ...(body || {}) }, '*');
    },
  };
}
