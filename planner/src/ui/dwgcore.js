// 도면 해석기(웹어셈블리)를 불러온다. 바이트는 HTML 안에 gzip + base64 로 들어 있다(어레이 그리기와 같은 방식).
// 해석기를 넣지 않고 묶은 파일에서는 도면 읽기를 쓸 수 없다(hasCore 가 false).
import init, { core_version, read_drawing, write_output } from '../dwg/pvcad_core.js';

let ready = null;

export function hasCore() {
  return typeof document !== 'undefined' && !!document.getElementById('core-wasm');
}

export function loadCore() {
  if (!ready) {
    ready = (async () => {
      const text = document.getElementById('core-wasm').textContent.trim();
      const bin = atob(text);
      const packed = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) packed[i] = bin.charCodeAt(i);
      const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
      const wasm = await new Response(stream).arrayBuffer();
      await init({ module_or_path: wasm });
      return { read_drawing, write_output, core_version };
    })();
    // 실패하면 다음에 다시 시도할 수 있게 한다
    ready.catch(() => {
      ready = null;
    });
  }
  return ready;
}
