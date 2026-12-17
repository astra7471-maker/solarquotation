// 도면에서 직접 고른 선만 기존 길에 더한다. 선끼리 실제로 만나는 곳에서만 길을 갈아탄다.
import { NODE_TOL } from './network.js';

export function addDrawingRoads(net, selected) {
  const start = net.lines.length;
  for (const { kind, p } of selected) {
    if (kind !== 'road') continue;
    let node = -1;
    for (let j = 2; j < p.length; j += 2) {
      const x = p[j - 2], y = p[j - 1], dx = p[j] - x, dy = p[j + 1] - y;
      if (Math.hypot(dx, dy) < NODE_TOL) continue;
      const id = net.addLine(x, y, p[j], p[j + 1], 'cad', node);
      const L = net.lines[id];
      node = L.pts[1].id;
      for (let i = 0; i < id; i++) {
        const R = net.lines[i];
        if (R.kind === 'link' || Math.min(x, L.bx) > Math.max(R.ax, R.bx) || Math.max(x, L.bx) < Math.min(R.ax, R.bx)
          || Math.min(y, L.by) > Math.max(R.ay, R.by) || Math.max(y, L.by) < Math.min(R.ay, R.by)) continue;
        const u = R.bx - R.ax, v = R.by - R.ay, a = R.ax - x, b = R.ay - y, det = dx * v - dy * u;
        if (Math.abs(det) < 1e-9) {
          // 같은 직선에서 끝을 맞댄 경우
          for (const [px, py] of [[x, y], [L.bx, L.by], [R.ax, R.ay], [R.bx, R.by]]) {
            const s = net.project(i, px, py), t = net.project(id, px, py);
            const [ax, ay] = net.pointAt(i, s), [bx, by] = net.pointAt(id, t);
            if (Math.hypot(ax - bx, ay - by) < NODE_TOL) net.attach(id, t, net.attach(i, s));
          }
          continue;
        }
        const t = (a * v - b * u) / det, s = (a * dy - b * dx) / det;
        if (s >= 0 && s <= 1 && t >= 0 && t <= 1) net.attach(id, t * L.len, net.attach(i, s * R.len));
      }
    }
  }
  if (net.lines.length === start) return 0;
  const { dist } = net.dijkstra(net.lines[0].pts[0].id);
  let isolated = 0;
  for (const L of net.lines.slice(start)) if (!Number.isFinite(dist[L.pts[0].id])) {
    L.kind = 'isolated';
    isolated++;
  }
  return isolated;
}

// 고른 한 점에 기존 기기 한 대만 배정한다. 기기에서 가장 가까운 통로까지의 구간도 배선에 넣는다.
export function pinLocations(net, selected, kind, items, roadKinds) {
  const pins = new Map();
  for (const f of selected) {
    if (f.kind !== kind) continue;
    const [x, y] = f.p;
    let at = -1, min = Infinity;
    items.forEach((q, i) => {
      if (pins.has(i) || q.manual) return;
      const d = Math.hypot(x - q.x, y - q.y);
      if (d < min) { min = d; at = i; }
    });
    if (at < 0) break;
    pins.set(at, pinPoint(net, x, y, roadKinds));
  }
  return pins;
}

export function pinPoint(net, x, y, roadKinds) {
  const hit = net.nearest(x, y, roadKinds);
  let node = net.attach(hit.li, hit.t);
  if (hit.d >= NODE_TOL) {
    const end = net.addNode(x, y);
    net.addLine(hit.x, hit.y, x, y, 'lead', node, end);
    node = end;
  }
  return { x, y, node, li: -1, rx: hit.x, fromDrawing: true };
}
